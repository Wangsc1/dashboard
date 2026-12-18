const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const device=id=>({id,name:id,kind:'clash',url:'http://'+id+'.invalid'})
const page=c=>render(ui.KernelConfigPage,{c})
const patches=()=>calls.filter(x=>x.init.method==='PATCH').map(x=>JSON.parse(x.init.body))
;(async()=>{
 await test('stack-only changes preserve the live switch in both directions and display the readback',async()=>{
  for(const initial of [true,false]){
   const c=device('tun-'+initial);calls.length=0;let state={enable:initial,stack:'system'}
   responder=(_,init)=>{
    if(init.method==='PATCH'){state=JSON.parse(init.body).tun;return {status:204,text:''}}
    return {body:{tun:{...state}}}
   }
   page(c);await flush();const t=page(c);state.enable=!initial
   button(t,'Mixed').props.action();await flush();await flush()
   assert.deepEqual(patches(),[{tun:{enable:!initial,stack:'mixed'}}]);assert.equal(nodes(page(c),'Toggle')[0].props.value,!initial)
   assert.deepEqual(calls.map(x=>x.init.method),['GET','GET','PATCH','GET']);unmount()
  }
 })
 await test('unknown switch prevents stack patch; readback mismatch does not claim success',async()=>{
  const c=device('tun-unknown');calls.length=0;responder=()=>({body:{tun:{stack:'system'}}})
  await assert.rejects(api.patchConfig(c,{'tun.stack':'mixed'}),/无法确认/);assert.equal(patches().length,0)
  responder=(_,init)=>init.method==='PATCH'?{status:204,text:''}:{body:{tun:{enable:true,stack:'system'}}}
  page(c);await flush();button(page(c),'Mixed').props.action();await flush();await flush()
  assert.match(text(page(c)),/未按预期生效/);unmount()
 })
 await test('failed final change after leaving is read back, warned and not replayed',async()=>{
  const c=device('leave');let release,allowed=false;const wait=new Promise(r=>release=r)
  calls.length=0;alerts.length=0
  responder=(_,init)=>{
   if(init.method!=='PATCH')return {body:{'allow-lan':allowed}}
   if(!JSON.parse(init.body)['allow-lan'])return {status:500}
   allowed=true;return {status:204,text:'',wait}
  }
  page(c);await flush();const toggle=()=>nodes(page(c),'Toggle')[0].props
  toggle().onChanged(true);await flush();toggle().onChanged(false);unmount();release();await flush();await flush()
  assert.equal(alerts.length,1);assert.match(alerts[0].title,/保存未确认/);assert.equal(calls.at(-1).init.method,'GET')
  const other=device('elsewhere');page(other);await flush();assert.doesNotMatch(text(page(other)),/上次离开/);unmount()
  page(c);await flush();assert.match(text(page(c)),/上次离开/);assert.equal(toggle().value,true);assert.equal(patches().length,2);unmount()
 })
 console.log(count+' kernel full review groups passed')
})().catch(error=>{console.error(error);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
