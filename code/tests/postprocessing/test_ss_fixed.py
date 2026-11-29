import ast
import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import wave
from unittest import mock

import numpy as np
from scipy.signal import get_window, stft, istft
from scipy.ndimage import convolve1d

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT/'code/post/ss_fixed'
spec = importlib.util.spec_from_file_location('validate_ss', SOURCE/'validate_ss.py')
validation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validation)
runner_spec = importlib.util.spec_from_file_location('run_research_ss',SOURCE.parent/'run_research_ss.py')
runner = importlib.util.module_from_spec(runner_spec)
runner_spec.loader.exec_module(runner)
from common import inputs as post_inputs


def original_team_reference(x, alpha):
    """Execute the original team's processing AST without its batch/metric code."""
    tree = ast.parse((SOURCE/'reference/team_generate_and_evaluate.py').read_text(encoding='utf-8'))
    main = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'main')
    outer = next(n for n in main.body if isinstance(n, ast.For) and isinstance(n.target, ast.Tuple))
    inner = next(n for n in outer.body if isinstance(n, ast.For))
    start = next(i for i,n in enumerate(inner.body) if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='prefix')
    end = next(i for i,n in enumerate(inner.body) if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='corr')
    loop = next(n for n in inner.body if isinstance(n,ast.For) and isinstance(n.target,ast.Name) and n.target.id=='alpha')
    stop = next(i for i,n in enumerate(loop.body) if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='dest')
    nodes = inner.body[start:end]+loop.body[:stop]
    env = dict(x=x, alpha=alpha, np=np, w=get_window('hann',512,fftbins=True), stft=stft, istft=istft, convolve1d=convolve1d)
    exec(compile(ast.Module(body=nodes,type_ignores=[]),'<frozen-team-processing>','exec'),env)
    return env['q']


class FixedSSTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        (ROOT/'.cache/noise_analysis').mkdir(parents=True,exist_ok=True)
        cls.tmp = tempfile.TemporaryDirectory(dir=ROOT/'.cache/noise_analysis')
        cls.base = Path(cls.tmp.name)
        cls.engines={candidate:cls.base/f'{candidate}.exe' for candidate in ('ss01','ss02')}
        for candidate,engine in cls.engines.items():
            subprocess.run([str(ROOT/'.tools/tcc/tcc.exe'),'-std=c99','-Wall','-Werror',
                            str(SOURCE/candidate/f'{candidate}.c'),'-o',str(engine)],check=True)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def wav(self, name, pcm, rate=16000):
        path = self.base/name
        with wave.open(str(path),'wb') as f:
            f.setparams((1,2,rate,len(pcm),'NONE','not compressed'))
            f.writeframes(np.asarray(pcm,dtype='<i2').tobytes())
        return path

    def test_scipy_and_original_team_match_c_at_boundaries_and_both_alphas(self):
        rng = np.random.default_rng(1125)
        cases = [np.zeros(7200,dtype=np.int16),rng.integers(-6000,6000,7425,dtype=np.int16)]
        impulse = np.zeros(8192,dtype=np.int16)
        impulse[[0,799,800,1311,7199,7200,8191]] = [12000,-15000,11000,9000,-10000,14000,-16000]
        cases.append(impulse)
        t = np.arange(16385)/16000
        cases.append(np.rint(8000*np.cos(2*np.pi*1000*t)+2000*np.cos(np.pi*np.arange(len(t)))).astype(np.int16))
        for k, pcm in enumerate(cases):
            source = self.wav(f'input-{k}.wav',pcm)
            for candidate,alpha in [('ss01',1),('ss02',5)]:
                with self.subTest(case=k,alpha=alpha):
                    output = self.base/f'output-{k}-{alpha}.wav'
                    subprocess.run([str(self.engines[candidate]),'--input',str(source),'--output',str(output)],capture_output=True,check=True)
                    with wave.open(str(output),'rb') as f: actual=np.frombuffer(f.readframes(f.getnframes()),dtype='<i2')
                    expected = original_team_reference(pcm.astype(float)/32768,alpha)
                    maximum=int(np.max(abs(actual.astype(np.int64)-expected.astype(np.int64))))
                    self.assertLessEqual(maximum,1 if k==3 else 0)
                    self.assertEqual(validation.compare(pcm,actual,alpha)['max_abs_error_lsb'],maximum)

    def test_preserves_input_and_existing_output_and_measure_creates_no_wav(self):
        source = self.wav('preserve.wav',np.zeros(8000,dtype=np.int16))
        output = self.base/'existing.wav'; output.write_bytes(b'preserve existing result')
        before = source.read_bytes(),output.read_bytes()
        command=[str(self.engines['ss01']),'--input',str(source)]
        self.assertNotEqual(subprocess.run(command+['--output',str(output)],capture_output=True).returncode,0)
        self.assertNotEqual(subprocess.run(command+['--output',str(source)],capture_output=True).returncode,0)
        names=set(self.base.iterdir())
        subprocess.run(command+['--measure-only'],capture_output=True,check=True)
        self.assertEqual(set(self.base.iterdir()),names)
        self.assertEqual((source.read_bytes(),output.read_bytes()),before)

    def test_rejects_short_wrong_rate_runtime_alpha_and_truncated_wav(self):
        short=self.wav('short.wav',np.zeros(7199,dtype=np.int16))
        rate=self.wav('rate.wav',np.zeros(8000,dtype=np.int16),8000)
        truncated=self.wav('truncated.wav',np.zeros(8000,dtype=np.int16))
        truncated.write_bytes(truncated.read_bytes()[:-2])
        for source,candidate,extra in [(short,'ss01',[]),(rate,'ss01',[]),(truncated,'ss02',[]),
                                       (rate,'ss02',['--alpha','1'])]:
            with self.subTest(source=source.name,candidate=candidate):
                output=self.base/(source.stem+'-bad.wav')
                self.assertNotEqual(subprocess.run([str(self.engines[candidate]),'--input',str(source),'--output',str(output),*extra],capture_output=True).returncode,0)
                self.assertFalse(output.exists())

    def test_fixed_candidates_cannot_be_switched_at_runtime(self):
        source=self.wav('fixed.wav',np.zeros(8000,dtype=np.int16))
        for candidate,alpha in [('ss01',1),('ss02',5)]:
            with self.subTest(candidate=candidate):
                report=json.loads(subprocess.run([str(self.engines[candidate]),'--input',str(source),'--measure-only'],
                    capture_output=True,text=True,check=True).stdout)
                self.assertEqual((report['candidate'],report['alpha']),(candidate,alpha))
                self.assertNotEqual(subprocess.run([str(self.engines[candidate]),'--input',str(source),
                    '--alpha',str(5 if alpha==1 else 1),'--measure-only'],capture_output=True).returncode,0)


class BatchInputTests(unittest.TestCase):
    def test_changed_duplicate_and_wrong_filter_records_rejected_before_compile(self):
        paths=['experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9',
               'experiment/pre/butterworth2result/20261124T143946Z-c6588e16']
        manifest=ROOT/paths[0]/'result.json'
        if not manifest.exists(): self.skipTest('No explicit completed Butterworth input run installed.')
        original=post_inputs.read
        for change in ('hash','duplicate','gain','status'):
            changed=copy.deepcopy(original(manifest))
            if change=='hash': changed['conditions'][0]['output_sha256']='0'*64
            elif change=='duplicate': changed['conditions'][1]=changed['conditions'][0]
            elif change=='gain': changed['candidate']['output_gain_db']=0
            else: changed['status']='preparing'
            def read(path): return changed if Path(path)==manifest else original(path)
            with self.subTest(change=change),mock.patch.object(post_inputs,'read',side_effect=read),mock.patch.object(runner.subprocess,'run') as process:
                with self.assertRaises(ValueError): runner.generate(*paths)
                process.assert_not_called()

    def test_workflow_settings_cannot_silently_change(self):
        changed=runner.read(ROOT/'code/config/workflow.json')
        changed['candidates']['ss_fixed']['parameters']['ss01']['beta']=.2
        with mock.patch.object(runner,'read',return_value=changed):
            with self.assertRaisesRegex(ValueError,'Workflow differs'): runner.generate('unused','unused')


if __name__=='__main__': unittest.main()
