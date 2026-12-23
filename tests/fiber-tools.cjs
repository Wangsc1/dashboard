// Real native view functions; substitute only inputs, hooks and IO. No remote access.
const fs=require('node:fs'),vm=require('node:vm')
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0]
vm.runInNewContext(harness+String.raw`
const logs=load('nikki-logs'),services=load('exit-services')
const source={name:'Fixture',id:'fiber',url:'http://fixture.invalid',kind:'openwrt',plugin:'nikki'}
const background=n=>n.props.modifiers?.steps.find(([name])=>name==='background')?.[1]
function orbit(tree){
 const hero=nodes(tree,'HStack').find(n=>background(n)?.type==='SVG')
 assert.ok(hero);assert.match(background(hero).props.code,/<linearGradient.*#153361.*#145ce2/)
 const art=nodes(hero,'SVG')[0].props.code
 assert.equal(art.match(/<ellipse /g).length,11);assert.ok(art.includes('rotate(-23)'))
 assert.doesNotMatch(art,/8\.8\.|Fixture|<image|<script/)
 return hero
}
;(async()=>{
 await test('More: source-specific quick actions, truthful status, diagnostics routes and system controls',async()=>{
  const draw=active=>render(pages.MorePage,{active,selected:false,onChanged(){}},true)
  for(const active of [source,{...source,plugin:'openclash'},null]){
   const tree=draw(active);await flush()
   if(active){const hero=orbit(tree);assert.ok(text(hero).includes(active===source?'Nikki':'OpenClash'));assert.doesNotMatch(text(hero),/运行中|运行正常|已运行/)}
   else assert.equal(nodes(tree,'SVG').length,0)
   const links=nodes(tree,'NavigationLink').map(n=>n.props.destination)
   assert.deepEqual(links.filter(n=>n.type===pages.ManagementPage).map(n=>n.props.kind),active===source?['profile','subscription','rule']:[])
   const group=nodes(tree,'VStack').find(n=>background(n)?.props.fill===home.CARD_BG&&nodes(n,'NavigationLink').some(x=>x.props.destination.type===pages.PhoneExitPage))
   assert.deepEqual(nodes(group,'NavigationLink').map(n=>n.props.destination.type),active?[pages.PhoneExitPage,logs.LogCenterPage,pages.DNSPage]:[pages.PhoneExitPage,logs.LogCenterPage])
   assert.equal(links.find(n=>n.type===logs.LogCenterPage).props.c,active)
   if(active)for(const label of ['升级核心','重启核心','重载配置','更新GEO','刷新 DNS 缓存','刷新 FakeIP 缓存'])assert.equal(button(tree,label).props.disabled,false)
  }
  unmount();assert.equal(calls.length,0)
 })
 await test('Exit: shared vector hero, dark score ring, four native categories, media/AI cards and privacy',async()=>{
  mockColorScheme='dark'
  let requests=0
  api.checkPhoneExit=async()=>{requests++;return {ip:'8.8.8.8',location:'Fixture City'}}
  services.inspectServices=async(group,signal,publish)=>{
   requests++;assert.equal(group,'all');assert.equal(signal.aborted,false)
   for(const service of services.EXIT_SERVICES)publish(service.id,{state:'可用',region:'JP',ip:'8.8.4.4',node:'NRT',purity:86,verdict:{tone:'good',text:'推荐使用'}})
  }
  context.WebViewController=class{
   async loadURL(){requests++;return true}
   async evaluateJavaScript(){return JSON.stringify({score:'86',done:true,ip:'8.8.8.8',rows:[['位置','Fixture City','']],ranks:[['站内排名','1']]})}
   dispose(){}
  }
  const draw=()=>render(pages.PhoneExitPage,{}),first=draw();await flush();assert.equal(requests,0)
  await first.props.onAppear();const tree=draw();assert.equal(tree.props.preferredColorScheme,'dark')
  assert.match(text(orbit(tree)),/IPv4.*当前出口.*8\.8\.x\.x.*Fixture City/)
  const [,report,media,ai]=nodes(tree,'VStack')[0].props.children
  const ring=nodes(report,'Text').find(n=>n.props.background?.type==='SVG')
  assert.equal(text(ring),'86');assert.match(ring.props.background.props.code,/#47d9a8.*A43 43 0 1 1/)
  const tabs=nodes(report,'Picker')[0];assert.equal(tabs.props.pickerStyle,'segmented')
  assert.deepEqual(nodes(tabs,'Text').map(text),['IP 信息','风险检测','BGP 拓扑','网络检测'])
  for(const [section,count] of [[media,6],[ai,4]]){
   const tiles=nodes(section,'VStack').filter(n=>background(n)?.props.cornerRadius===17)
   assert.equal(tiles.length,count)
   for(const tile of tiles){
    assert.equal(background(tile).props.fill,home.CARD_BG);assert.match(text(tile),/可用.*🇯🇵.*JP/)
    if(section===ai)assert.match(text(tile),/86 · 纯净.*综合判定.*推荐使用/)
    else assert.doesNotMatch(text(tile),/综合判定|纯净度/)
   }
  }
  assert.doesNotMatch(text(tree),/站内排名|8\.8\.8\.8|8\.8\.4\.4|NRT/)
  for(const tag of ['sec-risk','sec-bgp','sec-net','sec-info']){tabs.props.onChanged(tag);assert.equal(nodes(draw(),'Picker')[0].props.value,tag)}
  button(tree,'显示完整 IP').props.action();assert.match(text(orbit(draw())),/8\.8\.8\.8/)
  assert.equal(requests,3);assert.equal(calls.length,0);unmount()
 })
 console.log(count+' fiber tools UI groups passed (mock only)')
})().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>unmount())
`,{require,__dirname,console,process},{filename:__filename})
