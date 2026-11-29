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
    with (root / config['post_evaluation']).open(encoding='utf-8-sig', newline='') as stream:
        metrics = {(r['prefilter'], r['candidate'], r['noise'], int(r['snr_db']), r['statement']): r for r in csv.DictReader(stream)}
    groups, missing = [], []
    for group_index in range(5):
        trials = []
        for sentence, noise, snr, assignment in config['rows']:
            processing = assignment[group_index]
            method = config['methods'][processing]
            pre, post = method['prefilter_id'], method['postfilter_id']
            prefix = f'outputs/{pre}_{post}' if post else f'outputs/{pre}' if pre else 'data/mixed'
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
                       metric_source=config['post_evaluation'] if post else None)
            if measured is None:
                missing.append(audio_path)
            trials.append(row)
        if len(trials) != 12 or len({r['sentence_id'] for r in trials}) != 12:
            raise ValueError('Each group requires twelve distinct sentences.')
        if Counter(r['noise_type'] for r in trials) != dict(single=4, complex=4, changing=4):
            raise ValueError('Noise distribution differs.')
        if Counter(r['snr'] for r in trials) != {0: 3, 5: 3, 10: 3, 20: 3}:
            raise ValueError('SNR distribution differs.')
        if sorted(Counter(r['processing_id'] for r in trials).values()) != [2, 2, 2, 3, 3]:
            raise ValueError('Processing distribution differs.')
        groups.append(dict(id=str(group_index + 1), trials=trials))
    all_trials = [r for g in groups for r in g['trials']]
    if Counter(r['processing_id'] for r in all_trials) != dict.fromkeys('ABCDE', 12):
        raise ValueError('Expected twelve selected WAVs per method.')
    return dict(version=1, study_id=config['study_id'], planned_audio_count=60,
                actual_audio_count=len(all_trials), groups=groups, missing_metrics=missing,
                questionnaire_version=config['questionnaire_version'], scale_version=config['scale_version'],
                limitations=config['limitations'])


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
    print(json.dumps(dict(study_id=result['study_id'], verified_audio=result['actual_audio_count'],
                         groups=[dict(id=g['id'], trials=len(g['trials'])) for g in result['groups']],
                         missing_metric_audio_count=len(result['missing_metrics']),
                         missing_metrics=result['missing_metrics']), ensure_ascii=False, indent=2))
