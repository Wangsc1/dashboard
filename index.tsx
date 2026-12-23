import { LuCIEntry, LuCIGroup, loadLuCIMenu } from "./luci-menu"
import { detailReads, readDetail, useDetailPage, useRouterDetail, peekDetail, prefetchRouterDetails, detailWrite, observeDetailsPhase, selectDetailsSource } from "./router-details"
import { OVERVIEW_BG, pageBars, scrollSurface, HOME_BG, CARD_BG, CARD_STROKE, HomeBadge, HomeCard, HomeDashboard, IconBadge, StatusPill, MiniPill, BentoStat, UsageBar, tintSurface } from "./home-ui"
import { newHistory, appendHistory, OverviewHistory } from "./openwrt-metrics"
import { rootToolbar } from "./root-toolbar"
import { prefetchMoreVersions, prefetchProxies, prefetchRules, prefetchConnections, splitHostPort, ProxiesPage, ConnectionsPage, RulesPage, MorePage as DashboardMorePage } from "./dashboard-pages"
import {
  AppEvents, Button, Divider, Form, HStack, ProgressView, Navigation, NavigationLink, NavigationStack, Picker, Script, Section, SecureField, Spacer,
  Image, RoundedRectangle, Circle, ScrollView, Text, ZStack, modifiers, TextField, Toggle, VStack, TabView, Tab, useObservable, useEffect, useState, useMemo,
} from "scripting"
import {
  VERSION, Controller, Overview, Plugin, PLUGINS, listControllers, routerAddress, saveController, removeController, getActive, setActive, getSecret, getClashSecret,
  loadOverview, overviewSource, resetOverviewSampling, loadClashOverview, WrtPanel, loadWrtPanel,
  UciSaveError, DockerContainer, FrpInfo, FrpProxy, DockerSettings, upgradablePkgs, filterPkgs, pkgUpdateLists, pkgInstall, pkgRemove, pkgUpgrade, Pkg, loadContainerDetail, dockerContainerOp, DockerContainerDetail, dockerImageRemove, DockerImage, dockerAction, frpAction, saveFrpCommon, saveFrpProxy, deleteFrpProxy, saveDockerSettings, saveContainerPolicy, fmtUptime, sanitizeErrorText, onControllerRemoved,
} from "./api"

import { confirmed, sourceKey, SceneVisibility } from "./dashboard-model"
import { DOCKER_PNG_BASE64 } from "./docker-icon"
import { requestPlotKick } from "./plot-view"
import { panelRowBackground, PanelSettingsSections, usePageColorScheme, usePreferences } from "./settings-ui"
import { getPreferences, savePreferences, subscribeHeaders, DEFAULTS, HomeCardId, HomeLayout, HomeRow, homeRowCards, controllerHealth, recordEvent } from "./preferences"

const msg = (e: any) => sanitizeErrorText(e, "未知错误")

function NoController({ onDone, isHomeSelected }: { onDone?: () => void; isHomeSelected?: () => boolean }) {
  return <HomeCard>
    <VStack spacing={14} padding={{ vertical: 20 }} frame={{ maxWidth: "infinity", alignment: "center" }}>
      <IconBadge icon="server.rack" color="systemBlue" size={50} />
      <VStack spacing={5} alignment="center">
        <Text font={17} fontWeight="semibold" foregroundStyle="label">尚未添加路由器</Text>
        <Text font={13} foregroundStyle="secondaryLabel" multilineTextAlignment="center">添加 OpenWrt LuCI 连接信息后即可实时查看硬件监控、代理与连接状态。</Text>
      </VStack>
      <NavigationLink destination={<EditController onDone={onDone ?? (() => {})} isHomeSelected={isHomeSelected} />}>
        <HStack spacing={6} padding={{ horizontal: 18, vertical: 10 }} background={<RoundedRectangle cornerRadius={12} fill={tintSurface("systemBlue", 0.13, 0.24)} stroke={CARD_STROKE} />}>
          <Image systemName="plus" font={13} fontWeight="semibold" foregroundStyle="systemBlue" />
          <Text font={14.5} fontWeight="semibold" foregroundStyle="systemBlue">添加 OpenWrt</Text>
        </HStack>
      </NavigationLink>
    </VStack>
  </HomeCard>
}

const MAIN_FG = { light: "#41434B", dark: "#CFD0D7" }

function useForeground() {
  const [foreground, setForeground] = useState(true)
  useEffect(() => {
    let alive = true
    const changed = (phase: "active" | "inactive" | "background") => {
      if (alive) setForeground(phase === "active")
    }
    AppEvents.scenePhase.addListener(changed)
    return () => { alive = false; AppEvents.scenePhase.removeListener(changed) }
  }, [])
  return foreground
}

// Root collects real foreground history before a lazy native home tab mounts.
interface OverviewFrame { overview: Overview; histories: OverviewHistory; lastUptime?: number }
// Process-local display snapshots survive lazy native tab unmounts. Source keys
// include authentication identity; neither samples nor history are persisted.
const overviewPrime = new Map<string, OverviewFrame>()
const overviewErrors = new Map<string,string>()
const overviewSourcesById = new Map<string, Set<string>>()
onControllerRemoved(id => {
  for (const src of overviewSourcesById.get(id) ?? []) { overviewPrime.delete(src); overviewErrors.delete(src) }
  overviewSourcesById.delete(id)
})
const overviewPrimeListeners = new Set<(source:string,frame?:OverviewFrame,error?:string)=>void>()
function saveOverviewFrame(source: string, o: Overview, baseline: boolean): OverviewFrame {
  const previous = overviewPrime.get(source), old = previous?.overview.wrt
  const uptime = o.wrt?.uptime, lastUptime = previous?.lastUptime
  const reboot = uptime !== undefined && lastUptime !== undefined && uptime < lastUptime
  const h = !reboot && previous ? previous.histories : newHistory()
  const cpus = o.wrt?.cpus ?? []
  const sameBoot = !!(old && o.wrt && !reboot)
  const keepCpu = baseline && sameBoot && cpus.length > 0 && cpus.length === old!.cpus?.length && cpus.every((c,i)=>c.usage===undefined && c.id===old!.cpus?.[i]?.id)
  const overview = keepCpu ? {...o,wrt:{...o.wrt!,cpu:old!.cpu,cpus:old!.cpus}} : o
  const histories = appendHistory(h,o.traffic.down,o.traffic.up,cpus.filter(c=>c.id==="cpu"))
  // A rebase measures counters, not CPU/rates. Retain the old drawing without
  // adding held values or artificial zero points; real new samples append later.
  if (baseline || reboot) { histories.up=h.up; histories.down=h.down }
  if (keepCpu) histories.cpu=h.cpu
  histories.connections=typeof o.connCount==="number"&&Number.isFinite(o.connCount)&&o.connCount>=0
    ? [...(h.connections??[]),o.connCount].slice(-16) : []
  const frame = {overview,histories,lastUptime:uptime??lastUptime}
  overviewPrime.set(source,frame)
  return frame
}
// One foreground sampling owner, independent of the selected native tab.
// A request must finish before another starts; delayed responses never create a
// catch-up burst or a near-zero CPU delta. Pauses invalidate unfinished samples.
function startOverviewSampling(active: Controller, foreground: boolean): () => void {
  let source = overviewSource(active)
  let tracked = overviewSourcesById.get(active.id); if (!tracked) { tracked = new Set(); overviewSourcesById.set(active.id, tracked) } tracked.add(source)
  let disposed = false, running = false, busy = false, baseline = true
  let eligibleAt = -Infinity, lastEnd = -Infinity, timer: ReturnType<typeof setInterval> | undefined
  let generation = 0
  const publish = (frame?: OverviewFrame, error?: string) => {
    for (const fn of overviewPrimeListeners) fn(source, frame, error)
  }
  const refresh = async () => {
    const startedAt=Date.now()
    // A wall-clock correction must not leave the deadline hours in the future.
    if (disposed || !running || busy || (startedAt >= lastEnd && startedAt < eligibleAt) || overviewSource(active) !== source) return
    busy = true
    const epoch = generation, wasBaseline=baseline
    try {
      const o = await loadOverview(active)
      if (disposed || !running || epoch !== generation || overviewSource(active) !== source) return
      const frame = saveOverviewFrame(source, o, baseline)
      baseline = false
      overviewErrors.delete(source)
      publish(frame, "")
    } catch (e) {
      if (!disposed && running && epoch === generation && overviewSource(active) === source) {
        const reason = msg(e)
        // An empty entry marks the first missed sample after a good frame.
        // Only a successful sample clears it, even across a tab/scene change.
        const quiet = overviewPrime.has(source) && !overviewErrors.has(source) && /^请求超时[。.!！]?$/.test(reason.trim())
        const error = quiet ? "" : reason
        overviewErrors.set(source, error)
        publish(undefined, error)
      }
    } finally {
      busy = false
      // Subtract read time instead of adding a full second to every request.
      // Baselines (including pause/rebase) keep one full measurement interval;
      // steady samples retain >=500ms after completion, never catch-up bursts.
      lastEnd=Date.now()
      const delay=wasBaseline||epoch!==generation?1000:Math.max(500,1000-Math.max(0,lastEnd-startedAt))
      eligibleAt=lastEnd+delay
      if (!disposed && running) {
        if (timer !== undefined) clearInterval(timer)
        timer = setInterval(refresh, delay)
      }
    }
  }
  const pause = () => {
    running = false; generation++; baseline = true;
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
    resetOverviewSampling(active, source)
  }
  const resume = () => {
    if (disposed || running) return
    running = true; eligibleAt = -Infinity;
    void refresh()
    timer = setInterval(refresh, 1000)
  }
  const phaseChanged = (phase: "active" | "inactive" | "background") => {
    if (phase === "active") resume(); else pause()
  }
  const unsubscribe = subscribeHeaders(() => {
    const next = overviewSource(active)
    if (disposed || source === next) return
    const restart = running
    pause(); source = next; tracked.add(source)
    resetOverviewSampling(active, source)
    if (restart) { running = true; eligibleAt = -Infinity; timer = setInterval(refresh, 1000) }
  })
  AppEvents.scenePhase.addListener(phaseChanged)
  resetOverviewSampling(active, source)
  if (foreground) resume()
  return () => { disposed = true; unsubscribe(); pause(); AppEvents.scenePhase.removeListener(phaseChanged) }
}
function OverviewPage({ active, version, onSwitch, onClose, onOpenConnections, onOpenMore, selected = true, isHomeSelected }: { active: Controller | null; version: number; onSwitch: () => void; onClose?: () => void; onOpenConnections?: () => void; onOpenMore: () => void; selected?: boolean; isHomeSelected?: () => boolean }) {
  const [ov, setOv] = useState<Overview | null>(() => (active ? overviewPrime.get(overviewSource(active))?.overview ?? null : null))
  const [err, setErr] = useState("")
  const [histories, setHistories] = useState(() => (active ? overviewPrime.get(overviewSource(active))?.histories : undefined) ?? newHistory())
  const [sampleSource,setSampleSource]=useState(() => (active ? overviewSource(active) : ""))
  const [cpuFlipped,setCpuFlipped]=useState(false)
  const [, refreshHeaders] = useState(0)
  useEffect(() => subscribeHeaders(() => refreshHeaders(n => n + 1)), [])
  const source=active?overviewSource(active):""
  const all = useMemo(() => listControllers(), [active?.id, version])
  // Retain the navigation owner while pausing work behind pushed settings pages.
  const [visible, setVisible] = useState(true)
  const [sceneVisibility] = useState(() => ({ model: new SceneVisibility(), selected }))
  sceneVisibility.selected = selected
  useEffect(() => {
    // Lock/background can deliver onDisappear without a return onAppear. Restore
    // only such scene-caused hides; pushed pages/tab changes keep their gates.
    const changed = (phase: "active" | "inactive" | "background") => { if (sceneVisibility.model.scene(phase === "active", Date.now()) && sceneVisibility.selected) setVisible(true) }
    AppEvents.scenePhase.addListener(changed)
    return () => AppEvents.scenePhase.removeListener(changed)
  }, [])
  const hideHome = () => { if (sceneVisibility.model.disappear(Date.now())) setVisible(false) }
  const showHome = () => { sceneVisibility.model.appear(); setVisible(true); requestPlotKick("appear") }
  const foreground = useForeground()
  const showCharts = foreground && selected && visible
  useEffect(() => { const frame=overviewPrime.get(source);setHistories(frame?.histories??newHistory());setOv(frame?.overview??null);setErr(overviewErrors.get(source)??"");setSampleSource(source);setCpuFlipped(false) }, [source])
  // Hidden tabs keep no live UI subscription. On return consume the latest full
  // snapshot, including real samples collected while another tab was selected.
  useEffect(()=>{
    if (!showCharts) return
    const receive=(key:string,frame?:OverviewFrame,error?:string)=>{
      if(key!==source)return
      if(frame){setOv(frame.overview);setHistories(frame.histories);setSampleSource(key)}
      setErr(error??"")
    }
    overviewPrimeListeners.add(receive)
    receive(source,overviewPrime.get(source),overviewErrors.get(source))
    return()=>{overviewPrimeListeners.delete(receive)}
  },[source,showCharts])
  useEffect(()=>{if(selected){setVisible(true);requestPlotKick("selected")}else setCpuFlipped(false)},[selected])
  const currentFrame=showCharts?overviewPrime.get(source):undefined
  const shownOv=currentFrame?.overview??(sampleSource===source?ov:null)
  const shownHistory=currentFrame?.histories??(sampleSource===source?histories:newHistory())
  const toggleCpu=useMemo(()=>()=>setCpuFlipped(v=>!v),[])
  const scheme = usePageColorScheme()
  const appearance = useMemo(() => ({
    ...pageBars(scheme, OVERVIEW_BG[scheme]),
    background: <RoundedRectangle cornerRadius={0} fill={OVERVIEW_BG} ignoresSafeArea={{regions:"container",edges:"vertical"}}/>,
  }), [scheme])
  const { homeLayout } = usePreferences(["homeLayout"])
  // A retained plot interpolates from its last painted points. A different
  // controller must start with its own geometry, even when both caches are warm.
  const homeContent = useMemo(() => <HomeDashboard overview={shownOv} scheme={scheme} key={source} histories={shownHistory} running={showCharts&&visible}
    cpuFlipped={sampleSource===source && cpuFlipped} onToggleCpu={toggleCpu} onOpenConnections={onOpenConnections} layout={homeLayout}/>,
    [scheme, shownOv, source, shownHistory, showCharts&&visible, sampleSource, cpuFlipped, toggleCpu, onOpenConnections, homeLayout])
  const currentError = showCharts || sampleSource!==source ? overviewErrors.get(source) ?? "" : err
  const shownError = active && active.kind !== "openwrt" ? "主页仅支持 OpenWrt 路由器数据，请在设置添加 OpenWrt" : currentError
  const statusText = shownError ? "连接失败" : shownOv ? "运行正常" : "连接中", statusColor = shownError ? "systemRed" : shownOv ? "systemGreen" : "systemOrange"
  const toolbar = useMemo(() => ({ ...rootToolbar("home", onClose, <NavigationLink destination={<SettingsPage active={active} onChanged={onSwitch} isHomeSelected={isHomeSelected} onOpenMore={onOpenMore} />}><Image systemName="ellipsis.circle" /></NavigationLink>),
    // Status is an overlay: only the single title participates in toolbar layout,
    // so adding the subtitle does not lift the title above other tabs' baseline.
    principal: <Text font={17} fontWeight="semibold" overlay={{alignment:"bottom",content:
      <HStack spacing={4} offset={{x:0,y:14}}><Circle fill={statusColor} frame={{ width: 5, height: 5 }} /><Text font={11} foregroundStyle={statusColor}>{statusText}</Text></HStack>
    }}>{active?.name||"OpenWrt 状态"}</Text> }), [active, onSwitch, onClose, statusText, statusColor, isHomeSelected, onOpenMore])
  if (!active) return <ScrollView {...appearance} navigationTitle="dashboard" navigationBarTitleDisplayMode="inline" toolbar={toolbar} onAppear={showHome} onDisappear={hideHome}><VStack spacing={14} modifiers={scrollSurface(20,OVERVIEW_BG)}><NoController onDone={onSwitch} isHomeSelected={isHomeSelected} /></VStack></ScrollView>
  return <VStack {...appearance} spacing={0} navigationTitle={active.name} navigationBarTitleDisplayMode="inline" toolbar={toolbar} onAppear={showHome} onDisappear={hideHome}>
    <ScrollView background={OVERVIEW_BG}>
      <VStack spacing={14} modifiers={scrollSurface(12,OVERVIEW_BG)}>
        {all.length>1?<HomeCard><HStack spacing={8}><HomeBadge icon="server.rack" color="#3485eb"/><Picker title="当前路由器" pickerStyle="menu" value={active.id} onChanged={(v:string)=>{
          try { setActive(v) } catch { void Dialog.alert({message:"切换控制器失败，请检查本地存储后重试"}); return }
          onSwitch()
        }}>{all.map(c=><Text key={c.id} tag={c.id}>{c.name}</Text>)}</Picker></HStack></HomeCard>:null}
        {shownError?<HomeCard><HStack spacing={10}><IconBadge icon="exclamationmark.triangle.fill" color="systemRed" size={26}/><Text font={12.5} foregroundStyle="systemRed" frame={{maxWidth:"infinity",alignment:"leading"}}>{shownError}</Text></HStack></HomeCard>:null}
        {homeContent}
      </VStack>
    </ScrollView>
  </VStack>
}

function ifaceMeta(name: string, up: boolean): { icon: string; color: string } {
  if (!up) return { icon: "wifi.slash", color: "systemRed" }
  const n = name.toLowerCase()
  if (n.includes("wan") || n.includes("pppoe")) return { icon: "globe", color: "systemBlue" }
  if (n.includes("lan") || n.includes("br")) return { icon: "network", color: "systemGreen" }
  if (n.includes("wg") || n.includes("tun") || n.includes("vpn") || n.includes("tailscale")) return { icon: "shield.lefthalf.filled", color: "systemPurple" }
  if (n.includes("docker")) return { icon: "shippingbox", color: "systemTeal" }
  return { icon: "cable.connector", color: "systemIndigo" }
}
function deviceMeta(host: string): { icon: string; color: string } {
  const h = (host || "").toLowerCase()
  if (/iphone|phone|pixel|xiaomi|huawei|oppo|vivo|oneplus|redmi/.test(h)) return { icon: "iphone", color: "systemBlue" }
  if (/ipad|tablet|pad/.test(h)) return { icon: "ipad", color: "systemIndigo" }
  if (/mac|mbp|imac|air|book/.test(h)) return { icon: "laptopcomputer", color: "systemPurple" }
  if (/tv|appletv|box|atv|homepod/.test(h)) return { icon: "appletv", color: "systemOrange" }
  if (/nas|server|openwrt|router|ap|switch|synology/.test(h)) return { icon: "server.rack", color: "systemTeal" }
  return { icon: "desktopcomputer", color: "systemGreen" }
}
function ActionTile({ title, icon, color, disabled = false, action }: { title: string; icon: string; color: string; disabled?: boolean; action: () => void }) {
  return <Button buttonStyle="plain" accessibilityLabel={title} frame={{ maxWidth: "infinity" }} disabled={disabled} action={action}>
    <VStack spacing={6} modifiers={modifiers().padding({ vertical: 10 }).frame({ minWidth: 0, maxWidth: "infinity", alignment: "center" }).background(<RoundedRectangle cornerRadius={13} fill={tintSurface(color, 0.10, 0.20)} stroke={CARD_STROKE} />)}>
      <Image systemName={icon} font={16} fontWeight="semibold" foregroundStyle={color as any} />
      <Text font={12} fontWeight="medium" foregroundStyle="label" lineLimit={1}>{title}</Text>
    </VStack>
  </Button>
}
function SpecRow({ icon, color, title, value }: { icon: string; color: string; title: string; value: string }) {
  return <HStack spacing={10} padding={{ vertical: 1 }}>
    <IconBadge icon={icon} color={color} size={24} />
    <Text font={14.5} foregroundStyle="label">{title}</Text>
    <Spacer />
    <Text font={13.5} foregroundStyle="secondaryLabel" lineLimit={1} minimumScaleFactor={0.8}>{value || "-"}</Text>
  </HStack>
}
function WrtInterfacesPage({ active, version }: { active: Controller; version: number }) {
  const page=useDetailPage()
  const {value:list,error:err}=useRouterDetail(active,"interfaces",()=>detailReads.interfaces(active),version,5000,page)
  const upCount = list?.filter(i => i.up).length ?? 0, downCount = (list?.length ?? 0) - upCount

  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="网络接口" navigationBarTitleDisplayMode="inline">
    {!list&&!err?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取…</Text></Section>:null}
    {err ? <Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{err}</Text></Section> : null}
    {list ? <Section listRowBackground={panelRowBackground()}>
      <HStack spacing={8} padding={{ vertical: 4 }}>
        <BentoStat label="总接口" value={String(list.length)} color="systemBlue" icon="network" />
        <BentoStat label="已连接" value={String(upCount)} color="systemGreen" icon="checkmark.circle" />
        <BentoStat label="未连接" value={String(downCount)} color={downCount ? "systemRed" : "secondaryLabel"} icon="xmark.circle" />
      </HStack>
    </Section> : null}
    <Section listRowBackground={panelRowBackground()} header={<Text>接口列表</Text>}>
      {list?.map(i => {
        const meta = ifaceMeta(i.name, i.up)
        return <HStack key={i.name} spacing={12} padding={{ vertical: 3 }}>
          <IconBadge icon={meta.icon} color={meta.color} size={32} />
          <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <HStack spacing={6}>
              <Text font={15} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{i.name}</Text>
              {i.proto ? <MiniPill text={i.proto.toUpperCase()} color="systemBlue" /> : null}
              <Spacer />
              <StatusPill text={i.up ? "已连接" : "未连接"} color={i.up ? "systemGreen" : "systemRed"} />
            </HStack>
            <HStack spacing={6}>
              <Text font={12.5} fontWeight="medium" foregroundStyle={i.ip ? "label" : "secondaryLabel"} lineLimit={1}>{i.ip || "无 IPv4"}</Text>
              <Text font={11.5} foregroundStyle="secondaryLabel" lineLimit={1}>{`· ${i.device || "-"}${i.up ? " · " + fmtUptime(i.uptime) : ""}`}</Text>
            </HStack>
          </VStack>
        </HStack>
      })}
    </Section>
  </Form>
}
function WrtLeasesPage({ active, version }: { active: Controller; version: number }) {
  const page=useDetailPage()
  const {value:list,error:err}=useRouterDetail(active,"leases",()=>detailReads.leases(active),version,10000,page)

  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle={list ? `DHCP 租约 (${list.length})` : "DHCP 租约"} navigationBarTitleDisplayMode="inline">
    {!list&&!err?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取…</Text></Section>:null}
    {err ? <Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{err}</Text></Section> : null}
    {list ? <Section listRowBackground={panelRowBackground()}>
      <HStack spacing={12} padding={{ vertical: 3 }}>
        <IconBadge icon="laptopcomputer.and.iphone" color="systemGreen" size={34} />
        <VStack alignment="leading" spacing={2}>
          <Text font={15.5} fontWeight="semibold" foregroundStyle="label">{`${err ? "上次读取" : "已读取"} ${list.length} 条 DHCP 租约`}</Text>
          <Text font={11.5} foregroundStyle="secondaryLabel">每 10 秒自动刷新 DHCP 租约</Text>
        </VStack>
        <Spacer />
        <StatusPill text={err ? "刷新失败" : "租约"} color={err ? "systemOrange" : "systemBlue"} />
      </HStack>
    </Section> : null}
    <Section listRowBackground={panelRowBackground()} header={<Text>设备清单</Text>} footer={<Text>租约不代表设备当前在线，不含手动配置静态地址的设备。</Text>}>
      {list?.map(l => {
        const meta = deviceMeta(l.host)
        return <HStack key={l.mac + l.ip} spacing={12} padding={{ vertical: 3 }}>
          <IconBadge icon={meta.icon} color={meta.color} size={30} />
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <HStack spacing={6}>
              <Text font={14.5} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{l.host || "未命名设备"}</Text>
              <Spacer />
              <MiniPill text={l.ip} color="systemBlue" />
            </HStack>
            <Text font={11.5} foregroundStyle="secondaryLabel" lineLimit={1}>{l.mac}</Text>
          </VStack>
        </HStack>
      })}
    </Section>
  </Form>
}

let dockerImage: any
function DockerLogo({ size = 24, mono = false }: { size?: number; mono?: boolean }) {
  dockerImage = dockerImage ?? UIImage.fromBase64String(DOCKER_PNG_BASE64)
  return dockerImage ? <Image image={dockerImage} resizable scaleToFit renderingMode={mono ? "template" : "original"} foregroundStyle={mono ? MAIN_FG : undefined} frame={{ width: size, height: size }} /> : <Image systemName="shippingbox" frame={{ width: size, height: size }} />
}
function useDetailAction(active: Controller, page: ReturnType<typeof useDetailPage>, oneShot = false) {
  const [busy, setBusy] = useState(false), [lock] = useState({ held: false, submitted: "" })
  const source = overviewSource(active)
  function edit<T>(set:(v:T)=>void){
    return (v:T)=>{ if(page.alive && page.visible && !lock.held && !lock.submitted)set(v) }
  }
  async function run<T>(target: string, effect: string, write: (current: () => boolean) => Promise<T>, done?: (result: T, current: () => boolean) => void, verify?: (current: () => boolean) => Promise<void>) {
    // Native taps/swipes can arrive before disabled has rendered. A confirmation
    // and its completion belong to one visit, not to the next page on the stack.
    const visit = page.visit
    const current = () => page.alive && page.visible && page.visit === visit && overviewSource(active) === source
    if (lock.held || lock.submitted || !current()) return
    lock.held = true
    setBusy(true)
    try {
      // Docker identities and references can change both before and during the dialog.
      if (verify) { await verify(current); if (!current()) return }
      await confirmed(`${active.name} · ${target}`, effect, async () => {
        if (!current()) return
        if (verify) { await verify(current); if (!current()) return }
        const result = await write(current)
        if (oneShot) lock.submitted = "已提交，请返回核实。"
        if (current()) done?.(result, current)
      })
    } catch (e) {
      // A retained create form must not replay an add, even via its previous tap callback.
      if (oneShot && e instanceof UciSaveError && e.phase !== "notCommitted") lock.submitted = e.message
      const title = e instanceof UciSaveError ? {notCommitted:"本次未提交", uncertain:"提交结果未确认", restart:"已提交，重启未确认"}[e.phase] : "操作未完成"
      if (current()) await Dialog.alert({ title, message: sanitizeErrorText(e, "路由器未响应或权限不足。") })
    } finally {
      lock.held = false
      if (page.alive) setBusy(false)
    }
  }
  return { busy, run, edit, submitted: lock.submitted }
}
function Field({ title, value, onChanged, keyboard }: { title: string; value: string; onChanged: (v: string) => void; keyboard?: string }) {
  return <HStack><Text>{title}</Text><Spacer /><TextField title="" value={value} onChanged={onChanged} {...(keyboard ? { keyboardType: keyboard as any } : {})} multilineTextAlignment="trailing" autocorrectionDisabled textInputAutocapitalization="never" /></HStack>
}

const gi = (n: number) => (n / 1073741824).toFixed(2) + " GiB"
function containerState(state:string, paused=false) {
  if(paused || state==="paused")return "paused"
  if(state==="running")return "running"
  if(state==="created" || state==="exited")return "stopped"
  if(state==="dead" || state==="restarting")return state
  return undefined
}
type ContainerIdentity=Pick<DockerContainerDetail,"id"|"name">
const containerTarget=(x:ContainerIdentity)=>`${x.name} · ${x.id.slice(0,12)}`
function checkContainer(active:Controller, x:ContainerIdentity, refresh:()=>void, policy?:string){
  return async(current:()=>boolean)=>{
    try {
      const fresh=await loadContainerDetail(active,x.id)
      if(!fresh.name || fresh.name!==x.name || fresh.id!==x.id)throw new Error("容器名称或标识已改变，请刷新后重新确认")
      if(policy!==undefined && (!policy || fresh.policy!==policy))throw new Error("重启策略已改变或无法核验，已保留草稿，请核对后重新确认")
    } catch(e) { if(current())refresh(); throw e }
  }
}
function DockerPage({ active }: { active: Controller }) {
  const page=useDetailPage()
  const {run}=useDetailAction(active,page)
  const [tick,setTick]=useState(0)
  const {value:ov,error:overviewError}=useRouterDetail(active,"docker",()=>detailReads.docker(active),tick,0,page)
  const {value:list,error:err}=useRouterDetail(active,"containers",()=>detailReads.containers(active),tick,0,page)
  const {value:images,error:imageError}=useRouterDetail(active,"images",()=>detailReads.images(active),tick,0,page)
  const swipe = (x: DockerContainer) => {
    const state=containerState(x.state)
    if(err || !state || state==="dead" || state==="restarting")return undefined
    const act = (action: "start" | "stop" | "restart" | "unpause", label: string) =>
      run(containerTarget(x), `${label}容器；会影响该容器承载的服务。`, () => detailWrite(active,"docker",() =>
        action==="unpause" ? dockerContainerOp(active,x.id,action) : dockerAction(active,x.id,action)), () => setTick(t => t + 1), checkContainer(active,x,()=>setTick(t=>t+1)))
    return { allowsFullSwipe: false, actions: [
      state==="paused" ? <Button title="恢复" tint="systemGreen" action={() => act("unpause", "恢复")} /> :
      state==="running" ? <Button title="停止" tint="systemRed" action={() => act("stop", "停止")} /> : <Button title="启动" tint="systemGreen" action={() => act("start", "启动")} />,
      <Button title="重启" tint="systemBlue" action={() => act("restart", "重启")} />,
    ] }
  }

  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="Docker 管理" navigationBarTitleDisplayMode="inline">
    {!ov&&!overviewError?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取 Docker 概览…</Text></Section>:null}
    {overviewError?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{overviewError}</Text></Section>:null}
    {!list&&!err?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取容器…</Text></Section>:null}
    {!images&&!imageError?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取镜像…</Text></Section>:null}
    {imageError?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{imageError}</Text></Section>:null}
    {err ? <Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{err}</Text></Section> : null}
    {ov ? <Section listRowBackground={panelRowBackground()} header={<Text>引擎概览</Text>}>
      <VStack alignment="leading" spacing={12} padding={{ vertical: 4 }}>
        <HStack spacing={12}>
          <ZStack frame={{ width: 42, height: 42 }} background={<RoundedRectangle cornerRadius={12} fill={tintSurface("#2496ed", 0.12, 0.22)} />}><DockerLogo size={28} /></ZStack>
          <VStack alignment="leading" spacing={3}>
            <Text font={16} fontWeight="semibold" foregroundStyle="label">Docker Engine</Text>
            <HStack spacing={6}>
              <MiniPill text={`v${ov.version || "-"}`} color="systemBlue" />
              <MiniPill text={`API ${ov.api || "-"}`} />
            </HStack>
          </VStack>
          <Spacer />
        </HStack>
        <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
          <BentoStat label="运行中" value={String(ov.running??"—")} color="systemGreen" icon="play.circle" />
          <BentoStat label="总容器" value={String(ov.containers??"—")} color="systemBlue" icon="shippingbox" />
          <BentoStat label="镜像" value={String(ov.images??"—")} color="systemOrange" icon="opticaldiscdrive" />
        </HStack>
      </VStack>
      <SpecRow icon="cpu" color="systemPurple" title="线程数量" value={String(ov.threads??"—")} />
      <SpecRow icon="memorychip" color="systemGreen" title="总内存" value={ov.memTotal===undefined?"—":gi(ov.memTotal)} />
      <SpecRow icon="folder" color="systemBlue" title="Docker 根目录" value={ov.root || "-"} />
      <SpecRow icon="globe" color="systemTeal" title="索引服务器地址" value={ov.index || "-"} />
      <VStack alignment="leading" spacing={6} padding={{ vertical: 2 }}>
        <HStack spacing={10}><IconBadge icon="arrow.down.circle" color="systemIndigo" size={24} /><Text font={14.5}>Registry 镜像</Text></HStack>
        {ov.mirrors?.length ? ov.mirrors.map(m => <Text key={m} font={12.5} foregroundStyle="secondaryLabel" padding={{ leading: 34 }}>{m}</Text>) : <Text font={12.5} foregroundStyle="secondaryLabel" padding={{ leading: 34 }}>{ov.mirrors?"无":"未提供"}</Text>}
      </VStack>
    </Section> : null}
    <Section listRowBackground={panelRowBackground()}><NavigationLink destination={<DockerSettingsPage active={active} />}><SettingsRow icon="slider.horizontal.3" color="systemIndigo" title="Docker 参数" subtitle="日志级别、数据目录与代理配置" /></NavigationLink></Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>容器</Text>}>
      {list?.map(x => <NavigationLink key={x.id} destination={<ContainerPage active={active} x={x} />}
          trailingSwipeActions={swipe(x)}>
        <HStack spacing={12} padding={{ vertical: 3 }}>
          <ZStack frame={{ width: 32, height: 32 }} background={<RoundedRectangle cornerRadius={10} fill={tintSurface(x.state === "running" ? "#2496ed" : "systemGray", 0.12, 0.22)} />}><DockerLogo size={20} mono={x.state !== "running"} /></ZStack>
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <HStack spacing={6}>
              <Text font={15} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{x.name}</Text>
              <Spacer />
              <StatusPill text={x.state === "running" ? "运行中" : x.state || "状态未知"} color={x.state === "running" ? "systemGreen" : "systemGray"} />
            </HStack>
            <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{x.image}</Text>
            <Text font={11.5} foregroundStyle="tertiaryLabel" lineLimit={1}>{x.status}</Text>
          </VStack>
        </HStack>
      </NavigationLink>)}
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>镜像</Text>}>
      {images?.map(x => <NavigationLink key={x.id} destination={<ImagePage active={active} x={x} stale={!!imageError} onDone={() => setTick(t => t + 1)} />}>
        <HStack spacing={12} padding={{ vertical: 3 }}>
          <IconBadge icon="opticaldiscdrive" color={x.containers.length ? "systemBlue" : "systemOrange"} size={30} />
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <HStack spacing={6}>
              <Text font={14.5} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{x.tags[0] ?? x.id.replace("sha256:", "").slice(0, 12)}</Text>
              <Spacer />
              <MiniPill text={mib(x.size)} color="systemBlue" />
            </HStack>
            <HStack spacing={6}>
              <MiniPill text={imageError ? "引用状态未知" : x.containers.length ? `使用中 · ${x.containers.join(", ")}` : "未使用"} color={!imageError && x.containers.length ? "systemGreen" : "secondaryLabel"} />
            </HStack>
          </VStack>
        </HStack>
      </NavigationLink>)}
    </Section>
  </Form>
}

const mib = (n: number) => n >= 1073741824 ? (n / 1073741824).toFixed(2) + " GiB" : (n / 1048576).toFixed(2) + " MiB"
const when = (ms: number) => { if (!ms) return "-"; const d = new Date(ms), p = (v: number) => String(v).padStart(2, "0"); return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` }
function Row({ title, value }: { title: string; value: string }) { return <VStack alignment="leading" spacing={3} padding={{ vertical: 2 }}><Text font={11.5} fontWeight="medium" foregroundStyle="secondaryLabel">{title}</Text><Text font={14.5} foregroundStyle="label">{value || "-"}</Text></VStack> }

function ImagePage({ active, x, stale, onDone }: { active: Controller; x: DockerImage; stale?: boolean; onDone: () => void }) {
  const dismiss = Navigation.useDismiss(), page=useDetailPage()
  const {busy,run}=useDetailAction(active,page)
  const shortId = x.id.replace("sha256:", "").slice(0, 12)
  const [failed,setFailed]=useState(false)
  const blocked=stale||failed
  const verify=async(current:()=>boolean)=>{
    try {
      // Do not join a prefetch that might have started before the decision.
      const matches=(await detailReads.images(active)).filter(item=>item.id===x.id)
      // Container IDs and corresponding names are already sorted together by ID.
      const signature=(image:DockerImage)=>JSON.stringify([[...image.tags].sort(),image.containerIds,image.containers])
      if(matches.length!==1 || signature(matches[0])!==signature(x))
        throw new Error("镜像标识、标签或容器引用已改变，请返回刷新后重新确认")
    } catch(e) { if(current())setFailed(true);throw e }
  }
  const del = (force: boolean) => !blocked && run([...x.tags,shortId].join(" · "), `${force ? "强制" : ""}删除镜像；${x.containers.length ? `仍有容器使用它（${x.containers.join(", ")}），` : ""}不可恢复。`, () => detailWrite(active,"docker",() => dockerImageRemove(active, x.id, force)), () => { onDone(); dismiss() },verify)

  const pageScheme = usePageColorScheme(page)
  return <Form onAppear={page.onAppear} onDisappear={page.onDisappear} {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="镜像" navigationBarTitleDisplayMode="inline">
    <Section listRowBackground={panelRowBackground()}>
      <HStack spacing={12} padding={{ vertical: 4 }}>
        <IconBadge icon="opticaldiscdrive" color="systemBlue" size={38} />
        <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font={15.5} fontWeight="semibold" foregroundStyle="label" lineLimit={2}>{x.tags[0] ?? shortId}</Text>
          <HStack spacing={6}>
            <MiniPill text={mib(x.size)} color="systemBlue" />
            <MiniPill text={shortId} />
            <MiniPill text={blocked ? "引用状态未知" : x.containers.length ? "使用中" : "未使用"} color={!blocked && x.containers.length ? "systemGreen" : "secondaryLabel"} />
          </HStack>
        </VStack>
      </HStack>
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>镜像文件概览</Text>}>
      <Row title="标签" value={x.tags.join("\n")} />
      <Row title={blocked ? "容器（上次读取）" : "容器"} value={x.containers.join(", ")} />
      <Row title="大小" value={mib(x.size)} />
      <Row title="创建时间" value={when(x.created)} />
      <Row title="ID" value={shortId} />
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>危险操作</Text>}>
      {blocked?<Text foregroundStyle="systemOrange">镜像或容器引用未核实，当前为旧快照，请返回刷新。</Text>:null}
      <HStack spacing={10} padding={{ vertical: 4 }}>
        <ActionTile title="删除" icon="trash" color="systemRed" disabled={busy || blocked} action={() => del(false)} />
        <ActionTile title="强制删除" icon="trash.fill" color="systemRed" disabled={busy || blocked} action={() => del(true)} />
      </HStack>
    </Section>
  </Form>
}

function ContainerPage({ active, x }: { active: Controller; x: DockerContainer }) {
  const page=useDetailPage()
  const dismiss = Navigation.useDismiss()
  const [tick,setTick]=useState(0)
  const {value:d,error:err}=useRouterDetail(active,`container:${x.id}`,()=>loadContainerDetail(active,x.id),tick,0,page)
  const [draft,setDraft]=useState<{base:string;value:string}|null>(null)
  const {busy,run,edit}=useDetailAction(active,page)
  const refresh=()=>setTick(t=>t+1)
  const orig=draft?.base??d?.policy??"", policy=draft?.value??orig
  const conflict=d && draft && d.policy!==orig
  const setPolicy=edit((value:string)=>setDraft(value===orig?null:{base:orig,value}))
  const op = (effect: string, fn: () => Promise<any>, leave = false) => d && !err && run(containerTarget(d), effect, fn, (_, current) => {
    if (leave) dismiss(); else setTimeout(() => { if (current()) refresh() }, 800)
  },checkContainer(active,d,refresh))
  const save = () => d && !err && !conflict && policy!==orig && run(containerTarget(d), `将重启策略从 ${orig} 改为 ${policy}，不重启容器。`, () => detailWrite(active,"docker",() => saveContainerPolicy(active,d.id,policy)), () => setDraft(null),checkContainer(active,d,refresh,orig))
  const state = d && !err ? containerState(d.state,d.paused) : undefined
  const stateColor = state==="paused" ? "systemOrange" : state==="running" ? "systemGreen" : "systemGray"
  const stateLabel = err ? "状态未知" : d?.paused ? "paused" : d?.state || "状态未知"

  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle={d?.name || x.name} navigationBarTitleDisplayMode="inline">
    {!d&&!err?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取…</Text></Section>:null}
    {err ? <Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{err}</Text></Section> : null}
    {d ? <Section listRowBackground={panelRowBackground()}>
      <HStack spacing={12} padding={{ vertical: 4 }}>
        <ZStack frame={{ width: 40, height: 40 }} background={<RoundedRectangle cornerRadius={11} fill={tintSurface("#2496ed", 0.12, 0.22)} />}><DockerLogo size={24} /></ZStack>
        <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <HStack spacing={6}>
            <Text font={16} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{d.name}</Text>
            <Spacer />
            <StatusPill text={stateLabel} color={stateColor} />
          </HStack>
          <HStack spacing={6}>
            <MiniPill text={d.id.slice(0, 12)} />
            {d.network ? <MiniPill text={d.network} color="systemBlue" /> : null}
          </HStack>
        </VStack>
      </HStack>
    </Section> : null}
    {d && state ? <Section listRowBackground={panelRowBackground()} header={<Text>快捷控制</Text>}>
      <VStack spacing={8} padding={{ vertical: 4 }}>
        <HStack spacing={8}>
          <ActionTile title={state==="paused" ? "恢复" : "暂停"} icon={state==="paused" ? "play.fill" : "pause.fill"} color="systemOrange" disabled={busy || (state!=="running" && state!=="paused")} action={() => op(`${state==="paused" ? "恢复" : "暂停"}容器。`, () => detailWrite(active,"docker",() => dockerContainerOp(active, d.id, state==="paused" ? "unpause" : "pause")))} />
          <ActionTile title="重启" icon="arrow.clockwise" color="systemBlue" disabled={busy} action={() => op("重启容器；服务会短暂中断。", () => detailWrite(active,"docker",() => dockerAction(active, d.id, "restart")))} />
          <ActionTile title="停止" icon="stop.fill" color="systemRed" disabled={busy} action={() => op("停止容器；服务会中断。", () => detailWrite(active,"docker",() => dockerAction(active, d.id, "stop")))} />
        </HStack>
        <HStack spacing={8}>
          <ActionTile title="强制结束" icon="bolt.slash.fill" color="systemRed" disabled={busy} action={() => op("向容器发送 KILL 信号，立即终止进程。", () => detailWrite(active,"docker",() => dockerContainerOp(active, d.id, "kill")))} />
          <ActionTile title="删除" icon="trash" color="systemRed" disabled={busy} action={() => op("删除容器（需先停止）；不可恢复。", () => detailWrite(active,"docker",() => dockerContainerOp(active, d.id, "remove")), true)} />
          <ActionTile title="强制删除" icon="trash.fill" color="systemRed" disabled={busy} action={() => op("强制删除容器，即使正在运行；不可恢复。", () => detailWrite(active,"docker",() => dockerContainerOp(active, d.id, "force-remove")), true)} />
        </HStack>
      </VStack>
    </Section> : null}
    {d ? <Section listRowBackground={panelRowBackground()} header={<Text>容器概览</Text>}>
      <Row title="容器" value={d.name} />
      <Row title="状态" value={stateLabel} />
      <Row title="ID" value={d.id.slice(0, 12)} />
      <Row title="映像" value={d.image} />
      <Row title="网络" value={d.network} />
      <Row title="端口" value={d.ports} />
      <Row title="命令" value={d.command} />
      <Row title="创建时间" value={when(d.created)} />
    </Section> : null}
    {policy && state ? <Section listRowBackground={panelRowBackground()} header={<Text>参数</Text>} footer={<Text>仅修改重启策略；端口、挂载、环境变量需重建容器，这里不提供。</Text>}>
      {conflict && d ? <VStack alignment="leading">
        <Text foregroundStyle="systemOrange">{`设备策略已改变（${d.policy||"未知"}），已保留草稿，请重新核对。`}</Text>
        {d.policy?<Button title="放弃草稿，使用设备策略" disabled={busy} action={()=>setDraft(null)}/>:null}
      </VStack>:null}
      <Picker title="重启策略" pickerStyle="menu" value={policy} disabled={busy} onChanged={setPolicy}>
        <Text tag="no">不自动重启</Text><Text tag="always">总是重启</Text><Text tag="unless-stopped">除非手动停止</Text><Text tag="on-failure">失败时重启</Text>
      </Picker>
      <Button title="保存" disabled={busy || !!conflict || policy === orig} action={save} />
    </Section> : null}
  </Form>
}

function DockerSettingsPage({ active }: { active: Controller }) {
  const page=useDetailPage()
  const {value:remote,error:err}=useRouterDetail(active,"dockerSettings",()=>detailReads.dockerSettings(active),0,0,page)
  const source=overviewSource(active)
  const [edit,setEdit]=useState<{source:string;base:DockerSettings;value:DockerSettings}|null>(null)
  const {busy,run}=useDetailAction(active,page)
  // Pin the first frame actually edited, even if a refresh finishes before the next render.
  const draft=edit?.source===source?edit:null
  const changed=(a:DockerSettings,b:DockerSettings)=>Object.keys(a).some(k=>a[k as keyof DockerSettings]!==b[k as keyof DockerSettings])
  const dirty=draft&&changed(draft.value,draft.base)
  // An undo during a save is still an edit relative to the value about to be committed.
  const s=draft&&(dirty||busy)?draft.value:remote
  useEffect(()=>{
    if(draft&&!dirty&&!busy)setEdit(old=>old===draft?null:old)
  },[draft,dirty,busy])
  const set = (k:keyof DockerSettings,v:string) => {
    if(!s)return
    setEdit(old=>{
      const previous=old?.source===source?old:{source,base:s,value:s}
      const value={...previous.value,[k]:v}
      if(!busy && !changed(value,previous.base))return null
      return {...previous,value}
    })
  }
  const save = () => draft && dirty && run("dockerd", "保存后将重启 Docker 服务，所有容器会短暂中断。", () => detailWrite(active,"docker",() => saveDockerSettings(active, draft.value, draft.base)), () => {
    // Inputs may have advanced while waiting for the restart. Preserve those newer edits.
    setEdit(old=>old===draft?null:old?.source===source?{...old,base:draft.value}:old)
  })

  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="Docker 参数" navigationBarTitleDisplayMode="inline">
    {!s&&!err?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取…</Text></Section>:null}
    {err ? <Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{err}</Text></Section> : null}
    {s ? <Section listRowBackground={panelRowBackground()} header={<Text>常规</Text>} footer={<Text>数据目录为只读（改动会让现有容器消失）。保存会重启 Docker。</Text>}>
      <SpecRow icon="folder" color="systemBlue" title="数据目录" value={s.dataRoot} />
      <HStack spacing={10}><IconBadge icon="doc.text" color="systemGray" size={24} /><Picker title="日志级别" pickerStyle="menu" value={s.logLevel} onChanged={(v: string) => set("logLevel", v)}>
        {["debug", "info", "warn", "error", "fatal"].map(l => <Text key={l} tag={l}>{l}</Text>)}
      </Picker></HStack>
    </Section> : null}
    {s ? <Section listRowBackground={panelRowBackground()} header={<Text>代理</Text>} footer={<Text>留空表示不使用。地址需以 http:// 或 https:// 开头。</Text>}>
      <Field title="HTTP" value={s.httpProxy} onChanged={v => set("httpProxy", v)} />
      <Field title="HTTPS" value={s.httpsProxy} onChanged={v => set("httpsProxy", v)} />
      <Field title="不代理" value={s.noProxy} onChanged={v => set("noProxy", v)} />
    </Section> : null}
    {s ? <Section listRowBackground={panelRowBackground()}><Button title="保存" disabled={busy||!dirty} action={save} /></Section> : null}
  </Form>
}

function FrpPage({ active }: { active: Controller }) {
  const page=useDetailPage()
  const {busy,run}=useDetailAction(active,page)
  const [tick,setTick]=useState(0)
  const {value:info,error:err}=useRouterDetail(active,"frp",()=>detailReads.frp(active),tick,0,page)
  const act = (action: "start" | "stop" | "restart", label: string) => {
    const impact=action==="stop"?"穿透服务将持续不可用，直至再次启动。":action==="restart"?"穿透服务会短暂中断。":"将按现有配置开启穿透服务。"
    void run("frpc", `${label} frp 客户端；${impact}`, () => detailWrite(active,"frp",() => frpAction(active, action)), reload)
  }
  const reload = () => setTimeout(() => { if (page.alive && page.visible) setTick(t => t + 1) }, 1500)

  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="FRP 管理" navigationBarTitleDisplayMode="inline">
    {!info&&!err?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="secondaryLabel">正在读取…</Text></Section>:null}
    {err ? <Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{err}</Text></Section> : null}
    {info ? <Section listRowBackground={panelRowBackground()} header={<Text>服务状态</Text>}>
      <VStack alignment="leading" spacing={12} padding={{ vertical: 4 }}>
        <HStack spacing={12}>
          <IconBadge icon="arrow.left.arrow.right" color={info.running ? "systemIndigo" : "systemGray"} size={38} />
          <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <HStack spacing={6}>
              <Text font={16} fontWeight="semibold" foregroundStyle="label">frpc 客户端</Text>
              <Spacer />
              <StatusPill text={err ? "状态未知" : info.running ? "运行中" : "已停止"} color={err ? "systemGray" : info.running ? "systemGreen" : "systemRed"} />
            </HStack>
            <HStack spacing={6}>
              <MiniPill text={info.enabled ? "开机自启" : "未开机自启"} color={info.enabled ? "systemBlue" : "secondaryLabel"} />
              <MiniPill text={`${info.proxies.length} 条规则`} />
            </HStack>
          </VStack>
        </HStack>
        {!err && typeof info.running==="boolean" ? <HStack spacing={10}>
          <ActionTile title={info.running ? "停止" : "启动"} icon={info.running ? "stop.fill" : "play.fill"} color={info.running ? "systemRed" : "systemGreen"} disabled={busy} action={() => act(info.running ? "stop" : "start", info.running ? "停止" : "启动")} />
          <ActionTile title="重启" icon="arrow.clockwise" color="systemBlue" disabled={busy} action={() => act("restart", "重启")} />
        </HStack> : null}
      </VStack>
      <NavigationLink destination={<FrpCommonPage active={active} info={info} onDone={reload} />}>
        <HStack spacing={12} padding={{ vertical: 2 }}>
          <IconBadge icon="server.rack" color="systemBlue" size={28} />
          <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text font={15} fontWeight="medium" foregroundStyle="label">服务端参数</Text>
            <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{maskUrl(info.server)}</Text>
          </VStack>
        </HStack>
      </NavigationLink>
    </Section> : null}
    {info ? <Section listRowBackground={panelRowBackground()} header={<Text>穿透规则</Text>}>
      {info.proxies.map(x => {
        const proto = x.type.toLowerCase(), editable = proto === "tcp" || proto === "udp"
        const swipe = { allowsFullSwipe: false, actions: [<Button title="删除" tint="systemRed" action={() => run(x.name, "删除该穿透规则并重启 frpc。", () => detailWrite(active,"frp",() => deleteFrpProxy(active, x)), reload)} />] }
        const row = <HStack spacing={12} padding={{ vertical: 3 }}>
          <IconBadge icon={proto === "udp" ? "waveform.path" : editable ? "arrow.forward.circle" : "globe"} color={proto === "udp" ? "systemPurple" : editable ? "systemBlue" : "systemTeal"} size={30} />
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <HStack spacing={6}>
              <Text font={15} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{x.name}</Text>
              <Spacer />
              {!editable ? <MiniPill text="仅只读" /> : null}
              <MiniPill text={x.type.toUpperCase()} color={proto === "udp" ? "systemPurple" : editable ? "systemBlue" : "systemTeal"} />
            </HStack>
            <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{`${x.local} → ${x.remote}`}</Text>
          </VStack>
        </HStack>
        return editable
          ? <NavigationLink key={x.id} destination={<FrpProxyPage active={active} initial={x} onDone={reload} />} trailingSwipeActions={swipe}>{row}</NavigationLink>
          : <VStack key={x.id} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>{row}</VStack>
      })}
      <NavigationLink destination={<FrpProxyPage active={active} onDone={reload} />}>
        <HStack spacing={12} padding={{ vertical: 2 }}>
          <IconBadge icon="plus" color="systemBlue" size={28} />
          <Text font={15} fontWeight="medium" foregroundStyle="systemBlue">添加规则</Text>
        </HStack>
      </NavigationLink>
    </Section> : null}
  </Form>
}

const maskUrl = (u: string) => u.replace(/^((?:https?|wss?):\/\/)[^/@\s]+@/i, "$1").replace(/\[(::ffff:\d{1,3}\.\d{1,3}\.)\d{1,3}\.\d{1,3}\]/i, "[$1*.*]").replace(/(\d{1,3}\.\d{1,3}\.)\d{1,3}\.\d{1,3}(?=[:/\]]|$)/, "$1*.*").replace(/\[([0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{1,4})?):[0-9a-fA-F:]*\]/, "[$1:*]").replace(/^([0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{1,4})?):[0-9a-fA-F:]+$/, "$1:*")
function FrpCommonPage({ active, info, onDone }: { active: Controller; info: FrpInfo; onDone: () => void }) {
  const dismiss = Navigation.useDismiss()
  const [base] = useState(() => ({...info.common}))
  const [addr, setAddr] = useState(base.addr), [port, setPort] = useState(base.port), [tls, setTls] = useState(base.tls), [token, setToken] = useState(base.token)
  const page=useDetailPage()
  const {busy,run,edit}=useDetailAction(active,page)
  const save = () => run("frpc", "保存服务端参数并重启 frpc；穿透会短暂中断，参数错误会导致断连。", () => detailWrite(active,"frp",() => saveFrpCommon(active, { addr: addr.trim(), port: port.trim(), tls, token: token===base.token?undefined:token.trim() }, base)), () => { onDone(); dismiss() })

  const pageScheme = usePageColorScheme(page)
  return <Form onAppear={page.onAppear} onDisappear={page.onDisappear} {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="服务端参数" navigationBarTitleDisplayMode="inline">
    <Section listRowBackground={panelRowBackground()} disabled={busy}>
      <Field title="服务器地址" value={addr} onChanged={edit(setAddr)} />
      <Field title="服务器端口" value={port} onChanged={edit(setPort)} keyboard="numberPad" />
      <Toggle title="启用 TLS" value={tls} onChanged={edit(setTls)} />
      <Field title="Token" value={token} onChanged={edit(setToken)} />

    </Section>
    <Section listRowBackground={panelRowBackground()}><Button title="保存" disabled={busy} action={save} /></Section>
  </Form>
}

function FrpProxyPage({ active, initial: prop, onDone }: { active: Controller; initial?: FrpProxy; onDone: () => void }) {
  const dismiss = Navigation.useDismiss()
  const [initial]=useState(prop)
  const [parsedLip, parsedLport] = initial ? splitHostPort(initial.local) : ["10.0.0.1", ""]
  const [name, setName] = useState(initial?.name ?? ""), [type, setType] = useState(initial?.type ?? "tcp")
  const [lip, setLip] = useState(parsedLip), [lport, setLport] = useState(parsedLport)
  const [rport, setRport] = useState(initial?.remote ?? "")
  const page=useDetailPage()
  const {busy,run,edit,submitted}=useDetailAction(active,page,!initial)
  const save = () => run(name || "新规则", `${initial ? "修改" : "添加"}穿透规则并重启 frpc。`, () => detailWrite(active,"frp",() => saveFrpProxy(active, { id: initial?.id, name: name.trim(), type, local_ip: lip.trim(), local_port: lport.trim(), remote_port: rport.trim() }, initial)), () => { onDone(); dismiss() })

  const pageScheme = usePageColorScheme(page)
  return <Form onAppear={page.onAppear} onDisappear={page.onDisappear} {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle={initial ? initial.name : "添加规则"} navigationBarTitleDisplayMode="inline">
    <Section listRowBackground={panelRowBackground()} disabled={busy||!!submitted}>
      <Field title="名称" value={name} onChanged={edit(setName)} />
      <Picker title="类型" pickerStyle="menu" value={type} onChanged={edit(setType)}><Text tag="tcp">TCP</Text><Text tag="udp">UDP</Text></Picker>
      <Field title="本地 IP" value={lip} onChanged={edit(setLip)} />
      <Field title="本地端口" value={lport} onChanged={edit(setLport)} keyboard="numberPad" />
      <Field title="远程端口" value={rport} onChanged={edit(setRport)} keyboard="numberPad" />
    </Section>
    <Section listRowBackground={panelRowBackground()}>
      {submitted?<Text foregroundStyle="secondaryLabel">{submitted}</Text>:null}
      <Button title="保存" disabled={busy||!!submitted} action={save} />
    </Section>
  </Form>
}

function PkgRow({ p, actions }: { p: Pkg; actions: any[] }) {
  return <VStack alignment="leading" spacing={5} padding={{ vertical: 2 }} frame={{ maxWidth: "infinity", alignment: "leading" as any }} trailingSwipeActions={{ allowsFullSwipe: false, actions }}>
    <HStack spacing={6}>
      <Text font={14.5} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{p.name}</Text>
      <Spacer />
      <MiniPill text={p.upgradeTo ? `${p.version} → ${p.upgradeTo}` : p.version} color={p.upgradeTo ? "systemOrange" : "secondaryLabel"} />
    </HStack>
    <Text font={12} foregroundStyle="secondaryLabel" lineLimit={2}>{p.desc || "无描述"}</Text>
    <HStack spacing={6}>
      {p.installed ? <MiniPill text="已安装" color="systemGreen" /> : null}
      {p.size ? <MiniPill text={mib(p.size)} /> : null}
    </HStack>
  </VStack>
}

function SoftwarePage({ active }: { active: Controller }) {
  const page=useDetailPage()
  const [tab, setTab] = useState<"available" | "installed" | "updates">("installed")
  const [q, setQ] = useState(""), [url, setUrl] = useState(""), [limit, setLimit] = useState(100), [log, setLog] = useState(""), [tick, setTick] = useState(0)
  const {busy,run:perform}=useDetailAction(active,page)
  const {value:installedData,error:installedError}=useRouterDetail(active,"installed",()=>detailReads.installed(active),tick,0,page)
  const {value:available,error:availableError}=useRouterDetail(active,"available",()=>detailReads.available(active),tick,0,page)
  const {value:diskData,error:diskError}=useRouterDetail(active,"disk",()=>detailReads.disk(active),tick,0,page)
  const installed=installedData??[]
  const disk=diskData&&diskData.size>0?`${Math.round(diskData.used/diskData.size*100)}% 已用（${mib(diskData.used)} / ${mib(diskData.size)}，剩余 ${mib(diskData.avail)}）`:""
  const verified=installedData && available && !installedError && !availableError
  const updates = verified && available ? upgradablePkgs(installed, available) : []
  const [latest]=useState<{updates?:Pkg[];installed?:Pkg[]}>({})
  latest.updates=verified?updates:undefined
  latest.installed=installedError?undefined:installedData
  const installedVersions = new Map<string,string>(), updatesByName = new Map<string, Pkg>()
  if (tab === "available") {
    for (const p of installed) installedVersions.set(p.name,p.version)
    // Array.find used the first duplicate, not the last Map entry.
    for (const p of updates) if (!updatesByName.has(p.name)) updatesByName.set(p.name, p)
  }
  // Installation selects a name, not a feed. Do not promise one version or size
  // when the same name occurs in multiple feeds with different candidates.
  const offered=useMemo(()=>{
    if(tab!=="available" || !available)return []
    const rows=new Map<string,Pkg>()
    for(const p of available){
      const first=rows.get(p.name)
      if(!first)rows.set(p.name,p)
      else if(first.version!==p.version)rows.set(p.name,{...first,version:"版本由包管理器决定",size:0})
    }
    return Array.from(rows.values())
  },[tab,available])
  const source = tab === "installed" ? installed : tab === "updates" ? updates : offered
  const shown = filterPkgs(source, q, limit)
  const run = (title: string, effect: string, fn: (current: () => boolean) => Promise<{ code: number; out: string }>) => perform(title, effect, async current => {
    setLog(`${title}：结果待核实`)
    try { return await fn(current) }
    catch(e){
      if(current())setLog(`${title}：${sanitizeErrorText(e)}`)
      throw e
    }
  }, r => {
    setLog(`${title}：${r.code === 0 ? "成功" : "失败（代码 " + r.code + "）"}\n${r.out}`)
    setTick(t => t + 1)
  })

  const upgrade = (expected:Pkg[],all:boolean) => (current:()=>boolean) => detailWrite(active,"software",()=>
    pkgUpgrade(active,expected,all,()=>current()?latest.updates:undefined))
  const swipeFor = (p: Pkg): any[] => !installedData || installedError ? [] : p.installed
    ? [...(p.upgradeTo ? [<Button title="升级" tint="systemBlue" action={() => run(`升级 ${p.name}`, `升级 ${p.version} → ${p.upgradeTo}；可能重启相关服务。`, upgrade([p],false))} />] : []),
       ...(p.version ? [<Button title="卸载" tint="systemRed" action={() => run(`卸载 ${p.name} ${p.version}`, "卸载软件包及其不再需要的依赖；可能导致依赖它的功能失效。", current => detailWrite(active,"software",() => pkgRemove(active,[p],()=>current()?latest.installed:undefined)))} />] : [])]
    : [<Button title="安装" tint="systemBlue" action={() => run(`安装 ${p.name}`, "按包名下载安装，实际版本由包管理器决定；会改动系统。", () => detailWrite(active,"software",() => pkgInstall(active, [p.name])))} />]

  const diskRatio = diskData && diskData.size > 0 ? diskData.used / diskData.size : 0
  const diskColor = diskRatio >= 0.9 ? "systemRed" : diskRatio >= 0.75 ? "systemOrange" : "systemGreen"
  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="软件管理" navigationBarTitleDisplayMode="inline">
    {installedError||availableError?<Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{installedError||availableError}</Text></Section>:null}
    <Section listRowBackground={panelRowBackground()} header={<Text>空间与概览</Text>} footer={<Text>软件包操作可能破坏系统，请谨慎。</Text>}>
      <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
        <HStack spacing={10}>
          <IconBadge icon="internaldrive" color={diskColor} size={30} />
          <VStack alignment="leading" spacing={2}>
            <Text font={14.5} fontWeight="semibold" foregroundStyle="label">存储空间</Text>
            <Text font={11.5} foregroundStyle="secondaryLabel">{disk || (diskError ? "容量读取失败" : diskData === undefined ? "正在读取…" : "容量未提供")}</Text>
          </VStack>
          <Spacer />
          {diskData ? <MiniPill text={`${Math.round(diskRatio * 100)}%`} color={diskColor} /> : null}
        </HStack>
        {diskData ? <UsageBar ratio={diskRatio} color={diskColor} /> : null}
        <HStack spacing={8}>
          <BentoStat label="已安装" value={installedData ? String(installed.length) : "--"} color="systemBlue" icon="shippingbox" />
          <BentoStat label="可更新" value={verified ? String(updates.length) : "--"} color={updates.length ? "systemOrange" : "systemGreen"} icon="arrow.up.circle" />
        </HStack>
      </VStack>
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>快捷操作</Text>}>
      <HStack spacing={10}>
        <IconBadge icon="arrow.triangle.2.circlepath" color="systemBlue" size={24} />
        <Text font={14.5} foregroundStyle="label">软件源索引</Text>
        <Spacer />
        {updates.length ? <Button accessibilityLabel="升级全部" buttonStyle="plain" disabled={busy} action={() => run(`升级全部 ${updates.length} 个软件包`, "升级全部可更新的软件包；可能重启服务，系统核心包升级有风险。", upgrade(updates,true))}>
          <HStack spacing={4} padding={{ horizontal: 10, vertical: 6 }} background={<RoundedRectangle cornerRadius={9} fill={tintSurface("systemRed", 0.12, 0.22)} />}>
            <Image systemName="arrow.up.circle.fill" font={12} fontWeight="semibold" foregroundStyle="systemRed" />
            <Text font={12.5} fontWeight="medium" foregroundStyle="systemRed">{`升级全部 (${updates.length})`}</Text>
          </HStack>
        </Button> : null}
        <Button accessibilityLabel="更新列表" buttonStyle="plain" disabled={busy} action={() => run("更新软件源列表", "刷新软件源索引，需联网，不安装任何软件。", () => detailWrite(active,"software",() => pkgUpdateLists(active)))}>
          <HStack spacing={4} padding={{ horizontal: 10, vertical: 6 }} background={<RoundedRectangle cornerRadius={9} fill={tintSurface("systemBlue", 0.12, 0.22)} />}>
            <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" foregroundStyle="systemBlue" />
            <Text font={12.5} fontWeight="medium" foregroundStyle="systemBlue">更新列表</Text>
          </HStack>
        </Button>
      </HStack>
      <HStack spacing={10}>
        <IconBadge icon="arrow.down.doc" color="systemIndigo" size={24} />
        <TextField title="软件包名称" value={url} onChanged={setUrl} autocorrectionDisabled textInputAutocapitalization="never" />
        <Button title="安装" disabled={busy || !url.trim()} action={() => run(`安装 ${url.trim()}`, "按包名下载安装，实际版本由包管理器决定；会改动系统。", () => detailWrite(active,"software",() => pkgInstall(active, [url.trim()])))} />
      </HStack>
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>软件包列表</Text>}>
      <HStack spacing={8}>
        <Image systemName="magnifyingglass" font={14} foregroundStyle="secondaryLabel" />
        <TextField title="输入关键字过滤" value={q} onChanged={(v: string) => { setQ(v); setLimit(100) }} autocorrectionDisabled textInputAutocapitalization="never" />
      </HStack>
    </Section>
    <Section listRowBackground={<RoundedRectangle cornerRadius={0} fill="clear" />} listRowInsets={0}>
      <Picker title="软件包分类" labelsHidden pickerStyle="segmented" value={tab} onChanged={(v: string) => { setTab(v as "available" | "installed" | "updates"); setLimit(100) }} listRowInsets={0} listRowBackground={<RoundedRectangle cornerRadius={0} fill="clear" />}>
        <Text tag="available">可用</Text>
        <Text tag="installed">已安装</Text>
        <Text tag="updates">更新</Text>
      </Picker>
    </Section>
    <Section listRowBackground={panelRowBackground()} footer={<Text>{tab !== "installed" && !available ? (availableError ? "软件源读取失败" : "正在读取软件源（首次约十几秒）…") : !installedData ? (installedError ? "已安装列表读取失败" : "正在读取…") : shown.total > shown.items.length ? `显示 ${shown.items.length} / ${shown.total}，输入关键字缩小范围` : `共 ${shown.total} 项`}</Text>}>
      {shown.items.map(p => {
        const update = updatesByName.get(p.name)
        const item = tab === "available" && installedVersions.has(p.name) ? { ...p, installed: true, version: update?.version ?? installedVersions.get(p.name)!, upgradeTo: update?.upgradeTo } : p
        return <PkgRow key={p.name + ":" + p.version} p={item} actions={swipeFor(item)} />
      })}
      {shown.total > shown.items.length ? <Button title="显示更多" action={() => setLimit(limit + 100)} /> : null}
    </Section>
    {log ? <Section listRowBackground={panelRowBackground()} header={<Text>操作输出</Text>}><Text font={11} foregroundStyle="secondaryLabel">{log}</Text></Section> : null}
  </Form>
}

function HelpPage({ onVisibility }: { onVisibility?: (open: boolean) => void }) {
  const showHelp = () => onVisibility?.(true), hideHelp = () => onVisibility?.(false)
  const pageScheme = usePageColorScheme()
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={showHelp} onDisappear={hideHelp} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="使用说明" navigationBarTitleDisplayMode="inline">
    <Section listRowBackground={panelRowBackground()}>
      <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
        <HStack spacing={10}><IconBadge icon="server.rack" color="systemBlue" size={28} /><Text font={15.5} fontWeight="semibold">OpenWrt 连接信息</Text></HStack>
        <Text font={14} foregroundStyle="secondaryLabel">地址填路由器 LuCI 后台的 IP，端口为 LuCI 的端口（默认 80；开启 HTTPS 时通常 443）。用户名、密码是登录 LuCI 的账号。</Text>
      </VStack>
    </Section>
    <Section listRowBackground={panelRowBackground()}>
      <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
        <HStack spacing={10}><IconBadge icon="wand.and.stars" color="systemPurple" size={28} /><Text font={15.5} fontWeight="semibold">自动获取配置</Text></HStack>
        <Text font={14} foregroundStyle="secondaryLabel">开启后，登录路由器读取所选插件（OpenClash / Nikki / MihomoTProxy）的配置，自动得到 Clash 控制器端口和密钥，无需手动填写。需要账号有读取配置的权限。</Text>
        <Text font={13} foregroundStyle="tertiaryLabel">关闭后可手动填写控制器端口和密钥。</Text>
      </VStack>
    </Section>
    <Section listRowBackground={panelRowBackground()}>
      <VStack alignment="leading" spacing={8} padding={{ vertical: 4 }}>
        <HStack spacing={10}><IconBadge icon="exclamationmark.shield" color="systemOrange" size={28} /><Text font={15.5} fontWeight="semibold">安全与网络注意</Text></HStack>
        <Text font={14} foregroundStyle="secondaryLabel">Clash 控制器通过“路由器地址 + 控制器端口”访问，请确认该端口监听在局域网地址，而不是只监听 127.0.0.1。</Text>
        <Text font={13} foregroundStyle="tertiaryLabel">LuCI 与代理内核分别设置 HTTPS，内核端口需要单独支持 TLS。密码和密钥保存在系统 Keychain 中。</Text>
      </VStack>
    </Section>
  </Form>
}

function EditController({ initial, onDone, isHomeSelected }: { initial?: Controller; onDone: () => void; isHomeSelected?: () => boolean }) {
  const dismiss = Navigation.useDismiss()
  const [name, setName] = useState(initial?.name ?? "")
  const [host, setHost] = useState(initial?.host ?? "")
  const [port, setPort] = useState(String(initial?.port ?? 80))
  const [https, setHttps] = useState(initial?.https ?? false)
  const [username, setUsername] = useState(initial?.username ?? "root")
  const [password, setPassword] = useState(() => initial ? getSecret(initial.id) : "")
  const [plugin, setPlugin] = useState<Plugin>(initial?.plugin ?? "openclash")
  const [auto, setAuto] = useState(initial?.auto ?? true)
  const [cport, setCport] = useState(String(initial?.cport ?? 9090))
  const [chttps, setChttps] = useState(initial?.chttps ?? false)
  const [csecret, setCsecret] = useState(() => initial ? getClashSecret(initial.id) : "")
  const [err, setErr] = useState("")
  const snapDraft = (d: { name:string;host:string;port:string;https:boolean;username:string;password:string;plugin:Plugin;auto:boolean;cport:string;chttps:boolean;csecret:string }) => JSON.stringify(d)
  // Keep the latest input synchronously: a return tap need not wait for another render.
  const [entry] = useState(() => {
    const draft = {name,host,port,https,username,password,plugin,auto,cport,chttps,csecret}
    return { busy:false, helpOpen:false, visit:0, mounted:true, savedId:initial?.id as string|undefined, savedSnap:initial?snapDraft(draft):"", sceneVis:new SceneVisibility(), draft }
  })
  useEffect(() => {
    const changed = (phase: "active" | "inactive" | "background") => {
      if (phase !== "active") entry.visit++ // Cancel a pending hide even if active returns before the deferred save.
      entry.sceneVis.scene(phase === "active", Date.now())
    }
    AppEvents.scenePhase.addListener(changed)
    return () => { entry.mounted=false; AppEvents.scenePhase.removeListener(changed) }
  }, [])
  function change<K extends keyof typeof entry.draft>(key:K,set:(value:typeof entry.draft[K])=>void) {
    return (value:typeof entry.draft[K]) => { entry.draft[key]=value;set(value) }
  }
  function editHost(value:string) {
    if (value.length > entry.draft.host.length+1 && (/^https?:\/\//i.test(value.trim()) || /^(?:\[[^\]]+\]|[^:]+):\d+$/.test(value.trim()))) {
      try {
        const address=routerAddress(value,entry.draft.https,Number(entry.draft.port))
        change("https",setHttps)(address.https)
        change("port",setPort)(String(address.port))
        value=address.host
      } catch { /* Validate the complete input on return. */ }
    }
    change("host",setHost)(value)
  }
  function toggleHttps(v: boolean) {
    change("https",setHttps)(v)
    if (v && entry.draft.port === "80") change("port",setPort)("443")
    if (!v && entry.draft.port === "443") change("port",setPort)("80")
  }
  async function save(fromDisappear=false) {
    if (entry.busy) return
    if (fromDisappear && entry.helpOpen) return
    const d = entry.draft, currentSnap = snapDraft(d)
    if (entry.savedId && (currentSnap === entry.savedSnap || !listControllers().some(c => c.id === entry.savedId))) return
    // Cancelling an untouched blank "Add OpenWrt" form should exit quietly.
    if (!entry.savedId && !d.host.trim() && !d.name.trim() && !d.password && !d.csecret && (d.username === "root" || !d.username.trim())) return
    entry.busy=true; if (entry.mounted) setErr("")
    try {
      const existed = !!entry.savedId
      const parsedCport = d.auto ? (Number(d.cport) || 9090) : (/^\d+$/.test(d.cport.trim()) ? Number(d.cport.trim()) : NaN)
      const c = saveController({ id: entry.savedId, name:d.name, host:d.host, port:/^\d+$/.test(d.port.trim()) ? Number(d.port.trim()) : NaN, https:d.https, username:d.username, plugin:d.plugin, auto:d.auto, cport:parsedCport, chttps:d.chttps }, d.password, d.csecret)
      entry.savedId = c.id; entry.savedSnap = currentSnap
      if(existed){onDone();if(!fromDisappear)dismiss();return}
      try { await loadOverview(c) } catch (e) { await Dialog.alert({ title: "已保存，但连接测试失败", message: msg(e) }); onDone(); if(!fromDisappear)dismiss(); return }
      try { await loadClashOverview(c) } catch (e) { await Dialog.alert({ title: "已保存，路由器已连接，但代理控制器获取失败", message: msg(e) }) }
      onDone(); if(!fromDisappear)dismiss()
    } catch (e) {
      const text = msg(e)
      if (entry.mounted) setErr(text)
      if (fromDisappear) await Dialog.alert({ title: "保存未完成", message: text })
    } finally { entry.busy=false }
  }

  const showEdit = () => { entry.visit++; entry.helpOpen = false; entry.sceneVis.appear() }
  // Native tab, scene or Help callbacks can arrive just after the editor hides.
  // Consult the live binding rather than the retained destination's selected prop.
  const hideEdit = async () => {
    if (!entry.sceneVis.disappear(Date.now())) return
    const visit = ++entry.visit
    const interrupted = (phase: string) => { if (phase !== "active" && visit === entry.visit) entry.visit++ }
    AppEvents.scenePhase.addListener(interrupted)
    try { await new Promise<void>(resolve => setTimeout(resolve, SceneVisibility.ORDER_WINDOW + 1)) }
    finally { AppEvents.scenePhase.removeListener(interrupted) }
    if (visit === entry.visit && isHomeSelected?.() !== false) return save(true)
  }
  const pageScheme = usePageColorScheme()
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle={initial ? "编辑 OpenWrt" : "添加 OpenWrt"} navigationBarTitleDisplayMode="inline"
    onAppear={showEdit} onDisappear={hideEdit}>
    <Section listRowBackground={panelRowBackground()} header={<Text>基本信息</Text>}>
      <TextField title="名称" value={name} onChanged={change("name",setName)} prompt="例如：家庭路由" />
      <TextField title="地址" value={host} onChanged={editHost} prompt="IP、域名或 LuCI 网址" autocorrectionDisabled textInputAutocapitalization="never" />
      <TextField title="端口" value={port} onChanged={change("port",setPort)} prompt="80" keyboardType="numberPad" autocorrectionDisabled textInputAutocapitalization="never" />
      <Toggle title="启用 SSL (HTTPS)" value={https} onChanged={toggleHttps} />
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>认证</Text>}>
      <TextField title="用户名" value={username} onChanged={change("username",setUsername)} prompt="root" autocorrectionDisabled textInputAutocapitalization="never" />
      <SecureField title="密码" value={password} onChanged={change("password",setPassword)} prompt="LuCI 登录密码" />
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>插件配置</Text>}>
      <Picker title="插件" pickerStyle="segmented" value={plugin} onChanged={(v: string) => change("plugin",setPlugin)(v as Plugin)}>
        {PLUGINS.map(([v, l]) => <Text key={v} tag={v}>{l}</Text>)}
      </Picker>
      <Toggle title="内核 HTTPS" value={chttps} onChanged={change("chttps",setChttps)} />
      <Text font={12} foregroundStyle={chttps?"secondaryLabel":"systemOrange"}>{chttps?"内核端口须支持 TLS，失败不会回退到 HTTP。":"内核使用 HTTP 明文传输密钥与数据，仅限可信网络。上方 SSL 开关仅用于 LuCI。"}</Text>
      <Toggle title="自动获取配置" value={auto} onChanged={change("auto",setAuto)} />
      {!auto ? <>
        <TextField title="控制器端口" value={cport} onChanged={change("cport",setCport)} prompt="9090" keyboardType="numberPad" autocorrectionDisabled textInputAutocapitalization="never" />
        <SecureField title="控制器密钥" value={csecret} onChanged={change("csecret",setCsecret)} prompt="Secret（无则留空）" />
      </> : null}
    </Section>
    {err ? <Section listRowBackground={panelRowBackground()}><Text foregroundStyle="systemRed">{err}</Text></Section> : null}
    <Section listRowBackground={panelRowBackground()}>
      <NavigationLink destination={<HelpPage onVisibility={open => { entry.helpOpen = open }} />}><SettingsRow icon="questionmark.circle.fill" color="systemBlue" title="使用说明" subtitle="端口填写、自动配置与安全说明" /></NavigationLink>
    </Section>
  </Form>
}

function SettingsRow({ icon, color, title, subtitle, customIcon }: { icon?: string; color?: string; title: string; subtitle: string; customIcon?: any }) {
  return <HStack spacing={12} padding={{ vertical: 2 }}>
    {customIcon ?? <IconBadge icon={icon!} color={color!} size={30} />}
    <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font={15} fontWeight="medium" foregroundStyle="label">{title}</Text>
      <Text font={11.5} foregroundStyle="secondaryLabel" lineLimit={1}>{subtitle}</Text>
    </VStack>
  </HStack>
}
const HOME_TITLES: Record<HomeCardId, string> = {
  cpu: "CPU", up: "上传", down: "下载", ram: "内存", load: "负载", disk: "磁盘", connections: "活动连接",
}
const HOME_ICONS: Record<HomeCardId | HomeRow, [string, string]> = {
  cpu: ["cpu", "#3485eb"], traffic: ["arrow.up.arrow.down", "#2dbf82"], resources: ["rectangle.split.2x1", "#9b6be3"],
  up: ["arrow.up", "#2dbf82"], down: ["arrow.down", "#27b1cf"], ram: ["memorychip", "#9b6be3"],
  load: ["speedometer", "#d97706"], disk: ["internaldrive", "#00a8b5"], connections: ["link", "#5856d6"],
}
function layoutIcon(id: HomeRow | HomeCardId, visible = true) {
  const [icon, color] = HOME_ICONS[id]
  return <IconBadge icon={icon} color={visible ? color : "systemGray"} size={28}/>
}
const HOME_ROW_HEIGHT = 48
type HomeDrag = { from: number; to: number; offset: number }
type HomeDragEvent = { translation: { height: number }; startLocation: { x: number; y: number } }
function HomeLayoutPage() {
  const pageScheme = usePageColorScheme()
  const { homeLayout } = usePreferences(["homeLayout"])
  const [layoutRevision, setLayoutRevision] = useState(0)
  const [drag, setDrag] = useState<HomeDrag | null>(null)
  const [touch] = useState({ current: null as { row: HomeRow; x: number; y: number } | null, visible: true, foreground: true, scene: new SceneVisibility() })
  const rows = useMemo(() => homeLayout.order.map(id => ({ id, cards: homeRowCards(homeLayout, id) })), [homeLayout])
  const cards = rows.flatMap(r => r.cards)
  function reject(message: string) {
    setLayoutRevision(n => n + 1)
    void Dialog.alert({ message })
  }
  function save(next: HomeLayout) {
    if (next.hidden.length === cards.length) return reject("主页至少保留一张卡片")
    try { savePreferences({ homeLayout: next }) } catch { reject("主页卡片保存失败，请重试") }
  }
  function cancel() {
    touch.current = null
    setDrag(null)
  }
  useEffect(() => {
    const phase = (value: string) => {
      touch.foreground = value === "active"
      if (touch.scene.scene(touch.foreground, Date.now())) touch.visible = true
      if (!touch.foreground) cancel()
    }
    AppEvents.scenePhase.addListener(phase)
    return () => { touch.visible = false; touch.current = null; AppEvents.scenePhase.removeListener(phase) }
  }, [touch])
  const gestures = useMemo(() => rows.map(({ id }, index) => {
    function update(event: HomeDragEvent, ended: boolean) {
      if (!touch.visible || !touch.foreground) return
      const { x, y } = event.startLocation
      if (!touch.current && !ended) touch.current = { row: id, x, y }
      const current = touch.current
      if (!current || current.row !== id || current.x !== x || current.y !== y) return
      const height = event.translation.height
      if (!Number.isFinite(height)) return cancel()
      const offset = Math.max(-index * HOME_ROW_HEIGHT, Math.min(height, (rows.length - 1 - index) * HOME_ROW_HEIGHT))
      const to = Math.round(index + offset / HOME_ROW_HEIGHT)
      if (!ended) {
        setDrag({ from: index, to, offset })
        return
      }
      cancel()
      if (to === index) return
      const next = getPreferences().homeLayout
      if (rows.some((row, i) => next.order[i] !== row.id)) return
      next.order.splice(index, 1)
      next.order.splice(to, 0, id)
      save(next)
    }
    return {
      minDistance: 0, coordinateSpace: "global" as const,
      onChanged: (event: HomeDragEvent) => update(event, false),
      onEnded: (event: HomeDragEvent) => update(event, true),
    }
  }), [rows])
  function rowOffset(index: number) {
    if (!drag) return 0
    if (index === drag.from) return drag.offset
    if (index > drag.from && index <= drag.to) return -HOME_ROW_HEIGHT
    if (index < drag.from && index >= drag.to) return HOME_ROW_HEIGHT
    return 0
  }
  function reverse(row: HomeRow) {
    const next = getPreferences().homeLayout
    next.reversed = next.reversed.includes(row) ? next.reversed.filter(r => r !== row) : [...next.reversed, row]
    save(next)
  }
  function show(id: HomeCardId, visible: boolean) {
    const next = getPreferences().homeLayout
    next.hidden = next.hidden.filter(card => card !== id)
    if (!visible) next.hidden.push(id)
    save(next)
  }
  return <ScrollView {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} navigationTitle="主页卡片" navigationBarTitleDisplayMode="inline"
    scrollDisabled={drag !== null} onAppear={() => { touch.scene.appear(); touch.visible = true }} onDisappear={() => { if (touch.visible) touch.scene.disappear(Date.now()); touch.visible = false; cancel() }}>
    <VStack alignment="leading" spacing={9} modifiers={scrollSurface(18)}>
      <Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{horizontal:14}}>排列顺序</Text>
      <VStack spacing={0} padding={{horizontal:14,vertical:4}} background={<RoundedRectangle cornerRadius={16} fill={CARD_BG} stroke={CARD_STROKE}/>}>
        {rows.map(({ id, cards }, index) => {
          const title = cards.map(card => HOME_TITLES[card]).join(" · ")
          const moving = drag?.from === index, offset = { x: 0, y: rowOffset(index) }
          return <ZStack key={id} alignment="trailing" zIndex={moving ? 1 : 0} frame={{height:HOME_ROW_HEIGHT}}>
            {index < rows.length - 1 ? <VStack spacing={0}><Spacer/><Divider padding={{leading:40}}/></VStack> : null}
            <VStack spacing={0} frame={{minWidth:0,maxWidth:"infinity",minHeight:HOME_ROW_HEIGHT,maxHeight:HOME_ROW_HEIGHT}}
              background="clear" contentShape="rect" onDragGesture={gestures[index]}>
              <HStack spacing={12} frame={{minWidth:0,maxWidth:"infinity",minHeight:HOME_ROW_HEIGHT,maxHeight:HOME_ROW_HEIGHT,alignment:"leading"}}
                background={<RoundedRectangle cornerRadius={10} fill={moving ? CARD_BG : "clear"}/>} offset={offset}>
                {layoutIcon(id)}
                <Text font={15} fontWeight="medium" foregroundStyle="label" lineLimit={1} minimumScaleFactor={0.82}
                  frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}} padding={{trailing:cards.length > 1 ? 68 : 0}}>{title}</Text>
              </HStack>
            </VStack>
            {cards.length > 1 ? <Button accessibilityLabel={`交换${title}`} buttonStyle="plain"
              offset={offset} action={() => { if (!touch.current) reverse(id) }}>
              <HStack spacing={4} foregroundStyle="systemBlue" padding={{horizontal:9,vertical:6}}
                background={<RoundedRectangle cornerRadius={9} fill={tintSurface("systemBlue")}/>}>
                <Image systemName="arrow.left.arrow.right" font={11} fontWeight="semibold"/>
                <Text font={12} fontWeight="medium" lineLimit={1}>交换</Text>
              </HStack>
            </Button> : null}
          </ZStack>
        })}
      </VStack>
      <Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{horizontal:14,top:14}}>显示卡片</Text>
      <VStack spacing={0} padding={{horizontal:14,vertical:4}} background={<RoundedRectangle cornerRadius={16} fill={CARD_BG} stroke={CARD_STROKE}/>}>
        {cards.map((id,index) => {
          const visible = !homeLayout.hidden.includes(id)
          return <VStack key={id} spacing={0}>
            <HStack spacing={12} frame={{minHeight:HOME_ROW_HEIGHT}}>
              {layoutIcon(id,visible)}
              <Toggle key={`${id}:${layoutRevision}`} title={HOME_TITLES[id]} value={visible} font={15} fontWeight="medium" foregroundStyle={visible ? "label" : "secondaryLabel"}
                disabled={drag !== null || (visible && homeLayout.hidden.length === cards.length - 1)} onChanged={(value: boolean) => show(id, value)}/>
            </HStack>
            {index < cards.length - 1 ? <Divider padding={{leading:40}}/> : null}
          </VStack>
        })}
      </VStack>
      <Button accessibilityLabel="恢复默认布局" buttonStyle="plain" disabled={drag !== null} padding={{top:12}} action={() => save(DEFAULTS.homeLayout)}>
        <HStack spacing={7} foregroundStyle="systemBlue" frame={{maxWidth:"infinity",minHeight:48}}
          background={<RoundedRectangle cornerRadius={16} fill={CARD_BG} stroke={CARD_STROKE}/>}>
          <Image systemName="arrow.counterclockwise" font={14} fontWeight="medium"/>
          <Text font={15} fontWeight="medium">恢复默认布局</Text>
        </HStack>
      </Button>
    </VStack>
  </ScrollView>
}
const panelRoutes: Record<string, [WrtPanel,string,string,string]> = {
  "status/overview": ["overview", "gauge.with.dots.needle.50percent", "systemGreen", "设备、固件、运行时间与内存"],
  "status/routes": ["routes", "arrow.triangle.branch", "systemBlue", "接口路由与下一跳"],
  "status/routesj": ["routes", "arrow.triangle.branch", "systemBlue", "接口路由与下一跳"],
  "system/system": ["system", "gearshape", "systemOrange", "主机名与时区 · 只读"],
  "system/startup": ["startup", "power", "systemGreen", "开机启动与运行状态 · 只读"],
  "system/mounts": ["mounts", "internaldrive", "systemTeal", "挂载设备与可用空间 · 只读"],
  "network/wireless": ["wireless", "wifi", "systemBlue", "无线设备、频段与信道 · 只读"],
}
function WrtPanelPage({active,panel,title}:{active:Controller;panel:WrtPanel;title:string}) {
  const page=useDetailPage(),pageScheme=usePageColorScheme(page)
  const [revision,setRevision]=useState(0),[limit,setLimit]=useState(80)
  const {value:rows,error}=useRouterDetail(active,`panel:${panel}`,()=>loadWrtPanel(active,panel),revision,0,page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle={title} navigationBarTitleDisplayMode="inline"
    onAppear={page.onAppear} onDisappear={page.onDisappear} toolbar={{topBarTrailing:<Button title="刷新" systemImage="arrow.clockwise" action={()=>setRevision(n=>n+1)}/>}}>
    <Section listRowBackground={panelRowBackground()}>
      {error?<Text foregroundStyle="systemOrange" font={13}>{error}</Text>:null}
      {!rows&&!error?<Text foregroundStyle="secondaryLabel">正在读取…</Text>:null}
      {rows?.length===0?<Text foregroundStyle="secondaryLabel">暂无数据</Text>:null}
      {rows?.slice(0,limit).map((r,i)=><HStack key={`${r.title}:${i}`} spacing={12} padding={{vertical:3}}>
        <Text font={14} fontWeight="medium" foregroundStyle="label" fixedSize={{horizontal:false,vertical:true}}>{r.title}</Text>
        <Text font={13} foregroundStyle="secondaryLabel" multilineTextAlignment="trailing" fixedSize={{horizontal:false,vertical:true}} frame={{minWidth:0,maxWidth:"infinity",alignment:"trailing"}}>{r.value}</Text>
      </HStack>)}
      {rows&&rows.length>limit?<Button title="显示更多" action={()=>setLimit(n=>n+80)}/>:null}
    </Section>
  </Form>
}
const nativeMenu: LuCIGroup[] = [
  { key: "status", title: "状态", items: [{ key: "leases", title: "在线设备", readonly: false }] },
  { key: "system", title: "系统", items: [{ key: "package-manager", title: "软件管理", readonly: false }] },
  { key: "services", title: "服务", items: [
    { key: "dockerman", title: "Docker 管理", readonly: false },
    { key: "frpc", title: "FRP 管理", readonly: false },
  ] },
  { key: "network", title: "网络", items: [{ key: "network", title: "网络接口", readonly: false }] },
]
function prefetchLuCIMenu(c: Controller) {
  if (peekDetail<LuCIGroup[]>(c, "luciMenu") !== undefined) return
  let alive = true
  void readDetail(c, "luciMenu", current => loadLuCIMenu(c, current), () => alive).catch(() => {})
  return () => { alive = false }
}
function useLuCIMenu(active: Controller | null) {
  const source = active?.kind === "openwrt" ? overviewSource(active) : ""
  const [owner] = useState({ visible: false, foreground: true, source, visit: 0, busy: false, mounted: true, scene: new SceneVisibility() })
  const [view, setView] = useState({ source: "", error: false })
  const cached = active && source ? peekDetail<LuCIGroup[]>(active, "luciMenu") : undefined
  if (owner.source !== source) { owner.source = source; owner.visit++; owner.busy = false }
  const current = () => !!active && !!source && owner.mounted && owner.visible && owner.foreground && owner.source === source && overviewSource(active) === source
  async function refresh() {
    if (!active || !current() || owner.busy) return
    const visit = ++owner.visit, valid = () => current() && owner.visit === visit
    owner.busy = true
    try {
      await readDetail(active, "luciMenu", current => loadLuCIMenu(active, current), valid)
      if (valid()) setView({ source, error: false })
    } catch {
      if (valid()) setView({ source, error: true })
    } finally { if (owner.visit === visit) owner.busy = false }
  }
  const cancel = () => { owner.visit++; owner.busy = false }
  useEffect(() => () => { owner.mounted = false }, [])
  useEffect(() => {
    const phase = (value: string) => {
      owner.foreground = value === "active"
      if (owner.scene.scene(owner.foreground, Date.now())) owner.visible = true
      if (owner.foreground) void refresh(); else cancel()
    }
    AppEvents.scenePhase.addListener(phase)
    void refresh()
    return () => { cancel(); AppEvents.scenePhase.removeListener(phase) }
  }, [source])
  return {
    groups: cached, error: view.source === source && view.error,
    refresh, appear: () => { owner.scene.appear(); owner.visible = true; void refresh() },
    disappear: () => { if (owner.visible) owner.scene.disappear(Date.now()); owner.visible = false; cancel() },
  }
}
function SettingsPage({ active, onChanged, isHomeSelected, onOpenMore }: { active: Controller | null; onChanged: () => void; isHomeSelected?: () => boolean; onOpenMore: () => void }) {
  const [revealed, setRevealed] = useState<string[]>([])
  const [list, setList] = useState(() => listControllers())
  const [removedIds, setRemovedIds] = useState<string[]>([])
  useEffect(() => onControllerRemoved(id => setRemovedIds(ids => ids.includes(id) ? ids : [...ids, id])), [])
  // A pushed native destination can retain the original props after an edit.
  const shownActive = active && !removedIds.includes(active.id) ? (list.find(c => c.id === active.id) ?? active) : (list[0] ?? null)
  useEffect(()=>shownActive?prefetchRouterDetails(shownActive):undefined,[shownActive?overviewSource(shownActive):""])
  const reload = () => { setList(listControllers()); onChanged() }

  function remove(id: string) {
    let cleaned: boolean
    try { cleaned = removeController(id) }
    catch { void Dialog.alert({ message: "控制器删除失败，请检查本地存储后重试" }); return }
    setList(listControllers())
    setTimeout(onChanged, 500)
    if (!cleaned) void Dialog.alert({ message: "控制器已删除，但部分本地凭据或缓存未能清除" })
  }

  const pageScheme = usePageColorScheme()
  const menu = useLuCIMenu(shownActive)
  function menuRow(c: Controller, group: string, item: LuCIEntry, seen: Set<string>) {
    function first(target:string){
      if(seen.has(target))return false
      seen.add(target)
      return true
    }
    const key = item.key, id = `${group}/${key}`, source = overviewSource(c)
    const route = panelRoutes[id]
    if (route && first(route[0])) {
      const [panel,icon,color,subtitle] = route
      return <NavigationLink key={id} destination={<WrtPanelPage key={`${source}:${panel}`} active={c} panel={panel} title={item.title}/>}>
        <SettingsRow icon={icon} color={color} title={item.title} subtitle={subtitle}/>
      </NavigationLink>
    }
    if (id === "services/nikki" && !item.readonly && c.plugin === "nikki")
      return <Button key={id} accessibilityLabel="Nikki" buttonStyle="plain" action={() => {
        const current = getActive()
        if (isHomeSelected?.() !== false && current?.plugin === "nikki" && overviewSource(current) === source) onOpenMore()
      }}>
        <HStack spacing={8}>
          <SettingsRow icon="point.3.connected.trianglepath.dotted" color="systemPurple" title="Nikki" subtitle="运行状态、配置、订阅与规则"/>
          <Image systemName="chevron.right" font={12} fontWeight="semibold" foregroundStyle="tertiaryLabel"/>
        </HStack>
      </Button>
    if (group === "status" && ["leases", "clients", "devices", "dhcpleases"].includes(key) && first("leases"))
      return <NavigationLink key={id} destination={<WrtLeasesPage key={source} active={c} version={0} />}><SettingsRow icon="laptopcomputer.and.iphone" color="systemGreen" title="在线设备" subtitle="DHCP 租约与局域网终端" /></NavigationLink>
    if (group === "network" && ["network", "interfaces"].includes(key) && first("interfaces"))
      return <NavigationLink key={id} destination={<WrtInterfacesPage key={source} active={c} version={0} />}><SettingsRow icon="network" color="systemBlue" title="网络接口" subtitle="WAN / LAN 连接状态与 IPv4" /></NavigationLink>
    if (!item.readonly && group === "system" && ["package-manager", "opkg", "software"].includes(key) && first("software"))
      return <NavigationLink key={id} destination={<SoftwarePage key={source} active={c} />}><SettingsRow icon="shippingbox" color="systemOrange" title="软件管理" subtitle="已安装软件包与可用更新" /></NavigationLink>
    if (!item.readonly && group === "services" && ["docker", "dockerman", "dockerman-js"].includes(key) && first("docker"))
      return <NavigationLink key={id} destination={<DockerPage key={source} active={c} />}><SettingsRow title="Docker 管理" subtitle="容器、镜像与引擎参数" customIcon={<ZStack frame={{ width: 30, height: 30 }} background={<RoundedRectangle cornerRadius={9} fill={tintSurface("#2496ed", 0.12, 0.22)} />}><DockerLogo size={20} /></ZStack>} /></NavigationLink>
    if (!item.readonly && group === "services" && ["frpc", "frp", "frp-client"].includes(key) && first("frp"))
      return <NavigationLink key={id} destination={<FrpPage key={source} active={c} />}><SettingsRow icon="arrow.left.arrow.right" color="systemIndigo" title="FRP 管理" subtitle="内网穿透服务与转发规则" /></NavigationLink>
    return null
  }
  function menuGroup(c: Controller, group: LuCIGroup) {
    const seen=new Set<string>()
    const rows = group.items.map(item => menuRow(c, group.key, item, seen)).filter(row => row !== null)
    const showLeases = group.key === "status" && seen.has("overview") && !seen.has("leases")
    if (!rows.length) return null
    return <Section listRowBackground={panelRowBackground()} key={group.key} header={<Text>{group.title}</Text>}>
      {rows}
      {showLeases ? menuRow(c, group.key, nativeMenu[0].items[0], seen) : null}
    </Section>
  }
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="面板设置" navigationBarTitleDisplayMode="inline"
    onAppear={menu.appear} onDisappear={menu.disappear} refreshable={shownActive?.kind === "openwrt" ? menu.refresh : undefined}>
    <Section listRowBackground={panelRowBackground()} header={<HStack><Text>OpenWrt</Text><Spacer /><Text font={11} fontWeight="medium" foregroundStyle="secondaryLabel" padding={{ horizontal: 7, vertical: 2 }} background={<RoundedRectangle cornerRadius={6} fill="tertiarySystemFill" />}>{`v${VERSION}`}</Text></HStack>}>
      {list.map(c => {
        const health = controllerHealth[c.id], offline = health === false, current = shownActive?.id === c.id
        const name = c.name === c.host ? (offline && !revealed.includes(c.id) ? "OpenWrt" : maskUrl(c.name)) : c.name
        const badgeColor = offline ? "systemRed" : health === true ? "systemBlue" : "systemGray"
        const pluginLabel = c.plugin ? (PLUGINS.find(([k]) => k === c.plugin)?.[1] ?? c.plugin) : undefined
        return <NavigationLink key={c.id} destination={<EditController initial={c} onDone={reload} isHomeSelected={isHomeSelected} />}
          contextMenu={offline && !revealed.includes(c.id) ? {menuItems:<Button title="展开地址" action={() => setRevealed(ids => ids.includes(c.id) ? ids : [...ids, c.id])} />} : undefined}
          trailingSwipeActions={{ allowsFullSwipe: false, actions: [<Button title="删除" tint="systemRed" action={() => remove(c.id)} />] }}>
          <HStack spacing={12} padding={{ vertical: 3 }}>
            <IconBadge icon="server.rack" color={badgeColor} size={34} />
            <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <HStack spacing={6}>
                <Text font={15.5} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{name}</Text>
                <Circle fill={offline ? "systemRed" : health === true ? "systemGreen" : "tertiaryLabel"} frame={{ width: 6, height: 6 }} />
                {pluginLabel ? <Text font={10.5} fontWeight="medium" foregroundStyle="systemBlue" padding={{ horizontal: 6, vertical: 2 }} background={<RoundedRectangle cornerRadius={5} fill={tintSurface("systemBlue", 0.11, 0.22)} />}>{pluginLabel}</Text> : null}
                {current && list.length > 1 ? <Text font={10.5} fontWeight="medium" foregroundStyle="systemGreen" padding={{ horizontal: 6, vertical: 2 }} background={<RoundedRectangle cornerRadius={5} fill={tintSurface("systemGreen", 0.11, 0.22)} />}>当前</Text> : null}
              </HStack>
              {offline && !revealed.includes(c.id)
                ? <Text font={12} foregroundStyle="secondaryLabel">连接失败 · 长按菜单展开地址</Text>
                : <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{maskUrl(c.url)}</Text>}
            </VStack>
          </HStack>
        </NavigationLink>
      })}
      <NavigationLink destination={<EditController onDone={reload} isHomeSelected={isHomeSelected} />}>
        <HStack spacing={12} padding={{ vertical: 2 }}>
          <IconBadge icon="plus" color="systemBlue" size={30} />
          <Text font={15} fontWeight="medium" foregroundStyle="systemBlue">添加 OpenWrt</Text>
        </HStack>
      </NavigationLink>
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>卡片设置</Text>}>
      <NavigationLink destination={<HomeLayoutPage />}><SettingsRow icon="rectangle.grid.2x2" color="systemIndigo" title="主页卡片" subtitle="选择显示的卡片，调整排列顺序" /></NavigationLink>
    </Section>
    {shownActive?.kind === "openwrt" ? <>
      {!menu.groups && !menu.error ? <Section listRowBackground={panelRowBackground()}>
        <HStack spacing={9}><ProgressView controlSize="small"/><Text font={13} foregroundStyle="secondaryLabel">正在读取菜单…</Text></HStack>
      </Section> : null}
      {menu.error || menu.groups?.length === 0 ? <Section listRowBackground={panelRowBackground()}>
        <HStack><Text font={13} foregroundStyle="secondaryLabel">{menu.error ? "LuCI 菜单读取失败" : "当前账号没有可见菜单"}</Text><Spacer/>
          <Button title="重试" buttonStyle="borderless" action={menu.refresh}/>
        </HStack>
      </Section> : null}
      {(menu.groups ?? (menu.error ? nativeMenu : [])).map(group => menuGroup(shownActive, group))}
    </> : null}
    <PanelSettingsSections />
  </Form>
}

type RootTab = "home" | "proxies" | "rules" | "connections" | "more"
function MorePage({ active, version = 0, onChanged, onClose, selected = true, isMoreSelected }: { isMoreSelected?: () => boolean; active: Controller | null; version?: number; onChanged: () => void; onClose?: () => void; selected?: boolean }) {
  return <DashboardMorePage isMoreSelected={isMoreSelected} selected={selected} active={active} version={version} onChanged={onChanged} onClose={onClose} />
}
const tabBackground = { visibility: "hidden" as const, bars: ["tabBar" as const] }
function Root() {
  useEffect(observeDetailsPhase,[])
  const dismiss = Navigation.useDismiss()
  const [version, setVersion] = useState(0)
  const selection = useObservable<RootTab>(() => { const p = getPreferences().defaultPage; return p === "overview" ? "home" : p })
  // Native TabView updates the binding without necessarily rebuilding this
  // already-retained JS owner. Explicitly invalidate derived selected props.
  const [, refreshSelection] = useState(0)
  useEffect(() => {
    const changed = () => refreshSelection(n => n + 1)
    // Re-read the native binding on resume as well; a retained JS tree must not
    // keep the lazy NavigationStack empty after missed/coalesced invalidations.
    const phaseChanged = (phase: "active" | "inactive" | "background") => { if (phase === "active") changed() }
    selection.subscribe(changed)
    AppEvents.scenePhase.addListener(phaseChanged)
    return () => { selection.unsubscribe(changed); AppEvents.scenePhase.removeListener(phaseChanged) }
  }, [selection])
  const tab = selection.value
  const isHomeSelected = useMemo(() => () => selection.value === "home", [selection])
  const isMoreSelected = useMemo(() => () => selection.value === "more", [selection])
  const openMore = useMemo(() => () => selection.setValue("more"), [selection])
  const active = getActive(), bump = () => { setVersion(v => v + 1) }
  const homeSource = active ? overviewSource(active) : ""
  useEffect(()=>{selectDetailsSource(active)},[homeSource])
  const foreground = useForeground()
  useEffect(() => {
    return foreground && active?.kind === "openwrt" ? prefetchLuCIMenu(active) : undefined
  }, [homeSource, foreground])
  useEffect(() => {
    if (!active || active.kind !== "openwrt") return
    return startOverviewSampling(active, foreground)
  }, [homeSource, active?.plugin, active?.auto, active?.cport])
  const tabKey = active ? sourceKey(active) : "empty"
  useEffect(() => { prefetchProxies(active); prefetchRules(active); prefetchConnections(active); prefetchMoreVersions(active) }, [tabKey, version])

  const background = tab === "home" ? OVERVIEW_BG : HOME_BG
  return <TabView background={<RoundedRectangle cornerRadius={0} fill={background} ignoresSafeArea={{regions:"container",edges:"vertical"}}/>} selection={selection} symbolVariant="none" font={14} foregroundStyle={MAIN_FG}>
    <Tab key="home" title="主页" systemImage="apple.homekit" value="home">
      <NavigationStack toolbarBackgroundVisibility={tabBackground} key="home-stack" background={OVERVIEW_BG}>
        <OverviewPage selected={tab === "home"} isHomeSelected={isHomeSelected} onOpenMore={openMore} key="home:root" active={active} version={version} onSwitch={bump} onClose={dismiss} onOpenConnections={() => selection.setValue("connections")} />
      </NavigationStack>
    </Tab>
    <Tab key="proxies" title="代理" systemImage="network" value="proxies">
      <NavigationStack toolbarBackgroundVisibility={tabBackground} key="proxies-stack" background={HOME_BG}>
        {tab === "proxies" ? <ProxiesPage selected onClose={dismiss} key={`proxies:${tabKey}`} active={active} version={version} /> : null}
      </NavigationStack>
    </Tab>
    <Tab key="rules" title="规则" systemImage="shuffle" value="rules">
      <NavigationStack toolbarBackgroundVisibility={tabBackground} key="rules-stack" background={HOME_BG}>
        {tab === "rules" ? <RulesPage selected onClose={dismiss} key={`rules:${tabKey}`} active={active} version={version} /> : null}
      </NavigationStack>
    </Tab>
    <Tab key="connections" title="连接" systemImage="arrowshape.zigzag.forward" value="connections">
      <NavigationStack toolbarBackgroundVisibility={tabBackground} key="connections-stack" background={HOME_BG}>
        {/* Native selection can reveal this stack before Root's JS update.
            Keep its shell/content present; selected/visibility own polling, not mounting.
            Full source identity prevents a retained first frame from showing another endpoint. */}
        <ConnectionsPage selected={tab === "connections"} onClose={dismiss} key={`connections:${tabKey}`} active={active} version={version} />
      </NavigationStack>
    </Tab>
    <Tab key="more" title="更多" systemImage="square.split.2x2" value="more">
      <NavigationStack toolbarBackgroundVisibility={tabBackground} key="more-stack" background="systemGroupedBackground" scrollContentBackground="hidden">
        <MorePage isMoreSelected={isMoreSelected} selected={tab === "more"} onClose={dismiss} key={`more:${tabKey}`} active={active} version={version} onChanged={bump} />
      </NavigationStack>
    </Tab>
  </TabView>
}

// Keep navigation content identity stable when the appearance shell updates.
function AppearanceRoot() {
  const prefs = usePreferences(["theme"])
  const [content] = useState(() => <Root />)
  return <ZStack preferredColorScheme={prefs.theme === "system" ? undefined : prefs.theme} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>{content}</ZStack>
}

async function run() {
  recordEvent("start", true)
  // Begin the proxy request before the first screen exists so a proxy launch page has data sooner.
  prefetchProxies(getActive())
  prefetchRules(getActive())
  prefetchConnections(getActive())
  prefetchMoreVersions(getActive())
  await Navigation.present({ element: <AppearanceRoot />, modalPresentationStyle: "fullScreen" })
  Script.exit()
}
run()
