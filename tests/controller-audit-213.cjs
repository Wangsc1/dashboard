const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const make=(diff={})=>api.saveController({host:'router.invalid',port:80,https:false,username:'root',plugin:'nikki',name:'router',auto:false,cport:9090,...diff},'demo','secret')
const device=id=>({id,name:id,kind:'clash',url:'https://'+id+'.invalid'})
const draw=c=>render(ui.KernelConfigPage,{c})
const find=(c,type,title)=>nodes(draw(c),type).find(x=>x.props.title===title).props
const gate=()=>{let release;const wait=new Promise(r=>release=r);return {wait,release}}
;(async()=>{
 await test('A1 full addresses synchronize with the controls, reject ambiguity before login',async()=>{
   assert.equal(make({host:'https://a.invalid:8443/cgi-bin/luci'}).url,'https://a.invalid:8443')
   assert.equal(make({host:'https://[2001:db8::1]:9443'}).url,'https://[2001:db8::1]:9443')
   assert.equal(make({host:'192.0.2.1:8080'}).url,'http://192.0.2.1:8080')
   for(const host of ['https://a.invalid:65536','https://user@a.invalid','ftp://a.invalid','https://::1','[bad]:8443','x.invalid:abc'])assert.throws(()=>make({host}))
   const renderEdit=()=>render(app.EditController,{onDone(){}})
   nodes(renderEdit(),'TextField').find(t=>t.props.title==='地址').props.onChanged('https://c.invalid:8443/')
   assert.equal(nodes(renderEdit(),'TextField').find(t=>t.props.title==='端口').props.value,'8443');assert.equal(nodes(renderEdit(),'Toggle')[0].props.value,true)
   assert.equal(calls.length,0);unmount()
 })
 await test('A2 LuCI and core transport are independent, manual and discovered TLS never retry HTTP',async()=>{
   for(const auto of [true,false]){
     calls.length=0;const c=make({auto,chttps:true})
     responder=(url,init)=>url.endsWith('/ubus')?{body:{result:[0,JSON.parse(init.body).params[1]==='session'?{ubus_rpc_session:'mocksid'}:{values:{api_listen:'0.0.0.0:9090',api_secret:'demo'}}]}}:{throw:'tls error'}
     await assert.rejects(api.loadConfig(c));assert.deepEqual(calls.filter(x=>x.url.endsWith('/configs')).map(x=>x.url),['https://router.invalid:9090/configs'])
     responder=()=>({body:{}});await api.openCoreLogs(c,new context.AbortController().signal);assert.match(calls.at(-1).url,/^https:/)
   }
   assert.equal((await api.resolveClash(make({https:true,port:443}))).url,'http://router.invalid:9090')
 })
 await test('A3 no silent legacy sharing, channels and endpoint identity are isolated; editing is local until apply',async()=>{
   secrets.set('dashboard_headers_v140','{"X-Old":"legacy"}');const a=make(),b=make({host:'other.invalid'})
   assert.equal(pref.customHeaders(a,'luci')['X-Old'],undefined);assert.equal(pref.customHeaders(a,'kernel')['X-Old'],undefined)
   let x;function search(n){if(n?.type?.name==='HeaderFields'&&n.props.channel==='kernel')x=n;else n?.props?.children?.forEach(search)}search(draw(a));unmount()
   const view=()=>render(x.type,x.props);button(view(),'导入旧版请求头到草稿').props.action();assert.equal(pref.customHeaders(a,'kernel')['X-Old'],undefined)
   button(view(),'应用请求头').props.action();assert.equal(pref.customHeaders(a,'kernel')['X-Old'],'legacy');unmount()
   pref.saveHeaders(a,'luci','{"X-Router":"only-luci"}');calls.length=0
   responder=url=>url.endsWith('/ubus')?{body:{result:[0,{ubus_rpc_session:'mocksid'}]}}:{body:{}}
   await api.loadConfig(a);await api.loadConfig(b);await api.loadWrtInterfaces(a).catch(()=>{})
   const [one,two,three]=calls.map(x=>x.init.headers)
   assert.equal(one['X-Old'],'legacy');assert.equal(one['X-Router'],undefined);assert.equal(two['X-Old'],undefined);assert.equal(three['X-Old'],undefined);assert.equal(three['X-Router'],'only-luci')
   assert.equal(pref.customHeaders({...a,url:b.url},'kernel')['X-Old'],undefined)
   assert.ok(!JSON.stringify([...store]).includes('only-luci'));api.removeController(a.id);assert.equal(pref.customHeaders(a,'luci')['X-Router'],undefined)
 })
 await test('A4 never issue old queued changes under new headers',async()=>{
   const c=device('queue'),g=gate();calls.length=0;alerts.length=0
   responder=(_,o)=>o.method==='PATCH'?{status:204,text:'',wait:g.wait}:{body:{ipv6:false,'allow-lan':false}}
   pref.saveHeaders(c,'kernel','{"X-Scope":"A"}');draw(c);await flush();find(c,'Toggle','IPv6').onChanged(true);await flush()
   find(c,'Toggle','允许局域网连接').onChanged(true);pref.saveHeaders(c,'kernel','{"X-Scope":"B"}');g.release();await flush();draw(c);await flush()
   assert.deepEqual(calls.filter(x=>x.init.method==='PATCH').map(x=>x.init.headers['X-Scope']),['A']);assert.equal(calls.at(-1).init.headers['X-Scope'],'B');assert.ok(alerts.length);unmount()
 })
 await test('A6 same submit and blur never retry a lost response; reconcile once by GET',async()=>{
   for(const accepted of [true,false]){
     const c=device('submit-'+accepted);calls.length=0;let sent=false
     responder=(_,o)=>{if(o.method==='PATCH'){sent=true;return {throw:'timeout'}}return {body:{'bind-address':sent&&accepted?'127.0.0.1':'*'}}}
     draw(c);await flush();const f=find(c,'TextField','绑定地址');f.onChanged('127.0.0.1');f.onSubmit();f.onBlur();await flush();f.onBlur();await flush()
     assert.deepEqual(calls.map(x=>x.init.method),['GET','PATCH','GET']);assert.equal(text(draw(c)).includes('未确认'),!accepted);unmount()
   }
 })
 await test('A7 toggle mismatches, missing values and verified values are distinguished in UI and logs',async()=>{
   for(const actual of [true,false,undefined]){
     const c=device('switch-'+actual);calls.length=0;pref.clearLogs();let sent=false
     responder=(_,o)=>{if(o.method==='PATCH'){sent=true;return {status:204,text:''}}return {body:{tun:{enable:sent?actual:false,stack:'system'}}}}
     draw(c);await flush();find(c,'Toggle','TUN 模式').onChanged(true);await flush();assert.equal(text(draw(c)).includes('未按预期'),actual!==true)
     assert.equal(pref.getLogs().some(x=>x.title==='内核配置更新成功'),actual===true);unmount()
   }
 })
 await test('A8 no signed query URLs in persisted group metadata',async()=>{
   const c=device('snap');responder=url=>url.endsWith('/proxies')&&!url.includes('/providers/')?{body:{proxies:{GLOBAL:{all:['group'],now:'group',type:'Selector'},group:{all:['node'],now:'node',type:'Selector',icon:'https://icon.invalid/i?token=sample',testUrl:'https://test.invalid/t?token=sample'},node:{type:'Socks5'}}}}:url.endsWith('/configs')?{body:{mode:'rule'}}:{body:{providers:{}}}
   pages.prefetchProxies(c);await flush();const x=store.get('dashboard_proxy_snapshot_v1');assert.equal(x.groups[0].name,'group');assert.ok(!JSON.stringify(x).includes('token=sample'))
 })
 await test('A5 cold process retains current labels, rejects old credential and header snapshots',async()=>{
   const a=make();const oldKey=model.sourceKey(a);model.saveClientLabel(a,'192.0.2.1','label-A')
   const b=api.saveController(a,'new-pass','new-secret');assert.notEqual(model.sourceKey(b),oldKey);assert.equal(model.clientLabels(b)['192.0.2.1'],undefined)
   model.saveClientLabel(b,'192.0.2.1','label-B');cache.clear();const cold=load('dashboard-model');assert.equal(cold.clientLabels(b)['192.0.2.1'],'label-B')
   store.set('dashboard_rules_snapshot_v1',{key:cold.sourceKey(b),rules:[{type:'DOMAIN',payload:'prior.invalid',proxy:'DIRECT'}]})
   load('preferences').saveHeaders(b,'kernel','{"X-Scope":"NEW"}');const newKey=cold.sourceKey(b);cache.clear();assert.equal(load('dashboard-model').sourceKey(b),newKey)
   assert.ok(!text(render(load('dashboard-pages').RulesPage,{active:b,version:0},true)).includes('prior.invalid'));assert.ok(!JSON.stringify([...store]).includes('new-pass'));unmount()
 })
 console.log(count+' controller audit groups passed')
})().catch(err=>{console.error(err);process.exitCode=1})
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
