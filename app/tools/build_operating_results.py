"""Extract exact pre/post operating arrays from the supplied File16 AC records.

Usage: python tools/build_operating_results.py /path/to/Dali905_File16_Benchmark.zip
SciPy is needed only to regenerate this static data. The website uses the JSON.
No optimizer or power-flow solver is executed by this script.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import zipfile

import numpy as np
from scipy.io import loadmat

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "Dali905_File16_Benchmark/verified/"


def numbers(value, integer=False):
    a = np.asarray(value).reshape(-1)
    if not np.all(np.isfinite(a)):
        raise ValueError("Non-finite source values")
    return a.astype(int if integer else float).tolist()


def snapshot(result):
    bus, gen, branch = result["bus"], result["gen"], result["branch"]
    if (bus.shape[0], gen.shape[0], branch.shape[0]) != (905, 237, 1000):
        raise ValueError("Unexpected File16 dimensions")
    return {
        "vm": numbers(bus[:, 7]), "va": numbers(np.deg2rad(bus[:, 8])),
        "pg": numbers(gen[:, 1]), "qg": numbers(gen[:, 2]),
        "pf": numbers(branch[:, 13]), "qf": numbers(branch[:, 14]),
        "pt": numbers(branch[:, 15]), "qt": numbers(branch[:, 16]),
        "branch_status": numbers(branch[:, 10], True),
        "gen_status": numbers(gen[:, 7], True),
        "loss_mw": float(np.sum(branch[:, 13] + branch[:, 15])),
        "objective": None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    case = json.loads((ROOT / "data/case905.json").read_text())
    entries = []
    with zipfile.ZipFile(args.archive) as source:
        for task_id in ("Q1", "Q2", "Q3", "Q4"):
            path = PREFIX + task_id + "/ac.mat"
            raw = source.read(path)
            saved = loadmat(io.BytesIO(raw), simplify_cells=True)
            before, after = snapshot(saved["pf"]), snapshot(saved["ac"])
            result = json.loads(source.read(PREFIX + task_id + "/result.json"))
            if result["source_sha256"] != case["sha256"]:
                raise ValueError("Source snapshot SHA-256 mismatch")
            if saved["pf"]["success"] != 1 or saved["ac"]["success"] != 1:
                raise ValueError("Source AC result did not converge")
            csv_hashes = {}
            for name, row_key, fields in [
                ("ac_generators.csv", "gen_row", {"pg_mw": "pg", "qg_mvar": "qg"}),
                ("ac_branches.csv", "line_row", {"pf_mw": "pf", "pt_mw": "pt", "qf_mvar": "qf", "qt_mvar": "qt"}),
            ]:
                data = source.read(PREFIX + task_id + "/" + name)
                csv_hashes[name] = hashlib.sha256(data).hexdigest()
                rows = list(csv.DictReader(io.StringIO(data.decode("utf-8-sig"))))
                for field, key in fields.items():
                    if len(rows) != len(after[key]):
                        raise ValueError("CSV dimension mismatch")
                    for index, row in enumerate(rows):
                        if int(row[row_key]) != index + 1 or abs(float(row[field]) - after[key][index]) > 1e-8:
                            raise ValueError(f"{task_id} {name} row {index + 1} disagrees with ac.mat")
            if abs(after["loss_mw"] - result["ac_loss_mw"]) > 1e-8:
                raise ValueError("Recorded AC loss mismatch")
            after["objective"] = result["ac_total_score"]
            ac, options = saved["ac"], saved["finalopts"]
            bus_ids = numbers(ac["bus"][:, 0], True)
            if bus_ids != [b["raw"]["BUS_I"] for b in case["buses"]]:
                raise ValueError("Bus order differs from website snapshot")
            entries.append({
                "id": task_id, "source_path": path,
                "source_ac_sha256": hashlib.sha256(raw).hexdigest(),
                "source_csv_sha256": csv_hashes,
                "source_result_sha256": hashlib.sha256(source.read(PREFIX + task_id + "/result.json")).hexdigest(),
                "bus_ids": bus_ids,
                "gen_bus_ids": numbers(ac["gen"][:, 0], True),
                "branch_from": numbers(ac["branch"][:, 0], True),
                "branch_to": numbers(ac["branch"][:, 1], True),
                "network": {name: numbers(ac["bus"][:, col]) for name, col in [("pd", 2), ("qd", 3), ("gs", 4), ("bs", 5)]},
                "bounds": {
                    **{name: numbers(options[name]) for name in ("pmin", "pmax", "qmin", "qmax", "vmin", "vmax")},
                    "soft_bus_indices": numbers(np.asarray(options["soft_idx"]) - 1, True),
                    "effective_rate_mva": numbers(options["mpo_nosoft"]["branch"][:, 5]),
                },
                "before": before, "after": after,
            })
    payload = {
        "schema_version": "file16-operating.1", "source_sha256": case["sha256"],
        "source_archive_sha256": hashlib.sha256(args.archive.read_bytes()).hexdigest(),
        "units": {"vm": "p.u.", "va": "rad", "pg": "MW", "qg": "Mvar", "pf": "MW", "qf": "Mvar", "pt": "MW", "qt": "Mvar"},
        "provenance": "Each before array is verified/Q*/ac.mat:pf; each after array is ac.mat:ac. MATPOWER VA degrees are converted to radians. No new solve is performed.",
        "cases": entries,
    }
    output = ROOT / "data/file16-operating-results.json"
    content = (json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()
    output.write_bytes(content)
    sha = hashlib.sha256(content).hexdigest()
    module = ROOT / "operating-workflow.js"
    if module.is_file():
        text, count = re.subn(r"const DATA_SHA256 = '[^']*';", f"const DATA_SHA256 = '{sha}';", module.read_text())
        if count != 1:
            raise ValueError("Expected one operating data digest declaration")
        module.write_text(text)
    print(json.dumps({"file": str(output), "bytes": len(content), "sha256": sha, "cases": len(entries), "solver_executed_now": False}))


if __name__ == "__main__":
    main()
