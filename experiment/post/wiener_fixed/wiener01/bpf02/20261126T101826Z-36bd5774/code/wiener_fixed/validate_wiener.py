"""Independent SciPy check of the two fixed Wiener C implementations."""
import numpy as np
from scipy.signal import get_window, stft, istft


def reference_signal(x, noise_weight):
    x = np.asarray(x, dtype=np.float64)
    if (x.ndim != 1 or len(x) < 7200 or noise_weight not in (1., 1.5)
            or not np.isfinite(x).all()):
        raise ValueError('Expected mono samples through 0.45 s and a fixed Wiener weight.')
    window = get_window('hann', 512, fftbins=True)
    prefix = x[800:7200]
    frames = np.stack([prefix[i:i + 512] for i in range(0, len(prefix) - 511, 256)])
    noise = np.mean(np.abs(np.fft.rfft(frames * window, axis=1) / sum(window))**2, axis=0)
    _, _, spectrum = stft(x, 16000, window=window, nperseg=512, noverlap=256,
                          nfft=512, boundary='zeros', padded=True)
    power = np.abs(spectrum)**2
    weighted_noise = np.maximum(noise * noise_weight, 1e-30)
    posterior = power / weighted_noise[:, None]
    gain = np.empty_like(power)
    previous_power = np.zeros(len(noise))
    previous_gain = np.zeros(len(noise))
    for frame in range(power.shape[1]):
        immediate = np.maximum(posterior[:, frame] - 1, 0)
        prior = (immediate if frame == 0 else
                 .98 * previous_gain**2 * previous_power / weighted_noise + .02 * immediate)
        current = np.maximum(prior / (1 + prior), .05)
        gain[:, frame] = current
        previous_gain = current
        previous_power = power[:, frame]
    _, output = istft(gain * spectrum, 16000, window=window, nperseg=512,
                      noverlap=256, nfft=512, boundary=True)
    return output[:len(x)]


def compare(source, actual, noise_weight):
    output = reference_signal(source.astype(np.float64) / 32768, noise_weight)
    scaled = np.sign(output) * np.floor(np.abs(output) * 32768 + .5)
    if (not np.isfinite(scaled).all() or np.any(scaled < -32768)
            or np.any(scaled > 32767)):
        raise ValueError('Reference PCM16 overflow; no automatic clipping is permitted.')
    expected = scaled.astype('<i2')
    if actual.shape != expected.shape:
        raise ValueError('C sample count differs from SciPy reference.')
    differences = actual.astype(np.int64) - expected.astype(np.int64)
    maximum = int(np.max(np.abs(differences)))
    count = int(np.count_nonzero(differences))
    if maximum > 1:
        raise ValueError(f'C Wiener result differs from SciPy: {maximum} LSB in {count} samples.')
    return dict(max_abs_error_lsb=maximum, differing_samples=count)
