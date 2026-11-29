"""Paired STOI/ESTOI for the completed 12-statement Wiener WAV matrix."""
import csv
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import shutil
import tempfile
import uuid

from . import calculate_metrics as engine

ROOT = engine.PROJECT_ROOT
CANDIDATES = ('wiener01', 'wiener02')
FILTERS = ('bpf01', 'bpf02')
NOISES = ('single', 'complex', 'changing')
SNRS = (20, 10, 5, 0)
STATEMENTS = tuple(f'{kind}{n:02d}' for kind in ('instruction', 'warning') for n in range(1, 7))
CONDITIONS = {(noise, snr, statement) for noise in NOISES for snr in SNRS
              for statement in STATEMENTS}


def digest(path):
    value = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(block)
    return value.hexdigest()


def inside(relative):
    if (not isinstance(relative, str) or not relative or '\\' in relative
            or ':' in relative or any(part in ('', '.', '..') for part in relative.split('/'))):
        raise ValueError('A safe project-relative path is required.')
    path = ROOT / relative
    if path.resolve() != path.absolute():
        raise ValueError('Symlinks are not valid metric inputs.')
    return path


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def completed_matrix(run_id):
    if not isinstance(run_id, str) or len(run_id) != 25 or not all(
            character.isalnum() or character == '-' for character in run_id):
        raise ValueError('Specify the explicit completed Wiener run ID.')
    registry_path = inside('data/metadata/inputs.json')
    registry = read(registry_path)
    registered = {item['source']: item for item in registry.get('files', [])}
    if (registry.get('expected_count') != 171 or len(registry.get('files', [])) != 171
            or len(registered) != 171):
        raise ValueError('The complete 171-file input registry is required.')
    references = {}
    for statement in STATEMENTS:
        relative = f'data/reference/{statement}.wav'
        item = registered.get(relative)
        path = inside(relative)
        if item is None or digest(path) != item['sha256'] or path.stat().st_size != item['size']:
            raise ValueError('Registered Clean reference changed: ' + relative)
        audio = engine._read_wav(path)
        if audio.sample_rate != 16000:
            raise ValueError('Expected 16kHz Clean reference.')
        references[statement] = (relative, path, audio)
    manifests, entries, watched = {}, {}, {registry_path: digest(registry_path)}
    for candidate in CANDIDATES:
        for bpf in FILTERS:
            relative = f'experiment/post/wiener_fixed/{candidate}/{bpf}/{run_id}/result.json'
            manifest_path = inside(relative)
            manifest = read(manifest_path)
            settings = manifest.get('settings', {})
            if (manifest.get('status') != 'completed' or manifest.get('run_id') != run_id
                    or manifest.get('algorithm') != 'wiener_fixed'
                    or manifest.get('candidate') != candidate
                    or manifest.get('prefilter', {}).get('id') != bpf
                    or manifest.get('planned_count') != 144 or manifest.get('actual_count') != 144
                    or settings.get('noise_weight') != (1. if candidate == 'wiener01' else 1.5)
                    or settings.get('noise_frames') != 24
                    or settings.get('prior_snr_smoothing') != .98
                    or settings.get('minimum_amplitude_gain') != .05):
                raise ValueError('Incomplete or mismatched Wiener run: ' + relative)
            bpf_manifest = inside(manifest['input_run'] + '/result.json')
            if digest(bpf_manifest) != manifest['input_result_sha256']:
                raise ValueError('Butterworth input record changed.')
            bpf_data = read(bpf_manifest)
            bpf_rows = {(r['noise'], r['snr_db'], r['statement']): r
                        for r in bpf_data['conditions']}
            if len(bpf_rows) != 144 or set(bpf_rows) != CONDITIONS:
                raise ValueError('Incomplete Butterworth source conditions.')
            rows = {}
            for row in manifest['conditions']:
                key = row['noise'], row['snr_db'], row['statement']
                expected_output = f'{key[0]}/snr{key[1]:02d}/{key[2]}.wav'
                source_row = bpf_rows.get(key)
                if (key not in CONDITIONS or key in rows or row['output'] != expected_output
                        or source_row is None or row['source_sha256'] != source_row['output_sha256']
                        or row['source'] != (bpf_manifest.parent / expected_output).relative_to(ROOT).as_posix()
                        or row['sample_count'] != source_row['sample_count']):
                    raise ValueError('Wiener/BPF condition pairing differs.')
                wav = inside(manifest_path.parent.relative_to(ROOT).as_posix() + '/' + expected_output)
                if wav.stat().st_size != row['size'] or digest(wav) != row['output_sha256']:
                    raise ValueError('Wiener WAV changed: ' + str(wav))
                rows[key] = (row, wav)
                watched[wav] = row['output_sha256']
            if set(rows) != CONDITIONS:
                raise ValueError('All 144 Wiener conditions are required.')
            manifests[candidate, bpf] = (manifest_path, manifest)
            entries[candidate, bpf] = rows
            watched[manifest_path] = digest(manifest_path)
            watched[bpf_manifest] = manifest['input_result_sha256']
    for bpf in FILTERS:
        for key in CONDITIONS:
            one = entries['wiener01', bpf][key][0]
            two = entries['wiener02', bpf][key][0]
            if one['source_sha256'] != two['source_sha256'] or one['source'] != two['source']:
                raise ValueError('Wiener candidates do not share the same BPF input.')
    for _, path, audio in references.values():
        watched[path] = audio.sha256
    return manifests, entries, references, watched


def score_matrix(entries, references):
    rows = []
    for bpf in FILTERS:
        for noise in NOISES:
            for snr in SNRS:
                for statement in STATEMENTS:
                    key = noise, snr, statement
                    reference_relative, _, reference = references[statement]
                    one_row = entries['wiener01', bpf][key][0]
                    bpf_wav = inside(one_row['source'])
                    if digest(bpf_wav) != one_row['source_sha256']:
                        raise ValueError('Butterworth source WAV changed.')
                    baseline = engine._read_wav(bpf_wav)
                    if (baseline.sample_rate != 16000 or baseline.signal.size != reference.signal.size
                            or baseline.sha256 != one_row['source_sha256']):
                        raise ValueError('BPF and Clean lengths or rates differ.')
                    _, _, alignment = engine.prepare_signals(reference.signal, baseline.signal,
                        16000, 16000, max_delay_seconds=engine.DEFAULT_MAX_DELAY_SECONDS)
                    delay = alignment['alignment_delay_samples']
                    reference_start = alignment['reference_trim_start']
                    samples = alignment['samples']
                    target_start = alignment['compared_trim_start']
                    clean = reference.signal[reference_start:reference_start + samples]
                    for candidate in CANDIDATES:
                        source_row, path = entries[candidate, bpf][key]
                        target = engine._read_wav(path)
                        if (target.sample_rate != 16000 or target.signal.size != baseline.signal.size
                                or target.sha256 != source_row['output_sha256']):
                            raise ValueError('Wiener output changed or has wrong sample format.')
                        compared = target.signal[target_start:target_start + samples]
                        values = engine.calculate_signals(clean, compared, 16000)
                        rows.append(dict(candidate=candidate, prefilter=bpf, noise=noise, snr_db=snr,
                            statement=statement, speaker=source_row['speaker'],
                            reference=reference_relative, reference_sha256=reference.sha256,
                            bpf_input=one_row['source'], bpf_input_sha256=one_row['source_sha256'],
                            compared=path.relative_to(ROOT).as_posix(), compared_sha256=target.sha256,
                            sample_rate_hz=16000, alignment_delay_samples=delay,
                            reference_trim_start=reference_start, compared_trim_start=target_start,
                            scored_samples=samples, stoi=values['stoi'], estoi=values['estoi']))
                print(f'{bpf}: {noise} / {snr} dB, both Wiener candidates scored', flush=True)
    if len(rows) != 576:
        raise ValueError('Expected 576 scored Wiener WAVs.')
    return rows


def summaries(rows):
    grouped = []
    for candidate in CANDIDATES:
        for bpf in FILTERS:
            for noise in NOISES:
                for snr in SNRS:
                    members = [r for r in rows if (r['candidate'], r['prefilter'], r['noise'], r['snr_db'])
                               == (candidate, bpf, noise, snr)]
                    if len(members) != 12:
                        raise ValueError('Group does not contain twelve equal-weight statements.')
                    grouped.append(dict(candidate=candidate, prefilter=bpf, noise=noise,
                        snr_db=snr, statement_count=12,
                        stoi_mean=math.fsum(r['stoi'] for r in members) / 12,
                        stoi_min=min(r['stoi'] for r in members),
                        stoi_max=max(r['stoi'] for r in members),
                        estoi_mean=math.fsum(r['estoi'] for r in members) / 12,
                        estoi_min=min(r['estoi'] for r in members),
                        estoi_max=max(r['estoi'] for r in members)))
    return grouped


def csv_table(path, rows):
    with path.open('x', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def generate(run_id):
    version = engine.tool_version()
    manifests, entries, references, watched = completed_matrix(run_id)
    code = [Path(__file__).resolve(), Path(engine.__file__).resolve()]
    watched.update({path: digest(path) for path in code})
    rows = score_matrix(entries, references)
    groups = summaries(rows)
    if any(digest(path) != value for path, value in watched.items()):
        raise ValueError('Metric input or code changed during calculation.')
    eval_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:8]
    cache = ROOT / '.cache/noise_analysis'
    cache.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='wiener-metrics-', dir=cache))
    target = ROOT / 'experiment/evaluation/wiener_fixed' / eval_id
    try:
        csv_table(stage / 'conditions.csv', rows)
        csv_table(stage / 'group_summary.csv', groups)
        source_manifest = {f'{candidate}/{bpf}': dict(
            path=path.relative_to(ROOT).as_posix(), sha256=watched[path])
            for (candidate, bpf), (path, _) in manifests.items()}
        artifacts = {name: dict(size=(stage / name).stat().st_size,
                                sha256=digest(stage / name))
                     for name in ('conditions.csv', 'group_summary.csv')}
        record = dict(version=1, status='completed', evaluation_run_id=eval_id,
            processing_run_id=run_id, algorithm='wiener_fixed',
            planned_wavs=576, actual_scored_wavs=len(rows),
            planned_score_values=1152, actual_score_values=len(rows) * 2,
            group_count=len(groups), reference_count=len(references), tool_version=version,
            method=dict(sample_rate_hz=16000, reference='registered unfiltered Clean WAV',
                alignment='one absolute cross-correlation delay against the paired Butterworth input, reused for both Wiener candidates',
                max_delay_seconds=engine.DEFAULT_MAX_DELAY_SECONDS,
                interval='same complete overlapping Clean interval within each BPF/noise/SNR/statement pair',
                score='pystoi 0.4.1 STOI and ESTOI, raw coefficients'),
            sources=source_manifest, code_sha256={p.relative_to(ROOT).as_posix(): watched[p]
                                                 for p in code},
            artifacts=artifacts,
            selection_evaluation_split=None,
            interpretation='The same 12 statements and 144 mixture conditions were used for candidate selection and these paired scores; they are not independent final performance estimates.')
        if record['actual_scored_wavs'] != record['planned_wavs'] or record['actual_score_values'] != record['planned_score_values'] or len(groups) != 48:
            raise ValueError('Wiener metric result counts differ from plan.')
        with (stage / 'result.json').open('x', encoding='utf-8', newline='\n') as stream:
            json.dump(record, stream, ensure_ascii=False, allow_nan=False, indent=2)
            stream.write('\n')
        if target.exists():
            raise FileExistsError('Evaluation run already exists.')
        target.parent.mkdir(parents=True, exist_ok=True)
        stage.rename(target)
        return dict(status='completed', evaluation_run_id=eval_id,
            result=(target / 'result.json').relative_to(ROOT).as_posix(),
            conditions=(target / 'conditions.csv').relative_to(ROOT).as_posix(),
            group_summary=(target / 'group_summary.csv').relative_to(ROOT).as_posix(),
            scored_wavs=len(rows), score_values=len(rows) * 2, groups=len(groups))
    finally:
        if stage.exists():
            if stage.resolve().parent != cache.resolve():
                raise ValueError('Staging cleanup escaped project cache.')
            shutil.rmtree(stage)
