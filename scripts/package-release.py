"""Create a downloadable release from the exact committed source and its build."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import zipfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    version = json.loads((root / "package.json").read_text())["version"]
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    changes = subprocess.check_output(["git", "status", "--porcelain"], cwd=root, text=True)
    if changes.strip():
        raise SystemExit("Release packaging requires a clean, committed source tree.")
    raw = subprocess.check_output(["git", "archive", "--format=zip", commit], cwd=root)
    with zipfile.ZipFile(io.BytesIO(raw)) as source:
        entries = {name: source.read(name) for name in source.namelist() if not name.endswith("/")}
    artifact = root / "dist/server/index.js"
    if not artifact.is_file():
        raise SystemExit("Build dist/server/index.js before packaging.")
    entries = {name: data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n") if name.endswith(".bat") else data for name, data in entries.items()}
    entries["dist/server/index.js"] = artifact.read_bytes()
    portable = root / "dist/portable/打开平台.html"
    if not portable.is_file():
        raise SystemExit("Build the complete HTML entry before packaging.")
    entries["打开平台.html"] = portable.read_bytes()
    operating_result = json.loads(entries["app/data/reference_result.json"])
    parameter_results = json.loads(entries["app/data/lbas-operating-results.json"])
    release = {
        "title": "运行方式智能调整平台 V1.0",
        "display_version": "V1.0",
        "version": version,
        "source_commit": commit,
        "site": "https://dali-ad-modeling-workbench-20261130.muteddate64.chatgpt.site",
        "python_minimum": "3.10",
        "default_entry": "打开平台.html",
        "default_entry_requires": "Chrome or Edge",
        "local_entry": "app/server.py",
        "default_port": 8770,
        "solver_mode": "verified_recheck_and_external_solver",
        "workflow_steps": 4,
        "workflow_order": ["request", "model", "solve", "result"],
        "default_view": "request",
        "default_range": "single",
        "calculation_ranges": [
            {"id": "single", "label": "单断面", "periods": 1},
            {"id": "4h", "label": "4小时", "periods": 16, "step_minutes": 15},
        ],
        "streamed_model_output": True,
        "editable_request_examples": True,
        "one_click_dispatch": True,
        "conversation_navigation": True,
        "indicator_agent": {"mode": "reserved_read_only_adapter", "model_option": False},
        "viewport_workflow": True,
        "fixed_conversation_input": True,
        "compact_request_condition_groups": 4,
        "incremental_model_output": True,
        "result_display": "incremental_after_verified_result",
        "presentation": {"pacing": "content_length", "manual_advance": True,
                         "automatic_advance": "when_ready", "formula_reveal": "complete_equations",
                         "independent_of_computation": True, "configuration": "app/dispatch-stream.js"},
        "local_dom_updates": True,
        "symbolic_model_display": True,
        "model_provider_options": ["builtin", "external"],
        "test_model_enabled": False,
        "system_data_import": {"formats": ["json", "csv"], "storage": "browser", "realtime_method": "GET", "documentation": "docs/SYSTEM_DATA.md"},
        "home_map": {"default_before_request": True, "views": ["map", "summary"], "requires_external_tiles": False},
        "model_types": ["L-Bas", "L-Pro"],
        "current_solver_request_export": True,
        "solver_integration_checklist": "docs/计算服务接入清单.md",
        "result_scopes": ["model", "operating"],
        "parameter_result_default_scope": "model",
        "operating_report_states": 48,
        "online_review": {
            "storage": "Cloudflare D1",
            "binding": "REVIEW_DB",
            "identity": "private review access link",
            "statuses": ["pending", "resolved"],
            "roles": ["admin", "reviewer", "viewer"],
            "requires_online_site": True,
            "includes_private_comments_or_member_data": False,
        },
        "default_result_id": None,
        "result_periods": 1,
        "result_scenarios": 1,
        "archive_result_id": operating_result["id"],
        "archive_result_periods": 16,
        "archive_result_scenarios": len(operating_result["scenarios"]),
        "result_sha256": hashlib.sha256(entries["app/data/reference_result.json"]).hexdigest(),
        "parameter_result_ids": [item["id"] for item in parameter_results["cases"]],
        "parameter_result_kind": "parameter_recalculation",
        "parameter_calculation_method": "fixed_topology_continuous_ac_adjustment",
        "parameter_results_sha256": hashlib.sha256(entries["app/data/lbas-operating-results.json"]).hexdigest(),
        "build_sha256": hashlib.sha256(entries["dist/server/index.js"]).hexdigest(),
        "html_sha256": hashlib.sha256(entries["打开平台.html"]).hexdigest(),
    }
    entries["RELEASE.json"] = (json.dumps(release, ensure_ascii=False, indent=2) + "\n").encode()
    entries["SHA256SUMS.txt"] = "".join(
        hashlib.sha256(data).hexdigest() + "  " + name + "\n" for name, data in sorted(entries.items())
    ).encode()
    prefix = "Dali-Grid-V1.0/"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.output, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as package:
        for name, data in sorted(entries.items()):
            package.writestr(prefix + name, data)
    with zipfile.ZipFile(args.output) as package:
        if package.testzip() is not None:
            raise SystemExit("Release ZIP failed CRC verification.")
        for name, data in entries.items():
            if package.read(prefix + name) != data:
                raise SystemExit("Release content mismatch: " + name)
    print(json.dumps({"archive": str(args.output.resolve()), "version": version, "display_version": "V1.0",
                      "commit_sha": commit, "files": len(entries),
                      "size_bytes": args.output.stat().st_size,
                      "sha256": hashlib.sha256(args.output.read_bytes()).hexdigest()}, ensure_ascii=False))


if __name__ == "__main__":
    main()
