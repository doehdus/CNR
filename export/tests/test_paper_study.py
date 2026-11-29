import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("paper_study", ROOT / "export" / "paper_study.py")
paper_study = importlib.util.module_from_spec(spec)
spec.loader.exec_module(paper_study)


class PaperStudyExportTest(unittest.TestCase):
    def test_source_manifests_and_png_hashes_verify(self):
        for rel in paper_study.RUNS.values():
            self.assertTrue((ROOT / rel).exists(), f"Missing {rel}")
        latest = json.loads((ROOT / paper_study.RUNS["graphs_latest"]).read_text(encoding="utf-8"))
        self.assertEqual(len(latest["graphs"]), 24)
        for item in latest["graphs"]:
            data = (ROOT / item["path"]).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), item["sha256"])

    def test_post_candidate_runs_match_expected_counts(self):
        self.assertEqual(len(paper_study.POST_RESULT_SPECS), 8)
        for _, cand, bpf, rel in paper_study.POST_RESULT_SPECS:
            payload = json.loads((ROOT / rel).read_text(encoding="utf-8"))
            self.assertEqual(payload["candidate"], cand)
            self.assertEqual(payload["prefilter"]["id"], bpf)
            self.assertEqual(payload["actual_count"], 144)
