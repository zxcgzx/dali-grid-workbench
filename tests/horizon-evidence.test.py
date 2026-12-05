"""Verify all 16 supplied periods against the preserved source archive.

Reuses the existing CSV/NPZ converter in a temporary directory. No source data,
published data, optimizer, or external service is changed or executed.
Run with: python3 tests/horizon-evidence.test.py
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import math
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
ARCHIVE = APP / "reference/operating/20261110_020824_f1.015_solution_push6_tol6.zip"
RESULT = APP / "data/reference_result.json"
PARAMETERS = APP / "data/lbas-operating-results.json"
RESULT_SHA256 = "2bb36e4c5d87497756e29eab82aef33ba3fc02cbbfba56ade06d4e2bf3251477"
PARAMETERS_SHA256 = "2f110718d2270ec631696f9c81bca25ba502a9cace3cdd638592cc93e16fc441"


def sha(content):
    return hashlib.sha256(content).hexdigest()


class HorizonEvidenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result_bytes = RESULT.read_bytes()
        cls.result = json.loads(cls.result_bytes)
        cls.parameters_bytes = PARAMETERS.read_bytes()
        cls.parameters = json.loads(cls.parameters_bytes)

    def test_all_48_states_match_the_original_csv_npz_conversion_byte_for_byte(self):
        self.assertEqual(sha(self.result_bytes), RESULT_SHA256)
        self.assertEqual(sha(self.parameters_bytes), PARAMETERS_SHA256)
        self.assertEqual(sha(ARCHIVE.read_bytes()), self.result["source"]["archive_sha256"])
        spec = importlib.util.spec_from_file_location(
            "horizon_source_converter", APP / "tools/build_uploaded_result.py")
        converter = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(converter)
        with tempfile.TemporaryDirectory(prefix="dali-horizon-evidence-") as temporary:
            rebuilt = Path(temporary) / "reference_result.json"
            with contextlib.redirect_stdout(io.StringIO()):
                converter.build(ARCHIVE, rebuilt)
            self.assertEqual(rebuilt.read_bytes(), self.result_bytes,
                             "All BASE/B0876/G0192 periods must retain their original CSV/NPZ quantities")
        # Regeneration must only touch its temporary output.
        self.assertEqual(sha(RESULT.read_bytes()), RESULT_SHA256)
        self.assertEqual(sha(PARAMETERS.read_bytes()), PARAMETERS_SHA256)

    def test_period_anchors_and_unique_arrays_prevent_repeated_t01_data(self):
        result = self.result
        self.assertEqual(result["schema_version"], "operating-result.2")
        self.assertEqual(result["model"]["periods"], 16)
        self.assertEqual(result["period_minutes"], 15)
        self.assertEqual([item["id"] for item in result["scenarios"]], ["BASE", "B0876", "G0192"])
        self.assertEqual(len(result["devices"]["generators"]), 235)
        self.assertEqual(result["validation"]["AC_states_pass"], 48)
        self.assertAlmostEqual(result["objective"], 29136.356776666024, places=9)
        self.assertAlmostEqual(result["summary"]["loss_energy_mwh"], 470.25085487802556, places=9)
        self.assertEqual(result["model"]["schedule"], [17] * 16)
        self.assertIsNone(result.get("question_id"))
        self.assertIsNone(result.get("spec_hash"))
        # Independent anchors read from source METRICS/VALIDATION and CSV data.
        anchors = {
            "BASE": [(1888.943556990968, 113.62493976725335, 0.8936751758),
                     (1894.027734543941, 118.7091183892419, 0.8924065134),
                     (1775.938172122586, 117.32860558786355, 0.8940605347)],
            "B0876": [(1889.0424022298, 113.72378500678059, 0.8851289135),
                      (1894.8324237779, 119.51380763302897, 0.8829749628),
                      (1776.7799748374, 118.17040831099554, 0.8845810261)],
            "G0192": [(1888.0912600781, 112.77264285513796, 0.8988307119),
                      (1893.9103840458, 118.5917678909326, 0.8949577441),
                      (1775.8208660007, 117.21129946649194, 0.8965778483)],
        }
        b3 = result["bus_ids"].index(3)
        for scenario in result["scenarios"]:
            with self.subTest(scenario=scenario["id"]):
                periods = scenario["periods"]
                self.assertEqual([item["t"] for item in periods], list(range(1, 17)))
                for field in ["vm", "pg"]:
                    signatures = {sha(json.dumps(item["after"][field], separators=(",", ":")).encode())
                                  for item in periods}
                    self.assertEqual(len(signatures), 16, f'{scenario["id"]}/{field}: repeated period data')
                for item in periods:
                    self.assertEqual(item["scenario_id"], scenario["id"])
                    self.assertIsNone(item["before"])
                    self.assertFalse(item["comparison_available"])
                    for field, count in [("vm", 905), ("va", 905), ("pg", 235), ("qg", 235)]:
                        self.assertEqual(len(item["after"][field]), count)
                        self.assertTrue(all(math.isfinite(value) for value in item["after"][field]))
                    expected_open = ["L17", "L876"] if scenario["id"] == "B0876" else ["L17"]
                    self.assertEqual(item["open_branches"], expected_open)
                    if scenario["id"] == "G0192":
                        self.assertEqual(item["after"]["gen_status"][191], 0)
                        self.assertAlmostEqual(item["after"]["pg"][191], 0, places=9)
                        self.assertAlmostEqual(item["after"]["qg"][191], 0, places=9)
                for index, (generation, loss, voltage) in zip([0, 7, 15], anchors[scenario["id"]]):
                    item = periods[index]
                    self.assertAlmostEqual(math.fsum(item["after"]["pg"]), generation, delta=5e-8)
                    self.assertAlmostEqual(item["recorded"]["loss_MW"], loss, places=9)
                    self.assertAlmostEqual(item["after"]["vm"][b3], voltage, places=10)

    def test_parameter_results_keep_their_own_devices_periods_topology_and_objectives(self):
        catalog = json.loads((APP / "data/file16-benchmark.json").read_text(encoding="utf-8"))
        tasks = {item["id"]: item for item in catalog["cases"]}
        self.assertEqual(self.parameters["schema_version"], "lbas-operating.1")
        self.assertEqual([item["id"] for item in self.parameters["cases"]],
                         ["BAS-LOAD", "BAS-VOLTAGE", "BAS-RATING"])
        self.assertNotEqual(self.parameters["source_archive_sha256"], self.result["source"]["archive_sha256"])
        for record in self.parameters["cases"]:
            with self.subTest(case=record["id"]):
                task = tasks[record["id"]]
                self.assertEqual(task["spec"]["R"]["periods"], 1)
                self.assertEqual(task["compiled"]["spec"]["R"]["periods"], 1)
                self.assertEqual(record["spec_hash"], task["compiled"]["spec_hash"])
                self.assertEqual(record["reference_result"]["result_kind"], "parameter_recalculation")
                self.assertEqual(record["reference_result"]["period_hours"], 0.25)
                self.assertEqual(record["calculation"]["fixed_open_branches"], ["L153"])
                self.assertNotIn("scenarios", record)
                for phase in ["before", "after"]:
                    for field, count in [("vm", 905), ("va", 905), ("pg", 237), ("qg", 237)]:
                        self.assertEqual(len(record[phase][field]), count)
                    self.assertEqual([i + 1 for i, status in enumerate(record[phase]["branch_status"]) if not status], [153])
                reference = record["reference_result"]
                expected = reference["ac_loss_mw"] + 100 * reference["ac_voltage_violation_pu"] + reference["ac_switch_score"]
                self.assertAlmostEqual(record["after"]["objective"], expected, places=9)
                self.assertNotEqual(record["after"]["objective"], self.result["objective"])


if __name__ == "__main__":
    unittest.main()
