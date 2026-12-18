const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
context.TextDecoder=require('node:util').TextDecoder
const service=load('exit-services'),list=service.EXIT_SERVICES
const probe=async(group='all')=>{
 const results={};calls.length=0
 await service.inspectServices(group,{aborted:false},(id,value)=>{results[id]=value})
 return results
}
const original=context.fetch
const demo={
 netflix:{text:'{"requestCountry":{"id":"JP"}}'},disney:{headers:{region:'sg','physical-location':'TW'}},
 spotify:{text:'no market'},tiktok:{text:'{&quot;VRegion&quot;:&quot;HK&quot;}'},
 youtube:{text:'{"INNERTUBE_CONTEXT_GL":"TW"}'},prime:{text:'{"currentTerritory":"uk"}'},
 chatgpt:{status:403},claude:{status:429},gemini:{text:'window.WIZ_global_data={"vXmutd":'+JSON.stringify('%.@."DE","ZZ","fixture"]')+'};'},
 grok:{text:'<title>Just a moment</title>'}
}
function mock(pages,extras={}){
 context.fetch=async(url,init)=>{
  const entry=list.find(s=>s.url===url)
  const data=entry?pages[entry.id]||{}:url.includes('spclient.')?{body:{country:'FR',status:1},contentType:'application/json'}:{text:'colo=HKG\nloc=US\n',contentType:'text/plain',...extras}
  responder=()=>data
  const r=await original(url,init)
  if(data.broken)r.body.getReader=()=>({read(){throw Error('private data')},async cancel(){}})
  return {...r,url:data.url||url,headers:{get:key=>key==='content-type'?data.contentType||'text/html':data.headers?.[key]||null}}
 }
}
;(async()=>{
 await test('10 个服务与 4 个地区辅助来源，禁止请求带出控制器头，受限不被辅助响应覆盖',async()=>{
  pref.saveHeaders('{"X-Private":"fixture"}');pref.savePreferences({headersEnabled:true})
  mock(demo);const r=await probe()
  assert.equal(calls.length,14);assert.equal(Object.keys(r).length,10)
  assert.deepEqual(Array.from(list.filter(s=>s.group==='ai'),s=>s.name),['ChatGPT','Claude','Gemini','Grok'])
  assert.ok(calls.every(c=>!/deepseek|perplexity/i.test(c.url)))
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([id,v])=>[id,v.region])),{netflix:'JP',disney:'SG',spotify:'FR',tiktok:'HK',youtube:'TW',prime:'GB',chatgpt:'US',claude:'US',gemini:'DE',grok:'US'})
  for(const s of list){
   const v=r[s.id];assert.equal(v.state,['grok','chatgpt','claude'].includes(s.id)?'受限':'可用');assert.equal(v.status,demo[s.id].status||200);assert.ok(v.ms>=0&&v.source);assert.equal(calls.filter(c=>c.url===s.url).length,1)
  }
  assert.equal(r.spotify.source,'匿名配置');assert.equal(r.gemini.source,'页面区域');assert.equal(r.chatgpt.source,'同域观测')
  for(const c of calls){assert.ok(c.url.startsWith('https://'));assert.deepEqual(c.init.headers,{'Cache-Control':'no-cache'});assert.equal(c.init.body,undefined);assert.equal(c.init.allowInsecureRequest,undefined)}
  pref.savePreferences({headersEnabled:false})
 })
 await test('限制、未完成跳转、错误、超时、部分读取失败、冲突地区和错误域名隔离',async()=>{
  mock({netflix:{text:'{"requestCountry":{},"choices":[{"id":"US"}]}',url:'https://netflix.com.evil.invalid/us/'},disney:{status:451},tiktok:{text:'{"VRegion":"JP","VRegion":"US"}'},youtube:{status:302},prime:{throw:'private failure'},chatgpt:{status:503},claude:{broken:true,headers:{'x-country-code':'CA'}},gemini:{text:'not available in your country'},grok:{headers:{'x-region-code':'VA'},text:'verify you are human'}},{contentType:'text/html'})
  const r=await probe();assert.equal(r.netflix.state,'未知');assert.equal(r.netflix.region,'');assert.equal(r.disney.state,'受限');assert.equal(r.tiktok.region,'');assert.equal(r.youtube.state,'未知');assert.equal(r.prime.ms,null);assert.equal(r.prime.status,null)
  assert.equal(r.chatgpt.state,'失败');assert.equal(r.claude.state,'未知');assert.equal(r.claude.region,'CA');assert.equal(r.gemini.state,'受限');assert.equal(r.grok.region,'');assert.equal(r.grok.state,'受限');assert.ok(!JSON.stringify(r).includes('private'))
 })
 await test('分组独立检测，同站重定向、错误页面地区、六路并发与中止',async()=>{
  mock({netflix:{url:'https://www.netflix.com/sg-zh/title/81215567'},prime:{text:'{"ratings":{"countryCode":"US"}}'}})
  const media=await probe('media');assert.equal(Object.keys(media).length,6);assert.equal(media.netflix.region,'SG');assert.equal(media.prime.region,'');assert.ok(!media.chatgpt)
  mock(demo,{text:'loc=JP\nloc=US\n'});const ai=await probe('ai');assert.equal(Object.keys(ai).length,4);assert.equal(ai.chatgpt.region,'');assert.ok(!ai.netflix)
  calls.length=0;let release;const wait=new Promise(r=>release=r),gate={aborted:false},updates=[]
  mock(Object.fromEntries(list.map(s=>[s.id,{wait}])))
  const task=service.inspectServices('all',gate,(id)=>updates.push(id));await flush();assert.equal(calls.length,6);gate.aborted=true;release();await task;assert.equal(calls.length,6);assert.equal(updates.length,0)
 })
 await test('AI 连接失败仅补试一次，403/429 不重放，媒体不变，停止后不补试',async()=>{
  const attempts=id=>calls.filter(x=>x.url===list.find(s=>s.id===id).url)
  const pages={...demo,gemini:{throw:'timeout'},grok:{throw:'offline'},prime:{throw:'offline'}}
  mock(pages);const send=context.fetch
  context.fetch=async(url,init)=>{
   if(url.includes('gemini.google.com')&&attempts('gemini').length)pages.gemini=demo.gemini
   return send(url,init)
  }
  const r=await probe();assert.equal(attempts('gemini').length,2);assert.equal(r.gemini.state,'可用');assert.equal(r.gemini.region,'DE')
  assert.equal(attempts('grok').length,2);assert.equal(r.grok.state,'未知');assert.equal(r.grok.status,null)
  assert.ok(attempts('gemini').every(x=>x.init.timeout===12));assert.equal(attempts('prime').length,1);assert.equal(attempts('prime')[0].init.timeout,6.5)
  for(const id of ['chatgpt','claude']){assert.equal(attempts(id).length,1);assert.equal(r[id].state,'受限')}
  assert.equal(r.chatgpt.reason,'');assert.equal(r.claude.reason,'请求限流')
  const timer=context.setTimeout,gate={aborted:false};let resume;calls.length=0;mock({...demo,gemini:{throw:'timeout'}})
  try{
   context.setTimeout=fn=>{resume=fn};const task=service.inspectServices('ai',gate,()=>{});await flush();assert.equal(typeof resume,'function')
   gate.aborted=true;resume();await task;assert.equal(attempts('gemini').length,1)
  }finally{context.setTimeout=timer}
 })
 await test('空白的 200 不是可用，Data 块和原生流按限制解码并释放',async()=>{
  let released=0,opened=0
  context.fetch=async url=>{
   let done=false;opened++
   return {url,status:200,ok:true,headers:{get:()=>null},body:{getReader:()=>({
    async read(){if(done||url.includes('grok'))return {done:true};done=true;return {done:false,value:{toUint8Array:()=>new Uint8Array([79,75])}}},
    async cancel(){},releaseLock(){released++}
   })}}
  }
  const r=await probe('ai');assert.equal(r.grok.state,'未知');assert.equal(r.grok.reason,'响应为空');assert.equal(r.gemini.state,'可用');assert.equal(released,opened)
 })
 await test('出口 IP 页面整合：初始零请求、分组、全部、计数、失败隔离和取消',async()=>{
  const draw=()=>render(pages.PhoneExitPage,{}),go=(t,title)=>button(t,title).props.action(),tool=(t,title)=>button(t.props.toolbar.topBarTrailing,title).props.action()
  calls.length=0;mock(demo);const first=render(pages.PhoneExitPage,{},true);await flush();first.props.onAppear();assert.equal(calls.length,0)
  const sections=nodes(first,'Section');assert.equal(sections.length,5);assert.ok(sections.every(s=>!s.props.footer))
  assert.ok(text(sections[3]).includes('流媒体连通性'));assert.ok(text(sections[4]).includes('AI 服务连通性'))
  assert.equal(sections[3].props.children[1].props.children.length,3);assert.equal(sections[4].props.children[1].props.children.length,2)
  assert.ok(!/DeepSeek|Perplexity|隐私模式/.test(text(first)))
  for(const s of list)assert.ok(text(first).includes(s.name))
  await go(first,'检测流媒体连通性');assert.equal(calls.length,7);assert.ok(text(draw()).includes('可用 6 / 6'));assert.ok(text(draw()).includes('匿名配置'))
  calls.length=0;await go(draw(),'检测AI 服务连通性');assert.equal(calls.length,7);assert.ok(text(draw()).includes('可用 1 / 4'));assert.ok(text(draw()).includes('HTTP 403'));assert.ok(!text(draw()).includes('访问限制'));assert.ok(text(draw()).includes('可用 6 / 6'))
  calls.length=0;await tool(draw(),'全部检测');assert.equal(calls.length,16);assert.ok(text(draw()).includes('未获取到有效结果'));assert.ok(text(draw()).includes('可用 1 / 4'))
  context.fetch=original;calls.length=0;scripting.Device.networkInterfaces=()=>({utun2:[{address:'10.0.0.1',family:'IPv4',isInternal:false}]})
  responder=url=>url.includes('3322')?{text:'198.51.100.55'}:{body:{success:true,ip:'203.0.113.12',country_code:'HK',connection:{isp:'DATAWAVE GLOBAL LLC'}}}
  const status=nodes(draw(),'Section')[1];assert.ok(text(status).includes('网络状态'));await go(status,'检测网络状态')
  assert.deepEqual(calls.map(c=>c.url),['https://ipwho.is/','https://ip.3322.net/'])
  const updated=text(draw());for(const value of ['203.0.x.x','已连接','原生 · 非家宽','48%','可用 6 / 6','可用 1 / 4'])assert.ok(updated.includes(value),value)
  const groups=nodes(draw(),'Section'),track=nodes(groups[1],'GeometryReader')[0].props.children[0]({size:{width:100}})
  const risk=nodes(track,'RoundedRectangle')[1];assert.equal(risk.props.frame.width,48);assert.equal(risk.props.fill,'systemOrange')
  for(const g of groups.slice(3))for(const row of g.props.children[1].props.children){
   assert.equal(row.props.children.length,2)
   for(const tile of row.props.children){assert.ok(text(tile).includes('HTTP '));assert.ok(text(tile).includes(' ms'))}
  }
  for(const mode of ['cancel','background','leave']){
   let release;const wait=new Promise(r=>release=r);mock(Object.fromEntries(list.map(s=>[s.id,{wait}])));calls.length=0
   const old=draw(),task=go(old,'检测流媒体连通性');await flush();assert.equal(calls.length,6);await go(old,'检测AI 服务连通性');assert.equal(calls.length,6)
   const stale=draw();if(mode==='cancel')tool(stale,'取消');else if(mode==='background'){emitScene('background');emitScene('active')}else{old.props.onDisappear();old.props.onAppear()}
   mock(demo);const retry=go(draw(),'检测流媒体连通性');tool(stale,'取消');await retry;assert.ok(text(draw()).includes('匿名配置'));release();await task;assert.ok(text(draw()).includes('匿名配置'));assert.equal(calls.length,13)
  }
  unmount();assert.equal(sceneListeners.size,0)
 })
 await test('IPFinal 在出口页内独立展开，切换四项不重复加载，失败、收起、切后台和离页安全释放',async()=>{
  const urls=[],targets=[],normal=context.WebViewController
  let disposed=0,ok=true,ctrl,late,ready=true
  context.WebViewController=class{
   constructor(options){assert.deepEqual(clone(options),{ephemeral:true});ctrl=this}
   async loadURL(...args){urls.push(args);if(late)await late;return ok}
   async evaluateJavaScript(script){
    const doc={head:{append(){}},getElementById:()=>null,createElement:()=>({}),querySelector:()=>({querySelector:id=>{targets.push(id);return ready}})}
    return vm.runInNewContext('(function(){'+script+'})()',{location:{origin:'https://ipfinal.com',pathname:'/'},document:doc,window:{scrollTo(){}}})
   }
   dispose(){disposed++}
  }
  try{
   const draw=()=>render(pages.PhoneExitPage,{}),card=()=>nodes(draw(),'Section')[2],check=()=>button(card(),'检测 IPFinal').props.action(),web=()=>nodes(card(),'WebView')[0]
   const pick=id=>nodes(card(),'Picker')[0].props.onChanged(id)
   const t=render(pages.PhoneExitPage,{},true);await flush();t.props.onAppear();assert.equal(ctrl,undefined)
   assert.ok(text(card()).includes('完整 IP'));assert.equal(nodes(t,'NavigationLink').length,0);assert.equal(web(),undefined)
   pick('sec-risk');assert.equal(urls.length,0);await check();assert.equal(web().props.controller,ctrl);assert.equal(targets[0],'#sec-risk')
   for(const [id,title] of [['sec-info','IP 信息'],['sec-risk','风险检测'],['sec-bgp','BGP 拓扑'],['sec-net','网络检测']]){
    assert.ok(text(card()).includes(title));ready=false;pick(id);await Promise.resolve();ready=true;await flush()
    assert.equal(targets.at(-1),'#'+id);assert.equal(web().props.frame.height,id==='sec-bgp'?460:390)
   }
   assert.deepEqual(urls,[['https://ipfinal.com/']]);assert.equal(nodes(draw(),'NavigationLink').length,0)
   ready=false;pick('sec-bgp');await flush();assert.equal(web().props.frame.height,1)
   ready=true;pick('sec-info');await flush();assert.equal(web().props.frame.height,390)
   button(card(),'收起报告').props.action();assert.equal(disposed,1);assert.equal(web(),undefined)
   ok=false;await check();assert.ok(text(card()).includes('加载失败'));assert.equal(disposed,2)
   ok=true;await check();assert.ok(!text(card()).includes('加载失败'));emitScene('background');assert.equal(web(),undefined);assert.equal(disposed,3);emitScene('active')
   let release;late=new Promise(resolve=>release=resolve);const pending=check();const before=targets.length;button(card(),'取消检测').props.action();release();await pending;assert.equal(targets.length,before);assert.equal(disposed,4)
   await check();draw().props.onDisappear();assert.equal(web(),undefined);unmount();assert.equal(disposed,5)
  }finally{context.WebViewController=normal}
 })
 console.log(count+' exit service groups passed; mock only')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>unmount())
`,{require,__dirname,console,process},{filename:__filename})
