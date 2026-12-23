const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
const c={id:'review-config',name:'Review',kind:'clash',url:'https://demo.invalid'}
const draw=()=>render(ui.KernelConfigPage,{c}),ipv6=()=>nodes(draw(),'Toggle').find(n=>n.props.title==='IPv6').props
const gate=()=>{let release;const wait=new Promise(r=>release=r);return {wait,release}}
;(async()=>{
 await test('配置旧请求不能覆盖已保存的开关，迟到的旧读不能覆盖新读',async()=>{
  const g=gate();responder=()=>({body:{ipv6:false,port:8900}});draw();await flush()
  responder=(_u,init)=>init.method==='PATCH'?{}:{body:{ipv6:false,port:8900},wait:g.wait}
  draw().props.onAppear();await flush();ipv6().onChanged(true);await flush();assert.equal(ipv6().value,true)
  g.release();await flush();assert.equal(ipv6().value,true)
  const h=gate();responder=()=>({body:{ipv6:false},wait:h.wait});draw().props.onAppear();await flush()
  responder=()=>({body:{ipv6:true}});draw().props.onAppear();await flush();h.release();await flush();assert.equal(ipv6().value,true);unmount()
 })
 await test('缓存首屏编辑后字段不再提供，不发送失效配置',async()=>{
  responder=()=>({body:{ipv6:true}});await api.loadConfig(c)
  const g=gate();responder=()=>({body:{port:8000},wait:g.wait});calls.length=0;draw();await flush();ipv6().onChanged(false)
  g.release();await flush();assert.equal(calls.filter(x=>x.init.method==='PATCH').length,0);assert.ok(text(draw()).includes('未写入'));unmount()
 })
 await test('连续编辑请求头不丢值；拒绝重复键和无效字符',async()=>{
  let field;function visit(x){if(x?.type?.name==='HeaderFields')field=x;else x?.props?.children?.forEach(visit)}visit(draw());unmount()
  const drawHeader=()=>render(field.type,field.props);nodes(drawHeader(),'Toggle')[0].props.onChanged(true);await flush();const inputs=nodes(drawHeader(),'TextField')
  inputs[0].props.onChanged('X-Sample');inputs[1].props.onChanged('demo');assert.equal(pref.customHeaders(c,'kernel')['X-Sample'],undefined);button(drawHeader(),'应用请求头').props.action();assert.equal(pref.customHeaders(c,'kernel')['X-Sample'],'demo')
  assert.throws(()=>pref.saveHeaders(c,'kernel','{"x-sample":"demo","X-Sample":"new"}'));assert.throws(()=>pref.parseHeaders(JSON.stringify({'X-Field':'bad\x00'})))
  assert.equal(pref.customHeaders(c,'kernel')['X-Sample'],'demo');unmount()
 })
 await test('日志异常不能改变业务请求结果，读取抛错不把原有记录覆盖为空',async()=>{
  const key='dashboard_logs_v140';store.set(key,[null,{at:1e28}]);assert.doesNotThrow(()=>pref.recordEvent('config',true));assert.ok(pref.exportLogs().includes('内核配置更新成功'))
  const saved=JSON.stringify(store.get(key)),{get,set}=context.Storage
  try{
   context.Storage.get=k=>{if(k===key)throw Error('storage error');return get(k)}
   responder=()=>({body:{}});await api.patchConfig(c,{ipv6:true});assert.equal(JSON.stringify(store.get(key)),saved)
   context.Storage.get=get;context.Storage.set=(k,v)=>{if(k===key)throw Error('quota error');return set(k,v)}
   await api.patchConfig(c,{ipv6:false});assert.equal(JSON.stringify(store.get(key)),saved)
  }finally{context.Storage.get=get;context.Storage.set=set}
 })
 await test('图片缓存损坏索引不得删除其他项，持久化失败保留内存图',async()=>{
  const key='dashboard_image_index_v140',guard='unrelated-key';store.set(guard,'demo')
  store.set(key,[...Array(100).fill(guard),null,{}]);responder=()=>({contentType:'image/png',data:'img'})
  const url='https://icons.invalid/one';assert.ok(await pref.cachedIcon(url));assert.equal(store.get(guard),'demo');assert.equal(store.get(key).length,1)
  store.set(key,[null,guard,...store.get(key)]);assert.equal(pref.clearImageCache(),1);assert.equal(store.get(guard),'demo')
  const get=context.Storage.get
  try{context.Storage.get=k=>{if(k===key)throw Error('bad index');return get(k)};assert.ok(await pref.cachedIcon(url))}finally{context.Storage.get=get}
 })
 await test('最大日志条数保存失败时滑块回滚；隐藏搜索后不再隐式筛选',async()=>{
  const props={value:500,min:100,max:2000,step:100,title:'最大记录条数',onChanged:()=>false}
  const tree=render(ui.Range,props,true);await flush();const track=nodes(tree,'GeometryReader')[0].props.children[0]({size:{width:328}})
  track.props.onDragGesture.onEnded({translation:{width:100,height:0}});assert.ok(text(render(ui.Range,props)).includes('500'));unmount()
  pref.clearLogs();pref.recordEvent('start',true);const logs=()=>render(ui.LogsPage,{})
  button(logs().props.toolbar.topBarTrailing,'搜索日志').props.action();nodes(logs(),'TextField')[0].props.onChanged('no match')
  assert.ok(!text(logs()).includes('脚本启动'));button(logs().props.toolbar.topBarTrailing,'隐藏搜索').props.action();assert.ok(text(logs()).includes('脚本启动'));unmount()
 })
 console.log(count+' settings review groups passed')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>unmount())
`,{require,__dirname,console,process},{filename:__filename})
