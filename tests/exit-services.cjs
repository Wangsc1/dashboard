const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
context.TextDecoder=require('node:util').TextDecoder
const service=load('exit-services'),list=service.EXIT_SERVICES
const probe=async()=>{
 const results={};calls.length=0
 await service.inspectMedia({aborted:false},(id,value)=>{results[id]=value})
 return results
}
const original=context.fetch
const demo={
 netflix:{text:'{"requestCountry":{"id":"JP"}}'},disney:{headers:{region:'sg','physical-location':'TW'}},
 spotify:{text:'no market'},tiktok:{text:'{&quot;VRegion&quot;:&quot;HK&quot;}'},
 youtube:{text:'{"INNERTUBE_CONTEXT_GL":"TW"}'},prime:{text:'{"currentTerritory":"uk"}'},
 }
function mock(pages){
 context.fetch=async(url,init)=>{
  const entry=list.find(s=>s.url===url)
  const data=entry?pages[entry.id]||{}:url.includes('spclient.')?{body:{country:'FR',status:1},contentType:'application/json'}:{status:404}
  responder=()=>data
  const r=await original(url,init)
  if(data.broken)r.body.getReader=()=>({read:async()=>{throw Error('private data')},async cancel(){}})
  return {...r,url:data.url||url,headers:{get:key=>key==='content-type'?data.contentType||'text/html':data.headers?.[key]||null}}
 }
}
const cleanUrl='https://cleanip.io/ai'
const cleanData=()=>({ip:'2001:db8:20:30::1',region:'HK',rows:[['Claude','支持','success'],['ChatGPT / Codex','不支持','danger'],['Gemini App','支持','success'],['Gemini API','不支持','danger'],['匿名出口','未识别','success'],['地址类型','机房 IP','info']]})
;(async()=>{
 await test('六项流媒体和 Spotify 同域辅助不携带控制器请求头，地区及响应判定保持原样',async()=>{
  pref.saveHeaders('{"X-Private":"fixture"}');pref.savePreferences({headersEnabled:true})
  mock(demo);const r=await probe();assert.equal(calls.length,7);assert.equal(Object.keys(r).length,6)
  assert.deepEqual(Object.fromEntries(Object.entries(r).map(([id,v])=>[id,v.region])),{netflix:'JP',disney:'SG',spotify:'FR',tiktok:'HK',youtube:'TW',prime:'GB'})
  for(const s of list){const v=r[s.id];assert.equal(v.state,'可用');assert.equal(v.status,200);assert.ok(v.ms>=0&&v.source);assert.equal(calls.filter(c=>c.url===s.url).length,1)}
  assert.equal(r.spotify.source,'匿名配置');for(const c of calls){assert.deepEqual(c.init.headers,{'Cache-Control':'no-cache'});assert.equal(c.init.body,undefined);assert.equal(c.init.allowInsecureRequest,undefined)}
  pref.savePreferences({headersEnabled:false})
 })
 await test('流媒体地区冲突、空响应、超时、站外跳转与中止互相隔离',async()=>{
  mock({netflix:{text:'{"requestCountry":{}}',url:'https://netflix.com.evil.invalid/us/'},disney:{status:451},tiktok:{text:'{"VRegion":"JP","VRegion":"US"}'},youtube:{status:302},prime:{throw:'private failure'},spotify:{broken:true}})
  const r=await probe();assert.equal(r.netflix.state,'未知');assert.equal(r.netflix.region,'');assert.equal(r.disney.state,'受限');assert.equal(r.tiktok.region,'');assert.equal(r.youtube.state,'未知');assert.equal(r.prime.ms,null);assert.equal(r.prime.status,null);assert.equal(r.spotify.state,'未知');assert.ok(!JSON.stringify(r).includes('private'))
  assert.equal(calls.filter(c=>c.url.includes('primevideo.com')).length,1)
  mock({netflix:{url:'https://www.netflix.com/sg-zh/title/81215567'},prime:{text:'{"ratings":{"countryCode":"US"}}'}})
  const media=await probe();assert.equal(media.netflix.region,'SG');assert.equal(media.prime.region,'')
  calls.length=0;let release;const wait=new Promise(r=>release=r),gate={aborted:false},updates=[]
  mock(Object.fromEntries(list.map(s=>[s.id,{wait}])))
  const task=service.inspectMedia(gate,(id)=>updates.push(id));await flush();assert.equal(calls.length,6);gate.aborted=true;release();await task;assert.equal(calls.length,6);assert.equal(updates.length,0)
 })
 await test('空白的 200 不是可用，Data 块和原生流按限制解码并释放',async()=>{
  let released=0,opened=0
  context.fetch=async url=>{
   let done=false;opened++
   return {url,status:200,ok:true,headers:{get:()=>null},body:{getReader:()=>({
    async read(){if(done||url.includes('netflix'))return {done:true};done=true;return {done:false,value:{toUint8Array:()=>new Uint8Array([79,75])}}},
    async cancel(){},releaseLock(){released++}
   })}}
  }
  const r=await probe();assert.equal(r.netflix.state,'未知');assert.equal(r.netflix.reason,'响应为空');assert.equal(r.disney.state,'可用');assert.equal(released,opened)
 })
 await test('Mihomo 四路分流匹配、同址合并与 CleanIP 指定地址；不使用默认共享出口',async()=>{
  const normal=context.WebViewController,interfaces=scripting.Device.networkInterfaces,urls=[],queries=[]
  const controller={kind:'clash',id:'route',url:'https://controller.invalid',name:'test'},other={...controller,id:'other',url:'https://other.invalid'}
  const hosts=['claude.ai','chatgpt.com','gemini.google.com','generativelanguage.googleapis.com'],phone='192.0.2.30',v6='2606:4700:4700::1111'
  store.set('neko_controllers_v1',[controller,other]);store.set('neko_active_v1',controller.id);secrets.set('neko_secret_'+controller.id,'mock-token')
  scripting.Device.networkInterfaces=()=>({en0:[{address:phone,isInternal:false,family:'IPv4'},{address:'2001:db8::8',isInternal:false,family:'IPv6'}]})
  const flow=(id,i,ip,meta={},node='Tokyo')=>({id,chains:[node,'Auto','AI'],upload:10,download:120,metadata:{host:hosts[i],sourceIP:phone,destinationIP:'203.0.113.8',destinationPort:'443',network:'tcp',remoteDestination:ip,...meta}})
  const old=flow('old',1,'8.8.8.8'),baseline=[old,flow('idle',0,'8.8.4.4')]
  const sample=[flow('other',0,'4.4.4.4',{sourceIP:'192.0.2.41'}),flow('new',0,'1.1.1.1'),{...old,download:300},flow('app',2,'['+v6+']:443',{sourceIP:'2001:0db8:0:0:0:0:0:8',sniffHost:'Gemini.Google.Com.'}),flow('api',3,'2606:4700:4700:0:0:0:0:1111')]
  let after=sample,reads=0,mode='',wait=null,disposed=0
  context.WebViewController=class{
   constructor(options){assert.deepEqual(clone(options),{ephemeral:true})}
   async loadURL(...args){assert.equal(args.length,1);if(args[0]==='https://ipfinal.com/')return false;assert.equal(args[0],cleanUrl);urls.push(args[0]);this.ai=true;return true}
   async evaluateJavaScript(script){
    if(script.includes('button.click()')){
     const input=this.input??={value:'',dispatchEvent(){}},button={click:()=>{this.ip=input.value;queries.push(this.ip)}}
     const root={querySelector:q=>q==='.fcx__input'?input:q==='.fcx__submit'?button:null}
     return vm.runInNewContext('(function(){'+script+'})()',{location:{origin:'https://cleanip.io',pathname:'/ai'},Event:class{},document:{querySelector:q=>q==='.fcx--ai'?root:null}})
    }
    if(wait)await wait
    if(mode==='blocked')return null
    if(mode==='switch')store.set('neko_active_v1',other.id)
    const data=cleanData();data.ip=mode==='wrong'?'9.9.9.9':this.ip===v6?'2606:4700:4700:0:0:0:0:1111':this.ip
    data.region=this.ip==='1.1.1.1'?'JP':this.ip==='8.8.8.8'?'US':'HK'
    if(data.region==='US'){data.rows[1]=['ChatGPT / Codex','支持','success'];data.rows[4]=['匿名出口','VPN','danger']}
    if(data.region==='HK')data.rows[2]=['Gemini App','仅 Workspace','danger']
    return JSON.stringify(data)
   }
   dispose(){if(this.ai)disposed++}
  }
  mock(demo);const mediaFetch=context.fetch
  context.fetch=async(u,init)=>{
   if(u===controller.url+'/connections'){
    const pass=reads++%3;responder=()=>({body:{connections:pass?[...baseline,...after]:baseline}})
    return original(u,init)
   }
   if(hosts.some(host=>u==='https://'+host+'/')){responder=()=>({status:403});return original(u,init)}
   return mediaFetch(u,init)
  }
  try{
   const draw=()=>render(pages.PhoneExitPage,{}),go=(t,title)=>button(t,title).props.action(),tool=(t,title)=>button(t.props.toolbar.topBarTrailing,title).props.action()
   const media=()=>nodes(draw(),'Section')[2],ai=()=>nodes(draw(),'Section')[3],run=()=>go(draw(),'检测AI 服务连通性')
   const tiles=()=>ai().props.children[1].props.children.flatMap(r=>r.props.children).map(x=>text(x))
   calls.length=0;const first=render(pages.PhoneExitPage,{},true);await flush();assert.equal(calls.length+urls.length,0)
   assert.equal(nodes(first,'Section').length,4);assert.ok(text(media()).includes('流媒体连通性'));assert.ok(text(ai()).includes('AI 服务连通性'))
   const started=first.props.onAppear();first.props.onAppear();await started;assert.equal(reads,3);assert.equal(urls.length,1);assert.equal(disposed,1);assert.equal(queries.length,3);assert.equal(calls.length,15)
   assert.ok(calls.filter(c=>c.url.endsWith('/connections')).every(c=>c.init.headers.Authorization==='Bearer mock-token'));assert.ok(calls.filter(c=>!c.url.endsWith('/connections')).every(c=>!c.init.headers.Authorization))
   const rows=tiles();for(const [i,v] of [['Claude','🇯🇵','1.1.x.x','支持'],['ChatGPT / Codex','🇺🇸','8.8.x.x','VPN'],['Gemini App','🇭🇰','/64','仅 Workspace'],['Gemini API','🇭🇰','/64','不支持']].entries())for(const item of v)assert.ok(rows[i].includes(item),rows[i]+item)
   assert.ok(text(ai()).includes('地区支持 2 / 4'));assert.ok(!text(ai()).includes('共享出口'));assert.ok(!text(ai()).includes(v6));assert.ok(!JSON.stringify([...store]).includes(v6))
   for(const kind of ['WebView','NavigationLink','ScrollView'])assert.equal(nodes(ai(),kind).length,0)
   go(draw(),'显示完整 IP');assert.ok(text(ai()).includes(v6));go(draw(),'隐藏 IP');assert.ok(!text(ai()).includes(v6));assert.equal(urls.length,1)
   draw().props.onDisappear();draw().props.onAppear();emitScene('inactive');emitScene('background');emitScene('active');await flush();assert.equal(calls.length,15);assert.equal(urls.length,1);calls.length=0
   await go(draw(),'检测流媒体连通性');assert.equal(calls.length,7);assert.equal(urls.length,1);assert.ok(text(draw()).includes('可用 6 / 6')&&text(draw()).includes('匿名配置'))
   for(const flag of ['🇯🇵','🇭🇰','🇬🇧'])assert.ok(text(media()).includes(flag))
   assert.equal(service.regionFlag('ZZ'),'');assert.equal(service.regionFlag(''),'');assert.equal(service.regionFlag('uk'),'🇬🇧')
   for(const row of media().props.children[1].props.children){assert.equal(row.props.children.length,2);for(const tile of row.props.children)assert.ok(!/HTTP | ms/.test(text(tile)))}
   after=[flow('d',0,'8.8.8.8',{},'DIRECT'),flow('a',1,'1.1.1.1'),flow('b',1,'8.8.8.8'),flow('f',2,'198.18.0.1')];await run()
   assert.equal(queries.length,3);for(const item of ['直连','多条分流冲突','无有效节点 IP','未匹配连接'])assert.ok(text(ai()).includes(item),item)
   after=[flow('a',0,'203.0.113.8'),flow('b',1,'10.0.1.2'),flow('c',2,'node.invalid'),flow('d',3,'1.1.1.1',{sourceIP:'192.0.2.7'})];await run();assert.equal(queries.length,3)
   after=sample;mode='wrong';await run();assert.ok(text(ai()).includes('报告未取得'));assert.ok(!text(ai()).includes('🇯🇵'));mode='blocked';const n=queries.length;await run();assert.equal(queries.length,n+1);assert.ok(text(ai()).includes('1.1.x.x')&&text(ai()).includes('报告未取得'));assert.ok(text(media()).includes('可用 6 / 6'))
   mode='switch';await run();assert.ok(text(ai()).includes('未获取到本机分流'));assert.ok(!text(ai()).includes('1.1.x.x'));store.set('neko_active_v1',controller.id);mode=''
   for(const action of ['cancel','background','leave']){
    let release;wait=new Promise(r=>release=r);const old=run();await flush();await flush();const stale=draw();assert.ok(text(ai()).includes('检测中'))
    if(action==='cancel')tool(stale,'取消');else if(action==='background'){emitScene('background');emitScene('active')}else{stale.props.onDisappear();stale.props.onAppear()}
    wait=null;after=[flow('a',0,'8.8.8.8')];await run();release();await old;assert.ok(text(ai()).includes('8.8.x.x')&&!text(ai()).includes('/64'));assert.equal(disposed,urls.length);after=sample
   }
   context.fetch=original;calls.length=0;responder=()=>({body:{success:true,ip:'203.0.113.12',country_code:'HK',connection:{isp:'Fixture ISP'}}})
   await go(draw(),'检测出口 IP');assert.deepEqual(calls.map(c=>c.url),['https://ipwho.is/']);assert.ok(text(draw()).includes('203.0.x.x'))
  for(const mode of ['cancel','background','leave']){
   let release;const wait=new Promise(r=>release=r);mock(Object.fromEntries(list.map(s=>[s.id,{wait}])));calls.length=0
   const old=draw(),task=go(old,'检测流媒体连通性');await flush();assert.equal(calls.length,6);await go(old,'检测AI 服务连通性');assert.equal(calls.length,6)
   const stale=draw();if(mode==='cancel')tool(stale,'取消');else if(mode==='background'){emitScene('background');emitScene('active')}else{old.props.onDisappear();old.props.onAppear()}
   mock(demo);const retry=go(draw(),'检测流媒体连通性');tool(stale,'取消');await retry;assert.ok(text(draw()).includes('匿名配置'));release();await task;assert.ok(text(draw()).includes('匿名配置'));assert.equal(calls.length,13)
  }
  }finally{unmount();context.WebViewController=normal;context.fetch=original;scripting.Device.networkInterfaces=interfaces;store.delete('neko_controllers_v1');store.delete('neko_active_v1');secrets.delete('neko_secret_'+controller.id)}
  assert.equal(sceneListeners.size,0)
 })
 await test('IPFinal 原生完整信息、四项复用、隐私、失败和迟到结果隔离',async()=>{
  const urls=[],normal=context.WebViewController,ipFinal=load('ip-final')
  const sample={done:true,ip:'203.0.113.7',score:'70',confidence:'置信度 高',level:'正常',description:'存在少量风险信号，日常使用基本无碍',
   signals:[['good','注册地与使用地一致'],['bad','机房网络'],['bad','机器人流量偏高']],ranks:[['站内排名','#146,848/ 292,638'],['优于已查询 IP','49.8%'],['AS64512 内排名','#371/ 613']],
   rows:[['位置','香港',''],['ASN 号码','AS64512 - fixture.invalid',''],['ASN 归属','Fixture ISP','机房 / IDC'],['企业归属','Demo','机房 / IDC'],['实际用途','Web Hosting',''],['人机比例','',''],['邮编','—',''],['经纬度','22.2842, 114.1759',''],['详细信息','复制报告','']],
   ratio:['人类 38.9%','机器 61.1%'],factors:[['代理检测','VPN','2/5 命中','factor warn']],lists:['✓ 示例名单'],
   origin:'AS64512',bounds:'0 0 392 166',layout:[['AS64512','translate(12,46)',''],['AS64513','translate(244,46)','tier1'],['AS64514','translate(244,108)','tier1']],edges:[['M148,69 C194,69 194,69 240,69','transit']],
   paths:[[['AS64513','Demo Network']]],nodes:[['AS64512','Fixture',''],['AS64513','Demo','tier1'],['AS64514','Extra carrier','tier1']],pings:[['GitHub','89 ms'],['淘宝','23 ms']],sites:[['Cloudflare','2001:db8::1','示例',''],['示例','198.51.100.87','示例','']]}
  let disposed=0,ok=true,late,snapshot=sample
  context.WebViewController=class{
   constructor(options){assert.deepEqual(clone(options),{ephemeral:true})}
   async loadURL(...args){if(args[0]===cleanUrl){this.ai=true;return true}urls.push(args);return ok}
   async evaluateJavaScript(script){if(this.ai)return JSON.stringify(cleanData());assert.equal(script,ipFinal.finalSnapshot);const data=JSON.stringify(snapshot);if(late)await late;return data}
   dispose(){if(!this.ai)disposed++}
  }
  try{
   const draw=()=>render(pages.PhoneExitPage,{}),card=()=>nodes(draw(),'Section')[1],check=()=>button(card(),'检测 IPFinal').props.action(),pick=id=>nodes(card(),'Picker')[0].props.onChanged(id)
   const t=render(pages.PhoneExitPage,{},true);await flush();assert.equal(urls.length,0);await t.props.onAppear();assert.equal(disposed,1)
   for(const v of ['70','置信度 高','纯净度评分','正常','日常使用','优于已查询 IP','#146,848','292,638','49.8%','#371','613','38.9%','61.1%','注册地与使用地一致','22.2842, 114.1759','203.0.x.x','机房 / IDC'])assert.ok(text(card()).includes(v),v)
   assert.ok(!/复制报告|详细信息|收起报告|203.0.113.7|网络状态/.test(text(draw())))
   for(const kind of ['WebView','ScrollView','NavigationLink'])assert.equal(nodes(card(),kind).length,0)
   assert.equal(nodes(card(),'SVG').length,2);assert.ok(nodes(card(),'SVG')[0].props.code.includes('cx="150"'))
   assert.ok(text(card()).includes('Fixture ISP')&&text(card()).includes('AS64512 - fixture.invalid'))
   pick('sec-risk');assert.ok(text(card()).includes('2/5 命中'));assert.ok(!text(card()).includes('示例名单'))
   button(card(),'展开黑名单').props.action();assert.ok(text(card()).includes('示例名单'))
   button(card(),'收起黑名单').props.action();assert.ok(!text(card()).includes('示例名单'))
   pick('sec-bgp');const graph=nodes(card(),'SVG')[0].props.code
   assert.ok(graph.includes('M148,69')&&graph.includes('AS64514'))
   for(const v of ['本网络','AS64512','上游路径 1','AS64513','Demo Network','Tier 1'])assert.ok(text(card()).includes(v),v)
   assert.ok(!/AS64514|Extra carrier/.test(text(card())))
   pick('sec-net');assert.ok(text(card()).includes('89 ms'));assert.ok(!/网站分流出口|198.51|2001:/.test(text(card())))
   assert.equal(ipFinal.parseFinalSnapshot(JSON.stringify(sample)).sites,undefined)
   context.fetch=original;const lastCalls=calls.length,reportController=context.WebViewController
   let released=0,mode='ok',resume;const probes=[],stages=new Map()
   context.WebViewController=class{
    constructor(options){assert.equal(options.ephemeral,true)}
    async loadHTML(html){assert.ok(!html.includes('http'));return mode!=='fail'}
    async evaluateJavaScript(script){
     if(script.startsWith('return window.')){await flush();return this.state.dashboardTimings}
     if(mode==='hold')await new Promise(r=>resume=r)
     const w=this.state={};let ts=0
     const browser={window:w,performance:{now:()=>ts},AbortController:context.AbortController,setTimeout:(fn,ms)=>{assert.equal(ms,3000);return 1},clearTimeout(){},fetch:async(url,init)=>{
      probes.push([url,init]);const n=stages.get(url)||0;stages.set(url,n+1)
      if(url.includes('taobao'))throw Error('timeout')
     }}
     return vm.runInNewContext('(function(){'+script+'})()',browser)
    }
    dispose(){released++}
   }
   await button(card(),'刷新网络连通性').props.action()
   assert.equal(calls.length,lastCalls);assert.equal(stages.size,12);assert.equal(probes.length,84);assert.equal(released,1)
   assert.ok(probes.every(([url,init])=>init.cache==='no-store'&&init.mode==='no-cors'&&!init.headers&&!url.includes('ipfinal')))
   assert.ok(text(card()).includes('0 ms')&&text(card()).includes('超时'))
   mode='fail';await button(card(),'刷新网络连通性').props.action();assert.ok(text(card()).includes('刷新失败')&&text(card()).includes('0 ms'));assert.equal(released,2)
   mode='hold';const held=button(card(),'刷新网络连通性').props.action();await flush();emitScene('background');assert.equal(released,3);mode='ok';emitScene('active');resume();await held;await flush();await flush();assert.equal(released,4)
   context.WebViewController=reportController
   pick('sec-info');assert.ok(text(card()).includes('49.8%'));button(draw(),'显示完整 IP').props.action();assert.ok(text(card()).includes('203.0.113.7'));button(draw(),'隐藏 IP').props.action();assert.deepEqual(urls,[['https://ipfinal.com/']]);assert.ok(!JSON.stringify([...store]).includes('203.0.113.7'))
   snapshot={score:'0',done:true};await check();assert.ok(text(card()).includes('高风险'));assert.ok(!text(card()).includes('49.8%'))
   snapshot={score:'100',done:true};await check();assert.ok(text(card()).includes('极度纯净'));assert.ok(nodes(card(),'SVG')[0].props.code.includes('cx="294"'))
   snapshot={done:true,reportError:true,pings:sample.pings};await check();assert.ok(text(card()).includes('未返回 IP 报告'));pick('sec-net');assert.ok(text(card()).includes('89 ms'));pick('sec-info')
   ok=false;await check();assert.ok(text(card()).includes('读取失败'));ok=true;snapshot=sample
   await check();const complete=urls.length;pick('sec-risk');button(card(),'展开黑名单').props.action()
   emitScene('inactive');emitScene('background');draw().props.onDisappear();emitScene('active');draw().props.onAppear();await flush()
   assert.equal(urls.length,complete);assert.ok(text(card()).includes('示例名单'));pick('sec-info');assert.ok(text(card()).includes('49.8%'))
   const checkProgress=()=>{
    const header=card().props.children[0],right=nodes(header,'Button')[0]
    assert.equal(text(right).trim(),'检测中…');assert.equal(right.props.disabled,true)
    assert.equal(nodes(right,'ProgressView')[0].props.controlSize,'mini')
    assert.deepEqual(nodes(header,'Text').map(t=>text(t)),['IP 检测','IPFinal','检测中…'])
    assert.ok(!text(card()).includes('取消'));assert.ok(button(draw().props.toolbar.topBarTrailing,'取消'))
   }
   for(const action of ['cancel','background','disappear-first']){
    const count=urls.length;let release;snapshot={score:'11',done:true};late=new Promise(resolve=>release=resolve);const pending=check();await flush();late=null;snapshot=sample
    checkProgress()
    if(action==='cancel')button(draw().props.toolbar.topBarTrailing,'取消').props.action()
    if(action==='disappear-first')draw().props.onDisappear()
    emitScene('inactive');emitScene('background');emitScene('active');emitScene('active')
    if(action==='disappear-first')draw().props.onAppear()
    await flush();release();await pending;await flush()
    assert.equal(urls.length,count+(action==='cancel'?1:2));assert.equal(text(card()).includes('49.8%'),action!=='cancel');assert.ok(!text(card()).includes('11 '));assert.equal(disposed,urls.length)
   }
   const all=()=>button(draw().props.toolbar.topBarTrailing,'全部检测').props.action()
   mock(demo);const beforeAll=urls.length;calls.length=0;await all()
   assert.equal(urls.length,beforeAll+1);assert.equal(calls.length,8);assert.ok(text(draw()).includes('可用 6 / 6')&&text(draw()).includes('未获取到本机分流')&&text(card()).includes('49.8%'))
   let release;late=new Promise(resolve=>release=resolve);const manual=check();await flush();const both=all();await flush();await flush();assert.equal(urls.length,beforeAll+2);checkProgress();assert.ok(!text(nodes(draw(),'Section')[2]).includes('检测中'))
   release();await Promise.all([manual,both]);assert.ok(text(card()).includes('49.8%'))
   assert.equal(text(button(card(),'检测 IPFinal')).trim(),'重新检测');assert.equal(button(card(),'检测 IPFinal').props.disabled,false)
   late=new Promise(resolve=>release=resolve);const cancelling=all();await flush();checkProgress();button(draw().props.toolbar.topBarTrailing,'取消').props.action();emitScene('background');emitScene('active');release();await cancelling;await flush()
   assert.equal(urls.length,beforeAll+3);assert.ok(!text(card()).includes('纯净度评分'));assert.equal(disposed,urls.length)
   late=null;ok=false;await all();assert.ok(text(card()).includes('读取失败'));assert.ok(text(draw()).includes('可用 6 / 6'));ok=true
   assert.equal(ipFinal.parseFinalSnapshot('{"score":"999"}').score,null);assert.equal(ipFinal.parseFinalSnapshot('{"score":""}').score,null)
   assert.equal(ipFinal.parseFinalSnapshot(JSON.stringify({...sample,layout:[['bad','translate(12,46)','']]})).graph,null)
   unmount();assert.equal(disposed,urls.length)
  }finally{context.WebViewController=normal}
 })
 console.log(count+' exit service groups passed; mock only')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>unmount())
`,{require,__dirname,console,process},{filename:__filename})
