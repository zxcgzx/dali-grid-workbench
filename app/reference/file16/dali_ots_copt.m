function out = dali_ots_copt(res0, opfset, meta, cfg, env, vpen, zmode, zfix, nogood, verbose)
%DALI_OTS_COPT  COPT 求解的“线性化AC + 二次网损代理”拓扑优化（MIQP）。
%
%   线性化点 res0 = 固定拓扑 AC-OPF 解（全部候选在运）。变量：Δθ, ΔV, 机组P/Q, 支路首端P/Q,
%   候选支路末端P/Q, 开关 z (1=在运, 0=断开), 电压越限松弛 s+/s-。
%   约束：节点有功/无功平衡（支路潮流对(θ,V)一阶泰勒展开 + 母线并联项线性化）；
%         候选支路 Big-M 析取（z=1 时等于线性化潮流, z=0 时潮流为0）；
%         候选支路两端角差上限；支路额定值八边形外逼近；电压软约束；开断数 <= kmax。
%   目标：c_loss * 串联网损代理 r|τ|²|S_s|²/|V_f0|²（基点处精确）
%         + vpen * Σ(s+ + s-) + switch_cost * 开断数。
%   这是“代理模型内”的最优，不是 AC-OTS 全局最优证书；结果须回到 MATPOWER 做 AC 校核。
%
%   zmode = 'miqp'  : z 为二进制，由 COPT 优化
%           'fixed' : z 固定为 zfix（连续 QP；用于全在运基准、z* 复解、逐条参考）

define_constants;
if nargin < 7 || isempty(zmode), zmode = 'miqp'; end
if nargin < 8, zfix = []; end
if nargin < 9, nogood = {}; end
if nargin < 10, verbose = true; end

base = res0.baseMVA;
bus = res0.bus; gen = res0.gen; br = res0.branch;
nb = size(bus, 1); ng = size(gen, 1); nl = size(br, 1);
f = meta.f(:); t = meta.t(:);
cand = meta.cand_rows(:); nc = numel(cand);
on0 = br(:, BR_STATUS) == 1;
if any(~on0(cand))
    error('dali:ots', 'All candidate branches must be in service at the linearisation point.');
end

%% ---------------- base point quantities (p.u.) ----------------
vm0 = bus(:, VM); va0 = bus(:, VA) * pi / 180;
V0 = vm0 .* exp(1j * va0);
r = br(:, BR_R); x = br(:, BR_X); bb = br(:, BR_B);
tp = br(:, TAP); tp(tp == 0) = 1;
tau = tp .* exp(1j * br(:, SHIFT) * pi / 180);
ys = 1 ./ (r + 1j * x);
ytt = ys + 1j * bb / 2;
yff = ytt ./ (tau .* conj(tau));
yft = -ys ./ conj(tau);
ytf = -ys ./ tau;
yff(~on0) = 0; ytt(~on0) = 0; yft(~on0) = 0; ytf(~on0) = 0;
Vf = V0(f); Vt = V0(t);
Sf0 = Vf .* conj(yff .* Vf + yft .* Vt);
St0 = Vt .* conj(ytf .* Vf + ytt .* Vt);
dSf_thf = 1j * Vf .* conj(yft .* Vt);            dSf_tht = -dSf_thf;
dSf_vf  = 2 * abs(Vf) .* conj(yff) + (Vf ./ abs(Vf)) .* conj(yft .* Vt);
dSf_vt  = Vf .* conj(yft) .* conj(Vt) ./ abs(Vt);
dSt_tht = 1j * Vt .* conj(ytf .* Vf);            dSt_thf = -dSt_tht;
dSt_vt  = 2 * abs(Vt) .* conj(ytt) + (Vt ./ abs(Vt)) .* conj(ytf .* Vf);
dSt_vf  = Vt .* conj(ytf) .* conj(Vf) ./ abs(Vf);

rows0 = (1:nl).';
Cf = sparse(f, rows0, 1, nb, nl);
Ct = sparse(t, (1:nl).', 1, nb, nl);
Ysh = (bus(:, GS) + 1j * bus(:, BS)) / base;
gon = gen(:, GEN_STATUS) > 0;
gbi = meta.map(gen(:, GEN_BUS));
Cg = sparse(gbi(gon), find(gon), 1, nb, ng);
Sg0 = (gen(:, PG) + 1j * gen(:, QG)) / base; Sg0(~gon) = 0;
Sd = (bus(:, PD) + 1j * bus(:, QD)) / base;

%% ---------------- self checks ----------------
chk = struct();
busI = bus(:, 1:13); busI(:, BUS_I) = (1:nb).';
brI = br(:, 1:13); brI(:, F_BUS) = f; brI(:, T_BUS) = t;
Ybus_mp = makeYbus(base, busI, brI);
Yf = sparse(rows0, f, yff, nl, nb) + sparse(rows0, t, yft, nl, nb);
Yt = sparse(rows0, f, ytf, nl, nb) + sparse(rows0, t, ytt, nl, nb);
Ybus_me = Cf * Yf + Ct * Yt + spdiags(Ysh, 0, nb, nb);
chk.ybus_maxdiff = full(max(max(abs(Ybus_me - Ybus_mp))));
mis0 = Cf * Sf0 + Ct * St0 + abs(V0).^2 .* conj(Ysh) - (Cg * Sg0 - Sd);
chk.base_mismatch_MW = max(abs(real(mis0))) * base;
chk.base_mismatch_Mvar = max(abs(imag(mis0))) * base;
h = 1e-7;
Vfh = Vf .* exp(1j * h);
fd = (Vfh .* conj(yff .* Vfh + yft .* Vt) - Sf0) / h;
chk.deriv_rel_err_theta = max(abs(fd - dSf_thf)) / max(1, max(abs(dSf_thf)));
Vfh = (abs(Vf) + h) .* exp(1j * angle(Vf));
fd = (Vfh .* conj(yff .* Vfh + yft .* Vt) - Sf0) / h;
chk.deriv_rel_err_vm = max(abs(fd - dSf_vf)) / max(1, max(abs(dSf_vf)));
chk.n_negative_R = sum(r(on0) < 0);
if verbose
    fprintf(['  proxy self-check: |Ybus_me-Ybus_mp|max=%.2e, base mismatch %.2e MW / %.2e Mvar, ', ...
        'dS/dθ rel.err %.1e, dS/dV rel.err %.1e, negative R: %d\n'], chk.ybus_maxdiff, ...
        chk.base_mismatch_MW, chk.base_mismatch_Mvar, chk.deriv_rel_err_theta, chk.deriv_rel_err_vm, chk.n_negative_R);
end

%% ---------------- variable layout ----------------
iTh = 1:nb;  iV = nb + (1:nb);
o = 2 * nb;
iPg = o + (1:ng); iQg = o + ng + (1:ng); o = o + 2 * ng;
iPf = o + (1:nl); iQf = o + nl + (1:nl); o = o + 2 * nl;
iPt = o + (1:nc); iQt = o + nc + (1:nc); o = o + 2 * nc;
iZ = o + (1:nc); o = o + nc;
soft = opfset.soft_idx(:); ns = numel(soft);
iSp = o + (1:ns); iSm = o + ns + (1:ns); o = o + 2 * ns;
nv = o;

lb = -inf(nv, 1); ub = inf(nv, 1);
lb(iTh) = -cfg.ots.theta_trust; ub(iTh) = cfg.ots.theta_trust;
refi = find(bus(:, BUS_TYPE) == REF);
lb(iTh(refi)) = 0; ub(iTh(refi)) = 0;
lb(iV) = -cfg.ots.dv_trust; ub(iV) = cfg.ots.dv_trust;
lb(iV(opfset.fixv)) = 0; ub(iV(opfset.fixv)) = 0;
lb(iPg) = opfset.pmin / base; ub(iPg) = opfset.pmax / base;
lb(iQg) = opfset.qmin / base; ub(iQg) = opfset.qmax / base;
lb(iPg(~gon)) = 0; ub(iPg(~gon)) = 0; lb(iQg(~gon)) = 0; ub(iQg(~gon)) = 0;
lb([iSp iSm]) = 0;
vtype = repmat('C', 1, nv);
if strcmpi(zmode, 'miqp')
    lb(iZ) = 0; ub(iZ) = 1; vtype(iZ) = 'B';
else
    zf = double(zfix(:) > 0.5);
    lb(iZ) = zf; ub(iZ) = zf;
end

%% ---------------- linearised branch flows ----------------
rows = (1:nl).';
mkJ = @(a, b, c, d) sparse([rows; rows; rows; rows], [f; t; nb + f; nb + t], [a; b; c; d], nl, nv);
JfP = mkJ(real(dSf_thf), real(dSf_tht), real(dSf_vf), real(dSf_vt));
JfQ = mkJ(imag(dSf_thf), imag(dSf_tht), imag(dSf_vf), imag(dSf_vt));
JtP = mkJ(real(dSt_thf), real(dSt_tht), real(dSt_vf), real(dSt_vt));
JtQ = mkJ(imag(dSt_thf), imag(dSt_tht), imag(dSt_vf), imag(dSt_vt));
sel = @(ix) sparse((1:numel(ix)).', ix(:), 1, numel(ix), nv);
isC = false(nl, 1); isC(cand) = true;
nonC = find(~isC);

Arows = {}; L = {}; U = {};
% (E1) non-candidate from-end flows
A1 = [sel(iPf(nonC)) - JfP(nonC, :); sel(iQf(nonC)) - JfQ(nonC, :)];
b1 = [real(Sf0(nonC)); imag(Sf0(nonC))];
Arows{end+1} = A1; L{end+1} = b1; U{end+1} = b1;
% (E2) nodal balance
CtN = Ct(:, nonC); CtC = Ct(:, cand);
dPsh = 2 * real(Ysh) .* vm0;  Psh0 = real(Ysh) .* vm0.^2;
dQsh = -2 * imag(Ysh) .* vm0; Qsh0 = -imag(Ysh) .* vm0.^2;
A2P = Cf * sel(iPf) + CtN * JtP(nonC, :) + CtC * sel(iPt) + sparse((1:nb).', iV(:), dPsh, nb, nv) - Cg * sel(iPg);
b2P = -real(Sd) - Psh0 - CtN * real(St0(nonC));
A2Q = Cf * sel(iQf) + CtN * JtQ(nonC, :) + CtC * sel(iQt) + sparse((1:nb).', iV(:), dQsh, nb, nv) - Cg * sel(iQg);
b2Q = -imag(Sd) - Qsh0 - CtN * imag(St0(nonC));
Arows{end+1} = [A2P; A2Q]; L{end+1} = [b2P; b2Q]; U{end+1} = [b2P; b2Q];

% (C) candidate disjunction (Big-M) + angle-difference limit
dth0 = va0(f) - va0(t);
delta = max(cfg.ots.angdiff_open_max, 2 * abs(dth0(cand)) + 0.05);
rate_pu = meta.rate_MVA_opf / base;
if ~cfg.rate.enforce_in_opf, rate_pu(:) = 0; end
Mon = max([2 * rate_pu(cand), 4 * abs(Sf0(cand)), 4 * abs(St0(cand)), ones(nc, 1)], [], 2);
Zs = sparse((1:nc).', iZ(:), 1, nc, nv);
spd = @(v) spdiags(v(:), 0, nc, nc);
blk = {iPf(cand), JfP(cand, :), real(Sf0(cand)), real(dSf_thf(cand)), real(dSf_vf(cand)), real(dSf_vt(cand));
       iQf(cand), JfQ(cand, :), imag(Sf0(cand)), imag(dSf_thf(cand)), imag(dSf_vf(cand)), imag(dSf_vt(cand));
       iPt,       JtP(cand, :), real(St0(cand)), real(dSt_tht(cand)), real(dSt_vf(cand)), real(dSt_vt(cand));
       iQt,       JtQ(cand, :), imag(St0(cand)), imag(dSt_tht(cand)), imag(dSt_vf(cand)), imag(dSt_vt(cand))};
Mdev_all = zeros(nc, 4);
if nc > 0
    for q = 1:4
        ivar = blk{q, 1}; Jr = blk{q, 2}; s0 = blk{q, 3};
        Mdev = 1.1 * (abs(s0) + abs(blk{q, 4}) .* (delta + abs(dth0(cand))) + ...
            (abs(blk{q, 5}) + abs(blk{q, 6})) * cfg.ots.dv_trust) + 1e-3;
        Mdev_all(:, q) = Mdev;
        Vsel = sel(ivar);
        ex = Vsel - Jr;
        Arows{end+1} = [ex + spd(Mdev) * Zs; -ex + spd(Mdev) * Zs; Vsel - spd(Mon) * Zs; -Vsel - spd(Mon) * Zs]; %#ok<AGROW>
        L{end+1} = -inf(4 * nc, 1); %#ok<AGROW>
        U{end+1} = [s0 + Mdev; -s0 + Mdev; zeros(nc, 1); zeros(nc, 1)]; %#ok<AGROW>
    end
    Aang = sparse([1:nc, 1:nc].', [f(cand); t(cand)], [ones(nc, 1); -ones(nc, 1)], nc, nv);
    Arows{end+1} = Aang; L{end+1} = -delta - dth0(cand); U{end+1} = delta - dth0(cand);
end

% (R) rating octagon (outer approximation), from end for all rated branches, to end for candidates
alph = [0 pi/4 pi/2 3*pi/4];
ca = round(cos(alph) * 1e12) / 1e12; sa = round(sin(alph) * 1e12) / 1e12;
rated = find(on0 & rate_pu > 0);
nr = numel(rated);
Slim = rate_pu(rated) .* vm0(f(rated));
for a = 1:4
    Arows{end+1} = ca(a) * sparse((1:nr).', iPf(rated).', 1, nr, nv) + sa(a) * sparse((1:nr).', iQf(rated).', 1, nr, nv); %#ok<AGROW>
    L{end+1} = -Slim; U{end+1} = Slim; %#ok<AGROW>
end
cr = find(rate_pu(cand) > 0);
if ~isempty(cr)
    Slim_t = rate_pu(cand(cr)) .* vm0(t(cand(cr)));
    for a = 1:4
        Arows{end+1} = ca(a) * sparse((1:numel(cr)).', iPt(cr).', 1, numel(cr), nv) + ...
            sa(a) * sparse((1:numel(cr)).', iQt(cr).', 1, numel(cr), nv); %#ok<AGROW>
        L{end+1} = -Slim_t; U{end+1} = Slim_t; %#ok<AGROW>
    end
end

% (V) soft voltage limits
if ns > 0
    ri = (1:ns).';
    Asv = [sparse(ri, iV(soft).', 1, ns, nv) - sparse(ri, iSp(:), 1, ns, nv); ...
          -sparse(ri, iV(soft).', 1, ns, nv) - sparse(ri, iSm(:), 1, ns, nv)];
    Arows{end+1} = Asv;
    L{end+1} = -inf(2 * ns, 1);
    U{end+1} = [opfset.vmax(soft) - vm0(soft); vm0(soft) - opfset.vmin(soft)];
end

% (K) number of openings, (NG) no-good cuts for disconnected combinations
if nc > 0 && strcmpi(zmode, 'miqp')
    Arows{end+1} = sparse(ones(nc, 1), iZ(:), 1, 1, nv); L{end+1} = nc - cfg.ots.kmax; U{end+1} = inf;
    for g = 1:numel(nogood)
        S = nogood{g};
        Arows{end+1} = sparse(ones(numel(S), 1), iZ(S).', 1, 1, nv); L{end+1} = 1; U{end+1} = inf; %#ok<AGROW>
    end
end

if isfield(cfg,'study') && ~isempty(cfg.study.monitor)
    k = cfg.study.monitor;
    assert(~isC(k) && on0(k),'Monitored branch must be energised');
    limit = cfg.study.cap_mw / base;
    Arows{end+1} = [sel(iPf(k)); JtP(k,:)];
    L{end+1} = [-limit; -limit-real(St0(k))];
    U{end+1} = [ limit;  limit-real(St0(k))];
end
if isfield(cfg,'study') && ~isempty(cfg.study.group_fraction)
    group = cfg.study.renew;
    Arows{end+1} = sum(sel(iPg(group)),1);
    L{end+1} = -inf; U{end+1} = sum(cfg.study.installed)*cfg.study.group_fraction/base;
end
if isfield(cfg,'study') && ~isempty(cfg.study.section_rows)
    section = cfg.study.section_rows;
    assert(all(~isC(section) & on0(section)),'Both section branches must stay online');
    Arows{end+1} = sum(sel(iPf(section)),1);
    L{end+1} = -inf; U{end+1} = cfg.study.section_limit_mw/base;
end
A = vertcat(Arows{:});
lhs = vertcat(L{:});
rhs = vertcat(U{:});

%% ---------------- objective ----------------
w = zeros(nl, 1);
w(on0) = max(r(on0), 0) .* abs(tau(on0)).^2 ./ vm0(f(on0)).^2;
cch = (bb / 2) .* vm0(f).^2 ./ abs(tau).^2;
kL = cfg.obj.c_loss * base;
qd = zeros(nv, 1);
qd(iPf) = kL * w; qd(iQf) = kL * w;
c = zeros(nv, 1);
c(iQf) = kL * 2 * w .* cch;
c(iSp) = vpen; c(iSm) = vpen;
c(iZ) = kL * w(cand) .* cch(cand).^2 - cfg.ots.switch_cost;
objcon = kL * sum(w(nonC) .* cch(nonC).^2) + cfg.ots.switch_cost * nc;

renew_cost = 0; renew_rows = [];
if isfield(cfg,'study') && ~isempty(cfg.study.renew)
    renew_rows = cfg.study.renew;
    renew_cost = cfg.study.spill_weight*cfg.study.period_hours;
    c(iPg(renew_rows)) = c(iPg(renew_rows)) - renew_cost*base;
    objcon = objcon + renew_cost*sum(cfg.study.available);
end
P = struct('A', A, 'lhs', lhs, 'rhs', rhs, 'obj', c, 'Qd', spdiags(qd, 0, nv, nv), ...
    'objcon', objcon, 'lb', lb, 'ub', ub, 'vtype', vtype);
if verbose
    fprintf('  COPT model [%s]: %d vars (%d binary), %d rows, nnz(A)=%d\n', zmode, nv, ...
        sum(vtype == 'B'), size(A, 1), nnz(A));
end
if isfield(cfg,'export_dir') && strcmpi(zmode,'miqp')
    ids = @(prefix,rows) arrayfun(@(k) sprintf('%s_%04d',prefix,k),rows(:),'UniformOutput',false);
    P.names = [ids('dth',meta.ids); ids('dvm',meta.ids); ids('pg',1:ng); ids('qg',1:ng); ...
        ids('pf',1:nl); ids('qf',1:nl); ids('pt',cand); ids('qt',cand); ids('z',cand); ...
        ids('sp',meta.ids(soft)); ids('sm',meta.ids(soft))];
end
sol = dali_copt_call(P, env, cfg, double(verbose));
if isfield(P,'names') && sol.ok
    xcheck = sol.x(:); ax = P.A*xcheck;
    bin = P.vtype(:)=='B';
    sol.max_row_residual = max([0; ax-P.rhs; P.lhs-ax]);
    sol.max_bound_residual = max([0; xcheck-P.ub; P.lb-xcheck]);
    sol.max_integer_residual = max([0; abs(xcheck(bin)-round(xcheck(bin)))]);
    sol.objective_recomputed = xcheck'*P.Qd*xcheck+P.obj'*xcheck+P.objcon;
    assert(all(isfinite(xcheck)) && max([sol.max_row_residual sol.max_bound_residual ...
        sol.max_integer_residual abs(sol.objval-sol.objective_recomputed)])<1e-5, ...
        'COPT incumbent failed original matrix or objective residual check');
    fprintf('Original matrix max residual %.3g, objective difference %.3g.\n',sol.max_row_residual,abs(sol.objval-sol.objective_recomputed));
    save(fullfile(cfg.export_dir,'proxy.mat'),'P','sol','-v7');
end

%% ---------------- base-point proxy value (x=0, all on) ----------------
viol0 = max(vm0(soft) - opfset.vmax(soft), 0) + max(opfset.vmin(soft) - vm0(soft), 0);
loss0 = base * sum(w .* (real(Sf0).^2 + (imag(Sf0) + cch).^2));

out = struct();
out.mode = zmode;
out.ok = sol.ok;
out.status = sol.status;
out.time_s = sol.time_s;
out.objval = sol.objval;
out.bestgap = sol.bestgap;
out.nodecnt = sol.nodecnt;
out.nvars = sol.nvars; out.nrows = sol.nrows; out.nbin = sol.nbin;
out.chk = chk;
out.Mdev_max = max([Mdev_all(:); 0]);
out.base_loss_proxy_MW = loss0;
out.base_viol_pu = sum(viol0);
out.base_J_proxy = cfg.obj.c_loss * loss0 + vpen * sum(viol0);
out.cand = cand;
out.z = []; out.zr = []; out.open_rows = [];
out.loss_proxy_MW = NaN; out.viol_proxy_pu = NaN; out.J_proxy = NaN;
out.max_abs_dV = NaN; out.max_abs_dth = NaN; out.angdiff_binding = [];
if ~sol.ok
    return;
end
xs = sol.x;
out.z = xs(iZ);
out.zr = out.z > 0.5;
out.open_rows = cand(~out.zr);
mask = true(nl, 1); mask(out.open_rows) = false;
pfv = xs(iPf); qfv = xs(iQf);
out.loss_proxy_MW = base * sum(mask .* w .* (pfv.^2 + (qfv + cch).^2));
out.viol_proxy_pu = sum(xs(iSp)) + sum(xs(iSm));
out.J_proxy = cfg.obj.c_loss * out.loss_proxy_MW + vpen * out.viol_proxy_pu;
out.J_proxy = out.J_proxy + cfg.ots.switch_cost*numel(out.open_rows);
if ~isempty(renew_rows)
    out.J_proxy = out.J_proxy + renew_cost*(sum(cfg.study.available)-sum(xs(iPg(renew_rows)))*base);
    out.base_J_proxy = out.base_J_proxy + renew_cost*(sum(cfg.study.available)-sum(gen(renew_rows,PG)));
end
out.max_abs_dV = max(abs(xs(iV)));
out.max_abs_dth = max(abs(xs(iTh)));
if nc > 0
    ad = xs(f(cand)) - xs(t(cand)) + dth0(cand);
    out.angdiff_binding = cand(abs(ad) > delta - 1e-4);
end
if verbose
    fprintf(['  COPT [%s]: status=%s time=%.2fs obj=%.4f gap=%g nodes=%g | open rows: %s | ', ...
        'proxy loss %.4f MW, viol %.5f pu, J %.4f (base J %.4f)\n'], zmode, out.status, out.time_s, ...
        out.objval, out.bestgap, out.nodecnt, dali_rows2str(out.open_rows), out.loss_proxy_MW, ...
        out.viol_proxy_pu, out.J_proxy, out.base_J_proxy);
    if ~isempty(out.angdiff_binding)
        fprintf(2, '  angle-difference limit binding on rows %s (consider larger cfg.ots.angdiff_open_max)\n', ...
            dali_rows2str(out.angdiff_binding));
    end
end
end
