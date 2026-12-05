"""Convert the supplied multi-period result archive into browser-ready data.

Usage: python tools/build_uploaded_result.py /path/to/20261110_020824_f1.015_solution_push6_tol6.zip

Requires NumPy only for regeneration. No optimizer or power-flow solve is run.
The saved voltages and generator controls are exact source arrays. Branch flows
are explicitly identified as reconstructed values, using the existing network
and its documented impedance conversion. Source validation is kept separately.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import zipfile

import numpy as np


ROOT = Path(__file__).resolve().parents[1]
SCENARIOS = [("BASE", "正常方式"), ("B0876", "876号线退出"), ("G0192", "192号机组退出")]
NB, NG, NL, NT, STATE_SIZE = 905, 235, 1000, 16, 4090


def finite(values, decimals=10):
    a = np.asarray(values, dtype=float)
    if not np.all(np.isfinite(a)):
        raise ValueError("Source contains non-finite numeric values")
    return np.round(a, decimals).tolist()


def sha(content):
    return hashlib.sha256(content).hexdigest()


def prepare_network(case):
    """Existing documented perbranch_bestfit conversion; never fit to new results."""
    buses, lines = case["buses"], case["branches"]
    lookup = {int(b["bus_i"]): i for i, b in enumerate(buses)}
    f = np.array([lookup[int(l["from"][1:])] for l in lines])
    t = np.array([lookup[int(l["to"][1:])] for l in lines])
    r = np.array([l["r"] for l in lines])
    x = np.array([l["x"] for l in lines])
    b = np.array([l["b"] for l in lines])
    raw_tap = np.array([l["tap"] for l in lines])
    tap = np.where(raw_tap == 0, 1, raw_tap) * np.exp(1j * np.deg2rad([l["shift"] for l in lines]))
    if np.any((r == 0) & (x == 0)):
        raise ValueError("Zero impedance requires an explicit network model")

    def flows(voltage, rr, xx):
        y = 1 / (rr + 1j * xx)
        yff = (y + 1j * b) / (tap * np.conj(tap))
        yft, ytf, ytt = -y / np.conj(tap), -y / tap, y + 1j * b
        sf = voltage[f] * np.conj(yff * voltage[f] + yft * voltage[t]) * 100
        st = voltage[t] * np.conj(ytf * voltage[f] + ytt * voltage[t]) * 100
        return sf, st

    raw_voltage = np.array([b["vm"] * np.exp(1j * b["va"]) for b in buses])
    raw_sf = np.array([complex(l["pf"], l["qf"]) for l in lines])
    raw_st = np.array([complex(l["pt"], l["qt"]) for l in lines])
    flag = ((raw_tap != 0) & (x > 0) & (b == 0)
            & ((raw_sf + raw_st).real > 1e-9) & ((raw_sf + raw_st).imag < -1e-9))
    flipped = x * (1 - 2 * flag)
    magnitude = np.where(raw_tap == 0, 1, raw_tap)
    candidates_r = np.array([r, r, r / magnitude, r / magnitude])
    candidates_x = np.array([x, flipped, x / magnitude, flipped / magnitude])
    errors = []
    for rr, xx in zip(candidates_r, candidates_x):
        sf, st = flows(raw_voltage, rr, xx)
        errors.append(np.maximum(abs(sf - raw_sf), abs(st - raw_st)))
    errors = np.array(errors)
    errors[1, ~flag] = np.inf
    errors[2, raw_tap == 0] = np.inf
    errors[3, ~(flag & (raw_tap != 0))] = np.inf
    choice = np.argmin(errors, axis=0)
    choice[np.min(errors, axis=0) >= errors[0] - 0.01] = 0
    rr = candidates_r[choice, np.arange(NL)]
    xx = candidates_x[choice, np.arange(NL)]
    rating = np.array([l["rate"] for l in lines])
    raw_pd = np.array([b["pd"] for b in buses])
    raw_qd = np.array([b["qd"] for b in buses])
    gs = np.array([b["raw"]["GS"] for b in buses])
    bs = np.array([b["raw"]["BS"] for b in buses])

    # Existing documented reactive-equivalent conversion is used only to
    # describe reconstruction residuals; it never replaces source validation.
    sf, st = flows(raw_voltage, rr, xx)
    raw_injection = np.zeros(NB, dtype=complex)
    np.add.at(raw_injection, f, sf)
    np.add.at(raw_injection, t, st)
    raw_injection += (gs - 1j * bs) * abs(raw_voltage) ** 2
    raw_generation = np.zeros(NB, dtype=complex)
    for g in case["generators"]:
        if g["status"]:
            raw_generation[lookup[int(g["bus"][1:])]] += complex(g["pg"], g["qg"])
    missing_q = -(raw_generation - raw_pd - 1j * raw_qd - raw_injection).imag
    mask = (np.array([b["type"] for b in buses]) == 1) & (abs(missing_q) > 0.01)
    bs[mask] += missing_q[mask] / abs(raw_voltage[mask]) ** 2

    def reconstruct(vm, va, pg, qg, gen_buses, status, gross_load_mw):
        voltage = vm * np.exp(1j * va)
        sf, st = flows(voltage, rr, xx)
        sf = sf * status
        st = st * status
        loading = np.divide(np.maximum(abs(sf), abs(st)), rating,
                            out=np.zeros(NL), where=rating > 0)
        generation = np.zeros(NB, dtype=complex)
        np.add.at(generation, [lookup[b] for b in gen_buses], pg + 1j * qg)
        pd, qd = raw_pd.copy(), raw_qd.copy()
        positive = pd > 0
        multiplier = gross_load_mw / sum(pd[positive])
        pd[positive] *= multiplier
        qd[positive] *= multiplier
        for boundary in (175, 314):
            pd[lookup[boundary]] = 0
        injection = np.zeros(NB, dtype=complex)
        np.add.at(injection, f, sf)
        np.add.at(injection, t, st)
        injection += (gs - 1j * bs) * abs(voltage) ** 2
        residual = generation - pd - 1j * qd - injection
        return sf, st, loading, residual

    devices = [dict(id=l["id"], row=l["row"], name=f'{l["row"]}号线',
                    **{"from": l["from"], "to": l["to"]}, kv=l["kv"],
                    rate_mva=float(rating[i]) if rating[i] > 0 else None)
               for i, l in enumerate(lines)]
    return reconstruct, devices, int(np.count_nonzero(choice))


def build(archive, output):
    case = json.loads((ROOT / "data/case905.json").read_text())
    with zipfile.ZipFile(archive) as source:
        entries = [e for e in source.infolist() if not e.is_dir()]
        if sum(e.file_size for e in entries) > 128 * 1024 * 1024:
            raise ValueError("Result archive is too large")
        for e in entries:
            p = PurePosixPath(e.filename)
            if p.is_absolute() or ".." in p.parts or "\\" in e.filename:
                raise ValueError("Unsafe archive path")
        candidates = [e.filename for e in entries if PurePosixPath(e.filename).name == "RESULT.json"]
        if len(candidates) != 1:
            raise ValueError("Expected one complete result record")
        prefix = candidates[0][:-len("RESULT.json")]
        def raw(name):
            return source.read(prefix + name)
        result = json.loads(raw("RESULT.json"))
        metrics = json.loads(raw("METRICS.json"))
        validation = json.loads(raw("VALIDATION.json"))
        iterations = json.loads(raw("ITERATIONS.json"))
        control = list(csv.DictReader(io.StringIO(raw("BASE_CONTROL.csv").decode("utf-8-sig"))))
        voltage = list(csv.DictReader(io.StringIO(raw("BASE_VOLTAGE.csv").decode("utf-8-sig"))))
        with np.load(io.BytesIO(raw("SOLUTION.npz")), allow_pickle=False) as arrays:
            vector = arrays["x"].copy()
            if vector.shape != (48 * STATE_SIZE + NT,) or arrays["lam_g"].shape != (282688,):
                raise ValueError("Unexpected solution-vector dimensions")
        file_hashes = {PurePosixPath(e.filename).name: sha(source.read(e)) for e in entries}
    if result["model"]["periods"] != NT or result["model"]["scenarios"] != [s[0] for s in SCENARIOS]:
        raise ValueError("Unexpected model periods/scenarios")
    if len(control) != NT * NG or len(voltage) != NT * NB or len(validation["state_rows"]) != 48:
        raise ValueError("Incomplete CSV or state-validation records")
    bus_ids = [b["bus_i"] for b in case["buses"]]
    gen_buses = [int(g["bus_id"]) for g in control[:NG]]
    for t in range(NT):
        rows_c, rows_v = control[t * NG:(t + 1) * NG], voltage[t * NB:(t + 1) * NB]
        if ([int(v["bus_id"]) for v in rows_v] != bus_ids
                or [int(g["bus_id"]) for g in rows_c] != gen_buses
                or [int(g["gen_row"]) for g in rows_c] != list(range(1, NG + 1))
                or any(int(r["period"]) != t + 1 for r in rows_c + rows_v)):
            raise ValueError("Source CSV device/period order mismatch")
        state = vector[t * STATE_SIZE:(t + 1) * STATE_SIZE]
        comparisons = [(state[:NB], np.deg2rad([float(r["VA_deg"]) for r in rows_v])),
                       (state[NB:2 * NB], [float(r["VM_pu"]) for r in rows_v]),
                       (state[2 * NB:2 * NB + NG] * 100, [float(r["PG_MW"]) for r in rows_c]),
                       (state[2 * NB + NG:2 * NB + 2 * NG] * 100, [float(r["QG_Mvar"]) for r in rows_c])]
        if any(np.max(abs(a - np.asarray(b))) > 1e-9 for a, b in comparisons):
            raise ValueError("CSV differs from the saved solution vector")
    generator_devices = []
    for i, bus in enumerate(gen_buses):
        source_rows = [i + 1] if i < 232 else {232: [237], 233: [233, 234], 234: [235, 236]}[i]
        if bus != int(case["generators"][source_rows[0] - 1]["bus"][1:]):
            raise ValueError("Generator equivalence mapping differs from the network")
        generator_devices.append(dict(id=f"G{i + 1}", row=i + 1, bus=f"B{bus}",
                                      name=f"{i + 1}号机组", label=f"{i + 1}号机组",
                                      equivalent=i >= 232, source_generator_rows=source_rows,
                                      source_generator_ids=[f"G{n}" for n in source_rows],
                                      limits_available=False,
                                      status=1, pmin=None, pmax=None, qmin=None, qmax=None))
    reconstruct, branch_devices, changed_branches = prepare_network(case)
    scenarios = []
    reconstruction_checks = []
    for si, (scenario_id, label) in enumerate(SCENARIOS):
        periods = []
        for t in range(NT):
            index = si * NT + t
            data = vector[index * STATE_SIZE:(index + 1) * STATE_SIZE]
            va, vm = data[:NB], data[NB:2 * NB]
            pg = data[2 * NB:2 * NB + NG] * 100
            qg = data[2 * NB + NG:2 * NB + 2 * NG] * 100
            state_check = validation["state_rows"][index]
            if (state_check["scenario"] != scenario_id or state_check["period"] != t + 1
                    or abs(min(vm) - state_check["Vmin"]) > 1e-9
                    or abs(max(vm) - state_check["Vmax"]) > 1e-9):
                raise ValueError("Solution state order differs from validation")
            gen_status, branch_status = np.ones(NG, dtype=int), np.ones(NL, dtype=int)
            open_lines = [17]
            if scenario_id == "B0876":
                open_lines.append(876)
            if scenario_id == "G0192":
                gen_status[191] = 0
                if max(abs(pg[191]), abs(qg[191])) > 1e-6:
                    raise ValueError("Generator outage does not match solution")
            branch_status[np.array(open_lines) - 1] = 0
            period_metric = metrics["per_period"][t]
            sf, st, loading, residual = reconstruct(vm, va, pg, qg, gen_buses, branch_status,
                                                   period_metric["gross_load_MW"])
            derived_loss = float(np.sum((sf + st).real))
            flow_check = dict(source_loss_mw=state_check["loss_MW"], reconstructed_loss_mw=derived_loss,
                              source_comparison_delta_mw=derived_loss - state_check["loss_MW"],
                              max_p_balance_residual_mw=float(max(abs(residual.real))),
                              max_q_balance_residual_mvar=float(max(abs(residual.imag))),
                              source_max_loading_ratio=state_check["max_loading_ratio"],
                              reconstructed_max_loading_ratio=float(max(loading)))
            reconstruction_checks.append(flow_check)
            after = dict(vm=finite(vm), va=finite(va), pg=finite(pg), qg=finite(qg),
                         pf=finite(sf.real), qf=finite(sf.imag), pt=finite(st.real), qt=finite(st.imag),
                         loading_pct=finite(loading * 100), branch_status=branch_status.tolist(),
                         gen_status=gen_status.tolist(), loss_mw=state_check["loss_MW"],
                         flow_origin="reconstructed_from_voltage", flow_check=flow_check)
            periods.append(dict(t=t + 1, scenario_id=scenario_id, before=None, after=after,
                                comparison_available=False, open_branches=[f"L{n}" for n in open_lines],
                                metrics=period_metric if si == 0 else None, state_validation=state_check,
                                recorded=dict(loss_MW=state_check["loss_MW"],
                                              max_loading_ratio=state_check["max_loading_ratio"])))
        scenarios.append(dict(id=scenario_id, label=label, periods=periods))
    energy = float(sum(sum(p["after"]["pg"]) for p in scenarios[0]["periods"]) * .25)
    # Use unrounded source controls for exact objective reconciliation.
    energy = sum(float(r["PG_MW"]) for r in control) * .25
    penalty = float(sum(vector[-NT:]) * 2500)
    switching = result["model"]["switching_events"] * .0001
    if abs(energy + penalty + switching - result["objective"]) > 1e-7:
        raise ValueError("Objective decomposition does not reproduce the source objective")
    max_loss_delta = max(abs(c["source_comparison_delta_mw"]) for c in reconstruction_checks)
    max_p_residual = max(c["max_p_balance_residual_mw"] for c in reconstruction_checks)
    max_q_residual = max(c["max_q_balance_residual_mvar"] for c in reconstruction_checks)
    # Do not silently publish an incompatible reconstructed branch network.
    if max_loss_delta > 1 or max_p_residual > 1 or max_q_residual > 5:
        raise ValueError(f"Branch reconstruction requires review: loss={max_loss_delta}, P={max_p_residual}, Q={max_q_residual}")
    summary = dict(objective=result["objective"], total_seconds=result["total_seconds"],
                   solve_seconds=result["ipopt_solve_seconds"], metrics_seconds=result["metrics_seconds"],
                   iterations=result["iterations"], states_pass=validation["AC_states_pass"], states_total=48,
                   loss_energy_mwh=metrics["loss_energy_MWh"], loss_rate=metrics["loss_rate"],
                   voltage_qualified_rate=metrics["I_VQ"], voltage_qualified_bus_count=metrics["I_VQ_buses"],
                   n1_relative_pass_rate=metrics["N1"]["pass_rate_relative"],
                   n1_nonisland_pass_rate=metrics["N1"]["pass_rate_relative_excl_island"],
                   n1_strict_pass_rate=metrics["N1"]["pass_rate_strict"],
                   load_margin_min=metrics["I_SVS_lambda_cr_min"], max_loading_ratio=validation["max_loading_ratio"],
                   renewable_utilization_rate=metrics.get("I_REC"),
                   original_voltage_limits_pass=validation["original_voltage_limits_pass"])
    payload = dict(schema_version="operating-result.2", id="OP-20261110-020824-F1015", case_id="DALI905",
                   title="多时段运行优化", origin="archive", data_sha256=case["sha256"], load_factor=result["factor"],
                   period_minutes=15, solver_executed_now=False, executed_solver="IPOPT 3.14.20",
                   solver="IPOPT 3.14.20", model_scope="多时段交流运行优化", series_mode="provided_operating_schedule",
                   series_label="16 时段 · 3 种运行方式", model=result["model"], objective=result["objective"],
                   status="converged" if result["converged"] else result["status_text"],
                   converged=result["converged"], total_seconds=result["total_seconds"],
                   iteration_count=result["iterations"],
                   units={"angle": "rad", "active_power": "MW", "reactive_power": "Mvar", "voltage": "p.u.",
                          "energy": "MWh", "duration": "s", "objective": "综合目标值"},
                   devices={"generators": generator_devices, "branches": branch_devices},
                   bus_ids=bus_ids, generator_ids=[g["id"] for g in generator_devices],
                   branch_ids=[b["id"] for b in branch_devices], scenarios=scenarios,
                   periods=[], comparison_available=False, summary=summary,
                   metrics=metrics, validation=validation, iterations=iterations,
                   objective_breakdown=[{"name": "发电电量项", "value": energy},
                                        {"name": "电压惩罚项", "value": penalty},
                                        {"name": "开关动作项", "value": switching}],
                   objective_formula="0.25 × Σₜ(100 × Σg Pᴳg,t + 10⁴ × ηₜ) + 10⁻⁴ × Nsw",
                   objective_pg_unit="p.u. on 100 MVA base",
                   timing={"total_seconds": result["total_seconds"], "stages": result["stages"],
                           "solver_seconds": result["ipopt_solve_seconds"], "metrics_seconds": result["metrics_seconds"]},
                   source={"archive_name": archive.name, "archive_sha256": sha(archive.read_bytes()),
                           "files_sha256": file_hashes, "recorded_at": "2026-11-10 02:10:36",
                           "status": result["status_text"], "converged": result["converged"],
                           "executed_solver": "IPOPT 3.14.20", "linear_solver": "MUMPS 5.8.2",
                           "initial_load_factor": 1.01, "initial_state_included": False},
                   flow_origin="reconstructed_from_voltage",
                   flow_method="Saved voltage phasors and existing DALI905 network; per-end charging; documented perbranch_bestfit impedance conversion (0.01 MVA threshold); RATE_A interpreted as the source model MVA limit.",
                   flow_validation={"source_validation_is_separate": True, "adjusted_branch_count": changed_branches,
                                    "max_loss_difference_mw": max_loss_delta, "max_p_balance_residual_mw": max_p_residual,
                                    "max_q_balance_residual_mvar": max_q_residual},
                   n1_scope="16 时段全量线路与机组退出校核；原始电压与相对电压口径分别保留")
    content = (json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()
    output.write_bytes(content)
    print(json.dumps({"file": str(output), "bytes": len(content), "sha256": sha(content),
                      "scenarios": 3, "periods": 16, "states": 48, "generators": NG,
                      "objective": payload["objective"], "flow_validation": payload["flow_validation"]}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "data/reference_result.json")
    args = parser.parse_args()
    build(args.archive, args.output)
