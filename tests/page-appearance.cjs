const fs=require('node:fs'),vm=require('node:vm')
const internal=['WrtInterfacesPage','WrtLeasesPage','DockerPage','ImagePage','ContainerPage','DockerSettingsPage','FrpPage','FrpCommonPage','FrpProxyPage','SoftwarePage','HelpPage','HomeLayoutPage','WrtPanelPage']
const harness=fs.readFileSync(__dirname+'/run.cjs','utf8').split(';(async () => {')[0].replace('Root, AppearanceRoot };','Root, AppearanceRoot, '+internal.join(',')+' };')
const checks=String.raw`
const c={id:'theme',name:'Test',kind:'openwrt',url:'http://router.invalid',plugin:'nikki'}
const props={active:c,c,version:0,onSwitch(){},onDone(){},onChanged(){},done(){},onOpenMore(){},onDisconnect(){},name:'Example',panel:'system',title:'System',
 x:{id:'example',name:'example',tags:[],containers:[],host:'example.invalid',up:0,down:0,src:'',dst:'',chains:[],chain:'DIRECT',start:now},
 info:{common:{addr:'',port:'',tls:false,token:''}},base:{rules:[],subscriptions:[],files:[]},value:null,file:{key:'local:x.yaml',filename:'x.yaml'}}
const logs=load('nikki-logs')
const roots=[app.OverviewPage,pages.ProxiesPage,pages.RulesPage,pages.ConnectionsPage,pages.MorePage]
const children=[...internal.map(k=>app[k]),app.EditController,app.SettingsPage,pages.ProxyNodeDetailPage,pages.ConnectionDetailPage,pages.PhoneExitPage,pages.DNSPage,pages.NikkiManagementPage,pages.NikkiSubscriptionEditor,pages.NikkiRuleEditor,pages.NikkiRuleSort,pages.NikkiFileEditor,ui.KernelConfigPage,ui.LogsPage,logs.LogCenterPage,logs.NikkiLogPage,logs.LiveLogsPage]
assert.equal(new Set(children).size,29)
const same=(a,b)=>assert.deepEqual(clone(a),clone(b))
const variants=[...roots,...children].flatMap(page=>{
  if(page===logs.NikkiLogPage)return ['app','core','debug'].map(kind=>[page,{kind}])
  if(page===pages.NikkiManagementPage)return ['profile','subscription','rule'].map(kind=>[page,{kind}])
  if(page===app.WrtPanelPage)return ['overview','routes','system','startup','mounts','wireless'].map(panel=>[page,{panel,title:panel}])
  return [[page,{}]]
})
function checkContent(scroll,style,mode){
  const body=scroll.props.children[0],steps=body.props.modifiers.steps
  same(steps.map(step=>step[0]),['padding','frame','background'])
  const pad=steps[0][1],frame=steps[1][1],fill=steps[2][1]
  assert.equal(pad.horizontal,16);assert.equal(pad.bottom,20);assert.equal(pad.vertical,undefined);assert.ok(pad.top>0)
  same(frame,{minWidth:0,maxWidth:'infinity'});assert.equal(typeof fill==='string'?fill:fill[mode],style)
  assert.equal(scroll.props.ignoresSafeArea,undefined);assert.equal(scroll.props.safeAreaInset?.bottom,undefined)
}
for(const [theme,system] of [['light','dark'],['dark','light'],['system','dark'],['system','light']]){
  const mode=theme==='system'?system:theme
  mockColorScheme=system;pref.savePreferences({theme})
  const root=render(app.Root,{},true)
  for(const tab of nodes(root,'Tab')){
    root.props.selection.setValue(tab.props.value)
    const view=render(app.Root,{}),base=tab.props.value==='home'?home.OVERVIEW_BG:home.HOME_BG
    same(view.props.background.props.fill,base);same(tab.props.children[0].props.background,base)
    same(tab.props.children[0].props.toolbarBackgroundVisibility,{visibility:'hidden',bars:['tabBar']});assert.equal(tab.props.children[0].props.tabBarVisibility,undefined)
    for(const node of [view,tab,tab.props.children[0]])assert.equal(node.props.ignoresSafeArea,undefined)
    same(view.props.background.props.ignoresSafeArea,{regions:'container',edges:'vertical'})
  }
  const seen=new Set()
  for(const [page,extra] of variants){
    seen.add(page.name)
    const editor=page===pages.NikkiFileEditor,isHome=page===app.OverviewPage
    const t=render(page,{...props,...extra},true),p=t.props,style=editor?'systemBackground':isHome?home.OVERVIEW_BG[mode]:'systemGroupedBackground'
    const bars=editor?['navigationBar']:['navigationBar','tabBar']
    assert.ok(p.navigationTitle,page.name);same(p.toolbarBackground,{style,bars:['navigationBar']});same(p.toolbarColorScheme,{colorScheme:mode,bars});same(p.toolbarBackgroundVisibility,{visibility:'visible',bars:['navigationBar']})
    assert.equal(p.safeAreaInset?.bottom,undefined);assert.equal(p.safeAreaPadding,undefined)
    if(editor)same(p.ignoresSafeArea,{regions:'container',edges:'bottom'})
    else assert.equal(p.ignoresSafeArea,undefined,page.name)
    if(page===pages.MorePage){
      const list=t.props.children[0],last=list.props.children.at(-1)
      assert.equal(list.type,'LazyVStack')
      const choices=nodes(last.props.children.at(-1),ui.Choice)
      assert.deepEqual(choices.map(n=>n.props.title),['外观模式','默认打开界面'])
    }
    if(!isHome)assert.equal(p.background,style,page.name)
    if(editor){assert.equal(p.tabBarVisibility,'hidden');assert.equal(p.safeAreaInset,undefined);continue}
    const inset=p.safeAreaInset.top,surface=inset.content.props.background.props
    assert.equal(inset.spacing,0);assert.equal(surface.fill,style);same(surface.ignoresSafeArea,{regions:'container',edges:'top'})
    assert.equal(p.tabBarVisibility,undefined)
    const steps=p.modifiers.steps
    same(steps.map(s=>s[0]),['background']);const layer=steps[0][1]
    assert.equal(layer.type,'RoundedRectangle');assert.equal(layer.props.fill,style);assert.equal(layer.props.cornerRadius,0)
    same(layer.props.ignoresSafeArea,{regions:'container',edges:'bottom'})
    if(t.type==='Form')assert.equal(p.scrollContentBackground,'hidden')
    else checkContent(isHome?nodes(t,'ScrollView')[0]:t,style,mode)
    if(isHome){
      const empty=render(page,{...props,active:null},true)
      checkContent(empty,style,mode)
    }
  }
  assert.equal(seen.size,34);console.log(theme+'/'+system+': '+seen.size+' pages, '+(variants.length+1)+' cases')
  unmount();assert.equal(calls.length,0)
}
console.log('5 tabs and 29 destinations × 4 appearance combinations passed (mock render only)')
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process,internal},{filename:__filename})
