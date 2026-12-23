// Real page/hooks, API and IPFinal extraction script. All traffic and lifecycle events are simulated.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
context.TextDecoder=require('node:util').TextDecoder
const service=load('exit-services'),final=load('ip-final'),original=context.fetch
const draw=()=>render(pages.PhoneExitPage,{}),card=()=>nodes(draw(),'Section')[1]
const run=label=>button(draw(),label).props.action(),pick=value=>nodes(card(),'Picker')[0].props.onChanged(value)
const tool=label=>button(draw().props.toolbar.topBarTrailing,label).props.action
const open=async()=>{const t=render(pages.PhoneExitPage,{},true);await flush();await t.props.onAppear()}
function deferred(){let release;const wait=new Promise(resolve=>release=resolve);return {wait,release}}
function mock(pages={},trace={},phone={success:true,ip:'8.8.8.8'}){
 calls.length=0
 context.fetch=async(url,init)=>{
  const entry=service.EXIT_SERVICES.find(s=>s.url===url)
  const data=entry?pages[entry.id]||{text:'OK'}:url.includes('ipwho.is')?{body:phone}:trace[url.split('/')[2]]||{status:404}
  responder=()=>data
  const r=await original(url,init)
  return {...r,url,headers:{get:k=>k==='content-type'?(entry?'text/html':'text/plain'):data.headers?.[k]||null}}
 }
}
const snapshot={done:true,score:'76',ip:'8.8.8.8',pings:[['GitHub','20 ms']]}
function browser(read){
 const stats={opened:0,disposed:0,urls:[]}
 context.WebViewController=class{
  constructor(opts){stats.opened++;assert.equal(opts.ephemeral,true)}
  async loadURL(url){stats.urls.push(url);return true}
  async loadHTML(){return true}
  async evaluateJavaScript(script){return read(script)}
  dispose(){stats.disposed++}
 }
 return stats
}
function snapshotDOM({risk=true,graph=true,time='64 ms',busy=false}={}){
 const el=(single={},multi={},content='')=>({querySelector:k=>single[k]||null,querySelectorAll:k=>multi[k]||[],textContent:content,cloneNode(){return this},closest:()=>el(busy?{'button:disabled':{}}:{})})
 const label=t=>el({},{},t),row=el({'.k':label('位置'),'.v':label('东京')}),ping=el({'.name':label('GitHub'),'.ms':label(time)})
 const info=el({'.hero-ip':label('8.8.8.8'),'.score-big':label('83')},{'.info-list .info':[row]})
 const main=el({'#sec-info':info,'#sec-risk':el({},{'.chip':risk?[label('✓ 名单')]:[]}),
  '#sec-bgp':graph?el({'.box-body.muted':label('暂无上游路径')}):null,'#sec-net':el({},{'.ping-grid .ping':[ping]})})
 return vm.runInNewContext('(function(){'+final.finalSnapshot+'})()',{document:el({'#app main':main}),location:{origin:'https://ipfinal.com',pathname:'/'}})
}
;(async()=>{
 let finished=false
 process.once('beforeExit',()=>{if(!finished&&!process.exitCode){console.error('unresolved test');process.exitCode=1}})
 await test('11 IPv6 标签/尾符/歧义地址；切换隐私后四个分栏、地图及卡片无明文',async()=>{
  const addr='2001:4860:0:1:2:3:4:5',ip='2001:db8:0:1:2:3:4:5',mask='2001:0db8:0000:0001::/64'
  for(const label of ['IPv6:','AS64512:','节点A:','出口1:','IP:']){
   const src=label+ip+': 正常'
   assert.equal(final.finalText(src,true),label+mask+': 正常');assert.equal(final.finalText(src,false),src)
  }
  assert.ok(!final.finalText('AS64512:'+ip+':443',true).includes(ip));assert.equal(final.finalText(ip+':443',true),'IPv6 已隐藏')
  assert.equal(final.finalText('01:23:45 · 50%',true),'01:23:45 · 50%')
  const raw='IPv6:'+addr+': 正常',extra='AS64512:8.8.4.4'
  mock({},{},{success:true,ip:addr,city:raw,latitude:35,longitude:139});context.MapCameraPosition={region:o=>o}
  browser(()=>JSON.stringify({...snapshot,ip:addr,confidence:raw,level:extra,description:raw,signals:[['good',raw]],
   ranks:[[raw,extra+'/'+raw]],rows:[['位置',raw,extra]],factors:[[extra,raw,extra,'good']],lists:[raw],origin:'AS123',note:raw,
   paths:[[['AS123',extra]]],pings:[[raw,extra]]}))
  await open()
  for(const privacy of [true,false,true]){
   for(const tab of ['sec-info','sec-risk','sec-bgp','sec-net']){
    pick(tab);if(tab==='sec-risk'&&nodes(card(),'Button').some(b=>b.props.accessibilityLabel==='展开黑名单'))run('展开黑名单')
    const tree=JSON.stringify(unwrap(draw()))
    if(tab==='sec-risk')assert.ok(button(card(),'收起黑名单'))
    assert.equal(text(card()).includes(addr),!privacy,tab)
    assert.equal(tree.includes(addr),!privacy,tab);assert.equal(tree.includes('8.8.4.4'),!privacy,tab)
   }
   if(privacy&&store.get('dashboard_exit_mask_v1')===true)break
   run(privacy?'显示完整 IP':'隐藏 IP')
  }
  assert.ok(!JSON.stringify([...store]).includes(addr));unmount()
 })
 await test('35 主站和 trace 有分流：只采用同一份观测，评分与展示一致，保留主请求状态',async()=>{
  const main={text:'OK',headers:{'x-country-code':'US','x-client-ip':'8.8.8.8','cf-ray':'abcd-LAX'}}
  const trace={text:'loc=JP\nip=1.1.1.1\ncolo=NRT\n'}
  mock({chatgpt:main,claude:{status:429,headers:{'x-country-code':'US','cf-ray':'abcd-LAX'}},grok:{headers:{'x-client-ip':'8.8.8.8'}}},
   {'chatgpt.com':trace,'claude.ai':trace,'grok.com':trace})
  const seen=[],results={}
  await service.inspectServices('ai',{aborted:false},(id,value)=>results[id]=value,async ip=>{seen.push(ip);return ip==='8.8.8.8'?80:40})
  const fields=v=>[v.ip,v.region,v.node,v.purity]
  assert.deepEqual(fields(results.chatgpt),['8.8.8.8','US','LAX',80]);assert.match(results.chatgpt.reason,/出口不同/)
  assert.deepEqual(fields(results.claude),['1.1.1.1','JP','NRT',40]);assert.match(results.claude.reason,/请求限流.*出口不同/);assert.equal(results.claude.state,'受限')
  assert.deepEqual(fields(results.grok),['8.8.8.8','',undefined,80]);assert.deepEqual(seen.sort(),['1.1.1.1','8.8.8.8'])
  for(const id of ['chatgpt','claude','grok'])assert.match(results[id].verdict.text,/无法综合判定/)
  assert.deepEqual(clone(results.claude.routeConflict),{mainRegion:'US',traceRegion:'JP',usingTrace:true})
  assert.equal(results.chatgpt.routeConflict.usingTrace,false)
 })
 await test('36 挑战脚本、翻译与页面文案分离，真实限制和证据不足区分',async()=>{
  mock({chatgpt:{text:'<title>ChatGPT</title><article>ok</article><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>'},
   youtube:{text:'<title>Home</title><script>window.i18n={unsupported_country:"Not available in your country"}</script>'},
   prime:{text:'<title>Sorry</title><h1>This service is unavailable <b>in your region</b>.</h1>'},
   claude:{text:'<form id="challenge-form"></form>'},netflix:{text:'<script>window.messages={error:"access denied"}'},
   disney:{text:'<title>Loading...</title>'},tiktok:{text:'<style>/* cf-chl- */</style><!--access denied--><p>Home</p>'},
   grok:{text:'<h1>Verify that you are a human</h1>'},gemini:{text:'{}'}})
  const out={};await service.inspectServices('all',{aborted:false},(id,value)=>out[id]=value.state)
  for(const id of ['chatgpt','youtube','tiktok'])assert.equal(out[id],'可用',id)
  for(const id of ['prime','claude','grok'])assert.equal(out[id],'受限',id)
  for(const id of ['netflix','disney','gemini'])assert.equal(out[id],'未知',id)
 })
 await test('37 运行真实提取脚本：等待风险、拓扑与网络结果；超时显示部分，取消阻止晚到更新',async()=>{
  const partial=snapshotDOM({risk:false,graph:false,time:'…'}),complete=snapshotDOM()
  for(const state of [{risk:false},{graph:false},{busy:true},{time:'…'},{time:'...'}])assert.equal(JSON.parse(snapshotDOM(state)).done,false)
  assert.equal(JSON.parse(complete).done,true);assert.equal(JSON.parse(snapshotDOM({time:'超时'})).done,true)
  let n=0;mock();browser(script=>{assert.equal(script,final.finalSnapshot);return ++n===1?partial:complete})
  await open();assert.equal(n,2);pick('sec-net');assert.match(text(card()),/GitHub 64 ms/);pick('sec-bgp');assert.match(text(card()),/暂无可用的上游路径/)
  const stable=browser(()=>snapshotDOM({graph:false}));await run('检测 IPFinal');assert.match(text(card()),/未返回 BGP 拓扑/);assert.equal(stable.disposed,1)
  browser(()=>partial);await run('检测 IPFinal');assert.match(text(card()),/部分检测未完成/);pick('sec-net');assert.doesNotMatch(text(card()),/GitHub/)
  const gate=deferred();n=0;const stat=browser(async()=>{if(++n===1)return partial;await gate.wait;return complete})
  const task=run('检测 IPFinal');await flush();pick('sec-info');assert.match(text(card()),/83/);tool('取消')();assert.equal(stat.disposed,1)
  gate.release();await task;assert.match(text(card()),/已取消.*部分结果/);pick('sec-net');assert.doesNotMatch(text(card()),/64 ms|GitHub/);unmount()
 })
 await test('38 单独网络刷新可取消；旧回调不影响新刷新；服务和独立报告只需取消一次',async()=>{
  mock();browser(()=>JSON.stringify(snapshot));await open();pick('sec-net')
  let gate=deferred();const net=browser(async script=>{if(!script.startsWith('return window.'))return true;await gate.wait;return JSON.stringify(Array(12).fill(91))})
  const first=run('刷新网络连通性');await flush();const stale=tool('取消');stale();assert.equal(net.disposed,1);gate.release();await first
  assert.doesNotMatch(text(card()),/91 ms|刷新中/);assert.match(text(card()),/20 ms/)
  gate=deferred();const next=run('刷新网络连通性');await flush();stale();assert.equal(net.disposed,1);gate.release();await next;assert.match(text(card()),/91 ms/)
  const block=deferred(),held=Object.fromEntries(service.EXIT_SERVICES.map(s=>[s.id,{text:'OK',wait:block.wait}]))
  mock(held);const report=browser(async()=>{await block.wait;return JSON.stringify({...snapshot,score:'99'})})
  pick('sec-info');const pending=run('检测 IPFinal'),media=run('检测流媒体连通性');await flush();assert.equal(calls.length,6)
  tool('取消')();assert.equal(report.disposed,1);assert.ok(tool('全部检测'));emitScene('background');emitScene('active');block.release();await Promise.all([pending,media])
  assert.equal(report.opened,1);assert.equal(calls.length,6);assert.doesNotMatch(text(draw()),/99|检测中|可用 6 \/ 6/);unmount()
 })
 await test('44 格式检查不等于公网校验：私网、Fake-IP、示例地址均不展示为出口或发起评分',async()=>{
  const stats=browser(()=>JSON.stringify(snapshot)),reader=final.aiPurityReader();context.fetch=original
  const special=['0.0.0.0','10.1.2.3','127.0.0.1','100.64.0.1','169.254.1.1','172.31.0.1','192.168.10.11','192.0.2.1','198.18.0.10','198.19.255.255','198.51.100.1','203.0.113.1','224.0.0.1','255.255.255.255','::','::1','::ffff:808:808','fc00::1','fe80::1','ff00::1','2001:db8::1','2001:2::1','3fff:123::1']
  for(const ip of special){
   assert.equal(api.validExitAddress(ip),true,ip);assert.equal(api.publicExitAddress(ip),'',ip)
   responder=()=>({body:{success:true,ip}});await assert.rejects(api.checkPhoneExit({aborted:false}),/公网/)
   await reader.score(ip);const data=final.parseFinalSnapshot(JSON.stringify({...snapshot,ip}));assert.equal(data.ip,'');assert.equal(data.score,null)
  }
  assert.equal(stats.opened,0)
  for(const ip of ['8.8.4.4','198.20.0.1','172.32.0.1','100.128.0.1','2001:4860::1','2606:4700:4700::1111'])assert.equal(api.publicExitAddress(ip),ip)
  mock({gemini:{text:'OK',headers:{'x-client-ip':'198.18.0.10'}}},{'chatgpt.com':{text:'ip=198.19.0.10\nloc=US\ncolo=LAX\n'}})
  const scores=[],results={};await service.inspectServices('ai',{aborted:false},(id,v)=>results[id]=v,async ip=>scores.push(ip))
  assert.deepEqual(scores,[]);assert.ok(!results.gemini.ip&&!results.chatgpt.ip)
 })
 await test('45 短暂 inactive → active 不打断、不重复全测，真正后台中断明确提示',async()=>{
  let block=deferred();const held=()=>Object.fromEntries(service.EXIT_SERVICES.map(s=>[s.id,{text:'OK',wait:block.wait}]))
  mock(held());const stats=browser(()=>JSON.stringify(snapshot));const t=render(pages.PhoneExitPage,{},true);await flush();const task=t.props.onAppear();await flush()
  emitScene('inactive');emitScene('active');emitScene('active');block.release();await task;assert.equal(stats.opened,1);assert.equal(calls.length,17)
  assert.match(text(draw()),/可用 6 \/ 6/);assert.match(text(draw()),/可用 4 \/ 4/);assert.doesNotMatch(text(draw()),/已中断/)
  block=deferred();mock(held());const next=run('检测流媒体连通性');await flush();emitScene('inactive');emitScene('background');emitScene('active');block.release();await next
  assert.match(text(draw()),/检测已中断/);assert.equal(stats.opened,1);assert.equal(calls.length,6);unmount()
 })
 finished=true;console.log(count+' exit review groups passed; mock only')
})().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>unmount())
`,{require,__dirname,console,process},{filename:__filename})
