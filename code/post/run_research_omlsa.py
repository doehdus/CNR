"""Run Cohen's original OM-LSA/IMCRA on an explicit completed BPF01 run."""
import argparse
import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid
import wave

import numpy as np
from scipy.signal.windows import hamming, hann

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from common.inputs import CONDITIONS, ROOT, digest, pcm16, read, safe
from omlsa_imcra.profiles import CONFIG, CANDIDATES, configured_source, load_profile

SOURCE_SHA256 = '947b8a662fc303c6935cc64a42d96f70d43f0f77ae517378562109e58757495c'
ASSETS = BASE / 'omlsa_imcra'


def write_json(path, value):
    with path.open('x', encoding='utf-8', newline='\n') as stream:
        json.dump(value, stream, ensure_ascii=False, allow_nan=False, indent=2)
        stream.write('\n')


def validate_inputs(bpf):
    workflow_path = safe('code/config/workflow.json')
    registry_path = safe('data/metadata/inputs.json')
    workflow, registry = read(workflow_path), read(registry_path)
    watched = {p: digest(p) for p in (workflow_path, registry_path)}
    metadata_path = safe(workflow['mixture_metadata'])
    watched[metadata_path] = digest(metadata_path)
    with metadata_path.open(encoding='utf-8-sig', newline='') as stream:
        metadata_rows = list(csv.DictReader(stream))
    metadata = {row['file']: row for row in metadata_rows}
    if len(metadata_rows) != 144 or len(metadata) != 144:
        raise ValueError('Complete unique mixture metadata required.')
    records = registry['files']
    if registry['expected_count'] != 171 or len(records) != 171:
        raise ValueError('Expected the full 171-file registry.')
    registered = {}
    for row in records:
        source = safe(row['source'])
        if row['source'] in registered or source.stat().st_size != row['size'] or digest(source) != row['sha256']:
            raise ValueError('Registered input differs: ' + row['source'])
        registered[row['source']] = row
        watched[source] = row['sha256']
    manifest_path = safe(bpf.rstrip('/') + '/result.json')
    manifest = read(manifest_path)
    watched[manifest_path] = digest(manifest_path)
    expected = workflow['candidates']['butterworth']['parameters']['bpf01']
    if (manifest.get('status') != 'completed' or manifest.get('actual_count') != 144
            or manifest.get('planned_count') != 144 or manifest.get('candidate', {}).get('id') != 'bpf01'
            or any(manifest['candidate'].get(k) != v for k, v in expected.items())):
        raise ValueError('Explicit completed user-selected BPF01 run required.')
    items, seen = [], set()
    for row in manifest['conditions']:
        key = row['noise'], row['snr_db'], row['statement']
        relative = f'{key[0]}/snr{key[1]:02d}/{key[2]}.wav'
        mixture = 'data/mixtures/' + relative
        source = safe(manifest_path.parent.relative_to(ROOT).as_posix() + '/' + relative)
        signal = pcm16(source)
        reference = safe(f'data/reference/{key[2]}.wav')
        meta = metadata.get('mixtures/' + relative, {})
        if (key not in CONDITIONS or key in seen or row['output'] != relative
                or row['source'] != mixture or row['source_sha256'] != registered[mixture]['sha256']
                or digest(source) != row['output_sha256'] or source.stat().st_size != row['size']
                or signal.size != row['sample_count'] or pcm16(reference).size != signal.size
                or meta.get('sha256') != row['source_sha256'] or not meta.get('speaker')):
            raise ValueError('BPF01 condition or WAV fingerprint differs: ' + relative)
        watched[source] = row['output_sha256']
        seen.add(key)
        items.append(dict(record=row, source=source, relative=relative, samples=signal.size, speaker=meta['speaker']))
    if seen != CONDITIONS:
        raise ValueError('Exactly 144 unique paired conditions required.')
    return items, manifest_path, watched, workflow


def canonical_wav(path, samples):
    with wave.open(str(path), 'wb') as stream:
        stream.setparams((1, 2, 16000, len(samples), 'NONE', 'not compressed'))
        stream.writeframes(np.asarray(samples, dtype='<i2').tobytes())


def author_pcm(raw, input_samples, report):
    data = raw.read_bytes()
    expected = ((input_samples - 384) // 128) * 128 + 384
    if (data[:4] != b'RIFF' or data[8:12] != b'WAVE' or data[12:16] != b'fmt '
            or data[36:40] != b'data' or len(data) != 44 + 2 * expected
            or report['sample_count'] != expected or report['overflow_samples'] != 0
            or not np.isfinite(report['peak']) or not 0 <= input_samples - expected < 128):
        raise ValueError('Author output size/header/headroom differs from the original framing.')
    return np.frombuffer(data[44:], dtype='<i2').copy()


def generate(bpf, matlab, candidate='OM_LSA_IMCRA01'):
    items, input_manifest, watched, workflow = validate_inputs(bpf)
    config, profile, parameters = load_profile(candidate)
    source = ASSETS / 'reference/omlsa.m'
    if digest(source) != SOURCE_SHA256:
        raise ValueError('Author source fingerprint changed.')
    configured, parameter_edits = configured_source(source.read_bytes(), candidate)
    sources = [Path(__file__).resolve(), BASE / 'common/inputs.py', source, CONFIG,
               ASSETS / 'profiles.py',
               ASSETS / 'matlab/legacy_io.m.txt', ASSETS / 'matlab/run_omlsa_batch.m',
               ASSETS / 'provenance.json']
    watched.update({p: digest(p) for p in sources})
    if 'design_basis' in profile:
        evidence = safe(profile['design_basis']['source'])
        if digest(evidence) != profile['design_basis']['source_sha256']:
            raise ValueError('Registered profile analysis evidence changed.')
        watched[evidence] = digest(evidence)
    matlab = Path(matlab).resolve(strict=True)
    cache = ROOT / '.cache/noise_analysis'
    cache.mkdir(parents=True, exist_ok=True)
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ-') + uuid.uuid4().hex[:8]
    stage = Path(tempfile.mkdtemp(prefix='omlsa-', dir=cache))
    target = ROOT / 'experiment/post/omlsa_imcra' / candidate / 'bpf01' / run_id
    try:
        compatibility = stage / 'compatibility'
        compatibility.mkdir()
        # Candidate 01 preserves the source prefix; 02 replaces only declared assignments.
        (compatibility / 'omlsa.m').write_bytes(configured + (ASSETS / 'matlab/legacy_io.m.txt').read_bytes())
        jobs = []
        for index, item in enumerate(items):
            fin, fout = stage / f'input-{index:03d}', stage / f'raw-{index:03d}'
            original = pcm16(item['source'])
            canonical_wav(fin.with_suffix('.wav'), original)
            if not np.array_equal(pcm16(fin.with_suffix('.wav')), original):
                raise ValueError('Canonical input changed PCM samples.')
            jobs.append(dict(fin=fin.as_posix(), fout=fout.as_posix()))
        job_file, report_file = stage / 'jobs.json', stage / 'report.json'
        write_json(job_file, dict(compatibility_directory=compatibility.as_posix(), inputs=jobs,
            parameters=parameters, report=report_file.as_posix()))
        quote = lambda p: str(p).replace("'", "''")
        command = f"addpath('{quote(ASSETS / 'matlab')}'); run_omlsa_batch('{quote(job_file)}')"
        print(f'{candidate}: validated 171 registered inputs and 144 BPF01 WAVs; starting MATLAB.', flush=True)
        subprocess.run([str(matlab), '-batch', command], check=True, cwd=ROOT)
        report = read(report_file)
        reports = report['reports']
        if len(reports) != 144 or report.get('parameters') != parameters:
            raise ValueError('Incomplete MATLAB batch or actual parameter mismatch.')
        window_errors = {}
        for name, expected_window in dict(hamming512=hamming(512), hanning3=hann(5)[1:-1],
                                          hanning31=hann(33)[1:-1]).items():
            actual_window = np.asarray(report['windows'][name]).reshape(-1)
            if actual_window.shape != expected_window.shape:
                raise ValueError('Legacy window size differs.')
            error = float(np.max(np.abs(actual_window-expected_window)))
            if error > 2e-15:
                raise ValueError('Legacy window coefficients differ from independent equations.')
            window_errors[name] = error
        # Validate the entire batch before writing the first completed WAV.
        signals = [author_pcm(Path(job['fout'] + '.wav'), item['samples'], record)
                   for job, item, record in zip(jobs, items, reports)]
        output_stage = stage / 'completed'
        output_stage.mkdir()
        rows = []
        for item, samples, diagnostic in zip(items, signals, reports):
            output = output_stage / item['relative']
            output.parent.mkdir(parents=True, exist_ok=True)
            canonical_wav(output, samples)
            if not np.array_equal(pcm16(output), samples):
                raise ValueError('Output WAV differs from author PCM bytes.')
            row = item['record']
            rows.append(dict(noise=row['noise'], snr_db=row['snr_db'], statement=row['statement'], speaker=item['speaker'],
                source=item['source'].relative_to(ROOT).as_posix(), source_sha256=watched[item['source']],
                input_sample_count=item['samples'], sample_count=len(samples),
                unprocessed_tail_samples=item['samples']-len(samples), output=item['relative'],
                size=output.stat().st_size, output_sha256=digest(output),
                output_peak=diagnostic['peak'], overflow_samples=diagnostic['overflow_samples']))
        for path in sources:
            destination = output_stage / path.relative_to(ROOT)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, destination)
            if digest(destination) != watched[path]:
                raise ValueError('Processing code snapshot differs.')
        generated = output_stage / 'code/post/omlsa_imcra/compatible/omlsa.m'
        generated.parent.mkdir(parents=True)
        shutil.copy2(compatibility / 'omlsa.m', generated)
        if any(digest(path) != sha for path, sha in watched.items()):
            raise ValueError('Input or processing code changed during MATLAB batch.')
        artifacts = {p.relative_to(output_stage).as_posix(): dict(size=p.stat().st_size, sha256=digest(p))
                     for p in output_stage.rglob('*') if p.is_file()}
        manifest = dict(version=2, status='completed', algorithm='omlsa_imcra', candidate=candidate,
            prefilter='bpf01', run_id=run_id,
            planned_count=144, actual_count=len(rows), input_run=input_manifest.parent.relative_to(ROOT).as_posix(),
            input_result_sha256=watched[input_manifest], author_source_sha256=SOURCE_SHA256,
            provenance=read(ASSETS / 'provenance.json'), matlab_version=report['matlab_version'],
            parameters=parameters, parameter_edits=parameter_edits,
            candidate_catalog_sha256=watched[CONFIG], profile=profile,
            data_relationship=config['data_relationship'],
            matlab_executable=str(matlab), matlab_executable_sha256=digest(matlab),
            window_verification=dict(reference='SciPy symmetric Hamming and interior Hann(n+2)',
                maximum_absolute_errors=window_errors, installed_matlab_toolbox_comparison=False),
            settings=dict(parameter_source=profile['description'], frame_samples=512, overlap_samples=384,
                hop_samples=128, window='author normalized symmetric Hamming', nonstat=parameters['nonstat'],
                broad_flag=parameters['broad_flag'], tone_flag=parameters['tone_flag'], noise_estimator='author IMCRA adaptive updates',
                extra_output_gain_db=0, volume_normalization=False,
                framing='author complete frames; no padding of unprocessed final 0..127 samples',
                output_container='corrected RIFF lengths; original fwrite int16 PCM bytes unchanged'),
            headroom=dict(checked_conditions=144, overflow_samples=sum(r['overflow_samples'] for r in reports),
                max_output_peak=max(r['peak'] for r in reports)),
            conditions=rows, artifacts=artifacts,
            selection_evaluation_split=workflow.get('selection_evaluation_split'),
            interpretation='Same 12 statements and 144 mixture conditions used for BPF selection; not independent final evaluation.')
        write_json(output_stage / 'result.json', manifest)
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            raise FileExistsError(target)
        output_stage.rename(target)
        return dict(status='completed', candidate=candidate, run_id=run_id,
            result=(target/'result.json').relative_to(ROOT).as_posix(), wavs=len(rows))
    finally:
        if stage.exists():
            if stage.resolve().parent != cache.resolve():
                raise ValueError('Unsafe processing cache cleanup.')
            shutil.rmtree(stage)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bpf1', required=True, help='Explicit completed BPF01 run directory.')
    parser.add_argument('--matlab', required=True, help='MATLAB executable for the author MATLAB implementation.')
    parser.add_argument('--candidate', choices=CANDIDATES, default='OM_LSA_IMCRA01')
    args = parser.parse_args()
    print(json.dumps(generate(args.bpf1, args.matlab, args.candidate), ensure_ascii=False))


if __name__ == '__main__':
    main()
