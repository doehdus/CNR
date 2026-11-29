"""Validate the two completed Butterworth inputs shared by postprocessors."""
import csv
import hashlib
import json
from pathlib import Path
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
CONDITIONS = {(noise, snr, kind + f'{number:02d}')
              for noise in ('single', 'complex', 'changing')
              for snr in (0, 5, 10, 20)
              for kind in ('instruction', 'warning') for number in range(1, 7)}


def digest(path):
    value = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(block)
    return value.hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def safe(relative, root=ROOT):
    if (not isinstance(relative, str) or not relative or
            any(character in relative for character in ':\\?#%\x00')):
        raise ValueError('A project-relative file path is required.')
    if any(not part or part.startswith('.') for part in relative.split('/')):
        raise ValueError('Unsafe relative path.')
    path = Path(root) / relative
    if path.resolve() != path.absolute() or not path.is_file():
        raise ValueError('Missing or unsafe file: ' + relative)
    return path


def pcm16(path):
    with wave.open(str(path), 'rb') as stream:
        if (stream.getnchannels(), stream.getsampwidth(), stream.getframerate(),
                stream.getcomptype()) != (1, 2, 16000, 'NONE'):
            raise ValueError('Expected 16kHz mono PCM16 WAV.')
        count = stream.getnframes()
        raw = stream.readframes(count)
    if count < 7200 or len(raw) != count * 2:
        raise ValueError('Incomplete signal/noise estimation interval.')
    return np.frombuffer(raw, dtype='<i2')


def load_inputs(run_paths, workflow, watch):
    registry_path = safe(workflow['input_registry'])
    registry = read(registry_path)
    watch[registry_path] = digest(registry_path)
    records = registry.get('files', [])
    if registry.get('expected_count') != 171 or len(records) != 171:
        raise ValueError('Complete 171-file registry required.')
    registered = {}
    for item in records:
        source = safe(item['source'])
        if (item['source'] in registered or source.stat().st_size != item['size']
                or digest(source) != item['sha256']):
            raise ValueError('Duplicate or changed registered input.')
        registered[item['source']] = item
        watch[source] = item['sha256']
    metadata_path = safe(workflow['mixture_metadata'])
    watch[metadata_path] = digest(metadata_path)
    with metadata_path.open(encoding='utf-8-sig', newline='') as stream:
        metadata_rows = list(csv.DictReader(stream))
    if len(metadata_rows) != 144 or len({row['file'] for row in metadata_rows}) != 144:
        raise ValueError('Complete unique mixture metadata required.')
    metadata = {row['file']: row for row in metadata_rows}
    groups = []
    for number, relative in enumerate(run_paths, 1):
        manifest = safe(relative.rstrip('/') + '/result.json')
        result = read(manifest)
        watch[manifest] = digest(manifest)
        bpf = f'bpf{number:02d}'
        expected = workflow['candidates']['butterworth']['parameters'][bpf]
        candidate = result.get('candidate', {})
        if (result.get('status') != 'completed' or result.get('actual_count') != 144
                or candidate.get('id') != bpf
                or any(candidate.get(key) != value for key, value in expected.items())
                or candidate.get('output_gain_db') != -1.7):
            raise ValueError('Expected user-selected completed Butterworth candidate ' + bpf)
        seen = set()
        items = []
        for row in result['conditions']:
            key = row['noise'], row['snr_db'], row['statement']
            output = f'{key[0]}/snr{key[1]:02d}/{key[2]}.wav'
            mixture = 'data/mixtures/' + output
            if (key not in CONDITIONS or key in seen or row['output'] != output
                    or row['source'] != mixture
                    or registered[mixture]['sha256'] != row['source_sha256']):
                raise ValueError('Duplicate or mismatched Butterworth condition.')
            meta = metadata['mixtures/' + output]
            if (meta['sha256'] != row['source_sha256']
                    or float(meta['snr_interval_start_sec']) < .45):
                raise ValueError('Noise prefix overlaps speech or mixture changed.')
            source = safe(manifest.parent.relative_to(ROOT).as_posix() + '/' + output)
            if (source.stat().st_size != row['size'] or digest(source) != row['output_sha256']
                    or len(pcm16(source)) != row['sample_count']):
                raise ValueError('Butterworth WAV changed.')
            watch[source] = row['output_sha256']
            seen.add(key)
            items.append(dict(key=key, relative=output, source=source,
                              metadata=meta, bpf_record=row))
        if seen != CONDITIONS:
            raise ValueError('Exactly 144 Butterworth conditions required.')
        groups.append(dict(bpf=bpf, manifest=manifest, candidate=candidate, items=items))
    return groups
