"""Verify completed SS/Wiener scores against the actual paired WAVs."""
import csv
from pathlib import Path
import unittest

import soundfile as sf
from pystoi import stoi

ROOT = Path(__file__).resolve().parents[3]
RUN = ROOT / 'experiment/evaluation/post_candidates/20261126T125101Z-a13a2f59'


class CompletedPostMetricsTest(unittest.TestCase):
    def test_all_eight_branches_use_real_paired_audio(self):
        if not RUN.exists():
            self.skipTest('Completed postprocessing metric run is not installed.')
        with (RUN / 'conditions.csv').open(encoding='utf-8-sig', newline='') as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(len(rows), 1152)
        self.assertEqual(len({(r['algorithm'], r['candidate'], r['prefilter'], r['noise'],
                               r['snr_db'], r['statement']) for r in rows}), 1152)
        for bpf in ('bpf01', 'bpf02'):
            selected = [r for r in rows if r['prefilter'] == bpf and r['noise'] == 'changing'
                        and r['snr_db'] == '5' and r['statement'] == 'warning03']
            self.assertEqual(len(selected), 4)
            self.assertEqual(len({(r['alignment_delay_samples'], r['reference_trim_start'],
                                   r['compared_trim_start'], r['scored_samples'])
                                  for r in selected}), 1)
            for row in selected:
                with self.subTest(prefilter=bpf, candidate=row['candidate']):
                    clean, clean_rate = sf.read(ROOT / row['reference'], dtype='float64')
                    output, output_rate = sf.read(ROOT / row['compared'], dtype='float64')
                    self.assertEqual((clean_rate, output_rate), (16000, 16000))
                    reference_start = int(row['reference_trim_start'])
                    compared_start = int(row['compared_trim_start'])
                    count = int(row['scored_samples'])
                    reference = clean[reference_start:reference_start + count]
                    processed = output[compared_start:compared_start + count]
                    for metric, extended in (('stoi', False), ('estoi', True)):
                        self.assertAlmostEqual(stoi(reference, processed, 16000,
                                                    extended=extended), float(row[metric]), delta=1e-12)


if __name__ == '__main__':
    unittest.main()
