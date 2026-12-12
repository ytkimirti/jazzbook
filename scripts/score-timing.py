"""Read compressed Wikifonia scores for build-hits.ts. No melody pitches or lyrics."""
import io
import json
import sys
import xml.etree.ElementTree as ET
import zipfile


def timing(part):
    beats, divisions, root = 4, 1, None
    bars = []
    tied = None
    for measure in part.findall('measure'):
        divisions = int(measure.findtext('attributes/divisions', divisions))
        meter = measure.find('attributes/time')
        if meter is not None:
            beats = 4 * int(meter.findtext('beats')) / int(meter.findtext('beat-type'))
        t = 0
        onsets, changes = [], []
        for item in measure:
            dur = float(item.findtext('duration', '0')) / divisions
            if item.tag == 'backup':
                t -= dur
            elif item.tag == 'forward':
                t += dur
            elif item.tag == 'harmony':
                name = item.findtext('root/root-step')
                if name and item.findtext('kind') != 'none':
                    root = name + {'-1': 'b', '1': '#'}.get(item.findtext('root/root-alter'), '')
                else:
                    root = None
                changes.append([t + float(item.findtext('offset', '0')) / divisions, root])
            elif item.tag == 'note' and item.find('chord') is None and dur:
                if item.findtext('voice', '1') == '1':
                    ties = {e.get('type') for e in item.findall('tie') + item.findall('notations/tied')}
                    if item.find('pitch') is None:
                        tied = None
                    elif 'stop' in ties or 'continue' in ties:
                        # Extend the original attack, even across whole bars of ties.
                        if tied is not None:
                            tied[1] += dur
                    else:
                        accent = any(item.find('notations/articulations/' + a) is not None
                                     for a in ('accent', 'strong-accent', 'staccato'))
                        tied = [t, dur, accent]
                        onsets.append(tied)
                    if not ties.intersection(('start', 'continue')):
                        tied = None
                t += dur
        # A partial measure is not a full bar. Do not shift its pickup to beat one.
        bars.append([beats if abs(t - beats) < .02 else 0, changes, onsets])
    return bars


with zipfile.ZipFile(sys.argv[1]) as archive:
    for path in sorted(archive.namelist()):
        if not path.endswith('.mxl'):
            continue
        title = path.rsplit(' - ', 1)[-1][:-4].strip()
        with zipfile.ZipFile(io.BytesIO(archive.read(path))) as score:
            xml = next(p for p in score.namelist() if p.endswith('.xml') and not p.startswith('META-INF/'))
            part = ET.fromstring(score.read(xml)).find('part')
            print(json.dumps([title, timing(part)], separators=(',', ':')))
