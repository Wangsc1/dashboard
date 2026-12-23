// Local hook, controller and storage simulations; never contact a live service.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const device=id=>({id,name:id,kind:'clash',url:'http://'+id+'.invalid'})
const router=id=>({...device(id),kind:'openwrt',plugin:'nikki',username:'root'})
const props=active=>({active,selected:true,version:0,onChanged(){}})
const group=name=>({name,type:'Selector',now:'first',all:['first','second'],delays:{first:10,second:20}})
const conn=id=>({id,src:'192.0.2.1:20',sourceIP:'192.0.2.1',dst:'192.0.2.2:443',host:id+'.invalid',up:1,down:2,network:'TCP',rule:'MATCH',chain:'DIRECT'})
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function mock(patch,fn){
 const before=Object.fromEntries(Object.keys(patch).map(k=>[k,api[k]])),confirm=context.Dialog.confirm
 try{Object.assign(api,patch);await fn()}finally{unmount();Object.assign(api,before);context.Dialog.confirm=confirm;failStorage=false}
}
const draw=(fn,p)=>()=>render(fn,p)
const caseOf=(name,patch,fn)=>test(name,()=>mock(patch,fn))
const rules=[{type:'Domain',payload:'private-rule.invalid',proxy:'Proxy'}]
const provider={name:'remote',type:'Rule',vehicleType:'HTTP',count:1}
const config=async()=>({mode:'rule'})
const versions=async(c,notify)=>{const v={core:'v1',app:'a1',failed:false};notify?.(v);return v}
const management={rules:[],files:[],subscriptions:[{id:'one',name:'First',url:'https://demo.invalid/',updated:'',prefer:'remote'}]}
;(async()=>{
 await caseOf('OpenWrt account changes isolate history and labels; removal purges all endpoint variants',{},async()=>{
  const c=router('labels'),other={...c,username:'operator'},ip='192.0.2.1'
  model.saveClientLabel(c,ip,'first');model.saveClientLabel(other,ip,'second')
  assert.equal(model.clientLabels(c)[ip],'first');assert.equal(model.clientLabels(other)[ip],'second')
  const h=model.historyFor(c);assert.notEqual(h,model.historyFor(other))
  const get=context.Storage.get
  try{
   context.Storage.get=k=>{if(k.startsWith('dashboard_clients_'))throw Error('internal');return get(k)}
   assert.equal(Object.keys(model.clientLabels(c)).length,0)
   assert.throws(()=>model.saveClientLabel(c,ip,'replace'),/本地标签保存失败/)
  }finally{context.Storage.get=get}
  assert.equal(model.clientLabels(c)[ip],'first');api.removeController(c.id)
  assert.notEqual(h,model.historyFor(c));assert.ok(![...store.keys()].some(k=>k.startsWith('dashboard_clients_labels|')))
 })
 await caseOf('malformed local snapshots never break page construction or expose a mismatched account',{},async()=>{
  const c=device('malformed'),key=model.sourceKey(c)
  store.set('dashboard_proxy_snapshot_v1',{key,groups:[null],providers:[{}]})
  store.set('dashboard_rules_snapshot_v1',{key,rules:[null]})
  store.set('dashboard_connections_snapshot_v1',{key,at:now,conns:[{}]})
  for(const page of [pages.ProxiesPage,pages.RulesPage,pages.ConnectionsPage])assert.doesNotThrow(()=>render(page,props(c),true))
  const other=router('cold-user'),admin={...other,username:'operator'}
  store.set('dashboard_rules_snapshot_v1',{key:[admin.id,admin.url,admin.plugin,admin.auto,admin.cport].join('|'),rules})
  assert.ok(!text(render(pages.RulesPage,props(admin),true)).includes('private-rule.invalid'))
 })
 await caseOf('storage failure retries identical snapshots; hidden groups are not displayed from an older cache',{
  loadGroups:async()=>[group('normal'),{...group('hidden'),hidden:true}],loadProviders:async()=>[]
 },async()=>{
  const c=device('snapshot'),p=props(c),key='dashboard_proxy_snapshot_v1';store.delete(key)
  failStorage=true;render(pages.ProxiesPage,p);await flush();assert.equal(store.has(key),false)
  failStorage=false;render(pages.ProxiesPage,{...p,version:1});await flush()
  assert.equal(store.get(key).groups.length,2)
  assert.equal(nodes(render(pages.ProxiesPage,{...p,version:1}),pages.GroupSection).length,1)
 })
 await caseOf('failure to save sorting/visibility/rule settings reports an error, without throwing or committing',{},async()=>{
  const p=props(null),before=alerts.length,old=pref.getPreferences();failStorage=true
  const menu=trailing(render(pages.ProxiesPage,p).props.toolbar)
  nodes(menu,'Picker')[0].props.onChanged('name');nodes(menu,'Toggle').find(x=>x.props.title==='显示隐藏组').props.onChanged(!old.showHidden)
  const ruleMenu=trailing(render(pages.RulesPage,p,true).props.toolbar)
  nodes(ruleMenu,'Toggle')[0].props.onChanged(!old.interruptOnRuleDisable)
  assert.equal(alerts.length,before+3);assert.equal(JSON.stringify(old),JSON.stringify(pref.getPreferences()))
 })
 await caseOf('prefetch cannot roll back newer group, mode and connection reads',{},async()=>{
  const c=device('slow-prefetch'),p=props(c),gate=deferred()
  await mock({loadGroups:async()=>{await gate.promise;return [group('old')]},loadProviders:async()=>[],loadConfig:async()=>{await gate.promise;return {mode:'global'}},loadConnections:async()=>{await gate.promise;return [conn('old')]}},async()=>{
   pages.prefetchProxies(c);pages.prefetchConnections(c);await flush()
   api.loadGroups=async()=>[group('new')];api.loadConfig=config;api.loadConnections=async()=>[conn('new')]
   render(pages.ProxiesPage,p);await flush();render(pages.ProxyModeControl,{c,enabled:true,version:0},true);await flush()
   render(pages.ConnectionsPage,p,true);await flush();gate.resolve();await flush()
   assert.equal(pages.proxyModeCacheForTest(c),'rule')
   assert.equal(nodes(render(pages.ProxiesPage,p,true),pages.GroupSection)[0].props.g.name,'new')
   assert.ok(text(render(pages.ConnectionsPage,p,true)).includes('new.invalid'))
  })
 })
 await caseOf('late prefetch cannot recreate removed controller snapshots',{},async()=>{
  const c=device('removed'),gate=deferred(),later=value=>async()=>{await gate.promise;return value}
  await mock({loadConfig:later({mode:'global'}),loadGroups:later([group('old')]),loadProviders:later([]),loadRules:later(rules),loadRuntimeVersions:later({app:'stale',core:'stale'}),loadConnections:later([conn('removed')])},async()=>{
   now+=20000;pages.prefetchProxies(c);pages.prefetchConnections(c);pages.prefetchRules(c);pages.prefetchMoreVersions(c)
   api.removeController(c.id);gate.resolve();await flush()
   for(const [k,v] of store)if(k.includes('snapshot_v1'))assert.ok(!JSON.stringify(v).includes(c.url),k)
  })
 })
 await caseOf('provider and group writes use synchronous tap guards; skipped REJECT is not a timeout',{},async()=>{
  const c=device('proxy-tap'),gate=deferred();let writes=0
  const write=async()=>{writes++;await gate.promise}
  await mock({updateProvider:write,selectProxy:write},async()=>{
   const card=render(pages.ProviderCard,{c,p:provider,kind:'rules',onChanged(){}});await flush()
   const update=button(card,'更新规则提供者').props.action;const a=update(),b=update();assert.equal(writes,1);gate.resolve();await Promise.all([a,b]);unmount()
   const g=group('test');g.all.push('REJECT');g.testTargets={REJECT:{name:'REJECT',type:'Reject'}}
   const view=draw(pages.GroupSection,{c,g,expanded:true,hideTimeouts:true,onChanged(){}});view();await flush();const t=view()
   assert.ok(text(t).includes('REJECT'));const tap=nodes(t,'Button').find(x=>x.props.key==='second').props.action;tap();tap();await flush();assert.equal(writes,2)
  })
 })
 await caseOf('lock return without onAppear restores explicit node tests',{
  loadGroups:async()=>[group('proxy')],loadProviders:async()=>[]
 },async()=>{
  const p=props(device('lock')),view=draw(pages.ProxiesPage,p);let tests=0
  await mock({testProxyNode:async()=>{tests++;return 60}},async()=>{
   view();await flush();view().props.onDisappear();emitScene('inactive');emitScene('active');view();await flush()
   await nodes(view(),pages.GroupSection)[0].props.nodeActions.test('first');assert.equal(tests,1)
  })
 })
 await caseOf('rule source transition never binds old provider names to a new controller',{
  loadRules:async()=>rules,loadProviders:async()=>[provider]
 },async()=>{
  const c=device('rules-a'),view=draw(pages.RulesPage,props(c));view();await flush()
  nodes(view(),'Button').find(x=>x.props.key==='providers').props.action();assert.equal(nodes(view(),pages.ProviderCard).length,1)
  const next=render(pages.RulesPage,props(device('rules-b')));assert.equal(nodes(next,pages.ProviderCard).length,0)
 })
 await caseOf('switching a retained connection owner clears label drafts and cancels outstanding disconnect confirmation',{
  loadConnections:async c=>[conn(c.id)]
 },async()=>{
  const p=props(device('source-a')),view=draw(pages.ConnectionsPage,p),gate=deferred();let deletes=0
  await mock({closeAllConnections:async()=>{deletes++}},async()=>{
   view();await flush();button(trailing(view().props.toolbar),'客户端标签').props.action()
   nodes(view(),'Picker').find(x=>x.props.title==='来源地址').props.onChanged('192.0.2.1');nodes(view(),'TextField')[0].props.onChanged('old')
   context.Dialog.confirm=()=>gate.promise;const close=button(trailing(view().props.toolbar),'打断全部连接').props.action()
   p.active=device('source-b');assert.ok(!text(view()).includes('source-a.invalid'));await flush();gate.resolve(true);await close
   assert.equal(deletes,0);assert.equal(nodes(view(),'TextField')[0].props.value,'');assert.equal(button(view(),'保存本地标签').props.disabled,true)
  })
 })
 await caseOf('DNS confirmation is single-flight; changing source cancels dispatch and changing parameters drops stale answers',{},async()=>{
  const p={c:device('dns-a')},view=draw(pages.DNSPage,p),gate=deferred(),response=deferred();let prompts=0,queries=0
  await mock({queryDNS:async()=>{queries++;return response.promise}},async()=>{
   nodes(view(),'TextField')[0].props.onChanged('a.invalid');await flush()
   context.Dialog.confirm=()=>{prompts++;return gate.promise};const send=button(view(),'查询').props.action,a=send(),b=send();assert.equal(prompts,1)
   p.c=device('dns-b');view();gate.resolve(true);await Promise.all([a,b]);assert.equal(queries,0)
   const pending=button(view(),'查询').props.action();await flush();assert.equal(queries,1);nodes(view(),'Picker')[0].props.onChanged('TXT');view()
   response.resolve({status:0,answers:[{data:'old-answer',ttl:1}]});await pending;assert.ok(!text(view()).includes('old-answer'))
   await button(view(),'查询').props.action();assert.ok(text(view()).includes('old-answer'));nodes(view(),'TextField')[0].props.onChanged('b.invalid');assert.ok(!text(view()).includes('old-answer'))
  })
 })
 await caseOf('More: hidden page cannot dispatch a pending reload; stale runtime poll cannot undo a verified stop',{
  loadConfig:config,loadRuntimeVersions:versions,checkCoreUpdate:async()=>null,nikkiService:async()=>{},verifyNikkiService:async()=>({running:false,verified:true})
 },async()=>{
  const c=router('more'),view=draw(pages.MorePage,props(c)),sample=deferred(),confirm=deferred();let writes=0
  await mock({coreAction:async()=>{writes++},loadNikkiRuntime:()=>sample.promise},async()=>{
   view();await flush();await button(view(),'停止').props.action();sample.resolve({running:true,coreSeconds:60,serviceSeconds:120,measuredAt:now});await flush()
   assert.ok(text(view()).includes('Nikki 已停止'))
   const poll=[...intervals.values()].find(x=>x.ms===30000);api.loadNikkiRuntime=async()=>{throw Error()};await poll.fn();assert.ok(text(view()).includes('运行时间读取失败'))
   api.loadNikkiRuntime=()=>sample.promise;await poll.fn();assert.ok(!text(view()).includes('运行时间读取失败'))
   context.Dialog.confirm=()=>confirm.promise;const pending=button(view(),'重载配置').props.action();view().props.onDisappear();confirm.resolve(true);await pending;assert.equal(writes,0)
  })
 })
 await caseOf('management write invalidates old callbacks and pending prefetch, including while navigating away',{},async()=>{
  const c=router('management'),p={c,kind:'subscription'},view=draw(pages.ManagementPage,p),gate=deferred();let reads=0,writes=0
  await mock({loadNikkiManagement:async()=>{if(!reads++)await gate.promise;return management},updateNikkiSubscription:async()=>{writes++}},async()=>{
   pages.prefetchNikkiManagement(c);view();await flush();const update=button(view(),'更新订阅').props.action
   await update();await update();assert.equal(writes,1);unmount();gate.resolve();await flush();assert.ok(text(view()).includes('正在读取'))
  })
 })
 await caseOf('retained subscription editor ignores previous-entry input/disappear; rotation of LuCI credentials blocks writes',{},async()=>{
  const c=router('draft'),p={c,base:management,value:management.subscriptions[0],entryKey:'first',done(){}},view=draw(pages.NikkiSubscriptionEditor,p);let saves=0
  await mock({saveNikkiSubscription:async()=>{saves++}},async()=>{
   const obsolete=view();await flush();p.entryKey='second';p.value={...p.value,id:'two',name:'Second'};view();await flush()
   nodes(obsolete,'TextField')[0].props.onChanged('obsolete');assert.equal(nodes(view(),'TextField')[0].props.value,'Second')
   nodes(view(),'TextField')[0].props.onChanged('current');await obsolete.props.onDisappear();assert.equal(saves,0)
   secrets.set('neko_secret_'+c.id,'mock-rotation');const changed=view();assert.ok(text(changed).includes('来源已改变'));await changed.props.onDisappear();assert.equal(saves,0)
  })
 })
 await caseOf('rule reorder uses the latest draft for consecutive moves before rendering',{},async()=>{
  const base={rules:['one','two','three'].map(id=>({id,matcher:id,type:'DOMAIN',node:'DIRECT'}))};let order
  await mock({reorderNikkiRules:async(_c,_base,ids)=>{order=ids}},async()=>{
   const t=render(pages.NikkiRuleSort,{c:router('sort'),base,returned:()=>true,done(){}});await flush();const move=button(t,'下移').props.action;move();move();await t.props.onDisappear();assert.equal(order.join(','),'two,three,one')
  })
 })
 await caseOf('file editor ignores stale replacement actions and never reads a disposed controller on lock return',{
  readNikkiFile:async()=> 'one two one'
 },async()=>{
  const timer=context.setTimeout;context.setTimeout=()=>1
  try{
   const p={c:router('file'),base:management,file:{key:'file:a.yaml',filename:'a.yaml'},done(){}},view=draw(pages.NikkiFileEditor,p)
   const initial=view();await flush();initial.props.onAppear();view();await flush();const editor=nodes(view(),'Editor')[0].props.controller
   button(view(),'查找 / 替换').props.action();button(view(),'展开替换').props.action();nodes(view(),'TextField')[0].props.onChanged('one');await button(view(),'搜索').props.action()
   const t=view();nodes(t,'TextField')[0].props.onChanged('two');await button(t,'替换').props.action();await button(t,'全部替换').props.action();assert.equal(editor.content,'one two one')
   view().props.onDisappear();assert.equal(editor.disposed,true);assert.doesNotThrow(view);emitScene('inactive');now+=5000;emitScene('active');view();await flush();assert.equal(nodes(view(),'Editor').length,1)
  }finally{context.setTimeout=timer}
 })
 console.log(count+' focused page review groups passed (mock IO).')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
