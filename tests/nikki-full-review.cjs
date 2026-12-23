// Real Nikki API and page handlers; rpcd, native owners, timers and files are mocks only.
const fs=require('node:fs'),vm=require('node:vm')
const read=name=>fs.readFileSync(__dirname+'/'+name+'.cjs','utf8')
const harness=read('run').split(';(async () => {')[0]
const rpc=read('nikki-management').split('const checks = String.raw`')[1].split(';(async()=>{')[0]
const owners='let activeOwner=null'+read('nikki-editors').split('let activeOwner=null')[1].split(';(async()=>{')[0]
const checks=String.raw`
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}}
const methods=()=>writes().map(c=>JSON.parse(c.init.body).params[2])
const ok=data=>({body:{result:[0,data||{}]}})
function deferLeave(){
 const prev=context.setTimeout,clear=context.clearTimeout,jobs=new Set()
 context.setTimeout=(fn,ms)=>{if(ms!==model.SceneVisibility.ORDER_WINDOW+1)return prev(fn,ms);jobs.add(fn);return fn}
 context.clearTimeout=id=>{if(!jobs.delete(id))clear(id)}
 return {run(){for(const f of [...jobs]){jobs.delete(f);f()}},close(){context.setTimeout=prev;context.clearTimeout=clear}}
}
;(async()=>{
 const unfinished=()=>{console.error('Unfinished Nikki review checks');process.exitCode=1};process.once('beforeExit',unfinished)
 await test('01: editor exit cannot release the file lock mid-chunk or during complete read-back',async()=>{
  fixture();const base=await api.loadNikkiManagement(n),p={c:n,file:base.files[0],base,done(){}}
  const {tree,editor}=await openFile(p),first=gate(),verified=gate(),path='/etc/nikki/profiles/local.yaml',draft='a'.repeat(10000)
  editor.input(draft);fail=(o,m,a)=>{if(o==='file'&&m==='write'&&!a.append){remoteFiles.set(path,a.data);downloadWait=verified.promise;return {...ok(),wait:first.promise}}}
  const saving=fileSave(tree).props.action();await settle();await tree.props.onDisappear();unmount()
  assert.equal(remoteFiles.get(path).length,8192);assert.equal(editor.disposed,true)
  for(const action of ['start','stop','restart','reload'])await assert.rejects(api.nikkiService(n,action),e=>!api.nikkiServiceNeedsVerification(e)&&api.nikkiServiceErrorText(e).includes('未发送'))
  const original={loadNikkiRuntime:api.loadNikkiRuntime,loadRuntimeVersions:api.loadRuntimeVersions,loadConfig:api.loadConfig}
  try{
   api.loadNikkiRuntime=async()=>({running:true,coreIdentity:'old',measuredAt:now});api.loadRuntimeVersions=async()=>({core:'mock',app:'mock',failed:false});api.loadConfig=async()=>({})
   const more=()=>render(pages.MorePage,{active:n,onChanged(){}});more();await settle();await button(more(),'重载').props.action()
   assert.ok(alerts.at(-1).message.includes('未发送'));assert.deepEqual(methods(),['write'])
  }finally{unmount();Object.assign(api,original)}
  await assert.rejects(api.updateNikkiSubscription(n,'s1'),/正在执行/)
  await assert.rejects(api.coreAction(n,'reload'),e=>!api.coreActionMayHaveExecuted(e));assert.deepEqual(methods(),['write'])
  first.resolve();await settle();assert.equal(remoteFiles.get(path),draft);assert.deepEqual(methods(),['write','write'])
  await assert.rejects(api.nikkiService(n,'reload'),/正在执行/);verified.resolve();await saving
  await api.nikkiService(n,'reload');assert.deepEqual(methods(),['write','write','init'])
 })
 await test('01: service and update mutually exclude one another; another source is independent',async()=>{
  for(const serviceFirst of [true,false]){
   fixture();const block=gate();fail=(_o,m)=>m===(serviceFirst?'init':'update_subscription')?{...ok({success:true}),wait:block.promise}:null
   const service=()=>api.nikkiService(n,'restart'),update=()=>api.updateNikkiSubscription(n,'s1')
   const pending=serviceFirst?service():update();await settle();await assert.rejects(serviceFirst?update():service(),/正在执行/)
   fail=null;await api.nikkiService({...n,id:'independent',url:'http://independent.invalid'},'start');assert.equal(writes().length,2)
   block.resolve();await pending;await (serviceFirst?update():service());assert.equal(writes().length,3)
  }
 })
 await test('07: lost commit leaves staged values; refresh and remount never display or cache these as active',async()=>{
  fixture();const p={c:n,kind:'profile'},draw=()=>render(pages.ManagementPage,p)
  draw();await settle();const pick=t=>nodes(t,'Button').find(b=>text(b).includes('Mock subscription')&&b.props.buttonStyle==='plain')
  fail=(o,m)=>o==='uci'&&m==='commit'?{throw:'lost reply'}:null
  const previous=pick(draw());await previous.props.action();assert.ok(dirty.length);assert.equal(staged.config.profile,'subscription:s1');assert.equal(state.config.profile,'file:local.yaml')
  button(trailing(draw().props.toolbar),'刷新').props.action();draw();await settle()
  for(let i=0;i<2;i++){
   const t=draw();assert.ok(text(t).includes('暂存'));assert.ok(!text(t).includes('使用中'))
   if(!i){assert.equal(pick(t).props.disabled,true);await pick(t).props.action()}
   else assert.equal(pick(t),undefined,'uncertain commit evicts cached cards on remount')
   await previous.props.action();assert.deepEqual(methods(),['set','commit']);unmount()
   if(!i){assert.ok(!text(draw()).includes('使用中'));await settle()}
  }
  dirty=[];staged=null;draw();await settle();assert.ok(text(draw()).includes('使用中'));assert.ok(!text(pick(draw())).includes('使用中'));unmount()
 })
 await test('07: post-read staging or invalid changes blocks publication; clean bracket pins one session',async()=>{
  for(const response of [{changes:[['set','s1']]},{changes:{}},{changes:[]}] ){
   fixture();let seen=0;fail=(o,m)=>o==='uci'&&m==='changes'&&++seen===2?ok(response):null
   if(Array.isArray(response.changes)&&!response.changes.length)await api.loadNikkiManagement(n)
   else await assert.rejects(api.loadNikkiManagement(n),/暂存/)
   const uci=calls.map(c=>JSON.parse(c.init.body).params).filter(p=>p[1]==='uci');assert.deepEqual(uci.map(p=>p[2]),['changes','get','changes']);assert.equal(new Set(uci.map(p=>p[0])).size,1)
  }
 })
 await test('09: rule edit and reorder, clean/dirty lock, both event orders, with/without onAppear, canceled gesture then true return',async()=>{
  const clock=deferLeave()
  try{for(const sort of [false,true])for(const changed of [false,true])for(const order of ['hide','inactive'])for(const appear of [false,true]){
   fixture();const base=await api.loadNikkiManagement(n),p={c:n,base,value:base.rules[0],returned:()=>true,done(){}}
   const draw=()=>render(sort?pages.NikkiRuleSort:pages.NikkiRuleEditor,p)
   const edit=()=>sort?button(draw(),'下移').props.action():nodes(draw(),'TextField')[1].props.onChanged('after.example')
   draw();await settle();const t=draw(),before=confirms.length;if(changed)edit()
   if(order==='inactive')emitScene('inactive')
   const hidden=t.props.onDisappear();now+=100;emitScene('inactive');emitScene('background');clock.run();await hidden;emitScene('active');if(appear)t.props.onAppear()
   assert.equal(confirms.length,before);assert.equal(writes().length,0);if(!changed)edit()
   const gesture=t.props.onDisappear();t.props.onAppear();clock.run();await gesture;assert.equal(confirms.length,before)
   const back=t.props.onDisappear();assert.equal(back,t.props.onDisappear());unmount();clock.run();await back
   assert.equal(confirms.length,before+1);assert.deepEqual(methods(),[sort?'order':'set','commit'])
   if(sort)assert.equal(state.r1['.index'],3);else assert.equal(state.r1.matcher,'after.example')
   assert.equal(sceneListeners.size,0)
  }}finally{clock.close()}
 })
 await test('29: inactive, background, merged foreground return and visit replacement cancel old management + DNS confirmations',async()=>{
  const previous=context.Dialog.confirm
  try{for(const mode of ['inactive','background','restored','reappear'])for(const kind of ['subscription','dns','profile','rule']){
   fixture();const draw=()=>render(kind==='dns'?pages.DNSPage:pages.ManagementPage,{c:n,kind});draw();await settle()
   if(kind==='dns')nodes(draw(),'TextField')[0].props.onChanged('example.invalid')
   const t=draw(),confirm=gate();let asked=0;context.Dialog.confirm=()=>{asked++;return confirm.promise};calls.length=0
   const action=kind==='dns'?button(t,'查询'):kind==='subscription'?button(t,'删除订阅'):kind==='rule'?button(trailing(t.props.toolbar),'禁用规则'):nodes(t,'Button').find(b=>text(b).includes('Mock subscription')&&b.props.buttonStyle==='plain')
   const pending=action.props.action();assert.equal(asked,1)
   if(mode!=='reappear')emitScene('inactive')
   if(mode!=='inactive')t.props.onDisappear()
   if(mode==='background'||mode==='restored')emitScene('background')
   if(mode==='restored')emitScene('active');if(mode==='reappear')t.props.onAppear()
   confirm.resolve(true);await pending;assert.equal(calls.length,0)
   emitScene('active');await settle();if(kind==='dns')assert.equal(button(draw(),'查询').props.disabled,false)
   unmount()
  }}finally{context.Dialog.confirm=previous}
 })
 await test('29: delayed file confirmation cannot authorize after inactive/active with no native disappear',async()=>{
  fixture();const base=await api.loadNikkiManagement(n),p={c:n,file:base.files[0],base,done(){}}
  const {tree,editor}=await openFile(p),previous=context.Dialog.confirm,confirm=gate();editor.input(editor.content+'draft');context.Dialog.confirm=()=>confirm.promise
  try{const saving=fileSave(tree).props.action();emitScene('inactive');emitScene('active');confirm.resolve(true);await saving;assert.equal(writes().length,0)}finally{context.Dialog.confirm=previous;unmount()}
 })
`+owners+String.raw`
 await test('10: failed pop survives native disposal; same object only, explicit edit retries, unchanged recovery never resends',async()=>{
  for(const adding of [false,true]){
   fixture();const parent=owner(pages.ManagementPage);parent.render({c:n,kind:'subscription',isMoreSelected:()=>true});await parent.flush()
   const open=()=>{const t=parent.render();(adding?button(t.props.toolbar.topBarTrailing,'添加订阅'):button(t,'编辑')).props.action();return parent.render().props.navigationDestination}
   let slot=owner(pages.NikkiSubscriptionEditor),nav=open(),form=slot.render(nav.content.props);await slot.flush()
   nodes(form,'TextField')[0].props.onChanged('retained');nodes(form,'TextField')[1].props.onChanged('https://draft.invalid/private')
   fail=(o,m)=>o==='uci'&&m===(adding?'add':'set')?{body:{result:[6]}}:null
   const back=form.props.onDisappear();nav.onChanged(false);slot.dispose();await back;assert.ok(alerts.at(-1).message.includes('草稿'));fail=null
   assert.ok(!JSON.stringify([...store]).includes('draft.invalid'))
   const other=owner(pages.NikkiSubscriptionEditor);const isolated=other.render({...nav.content.props,c:{...n,id:'other'}});assert.notEqual(nodes(isolated,'TextField')[0].props.value,'retained');other.dispose()
   slot=owner(pages.NikkiSubscriptionEditor);nav=open();form=slot.render(nav.content.props);await slot.flush();assert.ok(text(form).includes('已恢复'));assert.equal(nodes(form,'TextField')[0].props.value,'retained');assert.equal(nodes(form,'TextField')[1].props.value,'https://draft.invalid/private')
   calls.length=0;nav.onChanged(false);await form.props.onDisappear();assert.equal(writes().length,0)
   nav=open();form=slot.render(nav.content.props);await slot.flush();nodes(form,'TextField')[0].props.onChanged('retried');nav.onChanged(false);await form.props.onDisappear();assert.deepEqual(methods(),[adding?'add':'set','commit'])
   assert.ok(Object.values(state).some(x=>x.name==='retried'));slot.dispose();parent.dispose()
  }
 })
 await test('10: a different object or remote change never receives the failed draft; discard reveals current server fields',async()=>{
  fixture();state.s2={...state.s1,name:'second','.index':5};const base=await api.loadNikkiManagement(n),slot=owner(pages.NikkiSubscriptionEditor)
  const t=slot.render({c:n,base,value:base.subscriptions[0],entryKey:'first',returned:()=>true,done(){}});await slot.flush();nodes(t,'TextField')[0].props.onChanged('local')
  fail=(o,m)=>o==='uci'&&m==='set'?{body:{result:[6]}}:null;await t.props.onDisappear();fail=null;state.s1.name='external'
  const fresh=await api.loadNikkiManagement(n),open=(index,entryKey)=>slot.render({c:n,base:fresh,value:fresh.subscriptions[index],entryKey,done(){}})
  assert.equal(nodes(open(1,'second'),'TextField')[0].props.value,'second');await slot.flush();calls.length=0
  const conflict=open(0,'conflict');await slot.flush();assert.ok(text(conflict).includes('不会覆盖'));assert.equal(nodes(conflict,'TextField')[0].props.disabled,true)
  button(conflict,'放弃草稿').props.action();assert.equal(nodes(slot.render(),'TextField')[0].props.value,'external');await slot.render().props.onDisappear();assert.equal(writes().length,0);slot.dispose()
 })
 await test('10: reused native owner before timer cannot cancel, retarget, replay or dismiss the first save',async()=>{
  const clock=deferLeave()
  try{for(const same of [true,false]){
   fixture();state.s2={...state.s1,name:'second','.index':5};const parent=owner(pages.ManagementPage);parent.render({c:n,kind:'subscription',isMoreSelected:()=>true});await parent.flush()
   const open=i=>{nodes(parent.render(),'Button').filter(x=>x.props.accessibilityLabel==='编辑')[i].props.action();return parent.render().props.navigationDestination}
   const first=open(0),slot=owner(pages.NikkiSubscriptionEditor),form=slot.render(first.content.props);await slot.flush();nodes(form,'TextField')[0].props.onChanged('fast')
   const back=form.props.onDisappear();assert.equal(form.props.onDisappear(),back);first.onChanged(false);const next=open(same?0:1)
   const replacement=slot.render(next.content.props);await slot.flush();replacement.props.onAppear();assert.equal(nodes(replacement,'TextField')[0].props.value,same?'fast':'second');assert.equal(writes().length,0)
   clock.run();await back;assert.equal(state.s1.name,'fast');assert.equal(state.s2.name,'second');assert.equal(parent.render().props.navigationDestination.isPresented,true)
   const leaving=slot.render().props.onDisappear();next.onChanged(false);clock.run();await leaving;assert.deepEqual(methods(),['set','commit']);slot.dispose();parent.dispose()
  }}finally{clock.close()}
 })
 assert.equal(sceneListeners.size,0);process.removeListener('beforeExit',unfinished)
 console.log(count+' focused Nikki review groups passed (mock IO only).')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+rpc+checks,{require,__dirname,console,process,Buffer},{filename:__filename})
