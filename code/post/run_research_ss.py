"""Port-validation batch: C writes WAVs, Python validates and preserves evidence.

Explicit completed Butterworth run paths are required; no latest/archived fallback.
No objective metrics, web export or listening responses are produced here.
"""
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
sys.path.insert(0, str(BASE))
sys.path.insert(0, str(BASE/'ss_fixed'))
from validate_ss import compare
from common.inputs import ROOT, CONDITIONS, digest, read, safe, pcm16, load_inputs

TEAM_COMMIT = '92e49712fe34398d9b234d7a626a9a6f72937219'
TEAM_ROOT = f'https://github.com/doehdus/CNR/tree/{TEAM_COMMIT}/experiment/outputs/ss_fixed/runs/20261125-alpha1-alpha5'
COMPILE_ARGUMENTS = ['-std=c99', '-Wall', '-Werror']
SETTINGS = dict(domain='power', sample_rate_hz=16000, frame_samples=512, hop_samples=256,
                window='hann_periodic', noise_interval_samples=[800, 7200], noise_frames=24,
                noise_update=False, beta=.02, denominator_floor=1e-30, amplitude_gain_cap=1.,
                frequency_gain_smoothing=[.25, .5, .25], frequency_edge='nearest',
                temporal_previous_weight=.6, temporal_current_weight=.4, first_frame='unchanged',
                boundary='zeros_centered', padded=True, output_length='same_as_input',
                quantization='PCM16_round_halves_away_from_zero', extra_output_gain_db=0,
                volume_normalization=False, parameter_status='team_reference_reproduction')
def command(executable, source, candidate, alpha, output=None):
    args=[str(executable),'--input',str(source)]
    args += ['--measure-only'] if output is None else ['--output',str(output)]
    info=json.loads(subprocess.run(args,capture_output=True,text=True,check=True).stdout)
    if (info.get('tool_version')!='cnr-ss-fixed/1' or info.get('candidate')!=candidate or info.get('alpha')!=alpha or
        info.get('sample_rate_hz')!=16000 or info.get('noise_frames')!=24 or
        not isinstance(info.get('sample_count'),int) or info['sample_count']<7200 or
        not isinstance(info.get('would_overflow_samples'),int) or info['would_overflow_samples']<0 or
        any(not isinstance(info.get(k),(float,int)) or not math.isfinite(info[k]) or info[k]<0
            for k in ('input_peak','output_peak'))):
        raise ValueError('Invalid C processing report.')
    return info


def generate(bpf1,bpf2):
    config=safe('code/config/workflow.json'); workflow=read(config)
    if workflow['candidates']['ss_fixed']['parameters']!={
        'ss01':dict(SETTINGS,alpha=1), 'ss02':dict(SETTINGS,alpha=5)}:
        raise ValueError('Workflow differs from the frozen team reproduction settings.')
    compiler=ROOT/'.tools/tcc/tcc.exe'
    sources={candidate:BASE/f'ss_fixed/{candidate}/{candidate}.c' for candidate in ('ss01','ss02')}
    shared=BASE/'ss_fixed/common/ss_fixed_engine.h'
    reference_source=BASE/'ss_fixed/reference/team_generate_and_evaluate.py'
    reference_metrics=BASE/'ss_fixed/reference/team_metrics_576.csv'
    common_sources=[Path(__file__).resolve(),BASE/'common/inputs.py',BASE/'common/audio_fft.h',shared,
                    BASE/'ss_fixed/validate_ss.py',reference_source,reference_metrics]
    watch={p:digest(p) for p in [config,compiler,*sources.values(),*common_sources]}
    groups=load_inputs([bpf1,bpf2],workflow,watch)
    with reference_metrics.open(encoding='utf-8-sig',newline='') as f: team_rows=list(csv.DictReader(f))
    team={(r['bpf'],int(r['alpha']),r['noise'],int(r['snr_db']),r['statement']):r['audio_sha256'] for r in team_rows}
    expected_team={(f'butterworth{n}',a,*k) for n in (1,2) for a in (1,5) for k in CONDITIONS}
    if len(team_rows)!=576 or set(team)!=expected_team: raise ValueError('Incomplete team output comparison evidence.')
    cache=ROOT/'.cache/noise_analysis';cache.mkdir(parents=True,exist_ok=True)
    run_id=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+uuid.uuid4().hex[:8]
    executables={candidate:cache/f'{candidate}-{run_id}.exe' for candidate in sources}
    stage=Path(tempfile.mkdtemp(prefix='ss-fixed-',dir=cache))
    summaries=[]
    try:
        for candidate,source in sources.items():
            subprocess.run([str(compiler),*COMPILE_ARGUMENTS,str(source),'-o',str(executables[candidate])],check=True)
        # Measure the entire 576-condition batch before producing any WAV.
        for group in groups:
            group['headroom']={}
            for candidate,alpha in [('ss01',1),('ss02',5)]:
                checks=[command(executables[candidate],item['source'],candidate,alpha) for item in group['items']]
                group['headroom'][candidate]=dict(checked_conditions=len(checks),
                    overflow_samples=sum(r['would_overflow_samples'] for r in checks),
                    max_output_peak=max(r['output_peak'] for r in checks))
        if any(h['overflow_samples'] for g in groups for h in g['headroom'].values()):
            raise ValueError('Batch PCM16 overflow; no WAVs saved and no automatic gain applied.')
        for candidate,alpha in [('ss01',1),('ss02',5)]:
            for number,group in enumerate(groups,1):
                directory=stage/candidate/group['bpf']; rows=[]
                for index,item in enumerate(group['items'],1):
                    original=pcm16(item['source']);noise,snr,statement=item['key']
                    output=directory/item['relative'];output.parent.mkdir(parents=True,exist_ok=True)
                    report=command(executables[candidate],item['source'],candidate,alpha,output)
                    verification=compare(original,pcm16(output),alpha)
                    if report['sample_count']!=len(original) or report['would_overflow_samples']:
                        raise ValueError('C sample count or overflow report differs.')
                    fingerprint=digest(output);team_hash=team[(f'butterworth{number}',alpha,noise,snr,statement)]
                    rows.append(dict(candidate=candidate,alpha=alpha,noise=noise,snr_db=snr,statement=statement,
                        speaker=item['metadata']['speaker'], source=item['source'].relative_to(ROOT).as_posix(),
                        source_sha256=watch[item['source']],mixture_sha256=item['bpf_record']['source_sha256'],
                        output=item['relative'],output_sha256=fingerprint,size=output.stat().st_size,
                        sample_count=len(original),output_peak=report['output_peak'],clipped_samples=0,
                        team_output_sha256=team_hash,team_wav_byte_identical=fingerprint==team_hash,**verification))
                    if index%24==0: print(f"{candidate}/{group['bpf']}: {index}/144 C WAVs validated",flush=True)
                code={}
                for original in [sources[candidate],*common_sources]:
                    relative=original.relative_to(BASE)
                    destination=directory/'code'/relative;destination.parent.mkdir(parents=True,exist_ok=True)
                    shutil.copy2(original,destination)
                    if digest(destination)!=watch[original]: raise ValueError('Source snapshot changed.')
                    code[destination.relative_to(directory).as_posix()]=dict(sha256=watch[original],size=destination.stat().st_size)
                record=dict(version=1,status='completed',run_id=run_id,algorithm='ss_fixed',candidate=candidate,
                prefilter=group['candidate'],planned_count=144,actual_count=len(rows),settings=dict(SETTINGS,alpha=alpha),
                input_run=group['manifest'].parent.relative_to(ROOT).as_posix(),input_result_sha256=watch[group['manifest']],
                workflow_sha256=watch[config],input_registry_sha256=watch[safe(workflow['input_registry'])],
                mixture_metadata_sha256=watch[safe(workflow['mixture_metadata'])],
                selection_context=dict(parameter_source=TEAM_ROOT,role='implementation_reproduction',
                    selection_evaluation_split=workflow.get('selection_evaluation_split'),
                    relationship='Same 12 statements / 144 conditions as candidate-selection analysis; independent evaluation separation remains undecided.'),
                environment=dict(python=sys.version,numpy=np.__version__,scipy=scipy.__version__,compiler='.tools/tcc/tcc.exe',
                    compiler_sha256=watch[compiler],executable_sha256=digest(executables[candidate]),compile_arguments=COMPILE_ARGUMENTS,
                    run_command=f'.venv/Scripts/python.exe code/post/run_research_ss.py --bpf1 {bpf1} --bpf2 {bpf2}'),
                team_reference=dict(commit=TEAM_COMMIT,url=TEAM_ROOT,original_git_blob='a373891b8502b0d267ef85d21f9d81eca05cc364',
                    source_sha256=watch[reference_source],metrics_sha256=watch[reference_metrics]),
                validation=dict(method='independent SciPy STFT/ISTFT and frozen team WAV SHA-256',tolerance_lsb=1,
                    tolerance_reason='Independent FFT roundoff at PCM16 half-step boundaries; count and actual maximum are recorded.',
                    headroom=group['headroom'][candidate],checked_conditions=len(rows),
                    max_abs_error_lsb=max(r['max_abs_error_lsb'] for r in rows),differing_samples=sum(r['differing_samples'] for r in rows),
                    team_wav_byte_identical_count=sum(r['team_wav_byte_identical'] for r in rows),
                    original_inputs_and_sources_unchanged=True),
                objective_metric_values_generated=0,listening_responses_collected=0,code=code,conditions=rows)
                with (directory/'result.json').open('x',encoding='utf-8',newline='\n') as f:
                    json.dump(record,f,ensure_ascii=False,allow_nan=False,indent=2);f.write('\n')
                summaries.append(dict(candidate=candidate,bpf=group['bpf'],run_id=run_id,
                                      actual_count=len(rows),validation=record['validation']))
        if any(digest(p)!=value for p,value in watch.items()): raise ValueError('Input/code/config changed during batch.')
        # Publish only after all four candidate/prefilter groups pass every validation.
        targets=[ROOT/'experiment/post/ss_fixed'/s['candidate']/s['bpf']/run_id for s in summaries]
        if any(target.exists() for target in targets): raise FileExistsError('Completed run already exists.')
        for summary,target in zip(summaries,targets):
            if target.exists(): raise FileExistsError('Completed run already exists.')
            target.parent.mkdir(parents=True,exist_ok=True)
            (stage/summary['candidate']/summary['bpf']).rename(target)
            summary['result']=(target/'result.json').relative_to(ROOT).as_posix()
        return summaries
    finally:
        if stage.exists():
            if stage.resolve().parent!=cache.resolve(): raise ValueError('Cleanup escaped project cache.')
            shutil.rmtree(stage)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bpf1',required=True,help='Project-relative completed Butterworth 1 run directory')
    parser.add_argument('--bpf2',required=True,help='Project-relative completed Butterworth 2 run directory')
    args=parser.parse_args()
    try:
        print(json.dumps(dict(status='completed',runs=generate(args.bpf1,args.bpf2)),ensure_ascii=False))
    except (ValueError,KeyError,OSError,subprocess.CalledProcessError) as error:
        detail=error.stderr if isinstance(error,subprocess.CalledProcessError) and error.stderr else str(error)
        print(json.dumps(dict(status='error',message=detail),ensure_ascii=False),file=sys.stderr)
        raise SystemExit(1)
