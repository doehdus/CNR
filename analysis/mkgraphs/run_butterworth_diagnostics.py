"""Measure E1/M2/M3 on the two completed Butterworth WAV batches.

C computes per-condition DSP; Python validates inputs, groups equal-weight
conditions, renders saved values, and preserves a distinct completed run.
"""
import argparse
import csv
from datetime import datetime, timezone
import gzip
import json
import math
from pathlib import Path
import shutil
import subprocess
import tempfile
import uuid
import wave

from .run_research import ROOT, NOISES, SNRS, digest, prepare_inputs, read, safe

SOURCE = ROOT/'analysis/mkgraphs/butterworth_diagnostics.c'
GRAPH_FOLDER = '12_Butterworth_후_E1_M2_M3_비교'
COMPILER_FLAGS = ('-std=c99', '-Wall', '-Werror')


def pcm16_header(path):
    with wave.open(str(path),'rb') as stream:
        fmt=(stream.getnchannels(),stream.getsampwidth(),stream.getframerate(),stream.getcomptype())
        if fmt!=(1,2,16000,'NONE'):
            raise ValueError('Expected 16kHz mono PCM16: '+str(path))
        frames=stream.getnframes()
        if frames<7200 or len(stream.readframes(frames))!=frames*2:
            raise ValueError('Incomplete WAV: '+str(path))
    return frames


def write_csv(path, rows, fields):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('x',encoding='utf-8-sig',newline='') as stream:
        writer=csv.DictWriter(stream,fieldnames=fields)
        writer.writeheader();writer.writerows(rows)


def checked_result(bpf, relative, workflow, metadata):
    manifest=safe(ROOT,relative.rstrip('/')+'/result.json')
    result=read(manifest)
    chosen=result.get('candidate',{})
    expected=workflow['candidates']['butterworth']['parameters'][bpf]
    if (result.get('status')!='completed' or result.get('actual_count')!=144 or
        result.get('planned_count')!=144 or chosen.get('id')!=bpf or
        any(chosen.get(key)!=value for key,value in expected.items()) or
        chosen.get('output_gain_db')!=-1.7):
        raise ValueError('Completed Butterworth result or fixed settings differ: '+bpf)
    rows={}
    for row in result.get('conditions',[]):
        key=(row['noise'],int(row['snr_db']),row['statement'])
        expected_output=f"{key[0]}/snr{key[1]:02d}/{key[2]}.wav"
        meta=metadata.get(key)
        if (key in rows or meta is None or row['output']!=expected_output or
            row['source']!='data/mixtures/'+expected_output or
            row['source_sha256']!=meta['sha256']):
            raise ValueError('Duplicate or mismatched Butterworth condition.')
        wav=safe(ROOT,manifest.parent.relative_to(ROOT).as_posix()+'/'+expected_output)
        if wav.stat().st_size!=row['size'] or digest(wav)!=row['output_sha256'] or pcm16_header(wav)!=row['sample_count']:
            raise ValueError('Changed Butterworth WAV: '+str(wav))
        rows[key]=(wav,row)
    if len(rows)!=144 or set(rows)!=set(metadata):
        raise ValueError('Exactly 144 paired conditions are required for '+bpf)
    return manifest,rows


def measure(executable,wav,reference,common_gain,interval,changing):
    args=[str(executable),'--mixture',str(wav),'--reference',str(reference),
          '--gain',format(common_gain,'.17g'),'--start',str(interval[0]),'--end',str(interval[1])]
    if changing: args+=['--split','40000']
    result=json.loads(subprocess.run(args,capture_output=True,text=True,check=True).stdout)
    if (result.get('sample_count')!=pcm16_header(wav) or result.get('start_sample')!=interval[0] or
        result.get('end_sample')!=interval[1] or result.get('paired_clean_gain')!=common_gain or
        result.get('e1',{}).get('estimate_frames')!=24 or result['e1'].get('estimate_start_sample')!=800 or
        result['e1'].get('estimate_end_sample')!=7200 or result.get('m3',{}).get('frame_count',0)<1 or
        result.get('m2',{}).get('frame_count',0)<1):
        raise ValueError('C diagnostic result does not match the registered condition.')
    if len(result['m2']['speech_psd'])!=1025 or len(result['m2']['added_noise_psd'])!=1025:
        raise ValueError('Wrong spectral bin count.')
    if len(result['m3']['frame_snr_db'])!=result['m3']['frame_count']:
        raise ValueError('Wrong temporal frame count.')
    if any(not isinstance(value,(int,float)) or not math.isfinite(value) or value<0
           for name in ('speech_psd','added_noise_psd') for value in result['m2'][name]):
        raise ValueError('Invalid linear PSD.')
    return result


def scalar_stats(values):
    if len(values)!=12 or any(value is None or not math.isfinite(value) for value in values):
        raise ValueError('Each group requires 12 finite condition values.')
    return (sum(values)/12,min(values),max(values))


def group_rows(results):
    groups=[];spectra=[]
    for bpf in ('bpf01','bpf02'):
        for noise in NOISES:
            for snr in SNRS:
                members=[value for key,value in results.items() if key[:3]==(bpf,noise,snr)]
                if len(members)!=12: raise ValueError('Incomplete equal-weight group.')
                row=dict(filter=bpf,noise=noise,snr_db=snr,statement_count=12)
                for name,extract in (
                    ('e1_power_bias_db',lambda v:v['e1']['overall']['power_bias_db']),
                    ('e1_shape_tvd',lambda v:v['e1']['overall']['shape_tvd']),
                    ('e1_speech_component_percent',lambda v:v['e1']['speech_component_percent']),
                    ('m3_median_db',lambda v:v['m3']['median_db']),
                ):
                    mean,low,high=scalar_stats([extract(v) for v in members])
                    row.update({name+'_mean':mean,name+'_min':low,name+'_max':high})
                for phase in ('before','after'):
                    for metric in ('power_bias_db','shape_tvd'):
                        name=f'e1_{phase}_{metric}'
                        if noise=='changing':
                            mean,low,high=scalar_stats([v['e1'][phase][metric] for v in members])
                        else: mean=low=high=None
                        row.update({name+'_mean':mean,name+'_min':low,name+'_max':high})
                groups.append(row)
                for bin_index in range(1025):
                    clean=sum(v['m2']['speech_psd'][bin_index] for v in members)/12
                    added=sum(v['m2']['added_noise_psd'][bin_index] for v in members)/12
                    spectra.append(dict(filter=bpf,noise=noise,snr_db=snr,
                        frequency_hz=bin_index*16000/2048,speech_psd=clean,added_noise_psd=added,
                        speech_noise_ratio_db=10*math.log10(clean/added) if clean>0 and added>0 else None))
    return groups,spectra


def generate(bpf1,bpf2,root=ROOT):
    root=Path(root).resolve()
    if root!=ROOT: raise ValueError('Run in the project workspace.')
    workflow,registered,recordings,metadata,intervals,metadata_files=prepare_inputs(root)
    candidates={'bpf01':bpf1,'bpf02':bpf2}
    inputs={bpf:checked_result(bpf,path,workflow,metadata) for bpf,path in candidates.items()}
    code_files=[SOURCE,ROOT/'code/pre/butterworth1/butterworth1.c',ROOT/'code/pre/butterworth2/butterworth2.c',
                Path(__file__).resolve(),ROOT/'analysis/mkgraphs/plot_butterworth_diagnostics.py',
                ROOT/'analysis/mkgraphs/run_research.py']
    source_files=[*code_files,ROOT/'code/config/workflow.json',ROOT/'.tools/tcc/tcc.exe',
                  *metadata_files,*[pair[0] for pair in inputs.values()]]
    watched={path:digest(path) for path in source_files}
    run_id=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+uuid.uuid4().hex[:8]
    cache=ROOT/'.cache/noise_analysis';cache.mkdir(parents=True,exist_ok=True)
    stage=Path(tempfile.mkdtemp(prefix='bpf-diagnostics-',dir=cache))
    result_stage=stage/'result';result_stage.mkdir()
    executables={bpf:cache/f'diagnose-{bpf}-{run_id}.exe' for bpf in candidates}
    conditions=[];measurements={};watched_wavs={}
    try:
        for number,bpf in enumerate(candidates,1):
            subprocess.run([str(ROOT/'.tools/tcc/tcc.exe'),*COMPILER_FLAGS,f'-DBPF_NUMBER={number}',
                            str(SOURCE),'-o',str(executables[bpf])],check=True)
        for bpf in candidates:
            for noise in NOISES:
                for snr in SNRS:
                    for recording in recordings:
                        identity=recording['id'];key=(noise,snr,identity)
                        wav,bpf_row=inputs[bpf][1][key]
                        reference=safe(ROOT,'data/reference/'+identity+'.wav')
                        gain=float(metadata[key]['common_gain_for_utterance'])
                        result=measure(executables[bpf],wav,reference,gain,intervals[identity],noise=='changing')
                        if result['filter']!=bpf or result['sample_count']!=pcm16_header(reference):
                            raise ValueError('Wrong C filter identity or paired reference length.')
                        result['condition']=dict(filter=bpf,noise=noise,snr_db=snr,statement=identity,
                            speaker=recording['speaker'],mixture=wav.relative_to(ROOT).as_posix(),
                            mixture_sha256=bpf_row['output_sha256'],reference=reference.relative_to(ROOT).as_posix(),
                            reference_sha256=digest(reference))
                        relative=f'butterworth/{bpf}/{noise}/snr{snr:02d}/{identity}.json.gz'
                        destination=result_stage/relative;destination.parent.mkdir(parents=True,exist_ok=True)
                        with gzip.open(destination,'xb',compresslevel=6) as stream:
                            stream.write((json.dumps(result,ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n').encode('utf-8'))
                        measurements[bpf,noise,snr,identity]=result
                        watched_wavs[wav]=bpf_row['output_sha256']
                        conditions.append(dict(filter=bpf,noise=noise,snr_db=snr,statement=identity,
                            speaker=recording['speaker'],source=result['condition']['mixture'],
                            source_sha256=bpf_row['output_sha256'],reference=result['condition']['reference'],
                            reference_sha256=result['condition']['reference_sha256'],common_gain=gain,
                            start_sample=intervals[identity][0],end_sample=intervals[identity][1],
                            e1_estimate_power=result['e1']['estimate_power'],
                            e1_power_bias_db=result['e1']['overall']['power_bias_db'],
                            e1_shape_tvd=result['e1']['overall']['shape_tvd'],
                            e1_speech_component_percent=result['e1']['speech_component_percent'],
                            e1_before_power_bias_db=result['e1'].get('before',{}).get('power_bias_db'),
                            e1_after_power_bias_db=result['e1'].get('after',{}).get('power_bias_db'),
                            e1_before_shape_tvd=result['e1'].get('before',{}).get('shape_tvd'),
                            e1_after_shape_tvd=result['e1'].get('after',{}).get('shape_tvd'),
                            m2_frames=result['m2']['frame_count'],m3_frames=result['m3']['frame_count'],
                            m3_valid_frames=result['m3']['valid_frames'],m3_zero_clean_frames=result['m3']['zero_clean_frames'],
                            m3_zero_noise_frames=result['m3']['zero_noise_frames'],m3_median_db=result['m3']['median_db'],
                            detail=relative))
                    print(f'{bpf}: {noise} / {snr}dB, 12 statements measured',flush=True)
        groups,spectra=group_rows(measurements)
        write_csv(result_stage/'tables/conditions.csv',conditions,list(conditions[0]))
        write_csv(result_stage/'tables/group_summary.csv',groups,list(groups[0]))
        write_csv(result_stage/'tables/group_spectra.csv',spectra,list(spectra[0]))
        from .plot_butterworth_diagnostics import render
        graphs=render(result_stage,groups,spectra,conditions)
        if len(graphs)!=3: raise ValueError('Expected the E1, M2 and M3 comparison figures.')
        for path,expected in watched.items():
            if digest(path)!=expected: raise ValueError('Source/configuration changed during analysis.')
        for path,expected in watched_wavs.items():
            if digest(path)!=expected: raise ValueError('Butterworth WAV changed during analysis.')
        for item in registered:
            p=ROOT/item['source']
            if p.stat().st_size!=item['size'] or digest(p)!=item['sha256']:
                raise ValueError('Registered input changed during analysis.')
        snapshot=result_stage/'code'
        for path in code_files:
            destination=snapshot/path.relative_to(ROOT);destination.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(path,destination)
        artifacts={p.relative_to(result_stage).as_posix():dict(size=p.stat().st_size,sha256=digest(p))
                   for p in sorted(result_stage.rglob('*')) if p.is_file()}
        manifest=dict(version=1,status='completed',run_id=run_id,kind='butterworth_after_filter_e1_m2_m3',
            source_analysis='analysis/results/signals/20261123T112950Z-54e19287/manifest.json',
            butterworth_inputs={bpf:dict(result=manifest.relative_to(ROOT).as_posix(),sha256=watched[manifest])
                                for bpf,(manifest,_) in inputs.items()},
            methods=dict(sample_rate_hz=16000,reference_gain='common_gain_for_utterance',
                filtered_clean='causal fixed SOS, zero state, fixed -1.7dB output gain; double precision before PCM16 quantization',
                added_noise='actual Butterworth PCM16 mixture minus paired filtered Clean; includes input/output quantization residual',
                e1='SS fixed 24 periodic-Hann 512/256 frames at samples 800..7200, no detrend; true noise uses complete global-grid speech frames',
                e1_power='one-sided doubled interior bins for total-power ratio and PSD-shape TVD',
                m2='2048/1024 periodic Hann, per-frame mean subtraction, complete registered speech frames; normalized by filtered Clean RMS; ratio of equal-weight mean linear PSDs',
                m3='512/256 unwindowed frame energy SNR, complete registered speech frames; condition median then equal-weight group mean/min/max',
                changing_split_sample=40000,zero_power='undefined SNR reported null and counted separately'),
            planned_counts=dict(butterworth_conditions=288,groups=24,m2_frequency_rows=24600,graphs=3,
                                new_wavs=0,stoi_estoi_values=0),
            actual_counts=dict(butterworth_conditions=len(conditions),groups=len(groups),m2_frequency_rows=len(spectra),
                               graphs=len(graphs),new_wavs=0,stoi_estoi_values=0),
            sources={p.relative_to(ROOT).as_posix():watched[p] for p in source_files},
            artifacts=artifacts,graphs=graphs,
            selection_evaluation_split=workflow.get('selection_evaluation_split'),
            interpretation='The same 12 statements and 144 mixture conditions were used for filter selection; these are paired diagnostic measurements, not independent final performance evidence.')
        if manifest['planned_counts']!=manifest['actual_counts']: raise ValueError('Unexpected result counts.')
        with (result_stage/'manifest.json').open('x',encoding='utf-8',newline='\n') as stream:
            json.dump(manifest,stream,ensure_ascii=False,allow_nan=False,indent=2);stream.write('\n')
        target=ROOT/'analysis/results/signals'/run_id
        graph_target=ROOT/'analysis/graphs'/GRAPH_FOLDER/run_id
        if target.exists() or graph_target.exists(): raise FileExistsError('Completed analysis run already exists.')
        graph_stage=stage/'graph-output';graph_stage.mkdir()
        for graph in graphs:
            src=result_stage/graph['path'];dst=graph_stage/Path(graph['path']).name
            shutil.copy2(src,dst)
            if digest(dst)!=graph['sha256']: raise ValueError('Graph staging fingerprint differs.')
        target.parent.mkdir(parents=True,exist_ok=True)
        graph_target.parent.mkdir(parents=True,exist_ok=True)
        result_stage.rename(target)
        graph_stage.rename(graph_target)
        return dict(status='completed',run_id=run_id,manifest=(target/'manifest.json').relative_to(ROOT).as_posix(),
                    group_summary=(target/'tables/group_summary.csv').relative_to(ROOT).as_posix(),
                    graphs=[(graph_target/Path(g['path']).name).relative_to(ROOT).as_posix() for g in graphs],
                    conditions=len(conditions),groups=len(groups))
    finally:
        if stage.exists():
            if stage.resolve().parent!=cache.resolve(): raise ValueError('Staging cleanup escaped project cache.')
            shutil.rmtree(stage)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bpf1',required=True,help='Project-relative completed Butterworth 1 directory')
    parser.add_argument('--bpf2',required=True,help='Project-relative completed Butterworth 2 directory')
    args=parser.parse_args()
    try:
        print(json.dumps(generate(args.bpf1,args.bpf2),ensure_ascii=False))
    except (ValueError,KeyError,FileNotFoundError,OSError,subprocess.CalledProcessError) as error:
        detail=error.stderr.strip() if isinstance(error,subprocess.CalledProcessError) and error.stderr else str(error)
        print(json.dumps(dict(status='error',message=detail),ensure_ascii=False))
        raise SystemExit(1)
