"""Recalculate the three L-Bas parameter cases on the supplied File16 BASE network.

This performs continuous AC adjustment with the stored L153 switching decision
held fixed. It does not execute COPT, search switching alternatives, or establish
a mixed-integer/global optimum. Browser results retain the actual method.

Requires NumPy, SciPy, CasADi (with its IPOPT plugin) only for regeneration.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import io
import json
from pathlib import Path
import time
import zipfile

import casadi as ca
import numpy as np
from scipy import sparse
from scipy.io import loadmat

ROOT = Path(__file__).resolve().parents[1]
TASK_IDS = ("BAS-LOAD", "BAS-VOLTAGE", "BAS-RATING")


def sha(content):
    return hashlib.sha256(content).hexdigest()


def numbers(x, integer=False):
    x = np.asarray(x).reshape(-1)
    if not np.all(np.isfinite(x)):
        raise ValueError("Non-finite result")
    return x.astype(int if integer else float).tolist()


def make_network(bus, branch, gen, base):
    nb, nl, ng = len(bus), len(branch), len(gen)
    lookup = {int(row[0]): i for i, row in enumerate(bus)}
    f = np.array([lookup[int(row[0])] for row in branch])
    t = np.array([lookup[int(row[1])] for row in branch])
    g = np.array([lookup[int(row[0])] for row in gen])
    on = branch[:, 10]
    y = on / (branch[:, 2] + 1j * branch[:, 3])
    charging = 1j * branch[:, 4] * on / 2
    tap = np.where(branch[:, 8] == 0, 1, branch[:, 8]) * np.exp(1j * np.deg2rad(branch[:, 9]))
    yff, yft = (y + charging) / (tap * np.conj(tap)), -y / np.conj(tap)
    ytf, ytt = -y / tap, y + charging
    line = np.arange(nl)
    yf = sparse.coo_matrix((np.r_[yff, yft], (np.r_[line, line], np.r_[f, t])), shape=(nl, nb)).tocsc()
    yt = sparse.coo_matrix((np.r_[ytf, ytt], (np.r_[line, line], np.r_[f, t])), shape=(nl, nb)).tocsc()
    cf = sparse.coo_matrix((np.ones(nl), (line, f)), shape=(nl, nb)).tocsc()
    ct = sparse.coo_matrix((np.ones(nl), (line, t)), shape=(nl, nb)).tocsc()
    ybus = cf.T @ yf + ct.T @ yt + sparse.diags((bus[:, 4] + 1j * bus[:, 5]) / base)
    cg = sparse.coo_matrix((gen[:, 7], (g, np.arange(ng))), shape=(nb, ng)).tocsc()
    return dict(ybus=ybus, yf=yf, yt=yt, cf=cf, ct=ct, cg=cg, f=f, t=t, g=g, lookup=lookup)


def arrays_from_mat(ac):
    bus, gen, branch = ac["bus"], ac["gen"], ac["branch"]
    return dict(vm=bus[:, 7].copy(), va=np.deg2rad(bus[:, 8]), pg=gen[:, 1].copy(), qg=gen[:, 2].copy(),
                pf=branch[:, 13].copy(), qf=branch[:, 14].copy(), pt=branch[:, 15].copy(), qt=branch[:, 16].copy(),
                branch_status=branch[:, 10].astype(int), gen_status=gen[:, 7].astype(int))


def evaluate(snapshot, bus, branch, gen, bounds, network, base):
    vm, va = np.asarray(snapshot["vm"]), np.asarray(snapshot["va"])
    pg, qg = np.asarray(snapshot["pg"]), np.asarray(snapshot["qg"])
    voltage = vm * np.exp(1j * va)
    current_f, current_t = network["yf"] @ voltage, network["yt"] @ voltage
    sf = voltage[network["f"]] * np.conj(current_f) * base
    st = voltage[network["t"]] * np.conj(current_t) * base
    power = voltage * np.conj(network["ybus"] @ voltage) * base
    residual = network["cg"] @ (pg + 1j * qg) - bus[:, 2] - 1j * bus[:, 3] - power
    rating = np.asarray(bounds["effective_rate_mva"])
    current_loading = np.maximum(abs(current_f), abs(current_t)) * base
    loading = np.divide(current_loading, rating, out=np.zeros(len(branch)), where=rating > 0)
    soft = np.asarray(bounds["soft_bus_indices"], dtype=int)
    low, high = np.asarray(bounds["vmin"]), np.asarray(bounds["vmax"])
    voltage_penalty = float(np.sum(np.maximum(0, low[soft] - vm[soft]) + np.maximum(0, vm[soft] - high[soft])))
    on = gen[:, 7] != 0
    gen_excess = max(0.0, float(max(np.max(pg[on] - np.asarray(bounds["pmax"])[on]),
                                   np.max(np.asarray(bounds["pmin"])[on] - pg[on]),
                                   np.max(qg[on] - np.asarray(bounds["qmax"])[on]),
                                   np.max(np.asarray(bounds["qmin"])[on] - qg[on]))))
    loss = float(np.sum((sf + st).real))
    thermal = float(max(0, np.max((current_loading - rating)[rating > 0])))
    metrics = dict(loss_mw=loss, voltage_violation_pu=voltage_penalty,
                   switch_score=.01, voltage_score=100 * voltage_penalty,
                   objective=loss + 100 * voltage_penalty + .01,
                   max_mismatch_mw=float(max(abs(residual.real))), max_mismatch_mvar=float(max(abs(residual.imag))),
                   generator_bound_excess=gen_excess, thermal_excess=thermal,
                   max_loading_ratio=float(max(loading)), total_generation_mw=float(sum(pg[on])),
                   voltage_min_pu=float(min(vm)), voltage_max_pu=float(max(vm)))
    complete = dict(vm=numbers(vm), va=numbers(va), pg=numbers(pg), qg=numbers(qg),
                    pf=numbers(sf.real), qf=numbers(sf.imag), pt=numbers(st.real), qt=numbers(st.imag),
                    branch_status=numbers(branch[:, 10], True), gen_status=numbers(gen[:, 7], True),
                    pd=numbers(bus[:, 2]), qd=numbers(bus[:, 3]), loading_ratio=numbers(loading),
                    loss_mw=loss, objective=metrics["objective"])
    return complete, metrics


def solve_parameter(task, source, baseline, source_bounds, outdir):
    start = time.perf_counter()
    base = float(source["baseMVA"])
    bus, branch, gen = [np.array(source[key], dtype=float, copy=True) for key in ("bus", "branch", "gen")]
    bounds = copy.deepcopy(source_bounds)
    p = task["parameter"]
    idx = {int(v): i for i, v in enumerate(bus[:, 0])}
    if p["field"] == "PD":
        bus[idx[int(p["entity_id"][1:])], 2] = p["after"]
    elif p["field"] == "VMAX":
        bounds["vmax"][idx[int(p["entity_id"][1:])]] = p["after"]
        bus[idx[int(p["entity_id"][1:])], 11] = p["after"]
    elif p["field"] == "RATE_A":
        row = int(p["entity_id"][1:]) - 1
        bounds["effective_rate_mva"][row] *= p["after"] / p["before"]
        branch[row, 5] = bounds["effective_rate_mva"][row]
    else:
        raise ValueError("Unsupported parameter field")
    network = make_network(bus, branch, gen, base)
    nb, ng, nl = len(bus), len(gen), len(branch)
    soft = np.array(bounds["soft_bus_indices"], dtype=int)
    va, vm, pg, qg = [ca.MX.sym(n, size) for n, size in [("va", nb), ("vm", nb), ("pg", ng), ("qg", ng)]]
    vlo, vhi = ca.MX.sym("vlo", len(soft)), ca.MX.sym("vhi", len(soft))
    vector = ca.vertcat(va, vm, pg, qg, vlo, vhi)
    vr, vi = vm * ca.cos(va), vm * ca.sin(va)
    def multiply_complex(matrix):
        real, imag = ca.DM(matrix.real.tocsc()), ca.DM(matrix.imag.tocsc())
        return real @ vr - imag @ vi, imag @ vr + real @ vi
    ir, ii = multiply_complex(network["ybus"])
    fr, fi = multiply_complex(network["yf"])
    tr, ti = multiply_complex(network["yt"])
    injected_p, injected_q = vr * ir + vi * ii, vi * ir - vr * ii
    generation = ca.DM(network["cg"])
    balance_p = generation @ pg - bus[:, 2] / base - injected_p
    balance_q = generation @ qg - bus[:, 3] / base - injected_q
    f, t = network["f"], network["t"]
    loss = base * ca.sum1(vr[f] * fr + vi[f] * fi + vr[t] * tr + vi[t] * ti)
    objective = loss + 100 * ca.sum1(vlo + vhi) + .01
    rated = np.flatnonzero((branch[:, 5] > 0) & (branch[:, 10] != 0))
    limits_squared = (branch[rated, 5] / base) ** 2
    constraints = ca.vertcat(balance_p, balance_q,
                             vm[soft] - np.asarray(bounds["vmax"])[soft] - vhi,
                             np.asarray(bounds["vmin"])[soft] - vm[soft] - vlo,
                             (fr * fr + fi * fi)[rated] - limits_squared,
                             (tr * tr + ti * ti)[rated] - limits_squared)
    lbx = np.r_[np.full(nb, -np.inf), np.zeros(nb), np.array(bounds["pmin"]) / base,
                np.array(bounds["qmin"]) / base, np.zeros(2 * len(soft))]
    ubx = np.r_[np.full(nb, np.inf), np.full(nb, np.inf), np.array(bounds["pmax"]) / base,
                np.array(bounds["qmax"]) / base, np.full(2 * len(soft), np.inf)]
    fixv = np.array(bounds["fixed_voltage_indices"], dtype=int)
    lbx[nb + fixv] = ubx[nb + fixv] = np.asarray(baseline["vm"])[fixv]
    slack = np.flatnonzero(bus[:, 1] == 3)
    lbx[slack] = ubx[slack] = np.asarray(baseline["va"])[slack]
    off = np.flatnonzero(gen[:, 7] == 0)
    lbx[2 * nb + off] = ubx[2 * nb + off] = 0
    lbx[2 * nb + ng + off] = ubx[2 * nb + ng + off] = 0
    vm0 = np.asarray(baseline["vm"])
    initial = np.r_[baseline["va"], vm0, np.asarray(baseline["pg"]) / base,
                    np.asarray(baseline["qg"]) / base,
                    np.maximum(0, np.array(bounds["vmin"])[soft] - vm0[soft]) + 1e-8,
                    np.maximum(0, vm0[soft] - np.array(bounds["vmax"])[soft]) + 1e-8]
    initial = np.minimum(np.maximum(initial, lbx), ubx)
    lbg = np.r_[np.zeros(2 * nb), np.full(2 * len(soft) + 2 * len(rated), -np.inf)]
    ubg = np.zeros(len(lbg))
    log_path = outdir / f'{task["id"]}-solve.log'
    options = {"print_time": False, "ipopt.print_level": 0, "ipopt.file_print_level": 5,
               "ipopt.output_file": str(log_path), "ipopt.tol": 1e-8,
               "ipopt.constr_viol_tol": 1e-9, "ipopt.acceptable_tol": 1e-7,
               "ipopt.max_iter": 600, "ipopt.max_cpu_time": 180,
               "ipopt.bound_relax_factor": 0.0, "ipopt.mu_strategy": "adaptive"}
    solver = ca.nlpsol(task["id"].replace("-", "_"), "ipopt", {"x": vector, "f": objective, "g": constraints}, options)
    answer = solver(x0=initial, lbx=lbx, ubx=ubx, lbg=lbg, ubg=ubg)
    elapsed = time.perf_counter() - start
    stats = solver.stats()
    values = np.asarray(answer["x"]).reshape(-1)
    candidate = dict(vm=values[nb:2 * nb], va=values[:nb], pg=values[2 * nb:2 * nb + ng] * base,
                     qg=values[2 * nb + ng:2 * nb + 2 * ng] * base)
    after, metrics = evaluate(candidate, bus, branch, gen, bounds, network, base)
    print(json.dumps({"id": task["id"], "status": stats["return_status"], "seconds": elapsed,
                      "iterations": stats["iter_count"], "metrics": metrics}), flush=True)
    if not stats["success"] or max(metrics["max_mismatch_mw"], metrics["max_mismatch_mvar"],
                                   metrics["generator_bound_excess"], metrics["thermal_excess"]) > 1e-5:
        raise ValueError(f'{task["id"]} did not produce a verified feasible state')
    target_bus = idx[3]
    line = 234
    parameter_metrics = dict(target_voltage_pu=after["vm"][target_bus],
                             target_loading_pct=after["loading_ratio"][line] * 100,
                             target_load_mw=after["pd"][target_bus],
                             target_voltage_upper_pu=bounds["vmax"][target_bus],
                             target_rating_a=(p["after"] if p["field"] == "RATE_A" else 300.000001),
                             target_rating_mva=bounds["effective_rate_mva"][line],
                             total_generation_mw=metrics["total_generation_mw"],
                             voltage_min_pu=metrics["voltage_min_pu"], voltage_max_pu=metrics["voltage_max_pu"])
    reference = dict(id=task["id"], result_kind="parameter_recalculation", status="feasible",
                     source_sha256=task["spec"]["benchmark"]["source_sha256"], proxy_objective=None,
                     ac_loss_mw=metrics["loss_mw"], ac_voltage_violation_pu=metrics["voltage_violation_pu"],
                     ac_switch_score=.01, ac_score=metrics["objective"] - .01, ac_total_score=metrics["objective"],
                     optional_open=[153], maintenance=[], candidates=[int(i[1:]) for i in task["spec"]["R"]["candidate_ids"]],
                     period_hours=.25, parameter=copy.deepcopy(p), parameter_metrics=parameter_metrics,
                     max_mismatch_mw=metrics["max_mismatch_mw"], max_mismatch_mvar=metrics["max_mismatch_mvar"],
                     ac_gen_bound_excess=metrics["generator_bound_excess"], ac_effective_thermal_excess=metrics["thermal_excess"],
                     islands=1, optimality_claimed=False)
    calculation = dict(kind="parameter_recalculation", status="feasible", method="fixed_topology_continuous_ac_adjustment",
                       executed_solver=f"CasADi {ca.__version__} / IPOPT", solver_executed_now=False,
                       solver_executed_during_generation=True, execution_scope="artifact_generation",
                       copt_executed=False, global_optimality_claimed=False, switching_search_executed=False,
                       fixed_open_branches=["L153"], return_status=stats["return_status"],
                       elapsed_seconds=elapsed, iterations=int(stats["iter_count"]), metrics=metrics,
                       objective_components={"loss": metrics["loss_mw"], "voltage": metrics["voltage_score"], "switching": .01},
                       log_sha256=sha(log_path.read_bytes()))
    np.savez_compressed(outdir / f'{task["id"]}-solution.npz', x=values,
                        lam_g=np.asarray(answer["lam_g"]).reshape(-1), lam_x=np.asarray(answer["lam_x"]).reshape(-1))
    return dict(id=task["id"], spec_hash=task["compiled"]["spec_hash"], parameter=copy.deepcopy(p),
                before=copy.deepcopy(baseline), after=after, bounds=bounds,
                network={k: numbers(bus[:, col]) for k, col in [("pd", 2), ("qd", 3), ("gs", 4), ("bs", 5)]},
                bus_ids=numbers(bus[:, 0], True), gen_bus_ids=numbers(gen[:, 0], True),
                branch_from=numbers(branch[:, 0], True), branch_to=numbers(branch[:, 1], True),
                reference_result=reference, calculation=calculation)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--case", choices=TASK_IDS, action="append")
    args = parser.parse_args()
    directory = ROOT / "reference/lbas"
    directory.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.archive) as source:
        prefix = "Dali905_File16_Benchmark/verified/BASE/"
        files = {name: source.read(prefix + name) for name in ("ac.mat", "proxy.mat", "result.json")}
    saved = loadmat(io.BytesIO(files["ac.mat"]), simplify_cells=True)
    original, options = saved["ac"], saved["finalopts"]
    model = options["mpo_nosoft"]
    bounds = {k: numbers(options[k]) for k in ("pmin", "pmax", "qmin", "qmax", "vmin", "vmax")}
    bounds.update(effective_rate_mva=numbers(model["branch"][:, 5]),
                  soft_bus_indices=numbers(np.asarray(options["soft_idx"]) - 1, True),
                  fixed_voltage_indices=numbers(np.flatnonzero(options["fixv"]), True))
    network = make_network(model["bus"], model["branch"], model["gen"], float(model["baseMVA"]))
    baseline, base_metrics = evaluate(arrays_from_mat(original), model["bus"], model["branch"], model["gen"], bounds, network, float(model["baseMVA"]))
    baseline_ref = json.loads(files["result.json"])
    if abs(base_metrics["objective"] - baseline_ref["ac_total_score"]) > 1e-6:
        raise ValueError("Baseline AC objective does not match the source record")
    catalog = json.loads((ROOT / "data/file16-benchmark.json").read_text())
    selected = args.case or list(TASK_IDS)
    tasks = [next(t for t in catalog["cases"] if t["id"] == qid) for qid in selected]
    records = []
    for task in tasks:
        record = solve_parameter(task, model, baseline, bounds, directory)
        record["source_path"] = "Dali905_File16_Benchmark/verified/BASE/ac.mat"
        record["source_ac_sha256"] = sha(files["ac.mat"])
        record["before_bounds"] = copy.deepcopy(bounds)
        record["before_network"] = {k: numbers(model["bus"][:, col]) for k, col in [("pd", 2), ("qd", 3), ("gs", 4), ("bs", 5)]}
        record["before_metrics"] = base_metrics
        records.append(record)
        (directory / f'{task["id"]}-calculation.json').write_text(json.dumps(record["calculation"], ensure_ascii=False, indent=2) + "\n")
    payload = dict(schema_version="lbas-operating.1", source_sha256=catalog["source_sha256"],
                   result_kind="parameter_recalculation", source_files_sha256={k: sha(v) for k, v in files.items()},
                   source_archive_sha256=sha(args.archive.read_bytes()), source_scope="File16 verified/BASE",
                   units={"angle": "rad", "active_power": "MW", "reactive_power": "Mvar", "voltage": "p.u."},
                   cases=records)
    output = ROOT / "data/lbas-operating-results.json"
    content = (json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()
    output.write_bytes(content)
    for name, content0 in files.items():
        (directory / ("BASE-" + name)).write_bytes(content0)
    print(json.dumps({"output": str(output), "bytes": len(content), "sha256": sha(content), "cases": selected}), flush=True)


if __name__ == "__main__":
    main()
