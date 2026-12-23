// Real page owners, HTTP classifiers and IPFinal extraction; no device or real traffic.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
context.TextDecoder=require('node:util').TextDecoder
const service=load('exit-services'),final=load('ip-final'),network=load('exit-network')
const http=context.fetch,save=context.Storage.set,maskKey='dashboard_exit_mask_v1'
const report=JSON.stringify({done:true,score:'76',ip:'8.8.8.8',pings:[['GitHub','20 ms']]})
const draw=()=>render(pages.PhoneExitPage,props),card=()=>nodes(draw(),'Section')[1]
const run=label=>button(draw(),label).props.action(),cancel=t=>button(t.props.toolbar.topBarTrailing,'取消').props.action
const open=async()=>{const t=draw();await flush();await t.props.onAppear()}
let props={}
function deferred(){let release;const wait=new Promise(resolve=>release=resolve);return {wait,release}}
function mock(pages={},trace={}){
 context.fetch=async(url,init)=>{
  const site=service.EXIT_SERVICES.find(s=>s.url===url)
  const data=site?pages[site.id]||{text:'OK'}:url.includes('ipwho.is')?{body:{success:true,ip:'8.8.8.8'}}:trace[url.split('/')[2]]||{status:404}
  responder=()=>data
  const r=await http(url,init)
  return {...r,url,headers:{get:k=>k==='content-type'?(site?'text/html':'text/plain'):data.headers?.[k]||null}}
 }
}
function browser(read=()=>report){
 const stats={opened:0,disposed:0}
 context.WebViewController=class{
  constructor(opts){stats.opened++;assert.equal(opts.ephemeral,true)}
  async loadURL(url){this.url=url;return true}
  async loadHTML(){return true}
  async evaluateJavaScript(script){return read(script,this.url)}
  dispose(){stats.disposed++}
 }
 return stats
}
function snapshot({asn='Example',chip='✓ 完成',factor='',signal='正常',description='',tag='',note='',parts=[]}={}){
 const el=(single={},multi={},content='')=>({querySelector:k=>single[k]||null,querySelectorAll:k=>multi[k]||[],textContent:content,cloneNode(){return this},closest:()=>el(),classList:{contains:()=>false}})
 const label=t=>el({},{},t),row=(key,value)=>el({'.k':label(key),'.v':el({'.chip':label(tag)},{},value)})
 const desc=parts.length?{...label(parts.join('')),childNodes:[label(parts[0]),{nodeType:8,textContent:'v-if'},...parts.slice(1).map(label)]}:label(description)
 const info=el({'.hero-ip':label('8.8.8.8'),'.score-big':label('83'),'.lv-desc':desc},{'.signals li':[label(signal)],'.info-list .info':[row('位置','东京'),row('ASN 归属',asn),row('人机比例',''),row('邮编','—')]})
 const risk=el({},{'.chip':[label('✓ 名单'),label(chip)],'.factor':factor?[el({'.f-name':label('VPN'),'.f-state':label(factor)})]:[]})
 const ping=el({'.name':label('GitHub'),'.ms':label('54 ms')})
 const main=el({'#sec-info':info,'#sec-risk':risk,'#sec-bgp':el({'.box-body.muted':label('暂无上游路径'),'.bgp .note':label(note)}),'#sec-net':el({},{'.ping-grid .ping':[ping]})})
 return vm.runInNewContext('(function(){'+final.finalSnapshot+'})()',{document:el({'#app main':main}),location:{origin:'https://ipfinal.com',pathname:'/'}})
}
const cases=[]
function check(title,fn){cases.push([title,fn])}
check('E1 successful privacy changes survive stale reads, failed writes stay local',async()=>{
 store.set(maskKey,false);const pending=[]
 context.Storage.set=(k,v)=>k===maskKey?(pending.push(v),true):save(k,v)
 await open();assert.match(text(draw()),/8\.8\.8\.8/)
 run('隐藏 IP');unmount();await open();assert.match(text(draw()),/8\.8\.x\.x/);assert.doesNotMatch(text(draw()),/8\.8\.8\.8/)
 run('显示完整 IP');assert.equal(network.exitPrivacy(),false);run('隐藏 IP');assert.equal(network.exitPrivacy(),true)
 assert.deepEqual(pending,[true,false,true]);assert.equal(store.get(maskKey),false)
 for(const fail of [()=>false,()=>{throw Error('rejected')}]){
  context.Storage.set=fail;const n=alerts.length;run('显示完整 IP');assert.match(text(draw()),/8\.8\.8\.8/);assert.equal(alerts.length,n+1)
  unmount();await open();assert.match(text(draw()),/8\.8\.x\.x/)
 }
})
check('E2 a different route cannot promote or disqualify the main service',async()=>{
 const trace={text:'loc=JP\nip=1.1.1.1\ncolo=NRT\n'}
 mock({grok:{text:'<title>Grok</title>',headers:{'x-country-code':'CN'}},claude:{text:'OK',headers:{'x-country-code':'US'}},chatgpt:{text:'OK',headers:{'cf-ray':'abcd-LAX','x-country-code':'JP'}}},
  {'grok.com':trace,'claude.ai':{text:'loc=CN\nip=1.1.1.1\ncolo=HKG\n'},'chatgpt.com':trace})
 const results={};await service.inspectServices('ai',{aborted:false},(id,value)=>results[id]=value,async()=>95)
 for(const id of ['grok','claude','chatgpt'])assert.match(results[id].verdict.text,/无法综合判定/)
 const stats=browser((script,url)=>script===final.finalSnapshot?report:JSON.stringify([decodeURIComponent(url.split('q=')[1]),'95']))
 await open();const ai=text(nodes(draw(),'Section')[3]);assert.equal(stats.opened,2)
 assert.match(ai,/主站 CN/);assert.match(ai,/补查 JP/);assert.match(ai,/补查纯净度.*95/);assert.doesNotMatch(ai,/推荐使用|1\.1\.1\.1|NRT/)
})
check('E3 scene-caused hides restore interaction and report only; navigation hides do not',async()=>{
 const more=selected=>render(pages.MorePage,{active:null,selected,onChanged(){}})
 const retained=nodes(more(true),'NavigationLink').find(n=>n.props.destination?.type===pages.PhoneExitPage).props.destination
 await flush();assert.equal(retained.props.isSelected(),true);more(false);assert.equal(retained.props.isSelected(),false)
 more(true);assert.equal(retained.props.isSelected(),true);unmount();assert.equal(retained.props.isSelected(),false)
 for(const order of ['hide-first','scene-first','push','other-tab']){
  let selected=true;props={isSelected:()=>selected};calls.length=0
  const gate=deferred(),stats=browser(async()=>{if(stats.opened===1)await gate.wait;return report})
  const page=draw();await flush();const task=page.props.onAppear();await flush();const before=calls.length
  assert.equal(stats.opened,1);assert.equal(before,17)
  if(order==='scene-first')emitScene('inactive')
  page.props.onDisappear();if(order==='push')now+=1000
  if(order==='other-tab')selected=false
  emitScene('inactive');emitScene('background');now+=5000;emitScene('active');emitScene('active');await flush()
  gate.release();await task;assert.equal(calls.length,before)
  if(order==='push'||order==='other-tab'){
   assert.equal(stats.opened,1);assert.doesNotMatch(text(card()),/纯净度评分/)
   selected=true;draw().props.onAppear();await flush()
  }
  assert.equal(stats.opened,2);assert.equal(stats.disposed,2);assert.match(text(card()),/纯净度评分/)
  const masked=network.exitPrivacy();run(masked?'显示完整 IP':'隐藏 IP');assert.equal(network.exitPrivacy(),!masked)
  await button(draw().props.toolbar.topBarTrailing,'全部检测').props.action();assert.equal(calls.length,before+17)
  unmount();assert.equal(sceneListeners.size,0)
 }
})
check('E4 short HTTP 200 failures and challenges cannot be scored as usable',async()=>{
 mock({grok:{text:'<title>Service Unavailable</title><h1>Service Unavailable</h1>'},youtube:{text:'<title>YouTube</title><h1>Something went wrong</h1>'},
  tiktok:{text:'<title>TikTok</title><h1>Checking your browser before accessing TikTok.</h1>'},prime:{text:'<title>503 Service Unavailable</title><p>Please try again later</p>'},
  netflix:{text:'<title>Netflix</title><div>Something <b>went</b> wrong. Please try again later.</div>'},
  disney:{text:'<title>Disney+</title><script>window.i18n="Service Unavailable"</script><noscript>Checking your browser</noscript><h1>Welcome</h1>'},
  claude:{text:'<title>Claude</title><p>Loading...</p>'},chatgpt:{text:'<title>ChatGPT</title><h1>Welcome</h1><p>Learn how to report an error.</p>'}},
  {'grok.com':{text:'loc=JP\nip=1.1.1.1\ncolo=NRT\n'}})
 const out={};await service.inspectServices('all',{aborted:false},(id,v)=>out[id]=v,async()=>95)
 for(const id of ['grok','youtube','tiktok','prime','netflix','claude'])assert.notEqual(out[id].state,'可用',id)
 assert.equal(out.tiktok.state,'受限');assert.doesNotMatch(out.grok.verdict.text,/推荐/)
 for(const id of ['disney','chatgpt'])assert.equal(out[id].state,'可用',id)
})
check('E5 explicit loading in any displayed field waits; empty optional fields settle',async()=>{
 const done=snapshot();assert.equal(JSON.parse(done).done,true);assert.equal(JSON.parse(snapshot({description:'Example…'})).done,true)
 for(const field of [{asn:'检测中…'},{chip:'查询中'},{chip:'加载中…',factor:'正常'},{signal:'计算中'},{description:'Loading...'},{tag:'检测中'},{note:'加载中…'}])assert.equal(JSON.parse(snapshot(field)).done,false,JSON.stringify(field))
 const partial=snapshot({asn:'检测中…',chip:'检测中…'});let n=0
 browser(()=>++n===1?partial:done);await open();assert.equal(n,2);assert.match(text(card()),/Example/)
 n=0;browser(()=>{n++;return partial});await run('检测 IPFinal');assert.equal(n,96);assert.match(text(card()),/部分检测未完成/)
})
check('E6 adjacent DOM text and ambiguous runs protect IP addresses, not coordinates',async()=>{
 assert.ok(network.saveExitPrivacy(true))
 const raw=snapshot({parts:['IPv4','11.22.33.44'],signal:'AS645998.8.8.8'})
 assert.equal(JSON.parse(raw).description,'IPv4 11.22.33.44')
 for(const value of ['IPv411.22.33.44','AS645998.8.8.8','IPv4001.22.33.44']){
  assert.doesNotMatch(final.finalText(value,true),/\d+\.\d+\.\d+\.\d+/);assert.equal(final.finalText(value,false),value)
 }
 assert.equal(final.finalText('22.2842, 114.1759',true),'22.2842, 114.1759')
 browser(()=>raw);await open();assert.equal(network.exitPrivacy(),true);assert.doesNotMatch(text(card()),/11\.22\.33\.44|8\.8\.8\.8/)
 run('显示完整 IP');assert.match(text(card()),/11\.22\.33\.44/);assert.match(text(card()),/8\.8\.8\.8/)
 run('隐藏 IP');assert.doesNotMatch(text(card()),/11\.22\.33\.44|8\.8\.8\.8/)
})
check('E7 cancel resolves live parallel tasks before a rerender and ignores stale buttons',async()=>{
 await open()
 for(const kind of ['report','ping']){
  const gate=deferred();mock(Object.fromEntries(service.EXIT_SERVICES.map(s=>[s.id,{text:'OK',wait:gate.wait}])))
  if(kind==='ping')nodes(card(),'Picker')[0].props.onChanged('sec-net')
  const media=run('检测流媒体连通性');await flush();const tree=draw(),stop=cancel(tree)
  const stats=browser(async script=>{await gate.wait;return script===final.finalSnapshot?JSON.stringify({done:true,score:'99'}):JSON.stringify(Array(12).fill(91))})
  const extra=button(tree,kind==='report'?'检测 IPFinal':'刷新网络连通性').props.action();stop()
  assert.equal(stats.opened,1);assert.equal(stats.disposed,1);gate.release();await Promise.all([media,extra])
  assert.doesNotMatch(text(card()),/99|91 ms|刷新中/)
  const fresh=browser();const next=run('检测 IPFinal');stop();assert.equal(fresh.disposed,0);await next;assert.equal(fresh.disposed,1)
 }
})
check('E8 DNS label limits with optional root, invalid UI and API dispatch nothing',async()=>{
 context.fetch=http;responder=()=>({body:{Status:0}})
 const c={id:'mock',name:'mock',kind:'clash',url:'https://dns.invalid'},a='a'.repeat(63),b='b'.repeat(64)
 store.set('neko_controllers_v1',[c]);store.set('neko_active_v1',c.id)
 for(const name of [a+'.invalid','test.'+a+'.',[a,a,a,'x'.repeat(61)].join('.')+'.']){
  calls.length=0;await api.queryDNS(c,name,'A');assert.equal(calls.length,1);assert.equal(calls[0].url,c.url+'/dns/query?name='+name+'&type=A')
 }
 const dns=()=>render(pages.DNSPage,{c});dns();await flush()
 for(const name of [b+'.invalid','a.'+b+'.','a.'+b+'.invalid.',[a,a,a,'x'.repeat(62)].join('.')+'.']){
  calls.length=0;await assert.rejects(api.queryDNS(c,name,'A'));assert.equal(calls.length,0)
  const n=confirms.length;nodes(dns(),'TextField')[0].props.onChanged(name);await button(dns(),'查询').props.action()
  assert.equal(confirms.length,n);assert.equal(calls.length,0);assert.equal(alerts.at(-1).title,'输入无效')
 }
})
;(async()=>{
 let finished=false
 process.once('beforeExit',()=>{if(!finished&&!process.exitCode){console.error('unresolved test');process.exitCode=1}})
 for(const [name,fn] of cases){
  props={};mock();browser();calls.length=0
  try{await test(name,fn)}catch(e){console.error(name,e);process.exitCode=1}
  finally{unmount();context.Storage.set=save;store.delete(maskKey)}
 }
 finished=true;console.log(count+' exit audit groups passed; mock only')
})().catch(err=>{console.error(err);process.exitCode=1})
`,{require,__dirname,console,process},{filename:__filename})
