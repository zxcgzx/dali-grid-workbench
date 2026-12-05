function build_combination_results(output)
% Run from app/tools with MATPOWER on the MATLAB path, or set MATPOWER_HOME.
% Solve AC dispatch independently for each compiled combination, choosing the
% permitted zero optional openings. Planned maintenance still takes effect.
root = fileparts(fileparts(mfilename('fullpath')));
if nargin < 1, output = fullfile(root,'data','file16-combination-results.json'); end
addpath(fullfile(root,'reference','file16'));
if exist('runopf','file') ~= 2, addpath(genpath(getenv('MATPOWER_HOME'))); end
assert(exist('runopf','file') == 2 && exist('toggle_softlims','file') == 2);
cfg = bench_config();
catalog = jsondecode(fileread(fullfile(root,'data','file16-benchmark.json')));
raw = dali_read_pasexp(cfg.txtfile);
assert(strcmp(raw.sha256,catalog.source_sha256) && strcmp(raw.sha256,cfg.expected_sha256));
audit = dali_topology_audit(raw,cfg); assert(audit.allpass);
[base,~,meta] = dali_build_case(raw,audit,cfg);
records = {};
for i = 1:numel(catalog.cases)
    task = row(catalog.cases,i);
    if strcmp(task.spec.benchmark.kind,'combination')
        records{end+1} = solve_case(task,base,meta,cfg); %#ok<AGROW>
    end
end
assert(numel(records) == 13);
payload = struct('schema_version','file16-combination-operating.1','source_sha256',raw.sha256, ...
    'units',struct('vm','p.u.','va','rad','pg','MW','qg','Mvar','pf','MW','qf','Mvar','pt','MW','qt','Mvar'), ...
    'cases',{records});
tmp = [tempname(fileparts(output)) '.json'];
fp = fopen(tmp,'w','n','UTF-8'); assert(fp >= 0);
try
    fprintf(fp,'%s\n',jsonencode(payload)); fclose(fp);
catch err
    fclose(fp); delete(tmp); rethrow(err);
end
movefile(tmp,output,'f');
end

function item = row(items,i)
if iscell(items), item = items{i}; else, item = items(i); end
end

function rec = solve_case(task,mpc,meta,cfg)
define_constants;
parents = task.spec.benchmark.source_ids;
business = parents(startsWith(parents,'Q'));
if isempty(business), s = study_case('BASE'); else, s = study_case(business{1}); end
for i = 1:numel(task.spec.delta_pi)
    p = row(task.spec.delta_pi,i);
    assert(strcmp(p.operation,'set'));
    k = str2double(p.entity_id(2:end));
    switch p.field
        case 'PD'
            assert(strcmp(p.entity_id,'B3') && abs(mpc.bus(k,PD)-p.baseline_value)<1e-7);
            mpc.bus(k,PD) = p.value;
        case 'VMAX'
            assert(strcmp(p.entity_id,'B3') && abs(meta.eval_vmax(k)-p.baseline_value)<1e-7);
            mpc.bus(k,VMAX) = p.value; meta.eval_vmax(k) = p.value;
        case 'RATE_A'
            assert(strcmp(p.entity_id,'L235') && abs(meta.rateA_src(k)-p.baseline_value)<1e-7);
            capacity = sqrt(3)*meta.base_kv(meta.f(k))*p.value/1000;
            meta.rateA_src(k) = p.value; meta.rate_MVA_if_A(k) = capacity;
            meta.rate_MVA_literal(k) = p.value; meta.rate_MVA(k) = capacity;
            meta.rate_MVA_opf(k) = capacity;
        case {'PMIN','PMAX','BR_STATUS'}
            % These are enforced by the parent study's configuration below
            % and independently verified against the compiled patches.
        otherwise
            error('Unsupported compiled patch: %s',p.field);
    end
end
if ~isempty(s.renew)
    mpc.gen(s.renew,PG) = s.predispatch; meta.snap_gen_PG(s.renew) = s.predispatch;
end
if ~isempty(s.monitor), s.cap_mw = meta.rate_MVA_if_A(s.monitor)*s.alarm_fraction; end
cfg.study = s;
[pf,info] = dali_run_acpf(mpc,meta,'current combination before dispatch',false,false); assert(info.success);
vpen = cfg.obj.vpen_list(1);
[fixed,limits] = dali_setup_opf(mpc,pf,meta,cfg,vpen,s.outage);
[ac,info] = dali_run_acopf(fixed,limits,cfg,struct(),'fixed topology with planned maintenance'); assert(info.success);
for i = 1:numel(task.spec.delta_pi)
    p = row(task.spec.delta_pi,i); k = str2double(p.entity_id(2:end));
    switch p.field
        case 'PMIN', assert(limits.pmin(k)==p.value);
        case 'PMAX', assert(limits.pmax(k)==p.value);
        case 'BR_STATUS', assert(ac.branch(k,BR_STATUS)==p.value);
        case 'RATE_A'
            % MATPOWER uses external bus numbers on each branch; their
            % positions in the voltage vector must be resolved by BUS_I.
            [found,endpoints] = ismember(ac.branch(k,[F_BUS T_BUS]),ac.bus(:,BUS_I));
            assert(all(found));
            kv = ac.bus(endpoints,BASE_KV);
            rated_mva = sqrt(3)*kv(1)*p.value/1000;
            assert(abs(limits.mpo_nosoft.branch(k,RATE_A)-rated_mva) < 1e-8);
            flow_mva = hypot(ac.branch(k,[PF PT]),ac.branch(k,[QF QT])).';
            current_a = 1000*flow_mva ./ (sqrt(3)*kv.*ac.bus(endpoints,VM));
            assert(all(current_a <= p.value+1e-4),'Branch %d exceeds compiled rating',k);
    end
end
E = dali_eval_ac(ac,meta,cfg,vpen,task.id,limits);
assert(E.n_islands == 1 && max(E.max_mis_MW,E.max_mis_Mvar)<0.01);
assert(isequal(find(ac.branch(:,BR_STATUS)==0),s.outage(:)) || ...
    (all(ac.branch(:,BR_STATUS)==1) && isempty(s.outage)));
on = ac.branch(:,BR_STATUS)>0 & ac.branch(:,RATE_A)>0;
f = meta.f(on); t = meta.t(on);
ifr = hypot(ac.branch(on,PF),ac.branch(on,QF))./ac.bus(f,VM);
ito = hypot(ac.branch(on,PT),ac.branch(on,QT))./ac.bus(t,VM);
thermal = max([0; max(ifr,ito)-ac.branch(on,RATE_A)]);
g = ac.gen(:,GEN_STATUS)>0;
generr = max([0;ac.gen(g,PG)-limits.pmax(g);limits.pmin(g)-ac.gen(g,PG); ...
               ac.gen(g,QG)-limits.qmax(g);limits.qmin(g)-ac.gen(g,QG)]);
assert(thermal<0.01 && generr<0.01);
if ~isempty(s.outage), assert(all(all(abs(ac.branch(s.outage,[PF PT QF QT]))<1e-6))); end
b = struct('id',task.id,'source_sha256',task.spec.data_sha256, ...
    'ac_loss_mw',E.loss_MW,'ac_score',E.J_AC,'ac_voltage_violation_pu',E.sum_v_viol_opf_scope, ...
    'ac_switch_score',0,'spill_score',0,'period_hours',s.period_hours);
if ~isempty(s.renew)
    b.before_pg_mw = pf.gen(s.renew,PG); b.after_pg_mw = ac.gen(s.renew,PG);
    b.renewable_available_mw = sum(s.available); b.renewable_used_mw = sum(b.after_pg_mw);
    b.spill_mwh = (b.renewable_available_mw-b.renewable_used_mw)*s.period_hours;
    b.spill_score = s.spill_weight*b.spill_mwh;
    b.consumption_pct = 100*b.renewable_used_mw/b.renewable_available_mw;
end
if ~isempty(s.monitor)
    b.alarm_rating_mw = meta.rate_MVA_if_A(s.monitor); b.alarm_cap_mw = s.cap_mw;
    b.alarm_before_pct = 100*max(abs(pf.branch(s.monitor,[PF PT])))/b.alarm_rating_mw;
    b.alarm_after_pct = 100*max(abs(ac.branch(s.monitor,[PF PT])))/b.alarm_rating_mw;
    assert(ac.branch(s.monitor,BR_STATUS)==1 && max(abs(ac.branch(s.monitor,[PF PT])))<=s.cap_mw+1e-4);
end
if ~isempty(s.group_fraction)
    b.group_limit_mw = sum(s.installed)*s.group_fraction;
    assert(b.renewable_used_mw <= b.group_limit_mw+1e-4);
end
if ~isempty(s.section_rows)
    b.section_limit_mw = s.section_limit_mw;
    b.section_before_mw = sum(pf.branch(s.section_rows,PF));
    b.section_after_mw = sum(ac.branch(s.section_rows,PF));
    assert(all(ac.branch(s.section_rows,BR_STATUS)==1) && b.section_after_mw<=s.section_limit_mw+1e-4);
end
b.ac_total_score = b.ac_score + b.spill_score + b.ac_switch_score;
rec = struct('id',task.id,'spec_hash',task.compiled.spec_hash,'source_sha256',task.spec.data_sha256, ...
    'calculation',struct('method','fixed_topology_ac_opf','solver','MATPOWER MIPS', ...
    'matpower_version',mpver,'matlab_version',version,'status','feasible', ...
    'islands',E.n_islands,'max_mismatch_mw',E.max_mis_MW,'max_mismatch_mvar',E.max_mis_Mvar, ...
    'thermal_excess_mva_at_1pu',thermal,'gen_bound_excess',generr), ...
    'bus_ids',ac.bus(:,BUS_I),'gen_bus_ids',ac.gen(:,GEN_BUS), ...
    'branch_from',ac.branch(:,F_BUS),'branch_to',ac.branch(:,T_BUS), ...
    'network',struct('pd',ac.bus(:,PD),'qd',ac.bus(:,QD),'gs',ac.bus(:,GS),'bs',ac.bus(:,BS)), ...
    'bounds',struct('vmin',limits.vmin,'vmax',limits.vmax,'pmin',limits.pmin,'pmax',limits.pmax, ...
    'qmin',limits.qmin,'qmax',limits.qmax,'soft_bus_indices',limits.soft_idx-1, ...
    'effective_rate_mva',limits.mpo_nosoft.branch(:,RATE_A)), ...
    'before',snapshot(pf),'after',snapshot(ac),'maintenance',{num2cell(s.outage(:))}, ...
    'optional_open',{{}},'business_metrics',b);
rec.after.objective = b.ac_total_score;
fprintf('COMBINATION %s feasible, loss %.9g MW, mismatch %.3g MW / %.3g Mvar\n', ...
    task.id,E.loss_MW,E.max_mis_MW,E.max_mis_Mvar);
end

function result = snapshot(state)
define_constants;
result = struct('vm',state.bus(:,VM),'va',deg2rad(state.bus(:,VA)), ...
    'pg',state.gen(:,PG),'qg',state.gen(:,QG),'pf',state.branch(:,PF),'qf',state.branch(:,QF), ...
    'pt',state.branch(:,PT),'qt',state.branch(:,QT),'branch_status',state.branch(:,BR_STATUS), ...
    'gen_status',state.gen(:,GEN_STATUS),'loss_mw',sum(state.branch(:,PF)+state.branch(:,PT)), ...
    'objective',NaN);
end
