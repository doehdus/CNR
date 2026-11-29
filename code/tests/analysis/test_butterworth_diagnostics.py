"""Independent checks for E1/M2/M3 on actual, paired Butterworth outputs."""
import json
from pathlib import Path
import subprocess
import unittest
import wave

import numpy as np
from scipy.signal import butter, sosfilt

from analysis.mkgraphs.run_research import ROOT, prepare_inputs


def pcm(path):
    with wave.open(str(path), 'rb') as stream:
        return np.frombuffer(stream.readframes(stream.getnframes()), dtype='<i2').astype(np.float64) / 32768


def psd(signal, begin, length, detrend, scale):
    frame = signal[begin:begin + length]
    if detrend:
        frame = frame - frame.mean()
    transform = np.fft.rfft(frame * np.hanning(length + 1)[:-1])
    power = transform.real**2 + transform.imag**2
    power[1:-1] *= 2
    return power * scale


class ButterworthDiagnosticsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow, _, _, cls.metadata, cls.intervals, _ = prepare_inputs(ROOT)
        cls.cache = ROOT / '.cache/noise_analysis'
        cls.cache.mkdir(parents=True, exist_ok=True)

    def case(self, number, noise, snr, statement):
        bpf = f'bpf{number:02d}'
        executable = self.cache / f'test-bpf-diag-{number}.exe'
        subprocess.run([str(ROOT / '.tools/tcc/tcc.exe'), '-std=c99', '-Wall', '-Werror',
                        f'-DBPF_NUMBER={number}',
                        str(ROOT / 'analysis/mkgraphs/butterworth_diagnostics.c'),
                        '-o', str(executable)], check=True)
        run = ('experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9' if number == 1 else
               'experiment/pre/butterworth2result/20261124T143946Z-c6588e16')
        wav = ROOT / run / noise / f'snr{snr:02d}' / f'{statement}.wav'
        reference = ROOT / 'data/reference' / f'{statement}.wav'
        gain = float(self.metadata[noise, snr, statement]['common_gain_for_utterance'])
        start, end = self.intervals[statement]
        command = [str(executable), '--mixture', str(wav), '--reference', str(reference),
                   '--gain', repr(gain), '--start', str(start), '--end', str(end)]
        if noise == 'changing':
            command.extend(['--split', '40000'])
        result = json.loads(subprocess.run(command, capture_output=True, text=True, check=True).stdout)
        return result, pcm(wav), pcm(reference), gain, start, end, command

    def test_real_changing_condition_matches_independent_reference(self):
        for number in (1, 2):
            with self.subTest(filter=number):
                result, mixture, reference, gain, start, end, _ = self.case(
                    number, 'changing', 5, 'instruction04')
                edges = (75, 7900) if number == 1 else (109, 6000)
                order = 4 if number == 1 else 16
                gain_out = 10 ** (-1.7 / 20)
                clean = sosfilt(butter(order, edges, btype='bandpass', fs=16000,
                                       output='sos'), reference * gain) * gain_out
                added = mixture - clean
                rms = np.sqrt(np.mean(clean[start:end]**2))
                self.assertAlmostEqual(result['filtered_clean_rms'], rms, delta=2e-9)

                window_sum = np.hanning(513)[:-1].sum()
                prefix = np.mean([psd(mixture, 800 + i * 256, 512, False, 1 / window_sum**2)
                                  for i in range(24)], axis=0)
                frames = [i for i in range(0, len(mixture) - 511, 256)
                          if i >= start and i + 512 <= end]
                truth = np.mean([psd(added, i, 512, False, 1 / window_sum**2)
                                 for i in frames], axis=0)
                bias = 10 * np.log10(prefix.sum() / truth.sum())
                tvd = np.abs(prefix / prefix.sum() - truth / truth.sum()).sum() / 2
                self.assertAlmostEqual(result['e1']['overall']['power_bias_db'], bias, delta=2e-5)
                self.assertAlmostEqual(result['e1']['overall']['shape_tvd'], tvd, delta=2e-7)
                for phase, starts in (('before', [i for i in frames if i + 512 <= 40000]),
                                      ('after', [i for i in frames if i >= 40000])):
                    phase_psd = np.mean([psd(added, i, 512, False, 1 / window_sum**2)
                                         for i in starts], axis=0)
                    expected = 10 * np.log10(prefix.sum() / phase_psd.sum())
                    self.assertAlmostEqual(result['e1'][phase]['power_bias_db'], expected, delta=2e-5)

                ratios = [10 * np.log10(np.sum(clean[i:i + 512]**2) /
                                        np.sum(added[i:i + 512]**2)) for i in frames]
                self.assertAlmostEqual(result['m3']['median_db'], np.median(ratios), delta=2e-6)
                self.assertEqual(result['m3']['frame_count'], len(frames))

                spectral_frames = [i for i in range(0, len(mixture) - 2047, 1024)
                                   if i >= start and i + 2048 <= end]
                scale = 1 / (16000 * np.sum(np.hanning(2049)[:-1]**2)) / rms**2
                for signal, field in ((clean, 'speech_psd'), (added, 'added_noise_psd')):
                    expected = np.mean([psd(signal, i, 2048, True, scale)
                                        for i in spectral_frames], axis=0)
                    actual = np.asarray(result['m2'][field])
                    np.testing.assert_allclose(actual, expected, rtol=3e-5, atol=1e-12)

    def test_rejects_invalid_changing_split(self):
        _, _, _, _, _, _, command = self.case(1, 'changing', 0, 'instruction01')
        command[-1] = '8000'  # Outside the registered speech interval.
        rejected = subprocess.run(command, capture_output=True, text=True)
        self.assertNotEqual(rejected.returncode, 0)
        self.assertIn('split mismatch', rejected.stderr)


if __name__ == '__main__':
    unittest.main()
