// Exercise the real page actions and model via mocked native/network bindings.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const device={id:'mobile',name:'Demo',kind:'clash',url:'http://mobile.invalid'},props={active:device,version:0,selected:true}
const pick=(tree,title,v)=>nodes(tree,'Picker').find(p=>p.props.title===title).props.onChanged(v)
const fixture=(id,ip,host,download,node='Tokyo')=>({id,metadata:{sourceIP:ip,host,destinationPort:443,process:'demo-process',sniffHost:'sniff.invalid',destinationGeoIP:['JP'],dnsMode:'fake-ip'},chains:[node,'Proxy'],upload:5,download})
;(async()=>{
 await test('按设备、域名和最后一跳分组，排行计数基于完整筛选，拓扑不会合并不同来源',async()=>{
  const items=[fixture('a','192.0.2.1','a.invalid',50),fixture('b','192.0.2.1','B.invalid',100),fixture('c','192.0.2.2','b.invalid',400,'Osaka')]
  responder=()=>({body:{connections:items}})
  const xs=await api.loadConnections(device);xs[0].upSpeed=10;xs[1].upSpeed=12
  const dev=model.groupConnections(xs,'device',{'192.0.2.1':'Phone'})
  assert.equal(dev.length,2);assert.equal(dev[0].upSpeed,22);assert.equal(dev[0].down,150);assert.equal(dev[0].up,10);assert.ok(dev[0].title.includes('Phone'))
  assert.equal(model.groupConnections(xs,'host',{}).length,2);assert.equal(model.groupConnections(xs,'node',{})[0].key,'Tokyo')
  assert.equal(model.rankTransfers(dev,'traffic')[0].down,400);assert.equal(model.rankTransfers(dev,'count')[0].items.length,2)
  const paths=model.groupConnections(xs,'path',{});assert.equal(paths.length,3);assert.equal(paths[0].path.join('/'),'192.0.2.1/Proxy/Tokyo/a.invalid')
  const draw=()=>render(pages.ConnectionsPage,props);render(pages.ConnectionsPage,props,true);await flush();const before=calls.length
  pick(draw(),'连接视图','group');const group=nodes(draw(),'Button').find(b=>b.props.accessibilityLabel==='展开连接分组 192.0.2.1');group.props.action()
  assert.equal(nodes(draw(),'Button').filter(b=>b.props.accessibilityLabel==='查看连接详情').length,2)
  pick(draw(),'连接视图','rank');pick(draw(),'分组依据','node');assert.ok(text(draw()).indexOf('Osaka')<text(draw()).indexOf('Tokyo'))
  pick(draw(),'连接视图','path');assert.ok(text(draw()).includes('Proxy'));assert.equal(calls.length,before)
  assert.ok(!JSON.stringify([...store]).includes('demo-process'));unmount()
  const detail=render(pages.ConnectionDetailPage,{x:xs[0],onDisconnect(){}},true)
  const values=nodes(detail,'Section').flatMap(n=>n.props.children).map(n=>n.props?.value);for(const field of ['sniff.invalid','demo-process','JP','fake-ip'])assert.ok(values.includes(field));unmount()
 })
 await test('实时日志请求仅向本控制器发出，使用请求头而非 URL 携带身份，已中止时不发请求',async()=>{
  secrets.set('neko_secret_'+device.id,'log-fixture');responder=()=>({body:{}});calls.length=0
  await api.openCoreLogs(device,{aborted:false});assert.equal(calls.length,1);assert.equal(calls[0].url,device.url+'/logs?level=debug');assert.equal(calls[0].init.headers.Authorization,'Bearer log-fixture')
  await assert.rejects(()=>api.openCoreLogs(device,{aborted:true}));assert.equal(calls.length,1);secrets.clear()
 })
 await test('规则命中与多条件过滤：未知不是零，排序保留原始编号和禁用状态',async()=>{
  const rules=[{type:'Domain',payload:'unknown',proxy:'P'},{type:'Domain',payload:'zero',proxy:'P',index:9,extra:{hitCount:0,disabled:false,hitAt:'0001-01-01T00:00:00Z'}},{type:'Match',payload:'hot',proxy:'Q',index:10,extra:{hitCount:4,hitAt:'2026-01-01T01:00:00Z',disabled:true}}]
  responder=url=>({body:url.endsWith('/providers/rules')?{providers:{}}:{rules}})
  const draw=()=>render(pages.RulesPage,props);render(pages.RulesPage,props,true);await flush();const before=calls.length
  button(draw(),'规则筛选与排序').props.action();pick(draw(),'规则排序','most');assert.ok(text(draw()).indexOf('#3')<text(draw()).indexOf('#1'))
  pick(draw(),'规则排序','least');assert.ok(text(draw()).indexOf('#2')<text(draw()).indexOf('#1'))
  pick(draw(),'规则状态','never');assert.ok(text(draw()).includes('zero')&&!text(draw()).includes('unknown'))
  pick(draw(),'规则状态','off');pick(draw(),'目标策略','Q');pick(draw(),'规则类型','Match');pick(draw(),'规则排序','recent')
  assert.ok(text(draw()).includes('#3')&&text(draw()).includes('hot')&&!text(draw()).includes('zero'))
  button(draw(),'重置筛选与排序').props.action();button(draw(),'规则筛选与排序').props.action()
  const list=text(draw());assert.ok(['unknown','zero','hot'].every(value=>list.includes(value)))
  assert.ok(!/命中|最近|分钟前|小时前|天前/.test(list));assert.equal(calls.length,before);unmount()
 })
 await test('订阅余量兼容 Nikki 显示单位与内核字节字段，空值和超额不伪造',()=>{
  const q=api.nikkiQuota({used:'1.5 GB',total:'2 GB',expire:'2027-01-02 00:00:00'})
  assert.equal(q.remaining,512*1024**2);assert.equal(q.expire,'2027-01-02');assert.equal(api.nikkiQuota({used:'未提供',total:'0 B'}),undefined)
  assert.equal(api.nikkiQuota({used:'3 GB',total:'2 GB'}).remaining,0);assert.equal(api.nikkiQuota({total:'100 GB'}).remaining,undefined)
  const p=api.parseProviders({providers:{fixture:{vehicleType:'HTTP',subscriptionInfo:{Upload:100,Download:300,Total:1000,Expire:1800000000}}}},'proxies')[0]
  assert.equal(p.quota.used,400);assert.equal(p.quota.remaining,600);assert.ok(p.quota.expire)
  const card=render(pages.ProviderCard,{c:device,p,kind:'proxies',onChanged(){}},true);assert.ok(text(card).includes('剩余 600 B'));assert.ok(text(card).includes('40.0%'));unmount()
 })
 await test('代理来源左侧使用测速链接同款方形图标，刷新独立，关闭图标或规则提供者不显示',()=>{
  const ref=nodes(render(ui.TestURLField,{},true),'HStack').find(n=>n.props.children[0]?.props?.systemName==='network')
  const badge=ref.props.children[0].props;unmount()
  const p={name:'Example / 长名称',type:'Proxy',vehicleType:'HTTP',count:8,updatedAt:''}
  for(const kind of ['proxies','rules'])for(const showIcon of [true,false]){
   const tree=render(pages.ProviderCard,{c:device,p,kind,showIcon,onChanged(){}},true)
   const icons=nodes(tree,'Image').filter(n=>n.props.systemName==='link')
   assert.equal(icons.length,Number(kind==='proxies'&&showIcon))
   if(icons.length){
    const row=nodes(tree,'HStack').find(n=>n.props.children[0]?.props?.systemName==='link');assert.ok(row)
    assert.equal(text(nodes(row.props.children[1],'Text')[0]),p.name);assert.equal(row.props.spacing,ref.props.spacing)
    const icon=icons[0].props;assert.equal(icon.foregroundStyle,badge.foregroundStyle)
    assert.deepEqual(clone(icon.frame),{width:26,height:26});assert.deepEqual(clone(icon.background),clone(badge.background))
   }
   assert.equal(nodes(tree,'Button').length,1);assert.equal(nodes(nodes(tree,'Button')[0],'Image')[0].props.systemName,'arrow.triangle.2.circlepath');unmount()
  }
 })
 await test('远程和本地代理来源类型只显示文字，保留名称徽标、节点数量图标和刷新按钮',()=>{
  for(const vehicleType of ['HTTP','File'])for(const showIcon of [true,false]){
   const p={name:'Example',type:'Proxy',vehicleType,count:8,updatedAt:''}
   const card=render(pages.ProviderCard,{c:device,p,kind:'proxies',showIcon,onChanged(){}},true)
   const label=vehicleType==='HTTP'?'远程订阅':'File'
   const row=nodes(card,'HStack').find(n=>n.props.children[0]?.type==='Text'&&text(n.props.children[0])===label)
   assert.ok(row);assert.match(text(row),/8 节点/)
   assert.deepEqual(nodes(card,'Image').map(n=>n.props.systemName),[...(showIcon?['link']:[]),'square.stack.3d.up','arrow.triangle.2.circlepath']);unmount()
  }
 })
 await test('节点与策略组搜索保持原测速目标和选中状态，隐藏超时不隐藏未知',async()=>{
  const groups=[{name:'Video',type:'Selector',now:'Osaka',all:['Tokyo','Osaka','Tokyo2','Tokyo3'],delays:{Tokyo:35,Osaka:99,Tokyo2:0}},{name:'Music',all:['Paris'],delays:{Paris:10},now:'Paris',type:'Selector'}]
  const original=api.loadGroups;api.loadGroups=async()=>groups;responder=url=>({body:url.endsWith('/configs')?{mode:'rule'}:{providers:{}}})
  try{
   const draw=()=>render(pages.ProxiesPage,props);render(pages.ProxiesPage,props,true);await flush();const before=calls.length
   button(draw(),'搜索节点与策略组').props.action()
   const searchRow=()=>nodes(draw(),'HStack').find(row=>row.props.children.some(t=>t.type==='TextField'&&t.props.title==='搜索节点或策略组...'))
   const field=searchRow().props.children[0],background=searchRow().props.background.props
   assert.equal(field.props.autofocus,true);assert.equal(background.fill.light,'#ffffff');assert.equal(background.fill.dark,'tertiarySystemGroupedBackground')
   assert.equal(background.stroke,undefined);assert.equal(background.cornerRadius,10)
   field.props.onChanged('tokYo');assert.equal(searchRow().props.background.props.fill.light,'#ffffff')
   button(draw(),'隐藏超时节点').props.action();const shown=nodes(draw(),pages.GroupSection);assert.equal(shown.length,1);assert.equal(shown[0].props.g.now,'Osaka');assert.equal(shown[0].props.g.all.length,4)
   const group=shown[0].props;button(draw(),'清除节点搜索').props.action();assert.equal(nodes(draw(),pages.GroupSection).length,2);assert.equal(calls.length,before)
   const parent={hooks,cleanups,effects,hookIndex}
   hooks=[];cleanups=new Map();effects=[];let card
   try{card=render(pages.GroupSection,group)}finally{unmount();({hooks,cleanups,effects,hookIndex}=parent)}
   assert.ok(text(card).includes('Tokyo3'));assert.ok(!text(card).includes('Tokyo2'));assert.ok(text(card).includes('Osaka'));unmount()
  }finally{api.loadGroups=original;unmount()}
 })
 await test('延迟曲线：零值是超时而非零毫秒，断点两侧不连线',async()=>{
  responder=url=>({body:url.endsWith('/connections')?{connections:[]}:{history:[{delay:10},{delay:0},{delay:30},{delay:50}]}})
  const props={name:'Demo',c:device};render(pages.ProxyNodeDetailPage,props,true);await flush();const tree=render(pages.ProxyNodeDetailPage,props)
  const svg=nodes(tree,'SVG')[0].props.code;assert.equal((svg.match(/<line /g)||[]).length,1);assert.ok(text(tree).includes('超时 1 次'));assert.ok(text(tree).includes('平均 30 ms'));unmount()
 })
 await test('更多页工具入口：首次打开全测和单独重测出口，不携带控制器请求头，不保存结果，离开后丢弃晚到响应',async()=>{
  const more=render(pages.MorePage,{active:device,selected:false,onChanged(){}},true),dest=nodes(more,'NavigationLink').map(n=>n.props.destination.type)
  assert.ok(dest.includes(pages.PhoneExitPage)&&dest.includes(load('nikki-logs').LogCenterPage));unmount()
  pref.saveHeaders(device,'kernel','{"X-Private":"fixture"}');pref.savePreferences({headersEnabled:true});calls.length=0
  let t=render(pages.PhoneExitPage,{},true);await flush();assert.equal(calls.length,0)
  const exit=load('exit-network'),draw=()=>render(pages.PhoneExitPage,{})
  const address=tree=>nodes(tree,'Section')[0].props.children[1]
  assert.equal(nodes(t,'Toggle').length,0);assert.ok(nodes(t,'Section').every(s=>!s.props.footer))
  assert.equal(nodes(button(address(t),'显示完整 IP'),'Image')[0].props.systemName,'eye.slash')
  context.MapCameraPosition={region:o=>o};scripting.Device.networkInterfaces=()=>({utun3:[{address:'10.0.0.7',isInternal:false,family:'IPv4'}]})
  responder=url=>url.includes('3322')?{text:'2001:db8:0:0:0:0:0:2'}:{body:{success:true,ip:'2001:4860::1',connection:{asn:64512,isp:'Fixture ISP'},country:'Demo',city:'City',latitude:31.2,longitude:121.3}}
  await t.props.onAppear();assert.equal(calls.filter(c=>c.url==='https://ipwho.is/').length,1);calls.length=0;await button(draw(),'重新检测').props.action();assert.deepEqual(calls.map(x=>x.url),['https://ipwho.is/']);for(const call of calls)assert.deepEqual(call.init.headers,{})
  t=render(pages.PhoneExitPage,{});assert.ok(!/位置|网络|ASN|AS64512|Fixture ISP/.test(text(nodes(t,'Section')[0])));assert.ok(!JSON.stringify([...store]).includes('Fixture ISP'))
  assert.ok(text(address(t)).includes('2001:4860:0000:0000::/64'));assert.ok(!text(t).includes('2001:4860::1'));assert.ok(!/出口对比|网络状态|VPN \/ 代理|原生 · 非家宽/.test(text(t)))
  assert.equal(nodes(t,'MapCircle')[0].props.radius,3500);assert.equal(nodes(t,'Marker')[0].props.coordinate.latitude,31.2)
  const open=button(t,'在地图中打开').props.action,originalOpen=context.Safari.openURL,menu=[]
  let choice=null
  context.Dialog.actionSheet=async opts=>{menu.push(opts);return choice}
  const previous=openedURLs.length;await open();assert.equal(openedURLs.length,previous)
  assert.deepEqual(Array.from(menu[0].actions,x=>x.label),['苹果地图','高德地图','百度地图','腾讯地图','Google 地图'])
  choice=1;await open();assert.ok(openedURLs.at(-1)?.startsWith('iosamap://viewMap'),alerts.at(-1)?.message);assert.equal(openedURLs.length,previous+1)
  const targets=['https://maps.apple.com/','iosamap://viewMap','baidumap://map/marker','https://apis.map.qq.com/uri/v1/geocoder','comgooglemaps://']
  for(choice=0;choice<5;choice++){
   await open();const url=openedURLs.at(-1);assert.ok(url.startsWith(targets[choice]));assert.ok(!url.includes('2001:')&&!url.includes('Fixture'))
   assert.ok(url.includes(choice===1?'lat=31.2000&lon=121.3000&dev=1':'31.2000,121.3000'))
   if(choice===2)assert.ok(url.includes('coord_type=wgs84')&&url.endsWith('src=ios.Wangsc1.dashboard'))
   if(choice===3)assert.ok(url.endsWith('coord=31.2000,121.3000&coord_type=1&referer=dashboard'))
  }
  assert.equal(menu.length,7);assert.equal(openedURLs.length,previous+6)
  try{
   const web=['https://maps.apple.com/','https://uri.amap.com/marker','https://api.map.baidu.com/marker','https://apis.map.qq.com/uri/v1/geocoder','https://www.google.com/maps/search/']
   for(choice=0;choice<5;choice++){
    const external=[],presented=[],beforeAlerts=alerts.length
    context.Safari.present=async(url,fullscreen)=>{assert.equal(fullscreen,false);presented.push(url)}
    context.Safari.openURL=async url=>{external.push(url);return url.startsWith('https:')}
    await open();const url=external.at(-1)
    assert.ok(url.startsWith(web[choice]));assert.equal(external.length,targets[choice].startsWith('https:')?1:2)
    assert.equal(presented.length,0);assert.ok(!url.includes('2001:')&&!url.includes('Fixture'))
    if(choice===1)assert.ok(url.includes('position=121.3000,31.2000')&&url.includes('coordinate=wgs84&callnative=1'))
    else assert.ok(decodeURIComponent(url).includes('31.2000,121.3000'))
    if(choice===2)assert.ok(url.includes('coord_type=wgs84')&&url.endsWith('output=html&src=webapp.Wangsc1.dashboard'))
    if(choice===4)assert.ok(url.endsWith('api=1&query=31.2000%2C121.3000'))
    for(const throws of [false,true]){
     context.Safari.openURL=async()=>{if(throws)throw Error('mock external open failure');return false}
     await open();assert.equal(presented.at(-1),url);assert.equal(alerts.length,beforeAlerts)
    }
    assert.equal(presented.length,2)
    context.Safari.present=async()=>{throw Error('mock presentation failure')};await open()
    assert.equal(alerts.length,beforeAlerts+1);assert.equal(alerts.at(-1).message,'未能打开'+menu[0].actions[choice].label)
   }
  }finally{context.Safari.openURL=originalOpen;delete context.Safari.present;delete context.Dialog.actionSheet}
  const twice=button(address(t),'显示完整 IP').props.action;twice();twice();assert.equal(exit.exitPrivacy(),true)
  button(address(t),'显示完整 IP').props.action();t=draw();assert.ok(text(address(t)).includes('2001:4860::1'));assert.equal(exit.exitPrivacy(),false)
  assert.equal(nodes(button(address(t),'隐藏 IP'),'Image')[0].props.systemName,'eye');assert.equal(address(t).props.children.at(-1).type,'Button')
  button(address(t),'隐藏 IP').props.action();t=draw();assert.ok(!text(t).includes('2001:4860::1'));assert.equal(exit.exitPrivacy(),true);assert.equal(calls.length,1)
  assert.equal(exit.displayExitIP('203.0.113.8',true),'203.0.x.x');assert.equal(exit.displayExitIP('bad',true),'—')
  const launchCount=openedURLs.length;let respondMap
  context.Dialog.actionSheet=()=>new Promise(resolve=>respondMap=resolve)
  const pendingMap=open()
  responder=()=>({body:{success:true,ip:'8.8.4.4',latitude:100,longitude:20}});await button(t,'重新检测').props.action();t=render(pages.PhoneExitPage,{});assert.equal(nodes(t,'MapCircle').length,0);assert.ok(text(address(t)).includes('8.8.x.x'));button(t,'显示完整 IP').props.action();t=draw();assert.ok(text(address(t)).includes('8.8.4.4'))
  respondMap(1);await pendingMap;assert.equal(openedURLs.length,launchCount);delete context.Dialog.actionSheet
  responder=()=>({body:{success:false}});await button(t,'重新检测').props.action();t=render(pages.PhoneExitPage,{});assert.ok(text(t).includes('未获取到有效结果'))
  let release;const wait=new Promise(r=>release=r);responder=()=>({wait,body:{success:true,ip:'8.8.8.8'}});const pending=button(t,'检测出口 IP').props.action();t.props.onDisappear();release();await pending
  t.props.onAppear();assert.ok(text(address(draw())).includes('待检测'));assert.ok(!text(draw()).includes('8.8.8.8'));unmount();const reopened=draw();assert.ok(button(reopened,'隐藏 IP'));button(reopened,'隐藏 IP').props.action();unmount();pref.savePreferences({headersEnabled:false})
 })
 console.log(count+' mobile feature groups passed')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>unmount())
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
