// Synthetic stream only. No router, file system, or external network access by the page.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
const {LiveLogsPage}=load('nikki-logs')
const c={id:'a',kind:'clash',name:'A',url:'http://offline.invalid'}
const bytes=s=>new Uint8Array(require('node:buffer').Buffer.from(s))
const line=(payload,type='info')=>JSON.stringify({type,payload})+'\n'
const streams=[],timers=new Map(),output=[]
let timerId=0,mode='ok'
context.console={log:(...args)=>output.push(args),error:(...args)=>output.push(args),warn:(...args)=>output.push(args)}
context.setTimeout=(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId}
context.clearTimeout=id=>timers.delete(id)
function tick(){for(const [id,t] of [...timers]){timers.delete(id);now+=t.ms;t.fn()}}
function gate(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
api.openCoreLogs=async(owner,signal)=>{
 const s={owner,signal,opened:gate(),cancelled:0,released:0,reads:0,
  async send(value,asData=false){
   const b=typeof value==='string'?bytes(value):value
   this.pending.resolve({done:false,value:asData?{toUint8Array:()=>b}:b});await flush()
  },
  read(){this.reads++;this.pending=gate();return this.pending.promise},
  // Deliberately allow an outstanding read to complete late, even after cancellation.
  async cancel(){this.cancelled++},releaseLock(){this.released++}}
 streams.push(s)
 if(mode==='error')throw Error('PRIVATE transport details')
 if(mode==='pending')await s.opened.promise
 if(mode==='missing')return {body:null}
 return {body:{getReader:()=>s}}
}
const last=()=>streams.at(-1),page=(owner=c)=>render(LiveLogsPage,{c:owner})
const rows=tree=>(nodes(tree,'LazyVStack')[0]?.props.children??[]).map(row=>{
 const [level,stamp,...parts]=nodes(row,'Text').map(text),payload=parts.at(-1)
 assert.match(stamp,/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
 return '['+level+'] '+payload
})
const tap=(title,owner=c)=>{const t=page(owner);return button(title==='清除搜索'?t:t.props.toolbar.topBarTrailing,title).props.action()}
function stopped(s){assert.ok(s.signal.aborted);assert.equal(s.cancelled,1);assert.equal(s.released,1)}
async function mount(next='ok'){
 unmount();assert.equal(sceneListeners.size,0);assert.equal(timers.size,0)
 streams.length=0;mode=next
 const t=page();await flush();assert.equal(streams.length,0)
 t.props.onAppear();await flush();assert.equal(streams.length,1)
 return last()
}
;(async()=>{
 await test('appearance gates opening; split Chinese UTF-8, Data + bytes, CRLF and chunk batching',async()=>{
  const s=await mount();page().props.onAppear();emitScene('active');assert.equal(streams.length,1)
  assert.equal(page().props.preferredColorScheme,'light');assert.equal(page().props.navigationTitle,'实时日志')
  const raw=bytes(line('中文🙂 Private_A','INFO').trimEnd()+'\r\n\n'+line('Beta','warn'))
  for(let i=0;i<raw.length;i++)await s.send(raw.slice(i,i+1),!!(i%2))
  assert.equal(timers.size,1);assert.ok([...timers.values()][0].ms>=250);assert.equal(rows(page()).length,0)
  tick();assert.deepEqual(rows(page()),['[WARNING] Beta','[INFO] 中文🙂 Private_A'])
  assert.equal(timers.size,0);assert.ok(text(page()).includes('共 2 条'))
  const t=page(),body=nodes(t,'LazyVStack')[0];assert.equal(t.type,'ScrollView');assert.equal(nodes(t,'ScrollView').length,1)
  assert.equal(t.props.background,home.HOME_BG);assert.equal(body.props.background.props.fill,home.CARD_BG);assert.equal(body.props.background.props.cornerRadius,home.CARD_RADIUS)
  assert.ok(text(t).includes('实时日志'));assert.ok(text(t).includes('更新时间：'));assert.ok(text(t).includes('接收中'))
  assert.equal(nodes(t,'TextField')[0].props.prompt,'按域名或关键词筛选');assert.equal(nodes(t,'Picker')[0].props.pickerStyle,'segmented')
  assert.ok(button(t.props.toolbar.topBarTrailing,'暂停'));assert.equal(nodes(t.props.toolbar.topBarTrailing,'Menu').length,1)
  assert.equal(body.props.spacing,0);assert.equal(nodes(body,'Text').length,6);assert.equal(nodes(body,'Divider').length,1)
  const lines=body.props.children.map(n=>nodes(n,'Text'))
  assert.ok(lines.every(([level,stamp,payload])=>level.props.font===12&&stamp.props.monospacedDigit&&payload.props.font===12&&payload.props.foregroundStyle==='label'&&payload.props.fixedSize.vertical&&!payload.props.background))
  assert.deepEqual(lines.map(([level])=>level.props.foregroundStyle.light),['#bb5a04','#1263ea'])
 })
 await test('keyword and level combine locally and remain active as new records arrive',async()=>{
  const query=q=>nodes(page(),'TextField')[0].props.onChanged(q)
  const level=l=>nodes(page().props.toolbar.topBarTrailing,'Picker')[0].props.onChanged(l)
  query('PRIVATE_a');assert.equal(rows(page()).length,1);level('warning');assert.ok(text(page()).includes('没有匹配'))
  await last().send(line('Private_A.','warning')+line('Private_A','error')+line('trace','debug'));tick()
  assert.deepEqual(rows(page()),['[WARNING] Private_A.']);assert.ok(text(page()).includes('匹配 1 / 5 条'))
  level('all');assert.equal(rows(page()).length,3);tap('清除搜索');assert.equal(rows(page()).length,5)
  level('debug');assert.deepEqual(rows(page()),['[DEBUG] trace']);assert.equal(streams.length,1)
 })
 await test('only explicit Mihomo targets become a heading; the raw message and local search remain exact',async()=>{
  const s=await mount(),raw='[TCP] 192.0.2.1:5000 --> example.invalid:443 match Match using DIRECT'
  await s.send(line(raw)+line('unstructured example.invalid:443'));tick()
  const list=nodes(page(),'LazyVStack')[0]
  assert.equal(nodes(list.props.children[0],'Text').length,3)
  assert.deepEqual(nodes(list.props.children[1],'Text').slice(2).map(text),['example.invalid',raw])
  nodes(page(),'TextField')[0].props.onChanged('192.0.2.1:5000')
  assert.deepEqual(rows(page()),['[INFO] '+raw]);assert.equal(streams.length,1)
 })
 await test('bounded newest-first window, malformed and oversized input, local clear before a batch',async()=>{
  const s=await mount()
  for(let j=0;j<4;j++){
   await s.send(Array.from({length:300},(_,i)=>line('row-'+(i+300*j))).join(''),true)
   assert.equal(timers.size,1);tick();const feed=rows(page());assert.equal(feed.length,200)
   assert.equal(feed[0],'[INFO] row-'+(299+300*j));assert.equal(feed.at(-1),'[INFO] row-'+(100+300*j))
  }
  await s.send('PRIVATE invalid\nnull\n'+JSON.stringify({type:'info',payload:{}})+'\n')
  await s.send(new Uint8Array([0xff,10]));await s.send('x'.repeat(16000));await s.send('x'.repeat(10000)+'\n'+line('recovered'))
  tick();assert.equal(rows(page())[0],'[INFO] recovered');assert.ok(!text(page()).includes('PRIVATE'));assert.ok(text(page()).includes('跳过 5 条'))
  const partial=line('before-clear');await s.send(line('old')+partial.slice(0,-5));tap('清空');assert.equal(rows(page()).length,0)
  await s.send(partial.slice(-5)+line('new'));tick();assert.deepEqual(rows(page()),['[INFO] new']);assert.ok(!text(page()).includes('跳过'))
  assert.equal(streams.length,1);assert.ok(!s.signal.aborted)
 })
 await test('pause retains complete records, survives app transitions and isolates delayed reads',async()=>{
  const s=await mount();await s.send(line('kept'));const stale=[...timers.values()][0]
  tap('暂停');stopped(s);assert.equal(timers.size,0);assert.deepEqual(rows(page()),['[INFO] kept'])
  emitScene('inactive');emitScene('background');emitScene('active');page().props.onDisappear();page().props.onAppear()
  assert.equal(streams.length,1);tap('继续');await flush();assert.equal(streams.length,2)
  await s.send(line('late'));stale.fn();await last().send(line('new'));tick();assert.deepEqual(rows(page()),['[INFO] new','[INFO] kept'])
  tap('暂停');tap('清空');assert.equal(rows(page()).length,0);stopped(last())
 })
 await test('disappear, background, source change while inactive, foreground and unmount own one stream',async()=>{
  const s=await mount();await s.send(line('old'));tick();page().props.onDisappear();stopped(s)
  emitScene('background');emitScene('active');assert.equal(streams.length,1)
  page().props.onAppear();await flush();const second=last();assert.equal(streams.length,2)
  emitScene('inactive');stopped(second);emitScene('background')
  const other={...c,id:'b',kind:'openwrt',plugin:'nikki',cport:9091}
  assert.equal(rows(page(other)).length,0);await flush();assert.equal(streams.length,2)
  emitScene('active');emitScene('active');await flush();assert.equal(streams.length,3);assert.equal(last().owner.id,'b')
  await second.send(line('late'));await last().send(line('current'));tick();assert.deepEqual(rows(page(other)),['[INFO] current'])
  const third=last(),changed={...other,cport:9092};page(changed);await flush();stopped(third);assert.equal(streams.length,4)
  assert.equal(rows(page(changed)).length,0);await last().send(line('queued'));unmount();stopped(last())
  assert.equal(timers.size,0);assert.equal(sceneListeners.size,0);await last().send(line('late'));assert.equal(timers.size,0)
 })
 await test('27: scene restore with Root phase owner resumes one armed stream, never an unopened, paused or pushed page',async()=>{
  const details=load('router-details')
  for(const order of ['hide-first','scene-first']){
   unmount();streams.length=0;mode='ok';const release=details.observeDetailsPhase()
   try{
    const lock=()=>{
     if(order==='scene-first')emitScene('inactive')
     page().props.onDisappear();now+=100;emitScene('inactive');emitScene('background');now+=5000;emitScene('active')
    }
    page();await flush();lock();await flush();assert.equal(streams.length,0)
    page().props.onAppear();await flush();const s=last();lock();await flush();stopped(s);assert.equal(streams.length,2)
    await last().send(line('resumed'));tick();assert.deepEqual(rows(page()),['[INFO] resumed'])
    page().props.onAppear();assert.equal(streams.length,2);tap('暂停');stopped(last());lock();await flush();assert.equal(streams.length,2)
    tap('继续');await flush();assert.equal(streams.length,3);page().props.onDisappear();stopped(last());now+=5000
    emitScene('inactive');emitScene('active');await flush();assert.equal(streams.length,3)
   }finally{unmount();release()}
   assert.equal(sceneListeners.size,0)
  }
 })
 await test('a cancelled open resolving after replacement releases the stale reader without a read',async()=>{
  const s=await mount('pending');mode='ok';const other={...c,url:'http://replacement.invalid'}
  page(other);await flush();assert.ok(s.signal.aborted);assert.equal(streams.length,2)
  await last().send(line('replacement'));tick();s.opened.resolve();await flush();stopped(s);assert.equal(s.reads,0)
  assert.deepEqual(rows(page(other)),['[INFO] replacement']);assert.ok(text(page(other)).includes('更新时间：'));assert.ok(button(page(other).props.toolbar.topBarTrailing,'暂停'))
 })
 await test('safe open/read errors, missing stream, failed Data conversion and EOF offer explicit retry',async()=>{
  await mount('error');assert.ok(text(page()).includes('连接中断'));assert.ok(!text(page()).includes('PRIVATE'))
  mode='missing';tap('重试');await flush();assert.ok(text(page()).includes('连接中断'))
  mode='ok';tap('重试');await flush();await last().send(null,true);stopped(last())
  tap('重试');await flush();await last().send(line('retained'));last().pending.reject(Error('PRIVATE message'));await flush()
  stopped(last());assert.ok(!text(page()).includes('PRIVATE'));assert.deepEqual(rows(page()),['[INFO] retained'])
  tap('重试');await flush();await last().send(line('end').trimEnd());last().pending.resolve({done:true});await flush()
  stopped(last());assert.ok(text(page()).includes('连接中断'));assert.equal(rows(page())[0],'[INFO] end');assert.equal(streams.length,5)
  unmount();assert.equal(sceneListeners.size,0);assert.equal(timers.size,0)
 })
 await test('同帧筛选合并，旧来源的暂停、清空和搜索不影响新流',async()=>{
  const s=await mount();await s.send(line('one')+line('two','error')+line('one','error'));tick()
  const first=page(),menu=first.props.toolbar.topBarTrailing
  nodes(first,'TextField')[0].props.onChanged('one');nodes(menu,'Picker')[0].props.onChanged('error')
  assert.deepEqual(rows(page()),['[ERROR] one'])
  const other={...c,id:'second'};page(other);await flush();const next=last();await next.send(line('new'));tick()
  button(first.props.toolbar.topBarTrailing,'暂停').props.action();button(menu,'清空').props.action();nodes(first,'TextField')[0].props.onChanged('old')
  assert.ok(!next.signal.aborted);assert.deepEqual(rows(page(other)),['[INFO] new']);unmount()
 })
 await test('no external calls, local persistence, clipboard or diagnostic log output',()=>{
  assert.equal(calls.length+files.size+store.size+secrets.size+output.length+openedURLs.length,0)
  assert.equal(clipboard,'');assert.ok(!pref.exportLogs().includes('Private_A'))
 })
 console.log('All '+count+' live log groups passed (mock IO only).')
})().catch(e=>{console.error(e);process.exitCode=1})
`,{require,__dirname,console,process},{filename:__filename})
