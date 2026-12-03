"""Resolve declared OM-LSA candidates and patch only verified assignments."""
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]
CONFIG = ROOT / 'code/config/omlsa_imcra.json'
SOURCE_SHA256 = '947b8a662fc303c6935cc64a42d96f70d43f0f77ae517378562109e58757495c'
CANDIDATES = ('OM_LSA_IMCRA01', 'OM_LSA_IMCRA02')
ALLOWED_OVERRIDES = {'alpha_s_ref', 'alpha_d_ref', 'Vwin', 'f_l', 'f_u'}


def load_profile(candidate, config_path=CONFIG):
    config = json.loads(Path(config_path).read_text(encoding='utf-8-sig'))
    if candidate not in CANDIDATES or config['author_source_sha256'] != SOURCE_SHA256:
        raise ValueError('Unknown candidate or author source.')
    if (config['sample_rate_hz'], config['frame_samples'], config['hop_samples']) != (16000, 512, 128):
        raise ValueError('Candidate framing must remain unchanged for paired comparison.')
    profile = config['candidates'][candidate]
    overrides = profile['overrides']
    if set(overrides)-ALLOWED_OVERRIDES or (candidate == CANDIDATES[0] and overrides):
        raise ValueError('Candidate contains undeclared parameter changes.')
    parameters = dict(config['defaults'], **overrides)
    if (not 0 < parameters['alpha_s_ref'] < 1 or not 0 < parameters['alpha_d_ref'] < 1
            or type(parameters['Vwin']) is not int or parameters['Vwin'] < 1
            or not 0 <= parameters['f_l'] < parameters['f_u']
            or not config['data_relationship']['score_based_parameter_search'] is False):
        raise ValueError('Invalid fixed profile parameters or data policy.')
    return config, profile, parameters


def configured_source(original, candidate, config_path=CONFIG):
    if hashlib.sha256(original).hexdigest() != SOURCE_SHA256:
        raise ValueError('Original author MATLAB bytes changed.')
    config, profile, parameters = load_profile(candidate, config_path)
    result, changes = original, []
    for name, expected in config['defaults'].items():
        pattern = rb'(?m)^(' + name.encode('ascii') + rb'\s*=\s*)([^;\r\n]+)(;)'
        matches = list(re.finditer(pattern, result))
        if len(matches) != 1:
            raise ValueError('Expected one author assignment: ' + name)
        literal = matches[0].group(2).strip().decode('ascii')
        actual = literal.strip("'") if isinstance(expected, str) else float(literal)
        if actual != expected:
            raise ValueError('Catalog differs from author default: ' + name)
        if name in profile['overrides']:
            value = parameters[name]
            replacement = repr(value).encode('ascii')
            result = re.sub(pattern, lambda m: m.group(1)+replacement+m.group(3), result)
            changes.append(dict(parameter=name, author_default=expected, selected=value))
    return result, changes
