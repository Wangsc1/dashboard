// Dynamic multi-cycle detail interpolation, not native bridge/FPS measurement.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
scripting.useState=function(v){const slots=hooks,i=hookIndex++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]}
function instance(fn){const state={hooks:[],cleanups:new Map()};return {async draw(props){
 const saved={hooks,cleanups,effects,hookIndex};hooks=state.hooks;cleanups=state.cleanups;effects=[];hookIndex=0
 let out=fn(props);await flush();hookIndex=0;effects=[];out=fn(props);await flush()
 hooks=saved.hooks;cleanups=saved.cleanups;effects=saved.effects;hookIndex=saved.hookIndex;return out
},close(){for(const c of state.cleanups.values())c();state.cleanups.clear()}}}
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<0.00001,msg+': '+a+' vs '+b)
;(async()=>{
 // Geometry is covered by native-plot.cjs; the shared component contract by plot-host.cjs.
 await test('通用MetricNumber逐采样显示，无补间timer',async()=>{
  const number=instance(home.MetricNumber)
  for(const running of [true,false])for(const [value,unit,digits] of [[0,'%',1],[87.5,'%',1],[599,' MB',0],[15.5,' GB',1],[undefined,'',0]]){
   const out=await number.draw({value,unit,digits,running});assert.equal(text(out),(value===undefined?'--':value.toFixed(digits))+unit);assert.equal(intervals.size,0)
  }number.close()
 })
 await test('上传/下载速率逐采样显示真实格式化值，不产生16ms数字timer；曲线样本/开关不变',async()=>{
  for(const heading of ['上传','下载']){
   const plot=instance(home.GridPlot);let history=[10,20]
   for(const [rate,expected] of [[undefined,'--'],[0,'0.0 B/s'],[31,'31.0 B/s'],[1024,'1.0 KB/s'],[123456,'121 KB/s'],[3*1024**2,'3.0 MB/s'],[7*1024,'7.0 KB/s']]){
    history=[...history,rate??0]
    const direction=heading==='上传'?'up':'down',props={direction,rate}
    const card=home.TrafficCard(props),panel=render(home.TrafficPanel,{directions:[direction],histories:{[direction]:history},running:true},true),g=nodes(panel,home.GridPlot)[0]
    const displayed=tree=>text(tree).trim().slice(heading.length).trim()
    assert.equal(g.props.running,true);assert.equal(g.props.samples,history)
    now+=1000;assert.equal(displayed(card),expected)
    assert.equal([...intervals.values()].filter(t=>t.ms===16).length,0)
    const curve=await plot.draw(g.props);assert.equal(curve.type,load('plot-view').InlineCanvasPlot)
    for(let i=0;i<5;i++){now+=50;for(const t of [...intervals.values()])t.fn();assert.equal(displayed(home.TrafficCard(props)),expected)}
   }
   plot.close();assert.equal(intervals.size,0)
  }
 })
 console.log(count+' multi-cycle CPU continuity groups passed; no device smoothness claim')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
