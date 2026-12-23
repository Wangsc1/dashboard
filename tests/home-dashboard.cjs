// Real-format Linux/OpenWrt fixtures, all IO and native hooks mocked. No router access.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const harness=fs.readFileSync(path.join(__dirname,'run.cjs'),'utf8').split(';(async () => {')[0]
const checks=String.raw`
// Each simulated component owns its hook slots, including asynchronous setters.
scripting.useState=function(v){const slots=hooks,i=hookIndex++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]}
function owner(fn){const state={hooks:[],cleanups:new Map()};return {render(props){const savedHooks=hooks,savedEffects=effects,savedCleanups=cleanups,savedIndex=hookIndex;hooks=state.hooks;cleanups=state.cleanups;effects=[];hookIndex=0;const tree=fn(props),queued=effects;hooks=savedHooks;effects=savedEffects;cleanups=savedCleanups;hookIndex=savedIndex;queued.forEach(f=>{const previous=cleanups;cleanups=state.cleanups;f();cleanups=previous});return tree},close(){for(const f of state.cleanups.values())f();state.cleanups.clear()}}}
async function settle(){for(let i=0;i<120;i++)await Promise.resolve()}
const deep=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b))
function plotNode(tree,width=336){return tree.props.children[0]({size:{width}})}
function parseRects(svg){return [...svg.matchAll(/<rect ([^>]+)\/>/g)].map(m=>Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a=>[a[1],a[2]])))}
const {CpuSampler,parseCpuStat,parseCpuInfo,thermalCelsius,newHistory,appendHistory}=metrics
const stat0='cpu  100 0 20 880 0 0 0 0 0 0\ncpu0 50 0 10 440 0 0 0 0 0 0\ncpu2 40 0 10 450 0 0 0 0 0 0\ncpu12 10 0 0 490 0 0 0 0 0 0\n'
const stat1='cpu  140 0 30 930 0 0 0 0 0 0\ncpu0 70 0 15 465 0 0 0 0 0 0\ncpu2 50 0 20 480 0 0 0 0 0 0\ncpu12 20 0 5 525 0 0 0 0 0 0\n'
const cpuinfo='processor : 0\nmodel name : Intel(R) Core(TM) i5 CPU\ncpu MHz : 2194.916\ncache size : 4096 KB\n\nprocessor : 2\nmodel name : Intel(R) Core(TM) i5 CPU\ncpu MHz : 1200.000\ncache size : 4096 KB\n\nprocessor : 12\nmodel name : Intel(R) Core(TM) i5 CPU\n'
let stat=stat0,uptime=100,denied=false,bytes=1000
const device={id:'home-fixture',name:'Fixture router',kind:'openwrt',url:'http://home-fixture.invalid',username:'root'}
function fixture(url,init){if(url.endsWith('/cgi-bin/cgi-download'))return {status:denied?403:200,text:cpuinfo};const req=JSON.parse(init.body),[,object,method,args]=req.params;const ok=x=>({body:{id:req.id,result:[0,x]}})
 if(object==='session')return ok({ubus_rpc_session:'fixture-session'})
 if(object==='system'&&method==='info')return ok({uptime,load:[65536,131072,32768],memory:{total:8589934592,free:2147483648,available:4294967296}})
 if(object==='system'&&method==='board')return ok({kernel:'6.6.80',model:'Fixture Board',release:{description:'OpenWrt 24.10.2',target:'x86/64'}})
 if(object==='network.interface')return ok({interface:[{interface:'wan',l3_device:'eth0',up:true,route:[{target:'0.0.0.0'}]}]})
 if(object==='network.device')return ok({eth0:{statistics:{rx_bytes:bytes,tx_bytes:bytes*2}}})
 if(object==='luci'&&method==='getMountPoints')return ok({result:[{device:'/dev/root',mount:'/',size:10737418240,avail:5368709120}]})
 if(object==='file'&&method==='list')return ok({entries:[{name:'thermal_zone0',type:'link'},{name:'thermal_zone1',type:'link'},{name:'not_a_zone',type:'file'}]})
 if(object==='file'&&method==='read'){
   if(denied)return {body:{id:req.id,result:[6]}}
   const texts={'/proc/stat':stat+'intr 100 0 0\n','/proc/cpuinfo':cpuinfo,'/proc/sys/net/netfilter/nf_conntrack_count':'123\n','/etc/openwrt_release':"DISTRIB_ARCH='x86_64'\n",'/sys/class/thermal/thermal_zone0/type':'x86_pkg_temp\n','/sys/class/thermal/thermal_zone0/temp':'55000\n','/sys/class/thermal/thermal_zone1/type':'gpu\n','/sys/class/thermal/thermal_zone1/temp':'99000\n'}
   return texts[args.path]!==undefined?ok({data:texts[args.path]}):{body:{id:req.id,result:[4]}}
 }
 return ok({})
}
;(async()=>{
 await test('Linux jiffies: guest不重复、USER含nice、SYS含irq/softirq、STEAL与iowait定义',()=>{
   const cpu=new CpuSampler();assert.equal(cpu.sample('cpu 100 10 20 800 30 5 5 30 40 1\n',10)[0].usage,undefined)
   const r=cpu.sample('cpu 120 15 30 840 35 10 10 40 50 2\n',11)[0]
   assert.equal(parseCpuStat('cpu 100 10 20 800 30 5 5 30 40 1').cpu.total,1000)
   assert.ok(Math.abs(r.usage-55)<1e-9);assert.equal(r.user,25);assert.equal(r.system,20);assert.equal(r.steal,10)
 })
 await test('CPU首次未知、counter/reset/reboot/缺失/热插拔及非连续逻辑ID不伪造',()=>{
   const cpu=new CpuSampler();assert.ok(cpu.sample(stat0,100).every(c=>c.usage===undefined));const r=cpu.sample(stat1,101)
   deep(r.map(c=>c.id),['cpu','cpu0','cpu2','cpu12']);assert.equal(r[0].usage,50);assert.equal(r[1].usage,50);assert.equal(r[2].usage,40)
   assert.ok(cpu.sample(stat0,2).every(c=>c.usage===undefined));assert.ok(cpu.sample(stat0,3).every(c=>c.usage===undefined))
   cpu.sample('',4);assert.ok(cpu.sample(stat1,5).every(c=>c.usage===undefined))
   cpu.sample(stat0,6);const hot=cpu.sample(stat1.replace(/cpu2 [^\n]+\n/,''),7);assert.equal(hot[0].usage,undefined);assert.ok(!hot.some(c=>c.id==='cpu2'))
   const bad=cpu.sample('cpu NaN 0 0 0\ncpu0 -1 0 0 0\n',8);assert.equal(bad.length,0)
 })
 await test('cpuinfo频率缓存只用真实字段，ARM/MIPS不推断；温度必须有CPU/SOC类型',()=>{
   const meta=parseCpuInfo(cpuinfo);assert.ok(meta.model.includes('Intel'));assert.equal(meta.cores.cpu0.mhz,2194.916);assert.equal(meta.cores.cpu2.cacheKB,4096);assert.equal(meta.cores.cpu12.mhz,undefined)
   const arm=parseCpuInfo('processor : 0\nBogoMIPS : 48.00\nCPU architecture : 8\nHardware : Real SoC\n');assert.equal(arm.cores.cpu0.mhz,undefined);assert.equal(arm.cores.cpu0.cacheKB,undefined)
   assert.equal(thermalCelsius('x86_pkg_temp','55000\n'),55);assert.equal(thermalCelsius('gpu','99000'),undefined);assert.equal(thermalCelsius('unknown','55000'),undefined);assert.equal(thermalCelsius('cpu','9999999'),undefined)
 })
 await test('真实格式ubus batch: 1次主采样得到CPU/温度/RAM/挂载点；纯只读且来源隔离',async()=>{
   responder=fixture;calls.length=0;let a=await api.loadOverview(device);assert.equal(a.wrt.cpu,undefined);assert.equal(a.wrt.cpus.length,4);assert.equal(a.wrt.arch,'x86_64');assert.equal(a.wrt.disk.mount,'/');assert.equal(a.wrt.disk.device,'/dev/root');assert.equal(a.wrt.disk.used,5368709120)
   await flush();stat=stat1;uptime++;now+=1000;bytes+=1000;a=await api.loadOverview(device);assert.equal(a.wrt.cpu,50);assert.equal(a.wrt.temperature,55);assert.equal(a.wrt.memFree,4294967296);deep(a.wrt.load,[1,2,0.5]);assert.equal(a.wrt.cpuMeta.cpu0.cacheKB,4096)
   const b={...device,url:'http://changed-home.invalid'};assert.notEqual(api.overviewSource(b),api.overviewSource(device));const other=await api.loadOverview(b);assert.equal(other.wrt.cpu,undefined);assert.equal(other.traffic.down,undefined);assert.equal(other.downTotal,bytes)
   const old=api.overviewSource(device);secrets.set('neko_secret_'+device.id,'home-secret-never-log');assert.notEqual(api.overviewSource(device),old);const changed=await api.loadOverview(device);assert.equal(changed.wrt.cpu,undefined)
   for(const call of calls){if(call.url.endsWith('/cgi-bin/cgi-download')){assert.ok(call.init.body.includes('path=%2Fproc%2Fcpuinfo'));continue}const req=JSON.parse(call.init.body);for(const x of Array.isArray(req)?req:[req])assert.ok(['read','list','info','board','status','dump','getMountPoints','login'].includes(x.params[2]))}
   assert.ok(!pref.exportLogs().includes('home-secret-never-log'));assert.ok(!JSON.stringify([...store]).includes('home-secret-never-log'))
 })
 await test('缺失/ACL不允许: CPU/温度/频率未知而不是0，不增加权限',async()=>{
   denied=true;const a=await api.loadOverview({...device,id:'missing-fixture'});assert.equal(a.wrt.cpu,undefined);assert.equal(a.wrt.cpus.length,0);assert.equal(a.wrt.cpuModel,undefined);assert.equal(a.wrt.temperature,undefined);assert.equal(a.wrt.arch,undefined);assert.equal(a.wrt.cpuMeta.cpu0,undefined);denied=false
 })
 await test('慢响应不重叠，暂停代次与同id换URL的旧响应不能写新来源',async()=>{
   const original=context.fetch;let release;const wait=new Promise(r=>{release=r});let batches=0
   context.fetch=async(url,init)=>{const response=await original(url,init);if(init.body.startsWith('[')&&Array.isArray(JSON.parse(init.body))){batches++;await wait}return response}
   const p=api.loadOverview(device),q=api.loadOverview(device);await flush();assert.equal(batches,1);api.resetOverviewSampling(device);release();await assert.rejects(()=>p);await assert.rejects(()=>q);context.fetch=original
   let release2;const wait2=new Promise(r=>{release2=r});context.fetch=async(url,init)=>{const response=await original(url,init);if(url===device.url+'/ubus'&&init.body.startsWith('[')&&Array.isArray(JSON.parse(init.body)))await wait2;return response}
   const pending=api.loadOverview(device);await flush();const next={...device,url:'http://new-source-home.invalid'};const nextSample=await api.loadOverview(next);release2();await pending;assert.equal(nextSample.wrt.cpu,undefined);assert.equal(api.overviewSource(next),api.overviewSource({...next}));context.fetch=original
 })
 await test('histories只保留真实采样且有界，未知/热插拔断开曲线，源切换不复用',()=>{
   let h=newHistory();for(let i=0;i<80;i++)h=appendHistory(h,i,i,[{id:'cpu',usage:i},{id:'cpu2',usage:10}]);assert.equal(h.up.length,60);assert.equal(h.cpu.cpu.length,60)
   h=appendHistory(h,1,1,[{id:'cpu'},{id:'cpu12',usage:30}]);assert.equal(h.cpu.cpu.length,0);assert.equal(h.cpu.cpu2,undefined);deep(h.cpu.cpu12,[30]);assert.equal(newHistory().up.length,0)
 })
 await test('主页右上角仅保留省略号，点击进入面板设置',()=>{
   const before=pref.getPreferences(),settings=render(app.SettingsPage,{active:null,onChanged(){}},true)
   const cards=nodes(settings,'Section').find(n=>text(n.props.header)==='卡片设置')
   assert.equal(settings.props.background,'systemGroupedBackground');assert.equal(cards.props.children.length,1);assert.equal(cards.props.children[0].type,'NavigationLink')
   const page=render(app.OverviewPage,{active:null,onSwitch(){},version:0},true)
   assert.equal(page.props.background.props.fill,home.OVERVIEW_BG);const link=page.props.toolbar.topBarTrailing
   assert.equal(link.type,'NavigationLink');assert.equal(link.props.destination.type,app.SettingsPage)
   deep(nodes(link,'Image').map(n=>n.props.systemName),['ellipsis.circle']);assert.equal(nodes(link,'Button').length,0)
   unmount();deep(pref.getPreferences(),before)
 })
 await test('主页栏与速率卡片联动，跟随系统、前后台恢复和手动切换不重置采样区间',()=>{
   const before=pref.getPreferences(),start=sceneListeners.size,view=owner(app.OverviewPage),panel=owner(home.TrafficPanel)
   const props={active:device,version:0,onSwitch(){}},bars=['navigationBar','tabBar']
   const lum=hex=>hex.slice(1).match(/../g).reduce((sum,h,i)=>{const v=parseInt(h,16)/255;return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)},0)
   const readable=(a,b)=>{const x=lum(a),y=lum(b);assert.ok((Math.max(x,y)+.05)/(Math.min(x,y)+.05)>=4.5,a+' on '+b)}
   function checkBar(tree,mode){
     deep(tree.props.toolbarBackground,{style:home.OVERVIEW_BG[mode],bars:['navigationBar']});deep(tree.props.toolbarBackgroundVisibility,{visibility:'visible',bars:['navigationBar']})
     deep(tree.props.toolbarColorScheme,{colorScheme:mode,bars});deep(tree.props.background.props.ignoresSafeArea,{regions:'container',edges:'vertical'})
     assert.equal(tree.props.background.props.fill[mode],tree.props.toolbarBackground.style)
     if(mode==='dark')assert.equal(tree.props.toolbarBackground.style,home.HOME_BG)
     if(tree.type==='VStack')assert.equal(nodes(tree,'ScrollView')[0].props.background[mode],tree.props.toolbarBackground.style)
   }
   function check(mode){
     const tree=view.render(props);checkBar(tree,mode)
     const d=nodes(tree,home.HomeDashboard)[0].props;assert.equal(d.scheme,mode)
     const traffic=nodes(home.HomeDashboard({...d,overview:{traffic:{up:2048,down:4096}}}),home.TrafficPanel)[0]
     const card=panel.render(traffic.props),grid=nodes(card,home.GridPlot)[0].props
     const bg=mode==='dark'?'#1c1c1e':'#ffffff'
     assert.equal(card.props.modifiers.steps.find(x=>x[0]==='background')[1].props.fill,home.CARD_BG);assert.equal(grid.surface,'transparent');assert.equal(grid.windowSize,60)
     assert.equal(grid.samples,d.histories.down);assert.equal(grid.secondary,d.histories.up)
     const lines={up:'#ffb075',down:'#47e8ff'}
     assert.equal(grid.tone,lines.down);assert.equal(grid.secondaryTone,lines.up)
     for(const child of nodes(card,home.TrafficCard)){
       const direction=child.props.direction,rate=home.TrafficCard(child.props),labels=nodes(rate,'Text')
       const single=nodes(panel.render({...traffic.props,directions:[direction],children:[child]}),home.GridPlot)[0].props
       assert.equal(single.tone,lines[direction]);assert.equal(single.secondaryTone,undefined);assert.equal(single.samples,d.histories[direction])
       const legend=rate.props.children[0],arrow=nodes(legend,'Image')[0],tone=direction==='down'?grid.tone:grid.secondaryTone
       assert.equal(arrow.props.systemName,'arrow.'+direction);assert.equal(arrow.props.foregroundStyle,tone)
       assert.equal(labels[0].props.foregroundStyle,tone);assert.equal(tone,single.tone)
       for(const item of [legend,arrow,labels[0]]){
         assert.equal(item.props.background,undefined);assert.equal(item.props.padding,undefined);assert.equal(item.props.border,undefined)
       }
       if(mode==='dark')readable(tone,bg)
       for(const label of labels.slice(1))readable(label.props.foregroundStyle,bg)
     }
     assert.equal(nodes(card,'Button').length,0);assert.doesNotMatch(text(card),/采样|近 (30|60) 点/)
     for(const label of nodes(card,'Text'))readable(label.props.foregroundStyle,bg)
   }
   mockColorScheme='light';pref.savePreferences({theme:'system'});check('light')
   pref.savePreferences({theme:'dark'});check('dark');pref.savePreferences({theme:'light'});check('light')
   mockColorScheme='dark';view.render(props);check('light');pref.savePreferences({theme:'system'});check('dark')
   emitScene('background');scripting.Device.colorScheme='light';emitScene('active');check('light')
   pref.savePreferences({theme:'dark'});checkBar(view.render({...props,active:null}),'dark')
   view.close();panel.close();assert.equal(sceneListeners.size,start);delete scripting.Device.colorScheme;mockColorScheme='light';pref.savePreferences(before)
 })
 await test('主页设计元素和最新RAM/负载/磁盘布局：无Swap或重复全宽负载',()=>{
   const view=render(home.HomeDashboard,{overview:null,histories:newHistory(),running:true,cpuFlipped:false,onToggleCpu(){}},true)
   const cards=view.props.children;assert.equal(cards[0].type,home.TrafficPanel);deep(nodes(cards[0],home.TrafficCard).map(n=>n.props.direction),['down','up'])
   assert.equal(cards[1].type,home.CpuCard);assert.equal(cards[2].props.children[0].type,home.RamCard);assert.equal(cards[2].props.children[1].type,home.LoadCard);assert.equal(cards[3].props.children[0].type,home.DiskCard)
   const legacy={order:['cpu','traffic','resources','disk','connections'],hidden:[],reversed:[]}
   deep(pref.normalizePreferences({homeLayout:legacy}).homeLayout,legacy)
   const old=home.HomeDashboard({...view.props,histories:newHistory(),overview:null,layout:legacy});assert.equal(old.props.children[0].type,home.CpuCard);deep(nodes(old,home.TrafficCard).map(n=>n.props.direction),['up','down'])
   assert.equal(nodes(view,home.LoadCard).length,1);assert.ok(!fs.readFileSync(path.join(root,'home-ui.tsx'),'utf8').includes('Swap'))
 })
 await test('旧偏好与损坏布局：补全缺项、去重、丢弃非法值，全隐藏回退且不泄露可变引用',()=>{
   const base=pref.DEFAULTS.homeLayout
   for(const homeLayout of [undefined,null,[],42,{order:'cpu',hidden:{},reversed:true},{order:[],hidden:['down','up','cpu','load','ram','disk','connections']}]){
     const p=pref.normalizePreferences({theme:'dark',defaultPage:'rules',homeLayout})
     assert.equal(p.theme,'dark');assert.equal(p.defaultPage,'rules');deep(p.homeLayout,base)
   }
   deep(pref.normalizePreferences({homeLayout:{order:['connections','bad','connections'],hidden:['down','down','bad'],reversed:['disk','traffic','traffic']}}).homeLayout,
     {order:['connections','traffic','cpu','resources','disk'],hidden:['down'],reversed:['traffic']})
   const copy=pref.getPreferences().homeLayout
   copy.order.reverse();copy.hidden.push('cpu');copy.reversed.push('traffic');deep(pref.getPreferences().homeLayout,base)
 })
 await test('面板设置 → 主页卡片：排序、交换、显隐、失败回滚、重启和恢复默认，保留点击与采样数据',()=>{
   const before=pref.getPreferences(),page=owner(app.OverviewPage)
   pref.savePreferences({theme:'dark',defaultPage:'rules'})
   let opened=0
   const props={active:device,version:0,onSwitch(){assert.fail('layout must not switch controllers')},onOpenConnections(){opened++}}
   const view=page.render(props),destination=trailing(view.props.toolbar).props.destination
   assert.equal(destination.type,app.SettingsPage)
   const settings=render(destination.type,destination.props,true)
   const cardSection=nodes(settings,'Section').find(n=>text(n.props.header)==='卡片设置')
   assert.ok(cardSection);const link=nodes(cardSection,'NavigationLink').find(n=>text(n).includes('主页卡片'))
   const editor=owner(link.props.destination.type),form=()=>editor.render(link.props.destination.props)
   assert.equal(form().type,'ScrollView');assert.equal(form().props.navigationTitle,'主页卡片')
   const toggle=title=>nodes(form(),'Toggle').find(n=>n.props.title===title).props
   const press=label=>button(form(),label).props.action()
   const frame=()=>nodes(page.render(props),home.HomeDashboard)[0].props
   const dash=()=>home.HomeDashboard(frame())
   const ids=()=>dash().props.children.flatMap(n=>n.type==='HStack'||n.type===home.TrafficPanel?n.props.children.map(c=>c.props.key):[n.props.key])
   const initial=['down','up','cpu','ram','load','disk','connections']
   const histories=frame().histories,io=calls.length
   deep(ids(),initial);assert.equal(nodes(view,home.HomeConnectionsCard).length,0)
   const groups=()=>nodes(form(),'VStack').filter(n=>n.props.background?.props?.cornerRadius===16)
   const orderRows=()=>groups()[0].props.children,rowView=id=>orderRows().find(r=>r.props.key===id)
   const body=row=>nodes(row,'HStack')[0].props
   const plane=row=>nodes(row,'VStack').find(n=>n.props.onDragGesture).props
   const gesture=row=>plane(row).onDragGesture
   const event=(height,width=0,x=305)=>({startLocation:{x,y:297},translation:{width,height}})
   const drag=(from,to)=>{const g=gesture(orderRows()[from]);g.onChanged(event(0));g.onChanged(event((to-from)*48));g.onEnded(event((to-from)*48))}
   deep(orderRows().map(r=>r.props.key),['traffic','cpu','resources','disk','connections'])
   assert.equal(nodes(form(),'ReorderableForEach').length,0)
   assert.ok(!text(form()).includes('长按一行')&&!text(form()).includes('并排的卡片')&&!text(form()).includes('更改自动保存'))
   assert.ok(text(form()).includes('排列顺序')&&text(form()).includes('显示卡片'))
   const checkDividers=()=>{
     assert.equal(groups().length,2)
     for(const g of groups()){assert.equal(g.props.spacing,0);assert.equal(g.props.background.props.fill,home.CARD_BG);assert.equal(g.props.padding.horizontal,14)}
     deep(orderRows().map(r=>nodes(r,'Divider').length),[1,1,1,1,0])
     const switchRows=groups()[1].props.children
     deep(switchRows.map(r=>nodes(r,'Divider').length),[1,1,1,1,1,1,0])
     for(const row of switchRows){assert.equal(row.props.spacing,0);assert.equal(row.props.background,undefined);assert.equal(row.props.children[0].props.frame.minHeight,48)}
   }
   const checkLayout=(visible)=>{
     assert.ok(!text(form()).includes('5 行')&&!text(form()).includes(visible+' / 7'))
     assert.equal(nodes(form(),'Toggle').filter(t=>t.props.value).length,visible)
     assert.ok(nodes(form(),'Divider').every(n=>n.props.padding.leading===40))
     const icons={cpu:'cpu',traffic:'arrow.up.arrow.down',resources:'rectangle.split.2x1',up:'arrow.up',down:'arrow.down',ram:'memorychip',load:'speedometer',disk:'internaldrive',connections:'link'}
     for(const row of groups().flatMap(g=>g.props.children)){
       const badge=nodes(row,'Image')[0].props,sw=nodes(row,'Toggle')[0]
       assert.equal(badge.systemName,icons[row.props.key]);deep(badge.frame,{width:28,height:28})
       deep(badge.background.props.fill,home.tintSurface(badge.foregroundStyle))
       if(sw)assert.equal(badge.foregroundStyle==='systemGray',!sw.props.value)
     }
     assert.equal(nodes(form(),'Image').filter(n=>n.props.systemName==='arrow.left.arrow.right').length,2)
     assert.ok(nodes(button(form(),'恢复默认布局'),'Image').some(n=>n.props.systemName==='arrow.counterclockwise'))
   }
   checkLayout(7)
   checkDividers()
   for(const row of orderRows()){
     assert.ok(!nodes(row,'Image').some(n=>n.props.systemName==='line.3.horizontal'))
     for(const b of nodes(row,'Button'))deep(b.props.offset,{x:0,y:0})
     assert.ok(!nodes(row,'Button').some(n=>['上移','下移'].includes(n.props.title)))
     assert.equal(row.props.frame.height,48);assert.equal(body(row).frame.maxWidth,'infinity')
   }
   const original=rowView('connections'),g=gesture(original)
   assert.equal(g.minDistance,0);assert.equal(g.coordinateSpace,'global');assert.equal(plane(original).contentShape,'rect')
   assert.equal(plane(original).frame.maxWidth,'infinity');assert.equal(plane(original).frame.minHeight,48);assert.equal(plane(original).onTouchGesture,undefined)
   g.onChanged(event(0));g.onEnded(event(-9));assert.equal(form().props.scrollDisabled,false);deep(ids(),initial)
   g.onChanged(event(0));g.onChanged(event(-51,112));const moving=rowView('connections')
   assert.equal(form().props.scrollDisabled,true);assert.equal(moving.props.zIndex,1);assert.equal(gesture(moving),g)
   assert.equal(body(moving).background.props.fill,home.CARD_BG)
   for(const row of [original,moving])assert.ok(!nodes(row,'Image').some(n=>n.props.systemName==='line.3.horizontal'))
   deep(body(moving).frame,body(original).frame);deep(body(moving).offset,{x:0,y:-51});deep(body(rowView('disk')).offset,{x:0,y:48})
   assert.equal(plane(moving).offset,undefined);assert.equal(body(moving).scaleEffect,undefined);assert.equal(moving.props.scaleEffect,undefined);assert.equal(nodes(moving,'Text')[0].props.font,15)
   g.onEnded(event(-51,0,66));deep(ids(),initial);assert.equal(form().props.scrollDisabled,true)
   g.onChanged(event(-600));deep(body(rowView('connections')).offset,{x:0,y:-192})
   emitScene('background');g.onEnded(event(-600));emitScene('active');deep(ids(),initial);assert.equal(form().props.scrollDisabled,false)
   g.onChanged(event(-100));form().props.onDisappear();form().props.onAppear();g.onEnded(event(-100));deep(ids(),initial);assert.equal(form().props.scrollDisabled,false)
   const quick=gesture(rowView('disk'));quick.onChanged(event(-43));quick.onEnded(event(-43));deep(ids(),['down','up','cpu','disk','ram','load','connections']);drag(2,3);deep(ids(),initial)
   drag(0,4);deep(ids(),['cpu','ram','load','disk','connections','down','up']);drag(4,0);deep(ids(),initial)
   drag(0,1);drag(4,3);checkDividers()
   button(rowView('traffic'),'交换下载 · 上传').props.action();button(rowView('resources'),'交换内存 · 负载').props.action()
   deep(ids(),['cpu','up','down','load','ram','connections','disk'])
   deep(nodes(form(),'Toggle').map(n=>n.props.title),['CPU','上传','下载','负载','内存','活动连接','磁盘'])
   const cpu=nodes(dash(),home.CpuCard)[0];home.CpuCard(cpu.props).props.onOpen()
   assert.equal(nodes(dash(),home.CpuCard)[0].props.flipped,true)
   const conn=nodes(dash(),home.HomeConnectionsCard)[0];home.HomeConnectionsCard(conn.props).props.action();assert.equal(opened,1)
   const oldForm=form()
   for(const name of ['上传','负载','活动连接'])nodes(oldForm,'Toggle').find(n=>n.props.title===name).props.onChanged(false)
   deep(ids(),['cpu','down','ram','disk']);assert.equal(frame().histories,histories);checkLayout(4)
   const saved=pref.getPreferences(),savedModule=cache.get('preferences');cache.delete('preferences')
   try { deep(load('preferences').getPreferences(),saved) } finally { cache.set('preferences',savedModule) }
   const alertCount=alerts.length,previousKey=toggle('CPU').key
   failStorage=true
   try { toggle('CPU').onChanged(false);drag(4,0);press('恢复默认布局') } finally { failStorage=false }
   assert.equal(alerts.length,alertCount+3);assert.ok(alerts.slice(-3).every(a=>a.message.includes('保存失败')))
   assert.notEqual(toggle('CPU').key,previousKey);assert.equal(toggle('CPU').value,true);deep(pref.getPreferences(),saved)
   for(const name of ['下载','CPU','内存'])toggle(name).onChanged(false)
   deep(ids(),['disk']);assert.equal(dash().props.children.length,1);assert.equal(toggle('磁盘').disabled,true)
   nodes(oldForm,'Toggle').find(n=>n.props.title==='磁盘').props.onChanged(false)
   deep(ids(),['disk']);assert.ok(alerts.at(-1).message.includes('至少保留'))
   toggle('活动连接').onChanged(true);toggle('磁盘').onChanged(false);deep(ids(),['connections'])
   press('恢复默认布局');deep(ids(),initial);deep(pref.getPreferences().homeLayout,before.homeLayout);checkLayout(7)
   assert.ok(nodes(form(),'Toggle').every(t=>t.props.value));assert.equal(pref.getPreferences().theme,'dark');assert.equal(pref.getPreferences().defaultPage,'rules')
   assert.equal(calls.length,io);editor.close();page.close();unmount();pref.savePreferences(before)
 })
 await test('速率和单位分栏显示，累计流量跟随方向，共用一块固定 60 点的画布且不显示采样信息',()=>{
   for(const direction of ['up','down'])for(const [rate,expected] of [[undefined,'--'],[0,'0.0 B/s'],[3.5*1024,'3.5 KB/s'],[11.2*1024**2,'11.2 MB/s'],[999*1024**2,'999 MB/s'],[1024**3,'1.0 GB/s']]){
     const card=home.TrafficCard({direction,rate})
     assert.equal(text(card).trim(),(direction==='up'?'上传 ':'下载 ')+expected);assert.equal(nodes(card,'Text')[1].props.minScaleFactor,.65)
   }
   const panel=owner(home.TrafficPanel),histories={down:[1,2],up:[3,4]},props={directions:['down','up'],overview:{downTotal:5000,upTotal:0},histories,running:true}
   let v=panel.render(props);assert.match(text(v),/累计下载 4.9 KB.*累计上传 0 B/)
   assert.equal(nodes(v,home.GridPlot).length,1);const g=nodes(v,home.GridPlot)[0].props
   assert.equal(g.samples,histories.down);assert.equal(g.secondary,histories.up);assert.equal(g.windowSize,60)
   const [badge,title]=v.props.children[0].props.children
   assert.equal(badge.type,home.HomeBadge);assert.equal(badge.props.icon,'arrow.up.arrow.down');assert.equal(badge.props.color,'#2dbf82')
   assert.equal(text(title),'速度');assert.equal(nodes(v,'Button').length,0);assert.doesNotMatch(text(v),/采样|近 (30|60) 点/)
   const last=Array.from({length:60},(_,i)=>i+1)
   v=panel.render({...props,directions:['up'],histories:{up:last,down:[]}});const single=nodes(v,home.GridPlot)[0].props
   assert.equal(single.windowSize,60);assert.equal(single.samples,last);assert.equal(single.secondary,undefined);assert.equal(nodes(v,'Button').length,0);assert.doesNotMatch(text(v),/采样|近 (30|60) 点/);panel.close()
 })
 await test('内存百分比和负载核数共用胶囊，保留各自的颜色与内存告警阈值',()=>{
   const load=render(home.LoadCard,{w:{load:[0,0.02,0],cpus:[{id:'cpu'},...Array.from({length:16},(_,i)=>({id:'cpu'+i}))]}},true).props.trailing
   assert.equal(load.type,home.MiniPill);assert.equal(load.props.text,'16核');assert.equal(load.props.color,'systemOrange');unmount()
   const loadPill=home.MiniPill(load.props);assert.equal(loadPill.props.background.props.cornerRadius,10);assert.equal(home.MiniPill({text:'x'}).props.background.props.cornerRadius,6)
   for(const [w,label,color] of [[{memTotal:1000,memFree:960},'4%','#9b6be3'],[{memTotal:100,memFree:20},'80%','#f59e0b'],[{memTotal:100,memFree:8},'92%','#ef4444'],[undefined,'--%','#9b6be3']]){
     const ram=home.RamCard({w}).props.trailing
     assert.equal(ram.type,home.MiniPill);assert.equal(ram.props.text,label);assert.equal(ram.props.color,color)
     const ramPill=home.MiniPill(ram.props)
     for(const key of ['font','fontWeight','lineLimit','padding'])deep(ramPill.props[key],loadPill.props[key])
     assert.equal(ramPill.props.background.props.cornerRadius,loadPill.props.background.props.cornerRadius)
   }
 })
 await test('RAM/负载共同三槽等高约束、两列受限宽且双行底栏可随字体扩高',()=>{
   const row=home.HomeDashboard({overview:null,histories:newHistory(),running:false,cpuFlipped:false,onToggleCpu(){}}).props.children[2]
   assert.equal(row.props.fixedSize,undefined);assert.equal(row.props.spacing,12)
   const backgrounds=row.props.background.props.children;assert.equal(backgrounds.length,2);assert.equal(row.props.background.props.spacing,12)
   for(const bg of backgrounds){assert.equal(bg.type,'RoundedRectangle');deep(bg.props.fill,home.CARD_BG);assert.equal(bg.props.cornerRadius,21);assert.ok(bg.props.stroke?.strokeStyle?.lineWidth===0.5);deep(bg.props.frame,{minWidth:0,maxWidth:'infinity'})}
   const ram=home.RamCard({w:{memTotal:16*1024**3,memFree:15*1024**3}}),load=home.LoadCard({w:{load:[0.09,0.06,0.02]}})
   for(const card of [ram,load]){
     assert.equal(card.type,home.CompactMetricCard)
     const slots=home.CompactMetricCard(card.props);assert.equal(slots.type,'VStack');assert.equal(slots.props.fixedSize,undefined);assert.equal(slots.props.children.length,3);assert.equal(slots.props.children[0].type,'HStack');assert.equal(nodes(slots.props.children[0],'Text')[0].props.font,15)
     const steps=slots.props.modifiers.steps,frame=steps.find(s=>s[0]==='frame')[1]
     deep(frame,{minWidth:0,maxWidth:'infinity',alignment:'leading'});deep(steps.map(s=>s[0]),['frame','padding']);assert.equal(steps[1][1],13);assert.equal(slots.props.spacing,8);assert.equal(slots.props.background,undefined)
     for(const footer of nodes(card.props.footer,home.MetricFooterValue)){
       const n=home.MetricFooterValue(footer.props);deep(n.props.frame,{minWidth:0,maxWidth:'infinity',alignment:footer.props.valueEdge??'center'});deep(n.props.fixedSize,{horizontal:false,vertical:true});assert.equal(n.props.spacing,3);deep(nodes(n,'Text').map(t=>t.props.font),[13,10]);assert.ok(nodes(n,'Text').every(t=>t.props.lineLimit===undefined))
     }
   }
   assert.equal(ram.props.bars.type,home.CapacityBars);assert.equal(home.CapacityBars(ram.props.bars.props).props.frame.maxHeight,24);assert.ok(nodes(load.props.bars,home.LoadBars).every(n=>home.LoadBars(n.props).props.frame.height===24))
   // Verifies native constraints, not actual iOS bounds or Dynamic Type rendering.
 })
 await test('CPU正反整卡共用单外壳与点击面，内部双面轻柔缩放交叉淡入淡出且不重建热区；其他卡片不拦截',()=>{
   let flips=0;const onFlip=()=>flips++
   const origAnim=context.Animation
   context.Animation={smooth:(o)=>({kind:'smooth',...o}),easeOut:(d)=>({kind:'easeOut',duration:d}),default:()=>({kind:'default'})}
   try{
     for(const flipped of [false,true]){
       const cpu=home.CpuCard({history:[10,20],running:true,flipped,onFlip})
       assert.equal(cpu.type,home.HomeCard)
       assert.equal(cpu.props.fixedHeight,home.CHART_CARD_HEIGHT)
       assert.equal(cpu.props.onOpen,onFlip)
       const stack=cpu.props.children[0]
       assert.equal(stack.type,'ZStack')
       assert.equal(stack.props.frame.minHeight,home.CHART_CARD_HEIGHT-32);assert.equal(stack.props.frame.maxHeight,stack.props.frame.minHeight)
       const [frontFace,backFace]=stack.props.children
       assert.equal(frontFace.props.rotation3DEffect,undefined)
       assert.equal(backFace.props.rotation3DEffect,undefined)
       assert.equal(frontFace.props.zIndex,undefined)
       assert.equal(backFace.props.zIndex,undefined)
       assert.equal(frontFace.props.opacity,flipped?0:1)
       assert.equal(backFace.props.opacity,flipped?1:0)
       assert.equal(frontFace.props.scaleEffect,flipped?0.97:1)
       assert.equal(backFace.props.scaleEffect,flipped?1:0.97)
       deep(frontFace.props.animation,{animation:{kind:'smooth',duration:0.28},value:flipped?1:0})
       deep(backFace.props.animation,{animation:{kind:'smooth',duration:0.28},value:flipped?1:0})
       assert.equal(nodes(backFace,home.CpuSystemCard)[0].props.bare,true)
       const card=home.HomeCard(cpu.props),steps=card.props.modifiers.steps
       deep(steps.map(s=>s[0]),['frame','frame','padding','background','overlay'])
       const hit=steps.at(-1)[1]
       assert.equal(hit.type,'RoundedRectangle');assert.equal(hit.props.fill,'clear');assert.equal(hit.props.contentShape,'rect')
       assert.equal(hit.props.frame,undefined,'overlay uses the complete padded base bounds, not a title-sized frame')
       assert.equal(hit.props.onTapGesture,onFlip);assert.equal(card.props.onTapGesture,undefined,'no duplicate parent gesture')
       hit.props.onTapGesture()
       assert.equal(hit.props.onDragGesture,undefined)
     }
   }finally{context.Animation=origAnim}
   assert.equal(flips,2)
   assert.ok(!home.HomeCard({children:[]}).props.modifiers.steps.some(s=>s[0]==='overlay'))
 })
 await test('活动连接沿用白底浅色柱条，深色背景不改变渐变，保留柱高与空值',()=>{
   const before=pref.getPreferences(),history=Array.from({length:16},(_,i)=>i+1)
   for(const theme of ['light','dark','system']){
     pref.savePreferences({theme})
     const bars=nodes(home.HomeConnectionsCard({count:16,history,onOpen(){}}),'RoundedRectangle')
     assert.equal(bars.length,16)
     bars.forEach((bar,i)=>{
       const rgb=[18,99,234].map(v=>Math.round(v*(0.3+i/30)+255*(1-(0.3+i/30))))
       assert.equal(bar.props.fill,'#'+rgb.map(x=>x.toString(16).padStart(2,'0')).join(''))
       assert.equal(bar.props.frame.minHeight,(i+1)*2);assert.equal(bar.props.frame.maxHeight,(i+1)*2)
     })
     const empty=nodes(home.HomeConnectionsCard({history:[0],onOpen(){}}),'RoundedRectangle')
     assert.ok(empty.every(b=>b.props.fill==='#efeff0'&&b.props.frame.minHeight===2))
   }
   pref.savePreferences(before)
 })
 await test('主页使用精致iOS原生分组底色与统一21圆角细描边卡片，含活动连接卡片与徽章，已移除CPU详情页',()=>{
   deep(home.OVERVIEW_BG,{light:'#f2f5fa',dark:'systemGroupedBackground'});assert.equal(home.CARD_BG,'secondarySystemGroupedBackground');const card=home.HomeCard({children:[]}),bg=card.props.modifiers.steps.find(s=>s[0]==='background')[1];deep(bg.props.fill,home.CARD_BG);assert.equal(bg.props.cornerRadius,21);assert.equal(bg.props.stroke.strokeStyle.lineWidth,0.5);assert.equal(card.props.foregroundStyle,'label');assert.equal(card.props.shadow,undefined)
   const conn=home.HomeConnectionsCard({count:42,onOpen(){}});assert.equal(conn.type,'Button');assert.ok(typeof conn.props.action==='function');assert.ok(text(conn).includes('活动连接'));assert.equal(nodes(conn,home.MetricNumber)[0].props.value,42);assert.equal(nodes(conn,home.HomeBadge)[0].props.color,'#1263ea');assert.ok(nodes(conn,'Image').some(i=>i.props.systemName==='chevron.right'))
   assert.equal(home.usageTone(0.5,'#9b6be3'),'#9b6be3');assert.equal(home.usageTone(0.85,'#9b6be3'),'#f59e0b');assert.equal(home.usageTone(0.95,'#9b6be3'),'#ef4444')
   const num=render(home.MetricNumber,{value:12.3,unit:'%',digits:1,running:false},true);assert.equal(num.props.monospacedDigit,true);unmount()
   assert.equal(home.CpuDetails,undefined);assert.equal(home.LiveCpuDetails,undefined)
   const source=fs.readFileSync(path.join(root,'home-ui.tsx'),'utf8');assert.ok(!source.includes('gradient('));assert.ok(!source.includes('shadow='));assert.ok(source.includes('#17965b'));assert.ok(source.includes('#3485eb'))
 })
 await test('CPU卡片正面展示型号、翻转背面展示系统信息五项且发行版后面版本号字号缩小完整显示',()=>{
   const w={release:'ImmortalWrt 25.12.1 r37978-cd0a012345',uptime:7450599,arch:'x86_64',kernel:'6.12.94',model:'LENOVO 10MUS1LH00',cpuModel:'Intel(R) Xeon(R) E-2286M  CPU @ 2.40GHz',temperature:41,cpus:[{id:'cpu',usage:0.6},...Array.from({length:16},(_,i)=>({id:'cpu'+i,usage:0.1}))]}
   const front=home.CpuCard({w,history:[0.6],running:false,flipped:false})
   assert.ok(text(front).includes('Intel(R) Xeon(R) E-2286M CPU @ 2.40GHz'));assert.ok(text(front).includes('41.0 °C'));assert.equal(nodes(front,home.GridPlot).length,1)
   const back=home.CpuSystemCard({w})
   assert.ok(text(back).includes('ImmortalWrt 25.12.1 r37978-cd0a012345'));assert.ok(text(back).includes('x86_64'));assert.ok(text(back).includes('16'));assert.ok(text(back).includes('6.12.94'));assert.ok(text(back).includes('LENOVO 10MUS1LH00'))
   const nameNode=nodes(back,'Text').find(n=>text(n)==='ImmortalWrt')
   const verNode=nodes(back,'Text').find(n=>text(n)==='25.12.1 r37978-cd0a012345')
   assert.ok(nameNode && verNode)
   assert.equal(nameNode.props.font,15);assert.equal(verNode.props.font,11.5);assert.ok(verNode.props.minimumScaleFactor<=0.6)
   deep(home.splitReleaseTitle('OpenWrt SNAPSHOT r28000-abcdef1234'),['OpenWrt','SNAPSHOT r28000-abcdef1234'])
   deep(home.splitReleaseTitle('OpenWrt'),['OpenWrt',''])
   deep(home.splitReleaseTitle(undefined),['系统版本未提供',''])
   const rows=nodes(back,'HStack').filter(n=>n.props.children[1]?.type==='Spacer'&&n.props.children[2]?.props?.multilineTextAlignment==='trailing')
   deep(rows.map(n=>[text(n.props.children[0]),text(n.props.children[2])]),[['时间',api.fmtUptime(w.uptime,true)],['架构','x86_64'],['核心','16'],['内核','6.12.94'],['设备','LENOVO 10MUS1LH00']])
   assert.ok(rows.every(n=>n.props.children[0].props.foregroundStyle==='label'))
 })
 await test('所有数值逐采样直接显示，无数字timer；曲线共用Canvas槽',async()=>{
   for(const running of [true,false])for(const value of [10,20,0,undefined,NaN]){
     const n=render(home.MetricNumber,{value,unit:'%',digits:1,running},true);await flush()
     assert.equal(text(n),(value===undefined||!Number.isFinite(value)?'--':value.toFixed(1))+'%');assert.equal(intervals.size,0);unmount()
   }
   const chart=render(home.GridPlot,{samples:[10,20,40],tone:'#3485eb',percent:true,running:true},true);await flush();assert.equal(intervals.size,0);assert.equal(chart.type,load('plot-view').InlineCanvasPlot);unmount()
 })
 await test('CPU卡片翻转/后台/切Tab: Root单采样链、无sheet详情、切Tab与切换来源重置正面',async()=>{
   responder=fixture;store.set('neko_controllers_v1',[device]);store.set('neko_active_v1',device.id)
   const rootOwner=owner(app.Root),page=owner(app.OverviewPage);rootOwner.render({});await settle();rootOwner.render({});await settle()
   const props={active:device,version:0,selected:true,onSwitch(){}};let view=page.render(props);await settle();view=page.render(props);await flush()
   const polling=()=>[...intervals.values()].filter(x=>x.ms===1000);assert.equal(polling().length,1);assert.equal(view.props.sheet,undefined)
   nodes(view,home.HomeDashboard)[0].props.onToggleCpu();view=page.render(props);await flush();assert.equal(nodes(view,home.HomeDashboard)[0].props.cpuFlipped,true);assert.equal(polling().length,1);assert.equal(nodes(view,home.HomeDashboard)[0].props.running,true)
   const dash=home.HomeDashboard(nodes(view,home.HomeDashboard)[0].props);assert.equal(nodes(dash,home.CpuCard)[0].props.running,true);assert.equal(nodes(dash,home.CpuCard)[0].props.flipped,true)
   emitScene('background');view=page.render(props);await flush();assert.equal(polling().length,0)
   emitScene('active');view=page.render(props);await flush();assert.equal(polling().length,1)
   nodes(view,home.HomeDashboard)[0].props.onToggleCpu();view=page.render(props);await flush();assert.equal(nodes(view,home.HomeDashboard)[0].props.cpuFlipped,false)
   nodes(view,home.HomeDashboard)[0].props.onToggleCpu();view=page.render(props);await flush();assert.equal(nodes(view,home.HomeDashboard)[0].props.cpuFlipped,true)
   page.render({...props,selected:false});await flush()
   view=page.render(props);await flush();assert.equal(nodes(view,home.HomeDashboard)[0].props.cpuFlipped,false)
   const next={...props,active:{...device,url:'http://fresh-home.invalid'}};store.set('neko_controllers_v1',[next.active]);rootOwner.render({});await settle();rootOwner.render({});await settle();view=page.render(next);await flush();view=page.render(next);await flush();view=page.render(next);await flush();view=page.render(next);assert.equal(nodes(view,home.HomeDashboard)[0].props.histories.up.length,0)
   page.close();rootOwner.close();await settle();assert.equal(intervals.size,0);assert.equal(sceneListeners.size,0)
 })
 console.log(count+' home dashboard regression groups passed; no real IO/native rendering')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
