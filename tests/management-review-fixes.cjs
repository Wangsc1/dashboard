// Real editor callbacks + simulated rpcd staging, commit and service restart. No device IO.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
  .replace('Root, AppearanceRoot };','Root, AppearanceRoot, DockerSettingsPage, FrpCommonPage, FrpProxyPage, Field, SoftwarePage, PkgRow };')
const checks=String.raw`
const details=load('router-details')
const ok=(data={})=>({body:{result:[0,data]}})
let seq=0
function fixture(){
  unmount();alerts.length=0;confirms.length=0
  const active={id:'mock-'+(++seq),name:'Mock',kind:'openwrt',url:'http://fixture.invalid',username:'root'}
  const state={frpc:{common:{'.type':'conf',server_addr:'demo.invalid',server_port:'7000',tls_enable:'true',token:'old'}},
    dockerd:{globals:{log_level:'warn',data_root:'/data'},proxies:{http_proxy:'http://old.invalid'}}}
  const ops=[],fail={method:''};let staged=null,n=0
  responder=(url,init)=>{
    const [,obj,method,args]=JSON.parse(init.body).params
    if(obj==='session')return ok({ubus_rpc_session:'mock'})
    ops.push({method,args})
    if(method==='list')return ok({frpc:{running:true,enabled:true}})
    if(method==='changes')return ok({changes:staged?[['set']]:[]})
    if(method==='get'){
      const current=staged||state[args.config]
      if(args.section&&!current[args.section])return {body:{result:[4]}}
      return ok({values:args.section?current[args.section]:current})
    }
    if(['add','set','delete'].includes(method)){
      staged??=clone(state[args.config])
      if(method==='add'){
        const name=args.name||'cfg'+(++n);staged[name]={'.name':name,'.type':args.type,...args.values}
      }else if(method==='set')Object.assign(staged[args.section],args.values)
      else for(const key of args.options)delete staged[args.section][key]
    }else if(method==='commit'){state[args.config]=staged;staged=null}
    else if(method==='revert')staged=null
    else assert.equal(method,'init')
    // Lost reply AFTER the command executed.
    return method===fail.method?{throw:'mock timeout'}:ok()
  }
  return {active,state,ops,fail,writes:()=>ops.filter(x=>['add','set','delete','commit','revert','init'].includes(x.method))}
}
const field=(tree,name)=>nodes(tree,app.Field).find(x=>x.props.title===name).props
const save=tree=>button(tree,'保存').props.action()
async function newRule(active){
  const props={active,onDone(){}}
  const tree=render(app.FrpProxyPage,props,true);await flush()
  for(const [k,v] of [['名称','ssh'],['本地端口','22'],['远程端口','8022']])field(tree,k).onChanged(v)
  return ()=>render(app.FrpProxyPage,props)
}
;(async()=>{
  await test('Docker cached first frame: editing only logging never overwrites or deletes newly changed proxies',async()=>{
    const {active,state,writes}=fixture();details.selectDetailsSource(active)
    await details.readDetail(active,'dockerSettings',()=>api.loadDockerSettings(active))
    const current={http_proxy:'http://new.invalid',https_proxy:'https://new.invalid',no_proxy:'*.invalid'}
    state.dockerd.proxies=clone(current)
    const page=()=>render(app.DockerSettingsPage,{active})
    let t=page();assert.equal(field(t,'HTTP').value,'http://old.invalid')
    nodes(t,'Picker')[0].props.onChanged('debug');await flush()
    t=page();assert.equal(nodes(t,'Picker')[0].props.value,'debug')
    await save(t);await flush()
    assert.deepEqual(writes().map(x=>x.method),['set','commit','init'])
    assert.deepEqual(writes()[0].args,{config:'dockerd',section:'globals',values:{log_level:'debug'}})
    assert.deepEqual(state.dockerd.proxies,current)
    t=page();assert.equal(field(t,'HTTP').value,current.http_proxy);assert.equal(button(t,'保存').props.disabled,true)
  })
  await test('Docker same-field conflicts stop before staging, explicit proxy deletion targets only that option',async()=>{
    const {active,state,writes}=fixture(),base=await api.loadDockerSettings(active)
    state.dockerd.globals.log_level='fatal'
    await assert.rejects(api.saveDockerSettings(active,{...base,logLevel:'info'},base),/未提交.*已改变/)
    assert.equal(writes().length,0)
    state.dockerd.proxies.https_proxy='https://other.invalid'
    await api.saveDockerSettings(active,{...base,httpProxy:''},base)
    assert.deepEqual(writes().map(x=>x.method),['delete','commit','init'])
    assert.deepEqual(writes()[0].args.options,['http_proxy'])
    assert.equal(state.dockerd.globals.log_level,'fatal');assert.equal(state.dockerd.proxies.https_proxy,'https://other.invalid')
  })
  await test('FRP port-only save preserves externally changed token, TLS and address even after parent refresh',async()=>{
    const {active,state,writes}=fixture(),props={active,info:await api.loadFrp(active),onDone(){}}
    const t=render(app.FrpCommonPage,props,true);await flush()
    field(t,'服务器端口').onChanged('7200')
    Object.assign(state.frpc.common,{server_addr:'new.invalid',token:'new',tls_enable:'false'})
    props.info=await api.loadFrp(active)
    await save(render(app.FrpCommonPage,props))
    assert.deepEqual(writes()[0].args.values,{server_port:'7200'})
    assert.deepEqual(state.frpc.common,{'.type':'conf',server_addr:'new.invalid',token:'new',tls_enable:'false',server_port:'7200'})
  })
  await test('FRP explicit token changes compare the original, including clear',async()=>{
    const {active,state,writes}=fixture(),base=(await api.loadFrp(active)).common
    state.frpc.common.token='changed-outside'
    await assert.rejects(api.saveFrpCommon(active,{...base,token:''},base),/未提交.*已改变/)
    assert.equal(writes().length,0)
    const fresh=(await api.loadFrp(active)).common
    await api.saveFrpCommon(active,{...fresh,token:''},fresh)
    assert.deepEqual(writes().map(x=>x.method),['delete','commit','init']);assert.ok(!('token' in state.frpc.common))
  })
  for(const phase of ['commit','init'])await test('FRP create: lost '+phase+' reply never replays add, reverts, or reports not committed',async()=>{
    const {active,state,fail,writes}=fixture();fail.method=phase
    const page=await newRule(active),t=page();await save(t);await flush()
    assert.match(alerts.at(-1).title,phase==='commit'?/提交结果未确认/:/已提交.*重启未确认/)
    assert.equal(button(page(),'保存').props.disabled,true)
    await save(t);await save(page());assert.equal(confirms.length,1)
    fail.method='';const fresh=await newRule(active);await save(fresh())
    assert.match(alerts.at(-1).message,/同名/)
    assert.deepEqual(writes().map(x=>x.method),phase==='commit'?['add','commit']:['add','commit','init'])
    assert.equal(Object.values(state.frpc).filter(x=>x.name==='ssh').length,1)
  })
  await test('FRP pre-commit failure reverts this staging only and allows a deliberate retry',async()=>{
    const {active,fail,writes}=fixture();fail.method='add'
    const page=await newRule(active);await save(page());await flush()
    assert.match(alerts.at(-1).title,/未提交/);assert.equal(button(page(),'保存').props.disabled,false)
    fail.method='';await save(page());await save(page())
    assert.deepEqual(writes().map(x=>x.method),['add','revert','add','commit','init'])
  })
  await test('Upgrade selection excludes older, equal, unrecognised and conflicting feed versions',()=>{
    const upgrades=(a,...versions)=>api.upgradablePkgs([{name:'demo',version:a}],versions.map(version=>({name:'demo',version})))
    for(const [a,b] of [['1.9-r9','1.10-r1'],['1.0-r2','1.0-r10'],['1.0-2','1.0-10'],['1:9.1-9','2:1.0-1'],['2026.04.08-r1','2026.10.10-r1']]){
      assert.equal(upgrades(a,b)[0].upgradeTo,b);assert.equal(upgrades(b,a).length,0)
    }
    for(const pair of [['2.0-r1','1.0-r1'],['1','1'],['','2'],['1',''],['1.1','1.02'],['1','2.1_rc1-r1'],['1.0~beta','1.0'],['1','2','3'],['1','git-hash']])assert.equal(upgrades(...pair).length,0,pair.join(' '))
  })
  await test('Available package rows retain installed version; upgrade-all sends only verified upgrades',async()=>{
    const {active}=fixture(),read=details.useRouterDetail,upgrade=api.pkgUpgrade
    const pkg=(name,version,installed)=>({name,version,desc:'',installed})
    const list={installed:[pkg('newer','2',true),pkg('older','1',true)],available:[pkg('newer','1',false),pkg('older','2',false)]}
    let names
    details.useRouterDetail=(_c,key)=>({value:list[key]});api.pkgUpgrade=async(_c,n,all,current)=>{assert.equal(all,true);assert.equal(current()[0].upgradeTo,'2');names=n.map(p=>p.name);return {code:0,out:''}}
    try{
      let t=render(app.SoftwarePage,{active},true);await flush();nodes(t,'Picker')[0].props.onChanged('available')
      t=render(app.SoftwarePage,{active});const row=nodes(t,app.PkgRow)[0]
      assert.equal(row.props.p.version,'2');assert.deepEqual(Array.from(row.props.actions,x=>x.props.title),['卸载'])
      await button(t,'升级全部').props.action();assert.deepEqual(Array.from(names),['older'])
    }finally{details.useRouterDetail=read;api.pkgUpgrade=upgrade;unmount()}
  })
  console.log(count+' management review groups passed')
})().catch(error=>{console.error(error);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
