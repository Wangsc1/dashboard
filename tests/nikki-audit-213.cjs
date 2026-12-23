// Real API and native-page callbacks with synthetic rpcd, Editor and tab bindings only.
const fs=require('node:fs'),vm=require('node:vm')
const read=name=>fs.readFileSync(__dirname+'/'+name+'.cjs','utf8')
const harness=read('run').split(';(async () => {')[0]
const rpc=read('nikki-management').split('const checks = String.raw`')[1].split(';(async()=>{')[0]
const helpers=read('nikki-full-review').split('const checks=String.raw`')[1].split(';(async()=>{')[0]
const owners='let activeOwner=null'+read('nikki-editors').split('let activeOwner=null')[1].split(';(async()=>{')[0]
const checks=String.raw`
;(async()=>{
 const unfinished=()=>{console.error('Unfinished Nikki audit checks');process.exitCode=1};process.once('beforeExit',unfinished)
 const path='/etc/nikki/profiles/local.yaml',key='file:local.yaml'
 await test('D1: staged delete conflicts with newly selected subscription; revert our staging only',async()=>{
  fixture();const base=await api.loadNikkiManagement(n);let seen
  fail=(o,m)=>{if(o==='uci'&&m==='delete')state.config.profile='subscription:s1';if(o==='uci'&&m==='get'&&staged)seen=staged.config.profile}
  await assert.rejects(api.deleteNikkiSubscription(n,base,'s1'),/未提交删除/)
  assert.equal(seen,'subscription:s1');assert.deepEqual(methods(),['delete','revert']);assert.ok(state.s1);assert.equal(state.config.profile,seen);assert.equal(staged,null)
  fixture();const next=await api.loadNikkiManagement(n)
  fail=(o,m)=>{if(o==='uci'&&m==='get'&&staged){staged.config.profile='subscription:s1';dirty.push(['set','config','profile','subscription:s1'])}}
  await assert.rejects(api.deleteNikkiSubscription(n,next,'s1'),/未提交或清理/);assert.deepEqual(methods(),['delete']);assert.equal(dirty.length,2)
 })
 await test('D2: final stat changed after full document comparison blocks first write',async()=>{
  for(const field of ['size','mtime','inode','dev','mode']){
   fixture();let lists=0;const original=remoteFiles.get(path),net=responder
   responder=(url,init)=>{
    const p=url.endsWith('/ubus')?JSON.parse(init.body).params:[]
    if(p[2]==='list'&&++lists===3&&field==='size')remoteFiles.set(path,'new and definitely different size external config')
    const reply=net(url,init)
    if(field!=='size'&&p[2]==='list'&&lists===3)reply.body.result[1].entries[0][field]=123
    if(field!=='size'&&p[2]==='lstat'&&p[3].path===path&&lists===3)reply.body.result[1][field]=123
    return reply
   }
   await assert.rejects(api.saveNikkiFile(n,key,original,'mine'),/已改变/);assert.equal(lists,3);assert.equal(writes().length,0);assert.notEqual(remoteFiles.get(path),'mine')
  }
 })
 function lostCommit(){let offline=false;fail=(o,m)=>{
  if(o==='uci'&&m==='commit'){state=staged;staged=null;dirty=[];offline=true;return {throw:'lost'}}
  if(offline&&o==='uci')return {throw:'offline'}
 }}
 await test('D4: ambiguous commit immediately removes active state, stops stale actions until clean refresh',async()=>{
  fixture();const p={c:n,kind:'profile'},draw=()=>render(pages.ManagementPage,p),pick=t=>nodes(t,'Button').find(b=>text(b).includes('Mock subscription')&&b.props.buttonStyle==='plain')
  draw();await settle();const previous=pick(draw());lostCommit();await previous.props.action();assert.equal(state.config.profile,'subscription:s1')
  const t=draw();assert.match(text(t),/提交结果未确认/);assert.ok(!text(t).includes('使用中'));assert.equal(pick(t).props.disabled,true)
  await previous.props.action();await pick(t).props.action();assert.deepEqual(methods(),['set','commit']);await settle();assert.ok(!text(draw()).includes('使用中'))
  fail=null;button(trailing(draw().props.toolbar),'刷新').props.action();draw();await settle();assert.match(text(pick(draw())),/使用中/);unmount()
 })
 await test('D4: fresh snapshot identifies uncertain addition by section, changing name cannot replay add',async()=>{
  fixture();const base=await api.loadNikkiManagement(n),p={c:n,base,value:null,returned:()=>true,done(){throw Error('not confirmed')}}
  let t=render(pages.NikkiSubscriptionEditor,p,true);await settle();nodes(t,'TextField')[0].props.onChanged('new');nodes(t,'TextField')[1].props.onChanged(state.s1.url)
  lostCommit();await t.props.onDisappear();unmount();fail=null;const fresh=await api.loadNikkiManagement(n);assert.equal(fresh.subscriptions.length,2)
  t=render(pages.NikkiSubscriptionEditor,{...p,base:fresh,entryKey:'second'},true);await settle();assert.match(text(t),/已有对应标识/)
  const name=nodes(t,'TextField')[0];assert.equal(name.props.disabled,true);name.props.onChanged('duplicate');await t.props.onDisappear();assert.deepEqual(methods(),['add','commit']);unmount()
 })
 await test('D5: two clean checks bracketing a reverted write cannot publish provisional data',async()=>{
  fixture();const base=await api.loadNikkiManagement(n),first=gate(),second=gate(),third=gate();let status='open'
  fail=(o,m)=>{
   if(o!=='uci')return
   if(status==='open'&&m==='changes'){status='preflight';return {...ok({changes:[]}),wait:first.promise}}
   if(status==='preflight'&&m==='set'){staged=clone(state);staged.config.profile='subscription:s1';dirty.push(['set','config']);status='staged';return {text:'bad reply',wait:second.promise}}
   if(status==='staged'&&m==='get'){status='uncommitted';return {...ok({values:clone(staged)}),wait:third.promise}}
  }
  const reading=api.loadNikkiManagement(n);await settle();const saving=api.selectNikkiProfile(n,base,'subscription:s1');await settle();assert.equal(status,'staged')
  await assert.rejects(api.loadNikkiManagement(n),/正在提交/);first.resolve();await settle();assert.equal(status,'uncommitted');second.resolve();await assert.rejects(saving,/保存未完成/)
  third.resolve();await assert.rejects(reading,/读取期间/);assert.deepEqual(methods(),['set','revert']);assert.equal((await api.loadNikkiManagement(n)).profile,key)
 })
 await test('D6: rule and order drafts survive failed pop and native disposal, lock on external baseline changes',async()=>{
  for(const sort of [false,true]){
   fixture();const base=await api.loadNikkiManagement(n),p={c:n,base,value:base.rules[0],returned:()=>true,done(){}},page=sort?pages.NikkiRuleSort:pages.NikkiRuleEditor
   const t=render(page,p,true);await settle();if(sort)button(t,'下移').props.action();else nodes(t,'TextField')[1].props.onChanged('after.example')
   fail=(o,m)=>m===(sort?'order':'set')?{body:{result:[6]}}:null;const pending=t.props.onDisappear();unmount();await pending;fail=null
   assert.deepEqual(methods(),[sort?'order':'set','revert']);assert.match(alerts.at(-1).message,/草稿/)
   const restored=render(page,{...p,entryKey:'next'},true);await settle();assert.match(text(restored),/已恢复/)
   if(sort)assert.ok(text(restored).indexOf('REJECT')<text(restored).indexOf('example.invalid'));else assert.equal(nodes(restored,'TextField')[1].props.value,'after.example')
   await restored.props.onDisappear();assert.equal(writes().length,2);unmount()
   if(sort)state.r2['.index']=0;else state.r1.matcher='external.example'
   const fresh=await api.loadNikkiManagement(n),changed=render(page,{...p,base:fresh,value:fresh.rules[0]},true);await settle();assert.match(text(changed),/不会覆盖/)
   if(sort)assert.equal(button(changed,'下移').props.disabled,true);else assert.equal(nodes(changed,'TextField')[1].props.disabled,true)
   await changed.props.onDisappear();assert.equal(writes().length,2);assert.ok(!JSON.stringify([...store]).includes('after.example'));unmount()
  }
 })
 await test('D7: disposing, then inactive within the order window cancels write, not the draft',async()=>{
  fixture();const clock=deferLeave(),base=await api.loadNikkiManagement(n),p={c:n,base,value:base.subscriptions[0],returned:()=>true,done(){}}
  try{
   const t=render(pages.NikkiSubscriptionEditor,p,true);await settle();nodes(t,'TextField')[0].props.onChanged('real back');const pending=t.props.onDisappear();unmount();now+=100;emitScene('inactive');clock.run();await pending;emitScene('active')
   const restored=render(pages.NikkiSubscriptionEditor,{...p,entryKey:'again'},true);await settle();assert.equal(nodes(restored,'TextField')[0].props.value,'real back');assert.match(text(restored),/已恢复/)
   const back=restored.props.onDisappear();clock.run();await back;assert.equal(writes().length,0);unmount()
  }finally{clock.close()}
 })
 await test('D8: debug generation refuses dirty/malformed pre/post state; successful call pins the same SID',async()=>{
  for(const mode of ['before','after','malformed','clean']){
   fixture();let checks=0;state.config.enabled=mode==='clean'?'1':'0';staged=clone(state);staged.config.enabled='1'
   fail=(o,m)=>{
    if(o==='rc')return ok({nikki:{running:true}})
    if(m==='changes'){checks++;return ok({changes:mode==='malformed'?{}:mode===(checks===1?'before':'after')?[['set','config','enabled','1']]:[]})}
    if(m==='get')return ok({value:staged.config.enabled})
    if(m==='debug')return ok({success:true})
   }
   if(mode==='clean')await api.generateNikkiDebug(n,()=>true);else await assert.rejects(api.generateNikkiDebug(n,()=>true))
   assert.deepEqual(methods(),mode==='clean'?['list','debug']:['list'])
   const rows=calls.map(c=>JSON.parse(c.init.body).params).filter(p=>['uci','luci.nikki'].includes(p[1]));assert.equal(new Set(rows.map(p=>p[0])).size,1)
   if(mode==='clean')assert.deepEqual(rows.map(p=>p[2]),['changes','get','changes','debug'])
  }
 })
 await test('D9: direct restart never claims process change from invalid, denied or interrupted health reads',async()=>{
  const c={kind:'clash',id:'direct',url:'http://mock.invalid'}
  for(const bad of [{body:{version:''}},{status:401},{throw:'lost'}]){
   let i=0;responder=()=>i++?{body:{version:'v1'}}:bad
   const r=await api.verifyCoreRestart(c,null,()=>true,true);assert.equal(r.verified,false);assert.equal(r.issue,'')
   responder=()=>bad;const failed=await api.verifyCoreRestart(c,null);assert.match(failed.issue,bad.status?/认证失败/:bad.throw?/连接中断/:/版本响应无效/)
  }
  let posts=0,probes=0;responder=url=>url.endsWith('/restart')?(posts++,{body:{status:'ok'}}):url.endsWith('/version')&&posts?(++probes===1?{body:{version:''}}:{body:{version:'v1'}}):{body:{}}
  const draw=()=>render(pages.MorePage,{active:c,onChanged(){}});draw();await settle();await button(draw(),'重启核心').props.action();assert.equal(posts,1);assert.match(text(draw().props.overlay.content),/请求已确认，核心当前可访问/);unmount()
 })
 await test('D10: reopening waits for the verified file baseline before enabling the next edit',async()=>{
  fixture();const base=await api.loadNikkiManagement(n),p={c:n,file:base.files[0],base,done(){}},wait=gate(),old=await openFile(p)
  old.editor.input('save A');fail=(o,m,a)=>{if(o==='file'&&m==='write'){remoteFiles.set(a.path,a.data);return {...ok(),wait:wait.promise}}}
  const save=fileSave(old.tree).props.action();await settle();assert.equal(remoteFiles.get(path),'save A');await old.tree.props.onDisappear();unmount()
  const next={...p,entryKey:'new'},draw=()=>render(pages.NikkiFileEditor,next);let t=draw();await settle();t.props.onAppear();draw();await settle();assert.equal(nodes(draw(),'Editor').length,0);fileSave(draw(),true)
  wait.resolve();await save;fail=null;await settle();t=draw();const editor=nodes(t,'Editor')[0].props.controller;assert.equal(editor.content,'save A');editor.input('save B');await fileSave(t).props.action()
  assert.equal(remoteFiles.get(path),'save B');assert.deepEqual(methods(),['write','write']);unmount()
 })
 await test('D11: dirty notification after successful save removes stale success notice',async()=>{
  fixture();const base=await api.loadNikkiManagement(n),p={c:n,file:base.files[0],base,done(){}},f=await openFile(p),draw=()=>render(pages.NikkiFileEditor,p)
  f.editor.input('save A');await fileSave(f.tree).props.action();context.EditorController.advance(200);assert.match(text(draw()),/已保存/)
  f.editor.input('unsaved');context.EditorController.advance(200);assert.ok(!text(draw()).includes('已保存'));assert.match(text(draw()),/未保存/);assert.equal(remoteFiles.get(path),'save A');unmount()
 })
 await test('D12: no PID is not stopped or restart evidence; malformed state remains unknown',async()=>{
  for(const [instances,expected] of [[{core:{running:true}},true],[{core:{running:false}},false],[{core:{}},null],[null,null],[{},false]]){
   fixture();responder=(_url,init)=>{const [,o]=JSON.parse(init.body).params;return ok(o==='session'?{ubus_rpc_session:'synthetic'}:o==='service'?{nikki:{instances}}:{})}
   const r=await api.loadNikkiRuntime(n);assert.equal(r.running,expected);assert.equal(r.coreIdentity,null);assert.equal(r.coreSeconds,null)
  }
 })
 fixture();const root=render(app.Root,{},true),selection=root.props.selection,wrapper=nodes(root,app.MorePage)[0]
 selection.setValue('more');const more=wrapper.type({...wrapper.props,active:n,selected:true});unmount()
 const panel=render(more.type,more.props,true),links=nodes(panel,'NavigationLink').map(x=>x.props.destination).filter(x=>x.type===pages.ManagementPage);unmount()
`+owners+String.raw`
 await test('D3: only the matching real pop in the live More tab authorizes subscription, rule and order saves',async()=>{
  const clock=deferLeave()
  try{for(const what of ['subscription','rule','sort'])for(const mode of ['hide','tab','pop','pop-first']){
   fixture();selection.setValue('more');const parent=owner(pages.ManagementPage),link=links.find(x=>x.props.kind===(what==='sort'?'rule':what))
   assert.equal(link.props.isMoreSelected(),true);parent.render({...link.props,c:n});await parent.flush();const page=parent.render()
   if(what==='sort')button(trailing(page.props.toolbar),'排序列表').props.action();else button(page,'编辑').props.action()
   const nav=parent.render().props.navigationDestination,child=owner(nav.content.type),form=child.render(nav.content.props);await child.flush();const before=confirms.length
   if(what==='sort')button(form,'下移').props.action();else nodes(form,'TextField')[what==='rule'?1:0].props.onChanged('draft.example')
   if(mode==='pop-first')nav.onChanged(false)
   const pending=form.props.onDisappear()
   if(mode==='tab'){nav.onChanged(false);selection.setValue('home');assert.equal(link.props.isMoreSelected(),false)}
   if(mode==='pop')nav.onChanged(false)
   child.dispose();clock.run();await pending
   const expected=mode.startsWith('pop');assert.equal(confirms.length-before,expected&&what!=='subscription'?1:0)
   assert.deepEqual(methods(),expected?[what==='sort'?'order':'set','commit']:[]);parent.dispose()
  }}finally{clock.close()}
 })
 assert.equal(sceneListeners.size,0);process.removeListener('beforeExit',unfinished);console.log(count+' Nikki audit groups passed (mock IO only).')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+rpc+helpers+checks,{require,__dirname,console,process,Buffer},{filename:__filename})
