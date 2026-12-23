// Rules page: collapsible search, per-rule toggle, optional connection interruption. All IO/native hooks mocked; no device or remote.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
scripting.useState=function(v){const slots=hooks,i=hookIndex++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]}
function owner(fn){const state={hooks:[],cleanups:new Map()};return {render(props={}){const saved={hooks,cleanups,effects,hookIndex};hooks=state.hooks;cleanups=state.cleanups;effects=[];hookIndex=0;const tree=fn(props),queued=effects;({hooks,cleanups,effects,hookIndex}=saved);for(const f of queued){const sc=cleanups;cleanups=state.cleanups;f();cleanups=sc}return tree},close(){for(const f of state.cleanups.values())f();state.cleanups.clear()}}}
async function settle(){for(let i=0;i<100;i++)await Promise.resolve()}
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
const base={id:'pull',kind:'clash',name:'Pull',url:'http://pull-a.invalid'}
const rule=n=>({type:'DOMAIN',payload:n,proxy:'DIRECT'})
const conn=n=>({id:n,metadata:{host:n+'.invalid'},upload:1,download:1})
const prov={providers:{A:{type:'Rule',vehicleType:'HTTP',ruleCount:1,proxies:[]}}}

const mkRule=(i,type,payload,proxy,disabled)=>({index:i,type,payload,proxy,size:-1,...(disabled===undefined?{}:{extra:{disabled}})})
const kernelOf=(rules,conns=[])=>{
 const k={rules,conns,patches:[],deletes:[],patchGate:undefined,failPatch:false,failRead:false}
 k.responder=(u,i)=>{
  if(i?.method==='PATCH'&&u.endsWith('/rules/disable')){k.patches.push(JSON.parse(i.body));if(k.failPatch)return {status:500};const b=JSON.parse(i.body);const apply=()=>{for(const [idx,v] of Object.entries(b)){const r=k.rules.find(x=>x.index===Number(idx));if(r&&r.extra)r.extra.disabled=v}};if(k.patchGate)return {wait:k.patchGate.promise.then(apply),status:204};apply();return {status:204}}
  if(i?.method==='DELETE'&&u.includes('/connections/')){k.deletes.push(decodeURIComponent(u.split('/connections/')[1]));return {status:204}}
  if(u.includes('/providers/rules'))return {body:{providers:{Alpha:{type:'Rule',vehicleType:'HTTP',ruleCount:2,behavior:'domain'},Beta:{type:'Rule',vehicleType:'File',ruleCount:1,behavior:'ipcidr'}}}}
  if(u.endsWith('/rules')){if(k.failRead)return {status:500};return {body:{rules:JSON.parse(JSON.stringify(k.rules))}}}
  if(u.endsWith('/connections'))return {body:{connections:k.conns}}
  return {status:204}
 }
 return k
}
const cn=(id,rule,rulePayload)=>({id,rule,rulePayload,upload:1,download:1,metadata:{host:id+'.invalid'}})
const toggles=t=>nodes(t,'Toggle').filter(x=>x.props.title==='启用规则')
;(async()=>{
 await test('rules top matches connection grouping; search toggle retains filtering, separate inputs and current-tab clear',async()=>{
  const k=kernelOf([mkRule(0,'DomainSuffix','google.com','Proxy',false),mkRule(1,'GeoIP','CN','DIRECT',false),mkRule(2,'Match','','Final',false)]);responder=k.responder
  const page=owner(pages.RulesPage),props={active:{...base,id:'rt-search',url:'http://rt-s.invalid'},version:0,selected:true}
  page.render(props);await settle();let t=page.render(props)
  assert.equal(nodes(trailing(t.props.toolbar),'Button').length,0);assert.deepEqual(nodes(trailing(t.props.toolbar),'Toggle').map(x=>x.props.title),['禁用规则时打断连接'])
  const field=()=>nodes(t,'TextField')[0],pick=k=>nodes(t,'Button').find(b=>b.props.key===k)
  const search=()=>button(t,'搜索规则与提供者').props.action()
  assert.equal(field(),undefined,'default hidden');assert.equal(nodes(t,'Picker').length,0)
  const group=nodes(t,'HStack').find(n=>n.props.background?.props.cornerRadius===14)
  assert.equal(group.props.padding,4);assert.equal(group.props.spacing,2);assert.equal(group.props.background.props.fill.light,'#e9eef6');assert.equal(group.props.background.props.fill.dark,'#1e2c43')
  assert.equal(nodes(group,'Circle').length,0,'no connection status dots');assert.equal(nodes(group,'Menu').length,0,'no sorting menu')
  const visual=k=>nodes(pick(k),'HStack')[0]
  assert.equal(visual('rules').props.background.props.fill,home.CARD_BG);assert.equal(visual('providers').props.background.props.fill,'clear');assert.equal(visual('rules').props.background.props.cornerRadius,11)
  assert.equal(text(pick('rules')),'规则 3');assert.equal(text(pick('providers')),'提供者 2')
  search();t=page.render(props);assert.equal(field().props.title,'搜索匹配内容、类型或策略')
  const row=nodes(t,'HStack').find(n=>n.props.children.some(c=>c.type==='TextField'))
  assert.equal(row.props.background.props.fill,home.CARD_BG);assert.equal(row.props.background.props.cornerRadius,15);assert.equal(field().props.background,undefined)
  assert.equal(nodes(row,'Image')[0].props.systemName,'magnifyingglass');assert.equal(field().props.frame.minHeight,43);assert.equal(field().props.font,15);assert.equal(field().props.prompt,'搜索匹配内容、类型或策略');assert.equal(field().props.textFieldStyle,'plain');assert.equal(field().props.labelsHidden,true);assert.equal(field().props.lineLimit,1)
  assert.ok(!nodes(t,'Button').some(b=>b.props.accessibilityLabel==='清除规则搜索'))
  field().props.onChanged('geoip');t=page.render(props);assert.ok(text(t).includes('CN'));assert.ok(!text(t).includes('google.com'))
  field().props.onChanged('final');t=page.render(props);assert.ok(text(t).includes('#3'),'original rule number kept')
  pick('providers').props.action();t=page.render(props);assert.equal(field().props.title,'搜索提供者');assert.equal(field().props.value,'')
  assert.equal(visual('rules').props.background.props.fill,'clear');assert.equal(visual('providers').props.background.props.fill,home.CARD_BG)
  assert.equal(nodes(t,pages.ProviderCard).length,2);field().props.onChanged('file');t=page.render(props);assert.equal(nodes(t,pages.ProviderCard).length,1)
  field().props.onChanged('alp');t=page.render(props);assert.equal(nodes(t,pages.ProviderCard).length,1)
  const clear=button(t,'清除提供者搜索');assert.equal(clear.props.padding.trailing,4);assert.equal(nodes(clear,'Image')[0].props.systemName,'xmark.circle.fill');clear.props.action();t=page.render(props);assert.equal(field().props.value,'');assert.equal(nodes(t,pages.ProviderCard).length,2)
  field().props.onChanged('file');t=page.render(props);pick('rules').props.action();t=page.render(props);assert.equal(field().props.value,'final','rules input kept')
  button(t,'清除规则搜索').props.action();t=page.render(props);assert.equal(field().props.value,'');assert.ok(text(t).includes('google.com'))
  pick('providers').props.action();t=page.render(props);assert.equal(field().props.value,'file','clear only affects current tab')
  search();t=page.render(props);assert.equal(field(),undefined);assert.equal(nodes(t,pages.ProviderCard).length,2,'collapsing search clears both queries')
  page.close()
 })
 await test('规则条目单独为匹配内容留宽，提供者有独立刷新入口',async()=>{
  const payload='long.rule.matching.payload.example.invalid',k=kernelOf([mkRule(0,'DomainSuffix',payload,'DIRECT',false)]);responder=k.responder
  const props={active:{...base,id:'rt-layout',url:'http://rt-layout.invalid'},version:0,selected:true},page=owner(pages.RulesPage)
  page.render(props);await settle();const t=page.render(props)
  const match=nodes(t,'Text').find(n=>text(n)===payload)
  assert.equal(match.props.frame.maxWidth,'infinity');assert.equal(match.props.lineLimit,undefined);assert.equal(match.props.fixedSize.vertical,true)
  assert.equal(toggles(t).length,1);assert.ok(text(t).includes('#1'));assert.ok(text(t).includes('DIRECT'))
  page.close()
  const card=render(pages.ProviderCard,{c:props.active,p:{name:'example',vehicleType:'HTTP',count:10,behavior:'domain'},kind:'rules',onChanged(){}},true)
  assert.equal(button(card,'更新规则提供者').props.disabled,false);assert.ok(text(card).includes('10 条规则'));assert.ok(text(card).includes('更新时间未提供'));unmount()
 })
 await test('rule search edit, clear and tab switch reset pagination to 80 without fetching again',async()=>{
  const k=kernelOf(Array.from({length:170},(_,i)=>mkRule(i,'Domain','item-'+i,'P',false)));let reads=0;responder=(u,i)=>{if(u.endsWith('/rules'))reads++;return k.responder(u,i)}
  const page=owner(pages.RulesPage),props={active:{...base,id:'rt-pages',url:'http://rt-pages.invalid'},version:0,selected:true};page.render(props);await settle();let t=page.render(props),n=reads
  button(t,'加载更多').props.action();t=page.render(props);assert.ok(text(t).includes('#160'))
  button(t,'搜索规则与提供者').props.action();t=page.render(props);nodes(t,'TextField')[0].props.onChanged('item');t=page.render(props);assert.ok(text(t).includes('#80'));assert.ok(!text(t).includes('#81'))
  button(t,'加载更多').props.action();t=page.render(props);button(t,'清除规则搜索').props.action();t=page.render(props);assert.ok(!text(t).includes('#81'))
  button(t,'加载更多').props.action();t=page.render(props);nodes(t,'Button').find(b=>b.props.key==='providers').props.action();t=page.render(props);nodes(t,'Button').find(b=>b.props.key==='rules').props.action();t=page.render(props);assert.ok(!text(t).includes('#81'));assert.equal(reads,n)
  page.close()
 })
 await test('unsupported kernel (no index/extra.disabled): no switch, rows unchanged',async()=>{
  const k=kernelOf([mkRule(undefined,'Domain','a.com','P')].map(r=>{delete r.index;return r}));responder=k.responder
  const page=owner(pages.RulesPage),props={active:{...base,id:'rt-old',url:'http://rt-o.invalid'},version:0,selected:true}
  page.render(props);await settle();const t=page.render(props);assert.ok(text(t).includes('a.com'));assert.equal(toggles(t).length,0);page.close()
 })
 await test('toggle: optimistic, PATCH body {index:bool}, read-back, failure rollback, repeat click not concurrent, stale source isolated',async()=>{
  const k=kernelOf([mkRule(0,'Domain','a.com','P',false),mkRule(1,'Domain','b.com','Q',false)]);responder=k.responder
  const page=owner(pages.RulesPage),props={active:{...base,id:'rt-tog',url:'http://rt-t.invalid'},version:0,selected:true}
  page.render(props);await settle();let t=page.render(props);assert.equal(toggles(t).length,2);assert.equal(toggles(t)[1].props.value,true)
  k.patchGate=gate();toggles(t)[1].props.onChanged(false);t=page.render(props);assert.equal(toggles(t)[1].props.value,false,'optimistic');assert.equal(toggles(t)[1].props.disabled,true,'busy')
  toggles(t)[1].props.onChanged(true);toggles(t)[1].props.onChanged(false);await settle();assert.equal(k.patches.length,1,'repeat click does not send a second PATCH');assert.deepEqual(k.patches[0],{1:true})
  k.patchGate.resolve();await settle();await settle();t=page.render(props);assert.equal(toggles(t)[1].props.value,false);assert.equal(toggles(t)[1].props.disabled,false);assert.equal(toggles(t)[0].props.value,true)
  // failure rolls back and shows existing hint
  k.patchGate=undefined;k.failPatch=true;toggles(t)[0].props.onChanged(false);t=page.render(props);assert.equal(toggles(t)[0].props.value,false);await settle();t=page.render(props)
  assert.equal(toggles(t)[0].props.value,true,'rolled back');assert.ok(text(t).includes('请求未完成'));k.failPatch=false
  // enable again: body false
  toggles(t)[1].props.onChanged(true);await settle();await settle();assert.deepEqual(k.patches.at(-1),{1:false});t=page.render(props);assert.equal(toggles(t)[1].props.value,true)
  // source switch while PATCH in flight: result of old source never shown on the new one
  k.patchGate=gate();toggles(t)[0].props.onChanged(false);await settle()
  const k2=kernelOf([mkRule(0,'Domain','other.com','Z',false)]);responder=k2.responder
  const other={...props,active:{...props.active,url:'http://rt-u.invalid'}};t=page.render(other);await settle();t=page.render(other)
  k.patchGate.resolve();await settle();await settle();t=page.render(other);assert.ok(text(t).includes('other.com'));assert.ok(!text(t).includes('a.com'));assert.equal(toggles(t)[0].props.value,true)
  page.close()
 })
 await test('interruptOnRuleDisable: default off + persisted + normalized; closes only matching connections, only on successful disable',async()=>{
  assert.equal(pref.DEFAULTS.interruptOnRuleDisable,false);assert.equal(pref.normalizePreferences({interruptOnRuleDisable:'yes'}).interruptOnRuleDisable,false)
  pref.savePreferences({interruptOnRuleDisable:true});assert.equal(pref.getPreferences().interruptOnRuleDisable,true);pref.savePreferences({interruptOnRuleDisable:false});assert.equal(pref.getPreferences().interruptOnRuleDisable,false)
  const conns=[cn('hit1','Domain','a.com'),cn('hit2','Domain','a.com'),cn('other-payload','Domain','b.com'),cn('other-type','DomainSuffix','a.com'),cn('nomatch','',''),]
  const run=async(on,idx,toDisabled)=>{
   const k=kernelOf([mkRule(0,'Domain','a.com','P',!toDisabled),mkRule(1,'Domain','b.com','Q',false)],conns);responder=k.responder
   pref.savePreferences({interruptOnRuleDisable:on})
   const page=owner(pages.RulesPage),props={active:{...base,id:'rt-int'+Math.random(),url:'http://rt-i.invalid'},version:0,selected:true}
   page.render(props);await settle();let t=page.render(props);toggles(t)[idx].props.onChanged(!toDisabled);await settle();await settle();await settle();page.close();return k
  }
  let k=await run(true,0,true);assert.deepEqual(k.deletes.sort(),['hit1','hit2'],'only matching ids closed, never all')
  k=await run(false,0,true);assert.deepEqual(k.deletes,[],'option off: no interruption')
  k=await run(true,0,false);assert.deepEqual(k.deletes,[],'enabling never interrupts')
  // failed PATCH: no interruption
  const kf=kernelOf([mkRule(0,'Domain','a.com','P',false)],conns);kf.failPatch=true;responder=kf.responder;pref.savePreferences({interruptOnRuleDisable:true})
  const page=owner(pages.RulesPage),props={active:{...base,id:'rt-int-fail',url:'http://rt-f.invalid'},version:0,selected:true};page.render(props);await settle();let t=page.render(props);toggles(t)[0].props.onChanged(false);await settle();await settle();assert.deepEqual(kf.deletes,[]);page.close()
  // partial close failure is summarized
  const kp=kernelOf([mkRule(0,'Domain','a.com','P',false)],conns);const base2=kp.responder;responder=(u,i)=>i?.method==='DELETE'&&u.endsWith('/hit2')?{status:500}:base2(u,i)
  const page2=owner(pages.RulesPage),props2={active:{...base,id:'rt-int-part',url:'http://rt-p.invalid'},version:0,selected:true};page2.render(props2);await settle();t=page2.render(props2);toggles(t)[0].props.onChanged(false);await settle();await settle();await settle();t=page2.render(props2)
  assert.ok(text(t).includes('1 条连接未能关闭'));page2.close();pref.savePreferences({interruptOnRuleDisable:false})
 })
 await test('缓存只读；加载中、加载失败及同索引规则被替换均不发送错误 PATCH',async()=>{
  const props={active:{...base,id:'cache-safety'},version:0,selected:true},k=kernelOf([mkRule(0,'Domain','a.invalid','P',false)])
  responder=k.responder;const first=owner(pages.RulesPage);first.render(props);await settle();first.close()
  const page=owner(pages.RulesPage),g=gate();responder=(u,i)=>({...k.responder(u,i),wait:g.promise})
  const cached=toggles(page.render(props))[0];assert.equal(cached.props.disabled,false);assert.equal(cached.props.overlay.content.props.fill,'clear')
  cached.props.onChanged(false);await settle();assert.equal(k.patches.length,0)
  g.resolve();await settle();let t=page.render(props);assert.equal(toggles(t)[0].props.disabled,false)
  k.rules[0]=mkRule(0,'Domain','b.invalid','P',false);responder=k.responder;toggles(t)[0].props.onChanged(false);await settle();t=page.render(props)
  assert.equal(k.patches.length,0);assert.ok(text(t).includes('b.invalid'));assert.ok(text(t).includes('规则已变化'))
  k.failRead=true;await t.props.refreshable();t=page.render(props);assert.equal(toggles(t)[0].props.disabled,true);page.close()
 })
 await test('规则缓存首帧和往返切页不变灰，刷新时保持原开关值且不接受写入',async()=>{
  const props={active:{...base,id:'rt-warm-tab'},version:0,selected:true},page=owner(pages.RulesPage)
  const k=kernelOf([mkRule(0,'Domain','on.invalid','P',false),mkRule(1,'Domain','off.invalid','P',true)])
  responder=k.responder;page.render(props);await settle()
  for(let i=0;i<2;i++){
   const last=toggles(page.render(props))[0];page.render({...props,selected:false});page.render({...props,selected:false})
   const g=gate();responder=(u,init)=>({...k.responder(u,init),wait:g.promise})
   const first=page.render(props);const second=page.render(props);await settle()
   for(const t of [first,second,page.render(props)]){
    const switches=toggles(t);assert.deepEqual(switches.map(s=>s.props.value),[true,false]);assert.ok(switches.every(s=>s.props.disabled===false))
    assert.ok(switches.every(s=>s.props.overlay?.content.props.contentShape==='rect'))
    switches[0].props.onChanged(false);switches[1].props.onChanged(true)
   }
   last.props.onChanged(false);await settle();assert.equal(k.patches.length,0);g.resolve();await settle()
   assert.ok(toggles(page.render(props)).every(s=>!s.props.overlay&&!s.props.disabled));assert.equal(k.patches.length,0)
  }
  responder=k.responder;toggles(page.render(props))[0].props.onChanged(false);await settle();assert.deepEqual(k.patches,[{0:true}]);page.close()
 })
 await test('回读失败或索引变更不打断连接，未确认时不把乐观状态写进缓存',async()=>{
  for(const fail of [true,false]){
   const props={active:{...base,id:'verify-'+fail},version:0,selected:true},page=owner(pages.RulesPage)
   const k=kernelOf([mkRule(0,'Domain','a.invalid','P',false)],[cn('hit','Domain','a.invalid')]);pref.savePreferences({interruptOnRuleDisable:true})
   responder=(u,i)=>{const response=k.responder(u,i);if(i?.method==='PATCH'){if(fail)k.failRead=true;else k.rules[0].proxy='REPLACED'}return response}
   page.render(props);await settle();toggles(page.render(props))[0].props.onChanged(false);await settle();const t=page.render(props)
   assert.equal(k.patches.length,1);assert.deepEqual(k.deletes,[])
   if(fail){assert.equal(toggles(t)[0].props.disabled,true);assert.ok(text(t).includes('回读失败'));assert.equal(toggles(t)[0].props.value,true)}
   else assert.ok(text(t).includes('REPLACED'))
   page.close()
  }
  pref.savePreferences({interruptOnRuleDisable:false})
 })
 await test('不同规则串行写入回读，排队中的第二条保持乐观显示，确认后两条均禁用',async()=>{
  const k=kernelOf([mkRule(0,'Domain','one.invalid','P',false),mkRule(1,'Domain','two.invalid','P',false)]),g=gate()
  const props={active:{...base,id:'ordered-writes'},version:0,selected:true},page=owner(pages.RulesPage)
  responder=(u,i)=>{const response=k.responder(u,i);if(k.patches.length===1&&u.endsWith('/rules')&&!u.includes('/providers/'))response.wait=g.promise;return response}
  page.render(props);await settle();toggles(page.render(props))[0].props.onChanged(false);await settle();toggles(page.render(props))[1].props.onChanged(false);await settle()
  assert.equal(k.patches.length,1);assert.ok(toggles(page.render(props)).every(t=>!t.props.value&&t.props.disabled))
  g.resolve();await settle();await settle();assert.deepEqual(k.patches,[{0:true},{1:true}]);assert.ok(toggles(page.render(props)).every(t=>!t.props.value&&!t.props.disabled));page.close()
 })
 console.log(count+' rule-toggle groups passed; mocked, no device or router.')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
