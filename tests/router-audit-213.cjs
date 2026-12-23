// C1-C10: real page callbacks, parsers and transactions; in-memory transport only.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
  .replace('Root, AppearanceRoot };','Root, AppearanceRoot, DockerPage, ImagePage, ContainerPage, FrpPage, FrpProxyPage, FrpCommonPage, Field, SoftwarePage, PkgRow };')
const checks=String.raw`
const details=load('router-details')
const settle=async()=>{await flush();await flush();await flush()}
const gate=()=>{let open;const wait=new Promise(resolve=>open=resolve);return {wait,open}}
const ok=(data,wait)=>({body:{result:[0,clone(data)]},wait})
const cid='a'.repeat(64), iid='sha256:'+'b'.repeat(64)
let serial=0
function fixture(){
  unmount();confirms.length=alerts.length=calls.length=0;context.confirmResult=true
  const active={id:'audit-'+(++serial),kind:'openwrt',url:'http://mock.invalid',name:'Mock',username:'root'}
  details.selectDetailsSource(active)
  const state={images:[{Id:iid,RepoTags:['demo:1','demo:stable']}],containers:[],info:{Containers:0},version:{Version:'1'},
    inspect:{Id:cid,Name:'/renamed',State:{Status:'running'},HostConfig:{RestartPolicy:{Name:'always'}}},
    installed:[{name:'demo',version:'1'}],available:[{name:'demo',version:'2'}],
    dockerd:{globals:{log_level:'warn'},proxies:{http_proxy:'http://old.invalid'}},
    frpc:{common:{'.type':'conf',server_addr:'demo.invalid',server_port:'7000',tls_enable:'true'},
      rule:{'.type':'conf','.name':'rule',type:'tcp',name:'ssh',local_ip:'127.0.0.1',local_port:'22',remote_port:'8022'}}}
  const ops=[],cmds=[]
  responder=(url,init)=>{
    if(url.endsWith('/cgi-exec')){
      const cmd=decodeURIComponent(init.body).split('package-manager-call ')[1].split('&')[0];cmds.push(cmd)
      if(cmd.startsWith('list-')){
        const key=cmd.slice(5)
        return state[key]?{text:JSON.stringify(state[key]),wait:state[key+'Wait']}:{status:500}
      }
      return {body:{code:0,stdout:'mock output'},responseWait:state.writeWait,throw:state.writeError}
    }
    const [,obj,method,args]=JSON.parse(init.body).params
    if(obj==='session')return ok({ubus_rpc_session:'mock'})
    ops.push({obj,method,args})
    if(obj==='docker.image'&&method==='list')return ok({code:state.imageError?500:200,body:state.images})
    if(obj==='docker.container'&&method==='list')return ok({code:200,body:state.containers})
    if(obj==='docker.container'&&method==='inspect')return ok({code:200,body:state.inspect},state.inspectWait)
    if(obj==='docker.container'&&method==='update')state.inspect.HostConfig.RestartPolicy=args.body.RestartPolicy
    if(obj==='docker')return ok({code:200,body:state[method]})
    if(obj.startsWith('docker.'))return ok({code:204})
    if(obj==='network.interface')return ok({interface:[{interface:'wan',route:state.routes}]})
    if(obj==='luci')return ok({result:state.mounts||[]})
    if(obj==='rc'&&method==='list')return ok({frpc:{running:true,enabled:true}})
    if(obj==='uci'){
      if(method==='changes')return ok({changes:[]})
      const config=state[args.config]
      if(method==='get')return ok({values:args.section?config[args.section]:config})
      if(method==='set')Object.assign(config[args.section],args.values)
      if(method==='commit')return ok({},state.commitWait)
    }
    return ok({})
  }
  const page=(fn,props={})=>()=>render(fn,{active,onDone(){},...props})
  const writes=()=>ops.filter(o=>['remove','stop','update','init','set','commit'].includes(o.method))
  const commands=()=>cmds.filter(x=>!x.startsWith('list-'))
  return {active,state,ops,cmds,page,writes,commands}
}
const openPage=async page=>{page();await settle();page();await settle();return page()}
const field=(tree,title)=>nodes(tree,app.Field).find(n=>n.props.title===title).props
const remove=t=>nodes(t,app.PkgRow)[0].props.actions.find(a=>a.props.title==='卸载')
const container={id:cid,name:'demo'}
;(async()=>{
  await test('C1 stale parent status propagates; both disabled controls reject callbacks',async()=>{
    const {active,state,page,writes}=fixture()
    await details.readDetail(active,'images',()=>api.loadDockerImages(active));state.imageError=true
    const tree=await openPage(page(app.DockerPage));assert.match(text(tree),/引用状态未知/)
    const dest=nodes(tree,'NavigationLink').find(n=>n.props.key===iid).props.destination
    unmount();const child=await openPage(page(dest.type,dest.props));assert.doesNotMatch(text(child),/未使用/)
    for(const label of ['删除','强制删除']){const b=button(child,label);assert.equal(b.props.disabled,true);await b.props.action()}
    assert.equal(confirms.length,0);assert.equal(writes().length,0)
  })
  await test('C1 fresh pair of lists before and after confirmation; changed tags, ID, references or failed checks stop removal',async()=>{
    for(const mode of ['before','gone','tags','newref','replaced','failed','malformed','ok']){
      const {active,state,page,ops,writes}=fixture(),ref={Id:cid,ImageID:iid,Names:['/used']}
      if(mode==='ok'||mode==='replaced')state.containers=[ref]
      const [x]=await api.loadDockerImages(active),view=page(app.ImagePage,{x}),t=await openPage(view)
      const g=gate();context.confirmResult=g.wait;ops.length=0
      if(mode==='before')state.containers=[ref]
      const work=button(t,'强制删除').props.action();await settle()
      assert.equal(confirms.length,mode==='before'?0:1)
      if(mode==='gone')state.images=[]
      if(mode==='tags')state.images[0].RepoTags=['changed']
      if(mode==='newref')state.containers=[ref]
      if(mode==='replaced')state.containers=[{...ref,Id:'c'.repeat(64)}]
      if(mode==='failed')state.imageError=true
      if(mode==='malformed')state.containers=[{Id:cid}]
      if(mode==='ok')state.images[0].RepoTags.reverse()
      g.open(true);await work;await settle()
      assert.equal(ops.filter(o=>o.method==='list').length,mode==='before'?2:4)
      if(mode==='ok'){
        assert.match(confirms[0].message,/demo:stable.*bbbbbbbbbbbb/);assert.match(confirms[0].message,/仍有容器.*used/)
        assert.deepEqual(writes().map(o=>o.args),[{id:iid,query:{force:'true'}}])
      }else{assert.deepEqual(writes(),[]);assert.ok(button(view(),'强制删除').props.disabled);assert.equal(alerts.length,1)}
    }
  })
  await test('C2 details confirm inspected name and short ID; rename during confirmation or stale list swipe cannot write',async()=>{
    for(const mode of ['ok','rename','swipe','left']){
      const {state,page,writes}=fixture();state.containers=[{Id:cid,ImageID:iid,Names:['/demo'],State:'running'}]
      const t=await openPage(mode==='swipe'?page(app.DockerPage):page(app.ContainerPage,{x:container}))
      if(mode==='swipe'){
        const swipe=nodes(t,'NavigationLink').find(n=>n.props.key===cid).props.trailingSwipeActions
        await swipe.actions[0].props.action();assert.equal(confirms.length,0);assert.deepEqual(writes(),[]);continue
      }
      assert.equal(t.props.navigationTitle,'renamed');const g=gate();context.confirmResult=g.wait
      const work=button(t,'强制删除').props.action();await settle()
      assert.match(confirms[0].message,/renamed · aaaaaaaaaaaa/);assert.doesNotMatch(confirms[0].message,/demo/)
      if(mode==='rename')state.inspect.Name='/changed'
      const hold=gate();if(mode==='left')state.inspectWait=hold.wait
      g.open(true);await settle();if(mode==='left')t.props.onDisappear();hold.open();await work
      assert.deepEqual(writes().map(o=>o.args),mode==='ok'?[{id:cid,query:{force:'true'}}]:[])
    }
  })
  await test('C3 lock survives unmount, covers all writes and upgrade preflight, releases on completion and failed checks',async()=>{
    const {active,state,page,commands}=fixture(),view=page(app.SoftwarePage),g=gate()
    const t=await openPage(view);state.writeWait=g.wait;const first=button(t,'更新列表').props.action();await settle()
    t.props.onDisappear();unmount();const again=await openPage(view);await button(again,'更新列表').props.action();await settle()
    assert.match(alerts.at(-1).message,/进行中/);assert.deepEqual(commands(),['update'])
    const p={name:'demo',version:'1',installed:true,upgradeTo:'2'}
    for(const request of [()=>api.pkgInstall(active,['demo']),()=>api.pkgRemove(active,[p],()=>[p]),()=>api.pkgUpgrade(active,[p],false,()=>[p])])await assert.rejects(request(),/进行中/)
    state.writeWait=null;await api.pkgInstall({...active,id:'other',url:'http://other.invalid'},['other']);g.open();await first;await settle()
    const hold=gate();state.availableWait=hold.wait;const upgrade=api.pkgUpgrade(active,[p],false,()=>[p]);await settle()
    await assert.rejects(api.pkgUpdateLists(active),/进行中/);hold.open();await upgrade
    state.installed=null;await assert.rejects(api.pkgUpgrade(active,[p],false,()=>[p]),/未升级/);await api.pkgUpdateLists(active)
    assert.deepEqual(commands(),['update','install other','upgrade demo','update'])
  })
  await test('C4 stale lists, changed or duplicate versions, read failure and navigation block uninstall',async()=>{
    for(const mode of ['stale','different','duplicate','failed','left','ok']){
      const {active,state,commands,page}=fixture(),view=page(app.SoftwarePage)
      if(mode==='stale'){await details.readDetail(active,'installed',()=>api.loadInstalledPkgs(active));state.installed=null}
      const t=await openPage(view)
      if(mode==='stale'){assert.match(text(t),/HTTP 500/);assert.equal(remove(t),undefined);continue}
      const g=gate();context.confirmResult=g.wait;const work=remove(t).props.action();await settle()
      assert.match(confirms.at(-1).message,/卸载 demo 1/)
      if(mode==='different')state.installed[0].version='3'
      if(mode==='duplicate')state.installed.push({name:'demo',version:'1'})
      if(mode==='failed')state.installed=null
      const hold=gate();if(mode==='left')state.installedWait=hold.wait
      g.open(true);await settle();if(mode==='left')t.props.onDisappear();hold.open();await work;await settle()
      assert.deepEqual(commands(),mode==='ok'?['remove demo']:[])
    }
  })
  await test('C5 conflict preserves draft, requires explicit rebase; intervening change cancels policy update',async()=>{
    for(const mode of ['visible','during','missing','ok']){
      const {state,page,writes}=fixture(),view=page(app.ContainerPage,{x:container}),t=await openPage(view)
      nodes(t,'Picker')[0].props.onChanged('no');await settle()
      if(mode==='visible'){
        state.inspect.HostConfig.RestartPolicy.Name='unless-stopped';emitScene('inactive');emitScene('active');await settle()
        const conflict=view();assert.match(text(conflict),/策略已改变/);assert.equal(nodes(conflict,'Picker')[0].props.value,'no')
        assert.ok(button(conflict,'保存').props.disabled);await button(conflict,'保存').props.action();assert.deepEqual(writes(),[])
        button(conflict,'放弃草稿，使用设备策略').props.action();assert.equal(nodes(view(),'Picker')[0].props.value,'unless-stopped');continue
      }
      const g=gate();context.confirmResult=g.wait;const work=button(view(),'保存').props.action();await settle();assert.match(confirms[0].message,/always.*no/)
      if(mode==='during')state.inspect.HostConfig.RestartPolicy.Name='unless-stopped'
      if(mode==='missing')delete state.inspect.HostConfig.RestartPolicy
      g.open(true);await work;await settle();assert.equal(writes().length,mode==='ok'?1:0)
      if(mode==='ok'){assert.equal(writes()[0].args.id,cid);assert.equal(state.inspect.HostConfig.RestartPolicy.Name,'no');assert.equal(nodes((await openPage(view)),'Picker')[0].props.value,'no')}
      else assert.match(alerts.at(-1).message,/重启策略/)
    }
  })
  await test('C6 reject malformed authority, literal, scheme, escape and port before staging; support normal authenticated and IPv6 endpoints',async()=>{
    const {active,ops,writes}=fixture(),base=await api.loadDockerSettings(active);ops.length=0
    for(const field of ['httpProxy','httpsProxy'])for(const url of ['http://proxy.invalid:99999','https://x:0','http://x:','http://x:123abc','http://:80','http:///proxy','http://bad..host','http://x:8:9','http://[::1]:65536','http://[bad]','http://::1','http://1.2.3.999','http://a@b@x','http://a%ZZ@x','http://x\\etc','ftp://x','http://x;bad'])
      await assert.rejects(api.saveDockerSettings(active,{...base,[field]:url},base),/代理地址/)
    assert.deepEqual(ops,[])
    for(const httpProxy of ['http://proxy.invalid:1','https://user:p%40ss@[::1]:65535/','http://127.0.0.1:8080','https://proxy.invalid/path?query=test']){
      const fresh=await api.loadDockerSettings(active);ops.length=0;await api.saveDockerSettings(active,{...fresh,httpProxy},fresh)
      assert.deepEqual(writes().map(o=>o.method),['set','commit','init']);assert.equal(writes()[0].args.values.http_proxy,httpProxy)
    }
  })
  await test('C7 FRP common and rule forms lock inputs including late native callbacks until commit returns',async()=>{
    for(const common of [true,false]){
      const {active,state,page,writes}=fixture(),info=await api.loadFrp(active),g=gate();state.commitWait=g.wait
      const view=common?page(app.FrpCommonPage,{info}):page(app.FrpProxyPage,{initial:info.proxies[0]})
      const title=common?'服务器端口':'远程端口',old=await openPage(view);field(old,title).onChanged('8023')
      const work=button(view(),'保存').props.action();field(old,title).onChanged('8024');await settle()
      assert.equal(writes().at(-1).method,'commit');const locked=view();assert.equal(nodes(locked,'Section')[0].props.disabled,true)
      field(locked,title).onChanged('8025');const control=common?'Toggle':'Picker';nodes(old,control)[0].props.onChanged(common?false:'udp')
      assert.equal(field(view(),title).value,'8023');assert.equal(nodes(view(),control)[0].props.value,common?true:'tcp')
      g.open();await work;assert.deepEqual(writes()[0].args.values,common?{server_port:'8023'}:{remote_port:'8023'})
    }
  })
  await test('C8 operation output changes from previous success to current target, then unconfirmed timeout',async()=>{
    const {state,page,commands}=fixture(),view=page(app.SoftwarePage),t=await openPage(view)
    await button(t,'更新列表').props.action();await settle();assert.match(text(await openPage(view)),/更新软件源列表：成功/)
    const g=gate();state.writeWait=g.wait;state.writeError='mock timeout';const work=remove(view()).props.action();await settle()
    assert.doesNotMatch(text(view()),/成功/);assert.match(text(view()),/卸载 demo 1：结果待核实/)
    g.open();await work;await settle();assert.match(text(view()),/卸载 demo 1：.*结果未确认/);assert.doesNotMatch(text(view()),/成功/)
    assert.deepEqual(commands(),['update','remove demo'])
  })
  await test('C9 missing telemetry is unknown; zero, valid empties, partial and malformed records are distinct',async()=>{
    const {active,state,page}=fixture();state.info={};state.version={};await assert.rejects(api.loadDockerOverview(active),/响应无效/)
    state.info={Containers:0,ContainersRunning:0};const ov=await api.loadDockerOverview(active)
    assert.equal(ov.containers,0);assert.equal(ov.running,0);assert.equal(ov.memTotal,undefined);assert.equal(ov.threads,undefined)
    const tree=await openPage(page(app.DockerPage));assert.match(text(tree),/总内存\s*—/);assert.doesNotMatch(text(tree),/0.00 GiB|undefined/)
    for(const [panel,good,bad] of [['routes',{target:'0.0.0.0',mask:0,metric:0},{metric:1}],['mounts',{mount:'/overlay',avail:0},{size:1}]]){
      state[panel]=[];assert.equal((await api.loadWrtPanel(active,panel)).length,0)
      state[panel]=[bad];await assert.rejects(api.loadWrtPanel(active,panel),/有效数据/)
      state[panel]=[bad,good];const rows=await api.loadWrtPanel(active,panel);assert.equal(rows.length,2);assert.match(rows[0].value,/0/);assert.match(rows[1].title,/不完整/)
    }
  })
  await test('C10 stop warning matches the sole stop action',async()=>{
    const {page,writes}=fixture();const t=await openPage(page(app.FrpPage));button(t,'停止').props.action();await settle()
    assert.match(confirms[0].message,/持续不可用.*再次启动/);assert.doesNotMatch(confirms[0].message,/短暂/)
    assert.deepEqual(writes().map(o=>o.args),[{name:'frpc',action:'stop'}])
  })
  unmount();assert.equal(intervals.size,0);assert.equal(sceneListeners.size,0)
  console.log(count+' router audit groups passed (mocked only)')
})().catch(err=>{console.error(err);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
