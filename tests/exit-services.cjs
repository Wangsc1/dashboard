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
 await test('10 个服务和同域辅助，禁止请求带出控制器头，受限不被辅助响应覆盖',async()=>{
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
 await test('出口 IP 页面整合：仅首次显示全测、分组、全部、计数、失败隔离和取消',async()=>{
  const draw=()=>render(pages.PhoneExitPage,{}),go=(t,title)=>button(t,title).props.action(),tool=(t,title)=>button(t.props.toolbar.topBarTrailing,title).props.action()
  calls.length=0;mock(demo);const first=render(pages.PhoneExitPage,{},true);await flush();assert.equal(calls.length,0)
  const sections=nodes(first,'Section');assert.equal(sections.length,4);assert.ok(sections.every(s=>!s.props.footer))
  assert.ok(text(sections[2]).includes('流媒体连通性'));assert.ok(text(sections[3]).includes('AI 服务连通性'))
  assert.equal(sections[2].props.children[1].props.children.length,3);assert.equal(sections[3].props.children[1].props.children.length,2)
  assert.ok(!/DeepSeek|Perplexity|隐私模式/.test(text(first)))
  for(const s of list)assert.ok(text(first).includes(s.name))
  const started=first.props.onAppear();first.props.onAppear();await started;assert.equal(calls.length,15)
  assert.ok(text(draw()).includes('可用 6 / 6')&&text(draw()).includes('可用 1 / 4'))
  draw().props.onDisappear();draw().props.onAppear();emitScene('inactive');emitScene('background');emitScene('active');await flush();assert.equal(calls.length,15);calls.length=0
  await go(first,'检测流媒体连通性');assert.equal(calls.length,7);assert.ok(text(draw()).includes('可用 6 / 6'));assert.ok(text(draw()).includes('匿名配置'))
  calls.length=0;await go(draw(),'检测AI 服务连通性');assert.equal(calls.length,7);assert.ok(text(draw()).includes('可用 1 / 4'));assert.ok(!text(draw()).includes('HTTP 403')&&text(draw()).includes('受限'));assert.ok(!text(draw()).includes('访问限制'));assert.ok(text(draw()).includes('可用 6 / 6'))
  const [media,ai]=nodes(draw(),'Section').slice(2)
  for(const flag of ['🇯🇵','🇭🇰','🇬🇧'])assert.ok(text(media).includes(flag))
  assert.ok(text(ai).includes('🇺🇸')&&text(ai).includes('🇩🇪')&&text(ai).includes('DE'))
  assert.equal(service.regionFlag('ZZ'),'');assert.equal(service.regionFlag(''),'');assert.equal(service.regionFlag('uk'),'🇬🇧')
  for(const group of [media,ai])assert.ok(!nodes(group,'Image').some(img=>img.props.systemName==='globe'))
  calls.length=0;await tool(draw(),'全部检测');assert.equal(calls.length,15);assert.ok(text(draw()).includes('未获取到有效结果'));assert.ok(text(draw()).includes('可用 1 / 4'))
  context.fetch=original;calls.length=0
  responder=()=>({body:{success:true,ip:'203.0.113.12',country_code:'HK',connection:{isp:'Fixture ISP'}}})
  assert.ok(!text(draw()).includes('网络状态'));await go(draw(),'检测出口 IP')
  assert.deepEqual(calls.map(c=>c.url),['https://ipwho.is/'])
  const updated=text(draw());for(const value of ['203.0.x.x','可用 6 / 6','可用 1 / 4'])assert.ok(updated.includes(value),value)
  const groups=nodes(draw(),'Section')
  for(const g of groups.slice(2))for(const row of g.props.children[1].props.children){
   assert.equal(row.props.children.length,2)
   for(const tile of row.props.children){assert.ok(!text(tile).includes('HTTP '));assert.ok(!text(tile).includes(' ms'))}
  }
  for(const mode of ['cancel','background','leave']){
   let release;const wait=new Promise(r=>release=r);mock(Object.fromEntries(list.map(s=>[s.id,{wait}])));calls.length=0
   const old=draw(),task=go(old,'检测流媒体连通性');await flush();assert.equal(calls.length,6);await go(old,'检测AI 服务连通性');assert.equal(calls.length,6)
   const stale=draw();if(mode==='cancel')tool(stale,'取消');else if(mode==='background'){emitScene('background');emitScene('active')}else{old.props.onDisappear();old.props.onAppear()}
   mock(demo);const retry=go(draw(),'检测流媒体连通性');tool(stale,'取消');await retry;assert.ok(text(draw()).includes('匿名配置'));release();await task;assert.ok(text(draw()).includes('匿名配置'));assert.equal(calls.length,13)
  }
  unmount();assert.equal(sceneListeners.size,0)
 })
 await test('AI 逐服务出口 IP、接入节点和纯净度：同 IP 复用，地址不符拒收，支持隐藏、取消和未知',async()=>{
  const normal=context.WebViewController,urls=[];let disposed=0,wrong=false,late
  const v6='2001:db8:1:2::9',v4='203.0.113.29'
  context.WebViewController=class{
   constructor(options){assert.equal(options.ephemeral,true)}
   async loadURL(url){if(url==='https://ipfinal.com/')return false;assert.ok(url.startsWith('https://ipfinal.com/ip/?q='));this.ip=decodeURIComponent(url.split('q=')[1]);urls.push(this.ip);return true}
   async evaluateJavaScript(script){
    if(late)await late
    const ip=wrong?'198.51.100.10':this.ip,score=this.ip===v4?'70':'80'
    const info={querySelector:q=>({textContent:q==='.hero-ip'?ip:score})}
    return vm.runInNewContext('(function(){'+script+'})()',{location:{origin:'https://ipfinal.com',pathname:this.ip===v4?'/ip':'/ip/'},document:{querySelector:q=>q==='#sec-info'?info:null}})
   }
   dispose(){disposed++}
  }
  context.fetch=async(url,init)=>{
   if(url.includes('cdn-cgi/trace')){
    const grok=url.includes('grok.com'),ip=grok?v4:url.includes('claude.ai')?v6:'2001:0db8:0001:0002:0000:0000:0000:0009'
    responder=()=>({text:'ip='+ip+'\ncolo='+(grok?'HKG':'NRT')+'\nloc='+(grok?'HK':'JP')+'\n',contentType:'text/plain'})
   }else responder=()=>({text:'ok',status:url.includes('grok')?403:200})
   const response=await original(url,init)
   if(!url.includes('gemini'))return response
   const fields={'x-client-ip':'10.0.0.1'}
   return {...response,headers:{get:key=>fields[key]??null}}
  }
  try{
   const draw=()=>render(pages.PhoneExitPage,{}),run=()=>button(draw(),'检测AI 服务连通性').props.action(),tiles=()=>nodes(draw(),'Section')[3].props.children[1].props.children.flatMap(r=>r.props.children).map(x=>text(x))
   const t=render(pages.PhoneExitPage,{},true);await flush();await t.props.onAppear();assert.equal(disposed,3);assert.equal(urls.length,2)
   const rows=tiles();for(const [i,row] of rows.entries()){assert.ok(row.includes('出口 IP')&&row.includes('纯净度'));assert.equal(row.replace('未匹配节点','').includes('节点'),i!==2)}
   for(const row of rows.slice(0,2))assert.ok(row.includes('NRT')&&row.includes('80 · 纯净')&&row.includes('/64'))
   assert.ok(!calls.some(r=>r.url==='https://gemini.google.com/cdn-cgi/trace'));assert.ok(rows[2].includes('可用'));assert.ok(!rows[2].includes('CleanIP'));assert.ok(rows[2].includes('未匹配节点')&&!rows[2].includes('10.0.0.1'));assert.ok(rows[3].includes('HKG')&&rows[3].includes('70 · 正常')&&rows[3].includes('受限')&&rows[3].includes('203.0.x.x'))
   assert.ok(!text(draw()).includes(v4)&&!text(draw()).includes(v6));const n=calls.length
   button(draw(),'显示完整 IP').props.action();assert.ok(tiles()[1].includes(v6)&&tiles()[3].includes(v4));button(draw(),'隐藏 IP').props.action();assert.equal(calls.length,n);assert.equal(urls.length,2)
   wrong=true;await run();assert.ok(text(draw()).includes('查询失败'));assert.ok(!text(draw()).includes('80 · 纯净')&&!text(draw()).includes('70 · 正常'));assert.ok(tiles()[3].includes('HKG'))
   wrong=false;let release;late=new Promise(resolve=>release=resolve);const task=run();await flush();assert.equal(urls.length,6);assert.ok(tiles()[0].includes('检测中'));button(draw().props.toolbar.topBarTrailing,'取消').props.action();assert.equal(disposed,7);release();await task;assert.ok(!text(draw()).includes('80 · 纯净'))
   assert.ok(!JSON.stringify([...store]).includes(v6));unmount()
  }finally{context.WebViewController=normal;context.fetch=original}
 })
 await test('Gemini 按本机 Mihomo 新增或复用连接取节点 IP，排除目标、他机和冲突；同款评分与隐私',async()=>{
  const normal=context.WebViewController,oldInterfaces=scripting.Device.networkInterfaces,lookups=[]
  const controller={kind:'clash',id:'gemini-route',url:'https://controller.invalid',name:'test'}
  const other={...controller,id:'other',url:'https://other.invalid'}
  const phone='192.0.2.30',address='203.0.113.73',v6='2001:db8:20:30::1',target='203.0.113.9'
  store.set('neko_controllers_v1',[controller,other]);store.set('neko_active_v1',controller.id);secrets.set('neko_secret_'+controller.id,'mock-token')
  scripting.Device.networkInterfaces=()=>({en0:[{address:phone,isInternal:false,family:'IPv4'},{address:'2001:db8::8',isInternal:false,family:'IPv6'}]})
  const flow=(id,ip,meta={},chain=['Tokyo','Auto','AI'])=>({id,chains:chain,upload:10,download:120,metadata:{host:'gemini.google.com',sourceIP:phone,destinationIP:target,destinationPort:'443',network:'tcp',remoteDestination:ip,...meta}})
  const old=flow('old','203.0.113.90'),unrelated=[old,flow('else','203.0.113.1',{sourceIP:'192.0.2.41'}),flow('other','203.0.113.2',{host:'chatgpt.com'}),flow('port','203.0.113.3',{destinationPort:80})]
  let after=[flow('new',address)],offset=0,status=200,wait=null,swap=false
  context.WebViewController=class{
   async loadURL(url){if(url==='https://ipfinal.com/')return false;this.ip=decodeURIComponent(url.split('q=')[1]);lookups.push(this.ip);return true}
   async evaluateJavaScript(){if(swap)store.set('neko_active_v1',other.id);return JSON.stringify([this.ip,'80'])}
   dispose(){}
  }
  context.fetch=async(u,init)=>{
   if(u===controller.url+'/connections'){
    const second=offset++%2===1;responder=()=>({body:{connections:second?[...unrelated,...after]:unrelated},responseWait:second?wait:null})
   }else if(u==='https://gemini.google.com/')responder=()=>({...demo.gemini,status,headers:{'x-client-ip':'203.0.113.99'}})
   else responder=()=>({status:404,text:'Not found',contentType:'text/html'})
   return original(u,init)
  }
  try{
   const draw=()=>render(pages.PhoneExitPage,{}),run=()=>button(draw(),'检测AI 服务连通性').props.action(),tile=()=>text(nodes(draw(),'Section')[3].props.children[1].props.children[1].props.children[0])
   calls.length=0;const t=render(pages.PhoneExitPage,{},true);await flush();emitScene('background');t.props.onAppear();assert.equal(calls.length,0);emitScene('active');emitScene('active');await flush();await flush()
   assert.equal(offset,2);assert.deepEqual(lookups,[address]);assert.ok(!calls.some(c=>/cleanip|favicon.ico|googlevideo/.test(c.url)))
   assert.ok(calls.filter(c=>c.url.endsWith('/connections')).every(c=>c.init.headers.Authorization==='Bearer mock-token'));assert.ok(calls.filter(c=>!c.url.endsWith('/connections')).every(c=>!c.init.headers.Authorization))
   for(const v of ['可用','🇩🇪','页面区域','出口 IP','203.0.x.x','80 · 纯净'])assert.ok(tile().includes(v),v)
   assert.ok(!/节点|网页版|API 地区|域名响应|AI Studio|CleanIP/.test(tile()));assert.ok(!tile().includes(address))
   const n=calls.length;button(draw(),'显示完整 IP').props.action();assert.ok(tile().includes(address));button(draw(),'隐藏 IP').props.action();assert.equal(calls.length,n)
   status=403;after=[{...old,download:231}];await run();assert.equal(lookups.at(-1),'203.0.113.90');assert.ok(tile().includes('受限'))
   status=200;after=[flow('ipv6','['+v6+']:443',{sourceIP:'2001:0db8:0:0:0:0:0:8',host:'',sniffHost:'Gemini.Google.Com.'})];await run();assert.equal(lookups.at(-1),v6);assert.ok(tile().includes('/64'))
   const before=lookups.length
   for(const invalid of [[],[flow('direct',address,{},['DIRECT','Auto'])],[flow('same',target)],[flow('local','10.0.0.1')],[flow('fake','198.18.6.1')],[flow('host','node.invalid')],[flow('a',address),flow('b',v6)]]){
    after=invalid;await run();assert.ok(tile().includes('未匹配节点')&&!tile().includes('80 · 纯净'))
   }
   assert.equal(lookups.length,before);after=[flow('new',address)];swap=true;await run();swap=false;assert.ok(!tile().includes('80 · 纯净'));store.set('neko_active_v1',controller.id)
   let release;wait=new Promise(r=>release=r);const task=run();await flush();button(draw().props.toolbar.topBarTrailing,'取消').props.action();const count=calls.length;emitScene('background');emitScene('active');release();await task;assert.equal(calls.length,count);assert.ok(!tile().includes('203.0.x.x'));assert.ok(!JSON.stringify([...store]).includes(address))
  }finally{unmount();context.WebViewController=normal;context.fetch=original;scripting.Device.networkInterfaces=oldInterfaces;store.delete('neko_controllers_v1');store.delete('neko_active_v1');secrets.delete('neko_secret_'+controller.id)}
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
   async loadURL(...args){urls.push(args);return ok}
   async evaluateJavaScript(script){assert.equal(script,ipFinal.finalSnapshot);const data=JSON.stringify(snapshot);if(late)await late;return data}
   dispose(){disposed++}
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
   assert.equal(urls.length,beforeAll+1);assert.equal(calls.length,15);assert.ok(text(draw()).includes('可用 6 / 6')&&text(draw()).includes('可用 1 / 4')&&text(card()).includes('49.8%'))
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
