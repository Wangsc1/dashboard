// v1.213 B1–B7. All transport, time, storage and native owners are synthetic.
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
const wrt=id=>api.saveController({id,host:id+'.invalid',port:80,https:false,username:'root',name:id,plugin:'nikki',auto:true,cport:9090},'','')
function discovery(i,port,secret='fixture'){
 return {body:{result:[0,JSON.parse(i.body).params[2]==='login'?{ubus_rpc_session:'synthetic'}:{values:{api_listen:'0.0.0.0:'+port,api_secret:secret}}]}}
}
function gate(){let release;const promise=new Promise(r=>release=r);return {promise,release}}
async function settle(){for(let i=0;i<180;i++)await Promise.resolve()}
const method=m=>calls.filter(x=>x.init.method===m)
const props=active=>({active,version:0,selected:true})
const item=(t,key)=>nodes(t,'Button').find(x=>x.props.key===key)
const rule=disabled=>({type:'Domain',payload:'match.invalid',proxy:'p',index:2,extra:{disabled}})
const providers=n=>({providers:Object.fromEntries(Array.from({length:n},(_,i)=>['P'+i,{vehicleType:'HTTP',ruleCount:1}]))})
const group=now=>({name:'G',type:'Selector',now,all:['A','B','C']})
const groups=now=>({proxies:{G:group(now),A:{history:[{delay:11}]},B:{history:[{delay:12}]},C:{history:[{delay:13}]}}})
function mount(c){
 const page=owner(pages.ProxiesPage),card=owner(pages.GroupSection)
 page.render(props(c))
 const data=()=>nodes(page.render(),pages.GroupSection)[0].props
 return {data,draw:()=>card.render({...data(),expanded:true}),close(){page.close();card.close()}}
}
;(async()=>{
 const incomplete=()=>{console.error('incomplete after '+count);process.exitCode=1};process.once('beforeExit',incomplete)
 await test('B1: rediscovery before write, after PATCH, and during connection read never retargets the operation',async()=>{
  pref.savePreferences({interruptOnRuleDisable:true})
  for(const phase of ['preflight','secret','patch','connections','unchanged']){
   const c=wrt('rule-'+phase),p=owner(pages.RulesPage),hold=gate();let port=9090,secret='fixture',disabled=false,reading=false;calls.length=0
   responder=(u,i)=>{
    if(u.endsWith('/ubus'))return discovery(i,port,secret)
    if(u.includes('/providers/'))return {body:providers(0)}
    if(i.method==='PATCH'){disabled=true;return {status:204,responseWait:phase==='patch'?hold.promise:undefined}}
    if(i.method==='DELETE')return {status:204}
    if(u.endsWith('/connections'))return {responseWait:phase==='connections'?hold.promise:undefined,body:{connections:[{id:'one',rule:'Domain',rulePayload:'match.invalid'}]}}
    return {responseWait:reading&&['preflight','secret','unchanged'].includes(phase)?hold.promise:undefined,body:{rules:[{...rule(disabled),payload:u.includes(':9091/')?'different.invalid':'match.invalid'}]}}
   }
   p.render(props(c));await settle();now+=59900;reading=true;nodes(p.render(),'Toggle')[0].props.onChanged(false);await settle()
   assert.equal(calls.filter(x=>x.url.endsWith(':9090/rules')).length,phase==='connections'?3:2)
   if(phase==='secret')secret='renamed';else if(phase!=='unchanged')port=9091
   now+=200;hold.release();await settle();const t=p.render()
   assert.equal(method('PATCH').length,['preflight','secret'].includes(phase)?0:1)
   assert.equal(method('DELETE').length,phase==='unchanged'?1:0)
   assert.ok(!calls.some(x=>x.url.includes(':9091/')))
   if(phase==='preflight'||phase==='secret')assert.match(text(t),/来源已改变/)
   if(phase==='patch')assert.match(text(t),/未确认/)
   p.close()
  }
 })
 await test('B2: every batch dequeue checks the initiating identity, page and resolved port; no obsolete alerts',async()=>{
  for(const phase of ['headers','unmount','both','rediscover','background','hide-and-return']){
   const c=phase==='rediscover'?wrt('batched'):device('batched-'+phase),p=owner(pages.RulesPage),wait=gate();let port=9090
   calls.length=0;alerts.length=0
   pref.saveHeaders(c,'kernel','{"X-Scope":"A"}')
   responder=(u,i)=>u.endsWith('/ubus')?discovery(i,port):i.method==='PUT'?{responseWait:wait.promise,status:503}:{body:u.includes('/providers/')?providers(5):{rules:[rule(false)]}}
   p.render(props(c));await settle();const work=p.render().props.refreshable();await settle();assert.equal(method('PUT').length,3)
   if(phase==='unmount'||phase==='both')p.close()
   if(phase==='headers'||phase==='both')pref.saveHeaders(c,'kernel','{"X-Scope":"B"}')
   if(phase==='rediscover'){port=9091;now+=61000}
   if(phase==='background'){emitScene('background');emitScene('active')}
   if(phase==='hide-and-return'){p.render().props.onDisappear();p.render().props.onAppear();p.render()}
   wait.release();await work;await settle();assert.equal(method('PUT').length,3)
   assert.ok(method('PUT').every(x=>!x.url.includes(':9091/')&&x.init.headers['X-Scope']==='A'))
   assert.equal(alerts.length,phase==='rediscover'?1:0);p.close();pref.saveHeaders(c,'kernel','{}')
  }
 })
 await test('B3: remount waits for same-group PUT, including lost acknowledgement; reads the actual choice, then unlocks',async()=>{
  for(const lost of [false,true]){
   const c=device('remount-'+lost),hold=gate();let actual='A',reads=0;calls.length=0
   pref.savePreferences({disconnectOnSwitch:true})
   responder=(u,i)=>{
    if(i.method==='PUT')return {status:204,responseWait:hold.promise.then(()=>{actual=JSON.parse(i.body).name}),throw:lost?'lost':undefined}
    if(u.includes('/providers/'))return {body:providers(0)}
    if(u.endsWith('/connections'))return {body:{connections:[]}}
    reads++;return {body:groups(actual)}
   }
   const a=mount(c);await settle();item(a.draw(),'B').props.action();await settle();assert.equal(method('PUT').length,1);a.close()
   const before=reads,b=mount(c);await settle();const frozen=item(b.draw(),'C').props;assert.equal(frozen.disabled,true);frozen.action();await settle()
   assert.equal(reads,before);assert.equal(method('PUT').length,1);hold.release();await settle();b.draw();await settle()
   assert.equal(b.data().g.now,'B');assert.equal(store.get('dashboard_proxy_snapshot_v1').groups[0].now,'B');assert.equal(item(b.draw(),'C').props.disabled,false)
   frozen.action();await settle();assert.equal(method('PUT').length,1);assert.equal(method('DELETE').length,0)
   item(b.draw(),'C').props.action();await settle();b.draw();await settle();assert.equal(b.data().g.now,'C');assert.equal(method('PUT').length,2);b.close()
  }
 })
 await test('B4: stale first frame, failed live read, no-op and external changes cannot trigger a switch or disconnection',async()=>{
  const c=device('read-only'),wait=gate();let actual='A',fail=false;calls.length=0;pref.savePreferences({disconnectOnSwitch:true})
  responder=(u,i)=>i.method!=='GET'?{status:204}:u.includes('/providers/')?{body:providers(0)}:u.endsWith('/connections')?{body:{connections:[]}}:{body:groups(actual),responseWait:fail?wait.promise:undefined,status:fail?500:200}
  const a=mount(c);await settle();a.close();actual='B';fail=true
  const b=mount(c);await settle();const preview=b.draw();assert.equal(nodes(preview,'Text').filter(n=>text(n)==='A').length,2);assert.doesNotMatch(text(preview),/快照待核验/)
  const frozen=item(preview,'B').props;assert.equal(frozen.disabled,false);frozen.action();wait.release();await settle();assert.equal(item(b.draw(),'B').props.disabled,true);b.close()
  fail=false;await api.selectProxy(c,'G','B','A');await assert.rejects(api.selectProxy(c,'G','C','A'),/当前节点已变化/)
  assert.equal(method('PUT').length,0);assert.equal(method('DELETE').length,0)
 })
 await test('代理缓存首帧、返回标签与前台时不灰显，慢刷新期间点选仍先核对当前节点',async()=>{
  const c=device('entry-choice'),slow=gate();let actual='A',lag=false,changed=false
  calls.length=0;pref.savePreferences({disconnectOnSwitch:false})
  responder=(u,i)=>{
   if(i.method==='PUT'){actual=JSON.parse(i.body).name;return {status:204}}
   if(u.endsWith('/proxies/G'))return {body:group(actual)}
   if(u.includes('/providers/'))return {body:providers(0),responseWait:lag?slow.promise:undefined}
   return {body:groups(changed?'C':actual)}
  }
  const a=mount(c);await settle();a.close();lag=true;const b=mount(c);await settle()
  const choose=n=>{const btn=item(b.draw(),n);assert.equal(btn.props.disabled,false);btn.props.action()}
  choose('B');await settle();assert.equal(method('PUT').length,1);assert.equal(b.data().g.now,'B')
  emitScene('background');b.draw();emitScene('active');assert.equal(item(b.draw(),'A').props.disabled,false)
  changed=true;choose('A');await settle();assert.equal(method('PUT').length,1);slow.release();await settle();assert.equal(b.data().g.now,'C');b.close()
 })
 await test('B4: exact old route, stable unique IDs only; explicit disconnect-all remains separate',async()=>{
  const c=device('precise'),raw=(id,chains=['Leaf','A','G'],offset=0)=>({id,chains,start:new Date(now+offset).toISOString()})
  for(const scenario of ['ok','lost','mismatch','bad-read','same-leaf','revoked']){
   let switched=false;calls.length=0;pref.savePreferences({disconnectOnSwitch:true})
   responder=(u,i)=>{
    if(i.method==='PUT'){switched=true;return {status:204,throw:scenario==='lost'?'lost':undefined}}
    if(i.method==='DELETE')return {status:204}
    if(u.endsWith('/connections')){
     if(switched&&scenario==='revoked')pref.savePreferences({disconnectOnSwitch:false})
     return {body:{connections:[raw('one'),raw('two',['Leaf','A','G','Top']),raw('other',['Leaf','A','Other']),raw('another',['Else','A','G']),
       raw('bare',['Leaf']),raw('dup'),raw('dup'),raw('reused',undefined,switched?100:0),raw('partial',['Leaf','G']),raw('cycle',['Leaf','A','G','G']),
       switched?raw('new'):raw('gone'),raw('moved',switched?['B','G']:undefined)]}}
    }
    if(switched&&scenario==='bad-read')return {status:500}
    const proxies={G:group(switched&&scenario!=='mismatch'?'B':'A'),A:{all:['Leaf'],now:'Leaf'}}
    if(scenario==='same-leaf')proxies.B={all:['Leaf'],now:'Leaf'}
    return {body:{proxies}}
   }
   const work=api.selectProxy(c,'G','B','A')
   if(['lost','mismatch','bad-read'].includes(scenario))await assert.rejects(work);else await work
   assert.deepEqual(method('DELETE').map(x=>x.url),scenario==='ok'?[c.url+'/connections/one',c.url+'/connections/two']:[])
  }
  calls.length=0;await api.closeAllConnections(c);assert.deepEqual(method('DELETE').map(x=>x.url),[c.url+'/connections'])
 })
 await test('切换中立即高亮且不灰显；确认前拦连点，慢订阅与晚到的旧结果不阻塞或覆盖下一次切换',async()=>{
  const c=device('fast-switch'),confirm=gate(),slow=gate();let actual='A',waiting=false
  calls.length=0;pref.savePreferences({disconnectOnSwitch:false})
  responder=(u,i)=>{
   if(i.method==='PUT'){actual=JSON.parse(i.body).name;return {status:204}}
   if(u.endsWith('/proxies/G'))return {body:group(actual),responseWait:actual==='B'?confirm.promise:undefined}
   if(u.includes('/providers/')){if(actual==='B')waiting=true;return {body:providers(0),responseWait:actual==='B'?slow.promise:undefined}}
   return {body:groups(actual)}
  }
  const a=mount(c);await settle();const first=a.draw(),tap=item(first,'B').props.action
  const highlighted=(t,n)=>nodes(item(t,n),'VStack')[0].props.background.props.fill.light==='rgba(52,133,235,0.11)'
  tap();tap();const pending=a.draw();assert.ok(highlighted(pending,'B'));assert.ok(['A','B','C'].every(n=>item(pending,n).props.disabled===false))
  await settle();item(a.draw(),'C').props.action();await settle();assert.equal(method('PUT').length,1);assert.equal(a.data().g.now,'A')
  confirm.release();await settle();assert.ok(waiting);assert.equal(a.data().g.now,'B');assert.equal(item(a.draw(),'C').props.disabled,false)
  assert.equal(store.get('dashboard_proxy_snapshot_v1').groups[0].now,'B')
  item(first,'C').props.action();await settle();assert.equal(method('PUT').length,1)
  item(a.draw(),'C').props.action();await settle();assert.equal(a.data().g.now,'C');assert.equal(method('PUT').length,2)
  slow.release();await settle();a.draw();assert.ok(highlighted(a.draw(),'C'));assert.equal(a.data().g.now,'C');assert.equal(store.get('dashboard_proxy_snapshot_v1').groups[0].now,'C');a.close()
 })
 await test('确认后可立即切回，慢旧连接核对完成后不得断开已经重新使用的链路',async()=>{
  const c=device('slow-cleanup'),hold=gate();let actual='A',waiting=false
  calls.length=0;alerts.length=0;pref.savePreferences({disconnectOnSwitch:true})
  responder=(u,i)=>{
   if(i.method==='PUT'){actual=JSON.parse(i.body).name;return {status:204}}
   if(u.includes('/providers/'))return {body:providers(0)}
   if(u.endsWith('/connections')){
    const slow=actual==='B'&&!waiting;if(slow)waiting=true
    return {body:{connections:[{id:'one',chains:['A','G'],start:new Date(now).toISOString()}]},responseWait:slow?hold.promise:undefined}
   }
   return {body:groups(actual)}
  }
  const a=mount(c);await settle();item(a.draw(),'B').props.action();await settle();assert.ok(waiting);assert.equal(a.data().g.now,'B')
  item(a.draw(),'A').props.action();await settle();assert.equal(method('PUT').length,2);assert.equal(a.data().g.now,'A')
  hold.release();await settle();assert.equal(method('DELETE').length,0);assert.equal(alerts.length,0);a.close()
 })
 await test('切换应答与回读不符，恢复实际节点而非盲目回滚，不重试写入',async()=>{
  const c=device('switch-mismatch');let actual='A';calls.length=0;alerts.length=0;pref.savePreferences({disconnectOnSwitch:false})
  responder=(u,i)=>{
   if(i.method==='PUT'){actual='C';return {status:204}}
   if(u.endsWith('/proxies/G'))return {body:group(actual)}
   return {body:u.includes('/providers/')?providers(0):groups(actual)}
  }
  const a=mount(c);await settle();item(a.draw(),'B').props.action();await settle();a.draw();await settle();const v=a.draw()
  assert.equal(method('PUT').length,1);assert.equal(a.data().g.now,'C');assert.equal(item(v,'A').props.disabled,false)
  assert.equal(nodes(item(v,'C'),'VStack')[0].props.background.props.fill.light,'rgba(52,133,235,0.11)');assert.equal(alerts.length,1);a.close()
 })
 await test('旧连接断开失败只提示，不撤销已确认的选择',async()=>{
  const c=device('switch-cleanup-failed'),hold=gate();let actual='A';calls.length=0;alerts.length=0;pref.savePreferences({disconnectOnSwitch:true})
  responder=(u,i)=>{
   if(i.method==='PUT'){actual=JSON.parse(i.body).name;return {status:204}}
   if(i.method==='DELETE')return {status:500,responseWait:hold.promise}
   if(u.endsWith('/connections'))return {body:{connections:[{id:'one',chains:['A','G'],start:new Date(now).toISOString()}]}}
   return {body:u.includes('/providers/')?providers(0):groups(actual)}
  }
  const a=mount(c);await settle();item(a.draw(),'B').props.action();await settle();assert.equal(method('DELETE').length,1);assert.equal(a.data().g.now,'B');assert.equal(item(a.draw(),'C').props.disabled,false)
  hold.release();await settle();assert.equal(a.data().g.now,'B');assert.equal(alerts.length,1);assert.match(alerts[0].message,/部分旧连接/);a.close()
 })
 await test('B5: automatic and manual probes distinguish 401, malformed, transport, 504/zero timeout, cancellation and recovery',async()=>{
  const c=device('delay-errors'),card=owner(pages.GroupSection),g={...group('A'),all:['A','B','C','D','E','F'],delays:{}}
  const input={c,g,expanded:true,onChanged(){}};let recovery=false
  responder=u=>recovery?{body:{delay:72}}:u.includes('/A/')?{status:401}:u.includes('/B/')?{status:504}:u.includes('/C/')?{body:{delay:0}}:u.includes('/D/')?{body:{delay:'bad'}}:u.includes('/E/')?{throw:'transport'}:{body:{delay:33}}
  card.render(input);await settle();const t=card.render();assert.match(text(item(t,'A')),/认证失败/);assert.match(text(item(t,'B')),/超时/);assert.match(text(item(t,'C')),/超时/)
  for(const name of ['D','E'])assert.match(text(item(t,name)),/测速失败/)
  const bolt=()=>nodes(card.render(),'Button').find(x=>x.props.systemImage==='bolt.fill').props.action();await bolt()
  const hidden=card.render({...input,hideTimeouts:true});for(const name of ['A','D','E','F'])assert.ok(item(hidden,name));for(const name of ['B','C'])assert.ok(!item(hidden,name))
  const other=owner(pages.GroupSection);assert.match(text(item(other.render({...input,g:{...g,name:'other'},autoTest:false}),'A')),/未测速/);other.close()
  recovery=true;await bolt();assert.doesNotMatch(text(card.render()),/超时|失败/);assert.match(text(item(card.render(),'A')),/72ms/);card.close()
  const results=[],errors=[];const cancelled=await api.testGroup(c,g,(...args)=>results.push(args),()=>false,(...args)=>errors.push(args))
  assert.equal(Object.keys(cancelled).length,0);assert.equal(results.length+errors.length,0)
 })
 await test('连接页短暂切换、详情返回和组件重建：保持 4 KB/s，慢响应后直接变为 2 KB/s',async()=>{
  for(const mode of ['tab','detail','remount']){
   const c=device('recent-'+mode),hold=gate();let p=owner(pages.ConnectionsPage),bytes=0,waiting=false
   responder=()=>({body:{connections:[{id:'one',metadata:{host:'rate.invalid'},download:bytes,upload:bytes/2}]},responseWait:waiting?hold.promise:undefined})
   p.render(props(c));await settle();bytes=4096;now+=1000;await p.render().props.refreshable();await settle()
   function check(t,down,up){const row=button(t,'查看连接详情');assert.ok(text(row).includes(down+' KB/s'),text(row));assert.ok(text(row).includes(up+' KB/s'));assert.doesNotMatch(text(row),/—|0 B\/s/)}
   check(p.render(),'4.0','2.0');waiting=true
   if(mode==='tab')check(p.render({...props(c),selected:false}),'4.0','2.0')
   if(mode==='detail'){button(p.render(),'查看连接详情').props.action();const d=p.render().props.navigationDestination;assert.equal(d.content.props.stale,false);d.onChanged(false)}
   if(mode==='remount'){p.close();p=owner(pages.ConnectionsPage)}
   assert.equal(intervals.size,0);now+=1300;bytes+=6144
   check(p.render(props(c)),'4.0','2.0');await settle();now+=1700;check(p.render(),'4.0','2.0')
   hold.release();await settle();check(p.render(),'2.0','1.0');p.close()
  }
 })
 await test('速率只留在内存：时钟变化、偶发失败和超时不清空显示，身份变化不沿用',async()=>{
  for(const mode of ['expired','background','clock','error','source','timeout']){
   const c=device('rate-stop-'+mode),p=owner(pages.ConnectionsPage),hold=gate();let bytes=0;now+=12000
   responder=()=>({body:{connections:[{id:'cached',metadata:{host:'rate.invalid'},download:bytes}]}})
   p.render(props(c));await settle();now+=1000;bytes=4096;await p.render().props.refreshable();await settle();assert.match(text(p.render()),/4.0 KB\/s/)
   const frozen=store.get('dashboard_connections_snapshot_v1');assert.equal(frozen.key,model.sourceKey(c));assert.equal(frozen.conns[0].downSpeed,0)
   if(mode==='error'){responder=()=>({status:503});await p.render().props.refreshable();await settle()}
   if(mode==='background'){emitScene('background');emitScene('active')}
   if(mode==='timeout'){responder=()=>({body:{connections:[]},responseWait:hold.promise});const work=p.render().props.refreshable();await settle();now+=9000;hold.release();await work;await settle()}
   p.render({...props(c),selected:false});now+=mode==='expired'?10001:mode==='clock'?-500:500
   const other=mode==='source'?{...c,url:'http://different.invalid'}:c
   responder=()=>({body:{connections:[]},responseWait:hold.promise});const t=p.render(props(other));if(mode==='source')assert.doesNotMatch(text(t),/4.0 KB\/s/);else assert.match(text(t),/4.0 KB\/s/)
   hold.release();await settle();p.close()
  }
 })
 await test('B6: old snapshots retain last rates but do not claim active status before the live read, including detail',async()=>{
  for(const mode of ['tab','background']){
   const c=device('old-'+mode),p=owner(pages.ConnectionsPage),wait=gate();let bytes=0
   responder=()=>({body:{connections:[{id:'old',download:bytes,metadata:{host:'old.invalid'}}]}})
   p.render(props(c));await settle();now+=1000;bytes=4096;await p.render().props.refreshable();assert.match(text(p.render()),/4.0 KB\/s/)
   if(mode==='tab')p.render({...props(c),selected:false});else emitScene('background')
   now+=3600000;if(mode==='background')emitScene('active')
   responder=()=>({body:{connections:[]},responseWait:wait.promise});const first=p.render(props(c));assert.match(text(first),/old.invalid/);assert.doesNotMatch(text(first),/快照|暂不可用/);assert.match(text(first),/4.0 KB\/s/)
   button(first,'查看连接详情').props.action();const dest=p.render().props.navigationDestination;wait.release();await settle();const detail=owner(pages.ConnectionDetailPage)
   const words=text(detail.render(dest.content.props));assert.equal(dest.content.props.stale,true);assert.match(words,/old.invalid/);assert.match(words,/4.0 KB\/s/);assert.doesNotMatch(words,/快照|暂不可用|活跃中/);detail.close()
   dest.onChanged(false);p.render();await settle();assert.doesNotMatch(text(p.render()),/old.invalid|快照已过期/);p.close()
  }
 })
 await test('显示不设时限：离开超过十秒、一小时、一天或后台重建后不闪横线或假零，重新采样不计离开期间流量',async()=>{
  for(const [mode,gap] of [['tab',10001],['background',3600000],['tab',86400000],['remount',120000],['expired-list',86400000]]){
   const c=device('indefinite-'+mode+'-'+gap),hold=gate();let p=owner(pages.ConnectionsPage),waiting=false,bytes=1000
   responder=()=>({responseWait:waiting?hold.promise:undefined,body:{connections:[{id:'one',metadata:{host:'saved.invalid'},download:bytes,upload:bytes/2}]}})
   p.render(props(c));await settle();bytes+=4096;now+=1000;await p.render().props.refreshable();await settle()
   if(mode==='tab')p.render({...props(c),selected:false});else if(mode==='background')emitScene('background');else {p.close();p=owner(pages.ConnectionsPage)}
   now+=gap;bytes+=10000000;waiting=true;if(mode==='background')emitScene('active')
   function held(t){assert.match(text(t),/4.0 KB\/s/);assert.match(text(t),/2.0 KB\/s/);assert.doesNotMatch(text(t),/速率.*—/)}
   const first=p.render(props(c));if(mode==='expired-list')assert.doesNotMatch(text(first),/saved.invalid/);else held(first);await settle()
   const pick=(title,value)=>nodes(p.render(),'Picker').find(n=>n.props.title===title).props.onChanged(value)
   if(mode!=='expired-list')for(const v of ['group','path','rank','list']){pick('连接视图',v);if(v==='rank')pick('排行指标','downSpeed');held(p.render())}
   hold.release();waiting=false;await settle();held(p.render());assert.equal(model.historyFor(c).active[0].downSpeed,0)
   now+=1000;bytes+=3072;await p.render().props.refreshable();await settle();const t=text(p.render());assert.match(t,/3.0 KB\/s/);assert.match(t,/1.5 KB\/s/);assert.doesNotMatch(t,/4.0 KB\/s/);p.close()
  }
 })
 await test('重建采样时，同 ID 不同连接、计数器重置和已消失的连接不能继承速率',()=>{
  const h=new model.ConnectionHistory(),x={id:'same',start:3,host:'one.invalid',src:'s',dst:'d',network:'tcp',up:10,down:20}
  for(const patch of [{host:'other.invalid'},{start:4},{dst:'other'},{up:0}]){
   h.sampleForDisplay([x],now);now+=1000;h.sampleForDisplay([{...x,down:120}],now);now+=20000
   assert.equal(h.sampleForDisplay([{...x,down:999,...patch}],now)[0].downSpeed,0);h.invalidate()
  }
  h.sampleForDisplay([x],now);h.resume();assert.deepEqual(Array.from(h.sampleForDisplay([],now+86400000)),[])
 })
 await test('冷启动先进入代理再打开连接，首帧上下行有数字，预取计数直接参与首次速率计算',async()=>{
  for(const mode of ['early','late','disk','reused','expired','too-close','reset']){
   const c=device('cold-'+mode),p=owner(pages.ConnectionsPage),hold=gate();let bytes=100,host='initial.invalid',loading=false
   const start=new Date(now-30000).toISOString();calls.length=0;now+=15000
   const recent={id:'one',host,src:'',dst:'',start:Date.parse(start),up:2,down:4,upSpeed:90,downSpeed:30}
   store.set('dashboard_connections_snapshot_v1',{key:model.sourceKey(c),at:now,conns:[recent]})
   responder=()=>({body:{connections:[{id:'one',start,metadata:{host},download:bytes,upload:bytes/2}]},responseWait:loading?hold.promise:undefined})
   const inactive={...props(c),selected:false}
   if(mode==='late'){p.render(inactive);await settle()}
   if(mode!=='disk'){pages.prefetchConnections(c);await settle()}
   if(mode!=='late'){p.render(inactive);await settle()}
   assert.equal(intervals.size,0);assert.equal(calls.length,mode==='disk'?0:1)
   now+=mode==='too-close'?50:mode==='expired'?12000:2000;bytes=mode==='reset'?20:8292;loading=true
   if(mode==='reused')host='other.invalid'
   const check=t=>{const v=text(button(t,'查看连接详情'));assert.match(v,/初始速率.*0 B\/s.*0 B\/s/);assert.doesNotMatch(v,/—|90 B\/s|30 B\/s/)}
   check(p.render(inactive));check(p.render(props(c)));await settle();check(p.render());assert.equal(calls.length,mode==='disk'?1:2)
   hold.release();await settle();const current=text(button(p.render(),'查看连接详情'));assert.doesNotMatch(current,/初始速率|—/)
   if(mode==='early'||mode==='late')assert.match(current,/4.0 KB\/s.*2.0 KB\/s/)
   else assert.match(current,/0 B\/s.*0 B\/s/)
   assert.equal(model.historyFor(c).closed.length,0);p.close()
  }
 })
 await test('重叠预取不计算速率，首帧详情不采用存储中的速率值',async()=>{
  const h=new model.ConnectionHistory(),c=device('cold-detail'),hold=gate(),p=owner(pages.ConnectionsPage)
  const row={id:'one',host:'initial.invalid',start:now,up:2,down:4,upSpeed:90,downSpeed:30,src:'',dst:''}
  h.prefetch([row],now);assert.equal(h.sampleForDisplay([{...row,down:4096}],now+1000,now-300)[0].downSpeed,0)
  store.set('dashboard_connections_snapshot_v1',{key:model.sourceKey(c),at:now,conns:[row]})
  responder=()=>({body:{connections:[]},responseWait:hold.promise})
  button(p.render(props(c)),'查看连接详情').props.action();const d=p.render().props.navigationDestination.content,detail=owner(d.type)
  const t=text(detail.render(d.props));assert.match(t,/初始速率/);assert.equal((t.match(/\b0 B\/s/g)||[]).length,2);assert.doesNotMatch(t,/90 B\/s|30 B\/s|活跃中/)
  hold.release();await settle();detail.close();p.close()
 })
 await test('连接缓存保留列表、分组、拓扑和排行速率行，未采样不伪造速率或名次',async()=>{
  const c=device('entry-rate'),p=owner(pages.ConnectionsPage),hold=gate()
  store.set('dashboard_connections_snapshot_v1',{key:model.sourceKey(c),at:now,conns:[{id:'one',host:'cached.invalid',src:'',dst:'',start:now,up:2,down:4,upSpeed:90,downSpeed:30}]})
  responder=()=>({body:{connections:[{id:'one',metadata:{host:'cached.invalid'},download:1024}]},responseWait:hold.promise})
  p.render(props(c));await settle()
  const pick=(title,value)=>nodes(p.render(),'Picker').find(n=>n.props.title===title).props.onChanged(value)
  for(const view of ['list','group','path','rank']){
   pick('连接视图',view);if(view==='rank')pick('排行指标','downSpeed')
   const t=p.render();assert.match(text(t),/初始速率.*0 B\/s.*0 B\/s/);assert.doesNotMatch(text(t),/90 B\/s|30 B\/s|#1/)
  }
  hold.release();await settle();const t=p.render();assert.equal(nodes(t,'Picker').find(n=>n.props.title==='排行指标').props.value,'downSpeed');assert.match(text(t),/B\/s/);p.close()
 })
 await test('Silent connection hydration hides stale rates until success and still reports failed reads',async()=>{
  const c=device('silent-snapshot'),p=owner(pages.ConnectionsPage),hold=gate()
  store.set('dashboard_connections_snapshot_v1',{key:model.sourceKey(c),at:now,conns:[{id:'one',host:'cached.invalid',src:'',dst:'',start:now,up:2,down:4,upSpeed:90,downSpeed:30}]})
  responder=()=>({status:503,responseWait:hold.promise})
  const preview=text(p.render(props(c)));assert.match(preview,/cached.invalid/);assert.match(preview,/初始速率.*0 B\/s/);assert.doesNotMatch(preview,/过期|暂不可用|请求未完成|90 B\/s|30 B\/s/)
  hold.release();await settle();assert.doesNotMatch(text(p.render()),/连续读取失败/)
  await p.render().props.refreshable();assert.doesNotMatch(text(p.render()),/连续读取失败/)
  await p.render().props.refreshable();const failed=text(p.render());assert.match(failed,/连续读取失败/);assert.match(failed,/初始速率.*0 B\/s/);assert.doesNotMatch(failed,/90 B\/s|30 B\/s/)
  responder=()=>({body:{connections:[{id:'one',metadata:{host:'new.invalid'},download:1024}]}});await p.render().props.refreshable();await settle()
  const recovered=text(p.render());assert.match(recovered,/new.invalid/);assert.doesNotMatch(recovered,/过期|暂不可用|请求未完成|连续读取失败/);p.close()
 })
 await test('缓存规则提供者可以立即点按或下拉，核对后才更新，条目消失则不写入',async()=>{
  for(const batch of [false,true])for(const missing of [false,true]){
   const c=device('entry-provider-'+batch+missing),hold=gate(),page=owner(pages.RulesPage),card=owner(pages.ProviderCard)
   let slow=false;calls.length=0;alerts.length=0
   responder=(u,i)=>i.method==='PUT'?{status:204}:u.includes('/providers/')?{body:providers(missing&&slow?0:1),responseWait:slow?hold.promise:undefined}:{body:{rules:[]}}
   const seed=owner(pages.RulesPage);seed.render(props(c));await settle();seed.close();slow=true
   page.render(props(c));await settle();item(page.render(),'providers').props.action();const tree=page.render()
   const view=card.render(nodes(tree,pages.ProviderCard)[0].props),btn=button(view,'更新规则提供者')
   assert.equal(btn.props.disabled,false);const action=batch?tree.props.refreshable():btn.props.action();await settle();assert.equal(method('PUT').length,0)
   hold.release();await action;await settle();assert.equal(method('PUT').length,missing?0:1);assert.equal(alerts.length,Number(missing));card.close();page.close()
  }
 })
 await test('B7: single refresh and pull share only the same pending write and can retry after success or failure',async()=>{
  for(const fail of [false,true]){
   const c=device('coalesce-'+fail),p=owner(pages.RulesPage),card=owner(pages.ProviderCard),wait=gate();calls.length=0;alerts.length=0
   responder=(u,i)=>i.method==='PUT'?{responseWait:wait.promise,status:fail?503:204}:{body:u.includes('/providers/')?providers(1):{rules:[rule(false)]}}
   p.render(props(c));await settle();item(p.render(),'providers').props.action();const tree=p.render(),view=card.render(nodes(tree,pages.ProviderCard)[0].props)
   const single=button(view,'更新规则提供者').props.action();await settle();const batch=tree.props.refreshable();await settle();assert.equal(method('PUT').length,1)
   const extra=[api.updateProvider(c,'proxies','P0'),api.updateProvider(c,'rules','P1'),api.updateProvider(device('elsewhere'),'rules','P0')]
   await settle();assert.equal(method('PUT').length,4);wait.release();await Promise.allSettled(extra);await Promise.all([single,batch]);assert.equal(method('PUT').length,4);assert.equal(alerts.length,Number(fail))
   responder=()=>({status:204});await api.updateProvider(c,'rules','P0');assert.equal(method('PUT').length,5);card.close();p.close()
  }
 })
 await test('B7: a late-list provider already updating is joined even when it finishes before its original queue position',async()=>{
  const c=device('tail-member'),p=owner(pages.RulesPage),card=owner(pages.ProviderCard),singleGate=gate(),batchGate=gate();calls.length=0
  responder=(u,i)=>i.method==='PUT'?{responseWait:u.endsWith('/P4')?singleGate.promise:batchGate.promise,status:204}:{body:u.includes('/providers/')?providers(5):{rules:[]}}
  p.render(props(c));await settle();item(p.render(),'providers').props.action();const tree=p.render(),view=card.render(nodes(tree,pages.ProviderCard)[4].props)
  const single=button(view,'更新规则提供者').props.action();await settle();const batch=tree.props.refreshable();await settle()
  assert.equal(method('PUT').length,3);singleGate.release();await single;await settle();assert.equal(method('PUT').length,4)
  batchGate.release();await batch;assert.deepEqual(method('PUT').map(x=>x.url.split('/').pop()).sort(),['P0','P1','P2','P3','P4']);card.close();p.close()
 })
 assert.equal(sceneListeners.size,0);assert.equal(intervals.size,0);process.off('beforeExit',incomplete)
 console.log(count+' v1.213 proxy audit checks passed (mock IO).')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
