const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
const logs=load('nikki-logs'),c={id:'nikki-log-test',kind:'openwrt',plugin:'nikki',name:'Router',url:'http://offline.invalid'}
let body='PRIVATE log body',failure=false,size=20,downloads=0
function respond(url,init){
 if(url.endsWith('/cgi-bin/cgi-download')){downloads++;return failure?{status:403,text:'PRIVATE secret response'}:{text:body}}
 const p=JSON.parse(init.body).params
 if(p[1]==='session')return {body:{result:[0,{ubus_rpc_session:'PRIVATE-session'}]}}
 assert.equal(p[1],'file');assert.equal(p[2],'stat');return {body:{result:[0,{type:'file',size,mtime:1700000000}]}}
}
;(async()=>{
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
 await test('page loads actual snapshots, refreshes, retains navigation; hidden/background pauses and source isolates',async()=>{
  responder=respond;let initial=render(logs.NikkiLogPage,{c,kind:'app'},true);assert.ok(!text(initial).includes('读取中'));assert.equal(nodes(initial,'ScrollView').length,0);const empty=nodes(initial,'Text').find(n=>text(n)==='尚无可显示的日志');assert.equal(empty.props.frame.minHeight,32);assert.equal(empty.props.frame.alignment,'leading');await flush();let t=render(logs.NikkiLogPage,{c,kind:'app'});assert.ok(text(t).includes(body));assert.equal(nodes(t,'ScrollView').length,1);assert.ok(text(t).includes('更新时间：'));assert.ok(!text(t).includes('文件修改时间'));assert.ok(!text(t).includes('已读取日志快照'));assert.ok(!text(t).includes('/var/log/nikki'));assert.ok(nodes(t,'Section').every(x=>!x.props.footer))
  t.props.onDisappear();let n=calls.length;await button(t,'刷新').props.action();await flush();assert.equal(calls.length,n)
  t.props.onAppear();await flush();assert.ok(calls.length>n)
  for(const fn of [...sceneListeners])fn('background');n=calls.length;await button(render(logs.NikkiLogPage,{c,kind:'app'}),'刷新').props.action();await flush();assert.equal(calls.length,n)
  for(const fn of [...sceneListeners])fn('active');await flush();assert.ok(calls.length>n)
  failure=true;await button(render(logs.NikkiLogPage,{c,kind:'app'}),'刷新').props.action();await flush();t=render(logs.NikkiLogPage,{c,kind:'app'});assert.ok(text(t).includes('暂无日志'));assert.ok(text(t).includes(body));failure=false
  t=render(logs.NikkiLogPage,{c:{...c,id:'unsupported',plugin:'other'},kind:'debug'});assert.ok(!text(t).includes(body));await flush();assert.ok(text(render(logs.NikkiLogPage,{c:{...c,id:'unsupported',plugin:'other'},kind:'debug'})).includes('不支持'));unmount()
 })
 await test('all three snapshots search locally by literal, case-insensitive line and restore exact text',async()=>{
  const original=body
  responder=respond
  for(const kind of ['app','core','debug']){
   body='  Alpha.[中文]  \r\n\r\nBeta\nALPHA.[中文]'
   const page=()=>render(logs.NikkiLogPage,{c,kind}), field=()=>nodes(page(),'TextField')[0].props
   const contents=()=>text(nodes(page(),'ScrollView')[0])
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
 await test('background during stat prevents subsequent download; no debug generation or remote writes',async()=>{
  let release;const wait=new Promise(r=>release=r);responder=(url,init)=>{const r=respond(url,init);if(url.endsWith('/ubus')&&JSON.parse(init.body).params[1]==='file')return {...r,wait};return r}
  render(logs.NikkiLogPage,{c,kind:'debug'},true);await flush();let d=downloads;for(const fn of [...sceneListeners])fn('background');release();await flush();assert.equal(downloads,d);unmount()
  assert.ok(!calls.some(x=>x.url.endsWith('/ubus')&&['debug','exec','write','remove'].includes(JSON.parse(x.init.body).params[2])))
 })
 console.log('All '+count+' Nikki log groups passed (mock IO only).')
})().catch(e=>{console.error(e);process.exitCode=1})
`,{require,__dirname,console,process},{filename:__filename})
