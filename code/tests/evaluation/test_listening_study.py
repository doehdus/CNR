import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('listening_selection', ROOT / 'code/evaluation/select_listening_study.py')
selection = importlib.util.module_from_spec(spec)
spec.loader.exec_module(selection)


class ListeningSelectionTests(unittest.TestCase):
    def test_approved_assignment_matches_existing_audio_without_fabricating_missing_metrics(self):
        assignment = selection.select(ROOT)
        self.assertEqual(assignment['actual_audio_count'], 60)
        self.assertEqual(len(assignment['missing_metrics']), 36)
        trials = [r for group in assignment['groups'] for r in group['trials']]
        self.assertEqual(len({r['audio_id'] for r in trials}), 60)
        for group in assignment['groups']:
            self.assertEqual(sum(r['sentence_id'].startswith('instruction') for r in group['trials']), 6)
            self.assertEqual(sum(r['sentence_id'].startswith('warning') for r in group['trials']), 6)
        for row in trials:
            if row['processing_id'] in 'DE':
                self.assertIsNotNone(row['stoi'])
                self.assertIsNotNone(row['estoi'])
                self.assertEqual(row['prefilter_id'], 'bpf01')
            else:
                self.assertIsNone(row['stoi'])
                self.assertIsNone(row['estoi'])


if __name__ == '__main__':
    unittest.main()
