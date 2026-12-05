"""Check the shipped reference records against the supplied, preserved exports.

No optimizer is executed here. The original matrix recalculation is recorded
in file16-evidence.json and is checked against its associated result records.
"""
import ast
import csv
import hashlib
import json
import math
from pathlib import Path
import struct
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
REFERENCE = APP / "reference/file16"
EVIDENCE = json.loads((APP / "data/file16-evidence.json").read_text(encoding="utf-8"))


class File16EvidenceTests(unittest.TestCase):
    def test_records_and_selected_csv_rows_match_preserved_exports(self):
        self.assertEqual(EVIDENCE["schema_version"], "file16-evidence.1")
        self.assertEqual({item["id"] for item in EVIDENCE["cases"]}, {"Q1", "Q2", "Q3", "Q4"})
        for item in [EVIDENCE["baseline"], *EVIDENCE["cases"]]:
            folder = REFERENCE / "benchmark/verified" / item["id"]
            result = json.loads((folder / "result.json").read_text(encoding="utf-8"))
            replay = json.loads((folder / "replay.json").read_text(encoding="utf-8"))
            self.assertEqual(item["reference_result"], result)
            self.assertEqual(item["replay"], replay, "Replay verdict must be copied, not inferred from optimal status")
            self.assertEqual(result["source_sha256"], EVIDENCE["source_sha256"])
            for kind, key in [("generators", "gen_row"), ("branches", "line_row")]:
                with (folder / f"ac_{kind}.csv").open(newline="", encoding="utf-8") as source:
                    rows = {int(row[key]): row for row in csv.DictReader(source)}
                for selected in item["result_csv"][kind]:
                    for column, value in selected.items():
                        self.assertEqual(float(rows[selected[key]][column]), value)

    def test_score_energy_and_matrix_audit_are_consistent(self):
        for item in EVIDENCE["cases"]:
            with self.subTest(case=item["id"]):
                self.assertEqual(item["level"], "L-Pro")
                result = item["reference_result"]
                self.assertEqual(result["period_hours"], 0.25)
                score = result["ac_loss_mw"] + 100 * result["ac_voltage_violation_pu"]
                score += result["ac_switch_score"] + result.get("spill_score", 0)
                self.assertAlmostEqual(score, result["ac_total_score"], places=9)
                if item["id"] != "Q2":
                    energy = (result["renewable_available_mw"] - sum(result["after_pg_mw"])) * 0.25
                    self.assertAlmostEqual(energy, result["spill_mwh"], places=10)
                    self.assertAlmostEqual(10 * energy, result["spill_score"], places=9)
                else:
                    self.assertEqual(result["spill_score"], 0)
                    self.assertNotIn("after_pg_mw", result)
                checks = item["verified_checks"]
                self.assertIs(checks["copt_executed_in_this_update"], False)
                self.assertIs(checks["acopf_executed_in_this_update"], False)
                matrix = checks["matrix"]
                self.assertAlmostEqual(matrix["objective_recomputed"], result["proxy_objective"], places=9)
                self.assertEqual(matrix["variable_count"], result["variable_count"])
                self.assertEqual(matrix["row_count"], result["row_count"])
                self.assertEqual(matrix["binary_count"], result["binary_count"])
                for residual in ["max_row_residual", "max_bound_residual", "max_integer_residual"]:
                    self.assertLess(matrix[residual], 1e-5)
        cases = {item["id"]: item for item in EVIDENCE["cases"]}
        r3, r4 = cases["Q3"]["reference_result"], cases["Q4"]["reference_result"]
        self.assertAlmostEqual(r3["group_limit_mw"], r3["group_installed_mw"] * r3["group_cap_pct"] / 100, places=10)
        self.assertEqual(r4["section_rows"], [190, 191])
        self.assertAlmostEqual(sum(r4["section_after_components_mw"]), r4["section_after_mw"], places=10)
        self.assertNotIn("group_limit_mw", r4)

    def test_manifest_and_raw_snapshot_integrity(self):
        manifest = json.loads((REFERENCE / "SOURCE_MANIFEST.json").read_text(encoding="utf-8"))
        for entry in manifest["files"]:
            data = (REFERENCE / entry["path"]).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), entry["runtime_sha256"], entry["path"])
            if entry["path"].startswith("benchmark/") or entry["path"].endswith(".txt"):
                self.assertEqual(entry["runtime_sha256"], entry["source_sha256"], "Historical evidence must remain byte-identical")
        snapshot = (REFERENCE / "pasExp_20261004_153500_1.txt").read_bytes()
        self.assertEqual(hashlib.sha256(snapshot).hexdigest(), EVIDENCE["source_sha256"])

    def test_parameter_results_match_preserved_solver_arrays_and_the_baseline_source(self):
        directory = APP / "reference/lbas"
        data = json.loads((APP / "data/lbas-operating-results.json").read_text(encoding="utf-8"))
        catalog = json.loads((APP / "data/file16-benchmark.json").read_text(encoding="utf-8"))
        tasks = {item["id"]: item for item in catalog["cases"]}
        self.assertEqual(data["source_sha256"], EVIDENCE["source_sha256"])
        self.assertEqual(data["source_archive_sha256"], "ff860890c5876aaa08f0eac9daf5b1f3f1cf1192e666e4f24f227192c2c7e89f")
        self.assertEqual(data["source_files_sha256"]["ac.mat"], "ad372e792609ff9677ef55312e1bf0964aeedb8364e00bb711c1ab7c0c476927")
        for name, fingerprint in data["source_files_sha256"].items():
            self.assertEqual(hashlib.sha256((directory / ("BASE-" + name)).read_bytes()).hexdigest(), fingerprint)
        baseline = json.loads((directory / "BASE-result.json").read_text(encoding="utf-8"))
        self.assertEqual({row["id"] for row in data["cases"]}, {"BAS-LOAD", "BAS-VOLTAGE", "BAS-RATING"})
        signatures = set()
        for row in data["cases"]:
            with self.subTest(case=row["id"]):
                task, reference, calculation = tasks[row["id"]], row["reference_result"], row["calculation"]
                self.assertEqual(row["spec_hash"], task["compiled"]["spec_hash"])
                self.assertEqual(row["parameter"], task["parameter"])
                self.assertEqual(reference, task["reference_result"])
                self.assertIsNone(reference["proxy_objective"])
                self.assertFalse(reference["optimality_claimed"])
                self.assertFalse(calculation["copt_executed"])
                self.assertFalse(calculation["global_optimality_claimed"])
                self.assertFalse(calculation["switching_search_executed"])
                self.assertFalse(calculation["solver_executed_now"])
                self.assertTrue(calculation["solver_executed_during_generation"])
                self.assertEqual(calculation["execution_scope"], "artifact_generation")
                saved = json.loads((directory / (row["id"] + "-calculation.json")).read_text(encoding="utf-8"))
                self.assertEqual(calculation, saved)
                log = directory / (row["id"] + "-solve.log")
                self.assertEqual(hashlib.sha256(log.read_bytes()).hexdigest(), calculation["log_sha256"])
                self.assertAlmostEqual(row["before"]["objective"], baseline["ac_total_score"], places=9)
                self.assertEqual(row["source_ac_sha256"], data["source_files_sha256"]["ac.mat"])
                self.assertEqual(row["before"]["branch_status"], row["after"]["branch_status"])
                self.assertEqual(row["before"]["gen_status"], row["after"]["gen_status"])
                self.assertEqual(calculation["fixed_open_branches"], ["L153"])
                score = reference["ac_loss_mw"] + 100 * reference["ac_voltage_violation_pu"] + reference["ac_switch_score"]
                self.assertAlmostEqual(score, row["after"]["objective"], places=9)
                self.assertAlmostEqual(math.fsum(a + b for a, b in zip(row["after"]["pf"], row["after"]["pt"])), reference["ac_loss_mw"], places=8)
                self.assertGreater(reference["ac_voltage_violation_pu"], 0)
                self.assertLess(reference["max_mismatch_mw"], 1e-6)
                self.assertLess(reference["max_mismatch_mvar"], 1e-6)
                with zipfile.ZipFile(directory / (row["id"] + "-solution.npz")) as archive:
                    self.assertIsNone(archive.testzip())
                    raw = archive.read("x.npy")
                self.assertEqual(raw[:6], b"\x93NUMPY")
                version = tuple(raw[6:8])
                self.assertIn(version, [(1, 0), (2, 0)])
                size = 2 if version == (1, 0) else 4
                length = struct.unpack("<H" if size == 2 else "<I", raw[8:8 + size])[0]
                start = 8 + size + length
                header = ast.literal_eval(raw[8 + size:start].decode("latin1"))
                self.assertEqual(header["descr"], "<f8")
                self.assertEqual(header["shape"], (4088,))
                self.assertFalse(header["fortran_order"])
                self.assertEqual(len(raw[start:]), 4088 * 8)
                values = struct.unpack("<4088d", raw[start:])
                self.assertTrue(all(math.isfinite(value) for value in values))
                for field, begin, count, factor in [("va", 0, 905, 1), ("vm", 905, 905, 1),
                                                   ("pg", 1810, 237, 100), ("qg", 2047, 237, 100)]:
                    self.assertEqual(len(row["after"][field]), count)
                    for actual, expected in zip(row["after"][field], values[begin:begin + count]):
                        self.assertAlmostEqual(actual, expected * factor, places=10, msg=field)
                signatures.add(hashlib.sha256(raw).hexdigest())
        self.assertEqual(len(signatures), 3, "Each parameter change must have its own calculated state")


if __name__ == "__main__":
    unittest.main()
