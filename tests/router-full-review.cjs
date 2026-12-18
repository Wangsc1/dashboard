// Real components, parsers and write paths. No external IO: reuse run.cjs's in-memory bindings.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
  .replace('Root, AppearanceRoot };','Root, AppearanceRoot, FrpPage, FrpProxyPage, Field, DockerPage, DockerSettingsPage, ContainerPage, WrtInterfacesPage, WrtLeasesPage, SoftwarePage, PkgRow };')
const checks=String.raw`
const details=load('router-details'),luci=load('luci-menu')
const ok=(data={})=>({body:{result:[0,data]}})
const gate=()=>{let release;const promise=new Promise(resolve=>release=resolve);return {promise,release}}
const settle=async()=>{await flush();await flush();await flush()}
const field=(tree,name)=>nodes(tree,app.Field).find(x=>x.props.title===name).props
const rule=(id,name,port)=>({'.name':id,'.type':'conf',name,type:'tcp',local_ip:'10.0.0.1',local_port:'22',remote_port:port,hidden_option:'preserve'})
const pkg=(version,name='demo')=>({name,version,description:'fixture','file-size':12})
let serial=0
function fixture(){
  unmount();calls.length=alerts.length=confirms.length=0;context.confirmResult=true
  const active={id:'review-'+(++serial),kind:'openwrt',url:'http://mock.invalid',name:'Mock',username:'root'}
  details.selectDetailsSource(active)
  const id='a'.repeat(64),state={
    frpc:{c1:rule('c1','ssh','8022'),c2:rule('c2','https','8443')},rc:{frpc:{running:true,enabled:true}},
    dockerd:{globals:{log_level:'warn'},proxies:{http_proxy:'http://old.invalid'}},
    installed:[pkg('1')],available:[pkg('2')],leases:{dhcp_leases:[]},interfaces:{interface:[]},
    containers:[{Id:id,Names:['/demo'],State:'paused'}],inspect:{Id:id,Name:'/demo',State:{Status:'paused'}}
  }
  const ops=[],cmds=[]
  responder=(url,init)=>{
    if(url.endsWith('/cgi-exec')){
      const cmd=decodeURIComponent(init.body).split('package-manager-call ')[1].split('&')[0];cmds.push(cmd)
      if(cmd.startsWith('list-')){
        const key=cmd.slice(5)
        return state[key]?{text:JSON.stringify(state[key]),wait:state[key+'Wait']}:{status:500}
      }
      return {body:{code:0}}
    }
    const [sid,obj,method,args]=JSON.parse(init.body).params
    if(obj==='session')return ok({ubus_rpc_session:'fixture-session'})
    ops.push({sid,obj,method,args})
    if(obj==='network.interface')return ok(state.interfaces)
    if(obj==='luci-rpc')return ok(state.leases)
    if(obj==='docker.container'){
      if(method==='inspect')return ok({code:200,body:state.inspect})
      if(method==='list')return ok({code:200,body:state.containers})
      return ok({code:204})
    }
    if(obj==='docker.image')return ok({code:200,body:[]})
    if(obj==='docker')return ok({code:200,body:{}})
    if(obj==='rc'&&method==='list')return ok(state.rc)
    if(obj==='uci'){
      if(method==='get')return ok({values:state[args.config]})
      if(method==='changes')return ok({changes:[]})
      if(method==='set')Object.assign(state[args.config][args.section],args.values)
      if(method==='delete')delete state[args.config][args.section]
    }
    return ok()
  }
  const draw=(Page,props={})=>render(Page,{active,version:0,...props})
  const writes=()=>ops.filter(o=>['set','add','delete','commit','init','revert'].includes(o.method))
  const commands=()=>cmds.filter(x=>!x.startsWith('list-'))
  return {active,id,state,draw,ops,writes,cmds,commands}
}
;(async()=>{
  await test('02 editing a pinned section rejects external port changes even when parent props refresh; renames check other rules',async()=>{
    for(const mode of ['changed','duplicate','rename','port']){
      const {active,state,draw,ops,writes}=fixture()
      let initial=(await api.loadFrp(active)).proxies[0]
      const page=()=>draw(app.FrpProxyPage,{initial,onDone(){}})
      const t=page();await settle()
      if(mode==='port')field(t,'远程端口').onChanged('8023')
      else field(t,'名称').onChanged(mode==='duplicate'?'https':'new')
      if(mode==='changed'){
        state.frpc.c1.remote_port='9022'
        initial=(await api.loadFrp(active)).proxies[0]
      }
      ops.length=0;await button(page(),'保存').props.action();await settle()
      assert.deepEqual(ops.slice(0,2).map(o=>o.method),['changes','get'])
      assert.ok(ops.every(o=>o.sid==='fixture-session'))
      if(mode==='changed'||mode==='duplicate'){
        assert.equal(writes().length,0);assert.match(alerts.at(-1).message,mode==='changed'?/已改变/:/同名/)
        if(mode==='changed')assert.equal(state.frpc.c1.remote_port,'9022')
      }else{
        assert.deepEqual(writes().map(o=>o.method),['set','commit','init'])
        assert.deepEqual(writes()[0].args.values,mode==='rename'?{name:'new'}:{remote_port:'8023'})
      }
    }
  })
  await test('02 delete checks the whole section, not just displayed fields or ID',async()=>{
    for(const mode of ['reused','hidden','missing','ok']){
      const {state,draw,ops,writes}=fixture()
      draw(app.FrpPage);await settle()
      const del=nodes(draw(app.FrpPage),'NavigationLink').find(n=>n.props.key==='c1').props.trailingSwipeActions.actions[0]
      if(mode==='reused')state.frpc.c1=rule('c1','other','9022')
      if(mode==='hidden')state.frpc.c1.hidden_option='changed'
      if(mode==='missing')delete state.frpc.c1
      ops.length=0;await del.props.action();await settle()
      assert.deepEqual(ops.slice(0,2).map(o=>o.method),['changes','get'])
      if(mode==='ok'){assert.deepEqual(writes().map(o=>o.method),['delete','commit','init']);assert.equal(writes()[0].args.section,'c1')}
      else {assert.equal(writes().length,0);assert.match(alerts.at(-1).message,/已改变/)}
    }
  })
  await test('30 malformed literals never reach staging; valid IPv4, IPv6, IPv4-tail and domain names work',async()=>{
    const {active,ops,writes}=fixture()
    for(const addr of ['2001:::1','1::2::3','1:2:3:4:5:6:7:8::','1:2:3','1:2:3:4:5:6:7:fffff','::ffff:192.0.2.999','300.0.0.1','10.2.3','x..invalid','-demo.invalid']){
      await assert.rejects(api.saveFrpCommon(active,{addr,port:'7000',tls:false}),/地址无效/)
      await assert.rejects(api.saveFrpProxy(active,{...stateRule(),local_ip:addr}),/本地 IP 无效/)
    }
    function stateRule(){return {name:'extra',type:'tcp',local_port:'80',remote_port:'9000'}}
    assert.equal(ops.length,0)
    for(const local_ip of ['::','::1','2001:db8::1','1:2:3:4:5:6:7:8','::ffff:192.0.2.1','192.0.2.1','demo-1.example.invalid']){
      ops.length=0;await api.saveFrpProxy(active,{...stateRule(),local_ip})
      assert.deepEqual(writes().map(o=>o.method),['add','commit','init'])
    }
  })
  await test('05 cached proposal disappears while confirmation is open; old callback cannot upgrade',async()=>{
    const {active,state,draw,commands}=fixture()
    await details.readDetail(active,'installed',()=>api.loadInstalledPkgs(active))
    await details.readDetail(active,'available',()=>api.loadAvailablePkgs(active,true))
    const pending=gate(),confirm=gate();state.installed=[pkg('3')];state.installedWait=pending.promise
    const page=()=>draw(app.SoftwarePage)
    nodes(page(),'Picker')[0].props.onChanged('updates');await settle()
    context.confirmResult=confirm.promise
    const action=nodes(page(),app.PkgRow)[0].props.actions[0].props.action();await settle()
    assert.match(confirms.at(-1).message,/1 → 2/)
    pending.release();await settle();assert.equal(nodes(page(),app.PkgRow).length,0)
    confirm.release(true);await action;await settle();assert.deepEqual(commands(),[]);assert.match(alerts.at(-1).message,/重新确认/)
  })
  await test('05 re-read exact versions and batch membership after confirmation, stop on failure or leaving while checking',async()=>{
    for(const mode of ['installed','available','added','removed','failure','left','batch-ok','single-ok']){
      const {state,draw,cmds,commands}=fixture(),page=()=>draw(app.SoftwarePage)
      if(mode==='removed'||mode==='batch-ok'){state.installed.push(pkg('1','z'));state.available.push(pkg('2','z'))}
      page();await settle();nodes(page(),'Picker')[0].props.onChanged('updates')
      const t=page(),single=['available','installed','single-ok'].includes(mode)
      const trigger=single?nodes(t,app.PkgRow)[0].props.actions[0]:button(t,'升级全部')
      const check=gate();cmds.length=0
      if(mode==='installed')state.installed=[pkg('0')]
      if(mode==='available')state.available=[pkg('9')]
      if(mode==='added'){state.installed.push(pkg('1','extra'));state.available.push(pkg('2','extra'))}
      if(mode==='removed')state.available.pop()
      if(mode==='failure')state.available=null
      if(mode==='left')state.availableWait=check.promise
      const work=trigger.props.action();await settle()
      if(mode==='left'){t.props.onDisappear();check.release()}
      await work;await settle()
      assert.deepEqual(cmds.slice(0,2).sort(),['list-available','list-installed'])
      if(mode==='batch-ok'||mode==='single-ok')assert.deepEqual(commands(),[mode==='batch-ok'?'upgrade demo z':'upgrade demo'])
      else {assert.deepEqual(commands(),[]);if(mode!=='left')assert.match(alerts.at(-1).message,/重新确认/)}
    }
  })
  await test('05 failed refresh with warm lists offers no cached upgrades',async()=>{
    for(const key of ['installed','available']){
      const {active,state,draw}=fixture()
      await details.readDetail(active,'installed',()=>api.loadInstalledPkgs(active))
      await details.readDetail(active,'available',()=>api.loadAvailablePkgs(active,true))
      state[key]=null;draw(app.SoftwarePage);await settle()
      const t=draw(app.SoftwarePage);assert.match(text(t),/HTTP 500/);assert.doesNotMatch(text(t),/升级全部/)
      nodes(t,'Picker')[0].props.onChanged('available');assert.ok(!nodes(draw(app.SoftwarePage),app.PkgRow).some(r=>r.props.actions.some(a=>a.props.title==='升级')))
    }
  })
  await test('34 multiple feed versions produce one install row with no promise of the selected version',async()=>{
    const {state,draw,commands}=fixture();state.installed=[];state.available=[pkg('2'),pkg('9'),pkg('9')]
    draw(app.SoftwarePage);await settle();nodes(draw(app.SoftwarePage),'Picker')[0].props.onChanged('available')
    const rows=nodes(draw(app.SoftwarePage),app.PkgRow);assert.equal(rows.length,1)
    assert.match(text(app.PkgRow(rows[0].props)),/包管理器决定/)
    await rows[0].props.actions[0].props.action();assert.match(confirms.at(-1).message,/实际版本由包管理器决定/)
    assert.deepEqual(commands(),['install demo'])
  })
  await test('31 missing interface/lease arrays and service flags are not empty or stopped; stale leases are labelled',async()=>{
    const {active,state,draw}=fixture()
    assert.equal((await api.loadWrtInterfaces(active)).length,0);assert.equal((await api.loadWrtLeases(active)).length,0)
    state.interfaces={};state.leases={};state.rc={}
    await assert.rejects(api.loadWrtInterfaces(active),/无效/);await assert.rejects(api.loadWrtLeases(active),/无效/)
    draw(app.FrpPage);await settle();const t=draw(app.FrpPage)
    assert.match(text(t),/响应无效/);assert.doesNotMatch(text(t),/已停止|启动|重启/);unmount()
    state.leases={dhcp_leases:[{hostname:'lease-demo',ipaddr:'192.0.2.1'}]}
    draw(app.WrtLeasesPage);await settle();assert.doesNotMatch(text(draw(app.WrtLeasesPage)),/台设备在线|实时/)
    state.leases={};[...intervals.values()].find(x=>x.ms===10000).fn();await settle()
    const stale=text(draw(app.WrtLeasesPage));assert.match(stale,/上次读取 1 条/);assert.match(stale,/lease-demo/);assert.doesNotMatch(stale,/实时/)
  })
  await test('31 + 32 unknown containers have no swipe or destructive controls; paused list and detail both unpause',async()=>{
    const {id,state,draw,ops}=fixture()
    state.containers.push({Id:'b'.repeat(64),Names:['/unknown']},{Id:'c'.repeat(64),State:'running'},{Id:'d'.repeat(64),State:'exited'})
    draw(app.DockerPage);await settle();const tree=draw(app.DockerPage)
    const swipe=k=>nodes(tree,'NavigationLink').find(n=>n.props.key===k.repeat(64)).props.trailingSwipeActions
    assert.equal(swipe('b'),undefined);assert.equal(swipe('c').actions[0].props.title,'停止');assert.equal(swipe('d').actions[0].props.title,'启动')
    const resume=swipe('a').actions[0];assert.equal(resume.props.title,'恢复');await resume.props.action();await settle();unmount()
    const detail=()=>draw(app.ContainerPage,{x:{id,name:'demo'}})
    detail();await settle();await button(detail(),'恢复').props.action();await settle()
    assert.deepEqual(ops.filter(o=>o.obj==='docker.container'&&!['inspect','list'].includes(o.method)).map(o=>o.method),['unpause','unpause'])
    state.inspect={};emitScene('inactive');emitScene('active');await settle()
    assert.doesNotMatch(text(detail()),/强制删除|强制结束|暂停|恢复/);assert.match(text(detail()),/无效/)
  })
  await test('41 undo a first-frame Docker edit and re-edit from the new device value',async()=>{
    const {active,state,draw,writes}=fixture(),page=()=>draw(app.DockerSettingsPage)
    await details.readDetail(active,'dockerSettings',()=>api.loadDockerSettings(active))
    state.dockerd.proxies.http_proxy='http://current.invalid'
    field(page(),'HTTP').onChanged('http://edited.invalid');await settle()
    assert.equal(field(page(),'HTTP').value,'http://edited.invalid');field(page(),'HTTP').onChanged('http://old.invalid')
    const t=page();assert.equal(field(t,'HTTP').value,'http://current.invalid');assert.equal(button(t,'保存').props.disabled,true)
    field(t,'HTTP').onChanged('http://final.invalid');await button(page(),'保存').props.action();await settle()
    assert.deepEqual(writes()[0].args.values,{http_proxy:'http://final.invalid'})
  })
  const leaf=(title,order=10,extra={})=>({title,order,satisfied:true,action:{type:'view'},...extra})
  const folder=(children,order=10)=>leaf('Folder',order,{action:{type:'firstchild'},children})
  const menu=sections=>({children:{admin:folder(sections)}})
  await test('33 + 42 effective descendants and first usable native aliases, preserving server order',async()=>{
    const {active,draw}=fixture()
    const nested=folder({sub:folder({ro:leaf('RO',1,{readonly:true})}),skip:leaf('Skip',2,{firstchild_ineligible:true}),off:leaf('Off',3,{satisfied:false})},1)
    const sections={services:folder({docker:nested,frpc:leaf('FRP',2),dockerman:leaf('Docker',3),'dockerman-js':leaf('Again',4)},1),
      network:folder({network:leaf('N',2),interfaces:leaf('I',1)},2),system:folder({opkg:leaf('O',1),software:leaf('S',2)},3),
      status:folder({overview:leaf('Overview',1),leases:leaf('Leases',2),clients:leaf('Clients',3)},4)}
    const parsed=luci.parseLuCIMenu(menu(sections));assert.equal(parsed[0].items[0].readonly,true)
    nested.children.sub.children.writable=leaf('OK');assert.equal(luci.parseLuCIMenu(menu(sections))[0].items[0].readonly,false)
    await details.readDetail(active,'luciMenu',async()=>parsed)
    const t=draw(app.SettingsPage,{onChanged(){}})
    assert.deepEqual(nodes(t,'NavigationLink').filter(n=>n.props.destination.props.active).map(n=>n.props.key),['services/frpc','services/dockerman','network/interfaces','system/opkg','status/overview','status/leases'])
    unmount()
  })
  await test('43 malformed cached menu invalidates the login for retry, empty trees do not, denied menus stay empty',async()=>{
    const active=api.saveController({host:'menu.invalid',name:'menu',port:80,https:false,username:'root',plugin:'nikki',auto:true,cport:9090},'','')
    const old=context.fetch;let tree=menu({}),status=200,logins=0
    const read=()=>luci.loadLuCIMenu(active,()=>true)
    context.fetch=async url=>{
      if(url.endsWith('/cgi-bin/luci/')){logins++;return {status:302,cookies:[{name:'sysauth_http',value:'a'.repeat(32)}]}}
      assert.ok(url.endsWith('/admin/menu'));return {ok:status===200,status,text:async()=>JSON.stringify(tree)}
    }
    try{
      assert.equal((await read()).length,0);await read();assert.equal(logins,1)
      tree={children:{admin:{children:[]}}};await assert.rejects(read(),/菜单读取失败/)
      tree=menu({});await read();assert.equal(logins,2)
      tree.children.admin.satisfied=false;assert.equal((await read()).length,0);tree=menu({});await read();assert.equal(logins,3)
      status=403;assert.equal((await read()).length,0)
    }finally{context.fetch=old}
  })
  unmount();assert.equal(intervals.size,0);assert.equal(sceneListeners.size,0)
  console.log(count+' router review groups passed (mocked only)')
})().catch(error=>{console.error(error);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
