"""Import only approved final-comparison assets from supplied result archives.

This reads ZIP members as data. It never executes archive code, loads a model,
extracts a directory tree, or recalculates speech-intelligibility scores.
"""
import argparse
import csv
import hashlib
import io
import json
import math
from pathlib import Path, PurePosixPath
import stat
import wave
import zipfile


ROOT = Path(__file__).resolve().parents[2]
DESTINATION = 'experiment/imports/final-20261203'
BPF_MANIFEST = 'experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9/result.json'
SS_METRICS = 'experiment/evaluation/post_candidates/20261126T125101Z-a13a2f59/conditions.csv'
REGISTRY = 'data/metadata/inputs.json'
MIXTURE_METADATA = 'data/preparation/tables/mixtures.csv'
MAX_MEMBER_BYTES = 20 * 1024 * 1024
SPECS = (
    ('logmmse', 'LogMMSE_*.zip', 'Log01_소음전력0.5배', 'Log01'),
    ('fastenhancer', 'FastEnhancer_B_*.zip', 'Fast01_DNS학습형', 'FastEnhancer01'),
)
FAST_TRIALS = {('single', 5, 'instruction02'), ('single', 0, 'warning03')}


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def file_sha256(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def condition(row):
    return row['noise'], int(row['snr_db']), row['statement']


def condition_path(key):
    noise, snr, statement = key
    return f'{noise}/snr{snr:02d}/{statement}.wav'


def project_file(root, relative):
    if not isinstance(relative, str) or '\\' in relative or ':' in relative:
        raise ValueError('A project-relative POSIX path is required.')
    parts = PurePosixPath(relative).parts
    if not parts or PurePosixPath(relative).is_absolute() or any(p in ('', '.', '..') for p in parts):
        raise ValueError('Unsafe project path: ' + relative)
    path = root.joinpath(*parts)
    if path.resolve() != path.absolute() or not path.is_file():
        raise ValueError('Missing or symlinked project input: ' + relative)
    return path


def local_inputs(root):
    manifest_path = project_file(root, BPF_MANIFEST)
    manifest = read_json(manifest_path)
    expected = {(noise, snr, f'{kind}{number:02d}')
                for noise in ('single', 'complex', 'changing') for snr in (0, 5, 10, 20)
                for kind in ('instruction', 'warning') for number in range(1, 7)}
    rows = {condition(row): row for row in manifest['conditions']}
    if (manifest.get('status') != 'completed' or manifest.get('actual_count') != 144
            or manifest.get('candidate', {}).get('id') != 'bpf01'
            or len(manifest['conditions']) != 144 or set(rows) != expected):
        raise ValueError('The complete registered BPF01 result is required.')
    for key, row in rows.items():
        if row['output'] != condition_path(key):
            raise ValueError('BPF01 condition path differs.')
        path = project_file(root, manifest_path.parent.relative_to(root).as_posix()+'/'+row['output'])
        if path.stat().st_size != row['size'] or file_sha256(path) != row['output_sha256']:
            raise ValueError('BPF01 WAV changed: ' + row['output'])
    ss_path = project_file(root, SS_METRICS)
    with ss_path.open(encoding='utf-8-sig', newline='') as stream:
        selected = [row for row in csv.DictReader(stream)
                    if row['prefilter'] == 'bpf01' and row['algorithm'] == 'ss_fixed' and row['candidate'] == 'ss01']
    ss = {condition(row): row for row in selected}
    if len(selected) != 144 or set(ss) != expected:
        raise ValueError('The complete SS-shared reference alignment is required.')
    registry_path = project_file(root, REGISTRY)
    registry = read_json(registry_path)
    registered = {row['source']: row for row in registry['files']}
    if registry.get('expected_count') != 171 or len(registry['files']) != 171 or len(registered) != 171:
        raise ValueError('The registered 171-file input catalog is required.')
    metadata_path = project_file(root, MIXTURE_METADATA)
    with metadata_path.open(encoding='utf-8-sig', newline='') as stream:
        metadata_rows = list(csv.DictReader(stream))
    metadata = {row['file']: row for row in metadata_rows}
    if len(metadata_rows) != 144 or len(metadata) != 144:
        raise ValueError('The registered mixture scaling metadata is required.')
    for key in expected:
        reference = project_file(root, ss[key]['reference'])
        if file_sha256(reference) != ss[key]['reference_sha256']:
            raise ValueError('Registered Clean reference differs.')
        mixture_name = 'data/mixtures/'+condition_path(key)
        mixture = project_file(root, mixture_name)
        if file_sha256(mixture) != registered[mixture_name]['sha256']:
            raise ValueError('Registered mixture differs.')
    return rows, ss, registered, metadata, {
        'bpf_manifest': {'source': BPF_MANIFEST, 'sha256': file_sha256(manifest_path)},
        'alignment_csv': {'source': SS_METRICS, 'sha256': file_sha256(ss_path)},
        'input_registry': {'source': REGISTRY, 'sha256': file_sha256(registry_path)},
        'mixture_metadata': {'source': MIXTURE_METADATA, 'sha256': file_sha256(metadata_path)},
    }


def validate_zip(archive):
    names = set()
    for info in archive.infolist():
        name = info.filename
        path = PurePosixPath(name)
        if (name in names or path.is_absolute() or '\\' in name or ':' in name
                or any(part in ('.', '..') for part in path.parts)
                or stat.S_ISLNK(info.external_attr >> 16) or info.flag_bits & 1):
            raise ValueError('Duplicate, unsafe, encrypted or symlink ZIP member.')
        names.add(name)
    roots = {PurePosixPath(name).parts[0] for name in names if PurePosixPath(name).parts}
    if len(roots) != 1:
        raise ValueError('Expected a single named archive root.')
    return next(iter(roots)), names


def read_member(archive, name):
    info = archive.getinfo(name)
    if info.is_dir() or info.file_size > MAX_MEMBER_BYTES:
        raise ValueError('Unexpected result member size: ' + name)
    data = archive.read(info)  # zipfile also checks the stored CRC.
    if len(data) != info.file_size:
        raise ValueError('Incomplete ZIP member.')
    return data


def build_import(root, archive_directory):
    bpf, ss, registered, metadata, local_receipts = local_inputs(root)
    payloads, sources, archives, methods, selected_audio = {}, [], {}, {}, []

    def add(archive_key, source_entry, relative, data):
        destination = DESTINATION+'/'+relative
        if relative in payloads:
            raise ValueError('Duplicate import destination: ' + relative)
        payloads[relative] = data
        receipt = dict(archive=archive_key, source_entry=source_entry, destination=destination,
                       size=len(data), sha256=sha256(data))
        sources.append(receipt)
        return receipt

    for archive_key, pattern, selected_candidate, public_id in SPECS:
        matches = sorted(archive_directory.glob(pattern))
        if len(matches) != 1 or matches[0].is_symlink():
            raise ValueError('Expected exactly one regular supplied archive: ' + pattern)
        path = matches[0]
        archive_sha = file_sha256(path)
        with zipfile.ZipFile(path) as archive:
            archive_root, names = validate_zip(archive)
            csv_name = archive_root+'/평가결과/전체288개_명료도.csv'
            validation_name = archive_root+'/평가결과/실험설정과검증.json'
            csv_bytes = read_member(archive, csv_name)
            validation_bytes = read_member(archive, validation_name)
            all_rows = list(csv.DictReader(io.StringIO(csv_bytes.decode('utf-8-sig'), newline='')))
            validation = json.loads(validation_bytes.decode('utf-8-sig'))
            rows = [row for row in all_rows if row['candidate'] == selected_candidate]
            by_key = {condition(row): row for row in rows}
            if (len(all_rows) != 288 or len(rows) != 144 or set(by_key) != set(bpf)
                    or validation.get('status') != 'completed' or validation.get('actual_conditions') != 144
                    or validation.get('actual_wavs') != 288 or validation.get('bpf', {}).get('id') != 'bpf01'):
                raise ValueError('Incomplete or mismatched selected result: ' + public_id)
            inputs = {row['condition']: row for row in validation['inputs']}
            if len(validation['inputs']) != 144 or set(inputs) != {condition_path(k) for k in bpf}:
                raise ValueError('Incomplete archive input fingerprints.')
            for key, original in bpf.items():
                item = inputs[condition_path(key)]
                shared = ss[key]
                delay = item.get('alignment_delay_samples', item.get('delay_samples'))
                if (item['bpf_sha256'] != original['output_sha256']
                        or item['reference_sha256'] != shared['reference_sha256']
                        or item['mixture_sha256'] != registered['data/mixtures/'+condition_path(key)]['sha256']
                        or int(delay) != int(shared['alignment_delay_samples'])
                        or int(item['compared_samples']) != int(shared['scored_samples'])
                        or float(item['reference_gain']) != float(metadata['mixtures/'+condition_path(key)]['common_gain_for_utterance'])):
                    raise ValueError('Archive input or shared alignment differs: ' + condition_path(key))
            for key, row in by_key.items():
                shared = ss[key]
                if (row['speaker'] != shared['speaker']
                        or int(row['alignment_delay_samples']) != int(shared['alignment_delay_samples'])
                        or int(row['compared_samples']) != int(shared['scored_samples'])
                        or int(row['samples']) != bpf[key]['sample_count'] or int(row['clipped_samples']) != 0):
                    raise ValueError('Candidate format, speaker, clipping or interval differs.')
                for metric in ('stoi', 'estoi'):
                    score, baseline, delta = map(float, (row[metric], row['bpf_'+metric], row['delta_'+metric+'_vs_bpf']))
                    if (not all(math.isfinite(v) for v in (score, baseline, delta))
                            or not -1 <= score <= 1 or not -1 <= baseline <= 1):
                        raise ValueError('Nonfinite or invalid stored intelligibility coefficient.')
                    if abs(delta-(score-baseline)) > 1e-12:
                        raise ValueError('Stored delta does not match stored scores.')
                audio_relative = PurePosixPath(row['audio'])
                if audio_relative.is_absolute() or any(p in ('.', '..') for p in audio_relative.parts):
                    raise ValueError('Unsafe audio reference in CSV.')
                audio_entry = archive_root+'/'+row['audio']
                audio_bytes = read_member(archive, audio_entry)
                if sha256(audio_bytes) != row['audio_sha256']:
                    raise ValueError('Candidate WAV hash differs: ' + audio_entry)
                with wave.open(io.BytesIO(audio_bytes), 'rb') as audio:
                    if (audio.getframerate(), audio.getnchannels(), audio.getsampwidth(), audio.getnframes(), audio.getcomptype()) != (
                            16000, 1, 2, int(row['samples']), 'NONE'):
                        raise ValueError('Candidate WAV is not the recorded 16kHz mono PCM16.')
                if public_id == 'FastEnhancer01' and key in FAST_TRIALS:
                    relative = 'fastenhancer01/'+condition_path(key)
                    receipt = add(archive_key, audio_entry, relative, audio_bytes)
                    selected_audio.append(dict(method=public_id, noise=key[0], snr_db=key[1], statement=key[2],
                        source=receipt['destination'], source_entry=audio_entry, sha256=receipt['sha256'],
                        size=receipt['size'], sample_count=int(row['samples'])))
            csv_receipt = add(archive_key, csv_name, archive_key+'/conditions.csv', csv_bytes)
            validation_receipt = add(archive_key, validation_name, archive_key+'/validation.json', validation_bytes)
            readme_name = archive_root+'/먼저읽어주세요.txt'
            if readme_name in names:
                add(archive_key, readme_name, archive_key+'/readme.txt', read_member(archive, readme_name))
            archives[archive_key] = dict(filename=path.name, sha256=archive_sha, size=path.stat().st_size,
                archive_root=archive_root, input_archive_preserved=True,
                archive_declared_bpf_manifest_sha256=validation.get('bpf_manifest_sha256', validation.get('source_manifest_sha256')))
            methods[public_id] = dict(archive=archive_key, original_candidate=selected_candidate,
                csv=csv_receipt['destination'], csv_sha256=csv_receipt['sha256'],
                validation=validation_receipt['destination'], validation_sha256=validation_receipt['sha256'],
                raw_csv_rows=len(all_rows), selected_conditions=len(rows), score_columns={'stoi':'stoi','estoi':'estoi'},
                condition_columns={'noise':'noise','snr_db':'snr_db','statement':'statement'},
                prefilter='bpf01', validation_counts=dict(input_fingerprints=144, output_wav_hashes=144,
                    shared_alignments=144, recorded_reference_gains=144, clipped_samples=0),
                reference_gain_policy='Archive gains match recorded mixture common_gain_for_utterance exactly; preserved in raw validation JSON.')
        if file_sha256(path) != archive_sha:
            raise ValueError('Supplied archive changed during import.')
    if {(r['noise'],r['snr_db'],r['statement']) for r in selected_audio} != FAST_TRIALS:
        raise ValueError('The two approved FastEnhancer listening trials were not found.')
    # Recheck local source receipts after archive verification.
    for receipt in local_receipts.values():
        if file_sha256(project_file(root, receipt['source'])) != receipt['sha256']:
            raise ValueError('Local validation evidence changed during import.')
    manifest = dict(version=1, status='completed', import_id='final-20261203',
        archives=archives, methods=methods, local_inputs=local_receipts,
        candidate_mapping={spec[2]:spec[3] for spec in SPECS}, source_files=sorted(sources,key=lambda r:r['destination']),
        selected_audio=sorted(selected_audio,key=lambda r:(r['noise'],r['snr_db'],r['statement'])),
        preservation=dict(raw_full_csvs=True, raw_validation_json=True, archive_code_executed=False,
            scores_recalculated=False, models_loaded=False, models_imported=False, unrelated_wavs_imported=False),
        input_identity_note='Archived whole-manifest paths and hashes differ from local layout; all 144 individual BPF, mixture and reference fingerprints and shared score intervals match the local completed results.')
    payloads['manifest.json'] = (json.dumps(manifest,ensure_ascii=False,allow_nan=False,indent=2)+'\n').encode('utf-8')
    return manifest, payloads


def import_archives(archive_directory, root=ROOT):
    root = Path(root).resolve()
    archive_directory = Path(archive_directory).resolve(strict=True)
    manifest, payloads = build_import(root, archive_directory)
    destination = root/DESTINATION
    if destination.resolve() != destination.absolute() or not destination.resolve().is_relative_to(root):
        raise ValueError('Import destination must stay inside the project without symlinks.')
    planned = {destination/relative: data for relative,data in payloads.items()}
    # Check all existing files before the first write; never overwrite a mismatch.
    for path,data in planned.items():
        if (path.resolve() != path.absolute() or path.is_symlink()
                or (path.exists() and (not path.is_file() or path.read_bytes() != data))):
            raise ValueError('Existing import differs; preserve it and use a new import ID: '+path.as_posix())
    if destination.exists():
        extra = {p for p in destination.rglob('*') if p.is_file()}-set(planned)
        if extra:
            raise ValueError('Unexpected files in the fixed import destination; review before continuing.')
    for path,data in planned.items():
        if path.name == 'manifest.json':
            continue
        path.parent.mkdir(parents=True,exist_ok=True)
        if not path.exists():
            with path.open('xb') as stream:
                stream.write(data)
        if file_sha256(path) != sha256(data):
            raise ValueError('Written import bytes differ.')
    final = destination/'manifest.json'
    if not final.exists():
        with final.open('xb') as stream:
            stream.write(payloads['manifest.json'])
    return manifest


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive-directory',type=Path,default=Path('C:/Users/doehd/OneDrive/Desktop'))
    args=parser.parse_args()
    manifest=import_archives(args.archive_directory)
    print(json.dumps(dict(status=manifest['status'],manifest=DESTINATION+'/manifest.json',
        methods={key:value['selected_conditions'] for key,value in manifest['methods'].items()},
        imported_audio=len(manifest['selected_audio']),files=len(manifest['source_files'])+1),ensure_ascii=False))


if __name__ == '__main__':
    main()
