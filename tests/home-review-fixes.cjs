// Local mock only: use the same in-memory hooks, clock, networking and storage as run.cjs.
const fs = require('node:fs'), vm = require('node:vm')
const harness = fs.readFileSync(__dirname + '/run.cjs', 'utf8').split(';(async () => {')[0]
  .replace('Root, AppearanceRoot };', 'Root, AppearanceRoot, startOverviewSampling, WrtInterfacesPage, FrpPage };')
const checks = String.raw`
const details = load('router-details')
const device = id => ({ id, name:id, kind:'openwrt', url:'http://' + id + '.invalid', username:'root' })
const status = t => text(t.props.toolbar.principal.props.overlay.content).trim()
async function tick() {
  now += 1000
  for (const timer of [...intervals.values()]) await timer.fn()
  await flush()
}
;(async () => {
  await test('home suppresses only the first isolated timeout after a good frame', async () => {
    const active = device('warm'), props = { active, version:0, onSwitch(){} }
    let failure = ''
    api.loadOverview = async () => {
      if (failure) throw Error(failure)
      return { traffic:{up:1,down:2}, wrt:{uptime:10,cpus:[]} }
    }
    let stop = app.startOverviewSampling(active, true)
    const draw = (selected=true) => render(app.OverviewPage, {...props,selected})
    draw(); await flush()
    failure = '请求超时。'; await tick()
    assert.equal(status(draw()), '运行正常')
    draw(false); await flush(); await tick()
    const stale = draw()
    assert.equal(status(stale), '连接失败', 'first visible frame reports the second failure')
    assert.match(text(stale), /请求超时/)
    assert.equal(nodes(stale,home.HomeDashboard)[0].props.overview.traffic.down, 2)
    await flush(); await tick(); assert.equal(status(draw()), '连接失败')
    failure = ''; await tick(); assert.equal(status(draw()), '运行正常')
    failure = '请求超时'; await tick(); assert.equal(status(draw()), '运行正常')
    failure = '离线'; await tick(); assert.match(text(draw()), /离线/)
    failure = '请求超时'; await tick(); assert.equal(status(draw()), '连接失败')
    stop(); unmount()
    const cold = device('cold')
    stop = app.startOverviewSampling(cold, true); await flush()
    assert.equal(status(render(app.OverviewPage, {...props,active:cold})), '连接失败')
    stop(); unmount()
  })

  // Root owns this observer even after the last visible destination detaches.
  const release = details.observeDetailsPhase()
  for (const order of ['hide-first','inactive-first']) {
    await test('native lock resumes detail polling without onAppear: ' + order, async () => {
      const props = {active:device(order),version:0}
      let reads = 0
      api.loadWrtInterfaces = async () => [{name:'wan-' + (++reads),up:true}]
      const draw = () => render(app.WrtInterfacesPage,props)
      const view = draw(); await flush(); view.props.onAppear()
      assert.equal(reads,1); assert.equal(intervals.size,1)
      if (order === 'hide-first') { view.props.onDisappear(); now += 500; emitScene('inactive') }
      else { emitScene('inactive'); now += 700; view.props.onDisappear() }
      emitScene('background'); await flush()
      assert.equal(intervals.size,0); assert.equal(reads,1)
      now += 5000; emitScene('active'); await flush()
      assert.equal(reads,2); assert.equal(intervals.size,1); assert.match(text(draw()), /wan-2/)
      view.props.onAppear(); await flush(); assert.equal(reads,2)
      view.props.onDisappear(); now += 501; emitScene('inactive'); view.props.onDisappear()
      emitScene('active'); await flush()
      assert.equal(reads,2,'a previously pushed page remains hidden'); assert.equal(intervals.size,0)
      view.props.onAppear(); await flush(); assert.equal(reads,3)
      view.props.onDisappear(); unmount(); emitScene('inactive'); emitScene('active'); await flush()
      assert.equal(reads,3); assert.equal(intervals.size,0)
    })
  }
  await test('a newly displayed destination supersedes a recent navigation hide', async () => {
    const [parent,child] = render(() => [details.useDetailPage(),details.useDetailPage()], {})
    await flush(); parent.onAppear(); parent.onDisappear(); child.onAppear()
    now += 20; emitScene('inactive'); child.onDisappear(); emitScene('active')
    assert.equal(parent.visible,false); assert.equal(child.visible,true)
    child.onDisappear(); emitScene('inactive'); details.selectDetailsSource(device('switched')); emitScene('active')
    assert.equal(child.visible,false,'obsolete source is not revived')
    unmount()
  })
  await test('FRP controls regain confirmation after resume; pre-lock confirmation cannot write', async () => {
    const props = {active:device('frp')}
    let resolve, writes = 0
    api.loadFrp = async () => ({running:true,enabled:true,common:{},server:'',proxies:[]})
    api.frpAction = async () => { writes++ }
    const confirm = context.Dialog.confirm
    context.Dialog.confirm = () => new Promise(r => { resolve = r })
    const draw = () => render(app.FrpPage, props)
    draw(); await flush(); const view = draw()
    button(view,'重启').props.action(); await flush()
    emitScene('inactive'); view.props.onDisappear(); emitScene('active'); await flush()
    resolve(true); await flush(); assert.equal(writes,0)
    context.Dialog.confirm = confirm; context.confirmResult = false
    const before = confirms.length
    button(draw(),'重启').props.action(); await flush()
    assert.equal(confirms.length, before+1); assert.equal(writes,0)
    unmount()
  })
  release()
  await test('a real editor return after brief inactivity saves; a lock itself never saves', async () => {
    const initial = api.saveController({host:'edit.invalid',name:'old',port:80,https:false,username:'root',plugin:'nikki',auto:true,cport:9090},'','')
    let saves = 0
    const view = render(app.EditController,{initial,onDone(){saves++}}); await flush(); view.props.onAppear()
    nodes(view,'TextField')[0].props.onChanged('new')
    const first = view.props.onDisappear(); emitScene('inactive'); emitScene('active'); await first
    emitScene('inactive'); const second = view.props.onDisappear(); emitScene('active'); await second
    assert.equal(saves,0); assert.equal(api.getActive().name,'old')
    emitScene('inactive'); now += 150; emitScene('active'); now += 250
    await view.props.onDisappear()
    assert.equal(saves,1); assert.equal(api.getActive().name,'new')
    unmount()
  })
  assert.equal(sceneListeners.size,0); assert.equal(intervals.size,0); assert.equal(calls.length,0)
  console.log(count + ' home-review-fixes groups passed')
})().catch(error => { console.error(error); process.exitCode = 1 })
`
vm.runInNewContext(harness + checks, {require,__dirname,console,process}, {filename:__filename})
