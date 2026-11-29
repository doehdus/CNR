"""Audit the eight completed BPF -> SS/Wiener branches by real WAV hashes."""
import hashlib
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'code/post'))
from common.inputs import pcm16
from ss_fixed.validate_ss import compare as compare_ss
from wiener_fixed.validate_wiener import compare as compare_wiener

BPF_RUNS = {'bpf01': 'butterworth1result/20261124T143914Z-5b54dbe9',
            'bpf02': 'butterworth2result/20261124T143946Z-c6588e16'}
POST_RUNS = {'ss_fixed': ('20261126T085030Z-3eb9b0b1', ('ss01', 'ss02')),
             'wiener_fixed': ('20261126T101826Z-36bd5774', ('wiener01', 'wiener02'))}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class CompletedRoutingTest(unittest.TestCase):
    def test_all_eight_branches_use_the_correct_bpf_wavs(self):
        if not (ROOT / 'experiment/post/wiener_fixed/wiener01/bpf01').exists():
            self.skipTest('Completed research WAVs are not installed.')
        outputs = {}
        for method, (run, candidates) in POST_RUNS.items():
            for candidate in candidates:
                for bpf, source_run in BPF_RUNS.items():
                    with self.subTest(method=method, candidate=candidate, prefilter=bpf):
                        source_dir = ROOT / 'experiment/pre' / source_run
                        target_dir = ROOT / 'experiment/post' / method / candidate / bpf / run
                        manifest = json.loads((target_dir / 'result.json').read_text(encoding='utf-8'))
                        source_manifest = json.loads((source_dir / 'result.json').read_text(encoding='utf-8'))
                        self.assertEqual((manifest['algorithm'], manifest['candidate'],
                                          manifest['prefilter']['id']), (method, candidate, bpf))
                        self.assertEqual((ROOT / manifest['input_run']).resolve(), source_dir.resolve())
                        source_rows = {(row['noise'], row['snr_db'], row['statement']): row
                                       for row in source_manifest['conditions']}
                        self.assertEqual(len(source_rows), 144)
                        rows = {}
                        for row in manifest['conditions']:
                            key = row['noise'], row['snr_db'], row['statement']
                            self.assertNotIn(key, rows)
                            source = source_dir / source_rows[key]['output']
                            target = target_dir / row['output']
                            self.assertEqual((ROOT / row['source']).resolve(), source.resolve())
                            self.assertEqual(row['source_sha256'], source_rows[key]['output_sha256'])
                            self.assertEqual(row['source_sha256'], sha(source))
                            self.assertEqual(row['output_sha256'], sha(target))
                            rows[key] = row['output_sha256']
                        self.assertEqual(len(rows), 144)
                        outputs[method, candidate, bpf] = rows
                        key = ('single', 0, 'instruction01')
                        example = next(row for row in manifest['conditions']
                                       if (row['noise'], row['snr_db'], row['statement']) == key)
                        original = pcm16(ROOT / example['source'])
                        processed = pcm16(target_dir / example['output'])
                        if method == 'ss_fixed':
                            self.assertLessEqual(compare_ss(original, processed,
                                                             1 if candidate == 'ss01' else 5)['max_abs_error_lsb'], 1)
                        else:
                            self.assertLessEqual(compare_wiener(original, processed,
                                1. if candidate == 'wiener01' else 1.5)['max_abs_error_lsb'], 1)
        for method, (_, candidates) in POST_RUNS.items():
            for bpf in BPF_RUNS:
                self.assertEqual(sum(outputs[method, candidates[0], bpf][key] !=
                                     outputs[method, candidates[1], bpf][key]
                                     for key in outputs[method, candidates[0], bpf]), 144)

    def test_old_ss_layout_is_archived_outside_active_results(self):
        active = ROOT / 'experiment/post/ss_fixed'
        history = ROOT / 'experiment/history/ss_fixed'
        if not history.exists():
            self.skipTest('Historical research results are not installed.')
        self.assertEqual({path.name for path in active.iterdir() if path.is_dir()},
                         {'ss01', 'ss02'})
        self.assertEqual({path.name for path in history.iterdir() if path.is_dir()},
                         {'bpf01', 'bpf02'})
        old_run = '20261125T124220Z-84397a16'
        new_run = POST_RUNS['ss_fixed'][0]
        for bpf in BPF_RUNS:
            old = json.loads((history / bpf / old_run / 'result.json').read_text(encoding='utf-8'))
            archived = {(row['candidate'], row['noise'], row['snr_db'], row['statement']):
                        row['output_sha256'] for row in old['conditions']}
            current = {}
            for candidate in ('ss01', 'ss02'):
                record = json.loads((active / candidate / bpf / new_run / 'result.json').read_text(encoding='utf-8'))
                current.update({(candidate, row['noise'], row['snr_db'], row['statement']):
                                row['output_sha256'] for row in record['conditions']})
            self.assertEqual(archived, current)


if __name__ == '__main__':
    unittest.main()
