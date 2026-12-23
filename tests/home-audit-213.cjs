// Real OpenWrt batch -> sampler -> foreground history -> cards; virtual clock/IO only.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const setup=fs.readFileSync(__dirname+'/home-root-sampling.cjs','utf8').split('const checks=String.raw`')[1].split(';(async()=>')[0]
const checks=String.raw`
const ok=data=>({body:{result:[0,data]}}),denied={body:{result:[6]}}
function mock(override){
 responder=(url,init)=>{
  if(url.endsWith('/cgi-bin/cgi-download'))return fixture(url,init)
  const [,obj,method,args]=JSON.parse(init.body).params
  return override(obj,method,args)||fixture(url,init)
 }
}
async function mount(){
 const c=device(),rt=owner(app.Root),view=owner(app.OverviewPage);active(c);rt.render();await settle()
 const draw=()=>view.render(props(c));draw();await settle()
 return {c,draw,read:()=>frame(draw()),close(){view.close();rt.close();responder=fixture;clean()}}
}
;(async()=>{
 await test('F1: device uptime paired with counters handles response and request jitter; unreliable coarse intervals are not spikes',async()=>{
  const fetch=context.fetch
  try{
   for(const clock of ['precise','coarse','missing']){
    const c=device();active(c);let time=0,latency=0
    mock((obj,method,args)=>{
     if(obj==='system'&&method==='info')return ok({uptime:clock==='missing'?undefined:Math.floor(time/1000),load:[0,0,0]})
     if(args?.path==='/proc/uptime')return clock==='precise'?ok({data:(time/1000).toFixed(2)+' 100.00\n'}):denied
     if(obj==='network.device')return ok({eth0:{statistics:{rx_bytes:time,tx_bytes:time*2}}})
    })
    context.fetch=async(url,init)=>{const response=await fetch(url,init);if(init.body.startsWith('['))now+=latency;return response}
    let last
    for(const [gap,delay,before] of [[0,200,0],[1000,2000,1100],[500,100,0],[900,2000,200],[500,200,0],[1000,200,0]]){
     now+=gap;time=now-1800000000000+100000+before;latency=delay
     const o=await api.loadOverview(c);await settle();assert.equal(o.downTotal,time)
     if(last===undefined)assert.equal(o.traffic.down,undefined)
     else if(clock==='precise'){assert.equal(o.traffic.down,1000);assert.equal(o.traffic.up,2000)}
     else if(o.traffic.down!==undefined)assert.ok(Math.abs(o.traffic.down-1000)<=250,'coarse '+o.traffic.down)
     last=o
    }
    assert.equal(last.traffic.down,1000,'normal cadence recovers')
   }
  }finally{context.fetch=fetch;responder=fixture}
 })
 await test('F2: use an active default route, compare priorities within family, deterministic IPv4/IPv6 and missing-field fallback',async()=>{
  const iface=(name,route,extra={})=>({interface:name,l3_device:name+'0',up:true,route,...extra})
  const def=(metric=0)=>[{target:'0.0.0.0',mask:0,metric}],v6=[{target:'::',mask:0}]
  for(const [interfaces,expected] of [
   [[iface('vpn',[{target:'0.0.0.0',mask:1}]),iface('wan',def())],'wan'],
   [[iface('vpn',[{target:'::',mask:'1'}]),iface('wan6',v6)],'wan6'],
   [[iface('down',def(),{up:false}),iface('off',def(),{available:false}),iface('backup',def(20)),iface('primary',def(5))],'primary'],
   [[iface('wan6',v6),iface('wan',def(10))],'wan'],
   [[iface('wan',def(),{up:false}),iface('wan6',v6)],'wan6'],
   [[iface('vpn',[{target:'0.0.0.0/1'}]),{interface:'wan',device:'wan0'}],'wan'],
   [[iface('vpn',[{target:'0.0.0.0',mask:1}]),iface('lan',[])],''],
   [[iface('wan',[],{up:false})],''],
   [[{interface:'fiber',device:'fiber0',route:[{target:'0.0.0.0'}]}],'fiber']
  ]){
   const c=device();active(c)
   mock(obj=>{
    if(obj==='network.interface')return ok({interface:interfaces})
    if(obj==='network.device')return ok(Object.fromEntries(interfaces.map(i=>[i.l3_device||i.device,{statistics:{rx_bytes:i.interface===expected?rx:0,tx_bytes:0}}])))
   })
   await api.loadOverview(c);now+=1000;counters();const o=await api.loadOverview(c)
   assert.equal(o.wrt.wan,expected);assert.equal(o.traffic.down,expected?1000:undefined)
  }
  responder=fixture
 })
 await test('F3: board ACL is optional on cold start and does not poison health or the slow cache',async()=>{
  let board=0
  mock((obj,m)=>{if(obj==='system'&&m==='board'){board++;return denied}})
  const v=await mount();await tick();const f=v.read()
  assert.equal(pref.controllerHealth[v.c.id],true);assert.equal(board,1);assert.equal(f.overview.wrt.cpu,25);equal(f.histories.down,[1000])
  assert.match(text(home.CpuSystemCard({w:f.overview.wrt})),/系统版本未提供/);assert.doesNotMatch(text(v.draw()),/连接失败/);v.close()
 })
 await test('F4: missing uptime and partial loads do not imply reboot; reject wholly invalid info; true zero still resets after a gap',async()=>{
  const v=await mount();await tick();const before=v.read().histories
  let info={load:[null,65536,'x']};mock((obj,m)=>obj==='system'&&m==='info'?ok(info):undefined)
  await tick();const f=v.read(),w=f.overview.wrt
  assert.equal(w.uptime,undefined);assert.equal(w.load[0],undefined);assert.equal(w.load[1],1);assert.equal(w.load[2],undefined)
  assert.match(text(home.CpuSystemCard({w})),/时间\s+--/);const loadCard=owner(home.LoadCard),card=loadCard.render({w})
  equal(nodes(card.props.footer,home.MetricFooterValue).map(x=>x.props.value),['--','1.00','--']);loadCard.close()
  equal(f.histories.down,[1000,1000]);equal(f.histories.cpu.cpu,[25,25]);assert.equal(f.histories.connections.length,before.connections.length+1)
  info={uptime:-1,load:[null,-2,'bad'],memory:{total:0,available:0}};await tick()
  assert.equal(v.read().histories,f.histories);assert.equal(pref.controllerHealth[v.c.id],false);assert.match(text(v.draw()),/系统信息/)
  info={uptime:0,load:[0,0,0]};await tick();const reset=v.read()
  assert.equal(reset.overview.wrt.uptime,0);assert.match(text(home.CpuSystemCard({w:reset.overview.wrt})),/0天 0时 0分 0秒/)
  equal(reset.histories.down,[]);equal(reset.histories.cpu.cpu,[]);assert.equal(reset.histories.connections.length,1);v.close()
 })
 await test('F5: counters establish independent baselines, retain totals and ignore missing, reset and anomalous readings',async()=>{
  let available=false,hideRx=false,holdTx=false,priorTx
  mock(obj=>{if(obj==='network.device')return available?ok({eth0:{statistics:{rx_bytes:hideRx?undefined:rx,tx_bytes:holdTx?priorTx:tx}}}):denied})
  const v=await mount();available=true;await tick();const first=v.read()
  equal(first.histories.down,[]);assert.equal(first.overview.traffic.down,undefined);assert.equal(first.overview.downTotal,rx)
  await tick();hideRx=true;await tick();equal(v.read().histories.down,[1000]);equal(v.read().histories.up,[2000,2000]);assert.equal(v.read().overview.upTotal,tx)
  hideRx=false;await tick();equal(v.read().histories.down,[1000,1000]);rx+=2000000000;tx+=7000;await tick()
  const high=v.read();assert.equal(high.overview.traffic.down,undefined);assert.equal(high.overview.downTotal,rx);equal(high.histories.down,[1000,1000]);assert.equal(high.overview.traffic.up,9000)
  rx=0;priorTx=tx;holdTx=true;await tick();assert.equal(v.read().overview.traffic.down,undefined);assert.equal(v.read().overview.traffic.up,0)
  await tick();equal(v.read().histories.down,[1000,1000,1000]);v.close()
 })
 await test('F6: wall-clock jumps before and during fetch cannot stall polling or pin stale routing data',async()=>{
  let dumps=0,jump=false;mock((obj,m)=>{if(obj==='network.interface')dumps++;if(jump&&obj==='system'&&m==='info'){now-=3600000;jump=false}})
  const v=await mount();await tick();const before=batches;now-=3600000;await tick()
  assert.equal(batches,before+1);assert.equal(dumps,2);equal(v.read().histories.down,[1000])
  await tick();equal(v.read().histories.down,[1000,1000]);jump=true;await tick();assert.equal(polls().length,1)
  for(let i=0;i<61;i++){await tick();assert.equal(v.read().overview.traffic.down,1000)}assert.equal(batches,before+64);assert.equal(v.read().overview.traffic.down,1000);assert.equal(maxChains,1);v.close()
 })
 await test('F7: truncated cpu rows, including a cut exactly at newline, never supply logical counts or load fractions',async()=>{
  const c=device();active(c);let data
  mock((obj,m,args)=>{
   if(args?.path==='/proc/stat')return ok({data})
   if(obj==='system'&&m==='info')return ok({uptime,load:[65536,65536,65536]})
  })
  const rpc=responder
  responder=(url,init)=>url.endsWith('/cgi-bin/cgi-download')?{text:Array.from({length:128},(_,i)=>'processor : '+i+'\nmodel name : cpu128\n\n').join('')}:rpc(url,init)
  const sample=async suffix=>{counters();now+=1000;data='cpu  '+user+' 0 0 '+idle+' 0 0 0 0\n'+suffix;const w=(await api.loadOverview(c)).wrt;await settle();return w}
  const rows=Array.from({length:128},(_,i)=>'cpu'+i+' 34567890 12345 15987654 122222223 12345 222 12345 0 0 0\n').join('')
  const prefix=()=>('cpu  '+(user+25)+' 0 0 '+(idle+75)+' 0 0 0 0\n').length
  const card=owner(home.LoadCard)
  for(const mode of ['mid-row','newline']){
   const suffix=()=>mode==='mid-row'?rows.slice(0,4096-prefix()):rows.slice(0,rows.indexOf('cpu60 ')).trimEnd().padEnd(4095-prefix())+'\n'
   await sample(suffix());const w=await sample(suffix());assert.equal(data.length,4096);assert.equal(Object.keys(w.cpuMeta).length,128);assert.equal(w.cpu,25);assert.match(text(home.CpuSystemCard({w})),/核心\s+--/)
   const load=card.render({w});assert.equal(load.props.trailing,null);assert.ok(nodes(load.props.bars,home.LoadBars).every(n=>n.props.fraction===undefined))
  }
  const short=await sample(rows.slice(0,rows.indexOf('cpu20 ')));assert.match(text(home.CpuSystemCard({w:short})),/核心\s+--/)
  const w=await sample(rows+'intr 100 0 0 0\n');assert.match(text(home.CpuSystemCard({w})),/核心\s+128/)
  const normal=await sample(('cpu0 50 0 10 440 0 0 0 0\nintr '+'0 '.repeat(2500)).slice(0,4096-prefix()))
  assert.match(text(home.CpuSystemCard({w:normal})),/核心\s+1\b/);assert.equal(nodes(card.render({w:normal}).props.bars,home.LoadBars)[0].props.fraction,1)
  card.close();responder=fixture
 })
 console.log(count+' v1.213 home audit regression groups passed; mock only')
})().catch(error=>{console.error(error);process.exitCode=1})
`
vm.runInNewContext(harness+setup+checks,{require,__dirname,console,process},{filename:__filename})
