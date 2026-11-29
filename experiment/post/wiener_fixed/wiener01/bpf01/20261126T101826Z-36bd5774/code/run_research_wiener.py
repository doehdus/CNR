"""Create and validate fixed Wiener WAVs from two explicit Butterworth runs."""
import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid

import numpy as np
import scipy

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE / 'wiener_fixed'))
from validate_wiener import compare
from run_research_ss import ROOT, digest, load_inputs, pcm16, read, safe

COMPILE_ARGUMENTS = ['-std=c99', '-Wall', '-Werror']
COMMON = dict(domain='power', sample_rate_hz=16000, frame_samples=512, hop_samples=256,
              window='hann_periodic', noise_interval_samples=[800, 7200], noise_frames=24,
              noise_update=False, prior_snr_smoothing=.98, minimum_amplitude_gain=.05,
              initial_prior_snr='positive_part_of_posterior_minus_one',
              prior_snr_method='decision_directed_previous_floored_gain_squared_times_previous_noisy_power',
              denominator_floor=1e-30, boundary='zeros_centered', padded=True,
              output_length='same_as_input', quantization='PCM16_round_halves_away_from_zero',
              extra_output_gain_db=0, volume_normalization=False,
              parameter_status='user_selected')
WEIGHTS = {'wiener01': 1., 'wiener02': 1.5}


def command(executable, source, candidate, weight, output=None):
    arguments = [str(executable), '--input', str(source)]
    arguments += ['--measure-only'] if output is None else ['--output', str(output)]
    result = json.loads(subprocess.run(arguments, check=True, capture_output=True, text=True).stdout)
    if (result.get('tool_version') != 'cnr-wiener-fixed/1' or result.get('candidate') != candidate
            or result.get('noise_weight') != weight or result.get('prior_smoothing') != .98
            or result.get('minimum_gain') != .05 or result.get('noise_frames') != 24
            or result.get('sample_rate_hz') != 16000
            or not isinstance(result.get('sample_count'), int) or result['sample_count'] < 7200
            or not isinstance(result.get('would_overflow_samples'), int)
            or result['would_overflow_samples'] < 0
            or any(not isinstance(result.get(key), (int, float)) or not math.isfinite(result[key])
                   or result[key] < 0 for key in ('input_peak', 'output_peak'))):
        raise ValueError('Invalid fixed Wiener C report.')
    return result


def generate(bpf1, bpf2):
    config = safe('code/config/workflow.json')
    workflow = read(config)
    expected = {candidate: dict(COMMON, noise_weight=weight)
                for candidate, weight in WEIGHTS.items()}
    if workflow['candidates']['wiener']['parameters'] != expected:
        raise ValueError('Workflow differs from the selected fixed Wiener settings.')
    compiler = ROOT / '.tools/tcc/tcc.exe'
    sources = {candidate: BASE / f'wiener_fixed/{candidate}/{candidate}.c'
               for candidate in WEIGHTS}
    common = BASE / 'wiener_fixed/common/wiener_engine.h'
    validator = BASE / 'wiener_fixed/validate_wiener.py'
    input_helper = BASE / 'run_research_ss.py'
    helper_validator = BASE / 'ss_fixed/validate_ss.py'
    code_files = [Path(__file__).resolve(), common, validator, input_helper,
                  helper_validator, *sources.values()]
    watch = {p: digest(p) for p in [config, compiler, *code_files]}
    groups = load_inputs([bpf1, bpf2], workflow, watch)
    cache = ROOT / '.cache/noise_analysis'
    cache.mkdir(parents=True, exist_ok=True)
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid.uuid4().hex[:8]
    executables = {candidate: cache / f'{candidate}-{run_id}.exe' for candidate in WEIGHTS}
    stage = Path(tempfile.mkdtemp(prefix='wiener-fixed-', dir=cache))
    summaries = []
    try:
        for candidate, source in sources.items():
            subprocess.run([str(compiler), *COMPILE_ARGUMENTS, str(source), '-o',
                            str(executables[candidate])], check=True)
        # The full matrix must pass headroom checks before the first WAV is saved.
        for group in groups:
            group['headroom'] = {}
            for candidate, weight in WEIGHTS.items():
                reports = [command(executables[candidate], item['source'], candidate, weight)
                           for item in group['items']]
                group['headroom'][candidate] = dict(checked_conditions=len(reports),
                    overflow_samples=sum(r['would_overflow_samples'] for r in reports),
                    max_output_peak=max(r['output_peak'] for r in reports))
        if any(group['headroom'][candidate]['overflow_samples']
               for group in groups for candidate in WEIGHTS):
            raise ValueError('Batch PCM16 overflow; no Wiener WAV saved or automatically attenuated.')
        for candidate, weight in WEIGHTS.items():
            for group in groups:
                directory = stage / candidate / group['bpf']
                rows = []
                for index, item in enumerate(group['items'], 1):
                    original = pcm16(item['source'])
                    noise, snr, statement = item['key']
                    output = directory / item['relative']
                    output.parent.mkdir(parents=True, exist_ok=True)
                    report = command(executables[candidate], item['source'], candidate,
                                     weight, output)
                    actual = pcm16(output)
                    validation = compare(original, actual, weight)
                    if (report['sample_count'] != len(original) or len(actual) != len(original)
                            or report['would_overflow_samples']):
                        raise ValueError('Wiener output length or overflow report differs.')
                    rows.append(dict(candidate=candidate, noise_weight=weight, noise=noise,
                        snr_db=snr, statement=statement, speaker=item['metadata']['speaker'],
                        source=item['source'].relative_to(ROOT).as_posix(),
                        source_sha256=watch[item['source']],
                        mixture_sha256=item['bpf_record']['source_sha256'],
                        output=item['relative'], output_sha256=digest(output),
                        size=output.stat().st_size, sample_count=len(actual),
                        output_peak=report['output_peak'], clipped_samples=0, **validation))
                    if index % 24 == 0:
                        print(f"{candidate}/{group['bpf']}: {index}/144 C WAVs validated", flush=True)
                snapshots = {}
                for source in code_files:
                    relative = source.relative_to(BASE)
                    destination = directory / 'code' / relative
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(source, destination)
                    if digest(destination) != watch[source]:
                        raise ValueError('Wiener code snapshot changed.')
                    snapshots[destination.relative_to(directory).as_posix()] = dict(
                        sha256=watch[source], size=destination.stat().st_size)
                record = dict(version=1, status='completed', run_id=run_id,
                    algorithm='wiener_fixed', candidate=candidate,
                    prefilter=group['candidate'], planned_count=144, actual_count=len(rows),
                    settings=expected[candidate], input_run=group['manifest'].parent.relative_to(ROOT).as_posix(),
                    input_result_sha256=watch[group['manifest']], workflow_sha256=watch[config],
                    input_registry_sha256=watch[safe(workflow['input_registry'])],
                    mixture_metadata_sha256=watch[safe(workflow['mixture_metadata'])],
                    selection_context=dict(parameter_source='user supplied Wiener 01/02 parameter table',
                        selection_evaluation_split=workflow.get('selection_evaluation_split'),
                        relationship='Same 12 statements and 144 conditions as candidate selection; independent final evaluation separation remains undecided.'),
                    environment=dict(python=sys.version, numpy=np.__version__, scipy=scipy.__version__,
                        compiler='.tools/tcc/tcc.exe', compiler_sha256=watch[compiler],
                        executable_sha256=digest(executables[candidate]),
                        compile_arguments=COMPILE_ARGUMENTS,
                        run_command=f'.venv/Scripts/python.exe code/post/run_research_wiener.py --bpf1 {bpf1} --bpf2 {bpf2}'),
                    validation=dict(method='independent SciPy STFT/ISTFT with PCM16 comparison',
                        tolerance_lsb=1, headroom=group['headroom'][candidate],
                        checked_conditions=len(rows),
                        max_abs_error_lsb=max(r['max_abs_error_lsb'] for r in rows),
                        differing_samples=sum(r['differing_samples'] for r in rows),
                        original_inputs_and_sources_unchanged=True),
                    objective_metric_values_generated=0, listening_responses_collected=0,
                    code=snapshots, conditions=rows)
                with (directory / 'result.json').open('x', encoding='utf-8', newline='\n') as stream:
                    json.dump(record, stream, ensure_ascii=False, allow_nan=False, indent=2)
                    stream.write('\n')
                summaries.append(dict(candidate=candidate, bpf=group['bpf'], run_id=run_id,
                                      actual_count=len(rows), validation=record['validation']))
        if any(digest(path) != value for path, value in watch.items()):
            raise ValueError('Wiener code, configuration or input changed during batch.')
        targets = [ROOT / 'experiment/post/wiener_fixed' / row['candidate'] /
                   row['bpf'] / run_id for row in summaries]
        if any(target.exists() for target in targets):
            raise FileExistsError('Completed Wiener run already exists.')
        for summary, target in zip(summaries, targets):
            target.parent.mkdir(parents=True, exist_ok=True)
            (stage / summary['candidate'] / summary['bpf']).rename(target)
            summary['result'] = (target / 'result.json').relative_to(ROOT).as_posix()
        return summaries
    finally:
        if stage.exists():
            if stage.resolve().parent != cache.resolve():
                raise ValueError('Staging cleanup escaped project cache.')
            shutil.rmtree(stage)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bpf1', required=True)
    parser.add_argument('--bpf2', required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(dict(status='completed', runs=generate(args.bpf1, args.bpf2)),
                         ensure_ascii=False))
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        detail = error.stderr if isinstance(error, subprocess.CalledProcessError) and error.stderr else str(error)
        print(json.dumps(dict(status='error', message=detail), ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)
