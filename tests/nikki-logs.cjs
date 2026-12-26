const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
const logs=load('nikki-logs'),details=load('router-details'),c={id:'nikki-log-test',kind:'openwrt',plugin:'nikki',name:'Router',url:'http://offline.invalid'}
let body='PRIVATE log body',failure=false,size=20,downloads=0
const blocks=tree=>nodes(nodes(tree,'Section')[1],'Text').filter(n=>n.props.fixedSize?.vertical).map(text)
function respond(url,init){
 if(url.endsWith('/cgi-bin/cgi-download')){downloads++;return failure?{status:403,text:'PRIVATE secret response'}:{text:body}}
 const p=JSON.parse(init.body).params
 if(p[1]==='session')return {body:{result:[0,{ubus_rpc_session:'PRIVATE-session'}]}}
 assert.equal(p[1],'file');assert.equal(p[2],'stat');return {body:{result:[0,{type:'file',size,mtime:1700000000}]}}
}
;(async()=>{
 const incomplete=()=>{console.error('incomplete after '+count);process.exitCode=1};process.once('beforeExit',incomplete)
 await test('three official paths: authenticated read-only CGI download, content only in memory',async()=>{
  responder=respond
  for(const kind of ['app','core','debug']){calls.length=0;const r=await api.readNikkiLog(c,kind);assert.equal(r.text,body);assert.equal(r.mtime,1700000000)
   const call=calls.find(x=>x.url.endsWith('/cgi-bin/cgi-download'));assert.ok(call.init.body.includes('path='+encodeURIComponent('/var/log/nikki/'+kind+'.log')))
   assert.ok(calls.every(x=>!x.url.endsWith('/ubus')||['session','file'].includes(JSON.parse(x.init.body).params[1])))
  }
  assert.ok(!JSON.stringify([...store.values()]).includes(body));assert.ok(!pref.exportLogs().includes(body))
 })
 await test('non-Nikki, invalid kind, missing/denied/large and invalid response fail honestly without secret exceptions',async()=>{
  calls.length=0;await assert.rejects(()=>api.readNikkiLog({...c,plugin:'openclash'},'app'));await assert.rejects(()=>api.readNikkiLog(c,'../../secret'));assert.equal(calls.length,0)
  failure=true;await assert.rejects(()=>api.readNikkiLog(c,'debug'),e=>!e.message.includes('PRIVATE'));failure=false
  size=3*1024*1024;let d=downloads;await assert.rejects(()=>api.readNikkiLog(c,'core'));assert.equal(downloads,d);size=20
  for(const text of ['<html>PRIVATE</html>','bad\0binary']){body=text;await assert.rejects(()=>api.readNikkiLog(c,'core'))}body=''
  assert.equal((await api.readNikkiLog(c,'app')).text,'');body='PRIVATE log body'
  responder=()=>({body:{result:[4]}});await assert.rejects(()=>api.readNikkiLog(c,'app'));responder=respond
 })
 await test('all three log pages keep a unified grouped page background and adaptive grouped rows',()=>{
  for(const kind of ['app','core','debug']){
   const t=render(logs.NikkiLogPage,{c,kind},true);assert.equal(t.props.background,'systemGroupedBackground');assert.equal(t.props.scrollContentBackground,'hidden');const sections=nodes(t,'Section');assert.equal(sections.length,2);assert.ok(sections.every(s=>s.props.listRowBackground.type==='RoundedRectangle'&&s.props.listRowBackground.props.fill==='secondarySystemGroupedBackground'));unmount()
  }
 })
 await test('日志中心统一入口：面板日志始终可用，实时与文件日志按控制器显示',async()=>{
  for(const source of [c,{...c,plugin:'openclash'},{...c,kind:'clash'},null]){
   if(source){
    const settings=render(ui.KernelConfigPage,{c:source},true)
    assert.ok(!text(settings).includes('日志级别'))
    assert.ok(!nodes(settings,'NavigationLink').some(n=>[logs.NikkiLogPage,logs.LiveLogsPage,logs.LogCenterPage,ui.LogsPage].includes(n.props.destination?.type)))
    unmount()
   }
   const settings=render(app.SettingsPage,{active:source,onChanged(){}},true)
   assert.ok(!nodes(settings,'NavigationLink').some(n=>n.props.destination?.type===ui.LogsPage))
   assert.ok(!/运行日志|面板日志/.test(text(settings)));unmount()
   const before=calls.length,more=render(pages.MorePage,{active:source,selected:false,onChanged(){}},true)
   const entries=nodes(more,'NavigationLink').map(n=>n.props.destination)
   assert.equal(entries.filter(d=>d.type===logs.LogCenterPage).length,1)
   assert.ok(!entries.some(d=>[logs.LiveLogsPage,logs.NikkiLogPage,ui.LogsPage].includes(d.type)))
   const dest=entries.find(d=>d.type===logs.LogCenterPage)
   const center=render(dest.type,dest.props,true);await flush()
   assert.equal(center.props.navigationTitle,'日志中心');assert.equal(calls.length,before)
   assert.deepEqual(nodes(center,'Section').map(n=>text(n.props.header)),source===c?['内核设置','实时日志','Nikki 日志文件','面板日志']:source?['内核设置','实时日志','面板日志']:['面板日志'])
   assert.equal(nodes(center,ui.KernelLogLevel).length,source?1:0)
   if(source){
    const link=nodes(more,'NavigationLink').find(n=>n.props.destination?.type===ui.KernelConfigPage)
    assert.ok(text(link).includes('端口 · TUN'));assert.ok(!text(link).includes('日志'))
    assert.equal(nodes(center,ui.KernelLogLevel)[0].props.c,source)
   }
   const links=nodes(center,'NavigationLink').map(n=>n.props.destination)
   assert.equal(links.at(-1).type,ui.LogsPage);assert.equal(links.filter(n=>n.type===ui.LogsPage).length,1)
   assert.ok(text(center).includes('面板日志'));assert.equal(links.length,source===c?5:source?2:1)
   if(source)assert.equal(links[0].type,logs.LiveLogsPage)
   assert.ok(links.slice(0,-1).every(n=>n.props.c===source))
   assert.deepEqual(links.slice(1,-1).map(n=>n.props.kind),source===c?['app','core','debug']:[])
   assert.ok(links.slice(1,-1).every(n=>n.type===logs.NikkiLogPage))
   const local=render(links.at(-1).type,{},true);await flush();assert.equal(local.props.navigationTitle,'面板日志');assert.equal(calls.length,before);unmount()
  }
 })
 await test('实时日志入口和详情均使用蓝色心电图标，保留各自尺寸',()=>{
  const center=render(logs.LogCenterPage,{c},true)
  const entry=nodes(center,'NavigationLink').find(n=>n.props.destination.type===logs.LiveLogsPage)
  const detail=render(logs.LiveLogsPage,{c},true)
  for(const [tree,size] of [[entry,30],[detail,32]]){
   const badge=nodes(tree,'Image')[0].props
   assert.deepEqual([badge.systemName,badge.foregroundStyle,badge.frame.width,badge.frame.height],['waveform.path.ecg','systemBlue',size,size])
   assert.deepEqual(badge.background.props.fill,home.tintSurface('systemBlue'))
  }
  unmount()
 })
 await test('日志中心内核级别：中文显示，只写 log-level，失败重试，切源旧回调不写，缺失不能写',async()=>{
  const dev={...c,id:'log-level-panel',kind:'clash'},other={...dev,id:'another-level-source'}
  const previous=responder,draw=(source=dev)=>render(ui.KernelLogLevel,{c:source})
  let fail=false,level='info';calls.length=0
  responder=(url,init)=>{
   assert.ok(url.endsWith('/configs'))
   if(init.method==='PATCH'){
    if(fail)return {status:500}
    level=JSON.parse(init.body)['log-level'];return {status:204}
   }
   return {body:{'log-level':level}}
  }
  try{
   const first=render(ui.KernelLogLevel,{c:dev},true);assert.ok(nodes(first,'Menu')[0].props.disabled);await flush()
   let tree=draw();assert.ok(text(tree).includes('日志级别'));assert.equal(text(nodes(tree,'Menu')[0].props.label).trim(),'信息')
   const click=(t,title)=>button(nodes(t,'Menu')[0],title).props.action()
   click(tree,'调试');await flush();assert.deepEqual(JSON.parse(calls.at(-1).init.body),{'log-level':'debug'});assert.equal(api.cachedKernelConfig(dev)['log-level'],'debug')
   fail=true;click(draw(),'警告');await flush();assert.ok(text(draw()).includes('保存失败'))
   fail=false;click(draw(),'警告');await flush();assert.equal(level,'warning');assert.ok(!text(draw()).includes('保存失败'))
   tree=draw();level=undefined;draw(other);await flush();const next=draw(other),before=calls.length
   assert.ok(nodes(next,'Menu')[0].props.disabled);assert.equal(text(nodes(next,'Menu')[0].props.label).trim(),'未提供')
   click(tree,'信息');click(next,'调试');await flush();assert.equal(calls.length,before)
  }finally{unmount();responder=previous}
 })
 await test('日志级别已缓存时慢读不灰显；选中立即显示，只在确认内核仍支持后写一次',async()=>{
  for(const mode of ['ok','missing','unknown','failed']){
   const dev={...c,id:'warm-level-'+mode,kind:'clash'},draw=()=>render(ui.KernelLogLevel,{c:dev})
   responder=()=>({body:{'log-level':'info'}});await api.loadConfig(dev);calls.length=0
   let release;const hold=new Promise(r=>release=r)
   responder=(url,init)=>init.method==='PATCH'?{status:204}:{status:mode==='failed'?503:200,body:{'log-level':mode==='ok'?'info':mode==='unknown'?'invalid':undefined},responseWait:hold}
   const first=nodes(draw(),'Menu')[0];assert.equal(first.props.disabled,false);await flush()
   button(nodes(draw(),'Menu')[0],'调试').props.action();await flush();assert.equal(text(nodes(draw(),'Menu')[0].props.label).trim(),'调试')
   assert.equal(calls.length,1);release();await flush();const writes=calls.filter(x=>x.init.method==='PATCH');assert.equal(writes.length,Number(mode==='ok'))
   if(mode==='ok')assert.deepEqual(JSON.parse(writes[0].init.body),{'log-level':'debug'});else assert.equal(nodes(draw(),'Menu')[0].props.disabled,true)
   unmount()
  }
  responder=respond
 })
 await test('page loads actual snapshots, refreshes, retains navigation; hidden/background pauses and source isolates',async()=>{
  details.selectDetailsSource(c);responder=respond;let initial=render(logs.NikkiLogPage,{c,kind:'app'},true);assert.ok(!text(initial).includes('读取中'));assert.equal(nodes(initial,'ScrollView').length,0);const empty=nodes(initial,'ProgressView')[0];assert.doesNotMatch(text(initial),/尚未读取|正在读取|尚无可显示/);assert.equal(empty.props.frame.minHeight,32);assert.equal(empty.props.frame.alignment,'leading');await flush();let t=render(logs.NikkiLogPage,{c,kind:'app'});assert.ok(text(t).includes(body));assert.equal(nodes(t,'ScrollView').length,0);assert.equal(blocks(t).join(''),body);assert.ok(text(t).includes('更新时间：'));assert.ok(!text(t).includes('文件修改时间'));assert.ok(!text(t).includes('已读取日志快照'));assert.ok(!text(t).includes('/var/log/nikki'));assert.ok(nodes(t,'Section').every(x=>!x.props.footer))
  t.props.onDisappear();let n=calls.length;await button(t,'刷新').props.action();await flush();assert.equal(calls.length,n)
  t.props.onAppear();await flush();assert.ok(calls.length>n)
  for(const fn of [...sceneListeners])fn('background');n=calls.length;await button(render(logs.NikkiLogPage,{c,kind:'app'}),'刷新').props.action();await flush();assert.equal(calls.length,n)
  for(const fn of [...sceneListeners])fn('active');await flush();assert.ok(calls.length>n)
  failure=true;await button(render(logs.NikkiLogPage,{c,kind:'app'}),'刷新').props.action();await flush();t=render(logs.NikkiLogPage,{c,kind:'app'});assert.ok(text(t).includes('读取权限'));assert.ok(text(t).includes('上次读取'));assert.ok(text(t).includes(body));failure=false
  t=render(logs.NikkiLogPage,{c:{...c,id:'unsupported',plugin:'other'},kind:'debug'});assert.ok(!text(t).includes(body));await flush();assert.ok(text(render(logs.NikkiLogPage,{c:{...c,id:'unsupported',plugin:'other'},kind:'debug'})).includes('不支持'));unmount()
 })
 await test('all three snapshots search locally by literal, case-insensitive line and restore exact text',async()=>{
  const original=body
  responder=respond
  for(const kind of ['app','core','debug']){
   body='  Alpha.[中文]  \r\n\r\nBeta\nALPHA.[中文]'
   const page=()=>render(logs.NikkiLogPage,{c,kind}), field=()=>nodes(page(),'TextField')[0].props
   const contents=()=>blocks(page()).join('')
   page();await flush();assert.equal(contents(),body);assert.ok(text(page()).includes('共 4 行'))
   const before=calls.length
   field().onChanged('alpha.[中文]');assert.equal(contents(),'  Alpha.[中文]  \r\nALPHA.[中文]');assert.ok(text(page()).includes('匹配 2 / 4 行'))
   field().onChanged('not-present');assert.ok(text(page()).includes('没有匹配的日志'));assert.ok(text(page()).includes('匹配 0 / 4 行'))
   button(page(),'清除搜索').props.action();assert.equal(contents(),body);assert.equal(calls.length,before)
   field().onChanged('beta');body='first\rBEta\n';button(page(),'刷新').props.action();await flush()
   assert.equal(contents(),'BEta\n');assert.ok(text(page()).includes('匹配 1 / 2 行'))
   const switched=render(logs.NikkiLogPage,{c:{...c,id:'changed'},kind})
   assert.equal(nodes(switched,'TextField')[0].props.value,'');assert.equal(nodes(switched,'ScrollView').length,0)
   unmount()
  }
  body=original
 })
 await test('核心日志 2479 行：分块限高、首尾翻页、超长行、完整检索和恢复',async()=>{
  const original=body,oldSize=size,draw=()=>render(logs.NikkiLogPage,{c,kind:'core'})
  body='cached-core-line';draw();await flush();unmount()
  const rows=Array.from({length:2479},(_,i)=>'line-'+(i+1)+' 中文 '+(i===23?'a'.repeat(1188)+'🙂'.repeat(3200):'x'.repeat(i%80))+(i%2?'\r\n':'\n'))
  body=rows.join('');size=require('node:buffer').Buffer.byteLength(body);let release;const wait=new Promise(r=>release=r)
  responder=(u,i)=>({...respond(u,i),wait})
  try{
   const cached=blocks(draw()).join('');assert.equal(cached,'cached-core-line');await flush();assert.equal(blocks(draw()).join(''),cached);assert.equal(nodes(draw(),'ProgressView').length,0);release();await flush();await flush()
   let tree=draw();assert.ok(text(tree).includes('共 2479 行'));assert.equal(nodes(tree,'ScrollView').length,0)
   const before=calls.length;let content='',pages=0
   while(true){
    const parts=blocks(tree);assert.ok(parts.length>0&&parts.length<=8);assert.ok(parts.every(t=>t.length<=1200&&!/[\uD800-\uDBFF]$/.test(t)))
    content+=parts.join('');pages++;assert.ok(pages<100)
    const next=button(tree,'下一页');if(next.props.disabled)break
    next.props.action();tree=draw()
   }
   assert.ok(pages>1);assert.equal(content,body);assert.ok(blocks(tree).join('').includes('line-2479 '))
   button(tree,'日志首页').props.action();assert.ok(blocks(draw())[0].startsWith('line-1 '))
   button(draw(),'日志末页').props.action();assert.ok(button(draw(),'下一页').props.disabled)
   nodes(draw(),'TextField')[0].props.onChanged('LINE-2479 ');assert.equal(blocks(draw()).join(''),rows.at(-1));assert.ok(text(draw()).includes('匹配 1 / 2479 行'))
   button(draw(),'清除搜索').props.action();assert.ok(blocks(draw())[0].startsWith('line-1 '));assert.equal(calls.length,before)
   body='';size=0;button(draw(),'刷新').props.action();await flush();await flush();assert.ok(text(draw()).includes('（空日志）'))
  }finally{release();unmount();body=original;size=oldSize;responder=respond}
 })
 await test('background during stat prevents subsequent download; no debug generation or remote writes',async()=>{
  let release;const wait=new Promise(r=>release=r);responder=(url,init)=>{const r=respond(url,init);if(url.endsWith('/ubus')&&JSON.parse(init.body).params[1]==='file')return {...r,wait};return r}
  render(logs.NikkiLogPage,{c,kind:'debug'},true);await flush();let d=downloads;for(const fn of [...sceneListeners])fn('background');release();await flush();assert.equal(downloads,d);unmount()
  assert.ok(!calls.some(x=>x.url.endsWith('/ubus')&&['debug','exec','write','remove'].includes(JSON.parse(x.init.body).params[2])))
 })
 const debugPage=()=>render(logs.NikkiLogPage,{c,kind:'debug'})
 const rpcCalls=()=>calls.filter(x=>x.url.endsWith('/ubus')).map(x=>JSON.parse(x.init.body).params.slice(1))
 const writes=()=>rpcCalls().filter(x=>x[0]==='luci.nikki'&&x[1]==='debug')
 function debugRouter(state){
  return (url,init)=>{
   if(!url.endsWith('/ubus'))return state.download||respond(url,init)
   const [,obj,method,args]=JSON.parse(init.body).params
   if(obj==='rc'&&method==='list')return {body:{result:[0,{nikki:{running:state.running}}]}}
   if(obj==='uci'&&method==='changes')return {body:{result:[0,{changes:[]}]}}
   if(obj==='uci'&&method==='get')return {body:{result:[0,{value:state.enabled}]},wait:state.hold}
   if(obj==='luci.nikki'&&method==='debug'){
    if(state.timeout)throw Error('PRIVATE network failure')
    if(state.reject)return {body:{result:[6]}}
    state.exists=state.success===true;return {body:{result:[0,{success:state.success}]}}
   }
   if(obj==='file'&&method==='stat'&&!state.exists)return {body:{result:[state.statCode||4]}}
   return respond(url,init)
  }
 }
 const settleLogs=async()=>{for(let i=0;i<5;i++)await flush()}
 await test('进入日志中心预取三种文件，首帧区分正文、空文件和缺失报告，重进无重复下载',async()=>{
  const dev={...c,id:'log-warm'},before=confirms.length
  details.selectDetailsSource(dev);calls.length=0
  responder=(url,init)=>{
   if(url.endsWith('/ubus')&&JSON.parse(init.body).params[3]?.path?.endsWith('/debug.log'))return {body:{result:[4]}}
   if(url.endsWith('/cgi-bin/cgi-download'))return {text:init.body.includes('core.log')?'':'private-plugin-entry'}
   return respond(url,init)
  }
  try{
   const center=render(logs.LogCenterPage,{c:dev},true);await flush();assert.equal(calls.length,0)
   center.props.onAppear();await settleLogs();const n=calls.length
   assert.equal(rpcCalls().filter(x=>x[1]==='stat').length,3);assert.equal(calls.filter(x=>x.url.endsWith('/cgi-bin/cgi-download')).length,2)
   assert.ok(rpcCalls().every(([o,m])=>o==='file'&&m==='stat'||o==='session'&&m==='login'))
   assert.equal(confirms.length,before);center.props.onDisappear();center.props.onAppear();await settleLogs();assert.equal(calls.length,n)
   for(const [kind,expected] of [['app','private-plugin-entry'],['core','（空日志）'],['debug','未找到调试报告']]){
    const draw=()=>render(logs.NikkiLogPage,{c:dev,kind})
    for(let i=0;i<2;i++){
     unmount();const first=draw();assert.ok(text(first).includes(expected),kind+': '+text(first));assert.equal(nodes(first,'ProgressView').length,0)
     await settleLogs();assert.equal(calls.length,n);assert.equal(nodes(draw(),'ProgressView').length,0)
    }
   }
   assert.ok(!JSON.stringify([...store]).includes('private-plugin-entry'));assert.ok(!pref.exportLogs().includes('private-plugin-entry'))
   now+=60000;let release;const wait=new Promise(r=>release=r)
   responder=(u,i)=>u.endsWith('/cgi-bin/cgi-download')?{text:'new-plugin-entry',responseWait:wait}:respond(u,i)
   const page=()=>render(logs.NikkiLogPage,{c:dev,kind:'app'});unmount();assert.match(text(page()),/private-plugin-entry/);await flush();assert.equal(nodes(page(),'ProgressView').length,0)
   release();await settleLogs();assert.match(text(page()),/new-plugin-entry/)
   secrets.set('neko_secret_'+dev.id,'rotated');assert.doesNotMatch(text(page()),/new-plugin-entry/);assert.equal(nodes(page(),'ProgressView').length,1)
  }finally{unmount();responder=respond;details.selectDetailsSource(c)}
 })
 await test('三种日志在途预取可由详情接管，不重复下载，切后台或切控制器后拒绝旧结果',async()=>{
  const observe=details.observeDetailsPhase()
  try{
   for(const kind of ['app','core','debug'])for(const action of ['open','background','switch']){
    const dev={...c,id:'log-flight-'+kind+action};details.selectDetailsSource(dev);calls.length=0
    let release;const hold=new Promise(r=>release=r),target=kind+'.log'
    const match=(u,i)=>u.endsWith('/cgi-bin/cgi-download')&&i.body.includes(target)
    responder=(u,i)=>match(u,i)?{text:'delayed-'+kind,responseWait:hold}:respond(u,i)
    const center=render(logs.LogCenterPage,{c:dev},true);await flush();center.props.onAppear();await settleLogs()
    const hits=()=>calls.filter(x=>match(x.url,x.init)).length;assert.equal(hits(),1)
    if(action==='open'){
     center.props.onDisappear();const draw=()=>render(logs.NikkiLogPage,{c:dev,kind});unmount();draw();await flush()
     const refresh=button(draw(),'刷新').props.action();await flush();assert.equal(hits(),1);release();await refresh;await settleLogs()
     assert.equal(blocks(draw()).join(''),'delayed-'+kind);assert.equal(hits(),1);assert.equal(nodes(draw(),'ProgressView').length,0)
    }else{
     if(action==='background')emitScene('background');else details.selectDetailsSource(c)
     release();await settleLogs();assert.equal(details.peekDetail(dev,'log:'+kind),undefined);unmount();emitScene('active')
    }
    assert.equal(writes().length,0);unmount()
   }
  }finally{unmount();emitScene('active');observe();responder=respond;details.selectDetailsSource(c)}
 })
 await test('三种文件日志打开和恢复期间始终保持刷新按钮亮度，连点合并为同一次读取',async()=>{
  for(const kind of ['app','core','debug']){
   const draw=()=>render(logs.NikkiLogPage,{c,kind});let hold,release;calls.length=0
   responder=(u,i)=>{const r=respond(u,i);return u.endsWith('/cgi-bin/cgi-download')?{...r,responseWait:hold}:r}
   for(const resume of [false,true]){
    const before=downloads;hold=new Promise(r=>release=r)
    if(resume){emitScene('background');emitScene('active')}else draw()
    await flush();const t=draw(),btn=button(t,'刷新');assert.equal(btn.props.disabled,false);assert.equal(downloads,before+1)
    if(kind==='debug')assert.equal(button(t,'生成并读取').props.disabled,false)
    if(resume)assert.equal(blocks(t).join(''),body)
    const jobs=[btn.props.action(),btn.props.action()];await flush();assert.equal(downloads,before+1)
    release();await Promise.all(jobs);await flush();assert.equal(downloads,before+1);assert.equal(blocks(draw()).join(''),body);assert.equal(writes().length,0)
   }
   unmount()
  }
  responder=respond
 })
 await test('慢读期间手动生成仍需独立确认，只生成一次，离页和后台不执行待发操作',async()=>{
  for(const mode of ['cancel','background','leave','accept']){
   let release;const hold=new Promise(r=>release=r),before=confirms.length;calls.length=0
   const route=debugRouter({exists:true,running:true,enabled:'1',success:true})
   responder=(u,i)=>{const r=route(u,i);return u.endsWith('/cgi-bin/cgi-download')?{...r,responseWait:hold}:r}
   debugPage();await flush();const press=button(debugPage(),'生成并读取').props.action;context.confirmResult=mode!=='cancel'
   const jobs=[press(),press()];await flush();assert.equal(confirms.length,before+1);assert.equal(writes().length,0)
   if(mode==='background')emitScene('background');if(mode==='leave')debugPage().props.onDisappear()
   release();await Promise.all(jobs);await flush();assert.equal(writes().length,Number(mode==='accept'));unmount()
  }
  responder=respond;context.confirmResult=true
 })
 await test('调试报告缺失时刷新只读，确认后运行与启用双检查、去重、生成一次并回读',async()=>{
  const state={running:true,enabled:'1',success:true};calls.length=0;responder=debugRouter(state)
  try{
   debugPage();await flush();assert.ok(text(debugPage()).includes('未找到调试报告'))
   await button(debugPage(),'刷新').props.action();assert.equal(writes().length,0)
   const press=button(debugPage(),'生成并读取').props.action
   context.confirmResult=false;const n=calls.length;await press();assert.equal(calls.length,n);assert.ok(confirms.at(-1).message.includes('覆盖'))
   context.confirmResult=true;calls.length=0;await Promise.all([press(),press()]);assert.equal(writes().length,1)
   assert.deepEqual(rpcCalls(),[['rc','list',{name:'nikki'}],['uci','changes',{config:'nikki'}],['uci','get',{config:'nikki',section:'config',option:'enabled'}],['uci','changes',{config:'nikki'}],['luci.nikki','debug',{}],['file','stat',{path:'/var/log/nikki/debug.log'}]])
   assert.equal(blocks(debugPage()).join(''),body);assert.ok(!text(debugPage()).includes('未找到调试报告'))
   await button(debugPage(),'刷新').props.action();assert.equal(writes().length,1)
   assert.ok(!JSON.stringify([...store.values()]).includes(body));assert.ok(!pref.exportLogs().includes(body))
   const app=render(logs.NikkiLogPage,{c,kind:'app'});await flush();assert.ok(!nodes(app,'Button').some(n=>n.props.title==='生成并读取'));await press();assert.equal(writes().length,1)
  }finally{unmount();context.confirmResult=true;responder=respond}
 })
 await test('未运行、未启用、无法确认、切源及后台期间拒绝生成',async()=>{
  for(const [running,enabled] of [[false,'1'],[undefined,'1'],[true,'0'],[true,undefined],[true,'true']]){
   calls.length=0;responder=debugRouter({running,enabled});debugPage();await flush();await button(debugPage(),'生成并读取').props.action()
   assert.ok(text(debugPage()).includes('未确认 Nikki'));assert.ok(!writes().length);unmount()
  }
  for(const change of ['source','background']){
   let release;const hold=new Promise(r=>release=r);calls.length=0;responder=debugRouter({running:true,enabled:'1',hold});debugPage();await flush()
   const task=button(debugPage(),'生成并读取').props.action();await flush();assert.ok(rpcCalls().some(x=>x[0]==='uci'))
   if(change==='source')render(logs.NikkiLogPage,{c:{...c,id:'other'},kind:'debug'});else for(const fn of [...sceneListeners])fn('background')
   release();await task;await flush();assert.ok(!writes().length);unmount()
  }
  responder=respond
 })
 await test('写请求被拒、超时或接口未确认不重发，错误不泄漏响应或显示虚假成功',async()=>{
  for(const [overrides,expected] of [[{reject:true},'没有生成'],[{timeout:true},'不要重复生成'],[{success:false},'未确认生成成功'],[{success:true,download:{status:500,text:'PRIVATE'}},'已生成，但读取未完成']]){
   calls.length=0;responder=debugRouter({running:true,enabled:'1',...overrides});debugPage();await flush();await button(debugPage(),'生成并读取').props.action()
   const t=text(debugPage());assert.ok(t.includes(expected),t);assert.ok(!t.includes('PRIVATE'));assert.equal(writes().length,1);unmount()
  }
  responder=respond
 })
 await test('调试文件缺失、受限、超限与下载失败互不混淆',async()=>{
  for(const [state,expected] of [[{statCode:4},'尚未生成'],[{statCode:6},'访问受限'],[{exists:true,download:{status:503}},'下载失败'],[{exists:true,large:true},'文件过大']]){
   calls.length=0;responder=debugRouter(state);const prev=size;if(state.large)size=2097153
   try{await assert.rejects(()=>api.readNikkiLog(c,'debug'),e=>e.status===expected);assert.equal(writes().length,0)}finally{size=prev}
  }
  responder=respond
 })
 process.off('beforeExit',incomplete)
 console.log('All '+count+' Nikki log groups passed (mock IO only).')
})().catch(e=>{console.error(e);process.exitCode=1})
`,{require,__dirname,console,process},{filename:__filename})
