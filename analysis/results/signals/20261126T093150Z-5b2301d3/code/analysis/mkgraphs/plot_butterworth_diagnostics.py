"""Plot the saved Butterworth diagnostic measurements without recalculating DSP."""
import hashlib
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
os.environ.setdefault('MPLCONFIGDIR', str(ROOT / '.cache/matplotlib'))
import matplotlib
matplotlib.use('Agg')
from matplotlib import font_manager
from matplotlib.lines import Line2D
import matplotlib.pyplot as plt
import numpy as np

if Path('C:/Windows/Fonts/malgun.ttf').is_file():
    font_manager.fontManager.addfont('C:/Windows/Fonts/malgun.ttf')
    plt.rcParams['font.family'] = font_manager.FontProperties(fname='C:/Windows/Fonts/malgun.ttf').get_name()
plt.rcParams.update({'axes.spines.top': False, 'axes.spines.right': False,
                     'axes.unicode_minus': False, 'figure.facecolor': 'white', 'font.size': 10})

NOISES = ('single', 'complex', 'changing')
SNRS = (0, 5, 10, 20)
FILTERS = ('bpf01', 'bpf02')
FILTER_COLORS = {'bpf01': '#0867a1', 'bpf02': '#c44e31'}
SNR_COLORS = {0: '#b24848', 5: '#ba8125', 10: '#248d67', 20: '#2663af'}


def render(stage, groups, spectra, conditions):
    directory = stage / 'graphs'
    directory.mkdir()
    grouped = {(r['filter'], r['noise'], r['snr_db']): r for r in groups}
    measured = {(r['filter'], r['noise'], r['snr_db']): [] for r in groups}
    for row in conditions:
        measured[row['filter'], row['noise'], row['snr_db']].append(row)
    spectral = {}
    for row in spectra:
        spectral.setdefault((row['filter'], row['noise'], row['snr_db']), []).append(row)
    if (len(grouped) != 24 or len(conditions) != 288 or
        any(len(v) != 12 for v in measured.values()) or
        any(len(v) != 1025 for v in spectral.values())):
        raise ValueError('Incomplete grouped Butterworth measurements for plots.')
    graphs = []

    def save(fig, identity, title, explanation):
        relative = f'graphs/{identity}.png'
        fig.savefig(stage / relative, dpi=170, facecolor='white', bbox_inches='tight')
        plt.close(fig)
        path = stage / relative
        graphs.append(dict(id=identity, path=relative, title=title, explanation=explanation,
                           size=path.stat().st_size,
                           sha256=hashlib.sha256(path.read_bytes()).hexdigest()))

    fig, axes = plt.subplots(3, 3, figsize=(13.5, 9.5), sharex='col')
    e1_rows = (
        ('e1_power_bias_db', 'Estimate bias (dB)'),
        ('e1_shape_tvd', 'PSD shape TVD'),
        ('e1_speech_component_percent', 'Speech in prefix (%)'),
    )
    for col, noise in enumerate(NOISES):
        for row, (metric, label) in enumerate(e1_rows):
            axis = axes[row, col]
            for bpf in FILTERS:
                series = [grouped[bpf, noise, snr] for snr in SNRS]
                means = np.asarray([s[metric + '_mean'] for s in series], dtype=float)
                lows = np.asarray([s[metric + '_min'] for s in series], dtype=float)
                highs = np.asarray([s[metric + '_max'] for s in series], dtype=float)
                axis.plot(SNRS, means, '-o', color=FILTER_COLORS[bpf], lw=1.8,
                          markersize=4, label=bpf)
                axis.fill_between(SNRS, lows, highs, color=FILTER_COLORS[bpf], alpha=.11)
            axis.grid(alpha=.18)
            if col == 0:
                axis.set_ylabel(label)
            if row == 0:
                axis.set_title(noise.capitalize())
            if row == 2:
                axis.set_xlabel('Input SNR (dB)')
            axis.set_xticks(SNRS)
    fig.legend([Line2D([0], [0], color=FILTER_COLORS[bpf], marker='o', lw=1.8)
                for bpf in FILTERS], FILTERS, loc='upper center', ncol=2, frameon=False,
               bbox_to_anchor=(.5, .967))
    fig.suptitle('E1  |  Fixed SS noise estimate on Butterworth outputs', y=.997, fontsize=15)
    fig.text(.5, .018, 'Lines: equal-weight mean of 12 statements. Shading: statement min–max. Changing before/after split: group_summary.csv.',
             ha='center', fontsize=9)
    fig.tight_layout(rect=(0, .045, 1, .93))
    save(fig, 'BPF_E1', 'E1: initial noise estimate error',
         '24 SS-prefix frames compared with actual filtered added noise over registered speech; Changing phase values are in the CSV.')

    fig, axes = plt.subplots(1, 3, figsize=(15.5, 5.1), sharey=True)
    finite_values = []
    for axis, noise in zip(axes, NOISES):
        for snr in SNRS:
            for bpf in FILTERS:
                rows = spectral[bpf, noise, snr]
                frequency = np.asarray([r['frequency_hz'] for r in rows], dtype=float)
                ratios = np.asarray([np.nan if r['speech_noise_ratio_db'] is None
                                     else r['speech_noise_ratio_db'] for r in rows], dtype=float)
                finite_values.extend(ratios[np.isfinite(ratios)])
                axis.plot(frequency, ratios, color=SNR_COLORS[snr],
                          ls='-' if bpf == 'bpf01' else '--', lw=1,
                          label=f'{snr} dB · {bpf}')
        axis.set(title=noise.capitalize(), xlabel='Frequency (Hz)', xlim=(0, 8000))
        axis.grid(alpha=.18)
    axes[0].set_ylabel('Speech / added noise (dB)')
    if not finite_values:
        raise ValueError('All M2 spectrum ratios are undefined.')
    # Shared display limits make filter/noise panels comparable; saved bins stay untouched.
    low, high = np.percentile(finite_values, [1, 99])
    for axis in axes:
        axis.set_ylim(low - 3, high + 3)
    handles, labels = axes[0].get_legend_handles_labels()
    fig.legend(handles, labels, loc='upper center', ncol=4, fontsize=9,
               frameon=False, bbox_to_anchor=(.5, .93))
    fig.suptitle('M2  |  Frequency-resolved SNR after Butterworth filtering', y=.995, fontsize=15)
    fig.text(.5, .018, 'Ratio of equal-weight mean linear PSDs; common paired Clean RMS normalization. Solid: bpf01 · Dashed: bpf02. Display clipped at pooled 1st–99th percentiles.',
             ha='center', fontsize=8.5)
    fig.tight_layout(rect=(0, .065, 1, .82))
    save(fig, 'BPF_M2', 'M2: frequency-resolved SNR',
         'Ratio of 12-statement mean speech and added-noise linear PSD, with display-only percentile limits.')

    fig, axes = plt.subplots(1, 3, figsize=(13.5, 5.3), sharey=True)
    for axis, noise in zip(axes, NOISES):
        for bpf, offset in (('bpf01', -.16), ('bpf02', .16)):
            series = [grouped[bpf, noise, snr] for snr in SNRS]
            x = np.asarray(SNRS, dtype=float) + offset
            means = np.asarray([r['m3_median_db_mean'] for r in series])
            lows = np.asarray([r['m3_median_db_min'] for r in series])
            highs = np.asarray([r['m3_median_db_max'] for r in series])
            axis.errorbar(x, means, yerr=[means - lows, highs - means], fmt='o-',
                          lw=1.7, capsize=3, color=FILTER_COLORS[bpf], label=bpf, zorder=3)
            for snr, center in zip(SNRS, x):
                values = [r['m3_median_db'] for r in measured[bpf, noise, snr]]
                axis.scatter(np.full(12, center), values, s=10, alpha=.22,
                             color=FILTER_COLORS[bpf], linewidths=0)
        axis.set(title=noise.capitalize(), xlabel='Input SNR (dB)', xticks=SNRS)
        axis.grid(alpha=.18)
    axes[0].set_ylabel('Median short-time SNR (dB)')
    handles, labels = axes[0].get_legend_handles_labels()
    fig.legend(handles[:2], labels[:2], loc='upper center', ncol=2, frameon=False,
               bbox_to_anchor=(.5, .93))
    fig.suptitle('M3  |  Short-time SNR after Butterworth filtering', y=.995, fontsize=15)
    fig.text(.5, .018, 'Each point: one statement median across complete 32 ms speech frames. Large marker: 12-statement mean. Whisker: statement min–max.',
             ha='center', fontsize=9)
    fig.tight_layout(rect=(0, .06, 1, .82))
    save(fig, 'BPF_M3', 'M3: short-time SNR',
         'Mean and range of 12 paired statement median 32 ms frame SNR values, with individual values shown.')
    return graphs
