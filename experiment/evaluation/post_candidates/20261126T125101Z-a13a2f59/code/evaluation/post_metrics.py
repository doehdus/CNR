"""Score the complete paired Butterworth -> SS/Wiener output matrix."""
import csv
from datetime import datetime, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import tempfile
import uuid

from . import calculate_metrics as engine

ROOT = engine.PROJECT_ROOT
METHODS = {'ss_fixed': ('ss01', 'ss02'), 'wiener_fixed': ('wiener01', 'wiener02')}
FILTERS = ('bpf01', 'bpf02')
NOISES = ('single', 'complex', 'changing')
SNRS = (20, 10, 5, 0)
STATEMENTS = tuple(f'{kind}{number:02d}' for kind in ('instruction', 'warning')
                   for number in range(1, 7))
CONDITIONS = {(noise, snr, statement) for noise in NOISES for snr in SNRS
              for statement in STATEMENTS}


def digest(path):
    value = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(block)
    return value.hexdigest()


def inside(relative):
    if (not isinstance(relative, str) or not relative or '\\' in relative or ':' in relative
            or any(part in ('', '.', '..') for part in relative.split('/'))):
        raise ValueError('A safe project-relative path is required.')
    path = ROOT / relative
    if path.resolve() != path.absolute():
        raise ValueError('Metric input may not follow a symlink.')
    return path


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def validate(run_ids):
    if (set(run_ids) != set(METHODS) or any(not isinstance(run, str)
            or not re.fullmatch(r'\d{8}T\d{6}Z-[0-9a-f]{8}', run)
            for run in run_ids.values())):
        raise ValueError('Explicit completed SS and Wiener run IDs are required.')
    registry_path = inside('data/metadata/inputs.json')
    registry = read(registry_path)
    registered = {item['source']: item for item in registry.get('files', [])}
    if (registry.get('expected_count') != 171 or len(registry.get('files', [])) != 171
            or len(registered) != 171):
        raise ValueError('The complete 171-file registry is required.')
    workflow_path = inside('code/config/workflow.json')
    workflow = read(workflow_path)
    watched = {registry_path: digest(registry_path), workflow_path: digest(workflow_path)}
    references = {}
    for statement in STATEMENTS:
        relative = f'data/reference/{statement}.wav'
        path = inside(relative)
        item = registered.get(relative)
        if item is None or path.stat().st_size != item['size'] or digest(path) != item['sha256']:
            raise ValueError('Registered Clean WAV differs: ' + relative)
        audio = engine._read_wav(path)
        if audio.sample_rate != 16000:
            raise ValueError('Expected 16kHz Clean WAV.')
        references[statement] = (relative, audio)
        watched[path] = audio.sha256
    entries, manifests, sources = {}, {}, {}
    for method, candidates in METHODS.items():
        for candidate in candidates:
            for bpf in FILTERS:
                relative = f'experiment/post/{method}/{candidate}/{bpf}/{run_ids[method]}/result.json'
                manifest_path = inside(relative)
                manifest = read(manifest_path)
                if (manifest.get('status') != 'completed' or manifest.get('algorithm') != method
                        or manifest.get('candidate') != candidate
                        or manifest.get('run_id') != run_ids[method]
                        or manifest.get('prefilter', {}).get('id') != bpf
                        or manifest.get('planned_count') != 144 or manifest.get('actual_count') != 144
                        or manifest.get('settings') != workflow['candidates']['wiener' if method == 'wiener_fixed' else 'ss_fixed']['parameters'][candidate]):
                    raise ValueError('Incomplete or mismatched processing manifest: ' + relative)
                bpf_manifest = inside(manifest['input_run'] + '/result.json')
                if digest(bpf_manifest) != manifest['input_result_sha256']:
                    raise ValueError('Butterworth input manifest changed.')
                bpf_record = read(bpf_manifest)
                if (bpf_record.get('status') != 'completed' or bpf_record.get('candidate', {}).get('id') != bpf
                        or bpf_record.get('actual_count') != 144):
                    raise ValueError('Invalid Butterworth input identity.')
                bpf_rows = {(r['noise'], r['snr_db'], r['statement']): r
                            for r in bpf_record['conditions']}
                if len(bpf_rows) != 144 or set(bpf_rows) != CONDITIONS:
                    raise ValueError('Incomplete BPF input conditions.')
                rows = {}
                for row in manifest['conditions']:
                    key = row['noise'], row['snr_db'], row['statement']
                    expected_output = f'{key[0]}/snr{key[1]:02d}/{key[2]}.wav'
                    bpf_row = bpf_rows.get(key)
                    if (key not in CONDITIONS or key in rows or bpf_row is None
                            or row['output'] != expected_output
                            or row['source'] != (bpf_manifest.parent / expected_output).relative_to(ROOT).as_posix()
                            or row['source_sha256'] != bpf_row['output_sha256']
                            or row['sample_count'] != bpf_row['sample_count']):
                        raise ValueError('A postprocessing condition is paired with the wrong BPF WAV.')
                    output = inside(manifest_path.parent.relative_to(ROOT).as_posix() + '/' + expected_output)
                    if output.stat().st_size != row['size'] or digest(output) != row['output_sha256']:
                        raise ValueError('Postprocessed WAV changed: ' + str(output))
                    source = inside(row['source'])
                    if digest(source) != row['source_sha256']:
                        raise ValueError('Butterworth source WAV changed: ' + str(source))
                    rows[key] = (row, output)
                    watched[output] = row['output_sha256']
                    watched[source] = row['source_sha256']
                if set(rows) != CONDITIONS:
                    raise ValueError('Every candidate needs 144 distinct conditions.')
                entries[method, candidate, bpf] = rows
                manifests[method, candidate, bpf] = manifest_path
                watched[manifest_path] = digest(manifest_path)
                watched[bpf_manifest] = manifest['input_result_sha256']
                sources[bpf] = bpf_manifest
    for bpf in FILTERS:
        for key in CONDITIONS:
            rows = [entries[method, candidate, bpf][key][0]
                    for method, candidates in METHODS.items() for candidate in candidates]
            if len({(row['source'], row['source_sha256']) for row in rows}) != 1:
                raise ValueError('The four postprocessors do not share the same BPF input.')
    return entries, manifests, references, watched, workflow


def score(entries, references):
    rows = []
    for bpf in FILTERS:
        for noise in NOISES:
            for snr in SNRS:
                for statement in STATEMENTS:
                    key = noise, snr, statement
                    reference_relative, reference = references[statement]
                    first = entries['ss_fixed', 'ss01', bpf][key][0]
                    bpf_path = inside(first['source'])
                    baseline = engine._read_wav(bpf_path)
                    if (baseline.sample_rate != 16000 or baseline.signal.size != reference.signal.size
                            or baseline.sha256 != first['source_sha256']):
                        raise ValueError('BPF source and Clean reference do not match.')
                    _, _, alignment = engine.prepare_signals(reference.signal, baseline.signal,
                        16000, 16000, max_delay_seconds=engine.DEFAULT_MAX_DELAY_SECONDS)
                    clean_start = alignment['reference_trim_start']
                    compared_start = alignment['compared_trim_start']
                    samples = alignment['samples']
                    clean = reference.signal[clean_start:clean_start + samples]
                    for method, candidates in METHODS.items():
                        for candidate in candidates:
                            record, path = entries[method, candidate, bpf][key]
                            audio = engine._read_wav(path)
                            if (audio.sample_rate != 16000 or audio.signal.size != baseline.signal.size
                                    or audio.sha256 != record['output_sha256']):
                                raise ValueError('Candidate WAV format or fingerprint changed.')
                            compared = audio.signal[compared_start:compared_start + samples]
                            values = engine.calculate_signals(clean, compared, 16000)
                            rows.append(dict(algorithm=method, candidate=candidate, prefilter=bpf,
                                noise=noise, snr_db=snr, statement=statement, speaker=record['speaker'],
                                reference=reference_relative, reference_sha256=reference.sha256,
                                bpf_input=first['source'], bpf_input_sha256=first['source_sha256'],
                                compared=path.relative_to(ROOT).as_posix(), compared_sha256=audio.sha256,
                                sample_rate_hz=16000,
                                alignment_delay_samples=alignment['alignment_delay_samples'],
                                reference_trim_start=clean_start, compared_trim_start=compared_start,
                                scored_samples=samples, stoi=values['stoi'], estoi=values['estoi']))
                print(f'{bpf}: {noise} / {snr} dB, all four postprocessors scored', flush=True)
    if len(rows) != 1152:
        raise ValueError('Expected 1,152 scored WAVs.')
    return rows


def summarize(rows):
    grouped = []
    for method, candidates in METHODS.items():
        for candidate in candidates:
            for bpf in FILTERS:
                for noise in NOISES:
                    for snr in SNRS:
                        members = [r for r in rows if (r['algorithm'], r['candidate'], r['prefilter'],
                                   r['noise'], r['snr_db']) == (method, candidate, bpf, noise, snr)]
                        if len(members) != 12:
                            raise ValueError('Expected twelve paired statements per group.')
                        grouped.append(dict(algorithm=method, candidate=candidate, prefilter=bpf,
                            noise=noise, snr_db=snr, statement_count=12,
                            stoi_mean=math.fsum(r['stoi'] for r in members)/12,
                            stoi_min=min(r['stoi'] for r in members),
                            stoi_max=max(r['stoi'] for r in members),
                            estoi_mean=math.fsum(r['estoi'] for r in members)/12,
                            estoi_min=min(r['estoi'] for r in members),
                            estoi_max=max(r['estoi'] for r in members)))
    return grouped


def write_csv(path, rows):
    with path.open('x', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def generate(ss_run_id, wiener_run_id):
    tool = engine.tool_version()
    run_ids = {'ss_fixed': ss_run_id, 'wiener_fixed': wiener_run_id}
    entries, manifests, references, watched, workflow = validate(run_ids)
    code = [Path(__file__).resolve(), Path(engine.__file__).resolve()]
    watched.update({path: digest(path) for path in code})
    rows = score(entries, references)
    groups = summarize(rows)
    if any(digest(path) != value for path, value in watched.items()):
        raise ValueError('A source WAV, manifest or metric implementation changed during scoring.')
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:8]
    cache = ROOT / '.cache/noise_analysis'
    cache.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='post-metrics-', dir=cache))
    target = ROOT / 'experiment/evaluation/post_candidates' / run_id
    try:
        write_csv(stage / 'conditions.csv', rows)
        write_csv(stage / 'group_summary.csv', groups)
        snapshots = stage / 'code/evaluation'
        snapshots.mkdir(parents=True)
        for path in code:
            shutil.copy2(path, snapshots / path.name)
            if digest(snapshots / path.name) != watched[path]:
                raise ValueError('Metric source snapshot differs.')
        artifacts = {p.relative_to(stage).as_posix(): dict(size=p.stat().st_size,
                     sha256=digest(p)) for p in stage.rglob('*') if p.is_file()}
        manifest = dict(version=1, status='completed', evaluation_run_id=run_id,
            processing_runs=run_ids, planned_scored_wavs=1152, actual_scored_wavs=len(rows),
            planned_score_values=2304, actual_score_values=2*len(rows),
            planned_groups=96, actual_groups=len(groups), reference_count=len(references),
            tool_version=tool, method=dict(sample_rate_hz=16000,
                clean_reference='registered unfiltered Clean WAV',
                alignment='one absolute cross-correlation delay from paired Butterworth WAV, reused for SS 01/02 and Wiener 01/02',
                max_delay_seconds=engine.DEFAULT_MAX_DELAY_SECONDS,
                interval='complete Clean overlap shared by all four postprocessors of each BPF/noise/SNR/statement condition',
                score='raw pystoi 0.4.1 STOI and ESTOI coefficients'),
            source_manifests={f'{method}/{candidate}/{bpf}': dict(
                path=path.relative_to(ROOT).as_posix(), sha256=watched[path])
                for (method, candidate, bpf), path in manifests.items()},
            input_registry_sha256=watched[inside('data/metadata/inputs.json')],
            workflow_sha256=watched[inside('code/config/workflow.json')],
            code_sha256={path.relative_to(ROOT).as_posix(): watched[path] for path in code},
            artifacts=artifacts, selection_evaluation_split=workflow.get('selection_evaluation_split'),
            interpretation='Same 12 statements and 144 mixtures were used for candidate setting; paired diagnostic scores are not independent final evaluation evidence.')
        if (manifest['planned_scored_wavs'] != manifest['actual_scored_wavs']
                or manifest['planned_score_values'] != manifest['actual_score_values']
                or manifest['planned_groups'] != manifest['actual_groups']):
            raise ValueError('Metric result counts differ from plan.')
        with (stage / 'result.json').open('x', encoding='utf-8', newline='\n') as stream:
            json.dump(manifest, stream, ensure_ascii=False, allow_nan=False, indent=2)
            stream.write('\n')
        if target.exists():
            raise FileExistsError('Completed metric run already exists.')
        target.parent.mkdir(parents=True, exist_ok=True)
        stage.rename(target)
        return dict(status='completed', evaluation_run_id=run_id,
            result=(target/'result.json').relative_to(ROOT).as_posix(),
            conditions=(target/'conditions.csv').relative_to(ROOT).as_posix(),
            group_summary=(target/'group_summary.csv').relative_to(ROOT).as_posix(),
            scored_wavs=len(rows), score_values=len(rows)*2, groups=len(groups))
    finally:
        if stage.exists():
            if stage.resolve().parent != cache.resolve():
                raise ValueError('Metric staging cleanup escaped project cache.')
            shutil.rmtree(stage)
