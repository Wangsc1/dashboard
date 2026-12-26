const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const luci=load('luci-menu'),details=load('router-details')
const save=(name,https=false)=>api.saveController({host:name+'.invalid',name,port:https?443:80,username:'root',https,plugin:'nikki',auto:true,cport:9090},'mock+only&pass','')
const first=save('first'),second=save('second',true),originalFetch=context.fetch
const leaf=(title,order=100,extra={})=>({title,order,satisfied:true,action:{type:'view'},...extra})
const folder=(title,order,children)=>leaf(title,order,{action:{type:'firstchild'},children})
const menu=sections=>({children:{admin:folder('Administration',10,sections)}})
const tree=()=>menu({
 network:folder('Network',50,{network:leaf('Interfaces',10),wireless:leaf('Wireless',20),diagnostics:leaf('Diagnostics',30)}),
 services:folder('Services',40,{nikki:folder('Nikki',1000,{config:leaf('App Config')}),frpc:leaf('frp Client',70),dockerman:leaf('Dockerman JS','60'),addon:leaf('Custom Service',90),hidden:leaf('Not installed',80,{satisfied:false}),empty:folder('Empty',80,{x:leaf('Hidden',1,{firstchild_ineligible:true})})}),
 logout:leaf('Log out',999),status:folder('Status',10,{overview:leaf('Overview',1),logs:leaf('System Log',2,{action:{type:'alias',path:'admin/status/logs/syslog'}})}),
 system:folder('System',20,{'package-manager':leaf('Software',30),system:leaf('System',10),reboot:leaf('Reboot',99)})
})
const gate=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release}}
const token='a'.repeat(32),requests=[],opened=[]
let menus=tree(),deny=false,hold=null,invalid=false
const fetchMock=async(url,init)=>{
 if(url.endsWith('/ubus'))return originalFetch(url,init)
 requests.push({url,init});const isSSL=url.startsWith('https:'),sid=isSSL?'sysauth_https':'sysauth_http'
 const res=(value,status=200)=>({status,ok:status===200,headers:{get:()=>null},text:async()=>value})
 if(url.endsWith('/cgi-bin/luci/')){
  if(deny)return res('PRIVATE',403)
  const r=res('',302);if(isSSL)r.headers.get=()=>sid+'='+token+'; path=/cgi-bin/luci; HttpOnly';else r.cookies=[{name:sid,value:token}];return r
 }
 if(url.endsWith('/admin/menu')){const body=JSON.stringify(menus);if(hold)await hold.promise;return res(invalid?'<html>login</html>':body)}
 if(url.endsWith('/admin/translations/zh-cn'))return res('window.TR={"d35f30e8":"自定义服务",};')
 throw Error('unexpected network URL')
}
  const fixture={
   'session.login':{ubus_rpc_session:'fixture-session'},'system.board':{hostname:'test-router',release:{description:'Demo 1.0'},kernel:'6.12'},
   'system.info':{uptime:12345,load:[65536,0,131072],memory:{total:1048576}},
   'network.interface.dump':{interface:[{interface:'wan',route:[{target:'0.0.0.0',mask:0,nexthop:'192.0.2.1',metric:20}]}]},
   'network.wireless.status':{radio0:{up:true,config:{channel:36,band:'5g'},interfaces:[{config:{ssid:'wifi-test',key:'PRIVATE'}}]}},
   'rc.list':{example:{enabled:true,running:false}},'luci.getMountPoints':{result:[{mount:'/overlay',device:'/dev/test',size:32768,avail:16384}]},
   'uci.get':{values:{cfg1:{'.type':'system',hostname:'unit-test',zonename:'Asia/Shanghai',secret:'PRIVATE'}}}
  }
const draw=(active=first)=>render(app.SettingsPage,{active,onChanged(){}})
const section=(t,name)=>nodes(t,'Section').find(n=>text(n.props.header)===name)
function menuSections(t){
 const [controller,...groups]=nodes(t,'Section')
 assert.match(text(controller.props.header),/OpenWrt/)
 assert.ok(!groups.some(g=>text(g.props.header)==='卡片设置'))
 return groups
}
const headers=t=>menuSections(t).map(n=>text(n.props.header))
const settle=async()=>{for(let i=0;i<5;i++)await flush()}
;(async()=>{
 const incomplete=()=>{console.error('incomplete after '+count);process.exitCode=1};process.once('beforeExit',incomplete)
 context.fetch=fetchMock;context.Safari.present=async url=>opened.push(url)
 details.prefetchRouterDetails=c=>{details.selectDetailsSource(c);return details.observeDetailsPhase()}
 await test('LuCI 同源登录和动态四组，按网页过滤权限、空目录和未安装程序，支持中文目录',async()=>{
  const initial=draw();await settle();assert.equal(requests.length,0);initial.props.onAppear();await settle();const t=draw()
  assert.deepEqual(headers(t),['状态','系统','服务','网络']);assert.equal(requests.length,3)
  const [login,read,translations]=requests
  assert.ok(login.init.body.includes('luci_password=mock%2Bonly%26pass'));assert.equal(login.init.method,'POST');assert.equal(read.init.headers.Cookie,'sysauth_http='+token);assert.ok(!translations.init.headers.Cookie)
  for(const r of requests){assert.equal(await r.init.handleRedirect({url:'https://third.invalid'}),null);assert.ok(r.url.startsWith(first.url+'/cgi-bin/luci/'));assert.ok(!r.url.includes(token)&&!r.url.includes('pass'))}
  assert.ok(!JSON.stringify([...store]).includes(token));assert.ok(!pref.exportLogs().includes('mock+only'))
  const services=section(t,'服务');assert.ok(!text(services).includes('自定义服务'));assert.ok(!text(t).includes('Not installed')&&!text(t).includes('Empty'))
  assert.deepEqual(services.props.children.map(n=>n.props.key),['services/dockerman','services/frpc','services/nikki'])
  for(const [name,labels] of [['状态',['概览','在线设备']],['系统',['系统','软件管理']],['服务',['Docker 管理','FRP 管理','Nikki']],['网络',['网络接口','无线']]]){
   const group=section(t,name);for(const label of labels)assert.ok(text(group).includes(label),label)
  }
  assert.deepEqual(nodes(t,'NavigationLink').filter(n=>n.props.destination.props.active).map(n=>n.props.destination.type.name),['WrtPanelPage','WrtLeasesPage','WrtPanelPage','SoftwarePage','DockerPage','FrpPage','WrtInterfacesPage','WrtPanelPage'])
 })
 await test('动态菜单只提供原生导航，不生成网页 URL、长按网页菜单或未适配项动作',async()=>{
  const t=draw(),groups=menuSections(t)
  for(const g of groups){
   assert.ok(nodes(g,'Button').every(n=>n.props.key==='services/nikki'));assert.ok(nodes(g,'NavigationLink').every(n=>!n.props.contextMenu))
   assert.ok(!nodes(g,'Image').some(n=>n.props.systemName==='arrow.up.right'))
  }
  for(const name of ['系统日志','重启','自定义服务','网络诊断','未支持'])assert.ok(!text(t).includes(name),name)
  assert.equal(luci.luciPageURL,undefined);assert.equal(opened.length,0);assert.equal(openedURLs.length,0)
  const src=fs.readFileSync(__dirname+'/../index.tsx','utf8');assert.ok(!/Safari\.|WebView|在 LuCI 中打开/.test(src.slice(src.indexOf('const panelRoutes:'),src.indexOf('type RootTab'))))
  await assert.rejects(luci.loadLuCIMenu({...first,url:'https://user@other.invalid'},()=>true))
  const evil=menu({services:folder('Services',10,{'../evil':leaf('unsafe'),'a?b':leaf('query'),ok:leaf('safe')})})
  assert.deepEqual(Array.from(luci.parseLuCIMenu(evil)[0].items,x=>x.key),['ok'])
 })
 await test('所有分类随刷新增删；没有服务时隐藏分组，只读项不打开原生写入页',async()=>{
  menus=menu({services:folder('Services',1,{dockerman:leaf('Dockerman JS',50,{readonly:true}),extra:leaf('Extra',5)}),network:folder('Network',2,{vpn:leaf('VPN')})})
  await draw().props.refreshable();const t=draw();assert.deepEqual(headers(t),[])
  assert.ok(!text(t).includes('Extra')&&!text(t).includes('FRP 管理')&&!text(t).includes('未支持'))
  menus=menu({status:folder('Status',1,{custom:leaf('状态附加项'),routes:leaf('接口路由')}),services:folder('Services',10,{}),system:folder('System',20,{cron:leaf('计划任务'),startup:leaf('启动项')})});await draw().props.refreshable()
  assert.deepEqual(headers(draw()),['状态','系统']);assert.ok(!text(draw()).includes('Docker 管理'));assert.ok(!text(draw()).includes('状态附加项'));assert.ok(text(draw()).includes('接口路由')&&text(draw()).includes('启动项'))
 })
 await test('切换控制器后拒绝旧菜单和旧刷新，HTTPS Cookie 匹配，退后台暂停',async()=>{
  const old=draw().props.refreshable,n=opened.length;hold=gate();const task=draw().props.refreshable();await settle()
  const g=hold;hold=null;menus=menu({network:folder('Network',2,{wireless:leaf('新设备菜单')})});draw(second);await settle();g.release();await task;await settle();await old()
  assert.equal(opened.length,n);const t=draw(second);assert.ok(text(t).includes('新设备菜单'));assert.ok(!text(t).includes('接口路由'));assert.ok(requests.some(r=>r.url.startsWith(second.url)&&r.init.headers.Cookie==='sysauth_https='+token))
  emitScene('background');const before=requests.length;await t.props.refreshable();assert.equal(requests.length,before);emitScene('active');await settle();assert.ok(requests.length>before)
  t.props.onDisappear();const last=requests.length;await t.props.refreshable();assert.equal(requests.length,last);assert.equal(opened.length,n);unmount()
 })
 await test('同源快速返回接管已有读取，菜单刷新不发管理命令',async()=>{
  menus=tree();const firstTree=draw();await settle();hold=gate();firstTree.props.onAppear();await settle();const start=requests.length
  firstTree.props.onDisappear();firstTree.props.onAppear();await settle();assert.equal(requests.length,start)
  hold.release();hold=null;await settle();assert.ok(text(draw()).includes('Nikki'));assert.ok(!text(draw()).includes('菜单读取失败'))
  assert.ok(requests.every(({url,init})=>init.method==='POST'?url.endsWith('/cgi-bin/luci/'):url.endsWith('/admin/menu')||url.endsWith('/admin/translations/zh-cn')))
  unmount()
 })
 await test('从主页面板设置点 Nikki 直接切换根部更多标签，不打开子页，权限与来源不匹配时隐藏',async()=>{
  const show=async c=>{const t=draw(c);await settle();t.props.onAppear();await settle();return section(draw(c),'服务')}
  menus=tree();const root=render(app.Root,{},true),selection=root.props.selection
  const home=nodes(root,app.OverviewPage)[0];assert.equal(selection.value,'home')
  const overview=render(home.type,home.props,true),dest=overview.props.toolbar.topBarTrailing.props.destination
  assert.equal(dest.type,app.SettingsPage);const screen=()=>render(dest.type,dest.props)
  unmount();const start=screen();await settle();start.props.onAppear();await settle();const group=section(screen(),'服务')
  const nikki=button(group,'Nikki');assert.equal(nikki.props.key,'services/nikki');assert.ok(!nodes(group,'NavigationLink').some(n=>n.props.key==='services/nikki'))
  const label=nikki.props.children[0];assert.equal(label.type,'HStack');assert.equal(label.props.children.length,2)
  for(const node of [nikki,label]){assert.equal(node.props.frame.maxWidth,'infinity');assert.equal(node.props.contentShape,'rect')}
  assert.ok(label.props.frame.minHeight>=44);assert.match(text(label.props.children[0]),/Nikki/)
  assert.equal(label.props.children[1].props.systemName,'chevron.right');assert.equal(nodes(label,'Button').length,0)
  const before=requests.length;api.setActive(second.id);nikki.props.action();assert.equal(selection.value,'home');api.setActive(first.id)
  nikki.props.action();assert.equal(selection.value,'more');assert.equal(requests.length,before);assert.equal(opened.length+openedURLs.length,0);unmount()
  menus.children.admin.children.services.children.nikki.readonly=true
  const limited=await show(first);assert.ok(!text(limited).includes('Nikki'));unmount()
  menus=tree();const other=api.saveController({host:'alternate.invalid',name:'other',port:80,username:'root',https:false,plugin:'openclash',auto:true,cport:9090},'','')
  assert.ok(!text(await show(other)).includes('Nikki'));unmount()
 })
 await test('六类原生详情只调用固定只读接口，展示真实字段，拒绝无效数据，不回显无线密钥',async()=>{
  menus=tree();const sect=menus.children.admin.children
  sect.status.children.routes=leaf('Routing');sect.system.children.mounts=leaf('Mount Points');sect.system.children.startup=leaf('Startup')
  const t=draw();await settle();t.props.onAppear();await settle();const links=nodes(draw(),'NavigationLink').map(n=>n.props.destination).filter(x=>x.props.panel)
  assert.equal(links.length,6);unmount();context.fetch=originalFetch;calls.length=0
  responder=(url,init)=>{const [,obj,method]=JSON.parse(init.body).params;assert.equal(url,first.url+'/ubus');assert.ok(fixture[obj+'.'+method]);return {body:{result:[0,fixture[obj+'.'+method]]}}}
  try{
   const expect={overview:'test-router',routes:'192.0.2.1',system:'Asia/Shanghai',mounts:'/dev/test',startup:'未运行',wireless:'wifi-test'}
   for(const dest of links){
    const page=()=>render(dest.type,dest.props);page();await settle();const screen=page();assert.ok(text(screen).includes(expect[dest.props.panel]),dest.props.panel+': '+text(screen));assert.ok(!text(screen).includes('PRIVATE'));unmount()
   }
   assert.ok(!JSON.stringify([...store]).includes('PRIVATE'));await assert.rejects(api.loadWrtPanel(first,'reboot'))
   responder=()=>({body:{result:[0,{}]}});await assert.rejects(api.loadWrtPanel(first,'mounts'))
  }finally{context.fetch=fetchMock;unmount()}
 })
 await test('冷启动从可见菜单预取全部六页，别名去重、首帧无等待，挂载点慢请求可直接接管',async()=>{
  const originalState=scripting.useState
  scripting.useState=function(v){const slots=hooks,i=hookIndex++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]}
  function owner(fn,p){const slots=[],clean=new Map();return {draw(){
   const saved={hooks,cleanups,effects,hookIndex};hooks=slots;cleanups=clean;effects=[];hookIndex=0
   try{const t=fn(p);for(const f of effects)f();return t}finally{({hooks,cleanups,effects,hookIndex}=saved)}
  },close(){for(const f of clean.values())f();clean.clear()}}}
  const dev=save('panel-start'),previous=api.getActive().id,old=api.loadOverview,original=responder,read=api.loadWrtPanel
  const root=owner(app.Root,{}),panel=owner(app.SettingsPage,{active:dev,onChanged(){}})
  const saved={};for(const k of ['prefetchMoreVersions','prefetchProxies','prefetchConnections','prefetchRules']){saved[k]=pages[k];pages[k]=()=>{}}
  api.setActive(dev.id);api.loadOverview=async()=>({traffic:{up:0,down:0},wrt:{uptime:10,cpus:[]}})
  const pending=gate(),seen=[],methods=[];let running=0,peak=0
  api.loadWrtPanel=async(c,panel)=>{seen.push(panel);running++;peak=Math.max(peak,running);try{if(panel==='mounts')await pending.promise;return await read(c,panel)}finally{running--}}
  responder=(url,init)=>{const [,obj,m]=JSON.parse(init.body).params;methods.push(obj+'.'+m);return {body:{result:[0,fixture[obj+'.'+m]]}}}
  menus=tree();const sect=menus.children.admin.children;sect.status.children.routes=leaf('Routing',2);sect.status.children.routesj=leaf('Routing',3);sect.system.children.mounts=leaf('Mount Points');sect.system.children.startup=leaf('Startup')
  const expected={overview:'test-router',routes:'192.0.2.1',system:'Asia/Shanghai',mounts:'/dev/test',startup:'未运行',wireless:'wifi-test'}
  try{
   root.draw();await settle();assert.deepEqual(seen.slice().sort(),Object.keys(expected).sort());assert.equal(peak,2)
   assert.equal(details.peekDetail(dev,'panel:mounts'),undefined)
   const settings=panel.draw();await settle();settings.props.onAppear();await settle();const links=nodes(panel.draw(),'NavigationLink').map(n=>n.props.destination).filter(x=>x.props.panel)
   assert.equal(links.length,6);assert.equal(seen.length,6)
   const mount=links.find(d=>d.props.panel==='mounts');const show=()=>render(mount.type,mount.props)
   show();await settle();assert.equal(seen.filter(x=>x==='mounts').length,1);pending.release();await settle();assert.match(text(show()),/\/dev\/test/);unmount()
   assert.ok(methods.every(k=>Object.hasOwn(fixture,k)));assert.ok(!JSON.stringify([...store]).includes('wifi-test'))
   assert.ok(!JSON.stringify(details.peekDetail(dev,'panel:wireless')).includes('PRIVATE'))
   for(const dest of links){
    const first=render(dest.type,dest.props,true);assert.doesNotMatch(text(first),/正在读取/);assert.ok(text(first).includes(expected[dest.props.panel]),dest.props.panel)
    await settle();unmount()
   }
  }finally{pending.release();unmount();panel.close();root.close();scripting.useState=originalState;api.loadWrtPanel=read;api.loadOverview=old;api.setActive(previous);Object.assign(pages,saved);responder=original}
 })
 await test('只预取当前菜单列出的面板，快速重进不重复，失效后仅更新仍可见项目，后台不回填',async()=>{
  const dev=save('panel-limits'),old=api.loadWrtPanel,seen=[],gate1=gate()
  api.loadWrtPanel=async(_,panel)=>{seen.push(panel);if(panel==='startup')await gate1.promise;return [{title:panel,value:'test'}]}
  try{
   menus=menu({status:folder('Status',1,{routesj:leaf('Routing'),overview:leaf('Overview',2,{satisfied:false})})})
   const t=draw(dev);await settle();t.props.onAppear();await settle();assert.deepEqual(seen,['routes']);await draw(dev).props.refreshable();await settle();assert.deepEqual(seen,['routes'])
   menus=menu({system:folder('System',1,{system:leaf('System'),startup:leaf('Startup')})});now+=31000;await draw(dev).props.refreshable();await settle()
   assert.deepEqual(seen.slice().sort(),['routes','startup','system']);emitScene('background');gate1.release();await settle();assert.equal(details.peekDetail(dev,'panel:startup'),undefined)
   emitScene('active');await settle();assert.ok(details.peekDetail(dev,'panel:startup'));assert.equal(seen.filter(k=>k==='startup').length,2)
  }finally{gate1.release();api.loadWrtPanel=old;unmount()}
 })
 await test('录屏回归：预取后连续两次重新进入，首帧与刷新完成的分组及入口位置一致',async()=>{
  const dev=save('reopen');menus=tree();menus.children.admin.children.status.children.routes=leaf('Routing',2)
  const layout=t=>menuSections(t).map(g=>[text(g.props.header),g.props.children.map(n=>n.props.key)])
  const cold=draw(dev);assert.ok(text(cold).includes('正在读取菜单'));assert.ok(!text(cold).includes('在线设备'));assert.ok(!section(cold,'服务'));unmount()
  const saved={};for(const k of ['prefetchMoreVersions','prefetchProxies','prefetchConnections','prefetchRules']){saved[k]=pages[k];pages[k]=()=>{}}
  const old=api.loadOverview;api.loadOverview=async()=>({traffic:{up:0,down:0},wrt:{uptime:10,cpus:[]}})
  const previous=api.getActive().id;api.setActive(dev.id)
  try{
   const n=requests.length;render(app.Root,{},true);await settle();assert.equal(requests.length-n,3)
   assert.ok(details.peekDetail(dev,'luciMenu'));unmount()
  }finally{api.setActive(previous);Object.assign(pages,saved);api.loadOverview=old}
  for(let i=0;i<2;i++){
   const t=draw(dev),before=layout(t);assert.deepEqual(before[0],['状态',['status/overview','status/routes','status/leases']]);assert.ok(text(t).includes('Nikki'))
   assert.ok(!text(t).includes('正在读取菜单'));await settle();hold=gate();t.props.onAppear();await settle();assert.deepEqual(layout(draw(dev)),before)
   hold.release();hold=null;await settle();assert.deepEqual(layout(draw(dev)),before);t.props.onDisappear();unmount()
  }
  const warm=draw(dev);await settle();invalid=true;warm.props.onAppear();await settle();assert.ok(text(draw(dev)).includes('菜单读取失败'));assert.ok(text(draw(dev)).includes('Nikki'));invalid=false
  menus=menu({network:folder('Network',1,{wireless:leaf('已变化')})});await draw(dev).props.refreshable();assert.deepEqual(headers(draw(dev)),['网络']);assert.ok(text(draw(dev)).includes('已变化'));unmount()
  secrets.set('neko_secret_'+dev.id,'rotated-password');const changed=draw(dev);assert.ok(!text(changed).includes('已变化'));assert.ok(text(changed).includes('正在读取菜单'));unmount()
  assert.ok(!JSON.stringify([...store]).includes('已变化'));api.removeController(dev.id)
 })
 await test('菜单读取异常保留原生入口并可重试；有效空菜单和未配置时不伪造服务',async()=>{
  const dev=save('retry');deny=true;const first=draw(dev);await settle();first.props.onAppear();await settle();let t=draw(dev);assert.ok(text(t).includes('菜单读取失败'));assert.ok(text(t).includes('Docker 管理'));assert.ok(!text(t).includes('PRIVATE'))
  deny=false;invalid=true;await button(t,'重试').props.action();t=draw(dev);assert.ok(text(t).includes('菜单读取失败'));invalid=false;menus=menu({});await button(t,'重试').props.action();t=draw(dev);assert.ok(text(t).includes('没有可见菜单'));assert.ok(!section(t,'服务'));unmount()
  for(const c of api.listControllers())api.removeController(c.id)
  const before=requests.length;const blank=draw(null);await settle();blank.props.onAppear();await settle();assert.equal(requests.length,before);assert.ok(!section(blank,'系统'));unmount()
 })
 process.off('beforeExit',incomplete)
 console.log(count+' LuCI menu groups passed; mocked only')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>unmount())
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
