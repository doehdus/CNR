"""Paired STOI/ESTOI for the declared default and project OM-LSA candidates."""
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import shutil
import tempfile
import uuid

from . import calculate_metrics as engine
from .post_metrics import CONDITIONS, digest, inside, read, write_csv
from post.omlsa_imcra.profiles import CONFIG, CANDIDATES, SOURCE_SHA256, configured_source, load_profile

ROOT = engine.PROJECT_ROOT
FIELDS = ('stoi01', 'estoi01', 'stoi02', 'estoi02', 'delta_stoi', 'delta_estoi')


def validate_run(relative, candidate, catalog, watched):
    path = inside(relative)
    result = read(path)
    watched[path] = digest(path)
    if (result.get('status') != 'completed' or result.get('algorithm') != 'omlsa_imcra'
            or result.get('prefilter') != 'bpf01' or result.get('planned_count') != 144
            or result.get('actual_count') != 144 or result.get('author_source_sha256') != SOURCE_SHA256
            or result.get('headroom', {}).get('overflow_samples') != 0):
        raise ValueError('A complete unclipped author OM-LSA run is required.')
    _, profile, expected_parameters = load_profile(candidate)
    if 'candidate' in result:
        if (result['candidate'] != candidate or result.get('parameters') != expected_parameters
                or result.get('candidate_catalog_sha256') != digest(CONFIG)):
            raise ValueError('Processing candidate or parameters differ from the declared catalog.')
    elif (candidate != CANDIDATES[0] or relative != profile['existing_processing_result']
            or watched[path] != profile['existing_processing_result_sha256']):
        raise ValueError('Unlabeled legacy run is not the registered default result.')
    for name, artifact in result['artifacts'].items():
        artifact_path = inside(path.parent.relative_to(ROOT).as_posix()+'/'+name)
        if artifact_path.stat().st_size != artifact['size'] or digest(artifact_path) != artifact['sha256']:
            raise ValueError('Processing artifact differs: ' + name)
        watched[artifact_path] = artifact['sha256']
    prefix = path.parent/'code/post/omlsa_imcra'
    original = (prefix/'reference/omlsa.m').read_bytes()
    expected_source, expected_edits = configured_source(original, candidate)
    compiled = (prefix/'compatible/omlsa.m').read_bytes()
    if compiled != expected_source+(prefix/'matlab/legacy_io.m.txt').read_bytes():
        raise ValueError('Compiled source contains undeclared changes.')
    if result.get('version', 1) >= 2 and result.get('parameter_edits') != expected_edits:
        raise ValueError('Recorded parameter changes differ from the compiled source.')
    rows = {}
    for row in result['conditions']:
        key = row['noise'], row['snr_db'], row['statement']
        name = f'{key[0]}/snr{key[1]:02d}/{key[2]}.wav'
        if (key not in CONDITIONS or key in rows or row['output'] != name
                or row['source'] != result['input_run']+'/'+name
                or row.get('overflow_samples') != 0):
            raise ValueError('Duplicate or mismatched processing condition.')
        output = inside(path.parent.relative_to(ROOT).as_posix()+'/'+name)
        if output.stat().st_size != row['size'] or digest(output) != row['output_sha256']:
            raise ValueError('Output WAV fingerprint differs from its condition record.')
        rows[key] = (row, output)
    if set(rows) != CONDITIONS:
        raise ValueError('Exactly 144 unique conditions required per candidate.')
    return path, result, rows


def paired_scores(clean, baseline, output01, output02):
    _, _, alignment = engine.prepare_signals(clean, baseline, 16000, 16000)
    clean_start, target_start = alignment['reference_trim_start'], alignment['compared_trim_start']
    if any(len(output) > len(baseline) for output in (output01, output02)):
        raise ValueError('An output extends beyond the registered input.')
    count = min(alignment['samples'], len(output01)-target_start, len(output02)-target_start)
    if count <= 0:
        raise ValueError('Candidate outputs have no common Clean interval.')
    reference = clean[clean_start:clean_start+count]
    scores = [engine.calculate_signals(reference, output[target_start:target_start+count], 16000)
              for output in (output01, output02)]
    return dict(alignment_delay_samples=alignment['alignment_delay_samples'],
        reference_trim_start=clean_start, compared_trim_start=target_start, scored_samples=count,
        stoi01=scores[0]['stoi'], estoi01=scores[0]['estoi'],
        stoi02=scores[1]['stoi'], estoi02=scores[1]['estoi'],
        delta_stoi=scores[1]['stoi']-scores[0]['stoi'], delta_estoi=scores[1]['estoi']-scores[0]['estoi'])


def summary(rows):
    if not rows:
        raise ValueError('Cannot summarize empty scores.')
    result = {field+'_mean': math.fsum(row[field] for row in rows)/len(rows) for field in FIELDS}
    for metric in ('stoi', 'estoi'):
        differences = [row['delta_'+metric] for row in rows]
        result.update({metric+'_improved_conditions': sum(value > 1e-12 for value in differences),
                       metric+'_worsened_conditions': sum(value < -1e-12 for value in differences),
                       metric+'_unchanged_conditions': sum(abs(value) <= 1e-12 for value in differences)})
    return result


def generate(result01, result02):
    catalog, _, _ = load_profile(CANDIDATES[0])
    tool = engine.tool_version()
    code = [Path(__file__).resolve(), Path(engine.__file__).resolve(), Path(__file__).with_name('post_metrics.py'),
            ROOT/'code/post/omlsa_imcra/profiles.py', CONFIG]
    watched = {p: digest(p) for p in code}
    runs = [validate_run(relative, candidate, catalog, watched)
            for relative, candidate in zip((result01, result02), CANDIDATES)]
    if (runs[0][1]['input_run'] != runs[1][1]['input_run']
            or runs[0][1]['input_result_sha256'] != runs[1][1]['input_result_sha256']):
        raise ValueError('Both candidates must use the exact same BPF01 run.')
    bpf_path = inside(runs[0][1]['input_run']+'/result.json')
    watched[bpf_path] = digest(bpf_path)
    bpf = read(bpf_path)
    if (watched[bpf_path] != runs[0][1]['input_result_sha256'] or bpf.get('status') != 'completed'
            or bpf.get('actual_count') != 144 or bpf.get('candidate', {}).get('id') != 'bpf01'):
        raise ValueError('BPF01 input run changed.')
    bpf_rows = {(r['noise'], r['snr_db'], r['statement']): r for r in bpf['conditions']}
    if len(bpf['conditions']) != 144 or set(bpf_rows) != CONDITIONS:
        raise ValueError('Incomplete BPF01 input matrix.')
    registry_path = inside('data/metadata/inputs.json')
    watched[registry_path] = digest(registry_path)
    registry = read(registry_path)
    registered = {row['source']: row for row in registry['files']}
    if len(registry['files']) != 171 or len(registered) != 171:
        raise ValueError('Complete input registry required.')
    references, rows = {}, []
    for key in sorted(CONDITIONS):
        records = [run[2][key] for run in runs]
        first, second = records[0][0], records[1][0]
        original = bpf_rows[key]
        if (first['source_sha256'] != second['source_sha256']
                or first['source_sha256'] != original['output_sha256']
                or first['source'] != second['source'] or first['speaker'] != second['speaker']):
            raise ValueError('Candidates are paired with different BPF conditions.')
        reference_relative = f'data/reference/{key[2]}.wav'
        if key[2] not in references:
            path = inside(reference_relative)
            audio = engine._read_wav(path)
            expected = registered[reference_relative]
            if audio.sha256 != expected['sha256'] or path.stat().st_size != expected['size']:
                raise ValueError('Registered Clean reference changed.')
            watched[path] = audio.sha256
            references[key[2]] = audio
        reference = references[key[2]]
        baseline_path = inside(first['source'])
        baseline = engine._read_wav(baseline_path)
        outputs = [engine._read_wav(path) for _, path in records]
        expected_samples = ((baseline.signal.size-384)//128)*128+384
        if (baseline.sha256 != first['source_sha256'] or baseline.signal.size != original['sample_count']
                or reference.signal.size != baseline.signal.size
                or any(audio.sample_rate != 16000 for audio in [reference, baseline, *outputs])
                or any(audio.signal.size != expected_samples or audio.sha256 != record['output_sha256']
                       or record['sample_count'] != expected_samples or record['input_sample_count'] != baseline.signal.size
                       for audio, (record, _) in zip(outputs, records))):
            raise ValueError('Candidate WAV format, hash, length or framing changed.')
        watched[baseline_path] = baseline.sha256
        scores = paired_scores(reference.signal, baseline.signal, outputs[0].signal, outputs[1].signal)
        rows.append(dict(noise=key[0], snr_db=key[1], statement=key[2], speaker=first['speaker'],
            reference=reference_relative, reference_sha256=reference.sha256,
            bpf_input=first['source'], bpf_input_sha256=baseline.sha256,
            output01=records[0][1].relative_to(ROOT).as_posix(), output01_sha256=outputs[0].sha256,
            output02=records[1][1].relative_to(ROOT).as_posix(), output02_sha256=outputs[1].sha256,
            sample_rate_hz=16000, input_sample_count=baseline.signal.size, output_sample_count=expected_samples, **scores))
        if len(rows) % 12 == 0:
            print(f'OM_LSA_IMCRA01 vs 02: {len(rows)}/144 paired conditions', flush=True)
    groups = []
    for noise in ('single', 'complex', 'changing'):
        for snr in (20, 10, 5, 0):
            members = [row for row in rows if row['noise'] == noise and row['snr_db'] == snr]
            if len(members) != 12:
                raise ValueError('Expected 12 paired statements in each group.')
            groups.append(dict(noise=noise, snr_db=snr, statement_count=12, **summary(members)))
    if any(digest(path) != sha for path, sha in watched.items()):
        raise ValueError('A comparison input, configuration or implementation changed during scoring.')
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ-')+uuid.uuid4().hex[:8]
    cache = ROOT/'.cache/noise_analysis'
    cache.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='omlsa-comparison-', dir=cache))
    target = ROOT/'experiment/evaluation/omlsa_imcra/comparison'/run_id
    try:
        write_csv(stage/'conditions.csv', rows)
        write_csv(stage/'group_summary.csv', groups)
        for path in code:
            destination = stage/path.relative_to(ROOT)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, destination)
            if digest(destination) != watched[path]:
                raise ValueError('Comparison code snapshot differs.')
        artifacts = {p.relative_to(stage).as_posix(): dict(size=p.stat().st_size, sha256=digest(p))
                     for p in stage.rglob('*') if p.is_file()}
        result = dict(version=1, status='completed', evaluation_run_id=run_id,
            candidates={candidate: dict(processing_result=path.relative_to(ROOT).as_posix(),
                processing_result_sha256=watched[path], parameters=load_profile(candidate)[2])
                for candidate, (path, _, _) in zip(CANDIDATES, runs)},
            planned_conditions=144, actual_conditions=len(rows), planned_scored_wavs=288,
            actual_scored_wavs=2*len(rows), planned_score_values=576, actual_score_values=4*len(rows),
            planned_groups=12, actual_groups=len(groups), tool_version=tool,
            overall=summary(rows),
            by_noise={noise: summary([r for r in rows if r['noise'] == noise]) for noise in ('single','complex','changing')},
            method=dict(reference='registered unfiltered Clean', sample_rate_hz=16000,
                alignment='one absolute cross-correlation delay from common BPF01 input, ±0.5 seconds',
                interval='same Clean samples and target start for both candidates; no output padding or independent delay search',
                difference='02 minus 01', score='raw pystoi 0.4.1 STOI and ESTOI'),
            data_relationship=catalog['data_relationship'], artifacts=artifacts,
            interpretation='One analysis-led engineering candidate on reused research data; no claim of an optimum or independent final evaluation.')
        with (stage/'result.json').open('x',encoding='utf-8',newline='\n') as stream:
            json.dump(result,stream,ensure_ascii=False,allow_nan=False,indent=2)
            stream.write('\n')
        target.parent.mkdir(parents=True,exist_ok=True)
        if target.exists():
            raise FileExistsError(target)
        stage.rename(target)
        return dict(status='completed', evaluation_run_id=run_id,
            result=(target/'result.json').relative_to(ROOT).as_posix(), overall=result['overall'])
    finally:
        if stage.exists():
            if stage.resolve().parent != cache.resolve():
                raise ValueError('Unsafe comparison cache cleanup.')
            shutil.rmtree(stage)
