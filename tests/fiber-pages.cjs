// Exercise native component trees and action closures, with in-process IO only.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
const checks=String.raw`
const device=id=>({id,kind:'clash',name:'Mock',url:'http://'+id+'.invalid'})
const find=(tree,kind,key)=>nodes(tree,kind).find(x=>x.props.key===key)
const press=(tree,label)=>button(tree,label).props.action()
const sample=values=>values.map(delay=>({delay,secret:'NEVER'}))
;(async()=>{
 await test('节点曲线与延迟共用真实提供者、嵌套节点和最新探测源；超时分段，拒绝无有效线段的历史',async()=>{
  const c=device('fiber-history'),name='🇯🇵 真实节点'
  pref.savePreferences({nestedDelay:true,delayGreen:100,delayRed:300})
  const proxies={
   G:{all:[name,'alias','one','broken','many'],type:'Selector',now:name},
   alias:{all:[name],type:'Selector',now:name},
   one:{history:sample([7])},broken:{history:sample([11,0,13,'20',44])},many:{history:sample(Array.from({length:100},(_,i)=>i+1))}
  }
  const providers={A:{vehicleType:'HTTP',proxies:[{name,type:'Snell',history:[{delay:14},{delay:44,time:'2025-01-01T00:00:00Z'}],extra:{'https://secret.invalid':{history:[...sample([22,29,0,31]),{delay:148,time:'2026-01-01T00:00:00Z'}]}}}]}}
  responder=url=>({body:url.endsWith('/providers/proxies')?{providers}:{proxies}})
  const groups=await api.loadGroups(c),g=groups.find(g=>g.name==='G')
  assert.equal(calls.length,2);assert.equal(g.delays[name],148);assert.equal(g.testTargets[name].provider,'A')
  assert.deepEqual(clone(g.delayHistory[name]),[22,29,0,31,148]);assert.deepEqual(clone(g.delayHistory.alias),clone(g.delayHistory[name]))
  assert.equal(groups.find(g=>g.name==='alias').delayHistory[name],g.delayHistory[name]);assert.equal(g.delayHistory.one,undefined);assert.equal(g.delayHistory.broken,undefined)
  assert.deepEqual(clone(g.delayHistory.many),[91,92,93,94,95,96,97,98,99,100]);assert.doesNotMatch(JSON.stringify(g),/secret|NEVER/)
  const props={c,g,expanded:true,scheme:'dark',autoTest:false,onChanged(){}}
  let t=render(pages.GroupSection,props,true);await flush();const selected=find(t,'Button',name)
  assert.equal(nodes(t,'SVG').length,3);assert.equal(nodes(selected,'Image')[0].props.systemName,'checkmark.circle.fill')
  const bg=nodes(selected,'VStack')[0].props.background.props
  assert.equal(bg.cornerRadius,18);assert.equal(bg.stroke.shapeStyle.dark,'#72a7ff');assert.ok(bg.stroke.strokeStyle.lineWidth>=1)
  const spark=nodes(selected,'SVG')[0].props.code
  assert.match(spark,/stroke="#ffb369"/);assert.doesNotMatch(spark,/NaN|Infinity|NEVER|secret/)
  const path=spark.match(/<path d="([^"]+)" stroke=/)[1];assert.equal((path.match(/M/g)||[]).length,2);assert.equal((path.match(/C/g)||[]).length,2)
  t=render(pages.GroupSection,{...props,scheme:'light'});assert.match(nodes(find(t,'Button',name),'SVG')[0].props.code,/stroke="#ce6709"/)
  assert.equal(calls.length,2);unmount()
 })
 await test('分组和搜索只切换展示；内存历史不写入快照；节点重排、隐藏和分页均有界',async()=>{
  const c=device('fiber-chips'),p={active:c,version:0},proxies={}
  for(const name of ['Group1','Group2','Group3','Group4'])proxies[name]={type:'Selector',now:'N',all:['N']}
  proxies.N={type:'Snell',history:sample([10,25])}
  responder=url=>({body:url.endsWith('/providers/proxies')?{providers:{}}:{proxies}})
  const page=()=>render(pages.ProxiesPage,p);page();await flush();const before=calls.length
  const sections=()=>nodes(page(),pages.GroupSection),focus=()=>sections().filter(g=>g.props.focused).map(g=>g.props.g.name)
  assert.deepEqual(focus(),['Group1']);assert.ok(sections()[0].props.g.delayHistory.N);assert.ok(!JSON.stringify(store.get('dashboard_proxy_snapshot_v1')).includes('delayHistory'))
  press(page(),'Group2');assert.deepEqual(focus(),['Group2']);find(page(),'Button','Group4').props.action();assert.deepEqual(focus(),['Group4'])
  press(page(),'搜索节点与策略组');nodes(page(),'TextField')[0].props.onChanged('group1');assert.equal(sections().length,1);press(page(),'取消');assert.deepEqual(focus(),['Group4']);unmount()
  let reads=0
  const all=Array.from({length:4000},(_,i)=>'n'+i),delays=Object.fromEntries(all.map((n,i)=>[n,4000-i]))
  const delayHistory=new Proxy({},{get(){reads++;return [1,2,3]}})
  const props={c,g:{all,delays,delayHistory,now:all[0],name:'Large',type:'Selector'},autoTest:false,onChanged(){}}
  assert.equal(render(pages.GroupSection,{...props,focused:false},true),null);await flush();assert.equal(reads,0)
  const group=()=>render(pages.GroupSection,{...props,focused:true});group();await flush();reads=0;let t=group()
  assert.equal(reads,40);assert.equal(nodes(t,'SVG').length,40)
  const rows=nodes(t,'HStack').filter(r=>r.props.alignment==='top'&&nodes(r,'SVG').length)
  assert.equal(rows.length,20);assert.ok(rows.every(r=>nodes(r,'SVG').length===2))
  press(t,'延迟排序');t=group();assert.equal(pref.getPreferences().nodeSort,'delay');assert.ok(find(t,'Button','n3999'));assert.ok(!find(t,'Button','n0'))
  press(t,'加载更多');assert.equal(nodes(group(),'SVG').length,80);assert.equal(calls.length,before);unmount()
 })
 await test('规则彩色策略与真实启用统计；未知保持只读，筛选保留原始序号',async()=>{
  const p={active:device('fiber-rules'),version:0},rules=[{type:'Domain',payload:'first.invalid',proxy:'DIRECT',index:9,extra:{disabled:false}},{type:'RuleSet',payload:'video',proxy:'流媒体',index:3,extra:{disabled:true}},{type:'Match',payload:'',proxy:'AI 服务'}]
  responder=u=>({body:u.endsWith('/rules')&&!u.includes('/providers/')?{rules}:{providers:{}}})
  const page=()=>render(pages.RulesPage,p);page();await flush();let t=page();const before=calls.length
  assert.match(text(t),/已启用 1 \/ 3 · 未知 1/);assert.equal(nodes(t,'Toggle').length,2);assert.equal(nodes(t,'Divider').length,2)
  const badge=label=>nodes(t,'Text').find(n=>text(n)===label).props
  assert.equal(badge('DIRECT').foregroundStyle.light,'#07875e');assert.equal(badge('流媒体').foregroundStyle.dark,'#b19aff');assert.equal(badge('AI 服务').foregroundStyle.light,'#1263ea')
  press(t,'已禁用');t=page();assert.match(text(t),/#2/);assert.doesNotMatch(text(t),/#1|#3/);assert.equal(nodes(t,'Toggle')[0].props.value,false)
  press(t,'已启用');t=page();assert.match(text(t),/#1/);assert.doesNotMatch(text(t),/#2|#3/);press(t,'全部');assert.match(text(page()),/其他请求/)
  assert.equal(calls.length,before);unmount()
 })
 await test('拓扑保留完整多跳策略、真实设备标签与单节点未知策略；进入详情暂停采样',async()=>{
  const active=device('fiber-path'),p={active,version:0};model.saveClientLabel(active,'192.0.2.1','Phone')
  const row=(id,host,chains)=>({id,metadata:{host,sourceIP:'192.0.2.1',network:'tcp'},chains,upload:20,download:42})
  responder=()=>({body:{connections:[row('a','dest.invalid',['Tokyo','Nested','Policy']),row('b','dest.invalid',['Tokyo','Nested','Policy']),row('c','other.invalid',['DIRECT'])]}})
  const page=()=>render(pages.ConnectionsPage,p);page();await flush();let t=page();const before=calls.length
  assert.ok(text(t).includes('连接快照'));assert.equal(nodes(t,'Divider').length,2);assert.equal(nodes(t,'VStack').filter(n=>n.props.contextMenu).length,3)
  press(t,'拓扑');t=page();assert.match(text(t),/分流路径\s+2 条/)
  const bucket=button(t,'展开连接分组 dest.invalid');assert.match(text(bucket),/来源 Phone · 192\.0\.2\.1\s+策略 Policy › Nested\s+节点 Tokyo/)
  assert.match(text(button(t,'展开连接分组 other.invalid')),/策略 —\s+节点 DIRECT/)
  bucket.props.action();t=page();assert.equal(nodes(t,'Button').filter(b=>b.props.accessibilityLabel==='查看连接详情').length,2)
  press(t,'查看连接详情');t=page();assert.ok(t.props.navigationDestination.isPresented);assert.equal(intervals.size,0);assert.equal(calls.length,before);unmount()
 })
 console.log(count+' fiber UI checks passed (mock IO).')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>unmount())
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process},{filename:__filename})
