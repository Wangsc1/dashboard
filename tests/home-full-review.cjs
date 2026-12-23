const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
 .replace('Root, AppearanceRoot };','Root, AppearanceRoot, HomeLayoutPage };')
const setup=fs.readFileSync(__dirname+'/home-root-sampling.cjs','utf8').split('const checks=String.raw`')[1].split(';(async()=>')[0]
const checks=String.raw`
const details=load('router-details'),luci=load('luci-menu')
const create=()=>api.saveController({host:device().id+'.invalid',name:'before',port:80,https:false,username:'root',auto:true,plugin:'nikki',cport:9090},'','')
;(async()=>{
 await test('controller hide waits for delayed inactive even after disposal; real back still saves once',async()=>{
  const initial=create();let saved=0
  for(const mode of ['lock','cancel','tab','back']){
   const edit=owner(app.EditController),v=edit.render({initial,onDone(){saved++},isHomeSelected:()=>mode!=='tab'})
   v.props.onAppear();nodes(v,'TextField')[0].props.onChanged(mode)
   const task=v.props.onDisappear();if(mode==='cancel')v.props.onAppear();edit.close()
   assert.equal(timeouts.size,1);const timer=[...timeouts.values()][0];assert.ok(timer.ms>30)
   if(mode==='lock'){now+=30;emitScene('inactive');emitScene('background');emitScene('active')}
   timeouts.clear();now+=timer.ms;timer.fn();await task
   assert.equal(api.listControllers().find(x=>x.id===initial.id).name,mode==='back'?'back':'before');clean()
  }
  assert.equal(saved,1)
 })
 await test('controller edits refresh the retained sampler, effective header changes notify without a root render',async()=>{
  let c=create();active(c);const rt=owner(app.Root),view=owner(app.OverviewPage);rt.render();await settle();await tick()
  for(const diff of [{plugin:'openclash'},{auto:false},{cport:9191}]){
   const prev=batches;c=api.saveController({...c,...diff},'','');rt.render();await settle();await tick();await tick()
   assert.ok(batches>=prev+2);assert.equal(polls().length,1);assert.doesNotMatch(text(view.render(props(c))),/配置已改变/)
  }
  const before=batches;pref.saveHeaders(c,'luci','{"X-Test":"one"}');await tick();await tick();assert.ok(batches>before)
  const lastHeaders=()=>calls.filter(x=>x.init.body?.startsWith('[')).at(-1).init.headers
  assert.equal(lastHeaders()['X-Test'],'one');pref.saveHeaders(c,'luci','{"X-Test":"one"}',false);await tick();await tick();assert.equal(lastHeaders()['X-Test'],undefined)
  assert.equal(polls().length,1);view.close();rt.close();pref.saveHeaders(c,'luci','{}');pref.savePreferences({headersEnabled:true});clean()
 })
 await test('missing WAN skips history; next valid sample uses elapsed time; switching WAN starts a new baseline',async()=>{
  const c=device();active(c);let lost=false,switched=false;rx=12345678;tx=23456789
  responder=(url,init)=>{
   const q=JSON.parse(init.body),[,obj,,args]=q.params
   if(obj==='network.device'&&lost)return {body:{result:[4]}}
   if(obj==='network.device'&&switched)return {body:{result:[0,{eth1:{statistics:{rx_bytes:rx+200000,tx_bytes:tx+300000}}}]}}
   if(obj==='network.interface'&&switched)return {body:{result:[0,{interface:[{interface:'wan',l3_device:'eth1'}]}]}}
   if(args?.path?.endsWith('conntrack_count'))return {body:{result:lost?[4]:[0,{data:'0'}]}}
   return fixture(url,init)
  }
  const rt=owner(app.Root),view=owner(app.OverviewPage);rt.render();await settle();await tick();assert.equal(results.at(-1).connCount,0)
  lost=true;await tick();const missing=results.at(-1);assert.equal(missing.downTotal,undefined);assert.equal(missing.traffic.down,undefined);assert.equal(missing.connCount,undefined);equal(frame(view.render(props(c))).histories.connections,[])
  lost=false;await tick();equal(frame(view.render(props(c))).histories.down,[1000,1000]);assert.equal(results.at(-1).traffic.up,2000)
  switched=true;now+=61000;await tick();assert.equal(results.at(-1).traffic.down,undefined);assert.equal(results.at(-1).downTotal,rx+200000)
  equal(frame(view.render(props(c))).histories.down,[1000,1000]);await tick();assert.equal(results.at(-1).traffic.down,1000);equal(frame(view.render(props(c))).histories.down,[1000,1000,1000])
  responder=fixture;view.close();rt.close();clean()
 })
 await test('aborted batch cannot mark a healthy controller offline, real errors still can',async()=>{
  const c=device();active(c);const rt=owner(app.Root);rt.render();await settle();assert.equal(pref.controllerHealth[c.id],true)
  const held=delay();await tick();emitScene('inactive');assert.equal(held.signal.aborted,true);held.release();await settle();assert.equal(pref.controllerHealth[c.id],true)
  failBatch=true;emitScene('active');await settle();assert.equal(pref.controllerHealth[c.id],false);await tick();assert.equal(pref.controllerHealth[c.id],true);rt.close();clean()
 })
 await test('menu recovers without native onAppear, handles failure, and stays hidden behind a pushed page',async()=>{
  const old=luci.loadLuCIMenu,reads={...details.detailReads};for(const k in reads)details.detailReads[k]=async()=>[]
  for(const fail of [true,false])for(const hideFirst of [true,false]){
   const c=device();active(c);let release,n=0;const g=new Promise(r=>release=r)
   luci.loadLuCIMenu=async()=>{n++;await g;if(fail)throw Error('offline');return []}
   const rt=owner(app.Root),sp=owner(app.SettingsPage);const draw=()=>sp.render({active:c,onChanged(){}})
   rt.render();await settle();const menu=draw();menu.props.onAppear();await settle();assert.equal(n,1)
   if(hideFirst)menu.props.onDisappear();emitScene('inactive');if(!hideFirst)menu.props.onDisappear()
   emitScene('background');release();await settle();now+=5000;emitScene('active');rt.render();await settle();const after=draw()
   assert.equal(n,2);assert.doesNotMatch(text(after),/正在读取菜单/);assert.match(text(after),fail?/菜单读取失败/:/没有可见菜单/)
   after.props.onDisappear();now+=600;emitScene('inactive');emitScene('active');await settle();assert.equal(n,2);sp.close();rt.close();clean()
  }
  Object.assign(details.detailReads,reads);luci.loadLuCIMenu=old
 })
 await test('drag after scene restoration starts fresh, a pushed page cannot mutate the order',async()=>{
  const lay=owner(app.HomeLayoutPage),v=lay.render(),gesture=nodes(v,'VStack').find(t=>t.props.onDragGesture).props.onDragGesture
  const e={startLocation:{x:1,y:2},translation:{height:55,width:0}},first=()=>pref.getPreferences().homeLayout.order[0]
  v.props.onAppear();gesture.onChanged(e);emitScene('inactive');v.props.onDisappear();emitScene('active');gesture.onEnded(e);assert.equal(first(),'traffic')
  gesture.onChanged(e);gesture.onEnded(e);assert.equal(first(),'cpu');const after=lay.render();after.props.onDisappear();now+=900;emitScene('inactive');emitScene('active')
  const next=nodes(after,'VStack').find(t=>t.props.onDragGesture).props.onDragGesture;next.onChanged(e);next.onEnded(e);assert.equal(first(),'cpu');lay.close();clean()
 })
 await test('warm resume skips redundant reads; expired container snapshots have linear source-check cost',async()=>{
  const c=device(),get=context.Keychain.get,reads={...details.detailReads},inspect=api.loadContainerDetail;let keys=0,loads=0
  context.Keychain.get=k=>{keys++;return get(k)}
  for(const k in reads)details.detailReads[k]=async()=>{loads++;return []}
  details.detailReads.containers=async()=>{loads++;return Array.from({length:50},(_,i)=>({id:'c'+i}))};api.loadContainerDetail=async()=>{loads++;return {}}
  const stop=details.prefetchRouterDetails(c);for(let i=0;i<5;i++)await settle();assert.equal(loads,60)
  for(const wait of [1000,31000]){
   emitScene('inactive');emitScene('background');now+=wait;keys=loads=0;emitScene('active');for(let i=0;i<5;i++)await settle()
   console.log('50 containers:',{wait,keys,loads});assert.equal(loads,wait===1000?0:60);assert.ok(keys<(wait===1000?10:300))
  }
  stop();context.Keychain.get=get;Object.assign(details.detailReads,reads);api.loadContainerDetail=inspect;clean()
 })
 await test('replacing a controller during a held sample waits for it but never adopts its cancellation',async()=>{
  const c=device();active(c);const rt=owner(app.Root);rt.render();await settle();const held=delay();await tick()
  const before=batches;active({...c,plugin:'nikki'});rt.render();await settle();assert.equal(batches,before);assert.equal(held.signal.aborted,true)
  held.release();await settle();assert.equal(batches,before+1);assert.equal(pref.controllerHealth[c.id],true);rt.close();clean()
 })
 await test('a visible reader advances a queued prefetch without duplicating it',async()=>{
  const c=device(),order=[];details.selectDetailsSource(c);let release
  const wait=new Promise(r=>release=r)
  const read=(key,prefetch=true)=>details.readDetail(c,key,async()=>{order.push(key);await wait;return key},()=>true,prefetch)
  const all=[read('docker'),read('frp'),read('disk'),read('leases'),read('leases',false)]
  assert.deepEqual(order,['docker','frp']);release();await Promise.all(all);assert.deepEqual(order,['docker','frp','leases','disk']);clean()
 })
 console.log(count+' home full review groups passed')
})().catch(error=>{console.error(error);process.exitCode=1})
`
vm.runInNewContext(harness+setup+checks,{require,__dirname,console,process},{filename:__filename})
