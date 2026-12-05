from __future__ import annotations
import ast,base64,copy,hashlib,io,json,sys,threading,urllib.request,urllib.error,zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
import engine

# Regression inputs are independent of the current user-facing scenario catalogue.
FIXTURES = [
    {'prompt': '将母线B3的有功负荷提高10%；将机组G1的有功出力上限设置为30MW；保持模型结构不变。采用16个时段，每时段15分钟。'},
    {'prompt': '高温使线路L151热稳定裕度下降，需要收紧容量，幅度尚待确认；保持模型结构不变。'},
    {'prompt': '将母线B3的有功负荷提高10%；从OPF扩展为OTS，允许网状支路开断；每时段最多开断1条支路；全时域最多4次开关动作；增加电压偏移目标。采用16个时段，每时段15分钟。'},
]
from model_backend import build_summary
from server import create_server,validate_result
CHECKS=[]
def check(name,value):
    if not value:raise AssertionError(name)
    CHECKS.append(name);print('PASS '+name,flush=True)
def bad(name,fn):
    try:fn()
    except (ValueError,TypeError,KeyError):CHECKS.append(name);print('PASS '+name,flush=True);return
    raise AssertionError(name)
def patch(oid,f,v,op='set',start=1,end=1,source=''):
    return dict(id='P'+oid+f,entity_id=oid,field=f,value=v,operation=op,direction=None,unit=engine.FIELDS[oid[0]][f],time_from=start,time_to=end,source=source)
case=engine.CASE
check('canonical counts',case['counts']['buses']==905 and case['counts']['generators']==237 and case['counts']['branches']==1000)
check('raw snapshot SHA',hashlib.sha256((ROOT/'data/snapshot905.txt').read_bytes()).hexdigest()==case['sha256'])
check('File16 reference source retained',(ROOT/'reference/file16/run_study.m').is_file())
manifest=json.loads((ROOT/'data/source_manifest.json').read_text(encoding='utf-8'))
check('source snapshot matches unified data',manifest['raw_snapshot']['sha256']==case['sha256'])
check('noncontiguous bus IDs',len(set(b['bus_i'] for b in case['buses']))==905 and max(b['bus_i'] for b in case['buses'])==4588)
check('row branch IDs',all(l['id']=='L'+str(i+1) for i,l in enumerate(case['branches'])))
check('parallel groups preserved',case['counts']['parallel_groups']==67)
check('multi generator buses preserved',case['counts']['multi_gen_buses']==61)
check('bridge candidate counts',case['counts']['bridges']==775 and case['counts']['mesh']==225 and case['counts']['mesh110']==107)
check('quality unchanged',[q['count'] for q in case['quality'][:5]]==[231,2,101,5,248])
check('angle radians',case['angle_unit']=='rad')
check('no fabricated coordinates',case['coordinates']==[])
for scenario in engine.SCENARIOS:
    x=engine.analyze(scenario['prompt']);check(scenario['id']+' level',x['level']==scenario['level']);engine.compile_spec(x)
x=engine.analyze(FIXTURES[1]['prompt']);check('inferred value not assigned',x['delta_pi'][0]['value'] is None and len(x['missing_information'])==1)
x=engine.analyze('持续高温导致输电线路热稳定裕度下降，保持模型结构不变。')
check('scenario inference asks for target line',x['level']=='L-Bas' and any(m['kind']=='target' for m in x['missing_information']) and x['delta_pi']==[])
x=engine.analyze('高温导致输电线路热稳定裕度下降，请扩展为OTS并允许线路开断。')
check('semantic uncertainty preserves structural L-Pro classification',x['level']=='L-Pro' and any(m['kind']=='target' for m in x['missing_information']))
x=engine.analyze('将母线B999999的有功负荷提高10%。');check('unknown kept in questions',any('B999999' in m['question'] for m in x['missing_information']));bad('unknown object rejected at compile',lambda:engine.compile_spec(x))
x=engine.default_spec();x['delta_pi']=[patch('G1','PMAX',float('nan'))];bad('NaN rejected',lambda:engine.normalize(x))
x=engine.default_spec();x['delta_pi']=[patch('G1','PMAX',5),patch('G1','PMAX',7)];bad('overlapping patches rejected',lambda:engine.normalize(x))
x=engine.default_spec();x['delta_pi']=[patch('G1','PMAX',5)];x['delta_pi'][0]['unit']='rad';bad('unit mismatch rejected',lambda:engine.normalize(x))
x=engine.default_spec();x['delta_pi']=[patch('G1','PMIN',3),patch('G1','PMAX',2)];check('combined bounds conflict',any(r['title']=='上下限冲突' for r in engine.validation(x)['rows']))
x=engine.analyze(FIXTURES[0]['prompt']);x['delta_pi'][0]['value']=1.2;check('numeric semantic mismatch blocked',any(r['status']=='block' and '数值回译' in r['title'] for r in engine.validation(x)['rows']))
x=engine.default_spec();bridge=next(l['id'] for l in case['branches'] if l['bridge']);x['delta_pi']=[patch(bridge,'BR_STATUS',0)];check('islanding detected',any(r['title']=='固定开断连通性' and r['status']=='block' for r in engine.validation(x)['rows']))
x=engine.default_spec();x['R']['periods']=16;x['s']['types']=['OPF','OTS','DISPATCH','UC'];comp=engine.compile_spec(x);check('integer variable count',comp['scale']['integer']==14976 and comp['scale']['integer_breakdown']['机组状态 u']==3792)
x['R']['candidate_scope']='all';check('all line states 16000',engine.compile_spec(x)['scale']['integer_breakdown']['线路状态 z']==16000)
x['R']['candidate_scope']='mesh110';check('high voltage mesh line states 1712',engine.compile_spec(x)['scale']['integer_breakdown']['线路状态 z']==1712)
x=engine.default_spec();x['s']['objectives']=[{'kind':'economy','weight':1}];check('missing economy data blocked',any(r['title']=='目标数据待补充' and r['status']=='block' for r in engine.validation(x)['rows']))
x['s']['objectives']=[{'kind':'reliability','weight':1}];check('reliability requires N-1',any(r['title']=='可靠性目标需要N−1安全场景' for r in engine.validation(x)['rows']))
x['s']['security']='N-1';check('N-1 remains a black-box expansion',any(r['title']=='N−1场景构建与校核' and r['status']=='not_run' for r in engine.validation(x)['rows']))
x=engine.default_spec();x['R'].update(rate_zero_policy='unlimited',b_convention='per_end');built=build_summary(case,x);check('AC model structure builds without solver',built['status']=='built' and built['constraints']>8000 and not built['solver_called'])
x['s']['security']='N-1';notrun=build_summary(case,x);check('N-1 model build is not misreported',notrun['status']=='not_run' and not notrun['solver_called'])
check('local optimization function removed',not hasattr(__import__('model_backend'),'solve_linear'))
check('HiGHS not advertised as local solver','HiGHS' not in (ROOT/'views.js').read_text(encoding='utf-8'))
risk_spec=engine.analyze(FIXTURES[2]['prompt']);report=engine.risk_simulation(risk_spec);changed=engine.apply_risk(risk_spec,report,['R1']);check('risk returns protected branches',len(changed['s']['protected_branches'])==775)
bad('old risk fingerprint rejected',lambda:engine.apply_risk({**risk_spec,'R':{**risk_spec['R'],'periods':17}},report,['R1']))
arch=json.loads((ROOT/'data/reference_result.json').read_text(encoding='utf-8'))
archive_scenarios={scenario['id']:scenario for scenario in arch['scenarios']}
archive_states=[period for scenario in arch['scenarios'] for period in scenario['periods']]
check('archive 48 states and supplied dimensions',len(archive_states)==48 and set(archive_scenarios)=={'BASE','B0876','G0192'} and all(len(scenario['periods'])==16 for scenario in arch['scenarios']) and all(len(period['after']['vm'])==905 and len(period['after']['pg'])==235 and len(period['after']['pf'])==1000 and period['before'] is None for period in archive_states))
check('archive separate from single snapshot',arch['schema_version']=='operating-result.2' and arch['origin']=='archive' and arch['series_mode']=='provided_operating_schedule' and not arch['comparison_available'])
check('archive source retained',arch['source']['archive_sha256']=='c9432ae320255871b37a970084546915057870184090c138ddc88779e682e994')
check('archive equivalent generator rows retained',[(row['id'],row['bus']) for row in arch['devices']['generators'][232:]]==[('G233','B314'),('G234','B175'),('G235','B176')])
check('archive independent objective and state anchors',abs(arch['objective']-29136.356776666024)<1e-8 and abs(archive_scenarios['BASE']['periods'][0]['after']['vm'][0]-.9618466052)<1e-10 and abs(archive_scenarios['B0876']['periods'][0]['after']['pg'][233]-711.1105444668)<1e-8 and all(period['after']['pg'][191]==0 for period in archive_scenarios['G0192']['periods']))
check('archive diagnostic feasibility does not imply original voltage or N1 compliance',arch['summary']['states_pass']==48 and arch['summary']['n1_strict_pass_rate']==0 and arch['validation']['original_voltage_limits_pass'] is False)
bad('archive is not silently reinterpreted as an external 237-generator result',lambda:validate_result(arch))

# The import endpoint has a separate 905-result.1 contract. Exercise it with
# genuine 237-generator parameter-result arrays, not the 235-row archive.
parameter_data=json.loads((ROOT/'data/lbas-operating-results.json').read_text(encoding='utf-8'))
parameter_record=next(row for row in parameter_data['cases'] if row['id']=='BAS-LOAD')
external=dict(schema_version='905-result.1',case_id='DALI905',data_sha256=case['sha256'],units=parameter_data['units'],bus_ids=[row['id'] for row in case['buses']],generator_ids=[row['id'] for row in case['generators']],candidate_ids=['L153'],periods=[dict(t=1,before=copy.deepcopy(parameter_record['before']),after=copy.deepcopy(parameter_record['after']),open_branches=['L153'])])
validate_result(external)
check('external result retains complete parameter arrays',external['periods'][0]['after']==parameter_record['after'] and len(external['periods'][0]['after']['pg'])==237)
a=copy.deepcopy(external);a['data_sha256']='wrong';bad('result hash mismatch',lambda:validate_result(a))
a=copy.deepcopy(external);a['periods'][0]['after']['pg']=[1];bad('result dimension mismatch',lambda:validate_result(a))
a=copy.deepcopy(external);a['periods'][0]['open_branches']=['L1001'];bad('result unknown line',lambda:validate_result(a))

# Deliberate contract fixtures check per-event N-1 validation and recomputation.
n1=copy.deepcopy(external)
n1['periods'][0]['n1_after']={'total':999,'strict':999,'emergency':999,'details':[
    {'element':'L876','converged':True,'strict':False,'incremental':True,'emergency':True},
    {'element':'G192','converged':False,'strict':False,'incremental':False,'emergency':False}]}
validate_result(n1)
check('N1 criteria remain separate and summary counts come from events',n1['periods'][0]['n1_after']['total']==2 and n1['periods'][0]['n1_after']['converged']==1 and n1['periods'][0]['n1_after']['strict']==0 and n1['periods'][0]['n1_after']['incremental']==1 and n1['periods'][0]['n1_after']['emergency']==1)
a=copy.deepcopy(n1);a['periods'][0]['n1_after']['details']=[];bad('N1 requires event details',lambda:validate_result(a))
a=copy.deepcopy(n1);a['periods'][0]['n1_after']['details'][1]['element']='L876';bad('N1 duplicate event rejected',lambda:validate_result(a))
a=copy.deepcopy(n1);a['periods'][0]['n1_after']['details'][0]['strict']='false';bad('N1 criterion must be boolean',lambda:validate_result(a))
a=copy.deepcopy(n1);a['periods'][0]['n1_after']['details'][1]['strict']=True;bad('N1 unconverged event cannot pass',lambda:validate_result(a))
evalr=engine.evaluate_cases([{'id':c['id'],'prompt':c['prompt'],'expected_level':c['level']} for c in engine.SCENARIOS]+[{'id':'unlabelled','prompt':FIXTURES[0]['prompt']}]);check('evaluation denominator labelled only',evalr['total']==len(engine.SCENARIOS)+1 and evalr['labelled']==len(engine.SCENARIOS) and all(x['accuracy']==1 for x in evalr['by_level']))
srv=create_server(0);thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start();base=f'http://127.0.0.1:{srv.server_port}'
try:
    token=json.load(urllib.request.urlopen(base+'/api/session'))['token']
    def post(route,body,auth=True):
        req=urllib.request.Request(base+route,data=json.dumps(body).encode(),headers={'Content-Type':'application/json',**({'X-Platform-Token':token} if auth else {})});return json.load(urllib.request.urlopen(req,timeout=120))
    def denied(label,route,body,code,auth=True):
        try:post(route,body,auth)
        except urllib.error.HTTPError as e:check(label,e.code==code);return
        raise AssertionError(label)
    denied('write token protection','/api/compile',{'spec':engine.default_spec()},403,False)
    denied('local solve endpoint disabled','/api/solve',{'spec':engine.default_spec(),'spec_hash':'wrong'},501)
    denied('private proxy denied by default','/api/proxy',{'service':'primary','url':'http://127.0.0.1:1/x','payload':{}},400)
    denied('unknown service rejected','/api/proxy',{'service':'unknown','url':'https://example.invalid','payload':{}},400)
    denied('missing geographic coordinates rejected','/api/coordinates',{'crs':'GCJ02','points':[{'id':'B175','lon':None,'lat':None}]},400)
    coord=post('/api/coordinates',{'crs':'GCJ02','points':[{'id':'B175','lon':100.2,'lat':25.7}]});check('user supplied coordinate import',coord['count']==1)
    pkg=post('/api/model/package',{'spec':engine.default_spec()});raw=base64.b64decode(pkg['content_base64']);z=zipfile.ZipFile(io.BytesIO(raw));check('self contained model package',all(name in z.namelist() for name in ['engine.py','model_backend.py','build.py','data/case905.json','model-spec.json']));ast.parse(z.read('build.py'))
    check('code check endpoint does not execute code',post('/api/code/check',{'source':'raise RuntimeError("not executed")'})['status']=='pass')
finally:srv.shutdown();srv.server_close();thread.join(timeout=3)
print('FINAL passed '+str(len(CHECKS)))
