// Regression fixtures for review 1.195. Reuse run.cjs mock IO; independent
// hook slots model overlapping pages/cards while a native callback is pending.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
scripting.useState=function(v){const slots=hooks,i=hookIndex++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]}
function owner(fn){
 const state={hooks:[],cleanups:new Map()};let props
 return {render(p=props){
  props=p;const saved={hooks,cleanups,effects,hookIndex}
  hooks=state.hooks;cleanups=state.cleanups;effects=[];hookIndex=0
  try{const t=fn(props);for(const effect of effects)effect();return t}
  finally{({hooks,cleanups,effects,hookIndex}=saved)}
 },close(){for(const f of state.cleanups.values())f();state.cleanups.clear()}}
}
const device=id=>({id,name:id,kind:'clash',url:'http://'+id+'.invalid'})
function gate(){let release;const promise=new Promise(r=>release=r);return {promise,release}}
async function settle(){for(let i=0;i<120;i++)await Promise.resolve()}
const method=m=>calls.filter(x=>x.init.method===m)
const group=(g='G')=>({name:g,type:'Selector',now:'A',all:['A','B'],delays:{A:77,B:22}})
const item=(t,n)=>nodes(t,'Button').find(x=>x.props.key===n)
const bolt=t=>nodes(t,'Button').find(b=>b.props.systemImage==='bolt.fill').props.action()
const rule=(disabled=false)=>({index:2,type:'Domain',payload:'match',proxy:'p',extra:{disabled}})
const hits=n=>Array.from({length:n},(_,i)=>({id:String(i),rule:'Domain',rulePayload:'match'}))
const toggle=p=>nodes(p.render(),'Toggle')[0].props
const snapshot=kind=>store.get('dashboard_'+kind+'_snapshot_v1')
const props=active=>({active,version:0,selected:true})
;(async()=>{
 const incomplete=()=>{console.error('incomplete after '+count);process.exitCode=1};process.once('beforeExit',incomplete)
 await test('06: current and initial permission are both required, including after the connection-list read',async()=>{
  for(const [initial,later] of [[false,true],[true,false],[true,true]]){
   const c=device('permissions-'+initial+later),put=gate();calls.length=0
   pref.savePreferences({disconnectOnSwitch:initial})
   let actual='A'
   responder=(u,i)=>{
    if(i.method==='PUT'){actual='B';return {responseWait:put.promise,status:204}}
    if(i.method==='DELETE')return {status:204}
    return {body:u.endsWith('/connections')?{connections:[{id:'one',chains:['A','G']}]}:{proxies:{G:{...group(),now:actual}}}}
   }
   const pending=api.selectProxy(c,'G','B');await settle();assert.equal(method('PUT').length,1)
   pref.savePreferences({disconnectOnSwitch:later});put.release();await pending
   assert.equal(method('DELETE').length,Number(initial&&later))
   if(initial&&later)assert.ok(method('DELETE')[0].url.endsWith('/connections/one'))
   for(const waitForList of [false,true]){
    const page=owner(pages.RulesPage),patch=gate(),list=gate();let disabled=false;calls.length=0
    pref.savePreferences({interruptOnRuleDisable:initial})
    responder=(u,i)=>{
     if(i.method==='PATCH'){disabled=true;return {responseWait:patch.promise,status:204}}
     if(i.method==='DELETE')return {status:204}
     if(u.endsWith('/connections'))return {body:{connections:hits(1)},responseWait:list.promise}
     return {body:u.includes('/providers/')?{providers:{}}:{rules:[rule(disabled)]}}
    }
    page.render(props(c));await settle();toggle(page).onChanged(false);await settle();assert.equal(method('PATCH').length,1)
    if(waitForList){patch.release();await settle()}
    pref.savePreferences({interruptOnRuleDisable:later});patch.release();list.release();await settle()
    assert.equal(method('DELETE').length,Number(initial&&later));page.close()
   }
  }
 })
 await test('17: lost PUT does not replay; authoritative group read or an explicitly unknown locked selection survives filtering',async()=>{
  for(const fail of [false,'read','missing']){
   const c=device('selector-'+fail),page=owner(pages.ProxiesPage),wait=gate();let actual='A',card=owner(pages.GroupSection);calls.length=0
   responder=(u,i)=>{
    if(i.method==='PUT'){actual='B';return {throw:'lost',responseWait:wait.promise}}
    if(u.includes('/providers/'))return {body:{providers:{}}}
    if(fail==='read'&&actual==='B')return {status:503}
    if(fail==='missing'&&actual==='B')actual=''
    return {body:{proxies:{G:{...group(),now:actual},A:{history:[{delay:77}]},B:{history:[{delay:22}]}}}}
   }
   const show=()=>card.render({...nodes(page.render(),pages.GroupSection)[0].props,expanded:true})
   page.render(props(c));await settle();const tap=item(show(),'B').props.action;tap();await settle()
   if(fail==='read'){
    button(page.render(),'搜索节点与策略组').props.action();nodes(page.render(),'TextField')[0].props.onChanged('none');card.close()
    assert.equal(nodes(page.render(),pages.GroupSection).length,0);wait.release();await settle();page.render();await settle()
    button(page.render(),'清除节点搜索').props.action();card=owner(pages.GroupSection)
   }else{wait.release();await settle()}
   show();await settle();show();await settle()
   const t=show(),cached=snapshot('proxy').groups[0]
   assert.equal(method('PUT').length,1);assert.equal(method('DELETE').length,0);assert.equal(calls.filter(x=>x.url.endsWith('/proxies')&&!x.url.includes('/providers/')).length,3,'initial, preflight, independent read-back')
   assert.equal(cached.now,fail?'':'B');assert.equal(item(t,'A').props.disabled,!!fail)
   if(fail){assert.ok(text(t).includes('未确认'));assert.ok(cached.selectionUnknown);tap();item(t,'A').props.action();await settle();assert.equal(method('PUT').length,1)}
   else assert.equal(nodes(item(t,'B'),'VStack')[0].props.background.props.fill.light,'rgba(52,133,235,0.11)')
   card.close();page.close()
  }
 })
 await test('17: lost PATCH always re-reads but cannot authorize a DELETE, failed read-back locks and removes cached certainty',async()=>{
  for(const fail of [false,true]){
   let disabled=false;const page=owner(pages.RulesPage);calls.length=0
   pref.savePreferences({interruptOnRuleDisable:true})
   responder=(u,i)=>{
    if(i.method==='PATCH'){disabled=true;return {throw:'lost'}}
    if(u.includes('/providers/'))return {body:{providers:{}}}
    return disabled&&fail?{status:500}:{body:{rules:[rule(disabled)]}}
   }
   page.render(props(device('rule-lost-'+fail)));await settle();toggle(page).onChanged(false);await settle()
   assert.equal(method('PATCH').length,1);assert.equal(method('DELETE').length,0);assert.equal(method('GET').length,4)
   assert.equal(toggle(page).disabled,fail);assert.equal(snapshot('rules').rules[0].disabled,fail?undefined:true)
   if(fail)assert.match(text(page.render()),/未确认/);else assert.equal(toggle(page).value,false)
   page.close()
  }
 })
 await test('18: 连续失败第三次才提示，所有视图保留数字，恢复不计断档，替换掉的请求不重复计数',async()=>{
  pref.savePreferences({requestTimeout:8});const c=device('timeouts'),page=owner(pages.ConnectionsPage);let bytes=0
  const live=()=>({body:{connections:[{id:'one',download:bytes,upload:bytes/2,metadata:{host:'last.invalid',sourceIP:'127.0.0.1'}}]}})
  const poll=()=>[...intervals.values()].find(x=>x.ms===1000).fn()
  function held(t){assert.match(t,/4\.0 KB\/s/);assert.match(t,/2\.0 KB\/s/);assert.doesNotMatch(t,/快照已过期|暂不可用|0 B\/s/)}
  responder=live;page.render(props(c));await settle();bytes=4096;now+=1000;await poll();held(text(page.render()))
  for(let i=1;i<=3;i++){
   const timeout=gate();responder=()=>({responseWait:timeout.promise,throw:'timeout'});const p=poll();await settle();now+=8001;timeout.release();await p
   const t=text(page.render());held(t);assert.equal(t.includes('连续读取失败'),i===3)
  }
  assert.match(text(page.render()),/last.invalid/);assert.equal(model.historyFor(c).active.length,0)
  const view=v=>nodes(page.render(),'Picker').find(p=>p.props.title==='连接视图').props.onChanged(v)
  for(const v of ['group','rank','path','list']){view(v);held(text(page.render()))}
  button(page.render(),'查看连接详情').props.action();const detail=page.render().props.navigationDestination
  const preview=owner(pages.ConnectionDetailPage),words=text(preview.render(detail.content.props));assert.match(words,/上次数据/);assert.doesNotMatch(words,/活跃中/);held(words);preview.close()
  bytes+=10000000;responder=live;detail.onChanged(false);page.render();await settle();held(text(page.render()));assert.doesNotMatch(text(page.render()),/连续读取失败/)
  now+=1000;bytes+=3072;await poll();assert.match(text(page.render()),/3\.0 KB\/s/);assert.match(text(page.render()),/1\.5 KB\/s/)
  const old=gate();responder=()=>({responseWait:old.promise,throw:'late'});const late=poll();await settle();now+=8001;responder=live;await poll();old.release();await late
  assert.doesNotMatch(text(page.render()),/连续读取失败|已过期|超时/);assert.match(text(page.render()),/3\.0 KB\/s/)
  responder=()=>({status:503});await poll();await poll();assert.doesNotMatch(text(page.render()),/连续读取失败/);await poll();assert.match(text(page.render()),/连续读取失败/)
  responder=()=>({body:{connections:[{id:'one',download:bytes,metadata:{host:'replacement.invalid'}}]}});await poll();assert.doesNotMatch(text(page.render()),/连续读取失败|last.invalid|3\.0 KB\/s/);assert.match(text(page.render()),/replacement.invalid/);page.close()
 })
 await test('19: no provider GET can cross an update; an older completion cannot evict the new GET',async()=>{
  const c=device('provider');for(const kind of ['rules','proxies']){
   let n=1;const first=gate(),next=gate();calls.length=0
   responder=(_,i)=>{
    if(i.method==='PUT'){n=2;return {status:204}}
    return {responseWait:n===1?first.promise:next.promise,body:{providers:{P:{vehicleType:'HTTP',ruleCount:n,proxies:Array(n).fill({})}}}}
   }
   const old=api.loadProviders(c,kind);await settle();await api.updateProvider(c,kind,'P');const fresh=api.loadProviders(c,kind);await settle();assert.equal(method('GET').length,2)
   first.release();await old;const joined=api.loadProviders(c,kind);await settle();assert.equal(method('GET').length,2);next.release()
   assert.equal((await fresh)[0].count,2);assert.equal((await joined)[0].count,2)
  }
  let n=1,hold;const p=owner(pages.RulesPage)
  responder=(u,i)=>{
   if(i.method==='PUT'){n=2;return {status:204}}
   return u.includes('/providers/')?{responseWait:n===1?hold?.promise:undefined,body:{providers:{P:{vehicleType:'HTTP',ruleCount:n}}}}:{body:{rules:[]}}
  }
  p.render(props(c));await settle();hold=gate();p.render({...props(c),version:1});await settle();await p.render().props.refreshable();hold.release();await settle();assert.equal(snapshot('rules').providers[0].count,2);p.close()
 })
 await test('20: slow siblings do not replay 31 over 82, newer kernel timeouts and cache age win',async()=>{
  const c=device('orders'),card=owner(pages.GroupSection),a=owner(()=>pages.useProxyNodeActions(c,true)),g=group(),wait=gate();let d=31
  const draw=(next=g,hideTimeouts=false)=>card.render({c,g:next,autoTest:false,expanded:true,nodeActions:a.render(),hideTimeouts,onChanged(){}})
  responder=u=>u.includes('/B/')?{body:{delay:59},responseWait:wait.promise}:{body:{delay:d}}
  const pending=bolt(draw());await settle();assert.match(text(draw()),/31ms/);d=82;await a.render().test('A');assert.match(text(draw()),/82ms/)
  wait.release();await pending;assert.match(text(draw()),/82ms/);assert.doesNotMatch(text(draw()),/31ms/)
  now+=2000;responder=u=>({body:u.includes('/providers/')?{providers:{}}:{proxies:{G:g,A:{history:[{delay:0,time:new Date(now).toISOString()}]},B:{history:[{delay:70}]}}}})
  const [fresh]=await api.loadGroups(c);assert.match(text(draw(fresh)),/超时/);assert.ok(!item(draw(fresh,true),'A'))
  assert.match(text(draw(fresh)),/59ms/);now+=3600000;assert.match(text(draw(fresh)),/70ms/);card.close();a.close()
 })
 await test('21: 501 matches are bounded; exact totals and skipped count are shown, queued work respects revocation',async()=>{
  const c=device('interrupt'),page=owner(pages.RulesPage);let disabled=false,hold=gate();calls.length=0
  responder=(u,i)=>{
   if(i.method==='PATCH'){disabled=true;return {status:204}}
   if(i.method==='DELETE')return {status:u.endsWith('/1')?500:204,responseWait:hold.promise}
   if(u.endsWith('/connections'))return {body:{connections:hits(501)}}
   return {body:u.includes('/providers/')?{providers:{}}:{rules:[rule(disabled)]}}
  }
  pref.savePreferences({interruptOnRuleDisable:true});page.render(props(c));await settle();toggle(page).onChanged(false);await settle();assert.equal(method('DELETE').length,5)
  hold.release();for(let i=0;i<20;i++)await settle();assert.equal(method('DELETE').length,500)
  assert.match(text(page.render()),/匹配 501 条连接，尝试 500 条，失败 1 条，跳过 1 条/);page.close()
  let allow=true;hold=gate();calls.length=0;const work=api.closeRuleConnections(c,'Domain','match',()=>allow);await settle();allow=false;hold.release()
  const r=await work;assert.equal(r.matched,501);assert.equal(r.attempted,5);assert.equal(r.skipped,496);assert.equal(r.failed,1)
 })
 await test('22: ten aliases share a single queued test; cancelling the first subscriber does not cancel the others',async()=>{
  const c=device('auto'),cards=Array.from({length:10},()=>owner(pages.GroupSection)),hold=gate();calls.length=0
  responder=()=>({body:{delay:93},responseWait:hold.promise});const occupied=api.testGroup(c,{all:['q1','q2','q3','q4','q5']});await settle()
  const config=i=>({c,g:{...group('group'+i),all:['alias'+i],now:'alias'+i,delays:{},testTargets:{['alias'+i]:{name:'shared',provider:'P'}}},expanded:true,onChanged(){}})
  cards.forEach((card,i)=>card.render(config(i)));await settle();assert.equal(calls.length,5);cards[0].close();hold.release();await occupied;await settle()
  assert.equal(calls.filter(x=>x.url.includes('/P/shared/healthcheck')).length,1)
  for(const card of cards.slice(1)){assert.match(text(card.render()),/93ms/);card.close()}
 })
 await test('23: ambiguous bare names cannot mix provider route, protocol or delay; a declaration resolves the exact entry',async()=>{
  const c=device('duplicates'),providers={A:{vehicleType:'HTTP',proxies:[{name:'leaf',type:'Trojan',history:[{delay:75}]}]},B:{vehicleType:'HTTP',proxies:[{name:'leaf',type:'SS',history:[{delay:186}]}]}}
  for(const [source,type,d] of [[null,'无节点信息',undefined],['A','Trojan',75],['B','SS',186]]){
   const proxies={G:{type:'Selector',all:['leaf'],now:'leaf'}};if(source)proxies.leaf={'provider-name':source}
   responder=u=>({body:u.includes('/providers/')?{providers}:{proxies}});const [g]=await api.loadGroups(c)
   assert.equal(g.testTargets.leaf.provider,source??undefined);assert.equal(g.types.leaf,type);assert.equal(g.delays.leaf,d)
  }
 })
 await test('24: remounted control blocks stale writes and verifies after the first PATCH settles, including a lost reply',async()=>{
  for(const lost of [false,true]){
   let actual='rule';const c=device('remount-'+lost),old=owner(pages.ProxyModeControl),fresh=owner(pages.ProxyModeControl),wait=gate(),input={c,enabled:true,version:0};calls.length=0
   responder=(u,i)=>i.method==='PATCH'?{responseWait:wait.promise.then(()=>{actual='global'}),status:204,throw:lost?'lost':undefined}:{body:{mode:actual}}
   const picker=p=>nodes(p.render(),'Picker')[0].props;old.render(input);await settle();const patch=picker(old).onChanged('global');await settle();old.close()
   fresh.render(input);await settle();assert.ok(picker(fresh).disabled);await picker(fresh).onChanged('direct');assert.equal(method('GET').length,1)
   wait.release();await patch;await settle();assert.equal(method('PATCH').length,1);assert.equal(method('GET').length,2);assert.equal(picker(fresh).value,'global');assert.equal(pages.proxyModeCacheForTest(c),'global');fresh.close()
  }
 })
 await test('25: interrupted halves alone restart on appear or lock return; late old callbacks and repeated appear are inert',async()=>{
  for(const kind of ['both','info','connections'])for(const order of ['appear','hide-first','scene-first']){
   const c=device('details'),view=owner(pages.ProxyNodeDetailPage),wait=gate();calls.length=0;let old=true
   responder=u=>{const list=u.endsWith('/connections');return {responseWait:old&&(kind==='both'||kind===(list?'connections':'info'))?wait.promise:undefined,body:list?{connections:[{id:'1',chains:['A'],metadata:{host:old?'older.invalid':'fresh.invalid'}}]}:{type:old?'OldDetail':'NewDetail'}}}
   const t=view.render({c,name:'A'});await settle();if(order==='scene-first')emitScene('inactive');t.props.onDisappear();if(order==='hide-first')emitScene('inactive');old=false
   if(order==='appear')t.props.onAppear();else{emitScene('background');emitScene('active')}
   await settle();view.render().props.onAppear();await settle();wait.release();await settle();const words=text(view.render())
   assert.equal(calls.length,kind==='both'?4:3);assert.doesNotMatch(words,/正在读取/);assert.match(words,kind==='connections'?/OldDetail/:/NewDetail/);assert.match(words,kind==='info'?/older.invalid/:/fresh.invalid/);view.close()
  }
 })
 await test('40: HTTP 500 is visible on the actual node card and clears on a successful retry',async()=>{
  const c=device('failure'),page=owner(pages.ProxiesPage),card=owner(pages.GroupSection);let fail=true
  responder=u=>u.includes('/providers/')?{body:{providers:{}}}:u.endsWith('/proxies')?{body:{proxies:{G:group(),A:{history:[{delay:77}]},B:{history:[{delay:22}]}}}}:fail?{status:500}:{body:{delay:82}}
  page.render(props(c));await settle();const draw=()=>card.render({...nodes(page.render(),pages.GroupSection)[0].props,expanded:true})
  const probe=()=>button(nodes(draw(),'VStack').find(t=>t.props.contextMenu).props.contextMenu.menuItems,'延迟测试').props.action()
  await probe();assert.match(text(item(draw(),'A')),/HTTP 500/);assert.doesNotMatch(text(item(draw(),'B')),/HTTP 500/);fail=false;await probe();assert.match(text(item(draw(),'A')),/82ms/);assert.doesNotMatch(text(draw()),/HTTP 500/);card.close();page.close()
 })
 assert.equal(sceneListeners.size,0);assert.equal(intervals.size,0);process.off('beforeExit',incomplete);console.log(count+' proxy full-review checks passed (mock IO).')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
