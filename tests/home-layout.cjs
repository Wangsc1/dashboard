// Scoped official frame/layout contracts. This does NOT execute the iOS layout engine.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const deep=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b))
function mixedFrames(source){
  const ast=ts.createSourceFile('home-ui.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),bad=[]
  assert.equal(ast.parseDiagnostics.length,0)
  function inspect(n){
    let obj
    if(ts.isJsxAttribute(n)&&n.name.text==='frame'&&n.initializer&&ts.isJsxExpression(n.initializer))obj=n.initializer.expression
    if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='frame')obj=n.arguments[0]
    if(obj&&ts.isObjectLiteralExpression(obj)){
      const keys=obj.properties.map(p=>p.name?.getText(ast).replace(/["']/g,''))
      if(keys.some(k=>k==='width'||k==='height')&&keys.some(k=>/^(min|max|ideal)(Width|Height)$/.test(k??'')))bad.push(ast.getLineAndCharacterOfPosition(obj.pos).line+1)
    }
    ts.forEachChild(n,inspect)
  }
  inspect(ast);return bad
}
function slot(n,height){
  assert.equal(n.props.frame,undefined)
  deep(n.props.modifiers.steps,[['frame',{height}],['frame',{minWidth:0,maxWidth:'infinity'}]])
  assert.equal(n.props.fixedSize,undefined)
}
;(async()=>{
 await test('home-ui和Canvas槽AST: 无混合frame；固定高度/宽度，无原生逐帧timer',async()=>{
   const source=fs.readFileSync(path.join(root,'home-ui.tsx'),'utf8');deep(mixedFrames(source),[])
   deep(mixedFrames(fs.readFileSync(path.join(root,'plot-view.tsx'),'utf8')),[])
   for(const plotWidth of [undefined,329,140.5])for(const height of [96,66,76])for(const samples of [[],[2],[1,2],[NaN,Infinity],Array(60).fill(100)]){
     const forwarded=home.GridPlot({samples,tone:'#3485eb',plotHeight:height,running:true,plotWidth})
     assert.equal(forwarded.type,load('plot-view').InlineCanvasPlot)
     const out=render(forwarded.type,forwarded.props,true);await flush()
     deep(out.props.frame,plotWidth===undefined?{height}:{width:plotWidth,height})
     assert.equal(nodes(out,load('plot-view').MountedCanvasPlot).length,1)
     assert.equal(intervals.size,0)
   }unmount()
 })
 // Continuous geometry and native bridge lifecycle are exercised by native-plot.cjs and plot-host.cjs.
 await test('契约(非实机): 负载条 GeometryReader 外有单次固定24pt容器，空值保留灰底条',()=>{
   for(const f of [undefined,NaN,-1,0,0.001,1,2]){
     const c=home.LoadBars({fraction:f,tone:'#17965b'});assert.equal(c.type,'ZStack');deep(c.props.frame,{height:24});assert.equal(c.props.modifiers,undefined)
     const g=c.props.children[0];assert.equal(g.type,'GeometryReader');const row=g.props.children[0]({size:{width:100}});assert.equal(row.props.children.length,24)
     const known=f!==undefined&&Number.isFinite(f)&&f>=0,rects=nodes(row,'RoundedRectangle')
     assert.equal(rects.filter(r=>r.props.fill.opacity===0.12).length,24);assert.equal(rects.filter(r=>r.props.fill.opacity===undefined).length,known&&f>0?24:0)
     for(const r of rects)assert.ok(r.props.frame.height<=24&&r.props.frame.height>0&&r.props.frame.width>0)
   }
 })
 await test('CPU卡片翻转背面显示完整系统信息五项，正面显示型号与折线，双面等高同栈且右上角图标正确',()=>{
   const w={release:'ImmortalWrt 25.12.1',uptime:120,arch:'x86_64',kernel:'6.12.94',model:'Board',cpuModel:'Intel(R) Xeon(R) E-2286M CPU @ 2.40GHz',cpus:[{id:'cpu',usage:1},...Array.from({length:16},(_,i)=>({id:'cpu'+i,usage:i}))]}
   const front=home.CpuCard({w,history:[1,2],running:true,flipped:false})
   assert.equal(front.props.fixedHeight,home.CHART_CARD_HEIGHT)
   assert.equal(nodes(front,home.GridPlot)[0].props.surface,'transparent');assert.equal(nodes(front,home.GridPlot).length,1);assert.equal(nodes(front,home.CpuBreakdown).length,1);assert.ok(text(front).includes('Intel(R) Xeon(R) E-2286M'))
   assert.ok(nodes(front,'Image').some(i=>i.props.systemName==='arrowshape.turn.up.left'))
   const back=home.CpuCard({w,history:[1,2],running:false,flipped:true})
   assert.equal(back.props.fixedHeight,home.CHART_CARD_HEIGHT)
   assert.equal(nodes(back,home.GridPlot)[0].props.running,false)
   const sys=home.CpuSystemCard(nodes(back,home.CpuSystemCard)[0].props)
   assert.ok(nodes(sys,'Image').some(i=>i.props.systemName==='arrowshape.turn.up.left'))
   assert.ok(text(sys).includes('ImmortalWrt 25.12.1'));assert.ok(text(sys).includes('16'));assert.ok(text(sys).includes('6.12.94'))
 })
 await test('CPU 和速度正反面共用外框尺寸；设备概览与天数无占位',()=>{
   const overview={traffic:{up:20,down:40},wrt:{uptime:864000}},histories=metrics.newHistory()
   for(const hidden of [[],['up'],['down']])for(const flipped of [true,false]){
     const dashboard=home.HomeDashboard({overview,histories,running:true,cpuFlipped:flipped,layout:{...pref.DEFAULTS.homeLayout,hidden}})
     assert.equal(dashboard.props.children.length,4);assert.doesNotMatch(text(dashboard),/已运行|设备概览/);assert.ok(!nodes(dashboard,'Image').some(n=>n.props.systemName==='clock'))
     const cpu=home.CpuCard(nodes(dashboard,home.CpuCard)[0].props),speed=home.TrafficPanel(nodes(dashboard,home.TrafficPanel)[0].props)
     assert.equal(text(nodes(cpu,'Text')[0]),'CPU');assert.equal(text(speed.props.children[0]).trim(),'速度');assert.equal(speed.props.children[0].props.children[0].type,home.HomeBadge)
     assert.equal(speed.props.spacing+speed.props.children[0].props.padding.bottom,7)
     assert.equal(speed.props.spacing,3);assert.equal(nodes(speed,home.GridPlot)[0].props.plotHeight,74)
     const a=home.HomeCard(cpu.props).props.modifiers.steps,b=speed.props.modifiers.steps
     deep(a.slice(0,3),b.slice(0,3));assert.equal(a[1][1].height+2*a[2][1],home.CHART_CARD_HEIGHT)
     const system=home.CpuSystemCard(nodes(cpu,home.CpuSystemCard)[0].props);assert.ok(text(system).includes('时间'));assert.equal(system.props.frame.maxHeight,a[1][1].height)
   }
 })
 await test('契约(非实机): RAM条不用GeometryReader，24根等宽柔性条、单一固定24pt行高、2pt间距',()=>{
   for(const fraction of [undefined,0,0.001,0.5,1,2,NaN])for(const [name,build] of [['ram',()=>home.CapacityBars({fraction,tone:'blue'})]]){
     const row=build();assert.equal(row.type,'HStack');assert.equal(row.props.spacing,2);deep(row.props.frame,{minWidth:0,maxWidth:'infinity',minHeight:24,maxHeight:24});assert.equal(row.props.children.length,24)
     assert.equal(nodes(row,'GeometryReader').length,0)
     for(const cell of row.props.children){const f=name==='ram'?cell.props.frame:cell.props.frame;deep(f,{minWidth:0,maxWidth:'infinity',minHeight:24,maxHeight:24})}
     for(const shape of nodes(row,'RoundedRectangle')){const f=shape.props.frame;assert.equal(f.width,undefined);assert.equal(f.height,undefined);assert.ok(f.minHeight<=24&&f.maxHeight===f.minHeight);assert.ok(f.minHeight>=0)}
   }
   for(const width of [25,43,144,336])for(const fraction of [undefined,0,0.001,0.5,1,2]){
     const geometry=home.DiskCapacityBar({used:fraction===undefined?undefined:fraction*100,size:100});assert.equal(geometry.type,'GeometryReader');slot(geometry,10)
     const contents=geometry.props.children[0]({size:{width,height:10}});assert.equal(contents.props.frame.height,10);assert.equal(contents.props.frame.width,width)
   }
 })
 await test('契约(非实机): CPU三项为左侧紧凑组22pt间距，无等分frame，总占用独立靠右',()=>{
   const b=home.CpuBreakdown({cpu:{id:'cpu',usage:1,system:1,user:1,steal:1},running:false}),[group,spacer,total]=b.props.children
   assert.equal(group.props.spacing,22);assert.equal(group.props.frame,undefined);assert.equal(group.props.children.length,3);assert.equal(spacer.type,'Spacer');assert.equal(total.props.alignment,'lastTextBaseline')
   for(const col of group.props.children){assert.equal(col.props.frame,undefined);assert.equal(col.props.alignment,'leading')}
   assert.equal(nodes(home.CpuCard({w:{cpus:[{id:'cpu'}]},history:[],running:false}),home.CpuBreakdown).length,1)
 })
 await test('RAM/负载完整路径:有限内容行决定等高背景；header/28pt槽/footer为顺序兄弟，不靠padding猜高度',()=>{
   for(const w of [undefined,{memTotal:16*1024**3,memFree:15*1024**3,load:[0.09,0.06,0.02],cpus:[{id:'cpu0'}]}]){
     const row=home.HomeDashboard({overview:w?{wrt:w,traffic:{}}:null,histories:metrics.newHistory(),running:false,cpuFlipped:false,onToggleCpu(){}}).props.children[2]
     assert.equal(row.props.fixedSize,undefined);assert.equal(row.props.frame,undefined);assert.equal(row.props.alignment,'top')
     const bg=row.props.background;assert.equal(bg.type,'HStack');assert.equal(bg.props.children.length,2);assert.equal(bg.props.spacing,row.props.spacing)
     for(const shape of bg.props.children){assert.equal(shape.type,'RoundedRectangle');deep(shape.props.frame,{minWidth:0,maxWidth:'infinity'});deep(shape.props.fill,home.CARD_BG);assert.equal(shape.props.cornerRadius,21)}
     for(const cardNode of row.props.children){
       const card=cardNode.type(cardNode.props),content=card.type(card.props)
       assert.equal(content.type,'VStack');assert.equal(content.props.spacing,8);assert.equal(content.props.fixedSize,undefined)
       deep(content.props.modifiers.steps,[['frame',{minWidth:0,maxWidth:'infinity',alignment:'leading'}],['padding',13]])
       const [header,bars,footer]=content.props.children;assert.equal(header.type,'HStack');assert.equal(footer.type,'HStack')
       const readers=bars.type===home.CapacityBars?[home.CapacityBars(bars.props)]:nodes(bars,home.LoadBars).map(n=>home.LoadBars(n.props))
       assert.ok(readers.length===1||readers.length===3);readers.forEach(n=>{if(bars.type===home.CapacityBars){assert.equal(n.type,'HStack');deep(n.props.frame,{minWidth:0,maxWidth:'infinity',minHeight:24,maxHeight:24})}else{assert.equal(n.type,'ZStack');deep(n.props.frame,{height:24})}})
       assert.equal(content.props.spacing,8) // >=8pt gap below the fixed 24pt row
       // A finite 24pt sibling plus stack spacing separates chart and footer.
       // Text remains intrinsic/unclipped; native Dynamic Type bounds need device verification.
       for(const value of nodes(footer,home.MetricFooterValue))assert.ok(nodes(home.MetricFooterValue(value.props),'Text').every(t=>t.props.lineLimit===undefined))
     }
   }
 })
 await test('换位或隐藏后：流量曲线跟随原方向，单列全宽、资源底板与列数一致，不保留空行',()=>{
   const histories={...metrics.newHistory(),up:[10,20],down:[30,40]}
   const overview={traffic:{up:20,down:40},upTotal:200,downTotal:400,connCount:123}
   for(const traffic of [[],['up'],['down'],['up','down']])for(const resources of [[],['load'],['ram'],['ram','load']]){
     const layout={...pref.DEFAULTS.homeLayout,reversed:['traffic','resources'],hidden:[...traffic,...resources]}
     const tree=home.HomeDashboard({overview,histories,running:true,layout})
     assert.equal(tree.props.children.length,2+Number(traffic.length<2)+Number(resources.length<2))
     assert.equal(nodes(tree,home.HomeConnectionsCard)[0].props.count,123)
     const plots=nodes(tree,home.TrafficCard)
     deep(plots.map(n=>n.props.direction),['down','up'].filter(id=>!traffic.includes(id)))
     if(plots.length){
       const panel=nodes(tree,home.TrafficPanel)[0],grid=nodes(render(home.TrafficPanel,panel.props,true),home.GridPlot)[0].props
       for(const n of plots)assert.equal(n.props.rate,overview.traffic[n.props.direction])
       assert.equal(grid.samples,histories[plots[0].props.direction]);assert.equal(grid.running,true)
       assert.equal(grid.secondary,plots.length===2?histories.up:undefined);assert.equal(grid.plotWidth,undefined)
     }
     const row=tree.props.children.find(n=>n.props.key==='resources')
     assert.equal(row?.props.background.props.children.length??0,2-resources.length)
     deep(row?.props.children.map(n=>n.props.key)??[],['load','ram'].filter(id=>!resources.includes(id)))
   }
 })
 console.log(count+' home layout contract groups passed; no native pixel/crash claim')
})().catch(e=>{console.error(e);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
