// Page/child lifetimes, synthetic clocks and mock IO only; no device access.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
// Each mounted page/card owns its hooks, including setters held across a render.
scripting.useState=function(v){const slots=hooks,i=hookIndex++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]}
function owner(fn){
  const state={hooks:[],cleanups:new Map()};let props
  return {render(p=props){
    props=p;const saved={hooks,cleanups,effects,hookIndex}
    hooks=state.hooks;cleanups=state.cleanups;effects=[];hookIndex=0
    try{const tree=fn(props);for(const effect of effects)effect();return tree}
    finally{({hooks,cleanups,effects,hookIndex}=saved)}
  },close(){for(const f of state.cleanups.values())f();state.cleanups.clear()}}
}
const device=id=>({id,name:id,kind:'clash',url:'http://'+id+'.invalid'})
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function settle(){for(let i=0;i<100;i++)await Promise.resolve()}
async function mock(patch,fn){
  const saved=Object.fromEntries(Object.keys(patch).map(k=>[k,api[k]]))
  try{Object.assign(api,patch);await fn()}finally{Object.assign(api,saved)}
}
function clock(){
  const timers=new Map(),original=context.setTimeout,clear=context.clearTimeout;let serial=0
  context.setTimeout=(fn,ms)=>{timers.set(++serial,{fn,at:now+ms});return serial}
  context.clearTimeout=id=>timers.delete(id)
  return {advance(ms){now+=ms;for(const [id,t] of timers)if(t.at<=now){timers.delete(id);t.fn()}},close(){context.setTimeout=original;context.clearTimeout=clear}}
}
const sub={id:'one',name:'Original',url:'https://mock.invalid/',prefer:'remote',userAgent:'clash'}
const editorProps=()=>({c:{...device('sub'),kind:'openwrt',plugin:'nikki',username:'root'},value:sub,base:{subscriptions:[sub]},returned:()=>true,done(){}})
const nameField=t=>nodes(t,'TextField')[0].props
;(async()=>{
  const incomplete=()=>{if(!process.exitCode){console.error('incomplete proxy review test after '+count+' groups');process.exitCode=1}}
  process.once('beforeExit',incomplete)
  await test('lock before or after a clean/dirty hide never submits; real Back still saves once without onAppear',async()=>{
    const timer=clock(),window=model.SceneVisibility.ORDER_WINDOW
    try{for(const order of ['hide-first','scene-first'])for(const dirty of [true,false]){
      const writes=[],done=[],form=owner(pages.NikkiSubscriptionEditor)
      await mock({saveNikkiSubscription:async(c,base,id,draft)=>writes.push(draft.name)},async()=>{
        const t=form.render({...editorProps(),done:ok=>done.push(ok)})
        if(dirty)nameField(t).onChanged('Partial')
        if(order==='scene-first')emitScene('inactive')
        const leaving=t.props.onDisappear();timer.advance(window);await settle()
        assert.deepEqual(writes,[])
        if(order==='hide-first')emitScene('inactive')
        emitScene('background');timer.advance(1000);await leaving;emitScene('active')
        assert.deepEqual(done,[]);assert.deepEqual(writes,[])
        assert.equal(nameField(form.render()).value,dirty?'Partial':'Original')
        nameField(form.render()).onChanged('Final')
        const back=t.props.onDisappear();assert.equal(t.props.onDisappear(),back)
        timer.advance(window+1);await back;assert.deepEqual(writes,['Final']);assert.deepEqual(done,[true])
        form.close()
      })
    }}finally{timer.close()}
  })
  await test('cancelled navigation cancels deferred submission, real pop survives disposal',async()=>{
    const timer=clock(),writes=[],form=owner(pages.NikkiSubscriptionEditor)
    try{await mock({saveNikkiSubscription:async(c,base,id,draft)=>writes.push(draft.name)},async()=>{
      const t=form.render(editorProps());nameField(t).onChanged('edited')
      const cancelled=t.props.onDisappear();t.props.onAppear();timer.advance(1000);await cancelled;assert.deepEqual(writes,[])
      const pop=t.props.onDisappear();form.close();timer.advance(1000);await pop;assert.deepEqual(writes,['edited'])
      const lock=owner(pages.NikkiSubscriptionEditor),next=lock.render(editorProps());nameField(next).onChanged('partial')
      const hidden=next.props.onDisappear();lock.close();timer.advance(100);emitScene('inactive');timer.advance(1000);await hidden
      assert.deepEqual(writes,['edited']);assert.equal(sceneListeners.size,0)
    })}finally{timer.close()}
  })
  await test('duplicate rule conditions before or after PATCH skip interruption, including disabled rows with a different policy',async()=>{
    pref.savePreferences({interruptOnRuleDisable:true})
    for(const duplicate of ['before','after','both','none']){
      let disabled=false,patches=0,closes=0
      const page=owner(pages.RulesPage)
      await mock({loadProviders:async()=>[],loadRules:async()=>{
        const rule={index:5,type:'DomainSuffix',payload:'demo.invalid',proxy:'A',disabled}
        const same=duplicate==='both'||duplicate===(disabled?'after':'before')
        return [rule,{...rule,index:7,disabled:true,proxy:'B',payload:same?rule.payload:'other.invalid'},{...rule,index:9,type:'Domain'}]
      },setRuleDisabled:async(c,i,v)=>{patches++;assert.equal(i,5);disabled=v},closeRuleConnections:async()=>{closes++;return {matched:1,failed:0}}},async()=>{
        page.render({active:device('rules-'+duplicate),version:0});await settle()
        nodes(page.render(),'Toggle')[0].props.onChanged(false);await settle()
        const t=page.render();assert.equal(patches,1);assert.equal(disabled,true);assert.equal(nodes(t,'Toggle')[0].props.value,false)
        assert.equal(closes,duplicate==='none'?1:0);assert.equal(text(t).includes('未自动打断连接'),duplicate!=='none')
        page.close()
      })
    }
  })
  await test('interrupted mode verification re-reads on resume without replaying writes or claiming the old cached mode',async()=>{
    for(const scenario of ['resumed','coalesced','still-hidden','lost-reply','read-failure']){
      const wait=deferred(),mode=owner(pages.ProxyModeControl),props={c:device('mode-'+scenario),enabled:true,version:0}
      let reads=0,writes=0,actual='rule';const picker=t=>nodes(t,'Picker')[0].props
      await mock({loadConfig:async()=>{
        reads++;if(reads===2){await wait.promise;return {mode:'direct'}}
        if(reads===3&&scenario==='read-failure')throw Error('offline')
        return {mode:actual}
      },setMode:async(c,value)=>{writes++;actual=value;if(scenario==='lost-reply')throw Error('lost')}},async()=>{
        mode.render(props);await settle();const pending=picker(mode.render()).onChanged('global');await settle();assert.equal(reads,2)
        if(scenario!=='coalesced')mode.render({...props,enabled:false,resume:1})
        if(scenario!=='still-hidden')mode.render({...props,resume:2})
        wait.resolve();await pending
        if(scenario==='still-hidden'){assert.equal(reads,2);mode.render({...props,resume:2})}
        await settle();const t=mode.render();assert.equal(reads,3);assert.equal(writes,1);assert.ok(!text(t).includes('与请求不一致'))
        if(scenario==='read-failure'){assert.ok(text(t).includes('读取失败'));assert.equal(pages.proxyModeCacheForTest(props.c),undefined)}
        else{assert.equal(picker(t).value,'global');assert.equal(pages.proxyModeCacheForTest(props.c),'global')}
        if(scenario==='lost-reply')assert.ok(text(t).includes('切换失败'))
        mode.close()
      })
    }
  })
  await test('search disposal keeps the page selection lock and refreshes a successful switch, including disconnect failure',async()=>{
    for(const disconnect of [false,true]){
      const p=owner(pages.ProxiesPage),wait=deferred(),writes=[];let actual='first',reads=0
      await mock({loadGroups:async()=>{reads++;return [{name:'Choice',type:'Selector',now:actual,all:['first','second'],delays:{first:10,second:20}}]},loadProviders:async()=>[],
        selectProxy:async(c,g,name)=>{writes.push(name);await wait.promise;actual=name;if(disconnect)throw new api.ProxySwitchedDisconnectError('switched')}},async()=>{
        p.render({active:device('search-'+disconnect),version:0});await settle()
        const cards=()=>nodes(p.render(),pages.GroupSection),search=value=>nameField(p.render()).onChanged(value)
        const tap=(card,n)=>nodes(card.render(cards()[0].props),'Button').find(x=>x.props.key===n).props.action()
        button(p.render(),'搜索节点与策略组').props.action();search('second')
        let card=owner(pages.GroupSection);tap(card,'second');search('none');assert.equal(cards().length,0);card.close()
        search('second');card=owner(pages.GroupSection);tap(card,'second');assert.deepEqual(writes,['second']);card.close();search('none')
        wait.resolve();await settle();p.render();await settle();search('first');assert.equal(reads,2);assert.equal(cards()[0].props.g.now,'second')
        card=owner(pages.GroupSection);tap(card,'first');await settle();assert.deepEqual(writes,['second','first']);assert.equal(actual,'first')
        card.close();p.close()
      })
    }
  })
  const group=(leaf,provider,delay)=>({name:'Parent',type:'Selector',now:'Child',all:['Child'],delays:delay===undefined?{}:{Child:delay},testTargets:{Child:{name:leaf,provider}}})
  const bolt=t=>nodes(t,'Button').find(b=>b.props.systemImage==='bolt.fill').props.action()
  await test('nested leaf or provider changes invalidate group and shared measurements; late manual result cannot replace the new delay',async()=>{
    const card=owner(pages.GroupSection),props={c:device('nested'),expanded:true,autoTest:false,onChanged(){}},wait=deferred();let count=0
    await mock({testGroup:async(c,g,progress)=>{const v=++count===1?15:16;if(v===16)await wait.promise;progress('Child',v);return {Child:v}}},async()=>{
      await bolt(card.render({...props,g:group('A','p',10)}));assert.match(text(card.render()),/15ms/)
      const pending=bolt(card.render());assert.match(text(card.render({...props,g:group('B','p',210)})),/210ms/)
      wait.resolve();await pending;assert.match(text(card.render()),/210ms/)
      assert.match(text(card.render({...props,g:group('A','other')})),/未测速/);card.close()
    })
  })
  await test('automatic probe failure and pending single-node tests belong to a resolved target, not its alias',async()=>{
    const card=owner(pages.GroupSection),c=device('auto-target'),actions=owner(()=>pages.useProxyNodeActions(c,true)),wait=deferred(),tested=[]
    const view=g=>card.render({c,g,expanded:true,nodeActions:actions.render(),onChanged(){}})
    await mock({testProxyNode:async()=>{await wait.promise;return 99},testGroup:async(c,g,progress)=>{
      const name=g.testTargets.Child.name;tested.push(name);const v=name==='A'?0:84;progress('Child',v);return {Child:v}
    }},async()=>{
      const a=group('A','p'),b=group('B','p');view(a);await settle();assert.match(text(view(a)),/超时/)
      const pending=actions.render().test('Child',a.testTargets.Child);await settle();assert.match(text(view(a)),/测速中/)
      assert.doesNotMatch(text(view(b)),/超时|测速中/);await settle();assert.deepEqual(tested,['A','B']);assert.match(text(view(b)),/84ms/)
      wait.resolve();await pending;assert.match(text(view(b)),/84ms/);card.close();actions.close()
    })
  })
  assert.equal(calls.length,0);process.removeListener('beforeExit',incomplete);console.log(count+' proxy review groups passed')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
