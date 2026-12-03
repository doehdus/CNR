"""Match the approved five-method assignment to unchanged completed WAVs."""
import csv
import hashlib
import json
from collections import Counter
from pathlib import Path
import wave

ROOT = Path(__file__).resolve().parents[2]


def select(root=ROOT):
    root = Path(root).resolve()
    config = json.loads((root / 'code/config/listening_study.json').read_text(encoding='utf-8'))
    catalog = json.loads((root / 'website/public/dataset/audio/catalog.json').read_text(encoding='utf-8'))
    files = {row['path']: row for row in catalog['files']}
    fixed = config.get('playback_order') == 'group-fixed-v1'
    configurable = config.get('version') == 3
    if configurable and (not fixed or config.get('metrics_policy') != 'not-linked'):
        raise ValueError('Configurable studies require fixed order and unlinked metrics.')
    metrics = {}
    if not fixed:
        with (root / config['post_evaluation']).open(encoding='utf-8-sig', newline='') as stream:
            metrics = {(r['prefilter'], r['candidate'], r['noise'], int(r['snr_db']), r['statement']): r for r in csv.DictReader(stream)}
    groups, missing = [], []
    for group_index in range(len(config['groups']) if configurable else 5):
        trials = []
        source_rows = config['groups'][group_index]['trials'] if fixed else config['rows']
        for position, (sentence, noise, snr, assignment) in enumerate(source_rows, 1):
            processing = assignment if fixed else assignment[group_index]
            method = config['methods'][processing]
            pre, post = method['prefilter_id'], method['postfilter_id']
            prefix = method['audio_prefix'] if configurable else f'outputs/{pre}_{post}' if post else f'outputs/{pre}' if pre else 'data/mixed'
            audio_path = f'{prefix}/{noise}/snr{snr:02d}/{sentence}.wav'
            entry = files[audio_path]
            target = root / 'website/public/dataset/audio' / audio_path
            content = target.read_bytes()
            if len(content) != entry['size'] or hashlib.sha256(content).hexdigest() != entry['sha256']:
                raise ValueError(f'WAV fingerprint mismatch: {audio_path}')
            with wave.open(str(target), 'rb') as audio:
                if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
                    raise ValueError(f'Unexpected WAV format: {audio_path}')
                duration = audio.getnframes() / audio.getframerate()
            measured = metrics.get((pre, post, noise, snr, sentence)) if post else None
            if measured and measured.get('compared_sha256', entry['sha256']) != entry['sha256']:
                raise ValueError(f'Metric fingerprint mismatch: {audio_path}')
            row = dict(trial_id=f'g{group_index + 1}-{sentence}', group_id=str(group_index + 1),
                       audio_id=f'{processing}-{noise}-{snr:02d}-{sentence}', audio_path=audio_path,
                       sentence_id=sentence, noise_type=noise, snr=snr, processing_id=processing,
                       prefilter_id=pre, postfilter_id=post, sha256=entry['sha256'], size=entry['size'],
                       duration_seconds=duration, stoi=float(measured['stoi']) if measured else None,
                       estoi=float(measured['estoi']) if measured else None,
                       metric_source=config['post_evaluation'] if post and not fixed else None)
            if fixed:
                row['position'] = position
            if configurable:
                row['trial_id'] = f'g{group_index + 1}-{position}-{sentence}'
            if measured is None:
                missing.append(audio_path)
            trials.append(row)
        expected = len(source_rows) if configurable else 10 if fixed else 12
        if not expected or len(trials) != expected or (not configurable and len({r['sentence_id'] for r in trials}) != expected):
            raise ValueError('Each group requires the approved number of distinct sentences.')
        if fixed:
            if config['groups'][group_index]['id'] != str(group_index + 1) or any(r['processing_id'] not in (config['methods'] if configurable else 'ABDE') for r in trials):
                raise ValueError('Fixed group or processing differs.')
        else:
            if Counter(r['noise_type'] for r in trials) != dict(single=4, complex=4, changing=4):
                raise ValueError('Noise distribution differs.')
            if Counter(r['snr'] for r in trials) != {0: 3, 5: 3, 10: 3, 20: 3}:
                raise ValueError('SNR distribution differs.')
            if sorted(Counter(r['processing_id'] for r in trials).values()) != [2, 2, 2, 3, 3]:
                raise ValueError('Processing distribution differs.')
        groups.append(dict(id=str(group_index + 1), trials=trials))
    all_trials = [r for g in groups for r in g['trials']]
    if not fixed and Counter(r['processing_id'] for r in all_trials) != dict.fromkeys('ABCDE', 12):
        raise ValueError('Expected twelve selected WAVs per method.')
    unique = len({r['audio_id'] for r in all_trials})
    result = dict(version=3 if configurable else 2 if fixed else 1, study_id=config['study_id'], planned_audio_count=unique if fixed else 60,
                actual_audio_count=unique if fixed else len(all_trials), groups=groups, missing_metrics=missing,
                questionnaire_version=config['questionnaire_version'], scale_version=config['scale_version'],
                limitations=config['limitations'])
    if fixed:
        result.pop('missing_metrics')
        result.update(playback_order=config['playback_order'], metrics_policy=config['metrics_policy'],
                      planned_assignment_count=len(all_trials) if configurable else 50, actual_assignment_count=len(all_trials))
    if configurable:
        result.update(methods=config['methods'], title=config.get('title', '청취평가'))
    return result


def write_selection(root=ROOT):
    root = Path(root).resolve()
    result = select(root)
    directory = root / 'experiment/listening' / result['study_id']
    directory.mkdir(parents=True, exist_ok=True)
    manifest = directory / 'assignment.json'
    content = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if manifest.exists() and manifest.read_text(encoding='utf-8') != content:
        raise ValueError('Existing frozen assignment differs; retain it and use a new study version.')
    manifest.write_text(content, encoding='utf-8')
    trials = [r for group in result['groups'] for r in group['trials']]
    with (directory / 'listening_test_manifest.csv').open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(trials[0]))
        writer.writeheader(); writer.writerows(trials)
    return directory


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    if args.write:
        print(write_selection())
        raise SystemExit(0)
    result = select()
    summary = dict(study_id=result['study_id'], verified_audio=result['actual_audio_count'],
                   groups=[dict(id=g['id'], trials=len(g['trials'])) for g in result['groups']])
    if result.get('metrics_policy') == 'not-linked':
        summary.update(assigned_slots=result['actual_assignment_count'], metrics_policy='not-linked')
    else:
        summary.update(missing_metric_audio_count=len(result['missing_metrics']), missing_metrics=result['missing_metrics'])
    print(json.dumps(summary, ensure_ascii=False, indent=2))
