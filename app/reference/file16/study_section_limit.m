function om = study_section_limit(om,mpopt,s)
% One directional upper bound on the sum of from-terminal AC active powers.
define_constants;
m = om.get_mpc();
[found,il] = ismember(s.section_rows,m.order.branch.status.on);
assert(all(found),'Both benchmark section branches must be online.');
m.branch(il,RATE_A) = 0; % Evaluate individual signed flows without subtracting ratings.
[~,yf,yt] = makeYbus(m.baseMVA,m.bus,m.branch);
opt = mpoption(mpopt,'opf.flow_lim','P');
both = @(x) opf_branch_flow_fcn(x,m,yf(il,:),yt(il,:),il,opt);
weights = [ones(numel(il),1);zeros(numel(il),1)];
fun = @(x) group_flow(x,both,weights,s.section_limit_mw/m.baseMVA);
hess = @(x,lam) opf_branch_flow_hess(x,weights*lam,m,yf(il,:),yt(il,:),il,opt);
om.add_nln_constraint('StudyDirectionalSection',1,0,fun,hess,{'Va','Vm'});
end

function [value,jac] = group_flow(x,both,weights,upper)
if nargout > 1
    [flows,derivatives] = both(x);
    jac = weights' * derivatives;
else
    flows = both(x);
end
value = weights' * flows - upper;
end
