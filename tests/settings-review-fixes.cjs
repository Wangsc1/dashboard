const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
const device=id=>({id,name:id,kind:'clash',url:'https://'+id+'.invalid'})
const gate=()=>{let release;const wait=new Promise(resolve=>release=resolve);return {wait,release}}
const page=c=>render(ui.KernelConfigPage,{c})
const toggle=c=>nodes(page(c),'Toggle').find(x=>x.props.title==='允许局域网连接').props
const patches=()=>calls.filter(x=>x.init.method==='PATCH').map(x=>JSON.parse(x.init.body))
;(async()=>{
 await test('快速开关并返回：只收尾已提交操作；重进先等队列，旧回调无效',async()=>{
  const c=device('kernel'),first=gate();calls.length=0;let allowed=false
  responder=(_,init)=>{
   if(init.method!=='PATCH')return {body:{'allow-lan':allowed,port:80}}
   allowed=JSON.parse(init.body)['allow-lan'];return {status:204,text:'',wait:allowed?first.wait:undefined}
  }
  page(c);await flush();const old=toggle(c);old.onChanged(true);await flush();toggle(c).onChanged(false)
  nodes(page(c),'TextField').find(t=>t.props.title==='HTTP 端口').props.onChanged('1234')
  unmount();old.onChanged(true);page(c);await flush();assert.equal(calls.length,2)
  first.release();await flush();await flush();assert.deepEqual(patches(),[{'allow-lan':true},{'allow-lan':false}]);assert.equal(allowed,false);assert.equal(toggle(c).value,false);unmount()
 })
 await test('首帧缓存读取中提交后返回；首读失败或切换来源不能写旧数据',async()=>{
  for(const mode of ['switch','fail','ok']){
   const c=device('cached-'+mode);responder=()=>({body:{'allow-lan':false}});await api.loadConfig(c)
   const first=gate();calls.length=0;responder=(_,init)=>init.method==='PATCH'?{status:204,text:''}:{status:mode==='fail'?500:200,body:{'allow-lan':false},responseWait:first.wait}
   page(c);await flush();toggle(c).onChanged(true);if(mode==='switch'){page(device('other'));await flush()}unmount();first.release();await flush();await flush()
   assert.equal(patches().length,mode==='ok'?1:0,mode)
  }
 })
 await test('首次写入结果不明，仍须落实用户第二次明确关闭的要求',async()=>{
  const c=device('uncertain'),first=gate();calls.length=0
  responder=(_,init)=>init.method!=='PATCH'?{body:{'allow-lan':false}}:patches().length===1?{responseWait:first.wait,throw:'timeout'}:{status:204,text:''}
  page(c);await flush();toggle(c).onChanged(true);await flush();toggle(c).onChanged(false);unmount();first.release();await flush();await flush()
  assert.deepEqual(patches(),[{'allow-lan':true},{'allow-lan':false}])
 })
 await test('控制器日志只在响应验证后确认，含错误状态码但不保存响应内容',async()=>{
  const c=device('log'),apiLogs=()=>pref.getLogs().filter(x=>x.title.startsWith('控制器 API'))
  for(const reply of [{status:200,text:'<html>private-login</html>'},{body:{success:false}},{body:{message:'private-data'}},{status:401},{throw:'private-timeout'},{status:200,body:[]}] ){
   pref.clearLogs();responder=()=>reply;await assert.rejects(api.patchConfig(c,{ipv6:false}));const logs=apiLogs()
   assert.equal(logs.length,1);assert.equal(logs[0].level,'error');assert.equal(logs[0].count,1);assert.ok(logs[0].detail.includes('PATCH · configs'))
   if(!reply.throw)assert.ok(logs[0].detail.includes('HTTP '+(reply.status||200)))
   assert.ok(!pref.exportLogs().includes('private'));assert.ok(pref.getLogs().every(x=>x.level==='error'))
  }
  for(const reply of [{status:204,text:''},{status:200,body:{}}]){
   pref.clearLogs();responder=()=>reply;await api.patchConfig(c,{ipv6:true});assert.equal(apiLogs().length,1);assert.equal(apiLogs()[0].level,'success')
  }
  pref.clearLogs();responder=()=>({body:{mode:'rule'}});await api.loadConfig(c);assert.equal(apiLogs().length,0)
  pref.savePreferences({detailedAPI:true});await api.loadConfig(c);assert.equal(apiLogs().length,1);pref.clearLogs()
  responder=()=>({status:200,text:'bad'});await assert.rejects(api.loadConfig(c));assert.equal(apiLogs()[0].level,'error')
 })
 await test('核心操作和 DNS 返回 200 但未通过专用契约也只有失败日志',async()=>{
  const c=device('core')
  for(const action of [()=>api.queryDNS(c,'example.test','A'),()=>api.coreAction(c,'upgrade'),()=>api.coreAction(c,'geo')]){
   pref.clearLogs();responder=()=>({body:{}});await assert.rejects(action);const logs=pref.getLogs();assert.equal(logs.length,1);assert.equal(logs[0].level,'error')
  }
  pref.clearLogs();responder=()=>({body:{status:'ok'}});await api.coreAction(c,'upgrade');assert.equal(pref.getLogs()[0].level,'success')
 })
 console.log(count+' settings review groups passed')
})().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>unmount())
`,{require,__dirname,console,process},{filename:__filename})
