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
for(const [theme,system] of [['light','dark'],['dark','light'],['system','dark'],['system','light']]){
  const mode=theme==='system'?system:theme
  mockColorScheme=system;pref.savePreferences({theme})
  const root=render(app.Root,{},true)
  for(const tab of nodes(root,'Tab')){
    root.props.selection.setValue(tab.props.value)
    const view=render(app.Root,{}),base=tab.props.value==='home'?home.OVERVIEW_BG:home.HOME_BG
    same(view.props.background.props.fill,base);same(tab.props.children[0].props.background,base)
    same(tab.props.children[0].props.toolbarBackgroundVisibility,{visibility:'hidden',bars:['tabBar']});assert.equal(tab.props.children[0].props.tabBarVisibility,undefined)
    same(view.props.background.props.ignoresSafeArea,{regions:'container',edges:'vertical'})
  }
  for(const page of [...roots,...children]){
    const editor=page===pages.NikkiFileEditor,isHome=page===app.OverviewPage
    const kind=page===logs.NikkiLogPage?'core':'profile'
    const t=render(page,{...props,kind},true),p=t.props,style=editor?'systemBackground':isHome?home.OVERVIEW_BG[mode]:'systemGroupedBackground'
    const bars=editor?['navigationBar']:['navigationBar','tabBar']
    assert.ok(p.navigationTitle,page.name);same(p.toolbarBackground,{style,bars:['navigationBar']});same(p.toolbarColorScheme,{colorScheme:mode,bars});same(p.toolbarBackgroundVisibility,{visibility:'visible',bars:['navigationBar']})
    same(p.ignoresSafeArea,{regions:'container',edges:'bottom'});assert.equal(p.safeAreaInset?.bottom,undefined)
    if(!isHome)assert.equal(p.background,style,page.name)
    if(editor){assert.equal(p.tabBarVisibility,'hidden');assert.equal(p.safeAreaInset,undefined);continue}
    const inset=p.safeAreaInset.top,surface=inset.content.props.background.props
    assert.equal(inset.spacing,0);assert.equal(surface.fill,style);same(surface.ignoresSafeArea,{regions:'container',edges:'top'})
    assert.equal(p.tabBarVisibility,undefined)
    if(t.type==='ScrollView'||isHome){
      const scroll=isHome?nodes(t,'ScrollView')[0]:t
      const pad=scroll.props.children[0].props.padding
      assert.equal(typeof pad,'object',page.name);assert.equal(pad.bottom??pad.vertical??0,0,page.name);assert.ok(pad.top>0)
    }
    if(isHome){
      const empty=render(page,{...props,active:null},true)
      same(empty.props.ignoresSafeArea,{regions:'container',edges:'bottom'});assert.equal(empty.props.children[0].props.padding.bottom,undefined)
    }
  }
  unmount();assert.equal(calls.length,0)
}
console.log('5 tabs and 29 destinations × 4 appearance combinations passed (mock render only)')
`
vm.runInNewContext(harness+checks,{require,__dirname,console,process,internal},{filename:__filename})
