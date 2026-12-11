// Recorded drum kit and hand percussion: Virtuosity Drums by Versilian Studios and
// Karoryfer Samples (CC0), github.com/sfzinstruments/virtuosity_drums.
// scripts/build-samples.ts mixes the microphones, trims and encodes each hit to
// public/samples/kit/<drum>-<layer>-<rr>.mp3 with the layers level-matched; the player
// picks a layer by velocity for its tone, alternates round robins and scales the level.
// Drumsticks clicked together (the count-in): voxlab's "Drumsticks small room" takes on
// Freesound (CC0). Brushes and the Beep click stay synthesized (drums.ts).
import type { Drum } from './drums'

export interface KitPiece {
  /** velocity layers, soft to hard; each is a list of round-robin source names */
  layers: string[][]
  /** microphones mixed for each hit, with their level */
  mics: [string, number][]
  /** where the sample files live, in the Virtuosity repo or a full URL: {mic} and {name} are filled in */
  path: string
  /** seconds kept (a fade ends the last third) */
  len: number
}

const KIT_MICS: [string, number][] = [
  ['oh', 1],
  ['room', 0.35],
]
const PERC_MICS: [string, number][] = [
  ['close', 1],
  ['room', 0.35],
]
const PERC_MIC_SUFFIX: Record<string, string> = { close: 'Close', room: 'Far' }

const kit = (piece: string, layers: string[][], len: number, mics = KIT_MICS): KitPiece => ({
  layers,
  mics,
  path: `Samples/{mic}/${piece}/{mic}_${piece}_{name}.flac`,
  len,
})
const perc = (folder: string, layers: string[][], len: number): KitPiece => ({
  layers,
  mics: PERC_MICS,
  path: `Samples/perc/{mic}/${folder}/{name}_{Mic}.wav`,
  len,
})

export const KIT: Partial<Record<Drum, KitPiece>> = {
  kick: kit(
    'kick',
    [
      ['snoff_vl2_rr1', 'snoff_vl2_rr2'],
      ['snoff_vl4_rr1', 'snoff_vl4_rr2'],
    ],
    0.9,
    [
      ['kickmic', 1],
      ['oh', 0.6],
      ['room', 0.3],
    ],
  ),
  snare: kit(
    'snare',
    [
      ['center_vl16', 'center_vl20'],
      ['center_vl30', 'center_vl34'],
    ],
    0.9,
    [
      ['snaremic', 0.9],
      ['oh', 0.8],
      ['room', 0.3],
    ],
  ),
  ghost: kit(
    'snare',
    [['center_vl10', 'center_vl12', 'center_vl14']],
    0.6,
    [
      ['snaremic', 0.9],
      ['oh', 0.8],
    ],
  ),
  rim: kit(
    'snare',
    [['crossstick_vl14', 'crossstick_vl16']],
    0.5,
    [
      ['snaremic', 0.9],
      ['oh', 0.8],
    ],
  ),
  hat: kit(
    'hh',
    [
      ['closed_vl2_rr1', 'closed_vl2_rr2', 'closed_vl2_rr3', 'closed_vl2_rr4'],
      ['closed_vl4_rr1', 'closed_vl4_rr2', 'closed_vl4_rr3', 'closed_vl4_rr4'],
    ],
    0.45,
  ),
  hatFoot: kit('hh', [['pedal_vl2_rr1', 'pedal_vl2_rr2']], 0.5),
  hatOpen: kit('hh', [['half_vl3_rr1', 'half_vl3_rr2']], 1.2),
  ride: kit(
    'ride',
    [
      ['ride_vl1_rr1', 'ride_vl1_rr2', 'ride_vl1_rr3', 'ride_vl1_rr4'],
      ['ride_vl2_rr1', 'ride_vl2_rr2', 'ride_vl2_rr3', 'ride_vl2_rr4'],
      ['ride_vl3_rr1', 'ride_vl3_rr2', 'ride_vl3_rr3', 'ride_vl3_rr4'],
    ],
    4.5,
  ),
  rideBell: kit('ride', [['bell_vl2_rr1', 'bell_vl2_rr2']], 2.2),
  crash: kit('crash', [['crash_vl2_rr1', 'crash_vl3_rr1']], 3.5),
  tom: kit(
    'ltom',
    [['center_vl8', 'center_vl12']],
    1,
    [
      ['oh', 1],
      ['room', 0.4],
    ],
  ),
  congaHigh: perc('conga', [['Conga_22_HitN_51_100_rr1', 'Conga_22_HitN_51_100_rr2']], 0.7),
  congaLow: perc('tumba', [['Tumba_24_HitN_71_100_rr1', 'Tumba_24_HitN_71_100_rr2']], 0.8),
  congaSlap: perc('conga', [['Conga_17_HitHM1_71_127_rr1', 'Conga_17_HitHM1_71_127_rr2']], 0.5),
  bongo: perc('bongoh', [['BongoH_Hit1_v3_rr1', 'BongoH_Hit1_v3_rr2']], 0.5),
  shaker: perc('shaker', [['LShaker_Shake1D_rr1', 'LShaker_Shake1U_rr1', 'LShaker_Shake1D_rr2', 'LShaker_Shake1U_rr2']], 0.35),
  clave: perc('claves', [['Claves1_Hit_v3_rr1', 'Claves1_Hit_v3_rr2']], 0.4),
  cowbell: perc('cowbell', [['Cowbell1_Normal_v3_rr1', 'Cowbell1_Normal_v3_rr2']], 0.6),
  guiro: perc('guiro', [['Guiro_Fast_rr1', 'Guiro_Fast_rr2']], 0.5),
  tambourine: perc('tambourine', [['Tamb1_Shake_rr1', 'Tamb1_Shake_rr2']], 0.6),
  // freesound.org/people/voxlab/sounds/<id>: the cleanest five of the eight takes, within 1.5 dB
  // of each other (653346/653347 are softer, 653348 has a second bounce)
  sticks: {
    layers: [['653344', '653345', '653349', '653350', '653351']],
    mics: [['mono', 1]],
    path: 'https://cdn.freesound.org/previews/653/{name}_11173586-hq.mp3',
    len: 0.3,
  },
}

export const kitFile = (drum: string, layer: number, rr: number) => `/samples/kit/${drum}-${layer}-${rr}.mp3`

export const sourcePath = (p: KitPiece, mic: string, name: string) =>
  p.path.replace(/\{mic\}/g, mic).replace('{Mic}', PERC_MIC_SUFFIX[mic] ?? mic).replace('{name}', name)
