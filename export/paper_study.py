"""Verify and export completed 12-statement paper-study artifacts for the website."""

import csv
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import shutil
import wave

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

RUNS = {
    "signal_analysis_manifest": "analysis/results/signals/20261123T112950Z-54e19287/manifest.json",
    "signal_analysis_results": "analysis/results/signals/20261123T112950Z-54e19287/results.json",
    "signal_conditions_csv": "analysis/results/signals/20261123T112950Z-54e19287/tables/conditions.csv",
    "signal_initial_csv": "analysis/results/signals/20261123T112950Z-54e19287/tables/initial_estimates.csv",
    "graphs_latest": "analysis/graphs/latest.json",
    "butterworth_latest": "analysis/graphs/butterworth_latest.json",
    "butterworth_manifest": "analysis/results/candidates/butterworth/20261123T142501Z-f9b806ab/manifest.json",
    "butterworth_metrics_csv": "analysis/results/candidates/butterworth/20261123T142501Z-f9b806ab/metrics.csv",
    "bpf_diag_manifest": "analysis/results/signals/20261126T093150Z-5b2301d3/manifest.json",
    "bpf_diag_summary_csv": "analysis/results/signals/20261126T093150Z-5b2301d3/tables/group_summary.csv",
    "bpf_diag_graph_dir": "analysis/graphs/12_Butterworth_후_E1_M2_M3_비교/20261126T093150Z-5b2301d3",
    "bpf01_result": "experiment/pre/butterworth1result/20261124T143914Z-5b54dbe9/result.json",
    "bpf02_result": "experiment/pre/butterworth2result/20261124T143946Z-c6588e16/result.json",
    "post_eval_result": "experiment/evaluation/post_candidates/20261126T125101Z-a13a2f59/result.json",
    "workflow": "code/config/workflow.json",
}

POST_RESULT_SPECS = [
    ("ss_fixed", "ss01", "bpf01", "experiment/post/ss_fixed/ss01/bpf01/20261126T085030Z-3eb9b0b1/result.json"),
    ("ss_fixed", "ss01", "bpf02", "experiment/post/ss_fixed/ss01/bpf02/20261126T085030Z-3eb9b0b1/result.json"),
    ("ss_fixed", "ss02", "bpf01", "experiment/post/ss_fixed/ss02/bpf01/20261126T085030Z-3eb9b0b1/result.json"),
    ("ss_fixed", "ss02", "bpf02", "experiment/post/ss_fixed/ss02/bpf02/20261126T085030Z-3eb9b0b1/result.json"),
    ("wiener_fixed", "wiener01", "bpf01", "experiment/post/wiener_fixed/wiener01/bpf01/20261126T101826Z-36bd5774/result.json"),
    ("wiener_fixed", "wiener01", "bpf02", "experiment/post/wiener_fixed/wiener01/bpf02/20261126T101826Z-36bd5774/result.json"),
    ("wiener_fixed", "wiener02", "bpf01", "experiment/post/wiener_fixed/wiener02/bpf01/20261126T101826Z-36bd5774/result.json"),
    ("wiener_fixed", "wiener02", "bpf02", "experiment/post/wiener_fixed/wiener02/bpf02/20261126T101826Z-36bd5774/result.json"),
]


def _sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def _safe_file(root, relative):
    target = (root / relative).resolve()
    if not target.is_relative_to(root):
        raise ValueError(f"Path escapes project root: {relative}")
    if not target.is_file():
        raise ValueError(f"Required research artifact missing: {relative}")
    return target


def _load_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def _read_csv(path):
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def _float_or_none(value):
    if value is None or value == "":
        return None
    return float(value)


def _int_or_none(value):
    if value is None or value == "":
        return None
    return int(value)


def _verify_wav_bytes(data, expected_size, expected_sha256, label):
    if len(data) != expected_size or _sha256_bytes(data) != expected_sha256:
        raise ValueError(f"{label}: WAV size or SHA-256 mismatch.")
    if len(data) < 44 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError(f"{label}: valid RIFF/WAVE file required.")
    with wave.open(io.BytesIO(data), "rb") as stream:
        if stream.getnchannels() != 1 or stream.getsampwidth() != 2 or stream.getframerate() != 16000:
            raise ValueError(f"{label}: expected 16kHz mono PCM16 WAV.")


def _copy_png(source, target_dir, graph_id, expected_sha256, expected_size=None):
    data = source.read_bytes()
    if not data.startswith(PNG_SIGNATURE):
        raise ValueError(f"{graph_id}: invalid PNG header.")
    if expected_size is not None and len(data) != expected_size:
        raise ValueError(f"{graph_id}: PNG size mismatch.")
    digest = _sha256_bytes(data)
    if digest != expected_sha256:
        raise ValueError(f"{graph_id}: PNG SHA-256 mismatch.")
    target = target_dir / f"{graph_id}.png"
    target.write_bytes(data)
    return {"path": f"paper_study/graphs/{graph_id}.png", "sha256": digest, "size": len(data)}


def _export_graphs(root, graphs_dir):
    graphs = []
    latest = _load_json(_safe_file(root, RUNS["graphs_latest"]))
    sig_manifest_path = _safe_file(root, RUNS["signal_analysis_manifest"])
    if _sha256_bytes(sig_manifest_path.read_bytes()) != latest["source_manifest_sha256"]:
        raise ValueError("Signal analysis manifest SHA-256 mismatch.")
    sig_results = _load_json(_safe_file(root, RUNS["signal_analysis_results"]))
    graph_meta = {row["id"]: row for row in sig_results.get("graphs", [])}
    for item in latest.get("graphs", []):
        gid = item["id"]
        copied = _copy_png(_safe_file(root, item["path"]), graphs_dir, gid, item["sha256"], item.get("size"))
        meta = graph_meta.get(gid, {})
        graphs.append({
            "id": gid,
            "sector": "signal_clean_noise" if item["kind"] in {"clean", "noise"} else "signal_mixture_estimation",
            "kind": item["kind"],
            "role": item["role"],
            "title": meta.get("title", gid),
            "explanation": meta.get("explanation", ""),
            "statement": meta.get("statement"),
            "speaker": meta.get("speaker"),
            "noise": meta.get("noise"),
            **copied,
        })

    bw_latest = _load_json(_safe_file(root, RUNS["butterworth_latest"]))
    bw_manifest_path = _safe_file(root, RUNS["butterworth_manifest"])
    if _sha256_bytes(bw_manifest_path.read_bytes()) != bw_latest["source_candidate_run"]["sha256"]:
        raise ValueError("Butterworth candidate manifest SHA-256 mismatch.")
    bw_manifest = _load_json(bw_manifest_path)
    bw_titles = {
        "B1_tradeoff": ("음성 보존 vs 소음 감소 균형 비교 (4,897개 설정)", "Passband 음성 손실과 평균 소음 전력 감소의 Pareto 경계에서 bpf01·bpf02 위치를 확인합니다."),
        "B2_response": ("선정 후보 주파수 응답 비교", "bpf01(75–7,900Hz, 8차)과 bpf02(109–6,000Hz, 32차)의 크기 응답을 대조합니다."),
        "B3_effect": ("소음별 예상 대역 SNR 변화", "전처리 단독 적용 시 소음 종류별 예상 SNR 변화를 비교합니다."),
    }
    for item in bw_latest.get("graphs", []):
        gid = item["id"]
        art_key = f"graphs/{gid}.png"
        art = bw_manifest["artifacts"][art_key]
        if art["sha256"] != item["sha256"]:
            raise ValueError(f"{gid}: manifest artifact SHA-256 mismatch.")
        copied = _copy_png(_safe_file(root, item["path"]), graphs_dir, gid, item["sha256"], item.get("size"))
        title, explanation = bw_titles.get(gid, (gid, ""))
        graphs.append({
            "id": gid,
            "sector": "prefilter_design",
            "kind": "butterworth_candidate",
            "role": "design",
            "title": title,
            "explanation": explanation,
            **copied,
        })

    diag_manifest = _load_json(_safe_file(root, RUNS["bpf_diag_manifest"]))
    diag_dir = RUNS["bpf_diag_graph_dir"]
    for item in diag_manifest.get("graphs", []):
        gid = item["id"]
        copied = _copy_png(
            _safe_file(root, f"{diag_dir}/{gid}.png"),
            graphs_dir,
            gid,
            item["sha256"],
            item.get("size"),
        )
        graphs.append({
            "id": gid,
            "sector": "prefilter_results",
            "kind": "butterworth_diagnostics",
            "role": "diagnostics",
            "title": item.get("title", gid),
            "explanation": item.get("explanation", ""),
            **copied,
        })
    return graphs, sig_manifest_path, bw_manifest_path, diag_manifest


def _export_audio_runs(root, stage, files):
    catalog = {entry["path"]: entry for entry in files}
    bpf_outputs = {}
    post_outputs = {}
    variant_counts = {}

    for bpf_id, key in (("bpf01", "bpf01_result"), ("bpf02", "bpf02_result")):
        res_path = _safe_file(root, RUNS[key])
        res = _load_json(res_path)
        res_dir = res_path.parent
        count = 0
        for row in res.get("conditions", []):
            src_wav = _safe_file(root, str(res_dir.relative_to(root).as_posix() + "/" + row["output"]))
            data = src_wav.read_bytes()
            _verify_wav_bytes(data, row["size"], row["output_sha256"], f"{bpf_id}/{row['output']}")
            source_entry = catalog.get(row["source"])
            if source_entry and source_entry["sha256"] != row["source_sha256"]:
                raise ValueError(f"{bpf_id}: source WAV mismatch for {row['source']}")
            pub_path = f"outputs/{bpf_id}/{row['output']}"
            target = stage / "audio" / pub_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            catalog[pub_path] = {"path": pub_path, "size": len(data), "sha256": row["output_sha256"]}
            bpf_outputs[(bpf_id, row["noise"], int(row["snr_db"]), row["statement"])] = {
                "path": pub_path,
                "sha256": row["output_sha256"],
            }
            count += 1
        variant_counts[bpf_id] = count

    for algo, cand, bpf_id, rel_json in POST_RESULT_SPECS:
        res_path = _safe_file(root, rel_json)
        res = _load_json(res_path)
        res_dir = res_path.parent
        variant = f"{bpf_id}_{cand}"
        count = 0
        for row in res.get("conditions", []):
            src_wav = _safe_file(root, str(res_dir.relative_to(root).as_posix() + "/" + row["output"]))
            data = src_wav.read_bytes()
            _verify_wav_bytes(data, row["size"], row["output_sha256"], f"{variant}/{row['output']}")
            expected_bpf = bpf_outputs.get((bpf_id, row["noise"], int(row["snr_db"]), row["statement"]))
            if not expected_bpf or expected_bpf["sha256"] != row["source_sha256"]:
                raise ValueError(f"{variant}: Butterworth input SHA-256 mismatch for {row['output']}")
            pub_path = f"outputs/{variant}/{row['output']}"
            target = stage / "audio" / pub_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            catalog[pub_path] = {"path": pub_path, "size": len(data), "sha256": row["output_sha256"]}
            post_outputs[(algo, cand, bpf_id, row["noise"], int(row["snr_db"]), row["statement"])] = {
                "path": pub_path,
                "sha256": row["output_sha256"],
            }
            count += 1
        variant_counts[variant] = count

    files[:] = sorted(catalog.values(), key=lambda entry: entry["path"])
    return bpf_outputs, post_outputs, variant_counts, catalog


def export_paper_study(root, stage, files):
    """Export the completed 12-statement paper study if all active runs exist."""
    if not (root / RUNS["post_eval_result"]).is_file():
        return None

    study_dir = stage / "paper_study"
    graphs_dir = study_dir / "graphs"
    graphs_dir.mkdir(parents=True, exist_ok=True)

    graphs, sig_manifest_path, bw_manifest_path, diag_manifest = _export_graphs(root, graphs_dir)
    bpf_outputs, post_outputs, variant_counts, catalog = _export_audio_runs(root, stage, files)

    workflow = _load_json(_safe_file(root, RUNS["workflow"]))

    # Signal analysis tables
    sig_conditions = [
        {
            "noise": row["noise"],
            "snr": int(row["snr"]),
            "statement": row["statement"],
            "speaker": row["speaker"],
            "actual_snr_db": float(row["actual_snr_db"]),
            "median_db": float(row["median_db"]),
        }
        for row in _read_csv(_safe_file(root, RUNS["signal_conditions_csv"]))
    ]
    init_rows = _read_csv(_safe_file(root, RUNS["signal_initial_csv"]))
    init_groups = {}
    for row in init_rows:
        dur = round(float(row["duration_sec"]), 3)
        if dur != 0.496:
            continue
        key = (row["noise"], int(row["snr"]))
        init_groups.setdefault(key, []).append(row)
    initial_summary = []
    for (noise, snr), group in sorted(init_groups.items()):
        n = len(group)
        initial_summary.append({
            "noise": noise,
            "snr": snr,
            "duration_sec": 0.496,
            "count": n,
            "power_bias_db_mean": sum(float(r["power_bias_db"]) for r in group) / n,
            "shape_tvd_mean": sum(float(r["shape_tvd"]) for r in group) / n,
            "speech_component_percent_mean": sum(float(r["speech_component_percent"]) for r in group) / n,
            "speech_component_percent_max": max(float(r["speech_component_percent"]) for r in group),
        })

    # Butterworth design metrics (7 reference candidates)
    bw_metrics = [
        {
            "candidate_id": row["candidate_id"],
            "lower_hz": int(float(row["lower_hz"])),
            "upper_hz": int(float(row["upper_hz"])),
            "prototype_order": int(float(row["prototype_order"])),
            "digital_order": int(float(row["digital_order"])),
            "clean_mean_percent": float(row["clean_mean_percent"]),
            "clean_min_percent": float(row["clean_min_percent"]),
            "clean_4_8k_min_percent": float(row["clean_4_8k_min_percent"]),
            "noise_mean_db": float(row["noise_mean_db"]),
            "snr_mean_db": float(row["snr_mean_db"]),
        }
        for row in _read_csv(_safe_file(root, RUNS["butterworth_metrics_csv"]))
    ]

    # Post-BPF E1/M2/M3 diagnostics summary (24 groups)
    diag_csv_path = _safe_file(root, RUNS["bpf_diag_summary_csv"])
    if _sha256_bytes(diag_csv_path.read_bytes()) != diag_manifest["artifacts"]["tables/group_summary.csv"]["sha256"]:
        raise ValueError("Butterworth diagnostics group_summary.csv SHA-256 mismatch.")
    bpf_diag_groups = [
        {
            "filter": row["filter"],
            "noise": row["noise"],
            "snr_db": int(row["snr_db"]),
            "statement_count": int(row["statement_count"]),
            "e1_power_bias_db_mean": float(row["e1_power_bias_db_mean"]),
            "e1_shape_tvd_mean": float(row["e1_shape_tvd_mean"]),
            "e1_speech_component_percent_mean": float(row["e1_speech_component_percent_mean"]),
            "m3_median_db_mean": float(row["m3_median_db_mean"]),
            "e1_before_power_bias_db_mean": _float_or_none(row.get("e1_before_power_bias_db_mean")),
            "e1_after_power_bias_db_mean": _float_or_none(row.get("e1_after_power_bias_db_mean")),
            "e1_before_shape_tvd_mean": _float_or_none(row.get("e1_before_shape_tvd_mean")),
            "e1_after_shape_tvd_mean": _float_or_none(row.get("e1_after_shape_tvd_mean")),
        }
        for row in _read_csv(diag_csv_path)
    ]

    # Post-candidate STOI/ESTOI evaluation (1,152 rows, 96 groups)
    eval_path = _safe_file(root, RUNS["post_eval_result"])
    eval_result = _load_json(eval_path)
    eval_dir = eval_path.parent
    cond_csv_path = eval_dir / "conditions.csv"
    sum_csv_path = eval_dir / "group_summary.csv"
    cond_bytes = cond_csv_path.read_bytes()
    sum_bytes = sum_csv_path.read_bytes()
    if _sha256_bytes(cond_bytes) != eval_result["artifacts"]["conditions.csv"]["sha256"]:
        raise ValueError("Post evaluation conditions.csv SHA-256 mismatch.")
    if _sha256_bytes(sum_bytes) != eval_result["artifacts"]["group_summary.csv"]["sha256"]:
        raise ValueError("Post evaluation group_summary.csv SHA-256 mismatch.")

    shutil.copyfile(cond_csv_path, study_dir / "post_conditions.csv")

    post_conditions = []
    for row in _read_csv(cond_csv_path):
        ref_entry = catalog.get(row["reference"])
        if not ref_entry or ref_entry["sha256"] != row["reference_sha256"]:
            raise ValueError(f"Reference WAV mismatch in post evaluation: {row['reference']}")
        key = (row["algorithm"], row["candidate"], row["prefilter"], row["noise"], int(row["snr_db"]), row["statement"])
        post_entry = post_outputs.get(key)
        if not post_entry or post_entry["sha256"] != row["compared_sha256"]:
            raise ValueError(f"Post output WAV mismatch in post evaluation: {key}")
        bpf_entry = bpf_outputs.get((row["prefilter"], row["noise"], int(row["snr_db"]), row["statement"]))
        if not bpf_entry or bpf_entry["sha256"] != row["bpf_input_sha256"]:
            raise ValueError(f"BPF input WAV mismatch in post evaluation: {key}")
        post_conditions.append({
            "algorithm": row["algorithm"],
            "candidate": row["candidate"],
            "prefilter": row["prefilter"],
            "noise": row["noise"],
            "snr_db": int(row["snr_db"]),
            "statement": row["statement"],
            "speaker": row["speaker"],
            "delay": _int_or_none(row["alignment_delay_samples"]),
            "samples": _int_or_none(row["scored_samples"]),
            "stoi": float(row["stoi"]),
            "estoi": float(row["estoi"]),
            "output_path": post_entry["path"],
        })

    post_groups = [
        {
            "algorithm": row["algorithm"],
            "candidate": row["candidate"],
            "prefilter": row["prefilter"],
            "noise": row["noise"],
            "snr_db": int(row["snr_db"]),
            "statement_count": int(row["statement_count"]),
            "stoi_mean": float(row["stoi_mean"]),
            "stoi_min": float(row["stoi_min"]),
            "stoi_max": float(row["stoi_max"]),
            "estoi_mean": float(row["estoi_mean"]),
            "estoi_min": float(row["estoi_min"]),
            "estoi_max": float(row["estoi_max"]),
        }
        for row in _read_csv(sum_csv_path)
    ]

    payload = {
        "version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "runs": {
            "signal_analysis": {"run_id": "20261123T112950Z-54e19287", "manifest_sha256": _sha256_bytes(sig_manifest_path.read_bytes())},
            "butterworth_design": {"run_id": "20261123T142501Z-f9b806ab", "manifest_sha256": _sha256_bytes(bw_manifest_path.read_bytes())},
            "butterworth_diagnostics": {"run_id": diag_manifest["run_id"]},
            "ss_fixed": "20261126T085030Z-3eb9b0b1",
            "wiener_fixed": "20261126T101826Z-36bd5774",
            "post_evaluation": eval_result["evaluation_run_id"],
        },
        "candidates": workflow["candidates"],
        "audio_variants": {
            **variant_counts,
            "logmmse01": 0,
            "logmmse02": 0,
        },
        "graphs": graphs,
        "signal_analysis": {
            "conditions": sig_conditions,
            "initial_summary": initial_summary,
        },
        "butterworth_design": {
            "exploratory_total_settings": 4897,
            "reference_metrics": bw_metrics,
        },
        "post_bpf_diagnostics": {
            "groups": bpf_diag_groups,
        },
        "post_evaluation": {
            "run_id": eval_result["evaluation_run_id"],
            "tool_version": eval_result["tool_version"],
            "method": eval_result["method"],
            "interpretation": eval_result["interpretation"],
            "planned_scored_wavs": eval_result["planned_scored_wavs"],
            "actual_scored_wavs": eval_result["actual_scored_wavs"],
            "actual_score_values": eval_result["actual_score_values"],
            "group_summary": post_groups,
            "conditions": post_conditions,
            "csv_path": "paper_study/post_conditions.csv",
            "csv_sha256": _sha256_bytes(cond_bytes),
        },
    }
    (study_dir / "data.json").write_text(
        json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    return {
        "graphs": len(graphs),
        "processed_wavs": sum(variant_counts.values()),
        "post_scores": len(post_conditions) * 2,
    }
