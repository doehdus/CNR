import importlib.util
from pathlib import Path
import unittest
import hashlib
import json
import tempfile
import wave

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('listening_selection', ROOT / 'code/evaluation/select_listening_study.py')
selection = importlib.util.module_from_spec(spec)
spec.loader.exec_module(selection)


class ListeningSelectionTests(unittest.TestCase):
    def test_followup_methods_and_variable_group_sizes_use_explicit_config(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.cache') as directory:
            root = Path(directory)
            audio_path = 'outputs/bpf01_logmmse01/single/snr05/warning06.wav'
            audio_root = root / 'website/public/dataset/audio'
            wav = audio_root / audio_path
            wav.parent.mkdir(parents=True)
            # Synthetic temporary WAV; never a completed research result.
            with wave.open(str(wav), 'wb') as stream:
                stream.setparams((1, 2, 16000, 160, 'NONE', 'not compressed'))
                stream.writeframes(bytes(320))
            content = wav.read_bytes()
            (audio_root / 'catalog.json').write_text(json.dumps({'files': [dict(path=audio_path, size=len(content), sha256=hashlib.sha256(content).hexdigest())]}), encoding='utf-8')
            config = dict(version=3, study_id='followup-fixture', playback_order='group-fixed-v1', metrics_policy='not-linked',
                          questionnaire_version='fixture', scale_version='fixture', limitations=[],
                          methods={'F': dict(label='BPF01 + Log-MMSE', prefilter_id='bpf01', postfilter_id='logmmse01', audio_prefix='outputs/bpf01_logmmse01')},
                          groups=[dict(id=str(i+1), trials=[['warning06', 'single', 5, 'F']] * (i % 2 + 1)) for i in range(6)])
            (root / 'code/config').mkdir(parents=True)
            (root / 'code/config/listening_study.json').write_text(json.dumps(config), encoding='utf-8')
            result = selection.select(root)
            self.assertEqual(result['version'], 3)
            self.assertEqual([len(g['trials']) for g in result['groups']], [1, 2, 1, 2, 1, 2])
            self.assertEqual(result['actual_assignment_count'], 9)
            self.assertEqual(result['actual_audio_count'], 1)
            self.assertEqual(result['methods'], config['methods'])
            self.assertEqual(len({r['trial_id'] for g in result['groups'] for r in g['trials']}), 9)
            self.assertTrue(all(r['stoi'] is None and r['estoi'] is None for g in result['groups'] for r in g['trials']))

    def test_fixed_groups_match_all_fifty_user_supplied_rows(self):
        assignment = selection.select(ROOT)
        self.assertEqual(assignment['actual_audio_count'], 48)
        self.assertEqual(assignment['actual_assignment_count'], 50)
        self.assertEqual(assignment['playback_order'], 'group-fixed-v1')
        # Transcribed independently from the five approved screenshot tables.
        expected = [
            'warning06/complex/10/A instruction06/single/5/E instruction05/changing/10/B warning01/complex/0/E warning02/changing/5/D instruction04/complex/0/A warning03/single/20/B warning04/changing/0/D instruction02/complex/5/B instruction03/changing/0/E',
            'warning03/single/20/D instruction04/complex/0/B warning02/changing/5/E warning01/complex/0/D instruction03/changing/0/A instruction06/single/5/D warning06/complex/10/E instruction01/single/0/B instruction05/changing/10/A warning05/complex/5/B',
            'warning03/single/20/E warning01/complex/0/A instruction05/changing/10/D instruction01/single/0/A warning05/complex/5/E instruction06/single/5/B instruction04/complex/0/D warning02/changing/5/A instruction02/complex/5/E warning04/changing/0/B',
            'warning04/changing/0/A warning06/complex/10/D instruction06/single/5/A warning01/complex/0/B instruction05/changing/10/E warning03/single/20/B instruction02/complex/5/A instruction03/changing/0/D instruction01/single/0/E warning05/complex/5/D',
            'warning06/complex/10/B instruction01/single/0/D warning02/changing/5/B warning05/complex/5/A instruction03/changing/0/B instruction04/complex/0/E warning03/single/20/A warning04/changing/0/E instruction02/complex/5/D instruction05/changing/10/A'
        ]
        for group, approved in zip(assignment['groups'], expected):
            actual = ['/'.join(str(row[k]) for k in ['sentence_id', 'noise_type', 'snr', 'processing_id']) for row in group['trials']]
            self.assertEqual(actual, approved.split())
            self.assertEqual([row['position'] for row in group['trials']], list(range(1, 11)))
            for row in group['trials']:
                self.assertIsNone(row['stoi'])
                self.assertIsNone(row['estoi'])
                self.assertIsNone(row['metric_source'])
                self.assertNotEqual(row['prefilter_id'], 'bpf02')


if __name__ == '__main__':
    unittest.main()
