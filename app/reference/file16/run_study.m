function result = run_study(id, outdir)
% Single-snapshot File16 benchmark. Branch and generator IDs are 1-based source rows.
if nargin < 1, id = 'BASE'; end
if nargin < 2, outdir = fullfile(pwd,'runs',id); end
if isfolder(outdir) && ~isempty(setdiff({dir(outdir).name},{'.','..'}))
    error('dali:output','Use an empty output directory for each run: %s',outdir);
end
if ~isfolder(outdir), mkdir(outdir); end
[ok,attr] = fileattrib(outdir); assert(ok); outdir = attr.Name;
diary(fullfile(outdir,'solve.log')); cleaner = onCleanup(@() diary('off'));
cfg = bench_config(); cfg.outdir = outdir;
env = dali_p0_step0_env(cfg);
assert(env.matpower_ok && env.has_softlims && env.copt.ok, 'MATPOWER/COPT setup failed');
define_constants;
s = study_case(id);
vpen = cfg.obj.vpen_list(1);
raw = dali_read_pasexp(cfg.txtfile);
assert(strcmpi(raw.sha256,cfg.expected_sha256),'Unexpected raw input SHA-256');
original = dali_topology_audit(raw,cfg); assert(original.allpass);
[mpc,~,meta,~,~] = dali_build_case(raw,original,cfg);
if ~isempty(s.renew)
    assert(all(mpc.gen(s.renew,GEN_STATUS)>0) && all(s.available>0));
    mpc.gen(s.renew,PG) = s.predispatch;
    meta.snap_gen_PG(s.renew) = s.predispatch;
    if ~isempty(s.monitor)
        s.cap_mw = meta.rate_MVA_if_A(s.monitor)*s.alarm_fraction;
    end
end
cfg.study = s;
[pf,info] = dali_run_acpf(mpc,meta,'pre_dispatch',false,false); assert(info.success);
if ~isempty(s.outage)
    revised = raw; revised.branch(s.outage,raw.branch_col.BR_STATUS) = 0;
    postcfg = cfg; postcfg.expect = struct(); % source counts apply to the intact network
    topology_audit = dali_topology_audit(revised,postcfg);
    assert(topology_audit.counts.components == 1,'Maintenance would island a bus');
    meta.cand_rows = topology_audit.cand_rows;
end
meta.cand_rows = setdiff(meta.cand_rows,[s.monitor(:);s.section_rows(:)],'stable');
[fixed,opts] = dali_setup_opf(mpc,pf,meta,cfg,vpen,s.outage);
[linear,info] = dali_run_acopf(fixed,opts,cfg,env,'linearisation'); assert(info.success);
cfg.export_dir = outdir;
ots = dali_ots_run(linear,opts,meta,cfg,env,vpen);
assert(ots.ok && strcmpi(ots.miqp_status,'optimal'),'COPT did not certify proxy optimum');
topology = unique([s.outage(:); ots.open_rows(:)]);
[final,finalopts] = dali_setup_opf(mpc,linear,meta,cfg,vpen,topology);
[ac,info] = dali_run_acopf(final,finalopts,cfg,env,'AC redispatch on selected topology'); assert(info.success);
E = dali_eval_ac(ac,meta,cfg,vpen,'final',finalopts);
assert(E.n_islands == 1 && max(E.max_mis_MW,E.max_mis_Mvar) < 0.01,'AC balance or connectivity failure');
assert(all(ac.branch(topology,BR_STATUS)==0) && all(all(abs(ac.branch(topology,[PF QF PT QT])) < 1e-6)));
result = struct('id',s.id,'source_sha256',raw.sha256,'status',ots.miqp_status, ...
  'proxy_objective',ots.miqp_objval,'relative_gap',ots.miqp_bestgap,'ac_score',E.J_AC, ...
  'ac_loss_mw',E.loss_MW,'ac_voltage_violation_pu',E.sum_v_viol_opf_scope, ...
  'maintenance',s.outage(:),'optional_open',ots.open_rows(:),'candidates',meta.cand_rows(:), ...
  'binary_count',ots.nbin,'variable_count',ots.nvars,'row_count',ots.nrows, ...
  'max_mismatch_mw',E.max_mis_MW,'max_mismatch_mvar',E.max_mis_Mvar,'islands',E.n_islands, ...
  'ac_switch_score',cfg.ots.switch_cost*numel(ots.open_rows),'period_hours',s.period_hours);
if ~isempty(s.monitor)
    denom = meta.rate_MVA_if_A(s.monitor);
    before = max(abs(pf.branch(s.monitor,[PF PT])));
    after = max(abs(ac.branch(s.monitor,[PF PT])));
    result.alarm_before_pct = 100*before/denom;
    result.alarm_after_pct = 100*after/denom;
    result.alarm_rating_mw = denom; result.alarm_cap_mw = s.cap_mw;
    assert(before > s.cap_mw && after <= s.cap_mw + 1e-4,'Alert/relief mismatch');
    desired = s.predispatch(s.renew == s.unit) - s.down_mw;
    assert(abs(ac.gen(s.unit,PG)-desired)<1e-4);
end
if ~isempty(s.renew)
    result.before_pg_mw = pf.gen(s.renew,PG); result.after_pg_mw = ac.gen(s.renew,PG);
    result.renewable_available_mw = sum(s.available);
    result.renewable_used_mw = sum(result.after_pg_mw);
    result.spill_mwh = (sum(s.available)-result.renewable_used_mw)*s.period_hours;
    result.consumption_pct = 100*result.renewable_used_mw/sum(s.available);
    result.spill_score = result.spill_mwh*s.spill_weight;
    assert(all(result.after_pg_mw>=-1e-5) && all(result.after_pg_mw<=s.available+1e-5));
    assert(result.spill_mwh>=-1e-5);
else
    result.spill_score = 0;
end
if ~isempty(s.group_fraction)
    result.group_installed_mw = sum(s.installed);
    result.group_cap_pct = 100*s.group_fraction;
    result.group_limit_mw = result.group_installed_mw*s.group_fraction;
    assert(sum(result.before_pg_mw)>result.group_limit_mw && result.renewable_used_mw<=result.group_limit_mw+1e-5);
end
if ~isempty(s.section_rows)
    result.section_rows = s.section_rows;
    result.section_limit_mw = s.section_limit_mw;
    result.section_before_components_mw = pf.branch(s.section_rows,PF);
    result.section_after_components_mw = ac.branch(s.section_rows,PF);
    result.section_before_mw = sum(result.section_before_components_mw);
    result.section_after_mw = sum(result.section_after_components_mw);
    assert(all(ac.branch(s.section_rows,BR_STATUS)==1) && result.section_before_mw > s.section_limit_mw ...
        && result.section_after_mw<=s.section_limit_mw+1e-4);
end
result.ac_total_score = result.ac_score + result.ac_switch_score + result.spill_score;
writetable(table((1:size(ac.gen,1))',ac.gen(:,GEN_BUS),ac.gen(:,GEN_STATUS),ac.gen(:,PG),ac.gen(:,QG), ...
    'VariableNames',{'gen_row','bus','online','pg_mw','qg_mvar'}),fullfile(outdir,'ac_generators.csv'));
writetable(table((1:size(ac.branch,1))',ac.branch(:,BR_STATUS),ac.branch(:,PF),ac.branch(:,PT), ...
    ac.branch(:,QF),ac.branch(:,QT),'VariableNames',{'line_row','online','pf_mw','pt_mw','qf_mvar','qt_mvar'}),fullfile(outdir,'ac_branches.csv'));
save(fullfile(outdir,'ac.mat'),'ac','linear','pf','finalopts','E','s','-v7');
gon = ac.gen(:,GEN_STATUS)>0;
    on = ac.branch(:,BR_STATUS)>0 & ac.branch(:,RATE_A)>0;
    f = meta.f(on); t = meta.t(on);
    current_from = abs(ac.branch(on,PF)+1j*ac.branch(on,QF))./ac.bus(f,VM);
    current_to = abs(ac.branch(on,PT)+1j*ac.branch(on,QT))./ac.bus(t,VM);
    result.ac_effective_thermal_excess = max([0;max(current_from,current_to)-ac.branch(on,RATE_A)]);
    result.ac_gen_bound_excess = max([0;ac.gen(gon,PG)-finalopts.pmax(gon);finalopts.pmin(gon)-ac.gen(gon,PG); ...
        ac.gen(gon,QG)-finalopts.qmax(gon); finalopts.qmin(gon)-ac.gen(gon,QG)]);
    assert(result.ac_effective_thermal_excess<0.01 && result.ac_gen_bound_excess<0.01,'AC equipment constraint failure');
    evidence = load(fullfile(outdir,'proxy.mat'),'sol');
    result.proxy_max_row_residual = evidence.sol.max_row_residual;
    result.matpower_version = env.matpower_version; result.matlab_version = env.matlab;
fid = fopen(fullfile(outdir,'result.json'),'w','n','UTF-8'); assert(fid>=0);
try, fprintf(fid,'%s\n',jsonencode(result,'PrettyPrint',true)); catch err, fclose(fid); rethrow(err); end
fclose(fid);
fprintf('VERIFIED %s proxy=%.9f AC score=%.9f\n',s.id,result.proxy_objective,result.ac_total_score);
end
