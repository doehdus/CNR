"""Protect author provenance, actual framing, and paired evaluation intervals."""
import importlib.util
import contextlib
import io
import json
import re
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from pystoi import stoi

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'code'))
spec = importlib.util.spec_from_file_location('run_research_omlsa', ROOT/'code/post/run_research_omlsa.py')
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
from evaluation.omlsa_metrics import paired_scores
from evaluation.calculate_metrics import main as metrics_main
from evaluation.omlsa_comparison import paired_scores as compare_scores
from post.omlsa_imcra.profiles import CONFIG, configured_source, load_profile


class AuthorOutputTests(unittest.TestCase):
    def test_named_profiles_preserve_default_and_only_change_declared_assignments(self):
        original = (runner.ASSETS/'reference/omlsa.m').read_bytes()
        default, edits01 = configured_source(original, 'OM_LSA_IMCRA01')
        self.assertEqual(default, original)
        self.assertEqual(edits01, [])
        adapted, edits02 = configured_source(original, 'OM_LSA_IMCRA02')
        self.assertEqual({r['parameter'] for r in edits02},
                         {'alpha_s_ref','alpha_d_ref','Vwin','f_l','f_u'})
        def normalized(source):
            for edit in edits02:
                pattern = rb'(?m)^('+edit['parameter'].encode()+rb'\s*=\s*)[^;\r\n]+(;)'
                source = re.sub(pattern,lambda m:m.group(1)+b'PARAMETER'+m.group(2),source)
            return source
        self.assertEqual(normalized(adapted), normalized(original))
        with self.assertRaises(ValueError):
            configured_source(original+b'\n', 'OM_LSA_IMCRA02')

    def test_profile_rejects_accidental_snr_floor_changes(self):
        catalog = json.loads(CONFIG.read_text(encoding='utf-8'))
        catalog['candidates']['OM_LSA_IMCRA02']['overrides']['eta_min_dB'] = -12
        with tempfile.TemporaryDirectory(dir=ROOT/'.cache') as tmp:
            path=Path(tmp)/'catalog.json'
            path.write_text(json.dumps(catalog),encoding='utf-8')
            with self.assertRaises(ValueError):
                load_profile('OM_LSA_IMCRA02', path)

    def test_downloaded_author_source_has_fixed_fingerprint(self):
        self.assertEqual(runner.digest(runner.ASSETS/'reference/omlsa.m'), runner.SOURCE_SHA256)

    def test_legacy_framing_keeps_written_samples_without_padding(self):
        with tempfile.TemporaryDirectory(dir=ROOT/'.cache') as tmp:
            path = Path(tmp)/'output.wav'
            count = 16013
            actual = ((count-384)//128)*128+384
            pcm = np.arange(actual, dtype=np.int16)
            runner.canonical_wav(path, pcm)
            report = dict(sample_count=actual, peak=.5, overflow_samples=0)
            np.testing.assert_array_equal(runner.author_pcm(path, count, report), pcm)
            self.assertGreater(count-actual, 0)
            with self.assertRaises(ValueError):
                runner.author_pcm(path, count, dict(report, overflow_samples=1))
            path.write_bytes(path.read_bytes()[:-2])
            with self.assertRaises(ValueError):
                runner.author_pcm(path, count, report)


class PairedIntervalTests(unittest.TestCase):
    def test_new_cli_rejects_ambiguous_or_incomplete_evaluation_requests(self):
        cases = [
            ['--omlsa-compare'],
            ['--omlsa01-result', 'missing.json'],
            ['--omlsa-compare', '--omlsa01-result', '01.json', '--omlsa02-result', '02.json', '--omlsa-imcra'],
            ['--omlsa-imcra'],
            ['--omlsa-run-id', '20261202T000000Z-12345678'],
            ['--omlsa-imcra', '--omlsa-run-id', '20261202T000000Z-12345678', '--post-candidates'],
            ['--omlsa-imcra', '--omlsa-run-id', '20261202T000000Z-12345678', '--max-delay-seconds', '0'],
        ]
        for arguments in cases:
            with self.subTest(arguments=arguments), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as caught:
                    metrics_main(arguments)
                self.assertEqual(caught.exception.code, 2)

    def test_delay_and_short_tail_use_the_same_clean_interval(self):
        rng = np.random.default_rng(17)
        clean = rng.normal(0, .1, 48000)
        noise = rng.normal(0, .02, clean.size)
        delay = 23
        baseline = np.r_[np.zeros(delay), (clean+noise)[:-delay]]
        processed = baseline[:-61]*.75
        scores = paired_scores(clean, baseline, processed)
        self.assertEqual(scores['alignment_delay_samples'], delay)
        self.assertEqual(scores['reference_trim_start'], 0)
        self.assertEqual(scores['compared_trim_start'], delay)
        count = len(processed)-delay
        self.assertEqual(scores['scored_samples'], count)
        for metric, extended in [('stoi', False), ('estoi', True)]:
            before = stoi(clean[:count], baseline[delay:delay+count], 16000, extended=extended)
            after = stoi(clean[:count], processed[delay:delay+count], 16000, extended=extended)
            self.assertAlmostEqual(scores[metric], after, delta=1e-12)
            self.assertAlmostEqual(scores['baseline_'+metric], before, delta=1e-12)
            self.assertAlmostEqual(scores['delta_'+metric], after-before, delta=1e-12)

    def test_longer_or_nonoverlapping_output_is_rejected(self):
        clean = np.random.default_rng(18).normal(0, .1, 24000)
        with self.assertRaises(ValueError):
            paired_scores(clean, clean, np.r_[clean, 0])

    def test_candidate_comparison_scores_both_on_one_clean_interval(self):
        rng = np.random.default_rng(102)
        clean = rng.normal(0,.1,40000)
        delay = 19
        baseline = np.r_[np.zeros(delay),clean[:-delay]] + rng.normal(0,.015,len(clean))
        output01=baseline[:-21]
        output02=(baseline+rng.normal(0,.02,len(clean)))[:-73]
        scores=compare_scores(clean,baseline,output01,output02)
        self.assertEqual(scores['alignment_delay_samples'],delay)
        count=len(output02)-delay
        self.assertEqual(scores['scored_samples'],count)
        for metric,extended in [('stoi',False),('estoi',True)]:
            first=stoi(clean[:count],output01[delay:delay+count],16000,extended=extended)
            second=stoi(clean[:count],output02[delay:delay+count],16000,extended=extended)
            self.assertAlmostEqual(scores[metric+'01'],first,delta=1e-12)
            self.assertAlmostEqual(scores[metric+'02'],second,delta=1e-12)
            self.assertAlmostEqual(scores['delta_'+metric],second-first,delta=1e-12)


if __name__ == '__main__':
    unittest.main()
