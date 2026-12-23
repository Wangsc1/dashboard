// Local regression tests only: the shared harness replaces networking, Keychain and native UI.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
  .replace('Root, AppearanceRoot };','Root, AppearanceRoot, saveOverviewFrame, overviewErrors, WrtInterfacesPage, DockerPage, ImagePage, FrpPage, SoftwarePage, PkgRow };')
const checks=String.raw`
const details=load('router-details')
const fixture=(id)=>({id,name:id,kind:'openwrt',url:'http://'+id+'.invalid',username:'root'})
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
function device(host){return api.saveController({host,name:'',port:80,https:false,username:'root',plugin:'openclash',auto:true,cport:9090},'','')}
const sample=(uptime,n)=>({traffic:{up:n,down:n},wrt:{uptime,cpus:[{id:'cpu',usage:n}]}})
const failures=[]
async function check(title,fn){
  try{await test(title,fn)}catch(e){failures.push(title);console.error(title,e.message)}finally{unmount()}
}
;(async()=>{
 await check('a live reboot rebases traffic without manufacturing a zero point',()=>{
   const src=api.overviewSource(fixture('reboot'))
   app.saveOverviewFrame(src,sample(301,20),false)
   const reset=app.saveOverviewFrame(src,sample(1,0),false)
   assert.equal(reset.histories.up.length,0);assert.equal(reset.histories.down.length,0)
   assert.equal(app.saveOverviewFrame(src,sample(2,7),false).histories.up.length,1)
 })
 await check('switching warmed sources isolates native plot hosts and first-frame errors',async()=>{
   const a=fixture('from'),b=fixture('to'),source=api.overviewSource(a)
   for(const c of [a,b])for(const n of [20,30])app.saveOverviewFrame(api.overviewSource(c),sample(n,n),false)
   app.overviewErrors.set(source,'old-source-only')
   const props=active=>({active,version:0,onSwitch(){}}),dashboard=t=>nodes(t,home.HomeDashboard)[0].props
   render(app.OverviewPage,props(a),true);await flush()
   const old=render(app.OverviewPage,props(a)),next=render(app.OverviewPage,props(b))
   assert.ok(text(old).includes('old-source-only'));assert.ok(!text(next).includes('old-source-only'))
   assert.notEqual(dashboard(old).key,dashboard(next).key)
 })
 await check('a rejected previous-phase detail never surfaces an error over the current retry',async()=>{
   const active=fixture('phase'),first=deferred(),second=deferred(),original=api.loadWrtInterfaces
   let reads=0;api.loadWrtInterfaces=()=>++reads===1?first.promise:second.promise
   const props={active,version:0}
   try{
     render(app.WrtInterfacesPage,props,true);await flush();emitScene('inactive');emitScene('active')
     first.reject(Error('obsolete read'));await flush();assert.equal(reads,2)
     const during=text(render(app.WrtInterfacesPage,props));second.resolve([{name:'fresh',up:true}]);await flush()
     assert.ok(!during.includes('obsolete read'));assert.ok(text(render(app.WrtInterfacesPage,props)).includes('fresh'))
   }finally{api.loadWrtInterfaces=original}
 })
 await check('a detail read which resolved just before invalidation cannot reappear while the replacement loads',async()=>{
   const active=fixture('invalidate'),first=deferred(),second=deferred(),original=api.loadDockerContainers
   const info=api.loadDockerOverview,images=api.loadDockerImages
   let reads=0;api.loadDockerContainers=()=>++reads===1?first.promise:second.promise
   api.loadDockerOverview=async()=>null;api.loadDockerImages=async()=>[]
   try{
     render(app.DockerPage,{active},true);await flush()
     first.resolve([{id:'x',name:'obsolete container',state:'running'}])
     for(let i=0;i<20&&!details.peekDetail(active,'containers');i++)await Promise.resolve()
     assert.ok(details.peekDetail(active,'containers'))
     details.invalidateDetails(active,'docker');await flush()
     const during=text(render(app.DockerPage,{active}));second.resolve([]);await flush()
     assert.ok(!during.includes('obsolete container'));assert.equal(reads,2)
   }finally{api.loadDockerContainers=original;api.loadDockerOverview=info;api.loadDockerImages=images}
 })
 await check('rapid taps start only one destructive operation; late success cannot pop a different page',async()=>{
   const original=api.dockerImageRemove,read=api.loadDockerImages,dismiss=scripting.Navigation.useDismiss,gate=deferred();let writes=0,done=0,pops=0,reads=0
   api.dockerImageRemove=()=>{writes++;return gate.promise};scripting.Navigation.useDismiss=()=>()=>{pops++}
   try{
     const active=fixture('image'),x={id:'sha256:'+'a'.repeat(64),tags:['fixture'],containers:[],containerIds:[],size:10}
     api.loadDockerImages=async()=>{reads++;return [x]}
     const t=render(app.ImagePage,{active,x,onDone(){done++}},true);await flush()
     const action=button(t,'删除').props.action,n=confirms.length
     const a=action(),b=action();await flush();t.props.onDisappear();gate.resolve();await Promise.all([a,b])
     assert.equal(confirms.length-n,1);assert.equal(reads,2);assert.equal(writes,1);assert.equal(done,0);assert.equal(pops,0)
   }finally{api.dockerImageRemove=original;api.loadDockerImages=read;scripting.Navigation.useDismiss=dismiss}
 })
 await check('discard a queued confirmation after leaving the destination',async()=>{
   const original=api.dockerImageRemove,read=api.loadDockerImages,confirm=context.Dialog.confirm,gate=deferred();let writes=0,prompts=0
   api.dockerImageRemove=async()=>{writes++};context.Dialog.confirm=()=>{prompts++;return gate.promise}
   try{
     const active=fixture('closed'),x={id:'sha256:'+'b'.repeat(64),tags:['fixture'],containers:[],containerIds:[],size:10}
     api.loadDockerImages=async()=>[x]
     const t=render(app.ImagePage,{active,x,onDone(){}},true);await flush()
     const result=button(t,'强制删除').props.action();await flush();assert.equal(prompts,1);t.props.onDisappear();t.props.onAppear();gate.resolve(true);await result
     assert.equal(writes,0)
   }finally{api.dockerImageRemove=original;api.loadDockerImages=read;context.Dialog.confirm=confirm}
 })
 await check('FRP read-only protocols have no delete swipe; editable protocols retain theirs',()=>{
   const read=details.useRouterDetail
   details.useRouterDetail=()=>({value:{server:'',proxies:['http','tcp'].map(type=>({type,id:type,name:type,local:'',remote:''}))}})
   try{
     const tree=render(app.FrpPage,{active:fixture('frp')},true)
     assert.equal(nodes(tree,'VStack').find(t=>t.props.key==='http').props.trailingSwipeActions,undefined)
     assert.equal(nodes(tree,'NavigationLink').find(t=>t.props.key==='tcp').props.trailingSwipeActions.actions[0].props.title,'删除')
   }finally{details.useRouterDetail=read}
 })
 await check('available package upgrade starts at the installed version, not the target version',()=>{
   const read=details.useRouterDetail,p={name:'fixture',desc:'mock'},props={active:fixture('pkg')}
   details.useRouterDetail=(_,key)=>({value:key==='installed'?[{...p,version:'1',installed:true}]:key==='available'?[{...p,version:'2'}]:undefined})
   try{
     const tree=render(app.SoftwarePage,props,true);nodes(tree,'Picker')[0].props.onChanged('available')
     const row=nodes(render(app.SoftwarePage,props),app.PkgRow)[0]
     assert.ok(text(app.PkgRow(row.props)).includes('1 → 2'))
   }finally{details.useRouterDetail=read}
 })
 await check('unknown installed package membership cannot offer install or report zero updates',()=>{
   const read=details.useRouterDetail,props={active:fixture('unknown')}
   details.useRouterDetail=(_,key)=>({value:key==='available'?[{name:'fixture',version:'2'}]:undefined,error:key==='installed'?'failed':''})
   try{
     const tree=render(app.SoftwarePage,props,true);nodes(tree,'Picker')[0].props.onChanged('available')
     const next=render(app.SoftwarePage,props)
     assert.equal(nodes(next,app.PkgRow)[0].props.actions.length,0)
     assert.ok(text(next).includes('可更新 --'))
   }finally{details.useRouterDetail=read}
 })
 await check('a retained settings destination uses the edited controller address and masks a default IP name',async()=>{
   const active=device('192.0.2.61'),props={active,onChanged(){}}
   try{
     const tree=render(app.SettingsPage,props,true)
     const edit=nodes(tree,'NavigationLink').find(n=>n.props.destination.props.initial?.id===active.id)
     api.saveController({...active,host:'192.0.2.62'},'','');edit.props.destination.props.onDone()
     const cold=render(app.SettingsPage,props);assert.ok(!text(cold).includes('Docker 管理'))
     details.selectDetailsSource(api.getActive())
     await details.readDetail(api.getActive(),'luciMenu',async()=>[{key:'services',title:'服务',items:[{key:'dockerman',title:'Docker',readonly:false}]}])
     const next=render(app.SettingsPage,props)
     assert.equal(nodes(next,'NavigationLink').find(n=>n.props.destination.type===app.DockerPage).props.destination.props.active.host,'192.0.2.62')
     assert.ok(!text(tree).includes('192.0.2.61'))
   }finally{api.removeController(active.id)}
 })
 await check('edit hide immediately followed by lock or Help does not save; normal return still saves',async()=>{
   const initial=device('edit.invalid'),props={initial,onDone(){}}
   try{
     const tree=render(app.EditController,props,true);await flush()
     nodes(tree,'TextField')[0].props.onChanged('draft')
     let pending=tree.props.onDisappear();emitScene('inactive');await pending;emitScene('active')
     const name=()=>api.listControllers().find(c=>c.id===initial.id).name
     assert.equal(name(),initial.name);now+=2000;tree.props.onAppear()
     const help=nodes(tree,'NavigationLink')[0].props.destination
     pending=tree.props.onDisappear();help.props.onVisibility(true);await pending
     assert.equal(name(),initial.name);help.props.onVisibility(false);tree.props.onAppear()
     await tree.props.onDisappear();assert.equal(name(),'draft')
   }finally{api.removeController(initial.id)}
 })
 await check('changing native tabs while editing is not a return or an implicit connection test',async()=>{
   const initial=device('navigation.invalid')
   try{
     const tabs=render(app.Root,{},true),homePage=nodes(tabs,app.OverviewPage)[0]
     const menu=trailing(render(app.OverviewPage,homePage.props,true).props.toolbar).props.destination
     const settings=render(menu.type,menu.props,true)
     const editor=nodes(settings,'NavigationLink').find(n=>n.props.destination.props.initial?.id===initial.id).props.destination
     const edit=render(editor.type,editor.props,true);await flush()
     nodes(edit,'TextField')[0].props.onChanged('draft')
     tabs.props.selection.setValue('more');await edit.props.onDisappear()
     assert.equal(api.listControllers().find(c=>c.id===initial.id).name,initial.name)
     tabs.props.selection.setValue('home');edit.props.onAppear();await edit.props.onDisappear()
     assert.equal(api.listControllers().find(c=>c.id===initial.id).name,'draft')
   }finally{api.removeController(initial.id)}
 })
 await check('a late edit callback cannot recreate a deleted account',async()=>{
   const initial=device('deleted.invalid'),tree=render(app.EditController,{initial,onDone(){}},true);await flush()
   nodes(tree,'TextField')[0].props.onChanged('draft');api.removeController(initial.id);await tree.props.onDisappear()
   assert.equal(api.listControllers().some(c=>c.id===initial.id),false)
 })
 await check('switch and delete failures keep the selected controller; incomplete credential cleanup still invalidates it',()=>{
   const a=device('left.invalid'),b=device('right.invalid');let changed=0
   const onChanged=()=>changed++,prior=context.Keychain.remove
   try{
     api.setActive(a.id)
     const homeTree=render(app.OverviewPage,{active:a,version:0,onSwitch:onChanged},true)
     const choose=nodes(homeTree,'Picker').find(p=>p.props.title==='当前路由器').props.onChanged
     failStorage=true;choose(b.id);assert.equal(changed,0);assert.equal(api.getActive().id,a.id);assert.match(alerts.at(-1).message,/切换控制器失败/)
     const screen=render(app.SettingsPage,{active:a,onChanged},true)
     const del=nodes(screen,'NavigationLink').find(n=>n.props.destination.props.initial?.id===a.id).props.trailingSwipeActions.actions[0].props.action
     del();assert.equal(changed,0);assert.equal(api.getActive().id,a.id);assert.match(alerts.at(-1).message,/删除失败/)
     failStorage=false;context.Keychain.remove=k=>k==='neko_secret_'+a.id?false:prior(k);del();assert.equal(changed,1);assert.equal(api.getActive().id,b.id);assert.match(alerts.at(-1).message,/部分本地凭据/)
   }finally{failStorage=false;context.Keychain.remove=prior;api.removeController(a.id);api.removeController(b.id)}
 })
 assert.deepEqual(failures,[]);assert.equal(sceneListeners.size,0);assert.equal(intervals.size,0)
 console.log(count+' local home review groups passed')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
