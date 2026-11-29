"""Independent SciPy reference for the frozen team implementation (PR #6).

This module validates C results; it never writes production WAVs.
"""
import numpy as np
from scipy.signal import get_window, stft, istft
from scipy.ndimage import convolve1d


def reference_signal(x, alpha):
    x = np.asarray(x, dtype=np.float64)
    if x.ndim != 1 or len(x) < 7200 or alpha not in (1, 5) or not np.isfinite(x).all():
        raise ValueError('Expected finite mono samples through 0.45s and alpha 1 or 5.')
    w = get_window('hann', 512, fftbins=True)
    prefix = x[800:7200]
    frames = np.stack([prefix[i:i+512] for i in range(0, len(prefix)-511, 256)])
    noise = np.mean(abs(np.fft.rfft(frames*w, axis=1)/sum(w))**2, axis=0)
    _, _, spectrum = stft(x, 16000, window=w, nperseg=512, noverlap=256,
                          nfft=512, boundary='zeros', padded=True)
    power = abs(spectrum)**2
    gain = np.minimum(np.sqrt(np.maximum(power-alpha*noise[:, None], .02*noise[:, None]) /
                              np.maximum(power, 1e-30)), 1.)
    gain = convolve1d(gain, np.array([.25, .5, .25]), axis=0, mode='nearest')
    for k in range(1, gain.shape[1]):
        gain[:, k] = .6*gain[:, k-1]+.4*gain[:, k]
    _, z = istft(gain*spectrum, 16000, window=w, nperseg=512, noverlap=256,
                 nfft=512, boundary=True)
    return z[:len(x)]


def quantize(z):
    scaled = np.sign(z)*np.floor(abs(z)*32768+.5)
    if not np.isfinite(scaled).all() or np.any(scaled < -32768) or np.any(scaled > 32767):
        raise ValueError('Reference PCM16 overflow; automatic clipping is forbidden.')
    return scaled.astype('<i2')


def compare(source, actual, alpha):
    expected = quantize(reference_signal(source.astype(np.float64)/32768, alpha))
    if actual.shape != expected.shape:
        raise ValueError('C sample count differs from reference.')
    delta = actual.astype(np.int64)-expected.astype(np.int64)
    maximum = int(np.max(abs(delta)))
    changed = int(np.count_nonzero(delta))
    # Independent FFTs can fall on opposite sides of a PCM16 half-step.
    if maximum > 1:
        raise ValueError(f'C differs from SciPy reference: {maximum} LSB, {changed} samples.')
    return dict(max_abs_error_lsb=maximum, differing_samples=changed)
