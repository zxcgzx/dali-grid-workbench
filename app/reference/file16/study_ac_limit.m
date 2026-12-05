function om = study_ac_limit(om,mpopt,args)
% Add separate absolute active-power limits at both terminals while retaining native current limits.
define_constants;
m = om.get_mpc();
[found,il] = ismember(args.row,m.order.branch.status.on);
assert(found,'Monitored branch must remain in service');
m.branch(il,RATE_A) = args.cap_mw;
[~,yf,yt] = makeYbus(m.baseMVA,m.bus,m.branch);
opt = mpoption(mpopt,'opf.flow_lim','2');
fn = @(x) opf_branch_flow_fcn(x,m,yf(il,:),yt(il,:),il,opt);
hs = @(x,lam) opf_branch_flow_hess(x,lam,m,yf(il,:),yt(il,:),il,opt);
om.add_nln_constraint('StudyAbsActiveFlow',2,0,fn,hs,{'Va','Vm'});
end
