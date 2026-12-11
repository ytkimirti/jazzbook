// Settings sections: optional account (sign in to sync) and backup/restore file.
import { useEffect, useRef, useState } from 'react'
import { saveFile, sharesFiles } from '../lib/saveFile'
import { getState, mergePrefs, saveData, useStore } from '../state/store'
import { confirmSwitch, deleteAccount, deleteSyncedData, openProfile, requestPersistentStorage, signIn, signOut, syncNow, uploadAgain, useAccount, type Account as AccountState } from '../sync/account'
import type { Backup } from '../sync/backup'
import { dataSummary } from '../sync/session'
import './AccountSettings.css'

function ago(t: number, now: number) {
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(t).toLocaleDateString()
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** "3 songs, 1 playlist and 2 favorites": only what there is */
function summary(u: Parameters<typeof dataSummary>[0]): string {
  const s = dataSummary(u)
  const parts = [s.songs && plural(s.songs, 'song'), s.playlists && plural(s.playlists, 'playlist'), s.favorites && plural(s.favorites, 'favorite'), s.other && plural(s.other, 'other change')].filter((x): x is string => !!x)
  if (!parts.length) return 'settings and history'
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

const backup = () => import('../sync/backup')

/** Saves a backup file of everything on this device; returns its file name, or '' when it wasn't handed over. */
async function saveBackup(): Promise<string> {
  const { backupFileName, makeBackup } = await backup()
  const s = getState()
  const file = new File([makeBackup(s.user, s.prefs)], backupFileName(), { type: 'application/json' })
  return (await saveFile(file, { label: 'Backup ready' })) ? file.name : ''
}

function Card({ acc }: { acc: AccountState }) {
  return (
    <div className="account-card">
      {acc.image ? <img src={acc.image} alt="" width={36} height={36} /> : <span className="account-avatar">{(acc.name || acc.email || '?')[0].toUpperCase()}</span>}
      <div>
        <b>{acc.name || acc.email || 'Signed in'}</b>
        {acc.name && acc.email && <small>{acc.email}</small>}
      </div>
      <button className="btn small" disabled={acc.offline} onClick={() => void openProfile()}>
        Manage
      </button>
    </div>
  )
}

/**
 * Another account's data is on this device: switching replaces it. Two steps,
 * so it never happens without a backup the user has seen: download, then switch.
 */
function SwitchBox({ acc, from, unsynced }: { acc: AccountState; from: string; unsynced: number }) {
  const user = useStore((s) => s.user)
  const [file, setFile] = useState('')
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const me = acc.email || acc.name || 'this account'
  const viaShare = sharesFiles('application/json')
  const ready = !!file && (!unsynced || sure)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.scrollIntoView({ block: 'nearest' }), []) // Settings opens on its own for this
  return (
    <div className="account-box" role="group" aria-label="Switch account" ref={box}>
      <p>
        <b>This device has data from {from}</b>: {summary(user)}.
      </p>
      <p className="muted small">
        To use {me} here, Jazzbook replaces that data with {me}'s synced data. The two accounts are never mixed, and {from} keeps its own synced copy. Recordings of {from}'s own songs are deleted from this device (recordings never sync).
      </p>
      {!!unsynced && (
        <p className="account-error">
          {plural(unsynced, 'change')} here {unsynced === 1 ? "hasn't" : "haven't"} synced to {from}. Switching removes {unsynced === 1 ? 'it' : 'them'} from this device, so the backup file will be the only copy.
        </p>
      )}
      <ol className="account-steps">
        <li>
          <span>{viaShare ? 'Save' : 'Download'} a backup of what's here now.</span>
          <button
            className={`btn${file ? '' : ' primary'}`}
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                const name = await saveBackup()
                if (name) setFile(name)
              } finally {
                setBusy(false)
              }
            }}
          >
            {viaShare ? (file ? 'Save again' : 'Save backup') : file ? 'Download again' : 'Download backup'}
          </button>
        </li>
        <li>
          <span>{file ? <>Check that <b>{file}</b> is {viaShare ? 'saved' : 'in your downloads'}, then switch.</> : 'Then switch.'}</span>
          {!!unsynced && file && (
            <label className="account-check">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I have the backup. Remove the unsynced changes from this device.
            </label>
          )}
          <button
            className={`btn${file ? ' primary' : ''}`}
            disabled={busy || !ready}
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                await confirmSwitch()
              } catch (e) {
                setError(`Could not switch: ${(e as Error).message}. Nothing changed.`)
              } finally {
                setBusy(false)
              }
            }}
          >
            {viaShare ? 'Saved? Switch now' : 'Downloaded? Switch now'}
          </button>
        </li>
      </ol>
      {error && <p className="account-error">{error}</p>}
      <div className="account-actions">
        <button className="btn" disabled={busy} onClick={() => void signOut('keep')}>
          Cancel and sign out
        </button>
      </div>
    </div>
  )
}

function SignOutBox({ acc, onCancel }: { acc: AccountState; onCancel: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async (mode: 'keep' | 'remove') => {
    setBusy(true)
    setError('')
    try {
      await signOut(mode)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="account-box" role="group" aria-label="Sign out">
      <p>
        <b>Sign out of {acc.email || acc.name || 'this account'}</b>
      </p>
      <p className="muted small">Keep your songs, playlists and favorites on this device, or remove them along with every recording here (recordings are never synced, so they're gone for good). What already synced stays in your account either way.</p>
      {!!acc.unsynced && <p className="account-error">{plural(acc.unsynced, 'change')} on this device {acc.unsynced === 1 ? "hasn't" : "haven't"} synced yet. Removing deletes {acc.unsynced === 1 ? 'it' : 'them'}.</p>}
      {error && <p className="account-error">{error}</p>}
      <div className="account-actions">
        <button className="btn primary" disabled={busy} onClick={() => void go('keep')}>
          Keep data on this device
        </button>
        <button className="btn danger" disabled={busy} onClick={() => void go('remove')}>
          Remove from this device
        </button>
        <button className="btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function DeleteBox({ acc, account, onCancel }: { acc: AccountState; account: boolean; onCancel: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const me = acc.email || acc.name || 'this account'
  return (
    <div className="account-box" role="group" aria-label={account ? 'Delete account' : 'Delete synced data'}>
      <p>
        <b>{account ? `Delete the account ${me}?` : `Delete everything synced to ${me}?`}</b>
      </p>
      <p className="muted small">
        This removes your songs, playlists, favorites and settings from Jazzbook's server for good{account ? ', then the account itself' : ''}. This device keeps its copy and is signed out. Other devices keep theirs and stop syncing.
      </p>
      {error && <p className="account-error">{error}</p>}
      <div className="account-actions">
        <button
          className="btn danger"
          disabled={busy || acc.offline}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              await (account ? deleteAccount() : deleteSyncedData())
            } catch (e) {
              setError((e as Error).message || 'Could not delete. Try again.')
              setBusy(false)
            }
          }}
        >
          {busy ? 'Deleting…' : account ? 'Delete account' : 'Delete synced data'}
        </button>
        <button className="btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Account() {
  const acc = useAccount()
  const [now, setNow] = useState(Date.now)
  const [box, setBox] = useState<'signout' | 'delete' | 'account' | null>(null)
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 20_000)
    return () => clearInterval(iv)
  }, [])
  useEffect(() => {
    if (acc.status !== 'on') setBox(null)
  }, [acc.status])

  if (acc.status !== 'on')
    return (
      <>
        {acc.notice && <p className="account-notice">{acc.notice}</p>}
        <p className="muted">
          Optional. Keeps your songs, edits, playlists, favorites, history and settings the same on all your devices. Recordings, theme and sort order stay on this device.{' '}
          <a href="/privacy/" target="_blank" rel="noreferrer">
            Privacy
          </a>
        </p>
        <button className="btn wide" disabled={acc.status === 'loading'} onClick={() => void signIn()}>
          {acc.status === 'loading' ? 'Loading…' : 'Sign In to Sync'}
        </button>
        {acc.error && <p className="account-error">{acc.error}</p>}
      </>
    )

  if (acc.switching) return (
    <>
      <Card acc={acc} />
      <SwitchBox acc={acc} from={acc.switching.from} unsynced={acc.switching.unsynced ?? 0} />
    </>
  )

  const status = acc.syncing
    ? 'Syncing…'
    : acc.offline
      ? 'Offline. Will sync when back online.'
      : acc.reset
        ? 'Sync paused'
        : acc.error
          ? `Not synced: ${acc.error}`
          : acc.lastSync
            ? `Synced ${ago(acc.lastSync, now)}`
            : 'Waiting to sync'
  return (
    <>
      <Card acc={acc} />
      <p className={`account-status${acc.error && !acc.offline ? ' bad' : ''}${acc.offline ? ' offline' : ''}`}>
        <span>{status}</span>
        {!acc.reset && (
          <button className="link" disabled={acc.syncing} onClick={() => void syncNow()}>
            {acc.offline ? 'Try again' : 'Sync now'}
          </button>
        )}
      </p>
      {acc.reset && (
        <div className="account-box" role="group" aria-label="Sync paused">
          <p>
            <b>The synced data for this account was deleted</b> on another device, and may have been uploaded again since. Sync is paused here so the two don't mix, and everything on this device is still here.
          </p>
          <p className="muted small">Uploading adds this device's data to the account, merged with anything it has now. Or sign out to keep this device's data without syncing.</p>
          <div className="account-actions">
            <button className="btn primary" onClick={() => void uploadAgain()}>
              Upload this device's data
            </button>
          </div>
        </div>
      )}
      {box === 'signout' ? (
        <SignOutBox acc={acc} onCancel={() => setBox(null)} />
      ) : box ? (
        <DeleteBox acc={acc} account={box === 'account'} onCancel={() => setBox(null)} />
      ) : (
        <>
          <button className="btn wide" onClick={() => setBox('signout')}>
            Sign Out
          </button>
          <button className="link account-delete" onClick={() => setBox('delete')}>
            Delete my synced data…
          </button>
          <button className="link account-delete" onClick={() => setBox('account')}>
            Delete my account…
          </button>
        </>
      )}
    </>
  )
}

function BackupSection({ onToast }: { onToast: (s: string) => void }) {
  const signedIn = useAccount().status === 'on'
  const [picked, setPicked] = useState<{ b: Backup; songs: number; playlists: number; favorites: number } | null>(null)
  const [restoring, setRestoring] = useState(false)
  const restore = async (mode: 'merge' | 'replace') => {
    if (!picked || restoring) return
    setRestoring(true)
    try {
      const { mergeBackup, replaceWithBackup, restorePrefs } = await backup()
      const b = picked.b
      await saveData(
        (u) => mode === 'merge' ? mergeBackup(u, b.user) : replaceWithBackup(u, b.user),
        mode === 'replace' ? (p) => mergePrefs(restorePrefs(p, b.prefs)) : undefined,
      )
    } catch {
      onToast('Could not restore the backup. Check device storage and try again.')
      return
    } finally {
      setRestoring(false)
    }
    requestPersistentStorage()
    setPicked(null)
    onToast(mode === 'merge' ? 'Backup merged in' : 'Backup restored')
  }
  return (
    <>
      <p className="muted">Save all your songs, edits, playlists, favorites and settings to a file, and restore them on any device. Works without an account.</p>
      <div className="two">
        <button className="btn" onClick={() => void saveBackup()}>
          Back Up My Data
        </button>
        <label className="btn file">
          Restore from File…
          <input
            type="file"
            disabled={restoring}
            accept=".json,application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              try {
                const { backupSummary, parseBackup } = await backup()
                const b = parseBackup(await f.text())
                setPicked({ b, ...backupSummary(b) })
              } catch (err) {
                onToast((err as Error).message)
              }
            }}
          />
        </label>
      </div>
      {picked && (
        <div className="restore-box" role="group" aria-label="Restore backup" ref={(el) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}>
          <p>
            Backup{picked.b.exportedAt ? ` from ${new Date(picked.b.exportedAt).toLocaleDateString()}` : ''}: {plural(picked.songs, 'song')}, {plural(picked.playlists, 'playlist')}, {plural(picked.favorites, 'favorite')}.
          </p>
          <p className="muted small">Merge adds what's in the file and keeps everything already here. Replace makes this device match the file.</p>
          {signedIn && <p className="account-error">You're signed in: Replace also replaces the data on every device signed in to your account. Songs not in the file are deleted there too (their recordings stay on each device).</p>}
          <div className="restore-actions" inert={restoring} aria-busy={restoring}>
            <button className="btn primary" onClick={() => void restore('merge')}>
              Merge
            </button>
            <button className="btn danger" onClick={() => void restore('replace')}>
              Replace
            </button>
            <button className="btn" onClick={() => setPicked(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  )
}

export function AccountSettings({ onToast }: { onToast: (s: string) => void }) {
  return (
    <>
      <h4 className="set-title">Account and sync</h4>
      <Account />
      <h4 className="set-title">Backup</h4>
      <BackupSection onToast={onToast} />
    </>
  )
}
