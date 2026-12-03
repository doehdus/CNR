"""Evaluate completed BPF01 -> author OM-LSA/IMCRA on paired Clean intervals."""
import csv
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import re
import shutil
import tempfile
import uuid

from . import calculate_metrics as engine
from .post_metrics import CONDITIONS, digest, inside, read, write_csv

ROOT = engine.PROJECT_ROOT
SOURCE_SHA256 = '947b8a662fc303c6935cc64a42d96f70d43f0f77ae517378562109e58757495c'


def paired_scores(clean, baseline, processed):
    _, _, alignment = engine.prepare_signals(clean, baseline, 16000, 16000)
    reference_start = alignment['reference_trim_start']
    target_start = alignment['compared_trim_start']
    count = min(alignment['samples'], len(processed)-target_start)
    if count <= 0 or len(processed) > len(baseline):
        raise ValueError('Processed audio has no valid shared interval.')
    reference = clean[reference_start:reference_start+count]
    before = engine.calculate_signals(reference, baseline[target_start:target_start+count], 16000)
    after = engine.calculate_signals(reference, processed[target_start:target_start+count], 16000)
    return dict(alignment_delay_samples=alignment['alignment_delay_samples'],
        reference_trim_start=reference_start, compared_trim_start=target_start, scored_samples=count,
        stoi=after['stoi'], estoi=after['estoi'], baseline_stoi=before['stoi'], baseline_estoi=before['estoi'],
        delta_stoi=after['stoi']-before['stoi'], delta_estoi=after['estoi']-before['estoi'])


def summarize(rows):
    fields = ('stoi', 'estoi', 'baseline_stoi', 'baseline_estoi', 'delta_stoi', 'delta_estoi')
    groups = []
    for noise in ('single', 'complex', 'changing'):
        for snr in (20, 10, 5, 0):
            members = [row for row in rows if row['noise'] == noise and row['snr_db'] == snr]
            if len(members) != 12:
                raise ValueError('Expected 12 paired statements per group.')
            groups.append(dict(noise=noise, snr_db=snr, statement_count=12,
                **{field+'_mean': math.fsum(row[field] for row in members)/12 for field in fields}))
    return groups


def generate(processing_run_id):
    if not re.fullmatch(r'\d{8}T\d{6}Z-[0-9a-f]{8}', processing_run_id):
        raise ValueError('An explicit completed OM-LSA processing run ID is required.')
    tool = engine.tool_version()
    manifest_path = inside(f'experiment/post/omlsa_imcra/bpf01/{processing_run_id}/result.json')
    manifest = read(manifest_path)
    if (manifest.get('status') != 'completed' or manifest.get('algorithm') != 'omlsa_imcra'
            or manifest.get('prefilter') != 'bpf01' or manifest.get('run_id') != processing_run_id
            or manifest.get('actual_count') != 144 or manifest.get('planned_count') != 144
            or manifest.get('author_source_sha256') != SOURCE_SHA256
            or manifest.get('headroom', {}).get('overflow_samples') != 0):
        raise ValueError('Completed 144-condition author OM-LSA/IMCRA run required.')
    bpf_path = inside(manifest['input_run'] + '/result.json')
    if digest(bpf_path) != manifest['input_result_sha256']:
        raise ValueError('BPF input manifest fingerprint changed.')
    bpf = read(bpf_path)
    if (bpf.get('status') != 'completed' or bpf.get('candidate', {}).get('id') != 'bpf01'
            or bpf.get('actual_count') != 144):
        raise ValueError('Completed BPF01 input required.')
    bpf_rows = {(r['noise'], r['snr_db'], r['statement']): r for r in bpf['conditions']}
    if len(bpf['conditions']) != 144 or set(bpf_rows) != CONDITIONS:
        raise ValueError('Incomplete BPF01 matrix.')
    registry_path = inside('data/metadata/inputs.json')
    registry = read(registry_path)
    registered = {r['source']: r for r in registry['files']}
    if registry['expected_count'] != 171 or len(registry['files']) != 171 or len(registered) != 171:
        raise ValueError('Complete input registry required.')
    code = [Path(__file__).resolve(), Path(engine.__file__).resolve(), Path(__file__).with_name('post_metrics.py')]
    watched = {p: digest(p) for p in [manifest_path, bpf_path, registry_path, *code]}
    # Verify all preserved processing artifacts, including the author and compatibility code.
    for relative, artifact in manifest['artifacts'].items():
        path = inside(manifest_path.parent.relative_to(ROOT).as_posix() + '/' + relative)
        if path.stat().st_size != artifact['size'] or digest(path) != artifact['sha256']:
            raise ValueError('Processing artifact changed: ' + relative)
        watched[path] = artifact['sha256']
    references, rows, seen = {}, [], set()
    for record in manifest['conditions']:
        key = record['noise'], record['snr_db'], record['statement']
        relative = f'{key[0]}/snr{key[1]:02d}/{key[2]}.wav'
        original = bpf_rows.get(key)
        if (key not in CONDITIONS or key in seen or original is None or record['output'] != relative
                or record['source'] != manifest['input_run']+'/'+relative
                or record['source_sha256'] != original['output_sha256']
                or record['input_sample_count'] != original['sample_count']):
            raise ValueError('Mismatched or duplicate OM-LSA condition.')
        seen.add(key)
        reference_relative = f'data/reference/{key[2]}.wav'
        if key[2] not in references:
            path = inside(reference_relative)
            expected = registered[reference_relative]
            audio = engine._read_wav(path)
            if audio.sha256 != expected['sha256'] or path.stat().st_size != expected['size']:
                raise ValueError('Clean reference changed.')
            references[key[2]] = audio
            watched[path] = audio.sha256
        reference = references[key[2]]
        baseline_path = inside(record['source'])
        output_path = inside(manifest_path.parent.relative_to(ROOT).as_posix()+'/'+relative)
        baseline, output = engine._read_wav(baseline_path), engine._read_wav(output_path)
        if (baseline.sha256 != record['source_sha256'] or output.sha256 != record['output_sha256']
                or any(a.sample_rate != 16000 for a in (reference, baseline, output))
                or baseline.signal.size != original['sample_count'] or reference.signal.size != baseline.signal.size
                or output.signal.size != record['sample_count']
                or not 0 <= baseline.signal.size-output.signal.size < 128):
            raise ValueError('WAV format, length or fingerprint changed.')
        watched.update({baseline_path: baseline.sha256, output_path: output.sha256})
        scores = paired_scores(reference.signal, baseline.signal, output.signal)
        rows.append(dict(algorithm='omlsa_imcra', prefilter='bpf01', noise=key[0], snr_db=key[1],
            statement=key[2], speaker=record['speaker'], reference=reference_relative,
            reference_sha256=reference.sha256, bpf_input=record['source'], bpf_input_sha256=baseline.sha256,
            compared=output_path.relative_to(ROOT).as_posix(), compared_sha256=output.sha256,
            sample_rate_hz=16000, input_sample_count=baseline.signal.size, output_sample_count=output.signal.size,
            unprocessed_tail_samples=baseline.signal.size-output.signal.size, **scores))
        if len(rows) % 12 == 0:
            print(f'OM-LSA paired STOI/ESTOI: {len(rows)}/144', flush=True)
    if seen != CONDITIONS:
        raise ValueError('Exactly 144 unique output conditions required.')
    groups = summarize(rows)
    if any(digest(path) != sha for path, sha in watched.items()):
        raise ValueError('A metric input or code changed during scoring.')
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ-') + uuid.uuid4().hex[:8]
    cache = ROOT / '.cache/noise_analysis'
    cache.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='omlsa-metrics-', dir=cache))
    target = ROOT / 'experiment/evaluation/omlsa_imcra' / run_id
    try:
        write_csv(stage/'conditions.csv', rows)
        write_csv(stage/'group_summary.csv', groups)
        snapshots = stage/'code/evaluation'
        snapshots.mkdir(parents=True)
        for path in code:
            shutil.copy2(path, snapshots/path.name)
            if digest(snapshots/path.name) != watched[path]:
                raise ValueError('Metric snapshot differs.')
        artifacts = {p.relative_to(stage).as_posix(): dict(size=p.stat().st_size, sha256=digest(p))
                     for p in stage.rglob('*') if p.is_file()}
        fields = ('stoi', 'estoi', 'baseline_stoi', 'baseline_estoi', 'delta_stoi', 'delta_estoi')
        result = dict(version=1, status='completed', evaluation_run_id=run_id,
            processing_run_id=processing_run_id, processing_result=manifest_path.relative_to(ROOT).as_posix(),
            processing_result_sha256=watched[manifest_path], tool_version=tool,
            planned_processed_wavs=144, actual_processed_wavs=len(rows),
            planned_processed_score_values=288, actual_processed_score_values=2*len(rows),
            planned_baseline_score_values=288, actual_baseline_score_values=2*len(rows),
            planned_groups=12, actual_groups=len(groups),
            overall={field+'_mean': math.fsum(row[field] for row in rows)/len(rows) for field in fields},
            method=dict(sample_rate_hz=16000, reference='registered unfiltered Clean reference',
                alignment='one ±0.5s absolute cross-correlation delay from BPF01, reused for OM-LSA',
                interval='same complete Clean overlap present in both BPF01 and author output; no tail padding',
                score='raw pystoi 0.4.1 STOI/ESTOI; paired BPF baseline freshly computed on the same interval'),
            artifacts=artifacts, selection_evaluation_split=manifest.get('selection_evaluation_split'),
            interpretation=manifest['interpretation'])
        with (stage/'result.json').open('x', encoding='utf-8', newline='\n') as stream:
            json.dump(result, stream, ensure_ascii=False, allow_nan=False, indent=2)
            stream.write('\n')
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            raise FileExistsError(target)
        stage.rename(target)
        return dict(status='completed', evaluation_run_id=run_id,
            result=(target/'result.json').relative_to(ROOT).as_posix(), processed_wavs=len(rows),
            processed_score_values=2*len(rows), baseline_score_values=2*len(rows), overall=result['overall'])
    finally:
        if stage.exists():
            if stage.resolve().parent != cache.resolve():
                raise ValueError('Unsafe metric cache cleanup.')
            shutil.rmtree(stage)
