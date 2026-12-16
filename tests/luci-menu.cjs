const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const luci=load('luci-menu'),details=load('router-details')
const save=(name,https=false)=>api.saveController({host:name+'.invalid',name,port:https?443:80,username:'root',https,plugin:'nikki',auto:true,cport:9090},'mock+only&pass','')
const first=save('first'),second=save('second',true)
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
const draw=(active=first)=>render(app.SettingsPage,{active,onChanged(){}})
const section=(t,name)=>nodes(t,'Section').find(n=>text(n.props.header)===name)
const headers=t=>nodes(t,'Section').map(n=>text(n.props.header))
const settle=async()=>{for(let i=0;i<5;i++)await flush()}
;(async()=>{
 context.fetch=fetchMock;context.Safari.present=async url=>opened.push(url)
 details.prefetchRouterDetails=c=>{details.selectDetailsSource(c);return details.observeDetailsPhase()}
 await test('LuCI 同源登录和动态四组，按网页过滤权限、空目录和未安装程序，支持中文目录',async()=>{
  const initial=draw();await settle();assert.equal(requests.length,0);initial.props.onAppear();await settle();const t=draw()
  assert.deepEqual(headers(t).slice(2),['状态','系统','服务','网络']);assert.equal(requests.length,3)
  const [login,read,translations]=requests
  assert.ok(login.init.body.includes('luci_password=mock%2Bonly%26pass'));assert.equal(login.init.method,'POST');assert.equal(read.init.headers.Cookie,'sysauth_http='+token);assert.ok(!translations.init.headers.Cookie)
  for(const r of requests){assert.equal(await r.init.handleRedirect({url:'https://third.invalid'}),null);assert.ok(r.url.startsWith(first.url+'/cgi-bin/luci/'));assert.ok(!r.url.includes(token)&&!r.url.includes('pass'))}
  assert.ok(!JSON.stringify([...store]).includes(token));assert.ok(!pref.exportLogs().includes('mock+only'))
  const services=section(t,'服务');assert.ok(text(services).includes('自定义服务'));assert.ok(!text(t).includes('Not installed')&&!text(t).includes('Empty'))
  assert.deepEqual(services.props.children.map(n=>n.props.key),['services/dockerman','services/frpc','services/addon','services/nikki'])
  for(const [name,labels] of [['状态',['概览','系统日志','在线设备']],['系统',['系统','软件管理','重启']],['服务',['Docker 管理','FRP 管理','Nikki']],['网络',['网络接口','无线','网络诊断']]]){
   const group=section(t,name);for(const label of labels)assert.ok(text(group).includes(label),label)
  }
  assert.deepEqual(nodes(t,'NavigationLink').filter(n=>n.props.destination.props.active).map(n=>n.props.destination.type.name),['WrtLeasesPage','SoftwarePage','DockerPage','FrpPage','WrtInterfacesPage'])
 })
 await test('网页不含凭据；只点击指定入口，原生长按打开对应 LuCI 路径',async()=>{
  const t=draw();await button(section(t,'服务'),'Nikki').props.action();await settle()
  assert.equal(opened.at(-1),first.url+'/cgi-bin/luci/admin/services/nikki')
  const native=nodes(section(draw(),'服务'),'NavigationLink')[0];await native.props.contextMenu.menuItems.props.action();await settle()
  assert.equal(opened.at(-1),first.url+'/cgi-bin/luci/admin/services/dockerman');assert.equal(requests.filter(x=>x.init.method==='POST').length,1)
  assert.ok(opened.every(url=>!url.includes(token)&&!url.includes('mock')&&!url.includes('?')))
  for(const key of ['..','../evil','%2e%2e','//third.invalid','a?x','a#token'])assert.throws(()=>luci.luciPageURL(first,'services',key))
  assert.throws(()=>luci.luciPageURL({...first,url:'https://user@other.invalid'},'services','a'))
 })
 await test('所有分类随刷新增删；没有服务时隐藏分组，只读项不打开原生写入页',async()=>{
  menus=menu({services:folder('Services',1,{dockerman:leaf('Dockerman JS',50,{readonly:true}),extra:leaf('Extra',5)}),network:folder('Network',2,{vpn:leaf('VPN')})})
  await draw().props.refreshable();const t=draw();assert.deepEqual(headers(t).slice(2),['服务','网络']);assert.ok(text(t).includes('Extra'));assert.ok(!text(t).includes('FRP 管理'));assert.equal(nodes(section(t,'服务'),'NavigationLink').length,0);assert.ok(text(t).includes('只读'))
  menus=menu({status:folder('Status',1,{custom:leaf('状态附加项')}),services:folder('Services',10,{}),system:folder('System',20,{cron:leaf('计划任务')})});await draw().props.refreshable()
  assert.deepEqual(headers(draw()).slice(2),['状态','系统']);assert.ok(!text(draw()).includes('Docker 管理'));assert.ok(text(draw()).includes('状态附加项'))
 })
 await test('切换控制器后拒绝旧菜单和旧点击，HTTPS Cookie 匹配，退后台暂停',async()=>{
  const old=button(draw(),'状态附加项').props.action,n=opened.length;hold=gate();const task=draw().props.refreshable();await settle()
  const g=hold;hold=null;menus=menu({network:folder('Network',2,{new:leaf('新设备菜单')})});draw(second);await settle();g.release();await task;await settle();await old()
  assert.equal(opened.length,n);const t=draw(second);assert.ok(text(t).includes('新设备菜单'));assert.ok(!text(t).includes('状态附加项'));assert.ok(requests.some(r=>r.url.startsWith(second.url)&&r.init.headers.Cookie==='sysauth_https='+token))
  emitScene('background');const before=requests.length;await t.props.refreshable();assert.equal(requests.length,before);emitScene('active');await settle();assert.ok(requests.length>before)
  t.props.onDisappear();await button(t,'新设备菜单').props.action();assert.equal(opened.length,n);unmount()
 })
 await test('同源快速返回接管已有读取，菜单刷新不发管理命令',async()=>{
  menus=tree();const firstTree=draw();await settle();hold=gate();firstTree.props.onAppear();await settle();const start=requests.length
  firstTree.props.onDisappear();firstTree.props.onAppear();await settle();assert.equal(requests.length,start)
  hold.release();hold=null;await settle();assert.ok(text(draw()).includes('Nikki'));assert.ok(!text(draw()).includes('菜单读取失败'))
  assert.ok(requests.every(({url,init})=>init.method==='POST'?url.endsWith('/cgi-bin/luci/'):url.endsWith('/admin/menu')||url.endsWith('/admin/translations/zh-cn')))
  unmount()
 })
 await test('菜单读取异常保留原生入口并可重试；有效空菜单和未配置时不伪造服务',async()=>{
  const dev=save('retry');deny=true;const first=draw(dev);await settle();first.props.onAppear();await settle();let t=draw(dev);assert.ok(text(t).includes('菜单读取失败'));assert.ok(text(t).includes('Docker 管理'));assert.ok(!text(t).includes('PRIVATE'))
  deny=false;invalid=true;await button(t,'重试').props.action();t=draw(dev);assert.ok(text(t).includes('菜单读取失败'));invalid=false;menus=menu({});await button(t,'重试').props.action();t=draw(dev);assert.ok(text(t).includes('没有可见菜单'));assert.ok(!section(t,'服务'));unmount()
  for(const c of api.listControllers())api.removeController(c.id)
  const before=requests.length;const blank=draw(null);await settle();blank.props.onAppear();await settle();assert.equal(requests.length,before);assert.ok(!section(blank,'系统'));unmount()
 })
 console.log(count+' LuCI menu groups passed; mocked only')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>unmount())
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
