// Real API paths with synthetic Storage, Keychain, fetch and clock only.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
let seq=0,failed=0
const wrt=()=>({id:'review-'+(++seq),name:'Mock',kind:'openwrt',url:'http://mock.invalid',plugin:'nikki',username:'root'})
const clash=()=>({...wrt(),kind:'clash'})
const input={name:'Mock',host:'mock.invalid',port:80,https:false,username:'root',plugin:'nikki',auto:false,cport:9090}
const save=(props={})=>api.saveController({...input,...props},'fixture','demo')
const gate=()=>{let release;const wait=new Promise(r=>release=r);return {wait,release}}
const ok=(payload={})=>({body:{result:[0,payload]}})
const login=(sid='fixture')=>ok({ubus_rpc_session:sid})
const denied={body:{result:[6]}}
const rpc=fn=>{responder=(url,init)=>{const [sid,obj,method,args]=JSON.parse(init.body).params;return obj==='session'?login():fn(method,args,sid,obj)}}
const actions=()=>calls.filter(x=>x.url.endsWith('/ubus')).map(x=>JSON.parse(x.init.body).params[2])
const check=async(title,fn)=>{calls.length=0;try{await test(title,fn)}catch(e){console.error('FAIL',title,e.message);failed++}}
;(async()=>{
 await check('Storage/Keychain failures never silently pair new credentials with the old controller',async()=>{
  const c=save(),old=clone([...store]),auth=clone([...secrets]),write=context.Keychain.set
  try{
   failStorage=true;assert.throws(()=>api.saveController({...input,id:c.id,host:'other.invalid'},'other','other'));assert.throws(()=>api.removeController(c.id))
   failStorage=false;assert.deepEqual([...secrets],auth)
   context.Keychain.set=(k,v)=>k==='neko_csecret_'+c.id?false:write(k,v)
   assert.throws(()=>api.saveController({...input,id:c.id,host:'other.invalid'},'other','other'))
   assert.deepEqual([...secrets],auth);assert.deepEqual([...store],old)
  }finally{failStorage=false;context.Keychain.set=write;api.removeController(c.id)}
 })
 await check('same URL plugin or port edits and removal invalidate stale derived handles before I/O',async()=>{
  const c=save(),old=await api.resolveClash(c),next=save({id:c.id,cport:9091,plugin:'mihomo'})
  responder=()=>({body:{version:'test'}});await assert.rejects(api.coreVersion(old),/已改变/);await assert.rejects(api.resolveClash(c),/已改变/)
  const fresh=await api.resolveClash(next);api.removeController(c.id)
  await assert.rejects(api.coreVersion(fresh),/已改变/);await assert.rejects(api.loadWrtInterfaces(next),/已改变/);assert.equal(calls.length,0)
 })
 await check('a removed controller cannot issue a write after its login finishes',async()=>{
  const c=save(),g=gate();responder=()=>({...login(),wait:g.wait});const p=api.nikkiService(c,'restart');await flush();api.removeController(c.id);g.release()
  await assert.rejects(p);assert.deepEqual(actions(),['login'])
 })
 await check('only an actual ubus ACCESS allows read re-login; writes never replay',async()=>{
  for(const [fn,verb] of [[c=>api.frpAction(c,'restart'),'init'],[c=>api.dockerAction(c,'a'.repeat(12),'restart'),'restart']]){
   calls.length=0;rpc(()=>denied);await assert.rejects(fn(wrt()));assert.deepEqual(actions(),['login',verb])
  }
  calls.length=0;let n=0;rpc(()=>++n===1?denied:ok({interface:[]}));await api.loadWrtInterfaces(wrt());assert.deepEqual(actions(),['login','dump','login','dump'])
  calls.length=0;rpc(()=>({throw:'ACCESS'}));await assert.rejects(api.loadWrtInterfaces(wrt()));assert.deepEqual(actions(),['login','dump'])
 })
 await check('bad session, mismatched JSON-RPC id and malformed status do not authorize actions',async()=>{
  for(const sid of [[],{},1,' ','00000000000000000000000000000000']){
   calls.length=0;responder=()=>login(sid);await assert.rejects(api.nikkiService(wrt(),'start'));assert.deepEqual(actions(),['login'])
  }
  for(const reply of [{body:{id:99,result:[0]}},{body:{result:[0,'error']}},{body:{result:[0,{},{}]}},{body:{result:['private-response']}}]){
   rpc(()=>reply);await assert.rejects(api.frpAction(wrt(),'start'),e=>!e.message.includes('private-response'))
  }
 })
 await check('credentialed controller requests disable automatic redirects',async()=>{
  const fetch=context.fetch,seen=[]
  try{context.fetch=async(u,i)=>{seen.push(i);return fetch(u,i)}
   responder=(u,i)=>u.endsWith('/ubus')?login():u.endsWith('/version')?{body:{version:'test'}}:{body:[]}
   await api.coreVersion(clash());await api.loadInstalledPkgs(wrt());assert.equal(seen.length,3)
   for(const i of seen)assert.equal(await i.handleRedirect({url:'https://other.invalid'}),null)
  }finally{context.fetch=fetch}
 })
 await check('late GET (including overview) cannot overwrite a successful PATCH or newer GET',async()=>{
  const c=clash(),g=gate();responder=()=>({body:{mode:'rule',port:80,tun:{enable:true}}});await api.loadConfig(c)
  responder=(url,i)=>i.method==='PATCH'?{status:204,text:''}:url.endsWith('/configs')?{body:{mode:'rule',port:81},wait:g.wait}:{body:{version:'test',connections:[]}}
  const old=api.loadConfig(c),overview=api.loadClashOverview(c);await flush();await api.patchConfig(c,{mode:'direct',port:82});g.release();await Promise.all([old,overview])
  assert.equal(api.cachedKernelConfig(c).port,82);assert.equal(api.lastControllerMode(c),'direct');assert.equal(api.cachedKernelConfig(c).tun.enable,true)
  const next=gate();responder=()=>({body:{mode:'rule',port:83},wait:next.wait});const read=api.loadConfig(c);await flush();responder=()=>({body:{mode:'global',port:84}});await api.loadConfig(c);next.release();await read
  assert.equal(api.cachedKernelConfig(c).port,84);assert.equal(api.lastControllerMode(c),'global')
 })
 await check('late config reads/writes cannot populate another credential source',async()=>{
  for(const patch of [false,true]){
   const c=clash(),g=gate();responder=()=>({body:{mode:'rule',port:80},wait:g.wait})
   const p=patch?api.patchConfig(c,{mode:'rule',port:80}):api.loadConfig(c);await flush();secrets.set('neko_secret_'+c.id,'changed');g.release();await Promise.allSettled([p])
   assert.equal(api.cachedKernelConfig(c),null);assert.equal(api.lastControllerMode(c),null)
  }
 })
 await check('HTTP success with HTML or an error object is not a sample or a write acknowledgement',async()=>{
  const c=clash();pref.savePreferences({disconnectOnSwitch:true})
  for(const reply of [{text:'<html>login</html>'},{body:{error:'private'}},{body:{message:'private'}},{body:{success:false}},{status:202,text:''}]){
   responder=()=>reply
   for(const fn of [()=>api.loadConfig(c),()=>api.loadGroups(c),()=>api.loadRules(c),()=>api.loadProviders(c,'rules'),()=>api.patchConfig(c,{mode:'global'}),()=>api.updateProvider(c,'rules','n'),()=>api.selectProxy(c,'g','n')])await assert.rejects(fn(),e=>!e.message.includes('private'))
  }
  assert.ok(calls.every(x=>x.init.method!=='DELETE'));assert.equal(api.lastControllerMode(c),null)
 })
 await check('invalid proxy, rule, connection and provider envelopes are not empty snapshots',async()=>{
  responder=()=>({body:{}});const c=clash()
  for(const fn of [()=>api.loadGroups(c),()=>api.loadRules(c),()=>api.loadProviders(c,'rules')])await assert.rejects(fn())
  responder=()=>({body:{connections:[{}]}});await assert.rejects(api.loadConnections(c))
  responder=()=>({body:{connections:null}});assert.equal((await api.loadConnections(c)).length,0)
 })
 await check('unknown destructive operation and normalized empty/dot path segments are refused',async()=>{
  rpc(()=>ok({code:200}));await assert.rejects(api.dockerContainerOp(wrt(),'a'.repeat(12),'unknown'))
  for(const id of ['','.', '..'])await assert.rejects(api.closeConnection(clash(),id));assert.equal(calls.length,0)
 })
 await check('package mutations are single-shot on 403; only list reads refresh authentication',async()=>{
  const c=wrt();let n=0;responder=u=>u.endsWith('/ubus')?login():(n++,{status:403})
  await assert.rejects(api.pkgInstall(c,['test']));assert.equal(n,1)
  n=0;responder=u=>u.endsWith('/ubus')?login():++n===1?{status:403}:{body:[]};await api.loadInstalledPkgs(c);assert.equal(n,2)
 })
 await check('missing/malformed package status cannot render 成功 and invalid list cannot masquerade as empty',async()=>{
  const c=wrt();for(const body of [{},{code:'1'},{code:null},[]]){
   responder=u=>u.endsWith('/ubus')?login():{body};assert.notEqual((await api.pkgUpdateLists(c)).code,0)
   if(!Array.isArray(body))await assert.rejects(api.loadInstalledPkgs(c))
  }
 })
 await check('late software list read cannot repopulate cache invalidated by an update',async()=>{
  const c=wrt(),g=gate();let n=0;responder=(u,i)=>u.endsWith('/ubus')?login():i.body.includes('list-available')?{wait:++n===1?g.wait:null,body:[{name:'test',version:String(n)}]}:{body:{code:0}}
  const old=api.loadAvailablePkgs(c);await flush();await api.pkgUpdateLists(c);g.release();await Promise.allSettled([old]);assert.equal((await api.loadAvailablePkgs(c))[0].version,'2')
 })
 await check('UCI preflight errors are not clean sessions; non-not-found section errors do not add',async()=>{
  const edit=c=>api.saveFrpCommon(c,{addr:'example.invalid',port:'7000',tls:false})
  for(const bad of [{throw:'timeout'},denied,ok({changes:null}),ok({changes:{}})]){
   calls.length=0;rpc(m=>m==='changes'?bad:ok({values:{}}));await assert.rejects(edit(wrt()));assert.ok(!actions().some(m=>['set','add','commit','revert'].includes(m)))
  }
  calls.length=0;rpc(m=>m==='get'?{throw:'timeout'}:ok({changes:[]}));await assert.rejects(edit(wrt()));assert.ok(!actions().includes('add'))
 })
 await check('UCI token deletion failure aborts commit; ambiguous commit never reverts or restarts',async()=>{
  for(const fail of ['delete','commit']){
   calls.length=0;rpc(m=>m===fail?{throw:'timeout'}:ok({changes:[],values:{token:'old'}}))
   await assert.rejects(api.saveFrpCommon(wrt(),{addr:'example.invalid',port:'7000',tls:false,token:''}))
   assert.ok(!actions().includes('init'));assert.equal(actions().includes('revert'),fail==='delete');assert.equal(actions().includes('commit'),fail==='commit')
  }
 })
 await check('Nikki update cannot proceed if credentials changed during read-only preflight',async()=>{
  const c=wrt(),g=gate();rpc(m=>m==='changes'?{...ok({changes:[]}),wait:g.wait}:m==='get'?ok({values:{'.type':'subscription'}}):ok({success:true}))
  const p=api.updateNikkiSubscription(c,'s1');await flush();secrets.set('neko_secret_'+c.id,'changed');g.release();await assert.rejects(p);assert.ok(!actions().includes('update_subscription'))
 })
 await check('automatic discovery rejects partially numeric ports instead of caching an unintended endpoint',async()=>{
  rpc(()=>ok({values:{api_listen:'0.0.0.0:9090bad'}}));await assert.rejects(api.resolveClash(wrt()))
 })
 await check('escaped JSON passwords and Basic authorization are redacted',()=>{
  for(const text of [JSON.stringify({password:'a"private'}),'Authorization: Basic private'])assert.ok(!api.sanitizeErrorText(text).includes('private'))
 })
 console.log(count+' API review groups passed; failures: '+failed);if(failed)process.exitCode=1
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
