import { LogCenterPage } from "./nikki-logs"
import { ConnectionAxis, ConnectionBucket, TransferMetric, groupConnections, rankTransfers, transferValue } from "./dashboard-model"
import { EXIT_SERVICES, regionFlag, ServiceCheck, ServiceGroup, inspectServices } from "./exit-services"
import { FinalReport, aiPurityReader, refreshConnectivity, finalSnapshot, parseFinalSnapshot, finalText } from "./ip-final"
import { displayExitIP, exitPrivacy, saveExitPrivacy } from "./exit-network"
import { checkPhoneExit, ExitInfo, Quota, nikkiQuota, NikkiManagement, NikkiSubscription, NikkiRule, NikkiFile, NikkiManagementError, NikkiCommitUnknown, NIKKI_RULE_TYPES, nikkiRuleSupportsNoResolve, loadNikkiManagement, saveNikkiSubscription, deleteNikkiSubscription, updateNikkiSubscription, saveNikkiRule, deleteNikkiRule, setNikkiRulesEnabled, reorderNikkiRules, selectNikkiProfile, readNikkiFile, saveNikkiFile } from "./api"
import { rootToolbar } from "./root-toolbar"
import { Map as ExitMap, MapCircle, MapCompass, MapScaleView, Marker, AppEvents, SVG, Button, Divider, HStack, VStack, Text, Image, Circle, RoundedRectangle, Spacer, ScrollView, LazyVStack, NavigationLink, Menu, Picker, TextField, Toggle, Form, Section, ProgressView, Editor, modifiers, useState, useEffect, useMemo } from "scripting"
import { pinDashboardKernel, providerUpdatesInFlight, ProxyNodeConnections, loadProxyNodeConnections, TimedGroup, ProxyTestTarget, ProxyNodeDetail, loadProxyNode, testProxyNode, proxyNodeError, Controller, Group, Conn, Rule, Provider, setRuleDisabled, closeRuleConnections, ruleToggleSupported, loadGroups, testGroup, selectProxy, ProxySwitchedDisconnectError, loadProviders, providerLoadError, providerUpdateError, updateProvider, loadRules, loadConnections, closeConnection, closeAllConnections, fmtBytes, fmtSpeed, fmtUptime, delayColor, loadRuntimeVersions, checkCoreUpdate, loadNikkiRuntime, NikkiRuntime, verifyCoreRestart, upgradeCoreAndVerify, loadConfig, setMode as setControllerMode, nikkiService, coreActionMayHaveExecuted, nikkiServiceErrorText, nikkiServiceNeedsVerification, verifyNikkiService, coreAction, CoreAction, queryDNS, isValidDnsQuery, overviewSource, controllerAuthTag, onControllerRemoved } from "./api"
import { usePreferences, usePageColorScheme, panelRowBackground, KernelConfigPage, updatePreference, Choice, ThresholdRange, TestTimeoutField, TestURLField } from "./settings-ui"
import { pageBars, scrollSurface, HOME_BG, CARD_BG, CARD_RADIUS, CARD_STROKE, IconBadge, StatusPill, MiniPill, BentoStat, UsageBar, tintSurface } from "./home-ui"
import { NODE_SORT_OPTIONS, getPreferences, cachedIcon, readCachedIcon } from "./preferences"
import { selectable, sortedNodes, historyFor, SceneVisibility, ConnectionRefreshDiagnostic, filterConnections, clientLabels, saveClientLabel, sourceKey, confirmed } from "./dashboard-model"

function formatAgo(timestampMs: number, now = Date.now()) {
  const m = Math.max(0, Math.floor((now - timestampMs) / 60000))
  return m < 1 ? "刚刚" : m < 60 ? `${m}分钟前` : m < 1440 ? `${Math.floor(m / 60)}小时前` : `${Math.floor(m / 1440)}天前`
}
const CONN_SORT_FNS: Record<string, (a: Conn, b: Conn) => number> = {
  new: (a, b) => (b.start || 0) - (a.start || 0),
  old: (a, b) => (a.start || 0) - (b.start || 0),
  down: (a, b) => (b.downSpeed ?? 0) - (a.downSpeed ?? 0),
  up: (a, b) => (b.upSpeed ?? 0) - (a.upSpeed ?? 0),
  traffic: (a, b) => (b.up + b.down) - (a.up + a.down),
}

export const safeError = () => "请求未完成：请检查连接、认证与当前内核/Nikki版本支持（404/权限不足可能不支持该操作）。详情不会写入日志。"
async function attempt(fn: () => Promise<any>) { try { await fn() } catch { await Dialog.alert({ title: "操作未完成", message: safeError() }) } }
function Card({children,compact=false,contextMenu,...rest}: {children?:any;animation?:any;transition?:any;compact?:boolean;opacity?:number;contextMenu?:any}) { const content=<VStack {...rest} alignment="leading" spacing={compact?6:10} font={compact?12:14} foregroundStyle="label" modifiers={modifiers().frame({maxWidth:"infinity",alignment:"leading"}).padding({horizontal:compact?13:15,vertical:compact?11:14}).background(<RoundedRectangle cornerRadius={compact?16:CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE}/>)}>{children}</VStack>;return contextMenu?<VStack spacing={0} frame={{maxWidth:"infinity"}} contextMenu={contextMenu}>{content}</VStack>:content }
function Shell({children,title,toolbar,onAppear,onDisappear,animation,background=HOME_BG,overlay,refresh,navigationDestination}:any) {
  const scheme=usePageColorScheme()
  return <ScrollView {...pageBars(scheme,background)} navigationDestination={navigationDestination} {...(refresh?{refreshable:refresh}:{})} overlay={overlay} background={background} navigationTitle={title} navigationBarTitleDisplayMode="inline" toolbar={toolbar} onAppear={onAppear} onDisappear={onDisappear}><LazyVStack animation={animation} spacing={12} modifiers={scrollSurface(10,background)}>{children}</LazyVStack></ScrollView> }
function SectionTitle({children}:{children:string}) { return <HStack padding={{leading:6,top:6,bottom:0}}><Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel">{children}</Text><Spacer/></HStack> }
function Hint({children}:any) { return <Text font={12} foregroundStyle="secondaryLabel">{children}</Text> }
function Chip({title,color="systemBlue",small=false}:{title:string;color?:string;small?:boolean}) { return <Text font={small?10:11} fontWeight="medium" foregroundStyle={color as any} padding={{horizontal:6.5,vertical:3}} background={<RoundedRectangle cornerRadius={6} fill={tintSurface(color,0.11,0.20)}/>}>{title}</Text> }
function Pages({limit,total,more,hideCount=false}:{limit:number;total:number;more:()=>void;hideCount?:boolean}) { if(hideCount&&limit>=total)return null;return <HStack>{hideCount?null:<Hint>{`已展示 ${Math.min(limit,total)} / ${total}`}</Hint>}<Spacer/>{limit<total ? <Button title="加载更多" action={more}/> : null}</HStack> }
function Empty() { return <Hint>尚未添加控制器，请从主页右上角进入设置。</Hint> }
export function GroupIcon({g}:{g:Group}) {
  const p=usePreferences(["customIcons","groupIcons"]), [,setIconRevision]=useState(0), symbol=p.groupIcons[g.name]
  // Read the current source on every render, never a previous URL's async state.
  const url=p.customIcons&&!symbol?g.icon:undefined, image=url?readCachedIcon(url):null
  useEffect(()=>{ let alive=true;if(url&&!readCachedIcon(url)) cachedIcon(url).then(()=>{if(alive)setIconRevision(n=>n+1)}).catch(()=>{});return()=>{alive=false} },[url])
  if (!p.customIcons) return null
  return image ? <Image image={image} resizable scaleToFit frame={{width:28,height:28}}/> : <Image systemName={symbol || "point.3.connected.trianglepath.dotted"} font={14} fontWeight="semibold" foregroundStyle="systemBlue" frame={{width:28,height:28}} background={<RoundedRectangle cornerRadius={8} fill={tintSurface("systemBlue")}/>}/>
}
type DashboardKernel = Awaited<ReturnType<typeof pinDashboardKernel>>
async function matchRuleProviders(c:Controller,items:Provider[],current:()=>boolean){
  const pin=await pinDashboardKernel(c)
  if(!current())return
  const live=await loadProviders(pin.controller,"rules")
  if(!current())return
  const names=new Map(live.map(p=>[p.name,p]))
  if(!pin.current()||items.some(p=>{
    const item=names.get(p.name)
    return !item||item.vehicleType!==p.vehicleType||item.type!==p.type||item.behavior!==p.behavior||item.format!==p.format
  }))throw new Error("规则提供者已变化，请刷新后重试")
  return pin
}
async function updateAllProviders(pin:DashboardKernel,kind:"proxies"|"rules",ps:Provider[],live:()=>boolean){
  const list=ps.filter(x=>["http","file"].includes(x.vehicleType.toLowerCase()))
  if(!list.length)return
  const failed:Array<{name:string;reason:string}>=[]
  const pending=providerUpdatesInFlight(pin.controller,kind)
  const jobs=list.map(({name})=>({name,joined:pending.get(name)?.catch(e=>{failed.push({name,reason:providerUpdateError(e,kind)})})}))
  jobs.sort((a,b)=>Number(!!b.joined)-Number(!!a.joined))
  let cursor=0,stopped=false
  const current=()=>!stopped&&live()&&pin.current()
  const workers=Array.from({length:Math.min(3,list.length)},async()=>{
    while(cursor<list.length&&live()&&!stopped){
      if(!pin.current()&&!await pin.verify())stopped=true
      if(!current()||cursor>=list.length)return
      const item=jobs[cursor++]
      if(item.joined){await item.joined;continue}
      try{await updateProvider(pin.controller,kind,item.name,current)}catch(e){failed.push({name:item.name,reason:providerUpdateError(e,kind)})}
    }
  })
  await Promise.all(workers)
  if(live()&&!stopped&&!pin.current())await pin.verify()
  if(!live())return
  if(!current()){
    await Dialog.alert({title:"更新未确认",message:"内核来源已改变或无法核验，已停止后续更新，请重新确认。"})
    return
  }
  if(failed.length){
    const names=failed.slice(0,4).map(f=>f.name).join("、")+(failed.length>4?` 等 ${failed.length} 项`:"")
    const reasons=Array.from(new Set(failed.map(f=>f.reason))).join("；")
    await Dialog.alert({title:failed.length===list.length?"更新未完成":"部分更新未完成",message:`共 ${list.length} 项，失败 ${failed.length} 项（${names}）：${reasons}`})
  }
}
// Same visual label for provider and Nikki refresh actions; color stays caller-owned.
function providerRefreshLabel(busy:boolean,color:string="systemBlue") {return busy?<ProgressView progressViewStyle="circular" frame={{width:34,height:34}} background={<Circle fill="tertiarySystemFill"/>}/>:<Image systemName="arrow.triangle.2.circlepath" font={14} foregroundStyle={color} frame={{width:34,height:34}} background={<Circle fill="tertiarySystemFill"/>}/>}
function quotaPanel(q?:Quota) {
  if(!q)return null
  const fraction=q.total&&q.used!==undefined?q.used/q.total:undefined
  const color=fraction!==undefined&&fraction>=0.9?"systemOrange":"systemIndigo"
  return <VStack spacing={6} alignment="leading" frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
    <HStack spacing={6}><Text font={13} fontWeight="semibold" foregroundStyle={color}>{q.remaining===undefined?"剩余未提供":`剩余 ${fmtBytes(q.remaining)}`}</Text><Spacer/>{fraction!==undefined?<MiniPill text={`已用 ${(fraction*100).toFixed(1)}%`} color={color}/>:null}</HStack>
    {fraction!==undefined?<UsageBar ratio={fraction} color={color}/>:null}
    <HStack><Hint>{`已用 ${q.used===undefined?"未提供":fmtBytes(q.used)}`}</Hint><Spacer/><Hint>{`总计 ${q.total?fmtBytes(q.total):"未提供"}`}</Hint></HStack>
    <Hint>{`到期 ${q.expire??"未提供"}`}</Hint>
  </VStack>
}
export function ProviderCard({c,p,kind,onChanged,pin,available,showIcon=true}:{showIcon?:boolean;c:Controller;p:Provider;kind:"proxies"|"rules";onChanged:()=>void;pin?:DashboardKernel|null;available?:()=>boolean}) {
  const [busy,setBusy]=useState(false),[guard]=useState({alive:true,busy:false});useEffect(()=>()=>{guard.alive=false},[])
  const key=sourceKey(c),refreshable=["http","file"].includes(p.vehicleType.toLowerCase()), label=p.vehicleType.toLowerCase()==="http"?"远程订阅":p.vehicleType
  const refresh=async()=>{
    const current=()=>guard.alive&&sourceKey(c)===key&&(available?.()??true)
    if(guard.busy||!current()||!refreshable)return
    guard.busy=true;setBusy(true)
    try{
      const target=pin===null?await matchRuleProviders(c,[p],current):pin
      if(!current()||pin===null&&!target)return
      if(target&&!await target.verify()){
        if(current()){onChanged();await Dialog.alert({title:"未更新",message:"内核来源已改变或无法核验，请重新确认。"})}
        return
      }
      await updateProvider(target?.controller??c,kind,p.name,()=>current()&&(!target||target.current()))
      if(current())onChanged()
    }
    catch(e){if(current())await Dialog.alert({title:"更新未完成",message:providerUpdateError(e,kind)})}
    finally{guard.busy=false;if(guard.alive)setBusy(false)}
  }
  if(kind==="rules")return <Card>
    <HStack spacing={10}><IconBadge icon="square.stack.3d.up" color="systemIndigo"/><Text font={16} fontWeight="semibold" frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>{p.name}</Text><Button accessibilityLabel="更新规则提供者" disabled={busy || !refreshable} buttonStyle="plain" action={refresh}>{providerRefreshLabel(busy)}</Button></HStack>
    <HStack spacing={6}><MiniPill text={label}/>{p.behavior?<MiniPill text={p.behavior} color="systemIndigo"/>:null}<Spacer/><MiniPill text={p.count===null?"数量未提供":`${p.count} 条规则`} color={p.count===null?undefined:"systemBlue"}/></HStack>
    <Hint>{p.updatedAt?`更新于 ${formatAgo(Date.parse(p.updatedAt))}`:"更新时间未提供"}</Hint>
    {!refreshable?<Hint>内联/兼容提供者不提供可下载订阅，更新不可用。</Hint>:null}
  </Card>
  return <Card>
    <HStack alignment="top">
      <HStack spacing={8}>
        {showIcon?<IconBadge icon="link" color="systemBlue" size={26}/>:null}
        <VStack alignment="leading" spacing={8}>
          <Text font={16} fontWeight="semibold">{p.name}</Text>
          <HStack spacing={12}><HStack spacing={4}><Image systemName="cloud.fill" font={12} foregroundStyle="secondaryLabel"/><Text font={12} foregroundStyle="secondaryLabel">{label}</Text></HStack><HStack spacing={4}><Image systemName="square.stack.3d.up" font={12} foregroundStyle="secondaryLabel"/><Text font={12} foregroundStyle="secondaryLabel">{p.count===null?"数量未提供":`${p.count} 节点`}</Text></HStack></HStack>
        </VStack>
      </HStack>
      <Spacer/>
      <VStack alignment="trailing" spacing={8}><Button disabled={busy || !refreshable} buttonStyle="plain" action={refresh}>{providerRefreshLabel(busy)}</Button><Text font={11} foregroundStyle="secondaryLabel">{p.updatedAt?`更新于 ${formatAgo(Date.parse(p.updatedAt))}`:"更新时间未提供"}</Text></VStack>
    </HStack>
    {quotaPanel(p.quota)}{!refreshable?<Hint>内联/兼容提供者不提供可下载订阅，更新不可用。</Hint>:null}
  </Card>
}
function setBounded<K,V>(map:Map<K,V>,key:K,value:V,max:number){if(!map.has(key)&&map.size>=max)map.delete(map.keys().next().value!);map.set(key,value)}
// A source can itself extend another source with a |user: or |#auth- suffix.
const delayPrefix=(source:string)=>source+"\u0000"
type DelaySample={delay:number;order:number;at:number}
let delayOrder=0
const DELAY_TTL=300000
const testedDelays=new Map<string,Record<string,DelaySample>>(),testedNodes=new Map<string,DelaySample>()
const nodeDelayListeners=new Map<string,Set<(id:string,sample:DelaySample)=>void>>()
// Aliases for the same resolved leaf share one measurement timeline.
const delayID=(name:string,target?:ProxyTestTarget)=>JSON.stringify([target?.name??name,target?.provider??null])
function publishNodeDelay(source:string,id:string,delay:number,order:number) {
  const key=delayPrefix(source)+id,previous=testedNodes.get(key)
  if(previous&&previous.order>=order)return
  const sample={delay,order,at:Date.now()}
  setBounded(testedNodes,key,sample,512)
  for(const notify of nodeDelayListeners.get(source)??[])notify(id,sample)
}
// Explicit system-colored boxes, independent of Form's platform default grouping.
function NodeDetailBox({title,children}:{title?:string;children?:any}) {
  return <VStack alignment="leading" spacing={8} frame={{maxWidth:"infinity"}}>
    {title?<Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{leading:6}}>{title}</Text>:null}
    <VStack spacing={0} padding={{horizontal:16}} frame={{maxWidth:"infinity"}} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE}/>}>{children}</VStack>
  </VStack>
}
function NodeDetailRow({label,value}:{label:string;value:string}) {
  return <HStack padding={{vertical:14}}><Text font={14} foregroundStyle="label">{label}</Text><Spacer/><Text font={14} foregroundStyle="secondaryLabel">{value}</Text></HStack>
}
function delayHistory(samples:ProxyNodeDetail["history"]) {
  if(!samples.length)return <NodeDetailBox title="延迟历史"><Text font={13} foregroundStyle="secondaryLabel" padding={{vertical:14}}>内核未提供探测记录</Text></NodeDetailBox>
  const valid=samples.map(h=>h.delay).filter(d=>d>0),max=Math.max(1,...valid),timeouts=samples.length-valid.length
  const x=(i:number)=>samples.length===1?150:8+284*i/(samples.length-1)
  const y=(ms:number)=>70-60*ms/max
  const marks=samples.map(({delay},i)=>{
    const pos=x(i),prev=samples[i-1]?.delay
    if(!delay)return `<path d="M${pos-3} 67l6 6m-6 0l6 -6" stroke="#ef4444" stroke-width="2"/>`
    const line=prev?`<line x1="${x(i-1)}" y1="${y(prev)}" x2="${pos}" y2="${y(delay)}" stroke="#3485eb" stroke-width="2"/>`:""
    return line+`<circle cx="${pos}" cy="${y(delay)}" r="3.4" fill="#3485eb"/>`
  }).join("")
  const chart=`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80" viewBox="0 0 300 80"><path d="M6 10H294M6 40H294M6 70H294" stroke="#8e8e93" stroke-opacity="0.25"/>${marks}</svg>`
  return <NodeDetailBox title="延迟历史"><VStack alignment="leading" spacing={8} padding={{vertical:12}} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
    <HStack><Hint>{`最近 ${samples.length} 次 · 从旧到新`}</Hint><Spacer/><MiniPill text={`超时 ${timeouts} 次`} color={timeouts?"systemRed":"systemGreen"}/></HStack>
    <SVG code={chart} resizable frame={{height:80}}/>
    <Text font={12} fontWeight="medium" monospacedDigit>{valid.length?`平均 ${Math.round(valid.reduce((a,b)=>a+b,0)/valid.length)} ms · 最低 ${Math.min(...valid)} · 最高 ${max} ms`:"暂无成功探测"}</Text>
  </VStack></NodeDetailBox>
}
export function ProxyNodeDetailPage({c,name,target}:{c:Controller;name:string;target?:ProxyTestTarget}) {
  const pageScheme = usePageColorScheme()
  const [data,setData]=useState<ProxyNodeDetail|null>(null),[error,setError]=useState(""),[revision,setRevision]=useState(0)
  const [snapshot,setSnapshot]=useState<ProxyNodeConnections|null>(null),[connectionError,setConnectionError]=useState("")
  const source=JSON.stringify([c,controllerAuthTag(c),name,target])
  const [owner]=useState({epoch:0,alive:true,visible:true,source,detail:false,connections:false,vis:new SceneVisibility()})
  if(owner.source!==source){owner.source=source;owner.epoch++}
  // Pending flags survive a native hide; completed (including failed) halves
  // of the snapshot stay intact when the same detail view reappears.
  function readPending(){
    if(!owner.alive||!owner.visible||owner.source!==source||(!owner.detail&&!owner.connections))return
    const epoch=++owner.epoch,current=()=>owner.alive&&owner.visible&&owner.epoch===epoch
    if(owner.detail)void loadProxyNode(c,name,target).then(d=>{if(current()){owner.detail=false;setData(d)}}).catch(e=>{if(current()){owner.detail=false;setError(proxyNodeError(e))}})
    if(owner.connections)void loadProxyNodeConnections(c,target?.name??name).then(d=>{if(current()){owner.connections=false;setSnapshot(d)}}).catch(e=>{if(current()){owner.connections=false;setConnectionError(proxyNodeError(e))}})
  }
  function appear(){
    if(owner.source!==source||!owner.alive)return
    owner.vis.appear()
    if(!owner.visible){owner.visible=true;readPending()}
  }
  function disappear(){
    if(owner.source!==source)return
    owner.vis.disappear(Date.now());owner.visible=false;owner.epoch++
  }
  useEffect(()=>{
    owner.detail=owner.connections=true;setData(null);setError("");setSnapshot(null);setConnectionError("");readPending()
    return()=>{owner.epoch++}
  },[source,revision])
  useEffect(()=>{
    const changed=(phase:"active"|"inactive"|"background")=>{if(owner.vis.scene(phase==="active",Date.now()))appear()}
    AppEvents.scenePhase.addListener(changed);return()=>AppEvents.scenePhase.removeListener(changed)
  },[source])
  useEffect(()=>()=>{owner.alive=false;owner.epoch++},[])
  const refresh=()=>{if(owner.alive&&owner.visible&&owner.source===source)setRevision(n=>n+1)}
  const capability=(v:boolean|undefined)=>v===undefined?"内核未提供":v?"支持":"不支持"
  const aliveColor=data?.alive===undefined?"systemGray":data.alive?"systemGreen":"systemRed"
  const aliveLabel=data?.alive===undefined?"内核未提供":data.alive?"存活":"未存活"
  return <ScrollView {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} navigationTitle={name} navigationBarTitleDisplayMode="inline" onAppear={appear} onDisappear={disappear}>
    <VStack spacing={14} modifiers={scrollSurface(12)}>
      <VStack alignment="leading" spacing={12} padding={16} frame={{maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE}/>}>
        <HStack spacing={12}>
          <IconBadge icon="network" color="systemBlue" size={36}/>
          <VStack alignment="leading" spacing={4} frame={{maxWidth:"infinity",alignment:"leading"}}>
            <Text font={16} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{name}</Text>
            <HStack spacing={6}>
              <MiniPill text={data?.type||"代理节点"} color="systemBlue"/>
              <StatusPill text={aliveLabel} color={aliveColor}/>
            </HStack>
          </VStack>
          <Button accessibilityLabel="刷新快照" buttonStyle="plain" action={refresh}>
            <HStack spacing={4} padding={{horizontal:10,vertical:7}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue",0.12,0.22)}/>}>
              <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" foregroundStyle="systemBlue"/>
              <Text font={12} fontWeight="medium" foregroundStyle="systemBlue">刷新快照</Text>
            </HStack>
          </Button>
        </HStack>
        {data?<HStack spacing={8} frame={{maxWidth:"infinity"}}>
          {(["udp","xudp","tfo","mptcp"] as const).map(key=>{
            const v=data[key],color=v===true?"systemGreen":v===false?"systemGray":"secondaryLabel"
            return <VStack key={key} spacing={3} modifiers={modifiers().padding({vertical:8}).frame({minWidth:0,maxWidth:"infinity",alignment:"center"}).background(<RoundedRectangle cornerRadius={11} fill={v===true?tintSurface("systemGreen",0.10,0.20):"tertiarySystemGroupedBackground"} stroke={CARD_STROKE}/>)}>
              <Text font={10.5} fontWeight="semibold" foregroundStyle="secondaryLabel">{key.toUpperCase()}</Text>
              <Text font={11.5} fontWeight="semibold" foregroundStyle={color as any}>{v===undefined?"未知":v?"支持":"不支持"}</Text>
            </VStack>
          })}
        </HStack>:null}
      </VStack>
      {error?<NodeDetailBox><VStack spacing={8} padding={{vertical:12}}><Text foregroundStyle="systemRed">{error}</Text><Button title="重试" action={refresh}/></VStack></NodeDetailBox>:null}
      {!data&&!error?<NodeDetailBox><Text padding={{vertical:14}} foregroundStyle="secondaryLabel">正在读取代理信息…</Text></NodeDetailBox>:null}
      {data?<>
        <NodeDetailBox title="基本信息"><NodeDetailRow label="代理类型" value={data.type||"内核未提供"}/><Divider/><NodeDetailRow label="UDP 转发" value={capability(data.udp)}/><Divider/><NodeDetailRow label="最近探测状态" value={aliveLabel}/></NodeDetailBox>
        {delayHistory(data.history)}
        <NodeDetailBox title="来源"><NodeDetailRow label="所属订阅" value={target?.provider??"未指定提供者（全局代理接口）"}/>{target&&target.name!==name?<><Divider/><NodeDetailRow label="实际节点" value={target.name}/></>:null}</NodeDetailBox>
        <NodeDetailBox title="协议能力">{(["xudp","tfo","mptcp"] as const).map((key,i)=><VStack key={key} spacing={0} frame={{maxWidth:"infinity"}}>{i?<Divider/>:null}<NodeDetailRow label={key.toUpperCase()} value={capability(data[key])}/></VStack>)}</NodeDetailBox>
      </>:null}
      {connectionError?<NodeDetailBox title="当前关联连接"><VStack spacing={8} padding={{vertical:12}}><Text foregroundStyle="systemRed">{`连接快照读取失败：${connectionError}`}</Text><Button title="重试连接快照" action={refresh}/></VStack></NodeDetailBox>:null}
      {!snapshot&&!connectionError?<NodeDetailBox title="当前关联连接"><Text padding={{vertical:14}} foregroundStyle="secondaryLabel">正在读取连接快照…</Text></NodeDetailBox>:null}
      {snapshot?<>
        <VStack alignment="leading" spacing={8} frame={{maxWidth:"infinity"}}>
          <Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{leading:6}}>当前连接流量</Text>
          <HStack spacing={8} frame={{maxWidth:"infinity"}}>
            <BentoStat label="总计" value={fmtBytes(snapshot.upload+snapshot.download)} color="systemPurple" icon="arrow.up.arrow.down"/>
            <BentoStat label="上传" value={fmtBytes(snapshot.upload)} color="systemBlue" icon="arrow.up"/>
            <BentoStat label="下载" value={fmtBytes(snapshot.download)} color="systemGreen" icon="arrow.down"/>
          </HStack>
        </VStack>
        <NodeDetailBox title="当前关联连接"><NodeDetailRow label="匹配活动连接" value={String(snapshot.connections.length)}/><Divider/><NodeDetailRow label="快照时间" value={new Date(snapshot.at).toLocaleTimeString()}/>
          {!snapshot.connections.length?<Text font={13} foregroundStyle="secondaryLabel" padding={{vertical:16}}>快照中没有同名关联活动连接</Text>:null}
          {snapshot.connections.slice(0,20).map(connection=><VStack key={connection.id} alignment="leading" spacing={6} padding={{vertical:10}} frame={{maxWidth:"infinity"}}><Divider/><HStack spacing={6}><Image systemName="globe" font={11.5} foregroundStyle="systemBlue"/><Text font={14} fontWeight="semibold" lineLimit={1}>{connection.host}</Text></HStack><HStack spacing={6}><MiniPill text={connection.rule||"规则未提供"} color="systemBlue"/><Text font={11.5} foregroundStyle="secondaryLabel" lineLimit={1}>{connection.chain}</Text></HStack><HStack spacing={8}><Text font={11.5} foregroundStyle="secondaryLabel">上传 / 下载</Text><Spacer/><Text font={12} fontWeight="medium" foregroundStyle="systemBlue">{fmtBytes(connection.up)}</Text><Text font={11.5} foregroundStyle="tertiaryLabel">/</Text><Text font={12} fontWeight="medium" foregroundStyle="systemGreen">{fmtBytes(connection.down)}</Text></HStack></VStack>)}
        </NodeDetailBox>
      </>:null}
    </VStack>
  </ScrollView>
}
// The page (not a lazy card/context-menu preview) owns navigation and actions.
export function useProxyNodeActions(c:Controller|null,enabled:boolean) {
  const source=c?JSON.stringify(c)+controllerAuthTag(c):"",[detail,setDetail]=useState<{source:string;name:string;target?:ProxyTestTarget}|null>(null)
  const [busy,setBusy]=useState(""),[notice,setNotice]=useState("")
  const [owner]=useState({source,epoch:0,alive:true,visible:true,pending:false,enabled,busyID:"",failureID:""})
  if(owner.source!==source||owner.enabled!==enabled){owner.source=source;owner.enabled=enabled;owner.epoch++;owner.pending=false}
  useEffect(()=>{setBusy("");setNotice("");setDetail(null)},[source])
  useEffect(()=>{if(!enabled){setBusy("");setNotice("")}},[enabled])
  useEffect(()=>()=>{owner.alive=false;owner.epoch++;owner.pending=false},[])
  const valid=()=>owner.alive&&owner.source===source&&owner.enabled&&!!c&&JSON.stringify(c)+controllerAuthTag(c)===source
  function show(name:string,target?:ProxyTestTarget){if(valid())setDetail({source,name,target:target?{...target}:undefined})}
  async function test(name:string,target?:ProxyTestTarget){
    if(!c||!valid()||!owner.visible||owner.pending)return
    owner.pending=true;const epoch=owner.epoch,controller={...c}
    const current=()=>valid()&&owner.visible&&owner.epoch===epoch
    const id=delayID(name,target),order=++delayOrder;owner.busyID=id;owner.failureID="";setBusy(name);setNotice(`${name}：测速中…`)
    try{const value=await testProxyNode(controller,name,target);if(current()){publishNodeDelay(sourceKey(controller),id,value,order);setNotice(`${name}：${value} ms`)}}
    catch(e){if(current()){owner.failureID=id;setNotice(`${name}：${proxyNodeError(e)}`)}}
    finally{if(current()){owner.pending=false;setBusy("")}}
  }
  const destination={isPresented:!!c&&detail?.source===source,onChanged:(v:boolean)=>{if(!v)setDetail(null)},
    content:c&&detail?.source===source?<ProxyNodeDetailPage key={source+detail.name} c={c} name={detail.name} target={detail.target}/>:<Text/>}
  return {show,test,busy,busyID:busy?owner.busyID:"",failureID:notice&&!busy&&owner.source===source?owner.failureID:"",notice,destination,
    appear:()=>{owner.visible=true},
    disappear:()=>{owner.visible=false;owner.epoch++;if(owner.pending)setNotice("");owner.pending=false;setBusy("")}}
}
type ProxyNodeActions=ReturnType<typeof useProxyNodeActions>
// Native SF Symbols content replacement: no JS timer, rotation modifier,
// Animation factory or state-update wrapper is required for this transition.
export function GroupChevron({expanded}:{expanded:boolean}) {
  return <Image systemName={expanded?"chevron.down":"chevron.right"} contentTransition="symbolEffect" font={12} foregroundStyle="tertiaryLabel" frame={{width:28,height:28}}/>
}
type DisplayGroup=TimedGroup & {selectionUnknown?:boolean}
// Native tab changes dispose the page, not an accepted switch. A new owner must
// wait for the original group write and read its own authoritative snapshot.
const selectionWrites=new Map<string,Map<string,Promise<void>>>()
type SelectionOwner={alive:boolean;ready:Map<string,DisplayGroup>;read:number;unverified:Set<string>
  confirm:(g:DisplayGroup,node:string)=>void;uncertain:(name:string)=>void;refresh?:()=>void
}
export function GroupSection({c,g,onChanged,selection,expanded=false,query="",hideTimeouts=false,nodeActions,autoTest=true,autoCurrent,autoEpoch=0}:{c:Controller;g:DisplayGroup;onChanged:()=>void;selection?:SelectionOwner;expanded?:boolean;query?:string;hideTimeouts?:boolean;nodeActions?:ProxyNodeActions;autoTest?:boolean;autoCurrent?:()=>boolean;autoEpoch?:number}) {
  const prefs=usePreferences(["nodeSort","collapseGesture","customIcons","proxyStyle","delayGreen","delayRed"]),[busy,setBusy]=useState(false),key=sourceKey(c),prefix=delayPrefix(key),storeKey=prefix+g.name
  const ids=useMemo(()=>Object.fromEntries(g.all.map(n=>[n,delayID(n,g.testTargets?.[n])])),[g.all,g.testTargets])
  const targets=useMemo(()=>new Set(Object.values(ids)),[ids]),signature=useMemo(()=>JSON.stringify(ids),[ids])
  const [revision,redraw]=useState(0),[open,setOpen]=useState(false),[nodeLimit,setNodeLimit]=useState(40),[now,setNow]=useState(g.now),[failed,setFailed]=useState<Set<string>>(new Set()),[guard]=useState({alive:true,selecting:false,testing:false,ids,storeKey,issues:new Map<string,{order:number;message:string}>()})
  guard.ids=ids;guard.storeKey=storeKey
  useEffect(()=>()=>{guard.alive=false},[])
  const sameSource=()=>guard.alive&&guard.storeKey===storeKey&&sourceKey(c)===key
  function record(n:string,v:number,order:number){
    const id=ids[n];if(!id||guard.ids[n]!==id||!sameSource())return
    publishNodeDelay(key,id,v,order)
  }
  function probeError(n:string,message:string,order:number){
    const id=ids[n]
    if(!id||guard.ids[n]!==id||!sameSource()||(testedNodes.get(prefix+id)?.order??0)>=order||(guard.issues.get(id)?.order??0)>=order)return
    guard.issues.set(id,{order,message});redraw(v=>v+1)
  }
  const ageBucket=Math.floor(Date.now()/DELAY_TTL)
  const delays=useMemo(()=>{
    const values:Record<string,number>={...g.delays},cached=testedDelays.get(storeKey),at=Date.now()
    for(const n of g.all){
      const id=ids[n],local=cached?.[id],shared=testedNodes.get(prefix+id)
      const sample=shared&&(!local||shared.order>local.order)?shared:local
      if(!sample||at-sample.at>=DELAY_TTL||at<sample.at)continue
      const kernelAt=g.delayTimes?.[n]
      if(kernelAt&&kernelAt>sample.at)continue
      if(local||values[n]===undefined)values[n]=sample.delay
    }
    return values
  },[ids,g.delays,g.delayTimes,storeKey,revision,ageBucket])
  useEffect(()=>{
    for(const id of guard.issues.keys())if(!targets.has(id))guard.issues.delete(id)
    const cached=testedDelays.get(storeKey)
    if(!cached)return
    for(const id of Object.keys(cached))if(!targets.has(id))delete cached[id]
    let recovered=false
    for(const n of g.all){
      const id=ids[n],sample=cached[id]
      if(sample&&((g.delayTimes?.[n]??0)>sample.at||!g.delayTimes?.[n]&&sample.delay===0&&(g.delays[n]??0)>0)){
        delete cached[id];if(testedNodes.get(prefix+id)===sample)testedNodes.delete(prefix+id);recovered=true
      }
    }
    if(recovered)redraw(n=>n+1)
  },[g.delays,g.delayTimes,storeKey,signature])
  const [unverified,setUnverified]=useState(false),unknown=unverified||!!g.selectionUnknown
  useEffect(()=>{if(!guard.selecting){setNow(g.now);setUnverified(false)}},[g]);const d=unknown||guard.issues.has(ids[now])?undefined:delays[now]
  const isOpen=expanded||open||!!query
  // Store progress once; finishing a slow sibling must not replay old samples.
  useEffect(()=>{
    const notify=(id:string,sample:DelaySample)=>{
      if(!guard.alive||!targets.has(id))return
      const cached=testedDelays.get(storeKey)??{}
      if(cached[id]?.order>=sample.order)return
      if((guard.issues.get(id)?.order??Infinity)<=sample.order)guard.issues.delete(id)
      cached[id]=sample;setBounded(testedDelays,storeKey,cached,64);redraw(n=>n+1)
    }
    let listeners=nodeDelayListeners.get(key);if(!listeners){listeners=new Set();nodeDelayListeners.set(key,listeners)}listeners.add(notify)
    return()=>{listeners!.delete(notify);if(!listeners!.size)nodeDelayListeners.delete(key)}
  },[signature,storeKey])
  useEffect(()=>{
    if(!autoTest)return
    let alive=true;const current=()=>alive&&sameSource()&&(autoCurrent?.()??true)
    const missing=g.all.filter(n=>delays[n]===undefined&&!failed.has(ids[n]))
    if(!missing.length)return
    const order=++delayOrder
    void testGroup(c,{...g,all:missing},(k,v)=>{
      if(!current())return
      if(v>0)record(k,v,order)
      else if(v===0){
        if((guard.issues.get(ids[k])?.order??Infinity)<=order)guard.issues.delete(ids[k])
        setFailed(f=>new Set([...f,ids[k]]))
      }
    },current,(k,message)=>{if(current())probeError(k,message,order)}).catch(e=>{
      if(current())for(const k of missing)probeError(k,proxyNodeError(e),order)
    })
    return()=>{alive=false}
  },[autoTest,autoEpoch,storeKey,signature])
  const sorted=useMemo(()=>{
    if(!isOpen)return []
    const groupMatch=g.name.toLowerCase().includes(query)
    return sortedNodes(g,delays).filter(n=>(groupMatch||n.toLowerCase().includes(query))&&(!hideTimeouts||guard.issues.has(ids[n])||!(delays[n]===0||delays[n]===undefined&&failed.has(ids[n]))))
  },[isOpen,g.all,g.name,delays,prefs.nodeSort,query,hideTimeouts,failed])
  const toggleOpen=()=>{setOpen(v=>!v)}
  const checked=()=>!selection||(selection.alive&&!!selection.refresh&&selection.ready.get(g.name)===g&&!selection.unverified.has(g.name)&&autoTest&&(autoCurrent?.()??true))
  const readOnly=unknown||!selectable(g)||!!selection&&selection.ready.get(g.name)!==g
  async function select(n:string){
    if(readOnly||!checked()||n===now||guard.selecting||selectionWrites.get(key)?.has(g.name)||!sameSource()||!g.all.includes(n))return
    // The write lock survives filtering; it must not dim verified node cards.
    guard.selecting=true
    if(selection)selection.read++
    const writes=selectionWrites.get(key)??new Map<string,Promise<void>>()
    selectionWrites.set(key,writes)
    const work=selectProxy(c,g.name,n,selection?g.now:undefined,!!selection,selection?g.type:undefined)
    const release=()=>{
      writes.delete(g.name)
      if(!writes.size)selectionWrites.delete(key)
    }
    writes.set(g.name,work.then(release,release))
    setNow(n)
    try{
      const result=await work
      if(result)void result.cleanup.catch(async e=>{
        if(sameSource())await Dialog.alert({title:"提示",message:e instanceof ProxySwitchedDisconnectError?e.message:"代理已切换，未能确认旧连接已断开"})
      })
      if(sourceKey(c)!==key)return
      if(selection?.alive){selection.confirm(g,n);selection.refresh?.()}
      else if(!selection&&guard.alive)onChanged()
    }catch(e){
      // Failure to receive the PUT response is not proof of rollback. The page
      // owns the independent read even if filtering has disposed this card.
      if(sourceKey(c)!==key)return
      if(sameSource()){setNow("");setUnverified(true)}
      if(selection?.alive){guard.selecting=false;selection.uncertain(g.name);selection.refresh?.()}
      else if(!selection&&sameSource()){
        const actual=await loadGroups(c,{includeGlobal:true}).then(xs=>xs.find(x=>x.name===g.name)?.now).catch(()=>undefined)
        if(actual&&sameSource()){setNow(actual);setUnverified(false)}
      }
      if(sameSource())await Dialog.alert({title:"切换请求未确认",message:e instanceof ProxySwitchedDisconnectError?e.message:"已尝试重新读取当前节点，未自动断开连接。"})
    }finally{guard.selecting=false}
  }
  return <Card><HStack onLongPressGesture={()=>{if(prefs.collapseGesture)toggleOpen()}}><Button buttonStyle="plain" frame={{maxWidth:"infinity",alignment:"leading"}} action={toggleOpen}><HStack spacing={12} frame={{maxWidth:"infinity",alignment:"leading"}} contentShape="rect">{prefs.customIcons ? <GroupIcon g={g}/> : null}<VStack alignment="leading" spacing={4}><Text font={16} fontWeight="semibold">{g.name}</Text><HStack spacing={10}><Text font={12} foregroundStyle="secondaryLabel">{unknown?"当前节点未确认，请重新读取":now||"内核未提供当前节点"}</Text>{d!==undefined?<><Text font={12} foregroundStyle={delayColor(d) as any}>{d>0?`${d}ms`:"超时"}</Text></>:null}</HStack></VStack><Spacer/></HStack></Button><Button title="" systemImage="bolt.fill" tint="systemOrange" action={async()=>{if(busy||guard.testing||!sameSource())return;guard.testing=true;setBusy(true);try{await attempt(async()=>{const order=++delayOrder;await testGroup(c,g,(k,v)=>record(k,v,order),undefined,(k,message)=>probeError(k,message,order));if(sameSource())onChanged()})}finally{guard.testing=false;if(guard.alive)setBusy(false)}}}/><Button buttonStyle="plain" action={toggleOpen}><VStack frame={{width:44,height:44}} contentShape="rect"><GroupChevron expanded={isOpen}/></VStack></Button></HStack>
    {unknown?<Button title="重新读取代理组" action={onChanged}/>:null}
    {prefs.collapseGesture?<Button title={open?"收起预览":"展开预览"} action={()=>setOpen(!open)}/>:null}
    {isOpen?<>{!sorted.length&&(query||hideTimeouts)?<Hint>暂无匹配节点</Hint>:null}{(()=>{const ns=sorted.slice(0,nodeLimit),rows:string[][]=[];for(let i=0;i<ns.length;i+=2)rows.push(ns.slice(i,i+2));return rows.map(r=><HStack key={r[0]} spacing={8}>{r.map(n=>{const on=!unknown&&now===n,issue=guard.issues.get(ids[n]),dn=issue?undefined:delays[n];return <VStack key={n} spacing={0} frame={{maxWidth:"infinity"}} contextMenu={nodeActions?{menuItems:<><Button title="详细信息" systemImage="info.circle" action={()=>nodeActions.show(n,g.testTargets?.[n])}/><Button title={nodeActions.busyID===ids[n]?"测速中…":"延迟测试"} systemImage="speedometer" disabled={!!nodeActions.busy} action={()=>nodeActions.test(n,g.testTargets?.[n])}/></>}:undefined}><Button key={n} buttonStyle="plain" disabled={readOnly} frame={{maxWidth:"infinity"}} action={()=>void select(n)}><VStack alignment="leading" spacing={9} frame={{maxWidth:"infinity",alignment:"leading"}} padding={{horizontal:11,vertical:12}} background={<RoundedRectangle cornerRadius={12} fill={on?tintSurface("#3485eb",0.11,0.22):"tertiarySystemGroupedBackground"} stroke={on?{shapeStyle:{light:"rgba(52,133,235,0.52)",dark:"rgba(100,168,255,0.62)"},strokeStyle:{lineWidth:1.2}}:CARD_STROKE}/>}><Text font={prefs.proxyStyle==="compact"?11.5:12.5} fontWeight="semibold" lineLimit={1} frame={{maxWidth:"infinity",alignment:"leading"}} foregroundStyle={on?{light:"#1d6fd6",dark:"#68aeff"}:"label"}>{n}</Text><HStack spacing={4} frame={{maxWidth:"infinity"}}><Text font={11} lineLimit={1} foregroundStyle={on?{light:"#3485eb",dark:"#8cc0ff"}:"secondaryLabel"}>{g.types?.[n]||"协议未知"}</Text><Spacer/><Text font={11} fontWeight="medium" foregroundStyle={dn!==undefined?delayColor(dn) as any:"secondaryLabel"}>{nodeActions?.busyID===ids[n]?"测速中…":issue?"测速失败":dn===undefined?(failed.has(ids[n])?"超时":"未测速"):dn>0?`${dn}ms`:"超时"}</Text></HStack>{nodeActions?.failureID===ids[n]||issue?<Text font={11} foregroundStyle="systemRed" fixedSize={{horizontal:false,vertical:true}}>{nodeActions?.failureID===ids[n]?nodeActions.notice:issue?.message}</Text>:null}</VStack></Button></VStack>})}{r.length<2?<Spacer frame={{maxWidth:"infinity"}}/>:null}</HStack>)})()}<Pages hideCount limit={nodeLimit} total={sorted.length} more={()=>setNodeLimit(nodeLimit+40)}/></>:null}
  </Card>
}
const PROXY_MODE_OPTIONS = [["rule","规则模式"],["direct","直连模式"],["global","全局模式"]] as const
const PROXY_MODE_NONE="__none__"
// The last confirmed mode and its device snapshot belong to one source.
const proxyModeCache=new Map<string,string>()
// A PATCH outlives its initiating control. A replacement must wait until the
// old owner has verified the write or relinquished that responsibility.
const modeWrites=new Map<string,Promise<void>>()
function cachedProxyMode(c:Controller){
 const key=sourceKey(c),snapSource=JSON.stringify(c)+controllerAuthTag(c),known=proxyModeCache.get(key);if(known)return known
 try{const x=Storage.get<any>("dashboard_mode_snapshot_v1");if(x?.source===snapSource&&PROXY_MODE_OPTIONS.some(([v])=>v===x.mode)){proxyModeCache.set(key,x.mode);return x.mode}}catch{}
 return null
}
function rememberProxyMode(c:Controller,mode:string){const key=sourceKey(c),snapSource=JSON.stringify(c)+controllerAuthTag(c);setBounded(proxyModeCache,key,mode,16);try{Storage.set("dashboard_mode_snapshot_v1",{source:snapSource,mode})}catch{}}
function forgetProxyMode(c:Controller){const key=sourceKey(c),snapSource=JSON.stringify(c)+controllerAuthTag(c);proxyModeCache.delete(key);try{const x=Storage.get<any>("dashboard_mode_snapshot_v1");if(x?.source===snapSource)Storage.remove("dashboard_mode_snapshot_v1")}catch{}}
const modePrefetch=new Map<string,object>()
function prefetchProxyMode(c:Controller){
  const key=sourceKey(c),token={};cachedProxyMode(c);if(modePrefetch.has(key)||modeWrites.has(key))return
  modePrefetch.set(key,token)
  void loadConfig(c).then(cfg=>{
    if(modePrefetch.get(key)===token&&key===sourceKey(c)&&PROXY_MODE_OPTIONS.some(([v])=>v===cfg.mode))rememberProxyMode(c,cfg.mode!)
  }).catch(()=>{}).finally(()=>{if(modePrefetch.get(key)===token)modePrefetch.delete(key)})
}

export const proxyModeCacheForTest=(c:Controller)=>proxyModeCache.get(sourceKey(c))
export function ProxyModeControl({c,enabled,version,resume=0,onMode}:{c:Controller;enabled:boolean;version:number;resume?:number;onMode?:(mode:string|null)=>void}) {
  type Session = {source:string;cacheKey:string;controller:Controller;alive:boolean;visible:boolean;mode:string|null;pending:string|null;loading:boolean;busy:boolean;error:string;read:number;resume:number}
  const [holder]=useState<{current:Session|null}>({current:null}),[,redraw]=useState(0)
  const source=JSON.stringify(c)+controllerAuthTag(c)
  if(holder.current?.source!==source){const cacheKey=sourceKey(c),known=modeWrites.has(cacheKey)?null:cachedProxyMode(c);holder.current={source,cacheKey,controller:{...c},alive:true,visible:enabled,mode:known,pending:null,loading:enabled&&!known,busy:false,error:"",read:0,resume}}
  const session=holder.current!
  if(session.resume!==resume){session.resume=resume;session.read++}
  if(session.visible!==enabled){session.visible=enabled;session.read++;if(!session.busy){session.mode=modeWrites.has(session.cacheKey)?null:proxyModeCache.get(session.cacheKey)??null;session.loading=enabled&&!session.mode}}
  const ownsSession=()=>session.alive&&holder.current===session&&session.cacheKey===sourceKey(session.controller)
  const current=()=>session.visible&&ownsSession()
  const paint=()=>{if(current())redraw(n=>n+1)}
  // initial: unknown until read. silent: keep a known value and hide failures.
  // verify: keep the Picker mounted while confirming a write, but clear if it cannot be confirmed.
  async function readMode(message="",retainMessage=false,kind:"initial"|"silent"|"verify"="initial") {
    if(!current())return
    const pending=kind==="verify"?undefined:modeWrites.get(session.cacheKey)
    if(pending){
      const token=++session.read
      await pending
      if(!current()||session.read!==token)return
      kind="initial"
    }
    const read=++session.read,keepVisible=kind==="verify"||(kind==="silent"&&!!session.mode),quiet=kind==="silent"&&!!session.mode
    if(!keepVisible){session.mode=null;forgetProxyMode(session.controller);session.loading=true;session.error="";paint()}
    try {
      const cfg=await loadConfig(session.controller)
      if(!current()||read!==session.read)return
      modePrefetch.delete(session.cacheKey)
      if(PROXY_MODE_OPTIONS.some(([value])=>value===cfg.mode)){session.mode=cfg.mode!;rememberProxyMode(session.controller,cfg.mode!);session.error=retainMessage?message:""}
      else{session.mode=null;forgetProxyMode(session.controller);session.error=message?`${message}；内核未提供可识别的当前模式。`:"内核未提供可识别的代理模式，暂不能切换。"}
    } catch {
      if(current()&&read===session.read&&!quiet){session.mode=null;forgetProxyMode(session.controller);session.error=message?`${message}；当前模式读取失败，请重试读取。`:"代理模式读取失败，请检查连接与权限后重试。"}
    } finally {if(current()&&read===session.read){session.loading=false;paint()}}
    return read
  }
  // Report only read-back confirmed modes; unknown/loading/failed states report null.
  useEffect(()=>{if(current())onMode?.(session.mode)},[session,session.mode,enabled])
  useEffect(()=>()=>{session.alive=false;session.read++},[session])
  useEffect(()=>{if(enabled&&!session.busy)void readMode("",false,"silent")},[session,enabled,version,resume])
  async function change(value:string) {
    if(!current()||modeWrites.has(session.cacheKey)||session.busy||session.loading||!session.mode||value===session.mode||!PROXY_MODE_OPTIONS.some(([mode])=>mode===value))return
    // Lock synchronously; stale callbacks cannot queue a second PATCH or use a new source.
    // Keep the confirmed value/cache and Picker mounted; only the displayed target is optimistic.
    let release!:()=>void
    const write=new Promise<void>(resolve=>{release=resolve})
    modeWrites.set(session.cacheKey,write)
    modePrefetch.delete(session.cacheKey);session.read++;session.busy=true;session.pending=value;session.error="";paint()
    try {
      let failed=false
      try {await setControllerMode(session.controller,value)}catch{failed=true}
      // A resume can invalidate the GET while the busy lock suppresses the normal
      // refresh. Retry only that invalidated read, never the PATCH or a failed GET.
      while(current()){
        const read=await readMode(failed?"代理模式切换失败，已尝试重新读取当前模式":"切换请求已发送",failed,"verify")
        if(!current()||read!==session.read)continue
        if(!failed&&session.mode&&session.mode!==value)session.error="内核当前模式与请求不一致，已显示实际模式。"
        return
      }
      // Still hidden: the next appearance must read, not trust the pre-write mode.
      if(session.cacheKey===sourceKey(session.controller)){session.mode=null;forgetProxyMode(session.controller)}
    } finally {
      if(modeWrites.get(session.cacheKey)===write)modeWrites.delete(session.cacheKey)
      release();session.busy=false;session.pending=null;paint()
    }
  }
  return <VStack alignment="leading" spacing={8} frame={{maxWidth:"infinity"}}>
    <SectionTitle>代理模式</SectionTitle>
    {/* Always mounted so layout never jumps; unknown mode uses a tag that matches no segment (no highlight) and is disabled. */}
    <Picker title="代理模式" pickerStyle="segmented" value={session.pending??session.mode??PROXY_MODE_NONE} disabled={!enabled||(session.loading&&!session.mode)||!session.mode} onChanged={change}>{PROXY_MODE_OPTIONS.map(([value,title])=><Text key={value} tag={value}>{title}</Text>)}</Picker>
    {session.error?<Text font={12} foregroundStyle="systemRed">{session.error}</Text>:null}
    {!session.loading&&!session.busy&&!session.mode?<Button title="重试读取代理模式" disabled={!enabled} action={()=>readMode()}/>:null}
  </VStack>
}
export function ProxyTestSettings() {
  return <>
    <SectionTitle>测速设置</SectionTitle>
    <Card><VStack alignment="leading" spacing={0} padding={{vertical:2}} frame={{maxWidth:"infinity",alignment:"leading"}}><TestURLField /></VStack><Divider /><TestTimeoutField /></Card>
    <SectionTitle>延迟阈值</SectionTitle>
    <Card><ThresholdRange /></Card>
  </>
}
// Last-seen proxies / rules / connections are kept on this device and loaded at launch, so the first frame is not empty while the live request runs.
function snapshotStore(storageKey:string,renewAfter=Infinity){
  let last="",savedAt=0
  return {
    save(key:string,value:Record<string,any>){try{const snap={key,at:Date.now(),...value},text=JSON.stringify({key,...value});if(text.length>800000||(text===last&&snap.at-savedAt<renewAfter))return;if(Storage.set(storageKey,snap)){last=text;savedAt=snap.at}}catch{}},
    load(key:string,maxAge=Infinity):any{try{const raw=Storage.get<any>(storageKey);if(raw?.key===key&&(maxAge===Infinity||Number.isFinite(raw.at)&&raw.at<=Date.now()&&Date.now()-raw.at<=maxAge))return raw}catch{}return undefined}
  }
}
function cachedProviders(xs:any):Provider[]{
  return Array.isArray(xs)?xs.filter(p=>typeof p?.name==="string"&&typeof p.vehicleType==="string"):[]
}
function validGroup(g:any){
  return typeof g?.name==="string"&&typeof g.now==="string"&&Array.isArray(g.all)&&g.all.every((n:unknown)=>typeof n==="string")&&g.delays&&typeof g.delays==="object"
}
const proxySnap=snapshotStore("dashboard_proxy_snapshot_v1"),proxyCache=new Map<string,{groups:DisplayGroup[];providers:Provider[]}>()
function setProxyCache(key:string,value:{groups:DisplayGroup[];providers:Provider[]}){
  setBounded(proxyCache,key,value,16)
  const groups=value.groups.map(({name,type,now,all,delays,delayTimes,types,testTargets,hidden,selectionUnknown,icon})=>({
    name,type,now,all,delays,delayTimes,types,testTargets,hidden,selectionUnknown,
    icon:icon&&/^https:\/\//i.test(icon)&&!/[?#]/.test(icon)&&!/^https:\/\/[^/]*@/i.test(icon)?icon:undefined,
  }))
  proxySnap.save(key,{groups,providers:value.providers})
}
function hydrateProxyCache(key:string){
  const known=proxyCache.get(key);if(known||!key)return known
  const raw=proxySnap.load(key);if(raw&&Array.isArray(raw.groups)&&raw.groups.every(validGroup)){const value={groups:raw.groups as DisplayGroup[],providers:cachedProviders(raw.providers)};proxyCache.set(key,value);return value}
  return undefined
}
const proxyPrefetch=new Set<string>(),proxyPrefetched=new Set<string>()
// Start loading as early as possible (before the first screen) and fill the cache; failures stay silent and the page loads normally.
export function prefetchProxies(active:Controller|null){
  if(!active)return;prefetchProxyMode(active);const key=sourceKey(active);hydrateProxyCache(key);if(proxyPrefetched.has(key)||proxyPrefetch.has(key))return;proxyPrefetch.add(key)
  const baseline=proxyCache.get(key)
  void Promise.all([loadGroups(active,{includeGlobal:false}).catch(()=>null),loadProviders(active,"proxies").catch(()=>null)]).then(([groups,providers])=>{
    const old=proxyCache.get(key);if(old!==baseline||!proxyPrefetch.has(key)||sourceKey(active)!==key)return;if(groups||providers){proxyPrefetched.add(key);setProxyCache(key,{groups:groups??old?.groups??[],providers:providers??old?.providers??[]})}
  }).finally(()=>{proxyPrefetch.delete(key)})
}
// Read owners need a monotonic invalidation even when background/active events
// arrive before one render. Epoch checks also reject results before effect cleanup.
function usePageScene(){
  const [scene]=useState({active:true,epoch:0,vis:new SceneVisibility(),restore:undefined as undefined|(()=>void)}),[revision,setRevision]=useState(0)
  useEffect(()=>{const changed=(phase:"active"|"inactive"|"background")=>{const active=phase==="active";if(scene.vis.scene(active,Date.now()))scene.restore?.();if(scene.active===active)return;scene.active=active;scene.epoch++;setRevision(n=>n+1)};AppEvents.scenePhase.addListener(changed);return()=>AppEvents.scenePhase.removeListener(changed)},[])
  return {scene,revision}
}
export function ProxiesPage({active,version,onClose,selected=true}:{active:Controller|null;version:number;onClose?:()=>void;selected?:boolean}) {
  const p=usePreferences(["showHidden","showGlobal","nestedDelay","nodeSort","customIcons","disconnectOnSwitch"]),cacheKey=active?sourceKey(active):"",cached=hydrateProxyCache(cacheKey),[groups,setGroups]=useState<DisplayGroup[]>(cached?.groups??[]),[groupSource,setGroupSource]=useState(cacheKey),[providers,setProviders]=useState<Provider[]>(cached?.providers??[]),[loaded,setLoaded]=useState(!!cached),[providersLoaded,setProvidersLoaded]=useState(!!cached),[err,setErr]=useState(""),[providerErr,setProviderErr]=useState(""),[tick,setTick]=useState(0),[expanded,setExpanded]=useState(false),[showProviders,setShowProviders]=useState(true),[limit,setLimit]=useState(40),[visible,setVisible]=useState(selected),[confirmedMode,setConfirmedMode]=useState<{key:string;mode:string|null}>(()=>({key:cacheKey,mode:proxyModeCache.get(cacheKey)??null})),globalMode=confirmedMode.key===cacheKey&&confirmedMode.mode==="global"
  const {scene,revision}=usePageScene(),autoEpoch=scene.epoch
  const [findOpen,setFindOpen]=useState(false),[searchNodes,setSearchNodes]=useState(""),[hideTimeouts,setHideTimeouts]=useState(false)
  const needle=searchNodes.trim().toLowerCase()
  const nodeActions=useProxyNodeActions(active,selected&&scene.active)
  const [providerTick,refreshProviders]=useState(0)
  // Cache identity permits a tap, not a write. selectProxy checks the live group before PUT.
  const selection=useMemo<SelectionOwner>(()=>({alive:true,ready:new Map((cached?.groups??[])
    .filter(g=>!g.selectionUnknown&&!selectionWrites.get(cacheKey)?.has(g.name)).map(g=>[g.name,g])),read:0,unverified:new Set((cached?.groups??[]).filter(g=>g.selectionUnknown).map(g=>g.name)),confirm(g,node){
    if(selection.ready.get(g.name)!==g)return
    const next={...g,now:node}
    selection.ready.set(g.name,next)
    const replace=(xs:DisplayGroup[])=>xs.map(x=>x===g?next:x)
    setGroups(replace)
    const cached=proxyCache.get(cacheKey)
    if(cached)setProxyCache(cacheKey,{...cached,groups:replace(cached.groups)})
  },uncertain(name){
    selection.read++;selection.ready.delete(name);selection.unverified.add(name)
    const invalidate=(xs:DisplayGroup[])=>xs.map(g=>g.name===name?{...g,now:"",selectionUnknown:true}:g)
    setGroups(invalidate)
    const cached=proxyCache.get(cacheKey)
    if(cached)setProxyCache(cacheKey,{...cached,groups:invalidate(cached.groups)})
  }}),[cacheKey])
  useEffect(()=>()=>{selection.alive=false},[selection])
  scene.restore=()=>{if(selected){nodeActions.appear();setVisible(true)}}
  useEffect(()=>setVisible(selected),[selected])
  useEffect(()=>{const c=hydrateProxyCache(cacheKey);setGroups(c?.groups??[]);setGroupSource(cacheKey);setProviders(c?.providers??[]);setLoaded(!!c);setProvidersLoaded(!!c);setErr("");setProviderErr("")},[cacheKey])
  useEffect(()=>{
    if(!active||!selected||!visible||!scene.active)return
    let alive=true
    const epoch=scene.epoch
    const current=(read:number)=>alive&&scene.active&&scene.epoch===epoch&&read===selection.read&&sourceKey(active)===cacheKey
    setErr("")
    const reload=async(read:number)=>{
      const writes=selectionWrites.get(cacheKey)
      if(writes)await Promise.all(writes.values())
      if(!current(read))return
      const xs=await loadGroups(active,{includeGlobal:globalMode})
      if(!current(read))return
      const groups=selection.unverified.size?xs.map(g=>{
        if(!selection.unverified.has(g.name))return g
        if(!g.now)return {...g,selectionUnknown:true}
        selection.unverified.delete(g.name);return g
      }):xs
      selection.ready=new Map(groups.map(g=>[g.name,g]))
      setGroups(groups);setLoaded(true);setErr("")
      setProxyCache(cacheKey,{groups,providers:proxyCache.get(cacheKey)?.providers??[]})
    }
    const refresh=()=>{
      const read=++selection.read
      void reload(read).catch(()=>{if(current(read)){selection.ready.clear();setErr(safeError())}})
    }
    refresh()
    selection.refresh=()=>{refresh();refreshProviders(n=>n+1)}
    return()=>{alive=false;selection.refresh=undefined}
  },[selection,version,tick,p.showHidden,p.showGlobal,globalMode,p.nestedDelay,selected,visible,revision])
  useEffect(()=>{if(!active||!showProviders||!selected||!visible||!scene.active)return;let alive=true;const epoch=scene.epoch,current=()=>alive&&scene.active&&scene.epoch===epoch;setProviderErr("");loadProviders(active,"proxies").then(x=>{if(current()){setProviders(x);setProvidersLoaded(true);setProviderErr("");setProxyCache(cacheKey,{groups:proxyCache.get(cacheKey)?.groups??[],providers:x})}}).catch(e=>{if(current())setProviderErr(providerLoadError(e))});return()=>{alive=false}},[active&&sourceKey(active),version,tick,providerTick,showProviders,selected,visible,revision])
  const remote=groupSource===cacheKey?providers.filter(x=>x.vehicleType.toLowerCase()==="http"):[]
  const shownGroups=useMemo(()=>groupSource===cacheKey?groups.filter(g=>(p.showHidden||!g.hidden)&&(g.name!=="GLOBAL"||p.showGlobal||globalMode)&&(!needle||g.name.toLowerCase().includes(needle)||g.all.some(n=>n.toLowerCase().includes(needle)))):[],[groupSource,cacheKey,groups,p.showHidden,p.showGlobal,globalMode,needle])
  const menu=<Menu label={<Image systemName="ellipsis"/>}><Picker title="节点排序" pickerStyle="menu" value={p.nodeSort} onChanged={(v:string)=>updatePreference({nodeSort:v as any})}>{NODE_SORT_OPTIONS.map(([key, label]) => <Text key={key} tag={key}>{label}</Text>)}</Picker><Toggle title="展示全部代理组" value={expanded} onChanged={setExpanded}/><Toggle title="显示代理来源" value={showProviders} onChanged={setShowProviders}/><Toggle title="显示隐藏组" value={p.showHidden} onChanged={(v:boolean)=>updatePreference({showHidden:v})}/><Toggle key="customIcons" title="显示图标" value={p.customIcons} onChanged={(v:boolean)=>updatePreference({customIcons:v})}/><Toggle key="disconnectOnSwitch" title="自动断开旧连接" value={p.disconnectOnSwitch} onChanged={(v:boolean)=>updatePreference({disconnectOnSwitch:v})}/></Menu>
  return Shell({title:active?.name??"代理",toolbar:rootToolbar("proxies",onClose,menu),navigationDestination:nodeActions.destination,onAppear:()=>{nodeActions.appear();scene.vis.appear();setVisible(true)},onDisappear:()=>{nodeActions.disappear();if(scene.vis.disappear(Date.now()))setVisible(false)},children:<>{!active?<Empty/>:<><ProxyModeControl key={JSON.stringify(active)+controllerAuthTag(active)} c={active} enabled={selected&&visible&&scene.active} version={version} resume={revision} onMode={mode=>setConfirmedMode({key:cacheKey,mode})}/><HStack spacing={6}><Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{leading:6}}>策略组</Text><Spacer/>
    <Button buttonStyle="plain" accessibilityLabel="隐藏超时节点" action={()=>setHideTimeouts(!hideTimeouts)}>{listControlIcon("line.3.horizontal.decrease.circle",hideTimeouts)}</Button>
    <Button buttonStyle="plain" accessibilityLabel="搜索节点与策略组" action={()=>{if(findOpen){setSearchNodes("");setLimit(40)}setFindOpen(!findOpen)}}>{listControlIcon("magnifyingglass",findOpen)}</Button>
  </HStack>
  {findOpen?listSearch("搜索节点或策略组...",searchNodes,v=>{setSearchNodes(v);setLimit(40)},"清除节点搜索","standalone"):null}
  {hideTimeouts?<Hint>已隐藏超时节点，未测速节点仍显示</Hint>:null}
  {err?<><Hint>{err}</Hint><Button title="重新读取代理组" action={()=>setTick(t=>t+1)}/></>:null}{!err&&loaded&&shownGroups.length===0?<Hint>{needle?"暂无匹配节点或策略组":"未读取到策略组"}</Hint>:null}{shownGroups.slice(0,limit).map(g=><GroupSection key={`${cacheKey}|${g.name}`} c={active} g={g} expanded={expanded} query={needle} hideTimeouts={hideTimeouts} autoTest={selected&&visible&&scene.active} autoEpoch={autoEpoch} autoCurrent={()=>scene.active&&scene.epoch===autoEpoch} nodeActions={nodeActions} selection={selection} onChanged={()=>setTick(t=>t+1)}/>)}<Pages hideCount limit={limit} total={shownGroups.length} more={()=>setLimit(limit+40)}/>{showProviders?<><SectionTitle>代理来源</SectionTitle>{providerErr?<Hint>{providerErr}</Hint>:providersLoaded&&remote.length===0?<Hint>暂无远程代理来源</Hint>:null}{remote.slice(0,limit).map(provider=><ProviderCard key={`${cacheKey}|${provider.name}`} c={active} p={provider} kind="proxies" showIcon={p.customIcons} onChanged={()=>setTick(t=>t+1)}/>)}<Pages hideCount limit={limit} total={remote.length} more={()=>setLimit(limit+40)}/></>:null}</>}<ProxyTestSettings /></>})
}
function ruleColor(type:string) { return /AND|OR|NOT|MATCH/.test(type)?"systemRed":/PROCESS/i.test(type)?"systemPurple":/IP|GEOIP/i.test(type)?"systemGreen":"systemBlue" }
const rulesSnap=snapshotStore("dashboard_rules_snapshot_v1"),rulesCache=new Map<string,{rules:Rule[];providers:Provider[]}>()
function hydrateRules(key:string){
  const known=rulesCache.get(key);if(known||!key)return known
  const raw=rulesSnap.load(key);if(raw&&Array.isArray(raw.rules)&&raw.rules.every((r:any)=>typeof r?.type==="string"&&typeof r.payload==="string"&&typeof r.proxy==="string")){const value={rules:raw.rules as Rule[],providers:cachedProviders(raw.providers)};rulesCache.set(key,value);return value}
  return undefined
}
function setRulesCache(key:string,value:{rules:Rule[];providers:Provider[]}){setBounded(rulesCache,key,value,16);rulesSnap.save(key,value)}
const rulesPrefetch=new Set<string>(),rulesPrefetched=new Set<string>()
export function prefetchRules(active:Controller|null){
  if(!active)return;const key=sourceKey(active);hydrateRules(key);if(rulesPrefetched.has(key)||rulesPrefetch.has(key))return;rulesPrefetch.add(key)
  const baseline=rulesCache.get(key)
  void Promise.all([loadRules(active).catch(()=>null),loadProviders(active,"rules").catch(()=>null)]).then(([rules,providers])=>{
    const old=rulesCache.get(key);if(old!==baseline||!rulesPrefetch.has(key)||sourceKey(active)!==key)return;if(rules||providers){rulesPrefetched.add(key);setRulesCache(key,{rules:rules??old?.rules??[],providers:providers??old?.providers??[]})}
  }).finally(()=>{rulesPrefetch.delete(key)})
}
const CONN_SNAPSHOT_MAX_AGE=600000,connSnap=snapshotStore("dashboard_connections_snapshot_v1",CONN_SNAPSHOT_MAX_AGE/2),connCache=new Map<string,{at:number;conns:Conn[]}>()
const rateSnapshots=new WeakMap<Conn[],Conn[]>()
let connPersistedAt=0
function frozenConns(xs:Conn[]){return xs.slice(0,300).map(({info:_info,...x})=>({...x,upSpeed:0,downSpeed:0}))}
// Connections are live data: a saved list is only shown briefly (and only if recent) until the first real sample replaces it.
function hydrateConns(key:string):Conn[]|undefined{
  if(!key)return undefined
  const known=connCache.get(key);if(known&&Date.now()-known.at<=CONN_SNAPSHOT_MAX_AGE)return known.conns
  const raw=connSnap.load(key,CONN_SNAPSHOT_MAX_AGE);if(raw&&Array.isArray(raw.conns)&&raw.conns.every((x:any)=>typeof x?.id==="string"&&typeof x.host==="string"&&typeof x.dst==="string"&&(!x.chains||Array.isArray(x.chains))&&Number.isFinite(x.up)&&Number.isFinite(x.down))){ connCache.set(key,{at:raw.at,conns:raw.conns as Conn[]});return raw.conns as Conn[]}
  return undefined
}
function setConnCache(key:string,xs:Conn[],display?:Conn[]){
  const conns=frozenConns(xs),now=Date.now();setBounded(connCache,key,{at:now,conns},16)
  if(display)rateSnapshots.set(display,conns)
  if(now-connPersistedAt>10000){connPersistedAt=now;connSnap.save(key,{conns})}
}
const connPrefetch=new Set<string>(),connPrefetched=new Set<string>()
export function prefetchConnections(active:Controller|null){
  if(!active)return;const key=sourceKey(active);hydrateConns(key);if(connPrefetched.has(key)||connPrefetch.has(key))return;connPrefetch.add(key)
  const baseline=connCache.get(key),started=Date.now()
  void loadConnections(active).then(xs=>{
    if(connCache.get(key)!==baseline||!connPrefetch.has(key)||sourceKey(active)!==key)return
    connPrefetched.add(key);setConnCache(key,xs)
    const entry=connCache.get(key)
    if(entry&&entry.at>=started&&entry.at-started<10000)historyFor(active).prefetch(entry.conns,entry.at)
  }).catch(()=>{}).finally(()=>{connPrefetch.delete(key)})
}
function listControls(children:any) {
  return <VStack spacing={8} padding={8} background={<RoundedRectangle cornerRadius={16} fill={CARD_BG} stroke={CARD_STROKE}/>}>{children}</VStack>
}
function listSegment(key:string,title:string,count:number,selected:boolean,onSelect:()=>void,color="systemBlue",dot?:string) {
  return <Button key={key} buttonStyle="plain" action={onSelect}><HStack spacing={6} padding={{horizontal:9,vertical:7}} background={<RoundedRectangle cornerRadius={10} fill={selected?tintSurface(color,0.10,0.20):"clear"}/>}>
    {dot?<Circle fill={dot as any} frame={{width:6,height:6}}/>:null}
    <Text font={13} fontWeight={selected?"semibold":"regular"} foregroundStyle={selected?"label":"secondaryLabel"} lineLimit={1}>{title}</Text>
    <Text font={11} monospacedDigit foregroundStyle={selected?color as any:"secondaryLabel"} padding={{horizontal:6,vertical:1}} background={<RoundedRectangle cornerRadius={8} fill="tertiarySystemFill"/>}>{String(count)}</Text>
  </HStack></Button>
}
function listControlIcon(icon:string,active=false) {
  return <Image systemName={icon} font={14} foregroundStyle={active?"systemBlue":"secondaryLabel"} frame={{width:32,height:32}} background={<RoundedRectangle cornerRadius={10} fill={active?tintSurface("systemBlue",0.12,0.22):"clear"}/>}/>
}
function listSearch(prompt:string,value:string,onChange:(value:string)=>void,clearLabel:string,placement:"inset"|"standalone"="inset") {
  const background=placement==="standalone"
    ? <RoundedRectangle cornerRadius={10} fill={{light:"#ffffff",dark:"tertiarySystemGroupedBackground"}}/>
    : <RoundedRectangle cornerRadius={10} fill="tertiarySystemGroupedBackground"/>
  return <HStack spacing={0} background={background}>
    <TextField autofocus title={prompt} prompt={prompt} labelsHidden textFieldStyle="plain" axis="horizontal" lineLimit={1} value={value} onChanged={onChange} font={16} padding={{horizontal:10}} frame={{height:36,maxWidth:"infinity"}}/>
    {value.length>0?<Button buttonStyle="plain" accessibilityLabel={clearLabel} action={()=>onChange("")} padding={{trailing:4}}><Image systemName="xmark.circle.fill" font={16} foregroundStyle="secondaryLabel" frame={{width:32,height:32}}/></Button>:null}
  </HStack>
}
const defaultRuleFilters={type:"",policy:"",status:"",order:""}
function rulePicker(title:string,value:string,values:string[][],change:(value:string)=>void) {
  return <Picker title={title} pickerStyle="menu" value={value} onChanged={change}>
    {values.map(([id,text])=><Text key={id||"all"} tag={id}>{text}</Text>)}
  </Picker>
}
function compareHits(a:Rule,b:Rule,order:string) {
  const left=order==="recent"?a.hitAt:a.hitCount,right=order==="recent"?b.hitAt:b.hitCount
  if(left===undefined||right===undefined)return Number(left===undefined)-Number(right===undefined)
  return order==="least"?left-right:right-left
}
function ruleListCard(r:Rule&{no:number},state:"checking"|"locked"|"ready",onToggle:(value:boolean)=>void) {
  return <Card key={String(r.no)} compact>
    <HStack spacing={6}>
      <MiniPill text={`#${r.no}`}/><MiniPill text={r.type} color={ruleColor(r.type)}/><Spacer/>
      {ruleToggleSupported(r)?<Toggle title="启用规则" labelsHidden value={!r.disabled} disabled={state==="locked"} scaleEffect={0.75} frame={{width:46}}
        overlay={state==="checking"?{alignment:"center",content:<RoundedRectangle cornerRadius={0} fill="clear" contentShape="rect" onTapGesture={()=>{}}/>}:undefined}
        onChanged={onToggle}/>:null}
    </HStack>
    <Text font={14} fontWeight="medium" opacity={r.disabled?0.45:1} fixedSize={{horizontal:false,vertical:true}} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>{r.payload||"—"}</Text>
    <HStack spacing={5} opacity={r.disabled?0.45:1}><Image systemName="arrow.triangle.branch" font={11} foregroundStyle="systemBlue"/><Text font={12} foregroundStyle="secondaryLabel" fixedSize={{horizontal:false,vertical:true}}>{r.proxy}</Text></HStack>
  </Card>
}
// A rule index is meaningful only in the current kernel snapshot.
function sameRule(a:Rule|undefined,b:Rule):a is Rule {
  return !!a&&ruleToggleSupported(a)&&a.index===b.index&&a.type===b.type&&a.payload===b.payload&&a.proxy===b.proxy
}
const ruleWrites=new Map<string,Promise<void>>()
export function RulesPage({active,version,onClose,selected=true}:{active:Controller|null;version:number;onClose?:()=>void;selected?:boolean}) {
  const prefs=usePreferences(["interruptOnRuleDisable"])
  const rulesKey=active?sourceKey(active):"",rulesCached=hydrateRules(rulesKey),[rules,setRules]=useState<Rule[]>(rulesCached?.rules??[]),[providers,setProviders]=useState<Provider[]>(rulesCached?.providers??[]),[tab,setTab]=useState("rules"),[qRules,setQRules]=useState(""),[qProv,setQProv]=useState(""),[search,setSearch]=useState(false),[limit,setLimit]=useState(80),[pendingRules,setPendingRules]=useState<Map<number,Rule>>(()=>new Map()),[tick,setTick]=useState(0),[err,setErr]=useState(""),[providerErr,setProviderErr]=useState(""),[visible,setVisible]=useState(selected)
  const [filterOpen,setFilterOpen]=useState(false),[filters,setFilters]=useState(defaultRuleFilters),[dataKey,setDataKey]=useState(rulesKey)
  const filtered=Object.values(filters).some(Boolean)
  const options=useMemo(()=>({types:Array.from(new Set(rules.map(r=>r.type).filter(Boolean))),policies:Array.from(new Set(rules.map(r=>r.proxy).filter(Boolean)))}),[rules])
  function updateFilters(patch:Partial<typeof filters>){setFilters(old=>({...old,...patch}));setLimit(80)}
  const {scene,revision}=usePageScene()
  scene.restore=()=>{if(selected)setVisible(true)}
  useEffect(()=>setVisible(selected),[selected])
  useEffect(()=>{const c=hydrateRules(rulesKey);setDataKey(rulesKey);setRules(c?.rules??[]);setProviders(c?.providers??[]);setErr("");setProviderErr("")},[rulesKey])
  const session=useMemo(()=>({alive:true,visible:false,visit:0,ready:false,read:0,pull:undefined as Promise<void>|undefined,busy:new Set<number>(),
    rulePin:undefined as DashboardKernel|undefined}),[rulesKey,version])
  const providerRead=useMemo(()=>({pin:undefined as DashboardKernel|undefined,items:undefined as Provider[]|undefined}),[rulesKey])
  if(session.visible&&(!selected||!visible))session.visit++
  session.visible=selected&&visible
  const [ready,setReady]=useState(false)
  const live=()=>session.alive&&session.visible&&scene.active&&!!active&&sourceKey(active)===rulesKey
  const lock=()=>{session.ready=false;setReady(false)}
  const publish=(xs:Rule[])=>{
    setRulesCache(rulesKey,{rules:xs,providers:rulesCache.get(rulesKey)?.providers??[]})
    setRules(xs)
  }
  useEffect(()=>{
    session.alive=true;setPendingRules(new Map());lock()
    return()=>{session.alive=false;session.ready=false;session.read++}
  },[session])
  const reloadRules=async(current:()=>boolean)=>{
    if(!active||!current())return
    lock();setErr("");setProviderErr("")
    const read=++session.read,valid=()=>current()&&read===session.read
    const pending=ruleWrites.get(rulesKey)
    if(pending)await pending
    if(!valid())return
    let pin:DashboardKernel
    try{pin=await pinDashboardKernel(active)}catch{if(valid())setErr(safeError());return}
    if(!valid())return
    const a=loadRules(pin.controller).then(xs=>{
      if(!valid())return
      session.rulePin=pin;publish(xs);setErr("");session.ready=true;setReady(true)
    }).catch(()=>{if(valid())setErr(safeError())})
    const b=loadProviders(pin.controller,"rules").then(xs=>{if(valid()){providerRead.pin=pin;providerRead.items=xs;setProviders(xs);setProviderErr("");setRulesCache(rulesKey,{rules:rulesCache.get(rulesKey)?.rules??[],providers:xs})}}).catch(()=>{if(valid())setProviderErr("规则提供者数量未提供：内核未支持或权限不足；分段显示的是已加载数量。规则列表独立读取。")})
    await Promise.all([a,b])
  }
  useEffect(()=>{
    if(!active||!selected||!visible||!scene.active)return
    let alive=true;const epoch=scene.epoch
    void reloadRules(()=>alive&&live()&&scene.epoch===epoch)
    return()=>{alive=false;session.ready=false}
  },[session,tick,selected,visible,revision])
  const pullRules=():Promise<void>=>{
    if(!active||!live()||!selected||!visible||dataKey!==rulesKey)return Promise.resolve()
    if(session.pull)return session.pull
    lock();session.read++
    const epoch=scene.epoch,visit=session.visit,current=()=>live()&&scene.epoch===epoch&&session.visit===visit
    const update=async()=>{
      if(!providers.length)return
      const pin=providerRead.items===providers?providerRead.pin:await matchRuleProviders(active,providers,current)
      if(pin&&current())await updateAllProviders(pin,"rules",providers,current)
    }
    const p=update().catch(()=>{if(current())return Dialog.alert({title:"未更新",message:"无法核对规则提供者，请刷新后重新确认。"})})
      .then(()=>reloadRules(current)).finally(()=>{if(session.pull===p)session.pull=undefined})
    session.pull=p;return p
  }
  const toggleRule=(r:Rule,disabled:boolean)=>{
    if(!active||!live()||!ready||!session.ready||session.pull||!ruleToggleSupported(r)||r.disabled===disabled)return
    const pin=session.rulePin
    if(!pin)return
    const idx=r.index as number,epoch=scene.epoch,src=pin.controller
    const allowInterrupt=disabled&&getPreferences().interruptOnRuleDisable
    if(session.busy.has(idx))return
    session.busy.add(idx);setErr("")
    setPendingRules(prev=>new Map(prev).set(idx,{...r,disabled}))
    const current=()=>live()&&scene.epoch===epoch
    const verified=async()=>{
      if(!current()||!session.ready||session.rulePin!==pin)return false
      const ok=await pin.verify()
      if(!current()||!session.ready||session.rulePin!==pin)return false
      if(ok&&pin.current())return true
      lock();setErr("内核来源已改变或无法核验，操作已停止，请刷新后重新确认")
      return false
    }
    const change=async()=>{
      if(!await verified())return
      const before=await loadRules(src)
      if(!await verified()||!pin.current()||!current())return
      const target=before.find(x=>x.index===idx)
      if(!sameRule(target,r)||target.disabled!==r.disabled){
        publish(before);setErr("规则已变化，已刷新列表，请重新确认");return
      }
      let acknowledged=true
      try{await setRuleDisabled(src,idx,disabled)}catch{acknowledged=false}
      if(!current())return
      let after:Rule[]
      try{
        if(!await pin.verify()||!current())throw new Error()
        after=await loadRules(src)
        if(!await pin.verify())throw new Error()
      }catch{
        if(current()){
          lock();setErr("已发送开关请求，但回读失败，规则状态未确认，请刷新；未自动打断连接")
          // Do not hydrate an unverified switch as confirmed on re-entry.
          const cached=rulesCache.get(rulesKey)
          if(cached)setRulesCache(rulesKey,{...cached,rules:cached.rules.map(x=>x.index===idx?{...x,disabled:undefined}:x)})
        }
        return
      }
      if(!current())return
      publish(after)
      const got=after.find(x=>x.index===idx)
      if(!acknowledged){setErr("请求未完成：未收到写入确认，已按内核回读状态显示，未自动打断连接");return}
      if(!sameRule(got,r)||got.disabled!==disabled){setErr("规则状态未生效，已按内核当前状态显示");return}
      if(allowInterrupt&&getPreferences().interruptOnRuleDisable){
        // Connection records identify a rule by type/payload, not by index or policy.
        const ambiguous=(xs:Rule[])=>{
          let matches=0
          for(const x of xs)if(x.type===r.type&&x.payload===r.payload&&++matches>1)return true
          return false
        }
        if(ambiguous(before)||ambiguous(after)){
          setErr("已禁用规则，但存在相同类型和匹配内容的规则，无法区分命中来源，未自动打断连接")
          return
        }
        const res=await closeRuleConnections(src,r.type,r.payload,()=>current()&&pin.current()&&getPreferences().interruptOnRuleDisable)
        if(current()){
          if(res.readFailed)setErr("已禁用规则，但读取连接失败，未能打断相关连接")
          else if(res.failed>0||res.skipped>0)setErr(`已禁用规则，匹配 ${res.matched} 条连接，尝试 ${res.attempted} 条，失败 ${res.failed} 条，跳过 ${res.skipped} 条；共 ${res.failed+res.skipped} 条连接未能关闭`)
        }
      }
    }
    const task=(ruleWrites.get(rulesKey)??Promise.resolve()).then(change).catch(()=>{if(current())setErr(safeError())}).finally(()=>{
      if(ruleWrites.get(rulesKey)===task)ruleWrites.delete(rulesKey)
      session.busy.delete(idx)
      if(session.alive)setPendingRules(prev=>{const next=new Map(prev);next.delete(idx);return next})
    })
    ruleWrites.set(rulesKey,task)
  }
  const shown=useMemo(()=>{
    const needle=qRules.toLowerCase(),matches:(Rule&{no:number})[]=[]
    // Keep original rule numbers, but allocate indexed copies only for matches.
    for(let i=0;i<rules.length;i++){
      const r=rules[i]
      if(filters.type&&filters.type!==r.type||filters.policy&&filters.policy!==r.proxy)continue
      if(filters.status==="on"&&r.disabled!==false||filters.status==="off"&&r.disabled!==true||filters.status==="never"&&r.hitCount!==0)continue
      if([r.type,r.payload,r.proxy].join(" ").toLowerCase().includes(needle))matches.push({...r,no:i+1})
    }
    if(filters.order)matches.sort((a,b)=>compareHits(a,b,filters.order)||a.no-b.no)
    return matches
  },[rules,qRules,filters])
  const fromCache=providerRead.items!==providers
  const shownProviders=useMemo(()=>{const needle=qProv.toLowerCase();return needle?providers.filter(p=>[p.name,p.type,p.vehicleType].join(" ").toLowerCase().includes(needle)):providers},[providers,qProv])
  return Shell({title:active?.name??"规则",refresh:pullRules,onAppear:()=>{scene.vis.appear();setVisible(true)},onDisappear:()=>{if(scene.vis.disappear(Date.now())){session.visible=false;session.visit++;setVisible(false)}},toolbar:rootToolbar("rules",onClose,<Menu label={<Image systemName="ellipsis"/>}><Toggle title="禁用规则时打断连接" value={prefs.interruptOnRuleDisable} onChanged={(v:boolean)=>updatePreference({interruptOnRuleDisable:v})}/></Menu>),children:<>{!active?<Empty/>:dataKey!==rulesKey?null:<>{listControls(<>
      <HStack spacing={6}>
        {(["rules","providers"] as const).map(k=>listSegment(k,k==="rules"?"规则":"提供者",k==="rules"?rules.length:providers.length,tab===k,()=>{setTab(k);setLimit(80)}))}
        <Spacer/>
        <Button buttonStyle="plain" accessibilityLabel="搜索规则与提供者" action={()=>{if(search){setQRules("");setQProv("");setLimit(80)}setSearch(!search)}}>{listControlIcon("magnifyingglass",search)}</Button>
        {tab==="rules"?<Button buttonStyle="plain" accessibilityLabel="规则筛选与排序" action={()=>setFilterOpen(!filterOpen)}>{listControlIcon("line.3.horizontal.decrease.circle",filterOpen||filtered)}</Button>:null}
      </HStack>
      {search?listSearch(tab==="providers"?"搜索提供者...":"搜索规则...",tab==="providers"?qProv:qRules,v=>{if(tab==="providers")setQProv(v);else setQRules(v);setLimit(80)},tab==="providers"?"清除提供者搜索":"清除规则搜索"):null}
      {tab==="rules"&&filterOpen?<VStack spacing={6}>
        <HStack>{rulePicker("规则类型",filters.type,[["","全部类型"],...options.types.map(x=>[x,x])],type=>updateFilters({type}))}<Spacer/>{rulePicker("目标策略",filters.policy,[["","全部策略"],...options.policies.map(x=>[x,x])],policy=>updateFilters({policy}))}</HStack>
        <HStack>{rulePicker("规则状态",filters.status,[["","全部状态"],["on","已启用"],["off","已禁用"],["never","从未命中"]],status=>updateFilters({status}))}<Spacer/>{rulePicker("规则排序",filters.order,[["","默认顺序"],["most","命中最多"],["least","命中最少"],["recent","最近命中"]],order=>updateFilters({order}))}</HStack>
      </VStack>:null}
      {tab==="rules"&&filtered?<HStack><Hint>{`匹配 ${shown.length} 条`}</Hint><Spacer/><Button title="重置筛选与排序" action={()=>updateFilters(defaultRuleFilters)}/></HStack>:null}
    </>)}{err?<Hint>{err}</Hint>:providerErr?<Hint>{providerErr}</Hint>:null}{tab==="providers"?<>{shownProviders.slice(0,limit).map(p=><ProviderCard key={`${rulesKey}|${p.name}`} c={active} p={p} kind="rules" pin={fromCache?null:providerRead.pin} available={()=>live()&&!session.pull&&(fromCache||providerRead.items===providers)} onChanged={()=>setTick(t=>t+1)}/>)}<Pages hideCount limit={limit} total={shownProviders.length} more={()=>setLimit(limit+80)}/></>:<>{shown.slice(0,limit).map(r=>{
      const pending=pendingRules.get(r.index as number)
      const state=pending?"locked":ready&&session.ready?"ready":err?"locked":"checking"
      return ruleListCard(sameRule(pending,r)?{...r,disabled:pending.disabled}:r,state,v=>toggleRule(r,!v))
    })}<Pages hideCount limit={limit} total={shown.length} more={()=>setLimit(limit+80)}/></>}</>}</>})
}
const pad2=(n:number)=>String(n).padStart(2,"0")
const fmtClock=(t:number)=>{const d=new Date(t);return `${pad2(d.getMonth()+1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3,"0")}`}
export function splitHostPort(addr:string):[string,string] {
  const bracket=/^\[([^\]]+)\](?::(\d+))?$/.exec(addr)
  if(bracket)return [bracket[1],bracket[2]??""]
  const first=addr.indexOf(":"),last=addr.lastIndexOf(":")
  if(first>=0&&first===last)return [addr.slice(0,last),addr.slice(last+1)]
  return [addr,""]
}
function DetailRow({title,value,color,stacked=false}:{title:string;value:string;color?:string;stacked?:boolean}) {
  const content=<Text font={13} foregroundStyle={(color??"secondaryLabel") as any} multilineTextAlignment={stacked?"leading":"trailing"} fixedSize={{horizontal:false,vertical:true}} frame={{minWidth:0,maxWidth:"infinity",alignment:stacked?"leading":"trailing"}}>{value||"未提供"}</Text>
  return stacked?<VStack alignment="leading" spacing={4} padding={{vertical:2}}><Text font={11.5} fontWeight="medium" foregroundStyle="secondaryLabel">{title}</Text>{content}</VStack>:<HStack spacing={10}><Text font={13} fixedSize={{horizontal:true,vertical:false}}>{title}</Text>{content}</HStack>
}
type RateState="initial"|"ready"|"failed"
function connectionRate(value:number|undefined,state:RateState){
  return state==="failed"?"—":fmtSpeed(state==="initial"?0:value??0)
}
export function ConnectionDetailPage({x,onDisconnect,stale=false,readFailed=false,rateState=stale?"failed":"ready"}:{x:Conn;onDisconnect:(x:Conn)=>void;stale?:boolean;readFailed?:boolean;rateState?:RateState}) {
  const status=x.closedAt?"已关闭":!stale?"活跃中":readFailed?"快照已过期":rateState==="initial"?"初始速率":null
  const pageScheme = usePageColorScheme()
  const end=x.closedAt??Date.now(),[dstIP,dstPort]=splitHostPort(x.dst)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle={x.host} navigationBarTitleDisplayMode="inline" toolbar={x.closedAt?undefined:{topBarTrailing:<Button title="断开" tint="systemRed" action={()=>onDisconnect(x)}/>}}>
    <Section listRowBackground={panelRowBackground()}>
      <VStack alignment="leading" spacing={12} padding={{vertical:4}}>
        <HStack spacing={8}>
          <IconBadge icon="globe" color={x.closedAt?"systemGray":"systemBlue"} size={30}/>
          <MiniPill text={x.network||"未提供"} color="systemGreen"/>
          {x.inboundType?<MiniPill text={x.inboundType} color="systemBlue"/>:null}
          {dstPort?<MiniPill text={`:${dstPort}`}/>:null}
          <Spacer minLength={0}/>
          {status?<StatusPill text={status} color={x.closedAt||stale?"systemGray":"systemGreen"}/>:null}
        </HStack>
        <Text font={17} fontWeight="semibold" foregroundStyle="label" fixedSize={{horizontal:false,vertical:true}} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>{x.host}</Text>
        <HStack spacing={10} frame={{maxWidth:"infinity"}}>
          <VStack alignment="leading" spacing={4} modifiers={modifiers().padding(12).frame({minWidth:0,maxWidth:"infinity",alignment:"leading"}).background(<RoundedRectangle cornerRadius={13} fill={tintSurface("systemBlue",0.09,0.18)} stroke={CARD_STROKE}/>)}>
            <HStack spacing={5}><Image systemName="arrow.up.circle.fill" font={12} foregroundStyle="systemBlue"/><Text font={11.5} foregroundStyle="secondaryLabel">上传</Text></HStack>
            <Text font={18} fontWeight="semibold" foregroundStyle="label">{fmtBytes(x.up)}</Text>
            <Text font={12} fontWeight="medium" foregroundStyle="systemBlue">{connectionRate(x.upSpeed,rateState)}</Text>
          </VStack>
          <VStack alignment="leading" spacing={4} modifiers={modifiers().padding(12).frame({minWidth:0,maxWidth:"infinity",alignment:"leading"}).background(<RoundedRectangle cornerRadius={13} fill={tintSurface("systemGreen",0.09,0.18)} stroke={CARD_STROKE}/>)}>
            <HStack spacing={5}><Image systemName="arrow.down.circle.fill" font={12} foregroundStyle="systemGreen"/><Text font={11.5} foregroundStyle="secondaryLabel">下载</Text></HStack>
            <Text font={18} fontWeight="semibold" foregroundStyle="label">{fmtBytes(x.down)}</Text>
            <Text font={12} fontWeight="medium" foregroundStyle="systemGreen">{connectionRate(x.downSpeed,rateState)}</Text>
          </VStack>
        </HStack>
      </VStack>
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>周期</Text>}><DetailRow title="请求时间" value={x.start?fmtClock(x.start):""}/>{status?<DetailRow title="状态" value={status} color={x.closedAt||stale?"secondaryLabel":"systemGreen"}/>:null}<DetailRow title="持续时间" value={x.start?fmtUptime(Math.max(0,(end-x.start)/1000)):""}/></Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>目标地址</Text>}><DetailRow stacked title="地址" value={x.host}/><DetailRow title="端口" value={dstPort}/><DetailRow stacked title="目标IP" value={dstIP}/></Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>源信息</Text>}><DetailRow stacked title="源地址" value={x.src}/><DetailRow title="网络" value={x.network}/><DetailRow title="类型" value={x.inboundType??""}/></Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>规则</Text>}><DetailRow stacked title="规则" value={x.rule}/><DetailRow stacked title="链路" value={(x.chains??[]).join(" → ")}/></Section>
    {x.info?<Section listRowBackground={panelRowBackground()} header={<Text>内核信息</Text>}>
      {([['嗅探域名',x.info.sniffHost],['进程',x.info.process],['进程路径',x.info.processPath],['DNS 模式',x.info.dnsMode],['入站',x.info.inboundName],['目标地区',x.info.destinationGeoIP],['目标 ASN',x.info.destinationIPASN],['远端地址',x.info.remoteDestination]] as const).map(([name,value])=>value?<DetailRow key={name} stacked title={name} value={value}/>:null)}
    </Section>:null}
    <Section listRowBackground={panelRowBackground()} header={<Text>标识</Text>}><DetailRow stacked title="ID" value={x.id}/></Section>
  </Form>
}
function connectionTransfer(icon:string,color:string,value:string) {
  return <HStack spacing={4}><Image systemName={icon} font={10.5} foregroundStyle={color as any}/><Text font={11} fontWeight="medium" foregroundStyle={color as any} monospacedDigit lineLimit={1} minScaleFactor={0.75} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>{value}</Text></HStack>
}
function connectionTraffic(title:string,down:string,up:string) {
  return <HStack spacing={8}><Text font={11} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.75} frame={{width:44,alignment:"leading"}}>{title}</Text>{connectionTransfer("arrow.down","systemBlue",down)}{connectionTransfer("arrow.up","systemGreen",up)}</HStack>
}
type ConnectionView="list"|"group"|"rank"|"path"
const connectionViews={list:"列表",group:"分组",rank:"排行",path:"拓扑"}
const axes={device:"设备",host:"域名",node:"节点"}
const rankMetrics={traffic:"总流量",down:"下载流量",up:"上传流量",count:"连接数",downSpeed:"下载速率",upSpeed:"上传速率"}
function bucketCard(g:ConnectionBucket,view:ConnectionView,metric:TransferMetric,rank:number,active:boolean,rateState:RateState,open:boolean,toggle:()=>void){
  const n=transferValue(g,metric),value=metric==="count"?`${n} 条`:metric.endsWith("Speed")?connectionRate(n,rateState):fmtBytes(n)
  return <Button key={`bucket:${g.key}`} buttonStyle="plain" accessibilityLabel={`展开连接分组 ${g.title}`} action={toggle}>
    <VStack frame={{minWidth:0,maxWidth:"infinity"}} contentShape="rect"><Card compact>
      <HStack spacing={7}>
        {view==="rank"?<MiniPill text={rateState!=="ready"&&metric.endsWith("Speed")?"—":`#${rank}`} color={rank<=3?"systemOrange":"secondaryLabel"}/>:null}
        <Text font={14} fontWeight="semibold" lineLimit={2} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>{g.title}</Text>
        <MiniPill text={`${g.items.length} 条`} color="systemBlue"/>
        <Image systemName={open?"chevron.up":"chevron.down"} font={11} foregroundStyle="secondaryLabel"/>
      </HStack>
      {view==="path"?g.path.map((part,i)=><HStack key={String(i)} spacing={7}>
        <Image systemName={i===0?"laptopcomputer":i===g.path.length-1?"globe":"arrow.turn.down.right"} foregroundStyle={i===0?"systemIndigo":i===g.path.length-1?"systemBlue":"systemOrange"} font={11} frame={{width:16}}/>
        <Text font={12} foregroundStyle="secondaryLabel" fixedSize={{horizontal:false,vertical:true}}>{part}</Text>
      </HStack>):null}
      {view==="rank"?<HStack><Hint>{rankMetrics[metric]}</Hint><Spacer/><Text font={15} fontWeight="semibold" foregroundStyle="systemBlue" monospacedDigit>{value}</Text></HStack>:null}
      {active?connectionTraffic(rateState==="initial"?"初始速率":"速率",connectionRate(g.downSpeed,rateState),connectionRate(g.upSpeed,rateState)):null}
      {connectionTraffic("累计",fmtBytes(g.down),fmtBytes(g.up))}
    </Card></VStack>
  </Button>
}
export function ConnectionsPage({active,version,onClose,selected=true}:{active:Controller|null;version:number;onClose?:()=>void;selected?:boolean}) {
  const key=active?sourceKey(active):""
  const history=useMemo(()=>active?historyFor(active):null,[key])
  const firstFrame=()=>{
    const rows=hydrateConns(key),last=history?.display
    if(!rows)return []
    // Rates may outlive the cached list, but must not revive expired connections.
    return last&&rateSnapshots.get(last)===rows?last:rows
  }
  const prefs=usePreferences(["requestTimeout","connectionStyle"]),[conns,setConns]=useState<Conn[]>(firstFrame),[closed,setClosed]=useState<Conn[]>([]),[tab,setTab]=useState("active"),[err,setErr]=useState(""),[query,setQuery]=useState({text:"",exactHost:false}),[search,setSearch]=useState(false),[client,setClient]=useState(""),[labelsOpen,setLabelsOpen]=useState(false),[labels,setLabels]=useState<Record<string,string>>({}),[labelIP,setLabelIP]=useState(""),[label,setLabel]=useState(""),[limit,setLimit]=useState(60),[tick,setTick]=useState(0),[fresh,setFresh]=useState<Record<string,number>>({}),[sort,setSort]=useState("new"),[seenBox]=useState({seen:new Set<string>(),init:false}),[foreground,setForeground]=useState(true),[resume,setResume]=useState(0),[scene]=useState({active:true,epoch:0,stop:undefined as undefined|(()=>void),detail:false,selected:selected,pull:undefined as undefined|(()=>Promise<void>)})
  const [view,setView]=useState<ConnectionView>("list"),[axis,setAxis]=useState<Exclude<ConnectionAxis,"path">>("device"),[metric,setMetric]=useState<TransferMetric>("traffic")
  const [expandedKey,setExpandedKey]=useState<string|null>(null),[childLimit,setChildLimit]=useState(60)
  function resetGroups(){setExpandedKey(null);setChildLimit(60);setLimit(60)}
  const [detail,setDetail]=useState<{key:string;x:Conn}|null>(null)
  const [dataKey,setDataKey]=useState(key)
  const owner=useMemo(()=>({alive:true,closing:new Set<string>(),detail}),[key])
  owner.detail=detail
  useEffect(()=>()=>{owner.alive=false},[owner])
  const currentSource=()=>owner.alive&&scene.selected&&scene.active&&!!active&&key===sourceKey(active)
  const detailShown=!!active&&detail?.key===key
  const visible=selected&&!detailShown
  scene.detail=detailShown
  const [readFailed,setReadFailed]=useState(false)
  // Only the actual in-memory sample can supply rates, never a persisted list.
  const showReadError=readFailed&&!!err&&dataKey===key
  const rateState:RateState=readFailed||dataKey!==key?"failed":history?.display===conns?"ready":"initial"
  const stale=rateState!=="ready"||!history?.hasBaseline(Date.now())
  const [diagnostic]=useState(()=>new ConnectionRefreshDiagnostic())
  diagnostic.observe(selected,visible,foreground,scene.active,scene.epoch)
  // A boolean alone misses background -> active batched into one render (or a
  // repeated active). Every resume needs a new owner after epoch invalidation.
  useEffect(()=>{const changed=(phase:"active"|"inactive"|"background")=>{scene.active=phase==="active";scene.epoch++;if(!scene.active)history?.resume();diagnostic.add("scene",{scene:scene.active,epoch:scene.epoch});scene.stop?.();setForeground(scene.active);if(scene.active){setResume(n=>n+1);setErr("");setFresh({})}};AppEvents.scenePhase.addListener(changed);return()=>{scene.stop?.();AppEvents.scenePhase.removeListener(changed)}},[history])
  scene.selected=selected
  useEffect(()=>{diagnostic.add("source-change");setReadFailed(false);setDetail(null);resetGroups();setDataKey(key);setLabelIP("");setLabel("");if(!active)return;seenBox.seen.clear();seenBox.init=false;setFresh({});setLabels(clientLabels(active));setConns(firstFrame());setClosed(history?.closed??[]);setClient("")},[active&&sourceKey(active)])
  useEffect(()=>{
    // Delays belong to this poll owner, not to the retained page. A restart must
    // reveal rows whose previous owner's callbacks can no longer complete.
    setFresh({})
    if(!active||!history||!selected||!visible||!foreground){diagnostic.add("effect-skip",{reason:!active?"no-source":!selected?"not-selected":!visible?"not-visible":"not-foreground"});return}
    const diagnosticOwner=diagnostic.start();let diagnosticRequest=0
    let alive=true,request: {abort:AbortController;at:number}|undefined
    const timers=new Set<ReturnType<typeof setTimeout>>()
    const epoch=scene.epoch,current=()=>alive&&scene.active&&epoch===scene.epoch&&scene.selected&&!scene.detail
    // Native timeout/abort may settle only after JS resumes. Bound publication
    // by wall-clock age too, and reuse the normal poll to replace expired reads.
    const maxAge=Math.max(1500,prefs.requestTimeout*1000)
    setErr("");const h=history
    function expire(){
      if(!current()||!currentSource())return
      h.invalidate();setReadFailed(true);setErr("连接读取超时，等待下一次采样。")
    }
    let flight:Promise<void>|undefined
    async function run(){
      if(!current()){diagnostic.add("drop",{owner:diagnosticOwner,reason:!alive?"owner-stopped":!scene.active?"scene-inactive":epoch!==scene.epoch?"epoch-changed":!scene.selected?"not-selected":"not-visible"});return}
      if(request){
        if(Date.now()-request.at<maxAge)return
        diagnostic.add("expire",{owner:diagnosticOwner,reason:"request-expired"});request.abort.abort();request=undefined;expire()
      }
      const owned={abort:new AbortController(),at:Date.now()};request=owned
      const requestNumber=++diagnosticRequest;diagnostic.add("request-start",{owner:diagnosticOwner,request:requestNumber})
      const dropReason=()=>!alive?"owner-stopped" as const:!scene.active?"scene-inactive" as const:epoch!==scene.epoch?"epoch-changed" as const:!scene.selected?"not-selected" as const:scene.detail?"not-visible" as const:request!==owned?"request-replaced" as const:"request-expired" as const
      const publishable=()=>current()&&request===owned&&Date.now()-owned.at<maxAge&&currentSource()
      try{
        const xs=await loadConnections(active!,owned.abort.signal)
        const diagnosticTotals=diagnostic.received(xs,requestNumber,diagnosticOwner)
        if(publishable()){
          const published=h.sampleForDisplay(xs,Date.now(),owned.at);diagnostic.publish(published,requestNumber,diagnosticOwner,diagnosticTotals);setConns(published);setConnCache(key,h.active,published);setClosed([...h.closed]);setReadFailed(false);setErr("")
          const ids=[...h.active.map(x=>"a:"+x.id),...h.closed.map(x=>"c:"+x.id)]
          if(seenBox.init){
            const nw=ids.filter(id=>!seenBox.seen.has(id))
            if(nw.length){
              setFresh(f=>({...f,...Object.fromEntries(nw.map(id=>[id,1]))}))
              // Preserve the existing 60..600ms stagger, but batch rows sharing
              // a deadline instead of creating one timer/state update per row.
              for(let i=0;i<Math.min(nw.length,10);i++){
                const batch=i===9?nw.slice(i):[nw[i]]
                let timer:ReturnType<typeof setTimeout>
                timer=setTimeout(()=>{timers.delete(timer);if(current())setFresh(f=>{const o={...f};for(const id of batch)delete o[id];return o})},60*(i+1))
                timers.add(timer)
              }
            }
          }
          // Closed history is already bounded; do not retain every ID ever seen.
          seenBox.seen=new Set(ids);seenBox.init=true
        }else diagnostic.add("drop",{owner:diagnosticOwner,request:requestNumber,reason:dropReason()})
      }catch{
        diagnostic.add("request-end",{owner:diagnosticOwner,request:requestNumber,reason:"error"})
        if(publishable()){h.invalidate();setReadFailed(true);setErr(safeError())}
        else diagnostic.add("drop",{owner:diagnosticOwner,request:requestNumber,reason:dropReason()})
      }finally{
        // A current request that timed out is not an obsolete response.
        if(request===owned){if(Date.now()-owned.at>=maxAge)expire();request=undefined}
      }
    }
    // One owner for poll and pull: a pull joins the unexpired in-flight read instead of duplicating it.
    function refresh():Promise<void>{
      if(request&&flight&&Date.now()-request.at<maxAge){diagnostic.add("join",{owner:diagnosticOwner});return flight}
      diagnostic.add("schedule",{owner:diagnosticOwner,afterMs:1000})
      const p:Promise<void>=run().finally(()=>{if(flight===p)flight=undefined});flight=p;return p
    }
    void refresh();const t=setInterval(refresh,1000)
    scene.pull=refresh
    const stop=()=>{if(!alive)return;diagnostic.add("effect-stop",{owner:diagnosticOwner,reason:!scene.active?"scene-inactive":epoch!==scene.epoch?"epoch-changed":!scene.selected?"not-selected":scene.detail?"not-visible":"cleanup"});alive=false;if(scene.pull===refresh)scene.pull=undefined;request?.abort.abort();request=undefined;clearInterval(t);for(const timer of timers)clearTimeout(timer);timers.clear()}
    scene.stop=stop
    return()=>{stop();if(scene.stop===stop)scene.stop=undefined}
  },[active&&sourceKey(active),version,selected,visible,tick,foreground,resume,prefs.requestTimeout])
  const shown=useMemo(()=>{
    const source=(tab==="active"?conns:closed).filter(x=>!fresh[(tab==="active"?"a:":"c:")+x.id])
    return [...filterConnections(source,query.text,client,labels,query.exactHost)].sort(CONN_SORT_FNS[sort])
  },[conns,closed,tab,fresh,query,client,labels,sort])
  const ranking=tab==="closed"&&metric.endsWith("Speed")?"traffic":metric
  const groups=useMemo(()=>{
    if(view==="list")return []
    const buckets=groupConnections(shown,view==="path"?"path":axis,labels)
    return view==="rank"&&!(rateState!=="ready"&&ranking.endsWith("Speed"))?rankTransfers(buckets,ranking):buckets
  },[shown,view,axis,labels,ranking,rateState])
  diagnostic.render(conns,shown.length,Object.keys(fresh).length)
  const clients=useMemo(()=>Array.from(new Set([...conns,...closed].map(x=>x.sourceIP??"").filter(Boolean))),[conns,closed])
  async function close(x?:Conn,fromDetail?:typeof detail){
    const epoch=scene.epoch,target=x?"id:"+x.id:"all"
    const current=()=>currentSource()&&scene.epoch===epoch&&(!fromDetail||owner.detail===fromDetail&&scene.detail)
    if(!active||dataKey!==key||!current()||owner.closing.has(target))return
    owner.closing.add(target)
    try{
      await attempt(async()=>{
        const effect=x?`断开到 ${x.host} 的连接（${x.src}）。应用可能重新建立连接。`:`断开此Mihomo内核的全部活动连接（当前观察 ${conns.length} 条）。应用可能重新建立连接。`
        if(!await confirmed(active.name,effect,async()=>{if(current())await (x?closeConnection(active,x.id):closeAllConnections(active))})||!current())return
        if(fromDetail)setDetail(prev=>prev===fromDetail?null:prev)
        else setTick(t=>t+1)
      })
    }finally{owner.closing.delete(target)}
  }
  // Pull-to-refresh joins the poll owner's read (no duplicate request or publish). Hidden/background: nothing to refresh.
  const pullConnections=():Promise<void>=>{
    if(!active||!selected||!visible||!foreground||!scene.active)return Promise.resolve()
    return scene.pull?scene.pull():Promise.resolve()
  }
  // ScrollView can emit disappear while its selected native tab is still visible.
  // Only the tab/scene and explicit root navigation binding own polling visibility.
  function openDetail(x:Conn){if(!currentSource())return;scene.detail=true;scene.stop?.();setDetail({key,x})}
  const destination={isPresented:detailShown,onChanged:(value:boolean)=>{if(!value){scene.detail=false;setDetail(null);setResume(n=>n+1)}},content:detailShown?<ConnectionDetailPage readFailed={showReadError} rateState={detail!.x.closedAt?"ready":conns.includes(detail!.x)?rateState:"failed"} stale={(stale||!conns.includes(detail!.x))&&!detail!.x.closedAt} x={detail!.x} onDisconnect={(y:Conn)=>void close(y,detail)}/>:<Text/>}
  const now=Date.now()
  function connectionCard(x:Conn){
      const dh=x.host,[,rawPort]=splitHostPort(x.dst),dp=rawPort?":"+rawPort:"",chain=x.chains??[],dur=x.start?fmtUptime(Math.max(0,((x.closedAt??now)-x.start)/1000)):""
      const closeButton=x.closedAt?undefined:<Button title="" accessibilityLabel="关闭此连接" buttonStyle="plain" systemImage="xmark.circle.fill" foregroundStyle="tertiaryLabel" frame={{width:28,height:28}} padding={{top:11,trailing:13}} action={()=>close(x)}/>
      return <VStack spacing={0} frame={{maxWidth:"infinity"}} key={x.id+(x.closedAt??"")} contextMenu={{menuItems:<>{!x.closedAt?<Button title="关闭连接" systemImage="xmark.circle" action={()=>void close(x)}/>:null}<Button title="筛选同源连接" systemImage="laptopcomputer" disabled={!x.sourceIP} action={()=>{if(x.sourceIP){setClient(x.sourceIP);setLimit(60)}}}/><Button title="筛选同域名连接" systemImage="globe" action={()=>{setQuery({text:x.host,exactHost:true});setSearch(true);setLimit(60)}}/><Button title="复制连接信息" systemImage="doc.on.doc" action={()=>{void Pasteboard.setString([dh+dp,x.src,x.network,chain.join(" > "),x.rule].filter(Boolean).join("\n"))}}/></>}} overlay={closeButton?{alignment:"topTrailing",content:closeButton}:undefined}>
        <Button buttonStyle="plain" accessibilityLabel="查看连接详情" contentShape="rect" action={()=>openDetail(x)}>
          <VStack spacing={0} contentShape="rect" frame={{minWidth:0,maxWidth:"infinity"}}>
            <Card compact>
              <HStack spacing={6} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
                <IconBadge icon="globe" color={x.closedAt?"systemGray":"systemBlue"} size={22}/>
                <Text font={14} fontWeight="semibold" lineLimit={1} truncationMode="middle">{dh}</Text>
                {dp?<Text font={11} foregroundStyle="secondaryLabel" fixedSize={{horizontal:true,vertical:false}}>{dp}</Text>:null}
                {!x.closedAt?<Spacer minLength={0} frame={{width:30,height:28}}/>:null}
              </HStack>
              <VStack alignment="leading" spacing={7} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
                {chain.length?<HStack spacing={6}><Image systemName="arrow.triangle.branch" font={11} foregroundStyle="systemOrange"/><Text font={11.5} foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">{chain.join(" > ")}</Text></HStack>:null}
                <HStack spacing={5}><MiniPill text={x.network||"未提供"} color="systemGreen"/>{x.inboundType?<MiniPill text={x.inboundType} color="systemBlue"/>:null}<Spacer minLength={0}/><Text font={11} foregroundStyle="secondaryLabel" lineLimit={1}>{x.start?formatAgo(x.start,now):"时间未提供"}</Text>{x.closedAt&&dur?<MiniPill text={dur}/>:null}</HStack>
                {prefs.connectionStyle==="standard"?<HStack spacing={6}><Image systemName="laptopcomputer" font={11} foregroundStyle="secondaryLabel"/><Text font={11.5} foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">{labels[x.sourceIP??""]?`${labels[x.sourceIP??""]} · ${x.src}`:x.src}</Text></HStack>:null}
                <VStack alignment="leading" spacing={4} padding={{horizontal:8,vertical:5}} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={8} fill="tertiarySystemGroupedBackground"/>}>
                  {!x.closedAt?connectionTraffic(rateState==="initial"?"初始速率":"速率",connectionRate(x.downSpeed,rateState),connectionRate(x.upSpeed,rateState)):null}
                  {connectionTraffic("累计",fmtBytes(x.down),fmtBytes(x.up))}
                </VStack>
              </VStack>
            </Card>
          </VStack>
        </Button>
      </VStack>}
  return Shell({title:active?.name??"连接",refresh:pullConnections,navigationDestination:destination,onAppear:()=>{diagnostic.add("appear")},onDisappear:()=>{diagnostic.add("disappear")}, toolbar:rootToolbar("connections",onClose,<Menu label={<Image systemName="ellipsis"/>}><Button title="客户端标签" action={()=>setLabelsOpen(!labelsOpen)}/><Button title="清理已断开连接" action={async()=>{if(active)await confirmed(`${active.name} · 本地历史`,"清理本脚本已观察到的已断开历史，不操作远端连接。",async()=>{if(currentSource()){historyFor(active).clear();setClosed([])}})}}/><Button title="打断全部连接" action={()=>close()}/></Menu>),children:<>{!active?<Empty/>:dataKey!==key?null:<>{listControls(<>
      <HStack spacing={6}>
        {(["active","closed"] as const).map(k=>listSegment(k,k==="active"?"活动中":"已关闭",k==="active"?conns.length:closed.length,tab===k,()=>{setTab(k);resetGroups()},k==="active"?"systemGreen":"systemGray",k==="active"&&tab===k?"systemGreen":"tertiaryLabel"))}
        <Spacer minLength={0}/>
        <Button buttonStyle="plain" accessibilityLabel="搜索连接" action={()=>{if(search){setQuery({text:"",exactHost:false});setLimit(60)}setSearch(!search)}}>{listControlIcon("magnifyingglass",search)}</Button>
        <Menu label={listControlIcon("arrow.up.arrow.down",sort!=="new")}><Button title={sort==="new"?"✓ 最新优先":"最新优先"} action={()=>setSort("new")}/><Button title={sort==="old"?"✓ 最早优先":"最早优先"} action={()=>setSort("old")}/><Button title={sort==="down"?"✓ 下载速率":"下载速率"} action={()=>setSort("down")}/><Button title={sort==="up"?"✓ 上传速率":"上传速率"} action={()=>setSort("up")}/><Button title={sort==="traffic"?"✓ 累计流量":"累计流量"} action={()=>setSort("traffic")}/></Menu>
      </HStack>
      <Picker title="连接视图" labelsHidden pickerStyle="segmented" value={view} onChanged={(v:ConnectionView)=>{setView(v);resetGroups()}}>
        {Object.entries(connectionViews).map(([key,title])=><Text key={key} tag={key}>{title}</Text>)}
      </Picker>
      {view==="group"||view==="rank"?<HStack spacing={8}>
        <Picker title="分组依据" pickerStyle="menu" value={axis} onChanged={(v:typeof axis)=>{setAxis(v);resetGroups()}}>{Object.entries(axes).map(([key,title])=><Text key={key} tag={key}>{title}</Text>)}</Picker>
        <Spacer/>
        {view==="rank"?<Picker title="排行指标" pickerStyle="menu" value={ranking} onChanged={(v:TransferMetric)=>{setMetric(v);resetGroups()}}>{Object.entries(rankMetrics).filter(([key])=>tab==="active"||!key.endsWith("Speed")).map(([key,title])=><Text key={key} tag={key}>{title}</Text>)}</Picker>:null}
      </HStack>:null}
      {search?listSearch("搜索连接...",query.text,v=>{setQuery({text:v,exactHost:false});setLimit(60)},"清除连接搜索"):null}
      {client?<HStack spacing={8} padding={{horizontal:10,vertical:6}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue",0.10,0.20)}/>}><Image systemName="line.3.horizontal.decrease.circle.fill" font={13} foregroundStyle="systemBlue"/><Text font={12.5} fontWeight="medium" foregroundStyle="systemBlue" lineLimit={1}>{`同源筛选：${labels[client]?`${labels[client]} (${client})`:client}`}</Text><Spacer/><Button buttonStyle="plain" accessibilityLabel="清除同源筛选" action={()=>{setClient("");setLimit(60)}}><HStack spacing={3}><Text font={12} fontWeight="semibold" foregroundStyle="systemBlue">清除</Text><Image systemName="xmark.circle.fill" font={13} foregroundStyle="systemBlue"/></HStack></Button></HStack>:null}
    </>)}{showReadError?<Hint>{conns.length?"连接快照已过期，速率暂不可用。"+err:err}</Hint>:null}{labelsOpen?<Card>
      <HStack spacing={8}><IconBadge icon="tag" color="systemIndigo"/><Text font={15} fontWeight="semibold">客户端标签</Text></HStack>
      <Hint>标签仅保存在本地，按来源 IP 匹配，不修改路由器。</Hint>
      <VStack alignment="leading" spacing={8} padding={10} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemGroupedBackground"/>}>
        <Picker title="来源地址" pickerStyle="menu" value={labelIP} onChanged={(v:string)=>{setLabelIP(v);setLabel(labels[v]||"")}}><Text tag="">选择客户端</Text>{clients.map(ip=><Text key={ip} tag={ip}>{ip}</Text>)}</Picker>
        <Divider/>
        <TextField title="客户端标签" prompt="输入标签" value={label} onChanged={setLabel}/>
      </VStack>
      <Button accessibilityLabel="保存本地标签" buttonStyle="plain" disabled={!labelIP} action={async()=>{try{if(currentSource())setLabels(saveClientLabel(active,labelIP,label))}catch(e:any){await Dialog.alert({title:"保存未完成",message:String(e?.message||"本地标签保存失败")})}}}>
        <HStack spacing={5} frame={{minWidth:0,maxWidth:"infinity",alignment:"center"}} padding={{vertical:8}} background={<RoundedRectangle cornerRadius={9} fill={tintSurface("systemIndigo",0.10,0.20)}/>}><Image systemName="checkmark" font={12} foregroundStyle="systemIndigo"/><Text font={13} fontWeight="semibold" foregroundStyle="systemIndigo">保存本地标签</Text></HStack>
      </Button>
    </Card>:null}
    {view==="list"?shown.slice(0,limit).map(connectionCard):<>
      <Hint>{tab==="active"?"当前筛选的活动连接 · 累计仅含这些连接，不是全天用量":"仅统计脚本已观察到的关闭记录，不是全天用量"}</Hint>
      {groups.length===0?<Hint>暂无匹配连接</Hint>:null}
      {groups.slice(0,limit).map((g,i)=>{
        const open=g.key===expandedKey
        return <VStack key={g.key} spacing={8}>
          {bucketCard(g,view,ranking,i+1,tab==="active",rateState,open,()=>{setExpandedKey(open?null:g.key);setChildLimit(60)})}
          {open?<>{g.items.slice(0,childLimit).map(connectionCard)}<Pages hideCount limit={childLimit} total={g.items.length} more={()=>setChildLimit(childLimit+60)}/></>:null}
        </VStack>
      })}
    </>}<Pages hideCount limit={limit} total={view==="list"?shown.length:groups.length} more={()=>setLimit(limit+60)}/></>}</>})
}
type ExitAction=ServiceGroup|"exit"|"all"
function exitHeading(title:string,icon:string,color:string,action?:{label:string;accessibility:string;disabled:boolean;run:()=>void},count?:string){
  return <HStack spacing={10} listRowSeparator="hidden" padding={{top:4}}>
    <IconBadge icon={icon} color={color} size={34}/>
    <VStack alignment="leading" spacing={2} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
      <Text font={16} fontWeight="semibold" foregroundStyle="label" lineLimit={1} minimumScaleFactor={0.78}>{title}</Text>
      {count?<Text font={12} foregroundStyle="secondaryLabel" monospacedDigit>{count}</Text>:null}
    </VStack>
    {action?<Button accessibilityLabel={action.accessibility} buttonStyle="plain" disabled={action.disabled} action={action.run}>
      <HStack spacing={5} foregroundStyle="systemBlue" padding={{horizontal:10,vertical:7}} background={<RoundedRectangle cornerRadius={11} fill={tintSurface("systemBlue")}/>}>
        {action.label==="检测中…"?<ProgressView controlSize="mini"/>:<Image systemName="arrow.clockwise" font={12} fontWeight="semibold"/>}
        <Text font={12.5} fontWeight="semibold" lineLimit={1}>{action.label}</Text>
      </HStack>
    </Button>:null}
  </HStack>
}
async function openExitMap(latitude:number,longitude:number,current:()=>boolean){
  if(!current())return
  const lat=latitude.toFixed(4),lon=longitude.toFixed(4),pair=`${lat},${lon}`,title=encodeURIComponent("出口位置")
  const options=[
    {label:"苹果地图",web:`https://maps.apple.com/?ll=${pair}&q=${pair}`},
    {label:"高德地图",app:`iosamap://viewMap?sourceApplication=dashboard&poiname=${title}&lat=${lat}&lon=${lon}&dev=1`,
      web:`https://uri.amap.com/marker?position=${lon},${lat}&name=${title}&coordinate=wgs84&callnative=1&src=dashboard`},
    {label:"百度地图",app:`baidumap://map/marker?location=${pair}&coord_type=wgs84&title=${title}&content=${title}&src=ios.Wangsc1.dashboard`,
      web:`https://api.map.baidu.com/marker?location=${pair}&coord_type=wgs84&title=${title}&content=${title}&output=html&src=webapp.Wangsc1.dashboard`},
    {label:"腾讯地图",web:`https://apis.map.qq.com/uri/v1/geocoder?coord=${pair}&coord_type=1&referer=dashboard`},
    {label:"Google 地图",app:`comgooglemaps://?q=${pair}&center=${pair}`,web:`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pair)}`},
  ]
  const choice=await Dialog.actionSheet({title:"打开地图",actions:options.map(({label})=>({label}))})
  if(choice==null||!options[choice]||!current())return
  const selected=options[choice]
  if(selected.app){try{if(await Safari.openURL(selected.app))return}catch{}}
  if(!current())return
  try{if(await Safari.openURL(selected.web))return}catch{}
  if(!current())return
  try{await Safari.present(selected.web,false);return}catch{}
  if(current())await Dialog.alert({message:`未能打开${selected.label}`})
}
function exitMap(point: NonNullable<ExitInfo["point"]>, location:string, current:()=>boolean) {
  const {latitude,longitude,radius}=point,center={latitude,longitude},span=radius/43750
  const coordinates=`${latitude.toFixed(4)},${longitude.toFixed(4)}`
  return <VStack spacing={6} listRowSeparator="hidden">
    {typeof MapCameraPosition!=="undefined" && ExitMap ? <ExitMap key={coordinates}
      initialCameraPosition={MapCameraPosition.region({center,span:{latitudeDelta:span,longitudeDelta:span}})}
      mapStyle={{style:"standard",elevation:"realistic",showsTraffic:false}} annotationTitles="visible"
      controls={<><MapCompass/><MapScaleView/></>}
      modifiers={modifiers().frame({height:174}).frame({maxWidth:"infinity"}).clipShape({type:"rect",cornerRadius:14})}>
      <MapCircle center={center} radius={radius} fillColor="rgba(255,59,48,0.12)" strokeColor="systemRed" strokeStyle={{lineWidth:1}}/>
      <Marker title={location||"出口位置"} coordinate={center} systemImage="network" tint="systemRed"/>
    </ExitMap> : null}
    <Button accessibilityLabel="在地图中打开" buttonStyle="plain" action={()=>openExitMap(latitude,longitude,current)}>
      <HStack spacing={6} frame={{minHeight:36}} contentShape="rect">
        <Image systemName="mappin.and.ellipse" foregroundStyle="systemRed" font={13}/>
        <Text monospacedDigit font={12} foregroundStyle="secondaryLabel" lineLimit={1} minimumScaleFactor={0.75}>{`${latitude.toFixed(4)}, ${longitude.toFixed(4)}`}</Text>
        <Spacer minLength={0}/>
        <HStack spacing={4} foregroundStyle="systemBlue" padding={{horizontal:9,vertical:6}} background={<RoundedRectangle cornerRadius={9} fill={tintSurface("systemBlue")}/>}>
          <Text font={12} fontWeight="medium" lineLimit={1}>打开地图</Text>
          <Image systemName="arrow.up.right" font={10} fontWeight="semibold"/>
        </HStack>
      </HStack>
    </Button>
  </VStack>
}
function serviceGrid(group:ServiceGroup,results:Record<string,ServiceCheck>,busy:ExitAction|null,check:(action:ExitAction)=>Promise<void>){
  const services=EXIT_SERVICES.filter(s=>s.group===group)
  const title=group==="media"?"流媒体连通性":"AI 服务连通性"
  const done=services.filter(s=>results[s.id]&&!results[s.id].pending).length,available=services.filter(s=>results[s.id]?.state==="可用").length
  const active=(busy==="all"||busy===group)&&done<services.length
  const count=active||done>0&&done<services.length?`已检测 ${done} / ${services.length}`:done?`可用 ${available} / ${services.length}`:`共 ${services.length} 项`
  function cell(index:number){
    const item=services[index],result=results[item.id]
    const pending=active&&!result
    const detailsPending=pending||active&&result?.pending==="details"
    const scorePending=detailsPending||active&&result?.pending==="score"
    const cancelled=!active&&!!result?.pending
    const {ip,purity,verdict,routeConflict}=result??{}
    const band=purity==null?-1:finalStops.slice(1,6).filter(n=>purity>=n).length
    const color=result?.state==="可用"?"systemGreen":result?.state==="受限"?"systemOrange":result?.state==="失败"?"systemRed":"secondaryLabel"
    return <VStack key={item.id} alignment="leading" spacing={8}
      modifiers={modifiers().padding({horizontal:10,vertical:11}).frame({minWidth:0,maxWidth:"infinity",alignment:"leading"})
        .background(<RoundedRectangle cornerRadius={14} fill="tertiarySystemGroupedBackground" stroke={CARD_STROKE}/>)}>
      <HStack spacing={4} frame={{minHeight:20}}>
        <Text font={14} fontWeight="semibold" foregroundStyle="label" lineLimit={1} minimumScaleFactor={0.72} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>{item.name}</Text>
        {pending?<ProgressView controlSize="mini"/>:<MiniPill text={result?.state||"待测"} color={color}/>}
      </HStack>
      {result||active?<VStack alignment="leading" spacing={6}>
        <HStack spacing={5} frame={{minHeight:16}}>
          {result?.region?<Text font={14}>{regionFlag(result.region)}</Text>:null}
          {result?.region?<Text font={12} fontWeight="semibold" foregroundStyle="systemBlue">{result.region}</Text>:null}
          <Text font={11} foregroundStyle="secondaryLabel" lineLimit={1} minimumScaleFactor={0.8}>{result?.source||(pending?"检测中…":"地区未知")}</Text>
        </HStack>
        {result?.reason?<Text font={11} foregroundStyle={routeConflict?"systemOrange":color} lineLimit={2}>{result.reason}</Text>:null}
        {routeConflict&&routeConflict.mainRegion!==routeConflict.traceRegion?<Text font={11} foregroundStyle="secondaryLabel">{`主站 ${routeConflict.mainRegion||"未知"} · 补查 ${routeConflict.traceRegion||"未知"}`}</Text>:null}
        {group==="ai"?<VStack alignment="leading" spacing={5} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
          <Divider/>
          <HStack spacing={4}><Text font={11} foregroundStyle="secondaryLabel">{routeConflict?.usingTrace?"补查纯净度":"纯净度"}</Text><Spacer minLength={0}/>
            <Text font={12} fontWeight="semibold" lineLimit={1} minimumScaleFactor={0.75} foregroundStyle={band<0?"secondaryLabel":finalColors[band] as any}>
              {band<0?(scorePending?"检测中…":cancelled?"已取消":ip?"查询失败":"无出口数据"):`${purity} · ${finalLevels[band]}`}
            </Text>
          </HStack>
          <VStack alignment="leading" spacing={3}>
            <Text font={11} foregroundStyle="secondaryLabel">综合判定</Text>
            <Text font={12} fontWeight="medium" fixedSize={{horizontal:false,vertical:true}}
              foregroundStyle={verdict?.tone==="good"?"systemGreen":verdict?.tone==="warn"?"systemOrange":verdict?.tone==="bad"?"systemRed":"secondaryLabel"}>
              {verdict?.text||(scorePending?"检测中…":cancelled?"已取消":"数据不足")}
            </Text>
          </VStack>
        </VStack>:null}
      </VStack>:null}
    </VStack>
  }
  return <Section listRowBackground={panelRowBackground()}>
    {exitHeading(title,group==="media"?"play.rectangle":"sparkles",group==="media"?"systemOrange":"systemIndigo",{
      label:active?"检测中…":done?"重新检测":"检测",accessibility:`检测${title}`,disabled:busy!==null,run:()=>check(group)
    },count)}
    <VStack spacing={9} padding={{vertical:4}}>
      {services.map((item,i)=>i%2===0?<HStack key={item.id} alignment="top" spacing={9}>
        {cell(i)}{cell(i+1)}
      </HStack>:null)}
    </VStack>
  </Section>
}
const ipFinalSections=[
  ["sec-info","IP 信息"],["sec-risk","风险检测"],["sec-bgp","BGP 拓扑"],["sec-net","网络检测"],
] as const
type IPFinalID=typeof ipFinalSections[number][0]
const finalLevels=["高风险","中风险","低风险","正常","纯净","极度纯净"]
const finalColors=["#dc3737","#f8801c","#eab308","#84bd16","#18b966","#10834d"]
const finalStops=[0,30,50,70,80,90,100]
function finalScore(report:FinalReport,privacy:boolean){
  const score=report.score
  if(score===null)return null
  const index=finalStops.slice(1,6).filter(n=>score>=n).length,color=finalColors[index]
  const x=6+48*(index+(score-finalStops[index])/(finalStops[index+1]-finalStops[index]))
  const scale=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 18" width="300" height="18">${finalColors.map((c,i)=>`<rect x="${6+i*48}" y="5" width="48" height="8" fill="${c}"/>`).join("")}<circle cx="${x}" cy="9" r="8" fill="${color}" opacity="0.35"/><circle cx="${x}" cy="9" r="5" fill="${color}" stroke="white" stroke-width="2"/></svg>`
  return <VStack alignment="leading" spacing={12} padding={{vertical:6}}>
    <HStack spacing={6}><Image systemName="speedometer" foregroundStyle="systemGreen"/><Text font={15} fontWeight="semibold">纯净度评分</Text><Spacer/>
      {report.confidence?<MiniPill text={finalText(report.confidence,privacy)} color={report.confidence.includes("高")?"systemGreen":"systemOrange"}/>:null}
    </HStack>
    <HStack spacing={14}>
      <Text font={46} fontWeight="bold" monospacedDigit foregroundStyle={color as any}>{score}</Text>
      <VStack alignment="leading" spacing={5}>
        <StatusPill text={finalText(report.level,privacy)||finalLevels[index]} color={color} dot={false}/>
        {report.description?<Text font={13} foregroundStyle="secondaryLabel" fixedSize={{horizontal:false,vertical:true}}>{finalText(report.description,privacy)}</Text>:null}
      </VStack>
    </HStack>
    <VStack spacing={3}>
      <SVG code={scale} resizable frame={{height:19}}/>
      <HStack spacing={0}>{finalStops.map((n,i)=><><Text key={n} font={10} monospacedDigit foregroundStyle="secondaryLabel">{n}</Text>{i<6?<Spacer minLength={0}/>:null}</>)}</HStack>
      <HStack spacing={0}>{finalLevels.map((name,i)=><Text key={name} font={10.5} fontWeight={index===i?"semibold":"regular"} lineLimit={1} minimumScaleFactor={0.75} foregroundStyle={index===i?color as any:"secondaryLabel"} frame={{minWidth:0,maxWidth:"infinity"}}>{name}</Text>)}</HStack>
    </VStack>
    {report.signals.map(([kind,value],i)=><HStack key={i} alignment="top" spacing={7}>
      <Image systemName={kind==="good"?"checkmark.circle":kind==="warn"?"exclamationmark.circle":"xmark.circle"} font={14} foregroundStyle={kind==="good"?"systemGreen":kind==="warn"?"systemOrange":"systemRed"}/>
      <Text font={13} fixedSize={{horizontal:false,vertical:true}}>{finalText(value,privacy)}</Text>
    </HStack>)}
  </VStack>
}
function finalRatio(human:number){
  const machine=Math.round((100-human)*100)/100
  const bar=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 8" width="200" height="8"><rect width="200" height="8" fill="#ef4444"/><rect width="${human*2}" height="8" fill="#22c55e"/></svg>`
  return <VStack spacing={5}>
    <HStack spacing={4}><Text font={11.5} fontWeight="medium" foregroundStyle="systemGreen">{`人类 ${human}%`}</Text><Spacer minLength={0}/><Text font={11.5} fontWeight="medium" foregroundStyle="systemRed">{`机器 ${machine}%`}</Text></HStack>
    <SVG code={bar} resizable frame={{height:8}}/>
  </VStack>
}
function finalInfo(report:FinalReport,privacy:boolean){
  const icons:Record<string,string>={"位置":"location","ASN 号码":"network","ASN 归属":"square.stack.3d.up","企业归属":"building.2","实际用途":"point.3.connected.trianglepath.dotted","人机比例":"person.2","邮编":"envelope","经纬度":"scope"}
  return <>
    {finalScore(report,privacy)}
    {report.rows.map(([key,value,tag])=><HStack key={key} spacing={10} padding={{vertical:3}}>
      <HStack spacing={6} frame={{width:87,alignment:"leading"}}>
        <Image systemName={icons[key]} font={13} foregroundStyle="secondaryLabel" frame={{width:17}}/>
        <Text font={13} foregroundStyle="secondaryLabel" lineLimit={1} minimumScaleFactor={0.85}>{key}</Text>
      </HStack>
      <VStack alignment="leading" spacing={5} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
        {key==="人机比例"&&report.human!==null?finalRatio(report.human):<Text font={14} fontWeight="medium" fixedSize={{horizontal:false,vertical:true}}>{finalText(value,privacy)||"—"}</Text>}
        {tag?<MiniPill text={finalText(tag,privacy)} color={/机房|IDC/.test(tag)?"systemRed":"systemBlue"}/>:null}
      </VStack>
    </HStack>)}
  </>
}
function finalRisk(report:FinalReport,privacy:boolean,expanded:boolean,toggle:()=>void){
  return <>
    {report.factors.map(([group,name,value,cls],i)=><VStack key={i} spacing={8} alignment="leading">
      {report.factors[i-1]?.[0]!==group?<Text font={12} fontWeight="semibold" foregroundStyle="secondaryLabel">{finalText(group,privacy)}</Text>:null}
      <HStack><Text font={14}>{finalText(name,privacy)}</Text><Spacer/>
        <StatusPill text={finalText(value,privacy)} color={cls.includes("danger")?"systemRed":cls.includes("warn")?"systemOrange":cls.includes("good")?"systemGreen":"secondaryLabel"}/>
      </HStack>
    </VStack>)}
    {report.lists.length?<Button accessibilityLabel={expanded?"收起黑名单":"展开黑名单"} buttonStyle="plain" action={toggle}>
      <HStack spacing={8} frame={{minHeight:36}} contentShape="rect">
        <Text font={14} fontWeight="semibold">黑名单</Text><Spacer/>
        <Image systemName={expanded?"chevron.up":"chevron.down"} font={12} fontWeight="semibold" foregroundStyle="secondaryLabel"/>
      </HStack>
    </Button>:null}
    {expanded?report.lists.map((v,i)=><Text key={i} foregroundStyle={v.startsWith("✓")?"systemGreen":"systemRed"} font={13}>{finalText(v,privacy)}</Text>):null}
  </>
}
function finalBGP(report:FinalReport,privacy:boolean){
  return <>
    {report.graph?<SVG code={report.graph.code} resizable frame={{height:report.graph.height}}/>:null}
    {report.note?<Text font={12} foregroundStyle="secondaryLabel" fixedSize={{horizontal:false,vertical:true}}>{finalText(report.note,privacy)}</Text>:null}
    {report.origin?<HStack><IconBadge icon="network" color="systemIndigo"/><Text font={15} fontWeight="semibold">{report.origin}</Text><MiniPill text="本网络" color="systemIndigo"/></HStack>:null}
    {report.paths.map((path,i)=><VStack key={i} alignment="leading" spacing={7}>
      <Text font={12} foregroundStyle="secondaryLabel">{`上游路径 ${i+1}`}</Text>
      {path.map(([asn,name],j)=><HStack key={j} spacing={6}>
        <Image systemName="arrow.turn.down.right" font={12} foregroundStyle="secondaryLabel"/>
        <Text font={13} fontWeight="semibold" foregroundStyle="systemBlue">{asn}</Text>
        <Text font={12} foregroundStyle="secondaryLabel">{finalText(name,privacy)}</Text>
        {j===path.length-1?<MiniPill text="Tier 1" color="systemGreen"/>:null}
      </HStack>)}
    </VStack>)}
  </>
}
function finalNetwork(pings:string[][],privacy:boolean,refresh:()=>void,refreshing:boolean,loading:boolean){
  return <>
    <HStack spacing={6}>
      <Text font={13} fontWeight="semibold" lineLimit={1} minimumScaleFactor={0.8}>网络连通性 · 延迟中位数</Text>
      <Spacer minLength={0}/>
      <Button accessibilityLabel="刷新网络连通性" buttonStyle="plain" disabled={refreshing||loading} action={refresh}>
        <HStack spacing={4} foregroundStyle="systemBlue" padding={{horizontal:10,vertical:7}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue")}/>}>
          {refreshing?<ProgressView controlSize="mini"/>:<Image systemName="arrow.clockwise" font={12} fontWeight="semibold"/>}
          <Text font={12.5} fontWeight="medium">{refreshing?"刷新中":"刷新"}</Text>
        </HStack>
      </Button>
    </HStack>
    {pings.map(([name,ms],i)=>i%2===0?<HStack spacing={9} key={i}>
      {[[name,ms],pings[i+1]].filter(Boolean).map(([label,time],j)=>{
        const delay=parseFloat(time)
        return <VStack key={j} alignment="leading" spacing={4} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
          <Text font={13} fontWeight="medium">{finalText(label,privacy)}</Text>
          <Text font={14} monospacedDigit foregroundStyle={!Number.isFinite(delay)?"secondaryLabel":delay<150?"systemGreen":delay<500?"systemOrange":"systemRed"}>{finalText(time,privacy)||"—"}</Text>
        </VStack>
      })}
    </HStack>:null)}
  </>
}
function useIPFinal(visible:()=>boolean,privacy:boolean,checkingAll:boolean){
  const [session]=useState(()=>({web:null as WebViewController|null,visit:0,ping:null as WebViewController|null,
    task:null as Promise<void>|null,partial:false,resume:"" as ""|"report"|"ping"}))
  const [pings,setPings]=useState<string[][]|null>(null),[refreshing,setRefreshing]=useState(false)
  const [pingError,setPingError]=useState(false)
  function cancelPing(){const ping=session.ping;session.ping=null;ping?.dispose()}
  async function refresh(){
    if(!visible()||session.task||session.ping)return
    let ctrl:WebViewController|null=null
    setPingError(false);setRefreshing(true)
    try{
      ctrl=new WebViewController({ephemeral:true});session.ping=ctrl
      const result=await refreshConnectivity(ctrl,()=>session.ping===ctrl)
      if(session.ping===ctrl)setPings(result)
    }catch{if(session.ping===ctrl)setPingError(true)}
    finally{if(session.ping===ctrl){cancelPing();setRefreshing(false)}}
  }
  const [expanded,setExpanded]=useState(false)
  const [report,setReport]=useState<FinalReport|null>(null),[tab,setTab]=useState<IPFinalID>("sec-info")
  const [loading,setLoading]=useState(false),[notice,setNotice]=useState("")
  function dispose(){
    session.visit++
    const old=session.web;session.web=null;old?.dispose()
  }
  function cancel(manual=false){
    if(manual&&session.task)setNotice(session.partial?"已取消，仅显示部分结果":"已取消 IPFinal 检测")
    session.resume="";session.task=null
    dispose();cancelPing();setRefreshing(false);setLoading(false)
  }
  function pause(){
    if(!session.task&&!session.ping)return
    const pending=session.task?"report":"ping"
    cancel();session.resume=pending
  }
  function resume(){
    if(!visible()||!session.resume)return
    const pending=session.resume;session.resume=""
    if(pending==="report")void load(true);else void refresh()
  }
  useEffect(()=>()=>{session.resume="";session.task=null;dispose();cancelPing()},[])
  function load(resuming=false){
    if(session.task)return session.task
    if(!visible())return Promise.resolve()
    const visit=++session.visit
    cancelPing();setRefreshing(false);setPingError(false)
    if(!resuming){session.partial=false;setPings(null);setReport(null);setExpanded(false)}
    setLoading(true);setNotice("")
    const task=readReport(visit,resuming).finally(()=>{
      if(session.visit===visit){session.task=null;dispose();setLoading(false)}
    })
    session.task=task
    return task
  }
  async function readReport(visit:number,resuming:boolean){
    let last="",optionalGraph=false,unchanged=0
    try{
      const ctrl=new WebViewController({ephemeral:true})
      session.web=ctrl
      if(!await ctrl.loadURL("https://ipfinal.com/"))throw Error()
      for(let attempt=0;attempt<96&&session.visit===visit;attempt++){
        const json=await ctrl.evaluateJavaScript<string>(finalSnapshot)
        if(session.visit!==visit)return
        if(json&&json!==last){
          const next=parseFinalSnapshot(json)
          last=json;unchanged=0;optionalGraph=next.optionalGraph
          const hasData=next.score!==null||next.rows.length||next.factors.length||next.lists.length||next.graph||next.origin||next.paths.length||next.pings.length
          if(hasData&&(!resuming||next.done||next.score!==null||next.rows.length)){setReport(next);session.partial=!next.done}
          if(next.done){
            if(!hasData){setReport(null);setNotice("IPFinal 未返回检测数据")}
            return
          }
        }else if(json&&optionalGraph&&++unchanged>=10){
          setNotice("部分检测未完成：未返回 BGP 拓扑");return
        }
        if(!json){unchanged=0;if(attempt>=4)throw Error()}
        await new Promise<void>(resolve=>setTimeout(resolve,attempt<8?450:1000))
      }
      if(session.visit===visit)setNotice(session.partial?"部分检测未完成":"未获取到 IPFinal 报告，请重试")
    }catch{if(session.visit===visit)setNotice(session.partial?"部分检测未完成":"IPFinal 报告读取失败，请重试")}
  }
  const task=session.task,ping=session.ping
  const ready=report&&(!report.reportError||tab==="sec-net")&&(tab==="sec-info"?report.score!==null||report.rows.length:tab==="sec-risk"?report.factors.length||report.lists.length:tab==="sec-bgp"?report.graph||report.origin||report.paths.length:(pings??report.pings).length)
  const card=<Section listRowBackground={panelRowBackground()}>
    {exitHeading("IP 检测","globe","systemIndigo",{
      label:loading?"检测中…":report?"重新检测":"检测",accessibility:loading?"检测中…":"检测 IPFinal",disabled:loading||checkingAll,run:()=>load()
    },"IPFinal")}
    <Picker title="IPFinal 检测项目" labelsHidden pickerStyle="segmented" value={tab} onChanged={setTab}>
      {ipFinalSections.map(([id,title])=><Text key={id} tag={id}>{title}</Text>)}
    </Picker>
    {notice?<Text font={12} foregroundStyle="secondaryLabel">{notice}</Text>:null}
    {loading&&!ready?<HStack><ProgressView controlSize="small"/><Text font={13} foregroundStyle="secondaryLabel">正在获取检测结果…</Text></HStack>:null}
    {report&&!loading&&!ready?<Text font={13} foregroundStyle="secondaryLabel">{report.reportError&&tab!=="sec-net"?"IPFinal 未返回 IP 报告":tab==="sec-bgp"&&report.graphError?"暂无可用的上游路径":"此项暂无数据"}</Text>:null}
    {tab==="sec-net"&&pingError?<Text font={12} foregroundStyle="secondaryLabel">连通性刷新失败，请重试</Text>:null}
    {tab==="sec-net"?finalNetwork(pings??report?.pings??[],privacy,refresh,refreshing,loading):report&&ready?(
      tab==="sec-info"?finalInfo(report,privacy):tab==="sec-risk"?finalRisk(report,privacy,expanded,()=>setExpanded(v=>!v)):finalBGP(report,privacy)
    ):null}
  </Section>
  // Validate a standalone button against the task it was drawn for. A parallel
  // request has its own identity and may have started a WebView since that draw.
  const ownsTask=()=>!!(task&&session.task===task||ping&&session.ping===ping)
  const cancelCurrent=()=>{if(session.task||session.ping)cancel(true)}
  return {card,load,pause,resume,ownsTask,cancelCurrent,running:loading||refreshing}
}
export function PhoneExitPage({isSelected}:{isSelected?:()=>boolean}={}) {
  const scheme=usePageColorScheme(),[owner]=useState(()=>({active:false,foreground:true,vis:new SceneVisibility(),request:null as AbortController|null,privacy:exitPrivacy(),locationId:0,started:false,checking:false}))
  const [info,setInfo]=useState<ExitInfo|null>(null),[busy,setBusy]=useState<ExitAction|null>(null),[error,setError]=useState(false)
  const [interrupted,setInterrupted]=useState(false)
  const [results,setResults]=useState<Record<string,ServiceCheck>>({})
  const [privacy,setPrivacy]=useState(owner.privacy)
  const ipFinal=useIPFinal(()=>owner.active&&owner.foreground,privacy,busy==="all")
  const [purity]=useState(aiPurityReader)
  const cancel=()=>{const req=owner.request;owner.request=null;owner.checking=false;req?.abort();purity.close()}
  const stop=()=>{owner.active=false;cancel()}
  function interrupt(){
    if(owner.checking)setInterrupted(true)
    if(owner.request){cancel();setBusy(null)}
    ipFinal.pause()
  }
  function startIfVisible(){
    if(!owner.active||!owner.foreground||isSelected?.()===false)return
    if(owner.started){ipFinal.resume();return}
    owner.started=true
    return check("all")
  }
  function appear(){
    owner.vis.appear();owner.active=true
    if(!owner.request)setBusy(null)
    return startIfVisible()
  }
  function disappear(){
    if(owner.active)owner.vis.disappear(Date.now())
    owner.active=false;interrupt()
  }
  useEffect(()=>{
    const phase=(value:string)=>{
      owner.foreground=value==="active"
      if(owner.vis.scene(owner.foreground,Date.now())&&isSelected?.()!==false)owner.active=true
      // A transient inactive scene (e.g. Control Center) is not a background exit.
      if(value==="background")interrupt()
      if(owner.foreground)void startIfVisible()
    }
    AppEvents.scenePhase.addListener(phase)
    return ()=>{stop();AppEvents.scenePhase.removeListener(phase)}
  },[])
  async function check(action:ExitAction){
    if(owner.request||!owner.active||!owner.foreground)return
    const req=new AbortController();owner.request=req;owner.checking=true;setInterrupted(false);setBusy(action)
    const valid=()=>owner.request===req&&!req.signal.aborted
    const jobs:Promise<void>[]=[]
    try{
      const reportJob=action==="all"?ipFinal.load():null
      if(action==="exit"||action==="all"){
        owner.locationId++;setError(false);setInfo(null)
        jobs.push(checkPhoneExit(req.signal).then(result=>{if(valid())setInfo(result)},()=>{if(valid())setError(true)}))
      }
      if(action!=="exit"){
        setResults(previous=>{
          const next={...previous}
          for(const s of EXIT_SERVICES)if(action==="all"||s.group===action)delete next[s.id]
          return next
        })
        jobs.push(inspectServices(action,req.signal,(id,result)=>{
          if(valid())setResults(previous=>({...previous,[id]:result}))
        },purity.score))
      }
      await Promise.all(jobs)
      if(valid())owner.checking=false
      await reportJob
    }finally{if(valid()){owner.request=null;owner.checking=false;setBusy(null)}}
  }
  const reading=(busy==="exit"||busy==="all")&&!info&&!error
  const exitAction={label:reading?"检测中…":info?"重新检测":"检测",accessibility:info?"重新检测":"检测出口 IP",disabled:busy!==null,run:()=>check("exit")}
  const ipv6=info?.ip.includes(":")
  const request=owner.request,locationId=owner.locationId
  const allButton=<Button title="全部检测" action={()=>check("all")}/>
  const cancelButton=<Button title="取消" accessibilityLabel="取消全部进行中的检测" action={()=>{
    if(!owner.active||(request?request!==owner.request:!ipFinal.ownsTask()))return
    ipFinal.cancelCurrent()
    if(owner.request){cancel();setBusy(null)}
  }}/>
  const toolbar={topBarTrailing:busy?cancelButton:ipFinal.running?<HStack spacing={12}>
    {cancelButton}{allButton}
  </HStack>:allButton}
  return <Form {...pageBars(scheme)} preferredColorScheme={scheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle="出口 IP" navigationBarTitleDisplayMode="inline" toolbar={toolbar} onAppear={appear} onDisappear={disappear}>
    <Section listRowBackground={panelRowBackground()}>
      {exitHeading("当前出口","globe","systemTeal",exitAction)}
      <HStack spacing={8} listRowSeparator="hidden" padding={{leading:12,trailing:5,vertical:7}}
        background={<RoundedRectangle cornerRadius={14} fill={tintSurface("systemTeal",0.08,0.14)}/>}>
        <MiniPill text={info?(ipv6?"IPv6":"IPv4"):"IP"} color="systemTeal"/>
        <Text font={ipv6?15:20} fontWeight="semibold" monospacedDigit foregroundStyle="label" minimumScaleFactor={0.72} lineLimit={ipv6?3:1}
          fixedSize={{horizontal:false,vertical:true}} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>{info?displayExitIP(info.ip,privacy):reading?"加载中…":"待检测"}</Text>
        <Button accessibilityLabel={privacy?"显示完整 IP":"隐藏 IP"} buttonStyle="plain" action={()=>{
          if(!owner.active)return
          const next=!owner.privacy
          owner.privacy=next;setPrivacy(next)
          if(!saveExitPrivacy(next))void Dialog.alert({message:"隐私设置仅本次生效，未能保存。"})
        }}>
          <Image systemName={privacy?"eye.slash":"eye"} font={17} foregroundStyle="systemBlue" frame={{width:44,height:44}} contentShape="rect"/>
        </Button>
      </HStack>
      {error?<Text font={13} foregroundStyle="systemOrange">未获取到有效结果，请稍后重试。</Text>:null}
      {interrupted?<Text font={13} foregroundStyle="secondaryLabel">检测已中断，可重新检测未完成的项目。</Text>:null}
      {info?.point?exitMap(info.point,finalText(info.location,privacy),()=>owner.active&&locationId===owner.locationId):null}
    </Section>
    {ipFinal.card}
    {serviceGrid("media",results,busy,check)}
    {serviceGrid("ai",results,busy,check)}
  </Form>
}
export function DNSPage({c}:{c:Controller}) {
  const pageScheme = usePageColorScheme()
  const [name,setName]=useState(""),[type,setType]=useState("A"),[answer,setResult]=useState<{key:string;value:{status:number;answers:{data:string;ttl:number}[]}}|null>(null)
  const source=sourceKey(c),trimmed=name.trim(),key=JSON.stringify([source,trimmed,type])
  const {scene}=usePageScene()
  const [guard]=useState({alive:true,visible:true,key,epoch:0,sceneEpoch:scene.epoch,pending:false}),[,paint]=useState(0)
  const invalidate=()=>{guard.epoch++;guard.pending=false}
  if(guard.key!==key||guard.sceneEpoch!==scene.epoch){guard.key=key;guard.sceneEpoch=scene.epoch;invalidate()}
  const appear=()=>{guard.visible=true;scene.vis.appear();paint(n=>n+1)}
  scene.restore=appear
  const disappear=()=>{scene.vis.disappear(Date.now());guard.visible=false;invalidate()}
  useEffect(()=>()=>{guard.alive=false;guard.epoch++},[])
  const busy=guard.pending,result=answer?.key===key?answer.value:null,epoch=guard.epoch
  const current=()=>guard.alive&&guard.visible&&scene.active&&scene.epoch===guard.sceneEpoch&&guard.epoch===epoch&&sourceKey(c)===source
  async function lookup(){
    if(!current()||guard.pending)return
    if(!isValidDnsQuery(trimmed,type)){await Dialog.alert({title:"输入无效",message:"请输入有效的域名（例如 example.com）"});return}
    guard.pending=true;paint(n=>n+1)
    try{
      await confirmed(c.name,`通过当前内核DNS查询 ${trimmed} (${type})，可能向其配置的DNS服务器发送域名。`,async()=>{
        if(!current())return
        setResult(null)
        const value=await queryDNS(c,trimmed,type)
        if(current())setResult({key,value})
      })
    }catch{if(current())await Dialog.alert({title:"操作未完成",message:safeError()})}
    finally{if(current()){guard.pending=false;paint(n=>n+1)}}
  }
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle="域名查询" navigationBarTitleDisplayMode="inline" onAppear={appear} onDisappear={disappear}>
    <Section listRowBackground={panelRowBackground()} header={<Text>查询参数</Text>}>
      <HStack spacing={10}><IconBadge icon="globe" color="systemTeal" size={26}/><TextField title="域名" value={name} onChanged={setName} prompt="输入要查询的域名" autocorrectionDisabled textInputAutocapitalization="never"/></HStack>
      <HStack spacing={10}><IconBadge icon="tag" color="systemBlue" size={26}/><Picker title="类型" pickerStyle="menu" value={type} onChanged={setType}>{["A","AAAA","CNAME","TXT","MX","HTTPS"].map(t=><Text key={t} tag={t}>{t}</Text>)}</Picker></HStack>
      <Button accessibilityLabel="查询" buttonStyle="plain" disabled={busy||!trimmed} action={lookup}>
        <HStack spacing={6} padding={{vertical:10}} frame={{maxWidth:"infinity",alignment:"center"}} background={<RoundedRectangle cornerRadius={12} fill={tintSurface("systemTeal",0.13,0.24)} stroke={CARD_STROKE}/>}>
          <Image systemName="magnifyingglass" font={14} fontWeight="semibold" foregroundStyle="systemTeal"/>
          <Text font={15} fontWeight="semibold" foregroundStyle="systemTeal">{busy?"查询中…":"查询"}</Text>
        </HStack>
      </Button>
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>解析结果</Text>}>
      {!result?<Text font={13.5} foregroundStyle="secondaryLabel">尚未查询</Text>:<VStack alignment="leading" spacing={10} padding={{vertical:4}}>
        <HStack spacing={8}>
          <StatusPill text={`状态 ${result.status}`} color={result.status===0?"systemGreen":"systemOrange"}/>
          <MiniPill text={`${result.answers.length} 条记录`} color="systemBlue"/>
          <Spacer/>
        </HStack>
        {result.answers.length?result.answers.map((ans,i)=><HStack key={`${i}-${ans.data}-${ans.ttl}`} spacing={8} padding={{horizontal:11,vertical:9}} frame={{maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemGroupedBackground"/>}>
          <Text font={13.5} fontWeight="medium" foregroundStyle="label">{ans.data}</Text>
          <Spacer/>
          <MiniPill text={`TTL ${ans.ttl}`} color="systemTeal"/>
        </HStack>):<Text font={12.5} foregroundStyle="secondaryLabel">无解析记录返回</Text>}
      </VStack>}
    </Section>
  </Form>
}
type NikkiPageProps={c:Controller;kind:"profile"|"subscription"|"rule";isMoreSelected?:()=>boolean}
export function ManagementPage(props:NikkiPageProps) {
  return NikkiManagementPage(props)
}
// More-page Bento dashboard components following the shared iOS grouped card language.
function MorePanel({children,contentInset=0,spacing=0}:any) {
  // Business inset must not occupy the host's common `padding` prop on MorePanel.
  if(contentInset)return <VStack alignment="leading" spacing={spacing} modifiers={modifiers().padding(contentInset).frame({minWidth:0,maxWidth:"infinity",alignment:"leading"}).background(<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE}/>)}>{children}</VStack>
  return <VStack alignment="leading" spacing={spacing} frame={{maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE}/>}>{children}</VStack>
}
function MoreHeading({children}:any) { return <Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{leading:6,top:10,bottom:0}} frame={{maxWidth:"infinity",alignment:"leading"}}>{children}</Text> }
function MoreSeparator() { return <Divider padding={{leading:55}}/> }
function MoreMetricTile({title,icon,color,value,subtitle,updateDot=false}:{title:string;icon:string;color:string;value:string;subtitle:string;updateDot?:boolean}) {
  return <VStack alignment="leading" spacing={6} modifiers={modifiers().padding({horizontal:13,vertical:11}).frame({minWidth:0,maxWidth:"infinity",alignment:"leading"}).background(<RoundedRectangle cornerRadius={14} fill="tertiarySystemGroupedBackground" stroke={CARD_STROKE}/>)}>
    <HStack spacing={6}>
      <Image systemName={icon} font={12} fontWeight="semibold" foregroundStyle={color as any}/>
      <Text font={12.5} fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1}>{title}</Text>
      <Spacer/>
      <Text font={15} fontWeight="semibold" foregroundStyle="label" fixedSize={{horizontal:true,vertical:false}} lineLimit={1} overlay={updateDot?{alignment:"topTrailing",content:<Circle fill="systemGreen" frame={{width:6,height:6}} offset={{x:6,y:-2}}/>}:undefined}>{value}</Text>
    </HStack>
    <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1} minimumScaleFactor={0.8}>{subtitle}</Text>
  </VStack>
}
function MoreBentoCard({title,subtitle,icon,color}:{title:string;subtitle:string;icon:string;color:string}) {
  return <HStack alignment="center" spacing={10} modifiers={modifiers().padding({horizontal:13,vertical:13}).frame({minWidth:0,maxWidth:"infinity",alignment:"leading"}).background(<RoundedRectangle cornerRadius={16} fill={CARD_BG} stroke={CARD_STROKE}/>)}>
    <IconBadge icon={icon} color={color} size={32}/>
    <VStack alignment="leading" spacing={2} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
      <Text font={14.5} fontWeight="semibold" foregroundStyle="label" lineLimit={1}>{title}</Text>
      <Text font={11} foregroundStyle="secondaryLabel" lineLimit={1} minimumScaleFactor={0.85}>{subtitle}</Text>
    </VStack>
  </HStack>
}
function MoreActionCell({title,icon,color}:{title:string;icon:string;color:string}) {
  return <HStack alignment="center" spacing={9} modifiers={modifiers().padding({horizontal:11,vertical:11}).frame({minWidth:0,maxWidth:"infinity",alignment:"leading"}).background(<RoundedRectangle cornerRadius={13} fill="tertiarySystemGroupedBackground" stroke={CARD_STROKE}/>)}>
    <IconBadge icon={icon} color={color} size={28}/>
    <Text font={13.5} fontWeight="medium" foregroundStyle="label" lineLimit={1} minimumScaleFactor={0.85}>{title}</Text>
  </HStack>
}
function MoreDnsCell({title,icon}:{title:string;icon:string}) {
  return <VStack alignment="center" spacing={8} modifiers={modifiers().padding({horizontal:6,vertical:12}).frame({minWidth:0,maxWidth:"infinity",alignment:"center"}).background(<RoundedRectangle cornerRadius={13} fill="tertiarySystemGroupedBackground" stroke={CARD_STROKE}/>)}>
    <IconBadge icon={icon} color="systemTeal" size={30}/>
    <Text font={11.5} fontWeight="medium" foregroundStyle="label" lineLimit={1} minimumScaleFactor={0.82}>{title}</Text>
  </VStack>
}
const moreSnapshots=new Map<string,{core?:string;app?:string;runtime?:NikkiRuntime;running?:boolean|null}>()
const morePrefetch=new Set<string>()
export function prefetchMoreVersions(active:Controller|null){
 if(!active)return;const key=sourceKey(active),snapSource=JSON.stringify(active)+controllerAuthTag(active);if(morePrefetch.has(key))return;morePrefetch.add(key)
 try{const saved=Storage.get<any>("dashboard_versions_snapshot_v1");if(saved?.source===snapSource&&!moreSnapshots.has(key))moreSnapshots.set(key,{core:typeof saved.core==="string"?saved.core:undefined,app:typeof saved.app==="string"?saved.app:undefined})}catch{}
 let baseline=moreSnapshots.get(key)
 const current=()=>morePrefetch.has(key)&&moreSnapshots.get(key)===baseline&&sourceKey(active)===key
 const remember=(x:{core?:string;app?:string})=>{if(!current())return;const patch:typeof x={};if(x.core&&x.core!=="未提供")patch.core=x.core;if(x.app&&x.app!=="未提供")patch.app=x.app;const value={...moreSnapshots.get(key),...patch};baseline=value;moreSnapshots.set(key,value);try{Storage.set("dashboard_versions_snapshot_v1",{source:snapSource,core:value.core,app:value.app})}catch{}}
 const rememberRuntime=(runtime:NikkiRuntime)=>{if(current()){baseline={...baseline,runtime,running:runtime.running};moreSnapshots.set(key,baseline)}}
 prefetchNikkiManagement(active)
 void Promise.all([
   loadRuntimeVersions(active,remember).then(remember).catch(()=>{}),
   active.kind==="openwrt"&&active.plugin==="nikki"?loadNikkiRuntime(active).then(rememberRuntime).catch(()=>{}):Promise.resolve()
 ]).finally(()=>morePrefetch.delete(key))
}
export function MorePage({active,version=0,onChanged:_onChanged,onClose,selected=true,isMoreSelected}:{isMoreSelected?:()=>boolean;active:Controller|null;version?:number;onChanged:()=>void;onClose?:()=>void;selected?:boolean}) {
  const p=usePreferences(["theme","defaultPage"])
  const {scene,revision}=usePageScene()
  const moreKey=active?`${sourceKey(active)}|${overviewSource(active)}`:""
  const cachedVersions=active?moreSnapshots.get(moreKey)??moreSnapshots.get(sourceKey(active)):undefined
  const [core,setCore]=useState(cachedVersions?.core??"未提供"),[app,setApp]=useState(cachedVersions?.app??"未提供"),[err,setErr]=useState(""),[visible,setVisible]=useState(selected),[busy,setBusy]=useState(false),[running,setRunning]=useState<boolean|null>(cachedVersions?.running??null),[guard]=useState({alive:true,source:"",busy:false,view:"",epoch:0,versionEpoch:0,runtimeEpoch:0,active:false,selected}),[runtime,setRuntime]=useState<NikkiRuntime|null>(cachedVersions?.runtime??null),[,setClock]=useState(0),[notice,setNotice]=useState(""),[noticeKind,setNoticeKind]=useState("success")
  const [coreUpdate,setCoreUpdate]=useState<{source:string;version:string;available:boolean}|null>(null)
  const [runtimeError,setRuntimeError]=useState("")
  guard.source=moreKey
  const view=JSON.stringify([guard.source,selected,visible])
  if(guard.view!==view){guard.view=view;guard.epoch++}
  guard.selected=selected;guard.active=selected&&visible
  useEffect(()=>()=>{guard.alive=false},[])
  scene.restore=()=>{if(selected)setVisible(true)}
  useEffect(()=>{setVisible(selected)},[selected])
  useEffect(()=>{
    setCoreUpdate(null)
    if(!active||!selected||!visible||!scene.active)return
    let alive=true,runtimeTimer:any,inFlight=false
    const epoch=scene.epoch,current=()=>alive&&guard.source===moreKey&&scene.active&&scene.epoch===epoch
    const key=moreKey,baseKey=sourceKey(active),cached=moreSnapshots.get(key)??moreSnapshots.get(baseKey)??{},versionEpoch=guard.versionEpoch
    if(moreSnapshots.size>30)moreSnapshots.clear()
    const remember=(patch:typeof cached)=>{if(current()){const next={...cached,...moreSnapshots.get(key),...patch};moreSnapshots.set(key,next);moreSnapshots.set(baseKey,next)}}
    setCore(cached.core??"读取中…");setApp(cached.app??"读取中…");setRunning(cached.running??null);setRuntime(cached.runtime??null);setErr("");setRuntimeError("")
    // Upgrading invalidates only core readings. A late plugin result from
    // this same visit still owns the plugin tile, even after an upgrade.
    const versions=(x:{app:string;core:string})=>{
      if(!current())return
      if(x.app&&x.app!=="未提供"){setApp(x.app);remember({app:x.app})}
      if(versionEpoch===guard.versionEpoch&&x.core&&x.core!=="未提供"){setCore(x.core);remember({core:x.core})}
    }
    const missingVersions=()=>{
      if(!current())return
      const last=moreSnapshots.get(key)??cached
      if(versionEpoch===guard.versionEpoch&&!last.core)setCore("读取失败")
      if(!last.app)setApp("读取失败")
      setErr("部分版本信息读取失败；已保留同来源上次结果。")
    }
    loadRuntimeVersions(active,versions).then(x=>{
      if(!current())return
      versions(x)
      if(versionEpoch===guard.versionEpoch)void checkCoreUpdate(x.core).then(available=>{
        if(current()&&versionEpoch===guard.versionEpoch)setCoreUpdate(available===null?null:{source:key,version:x.core,available})
      })
      if(x.failed&&(versionEpoch===guard.versionEpoch||x.app==="未提供"))missingVersions()
    }).catch(missingVersions)
    void loadConfig(active).catch(()=>{})
    if(active.kind==="openwrt"&&active.plugin==="nikki"){
      const update=(x:NikkiRuntime)=>{if(current()){setRuntime(x);setRunning(x.running??null);remember({runtime:x,running:x.running})}}
      const readRuntime=async()=>{
        if(!current()||inFlight)return
        const generation=guard.runtimeEpoch
        inFlight=true
        try{
          const sample=await loadNikkiRuntime(active)
          if(current()&&generation===guard.runtimeEpoch){update(sample);setRuntimeError("")}
        }catch{if(current()&&generation===guard.runtimeEpoch)setRuntimeError("运行时间读取失败，请检查连接与读取权限。")}
        finally{inFlight=false}
      }
      void readRuntime();runtimeTimer=setInterval(readRuntime,30000)
    }
    return()=>{alive=false;if(runtimeTimer)clearInterval(runtimeTimer)}
  },[moreKey,version,selected,visible,revision])
  useEffect(()=>{if(!selected||!visible||!scene.active||!runtime||(runtime.coreSeconds===null&&runtime.serviceSeconds===null))return;const timer=setInterval(()=>{if(scene.active)setClock(n=>n+1)},1000);return()=>clearInterval(timer)},[selected,visible,runtime,revision])
  useEffect(()=>{setNotice("")},[moreKey,visible])
  useEffect(()=>{if(!notice||noticeKind==="progress")return;const timer=setTimeout(()=>setNotice(""),4500);return()=>clearTimeout(timer)},[notice,noticeKind])
  const duration=(value:number|null|undefined)=>value==null?"未提供":fmtUptime(value+Math.max(0,Math.floor((Date.now()-(runtime?.measuredAt??Date.now()))/1000)),true)
  const syncMoreSnapshot=(sKey:string,bKey:string,patch:{core?:string;app?:string;runtime?:NikkiRuntime|null;running?:boolean|null})=>{
    const prev=moreSnapshots.get(sKey)??moreSnapshots.get(bKey)??{}
    const next={...prev,...("runtime" in patch?{runtime:patch.runtime??undefined}:{}),...("running" in patch?{running:patch.running}:{}),...(patch.core?{core:patch.core}:{}),...(patch.app?{app:patch.app}:{})}
    moreSnapshots.set(sKey,next);moreSnapshots.set(bKey,next)
  }
  async function act(action:CoreAction,label:string,impact:string){
    if(!active||guard.busy)return
    const source=moreKey,baseKey=sourceKey(active),epoch=guard.epoch,sceneEpoch=scene.epoch
    const current=()=>guard.alive&&guard.source===source&&guard.active&&guard.epoch===epoch&&scene.active&&scene.epoch===sceneEpoch&&baseKey===sourceKey(active)
    if(!current())return
    guard.busy=true;setBusy(true);setNotice("")
    try{await attempt(async()=>{
      const options=action==="upgrade"?{title:"升级核心",message:"将下载并替换核心，可能重启并短暂中断代理服务。是否继续？",confirmLabel:"确认升级"}:action==="restart"?{title:"重启核心",message:"确定要重启核心吗？这将短暂中断代理服务。",confirmLabel:"确认重启"}:action==="reload"?{title:"重载配置",message:"将重新加载配置文件。",confirmLabel:"确认重载"}:null
      const ok=["geo","dns","fakeip"].includes(action)?true:options?await Dialog.confirm({...options,cancelLabel:"取消"}):await Dialog.confirm({title:label,message:impact,confirmLabel:"确认清除",cancelLabel:"取消"})
      if(!ok||!current())return
      if(action==="upgrade"){
        guard.versionEpoch++;setCoreUpdate(null)
        if(!moreSnapshots.get(source)?.core&&!moreSnapshots.get(baseKey)?.core)setCore("未提供")
        setNoticeKind("progress");setNotice("正在升级核心…")
        let checked:{verified:boolean;version:string|null}
        try{checked=await upgradeCoreAndVerify(active,current)}catch(error){if(!current())return;setNotice("");throw error}
        if(!current())return
        if(checked.version){
          setCore(checked.version)
          const next={...moreSnapshots.get(source),core:checked.version}
          moreSnapshots.set(source,next);moreSnapshots.set(baseKey,next)
          const available=await checkCoreUpdate(checked.version)
          if(!current())return
          setCoreUpdate(available===null?null:{source,version:checked.version,available})
        }
        setNoticeKind(checked.verified?"success":"warning")
        setNotice(checked.verified?"核心升级成功":"尚未确认核心升级完成，版本未变化或无法验证")
        return
      }
      let before:NikkiRuntime|null=null
      if(action==="restart"){
        setNoticeKind("progress");setNotice("正在重启核心…")
        if(nikki)try{before=await loadNikkiRuntime(active)}catch{}
        if(!current())return
      }
      let acknowledged=true
      try{await coreAction(active,action)}catch(error){
        if(!current())return
        if(action!=="restart"||!coreActionMayHaveExecuted(error)){
          if(action==="restart")setNotice("")
          throw error
        }
        acknowledged=false
      }
      if(!current())return
      if(action==="restart"){
        const checked=await verifyCoreRestart(active,before,current,acknowledged)
        if(!current())return
        if(checked.runtime){
          guard.runtimeEpoch++;setRuntimeError("")
          setRuntime(checked.runtime)
          if(checked.runtime.running!==undefined)setRunning(checked.runtime.running)
          syncMoreSnapshot(source,baseKey,{runtime:checked.runtime,...(checked.runtime.running!==undefined?{running:checked.runtime.running}:{})})
        }
        setNoticeKind(checked.verified?"success":"warning")
        const command=acknowledged?"请求已确认":"请求结果未知"
        setNotice(checked.verified?"核心重启成功":`${command}，${checked.issue||"核心当前可访问"}；尚未确认核心重启完成`)
        return
      }
      setNoticeKind("success")
      setNotice(({restart:"核心重启成功",reload:"配置已重载",geo:"GEO 数据库更新成功",dns:"已提交 DNS 缓存清理请求",fakeip:"FakeIP 缓存清理接口已完成"})[action])
    })}finally{
      guard.busy=false
      if(guard.alive){setBusy(false);if(current())setNoticeKind(k=>k==="progress"?"warning":k);else if(guard.source===source)setNotice("")}
    }
  }
  async function service(action:"start"|"stop"|"restart"|"reload",title:string){
    if(!active||guard.busy)return
    const controller={...active},baseKey=sourceKey(controller),source=`${baseKey}|${overviewSource(controller)}`,epoch=guard.epoch,sceneEpoch=scene.epoch
    const current=()=>guard.alive&&guard.source===source&&guard.active&&guard.epoch===epoch&&scene.active&&scene.epoch===sceneEpoch&&baseKey===sourceKey(controller)
    if(!current())return
    guard.busy=true;setBusy(true);setNotice("")
    try{await attempt(async()=>{
      if(!await Dialog.confirm({title:`${title}服务`,message:`确认要${title}相关服务吗？`,confirmLabel:`确认${title}`,cancelLabel:"取消"})||!current())return
      setNoticeKind("progress");setNotice(`正在${title}服务…`)
      let before:NikkiRuntime|null=null
      if(action==="restart"||action==="reload")try{before=await loadNikkiRuntime(controller)}catch{}
      if(!current())return
      let requestError:unknown=null
      try{await nikkiService(controller,action)}catch(error){
        if(!current())return
        setNoticeKind("warning");setNotice(`${title}服务请求失败或响应中断，尚未确认完成`)
        if(!nikkiServiceNeedsVerification(error)){
          await Dialog.alert({title:"操作未完成",message:nikkiServiceErrorText(error)})
          return
        }
        requestError=error
      }
      if(!current())return
      const checked=await verifyNikkiService(controller,action,before,current)
      if(!current())return
      if(checked.running!==null||checked.runtime){guard.runtimeEpoch++;setRuntimeError("")}
      if(checked.running!==null)setRunning(checked.running)
      if(checked.runtime)setRuntime(checked.runtime)
      if(checked.running===false)setRuntime(null)
      if(checked.running!==null||checked.runtime)syncMoreSnapshot(source,baseKey,{...(checked.running!==null?{running:checked.running}:{}),...(checked.running===false?{runtime:null}:checked.runtime?{runtime:checked.runtime}:{})})
      setNoticeKind(checked.verified?"success":"warning")
      setNotice(checked.verified?`${title}服务完成` : action==="reload"?"重载服务请求已发送，尚未确认应用完成":`尚未确认${title}服务完成，请检查运行状态`)
      if(requestError&&!checked.verified)await Dialog.alert({title:"操作未完成",message:nikkiServiceErrorText(requestError)})
    })}finally{
      guard.busy=false
      if(guard.alive){setBusy(false);if(current())setNoticeKind(k=>k==="progress"?"warning":k);else if(guard.source===source)setNotice("")}
    }
  }
  const nikki=active?.kind==="openwrt"&&active.plugin==="nikki"
  const actions:[CoreAction,string,string,string,string][]=[
    ["upgrade","升级核心","arrow.up.circle","systemBlue","将下载并替换核心，可能重启并短暂中断代理服务。"],
    ["restart","重启核心","arrow.clockwise","systemOrange","会短暂中断代理服务及连接；禁用管理API的内核可能拒绝。"],
    ["reload","重载配置","arrow.triangle.2.circlepath","systemIndigo","强制重新读取当前核心配置并应用，可能断开连接；不会保存Nikki UCI。"],
    ["geo","更新GEO","globe","systemGreen","内核将从其配置的上游下载GEO文件并替换本地数据库，产生外部请求。"],
  ]
  const statusColor=nikki?(running===true?"systemGreen":running===false?"systemRed":"systemGray"):"systemBlue"
  const statusText=nikki?(running===true?"Nikki 运行中":running===false?"Nikki 已停止":"Nikki · 状态未提供"):(active?.plugin??"控制器")
  const hasCoreUpdate=!!(selected&&visible&&active&&coreUpdate?.source===moreKey&&coreUpdate.version===core&&coreUpdate.available)
  return Shell({title:active?.name??"更多",background:HOME_BG,toolbar:rootToolbar("more",onClose),overlay:notice?{alignment:"top",content:<VStack padding={{horizontal:16,top:8}}><HStack spacing={12} padding={16} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE}/>}>{noticeKind==="progress"?<ProgressView/>:<Image systemName={noticeKind==="warning"?"exclamationmark.circle.fill":"checkmark.circle.fill"} font={22} foregroundStyle={noticeKind==="warning"?"systemOrange":"systemGreen"}/>}<Text font={15} fontWeight="medium">{notice}</Text><Spacer/><Button buttonStyle="plain" action={()=>setNotice("")}><Image systemName="xmark" font={15} foregroundStyle="secondaryLabel"/></Button></HStack></VStack>}:undefined,onAppear:()=>{scene.vis.appear();setVisible(true)},onDisappear:()=>{if(!scene.vis.disappear(Date.now()))return;guard.epoch++;guard.active=false;setVisible(false)},children:<>
    {!active?<Empty/>:<>{err?<Hint>{err}</Hint>:null}{runtimeError?<Hint>{runtimeError}</Hint>:null}
    <MorePanel contentInset={14} spacing={12}>
      <HStack spacing={8}>
        <IconBadge icon="gauge.with.dots.needle.33percent" color="systemBlue" size={26}/>
        <Text font={15} fontWeight="semibold" foregroundStyle="label">运行状态</Text>
        <Spacer/>
        <HStack spacing={5} padding={{horizontal:8,vertical:4}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface(statusColor,0.11,0.22)}/>}>
          <Circle fill={statusColor} frame={{width:6,height:6}}/>
          <Text font={11} fontWeight="medium" foregroundStyle={statusColor}>{statusText}</Text>
        </HStack>
      </HStack>
      <VStack spacing={8} frame={{maxWidth:"infinity"}}>
        <MoreMetricTile title="内核版本" icon="cpu" color="systemBlue" value={core} updateDot={hasCoreUpdate} subtitle={`运行时间：${running===false?"未运行":duration(runtime?.coreSeconds)}`}/>
        <MoreMetricTile title="插件版本" icon="shippingbox" color="systemOrange" value={app} subtitle={`运行时间：${running===false?"未运行":duration(runtime?.serviceSeconds)}`}/>
      </VStack>
    </MorePanel>
    <MoreHeading>快捷管理</MoreHeading>
    <VStack spacing={10} frame={{maxWidth:"infinity"}}>
      <HStack spacing={10} frame={{maxWidth:"infinity"}}>
        <NavigationLink frame={{minWidth:0,maxWidth:"infinity"}} destination={<KernelConfigPage c={active}/>}><MoreBentoCard title="代理配置" subtitle="端口 · TUN" icon="slider.horizontal.3" color="systemOrange"/></NavigationLink>
        <NavigationLink frame={{minWidth:0,maxWidth:"infinity"}} destination={<ManagementPage c={active} kind="profile" isMoreSelected={isMoreSelected}/>}><MoreBentoCard title="配置管理" subtitle="选用与编辑 YAML" icon="gearshape" color="systemBlue"/></NavigationLink>
      </HStack>
      <HStack spacing={10} frame={{maxWidth:"infinity"}}>
        <NavigationLink frame={{minWidth:0,maxWidth:"infinity"}} destination={<ManagementPage c={active} kind="subscription" isMoreSelected={isMoreSelected}/>}><MoreBentoCard title="订阅管理" subtitle="订阅链接与更新" icon="icloud.and.arrow.down" color="systemIndigo"/></NavigationLink>
        <NavigationLink frame={{minWidth:0,maxWidth:"infinity"}} destination={<ManagementPage c={active} kind="rule" isMoreSelected={isMoreSelected}/>}><MoreBentoCard title="附加规则" subtitle="自定义分流规则" icon="list.bullet" color="systemPurple"/></NavigationLink>
      </HStack>
    </VStack>
    <MoreHeading>服务管理</MoreHeading>
    <MorePanel contentInset={12} spacing={10}>
      {!nikki?<Hint>不可用：当前不是Nikki来源，不会对其他插件发送服务命令。</Hint>:null}
      <HStack spacing={8}>{([["start","启动","play.fill","systemGreen"],["stop","停止","stop.fill","systemRed"],["restart","重启","arrow.clockwise","systemBlue"],["reload","重载","arrow.triangle.2.circlepath","systemOrange"]] as const).map(([action,title,icon,color])=><Button key={action} accessibilityLabel={title} buttonStyle="plain" frame={{maxWidth:"infinity"}} disabled={!nikki||busy} action={()=>service(action,title)}><VStack spacing={7} modifiers={modifiers().padding({vertical:11}).frame({minWidth:0,maxWidth:"infinity",alignment:"center"}).background(<RoundedRectangle cornerRadius={14} fill={tintSurface(color,0.10,0.20)} stroke={CARD_STROKE}/>)}><Image systemName={icon} font={18} fontWeight="semibold" foregroundStyle={color}/><Text font={12} fontWeight="medium" foregroundStyle="label">{title}</Text></VStack></Button>)}</HStack>
    </MorePanel>
    <MoreHeading>核心操作</MoreHeading>
    <MorePanel contentInset={10} spacing={8}>
      <HStack spacing={8}>{actions.slice(0,2).map(([a,title,icon,color,impact])=><Button key={a} accessibilityLabel={title} buttonStyle="plain" frame={{maxWidth:"infinity"}} disabled={busy} action={()=>act(a,title,impact)}><MoreActionCell title={title} icon={icon} color={color}/></Button>)}</HStack>
      <HStack spacing={8}>{actions.slice(2,4).map(([a,title,icon,color,impact])=><Button key={a} accessibilityLabel={title} buttonStyle="plain" frame={{maxWidth:"infinity"}} disabled={busy} action={()=>act(a,title,impact)}><MoreActionCell title={title} icon={icon} color={color}/></Button>)}</HStack>
    </MorePanel>
    <MoreHeading>DNS 工具</MoreHeading>
    <MorePanel contentInset={10}>
      <HStack spacing={8} frame={{maxWidth:"infinity"}}>
        <Button accessibilityLabel="刷新 DNS 缓存" buttonStyle="plain" frame={{maxWidth:"infinity"}} disabled={busy} action={()=>act("dns","刷新DNS缓存","清空Mihomo内存DNS缓存，后续域名需重新解析，不是路由器dnsmasq缓存。")}><MoreDnsCell title="刷新 DNS 缓存" icon="arrow.clockwise.circle"/></Button>
        <Button accessibilityLabel="刷新 FakeIP 缓存" buttonStyle="plain" frame={{maxWidth:"infinity"}} disabled={busy} action={()=>act("fakeip","刷新FakeIP缓存","清空Mihomo FakeIP映射，可能导致已有连接或旧DNS结果失效。")}><MoreDnsCell title="刷新 FakeIP 缓存" icon="shield"/></Button>
        <NavigationLink frame={{minWidth:0,maxWidth:"infinity"}} destination={<DNSPage c={active}/>}><MoreDnsCell title="域名查询" icon="magnifyingglass"/></NavigationLink>
      </HStack>
    </MorePanel>
    </>}
    <MoreHeading>网络诊断</MoreHeading>
    <HStack spacing={10} frame={{minWidth:0,maxWidth:"infinity"}}>
      <NavigationLink frame={{minWidth:0,maxWidth:"infinity"}} destination={<PhoneExitPage isSelected={()=>guard.alive&&(isMoreSelected?.()??guard.selected)}/>}><MoreBentoCard title="出口 IP" subtitle="检测手机当前出口" icon="globe" color="systemTeal"/></NavigationLink>
      <NavigationLink frame={{minWidth:0,maxWidth:"infinity"}} destination={<LogCenterPage c={active}/>}><MoreBentoCard title="日志中心" subtitle={nikki?"实时 · 文件 · 面板":active?"实时与面板日志":"本地面板日志"} icon="waveform" color="systemIndigo"/></NavigationLink>
    </HStack>
    <MoreHeading>主题及启动</MoreHeading>
    <MorePanel>
      <HStack spacing={12} padding={{horizontal:15,vertical:10}}><IconBadge icon="paintbrush" color="systemPurple" size={28}/><Choice title="外观模式" value={p.theme} values={[["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]]} onChanged={v=>updatePreference({theme:v as any})}/></HStack>
      <MoreSeparator/>
      <HStack spacing={12} padding={{horizontal:15,vertical:10}}><IconBadge icon="house" color="systemBlue" size={28}/><Choice title="默认打开界面" value={p.defaultPage} values={[["overview", "主页"], ["proxies", "代理"], ["rules", "规则"], ["connections", "连接"], ["more", "更多"]]} onChanged={v=>updatePreference({defaultPage:v as any})}/></HStack>
    </MorePanel>
  </>})
}

// Native Nikki management: kept in this shipped module so existing download lists remain complete.
const source = (c:Controller) => [c.id,c.kind,c.plugin,c.url,c.username,overviewSource(c)].join("|")
const COMMIT_WARNING = "提交 UCI 后，OpenWrt 可能自动触发 Nikki 重载并短暂断流；远程优先订阅可能重新下载。此操作无法保证仅保存不生效，不会再额外发送重载请求。"
const errorText = (e:unknown) => e instanceof NikkiManagementError ? e.message : "请求未完成，请检查连接、认证与 Nikki/LuCI 权限。草稿仍保留；详情不会写入日志。"
function Note({children,error=false}:{children?:any;error?:boolean}) { return <Text font={12} foregroundStyle={error?"systemRed":"secondaryLabel"}>{children}</Text> }
function Panel({children}:{children?:any}) { return <VStack alignment="leading" spacing={14} padding={18} frame={{maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE}/>}>{children}</VStack> }
function Status({work}:{work:ReturnType<typeof useWork>}) { return <>{work.error?<Note error>{work.error}</Note>:null}{work.notice?<Note>{work.notice}</Note>:null}</> }
// Busy is also synchronous, so double taps cannot race before the next native render.
function nikkiVisit(identity:string,origin:string,active:boolean){
  const sceneVis=new SceneVisibility()
  if(!active)sceneVis.scene(false,Date.now())
  return {identity,origin,sceneVis,active,epoch:0,alive:true,visible:true,busy:false,leaving:false,
    task:null as Promise<void>|null,cancelLeave:undefined as undefined|(()=>void),restore:undefined as undefined|(()=>void)}
}
function useWork(c:Controller,identity="",invalidate?:()=>void) {
  const key=source(c)
  const [host]=useState(()=>({owner:{...c},source:key,guard:nikkiVisit(identity,key,true)}))
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("")
  if(host.source!==key){host.source=key;host.guard.epoch++}
  // A reused native slot is a new visit. The preceding return owns its own
  // scene timer and frozen input, not the next editor's appearance or state.
  if(host.guard.identity!==identity){
    const old=host.guard;old.alive=false;old.visible=false
    host.guard=nikkiVisit(identity,old.origin,old.active)
  }
  const {owner,guard}=host
  const sameSource=()=>host.source===guard.origin&&guard.origin===source(owner)
  const current=()=>((guard.alive&&guard.visible)||guard.leaving)&&sameSource()
  const authorized=(epoch:number)=>current()&&guard.active&&guard.epoch===epoch
  useEffect(()=>{
    const changed=(phase:"active"|"inactive"|"background")=>{
      guard.active=phase==="active"
      if(!guard.active)guard.epoch++
      if(guard.sceneVis.scene(guard.active,Date.now()))guard.restore?.()
    }
    AppEvents.scenePhase.addListener(changed)
    return()=>{guard.alive=false;guard.visible=false;AppEvents.scenePhase.removeListener(changed)}
  },[guard])
  async function run(fn:()=>Promise<void>) {
    if(guard.busy||!guard.active||!current())return
    guard.busy=true
    if(guard.alive){setBusy(true);setError("");setNotice("")}
    try{await fn()}catch(e){
      if(e instanceof NikkiCommitUnknown)invalidate?.()
      if(current()){
        if(guard.alive)setError(errorText(e))
        if(guard.leaving)await Dialog.alert({title:"保存未完成",message:errorText(e)})
      }
    }finally{guard.busy=false;if(guard.alive)setBusy(false)}
  }
  // Wait for either ordering of scene hide/phase notifications, even when
  // the native destination was disposed before the scene event arrived.
  function leave(save:()=>Promise<void>) {
    if(!guard.sceneVis.disappear(Date.now()))return Promise.resolve()
    if(guard.task)return guard.task
    if(!sameSource())return Promise.resolve()
    guard.leaving=true;guard.visible=false;guard.epoch++
    const changed=(phase:string)=>{if(phase!=="active")guard.cancelLeave?.()}
    const wait=new Promise<void>(resolve=>{
      const timer=setTimeout(resolve,SceneVisibility.ORDER_WINDOW+1)
      guard.cancelLeave=()=>{
        AppEvents.scenePhase.removeListener(changed);clearTimeout(timer)
        guard.cancelLeave=undefined;guard.task=null;guard.leaving=false;guard.visible=guard.alive;resolve()
      }
    })
    const task:Promise<void>=wait.then(async()=>{
      if(guard.task!==task)return
      AppEvents.scenePhase.removeListener(changed);guard.cancelLeave=undefined
      try{if(guard.active&&sameSource())await save()}finally{guard.leaving=false}
    })
    guard.task=task;AppEvents.scenePhase.addListener(changed)
    return task
  }
  async function simpleConfirm(title:string,message:string,confirmLabel:string,fn:()=>Promise<void>){
    const epoch=guard.epoch
    if(!authorized(epoch))return
    // Return confirmations can outlive their mounted editor's phase listener.
    const changed=(phase:string)=>{if(phase!=="active")guard.epoch++}
    const observeExit=guard.leaving
    if(observeExit)AppEvents.scenePhase.addListener(changed)
    try{if(await Dialog.confirm({title,message,confirmLabel,cancelLabel:"取消"})&&authorized(epoch))await fn()}
    finally{if(observeExit)AppEvents.scenePhase.removeListener(changed)}
  }
  const commitConfirm=(effect:string,fn:()=>Promise<void>)=>simpleConfirm("确认操作",`目标：${owner.name}\n${effect}\n${COMMIT_WARNING}`,"继续",fn)
  const onAppear=()=>{
    if(!guard.alive)return
    if(!guard.visible)guard.epoch++
    guard.cancelLeave?.();guard.sceneVis.appear();if(!guard.leaving)guard.task=null
    guard.visible=true;setBusy(guard.busy)
  }
  guard.restore=onAppear
  return {owner,guard,busy,error,notice,setNotice,resetStatus:()=>{setBusy(guard.busy);setError("");setNotice("")},current,authorized,run,leave,simpleConfirm,commitConfirm,changed:key!==guard.origin,onAppear,onDisappear:()=>{guard.visible=false;guard.epoch++}}
}
type EditValue = {kind:"subscription"; value:NikkiSubscription|null}|{kind:"rule";value:NikkiRule|null}|{kind:"sort"}|{kind:"file";value:NikkiFile}
type EditTarget = EditValue & {entry:number; base:NikkiManagement; popped:boolean}
// Memory-only, source-scoped last successful management read. It can hold subscription URLs,
// so it is never persisted, logged or shared across sources; writes invalidate it before re-reading.
const managementCache=new Map<string,NikkiManagement>()
function rememberManagement(c:Controller,d:NikkiManagement){if(managementCache.size>10&&!managementCache.has(source(c)))managementCache.clear();managementCache.set(source(c),d)}
export function prefetchNikkiManagement(c:Controller|null){
  if(!c||c.kind!=="openwrt"||c.plugin!=="nikki")return;const key=source(c)
  if(managementCache.has(key)||managementPrefetch.has(key))return;const token={};managementPrefetch.set(key,token)
  void loadNikkiManagement(c).then(d=>{
    if(managementPrefetch.get(key)===token&&source(c)===key&&!managementCache.has(key))rememberManagement(c,d)
  }).catch(()=>{}).finally(()=>{if(managementPrefetch.get(key)===token)managementPrefetch.delete(key)})
}
const managementPrefetch=new Map<string,object>()
export function NikkiManagementPage({c,kind,isMoreSelected}:NikkiPageProps) {
  const pageScheme = usePageColorScheme()
  const work=useWork(c,"",refreshAfterWrite),[data,setData]=useState<NikkiManagement|null>(()=>c.kind==="openwrt"&&c.plugin==="nikki"?managementCache.get(source(c))??null:null),[available,setAvailable]=useState(!!data),[error,setError]=useState(""),[tick,setTick]=useState(0),[visible,setVisible]=useState(true),[edit,setEdit]=useState<EditTarget|null>(null),[navigation]=useState({entry:0,read:0,base:data}),[updatingSubscription,setUpdatingSubscription]=useState<string|null>(null)
  const supported=c.kind==="openwrt"&&c.plugin==="nikki",title={profile:"配置文件",subscription:"订阅管理",rule:"附加规则"}[kind]
  const refresh=()=>setTick(t=>t+1)
  // After a write the cached copy is stale: drop it and block actions until the re-read lands.
  function refreshAfterWrite(){
    managementCache.delete(work.guard.origin);managementPrefetch.delete(work.guard.origin)
    navigation.base=null;navigation.read++
    if(work.guard.alive){setAvailable(false);refresh()}
  }
  work.guard.restore=()=>{work.onAppear();setVisible(true)}
  useEffect(()=>{
    if(!supported||work.changed||!visible)return
    const read=++navigation.read,current=()=>read===navigation.read&&work.current()
    // Only a successful same-source snapshot may remain interactive during refresh.
    const cached=managementCache.get(work.guard.origin)
    if(cached&&cached!==navigation.base){navigation.base=cached;setData(cached);setAvailable(true)}
    if(!cached&&navigation.base){navigation.base=null;setAvailable(false)}
    setError("")
    loadNikkiManagement(work.owner).then(d=>{
      if(current()){navigation.base=d;setData(d);setAvailable(true);rememberManagement(work.owner,d)}
    }).catch(e=>{
      if(!current())return
      if(managementCache.get(work.guard.origin)===navigation.base)managementCache.delete(work.guard.origin)
      navigation.base=null;setAvailable(false);setError(errorText(e))
    })
    return()=>{navigation.read++}
  },[source(c),kind,tick,visible])
  const writable=()=>available&&!!data&&navigation.base===data&&!work.guard.busy&&work.guard.active&&work.current()
  const done=(saved=false,entry=navigation.entry)=>{if(work.guard.alive&&entry===navigation.entry)setEdit(null);if(saved)refreshAfterWrite()}
  // Freeze both the object and its UCI snapshot at navigation entry. Native destinations
  // can be prebuilt/reused; identity must represent an opening, not only a component type.
  function openEdit(value:EditValue) {if(!data||!writable())return;const snapshot="value" in value&&value.value?{...value,value:{...value.value}}:value;setEdit({...snapshot,entry:++navigation.entry,base:data,popped:false} as EditTarget)}
  const entryKey=edit?source(c)+":"+edit.entry:"closed"
  // A native hide alone is not a pop. Capture the matching destination object's
  // dismissal and check the live tab again after the scene-order window.
  const selected=()=>isMoreSelected?.()===true&&work.guard.alive&&work.guard.active
  function destinationChanged(presented:boolean){
    if(presented||!edit||edit.entry!==navigation.entry)return
    edit.popped=selected()&&!work.changed
    done(false,edit.entry)
  }
  const returnProps={entryKey,c,returned:()=>!!edit?.popped&&selected(),invalidate:refreshAfterWrite,done:(saved?:boolean)=>done(saved,edit?.entry)}
  const content=edit&&!work.changed ? edit.kind==="subscription"?<NikkiSubscriptionEditor key={entryKey} {...returnProps} base={edit.base} value={edit.value}/>:
    edit.kind==="rule"?<NikkiRuleEditor key={entryKey} {...returnProps} base={edit.base} value={edit.value}/>:
    edit.kind==="sort"?<NikkiRuleSort key={entryKey} {...returnProps} base={edit.base}/>:<NikkiFileEditor key={entryKey} entryKey={entryKey} c={c} base={edit.base} file={edit.value} done={saved=>{if(saved)refreshAfterWrite()}}/> : <Text/>
  async function removeSubscription(s:NikkiSubscription) {if(!writable())return;await work.run(()=>work.simpleConfirm("删除订阅",`确认要删除订阅「${s.name}」吗？`,"确认删除",async()=>{await deleteNikkiSubscription(work.owner,data!,s.id);refreshAfterWrite()}))}
  async function update(s:NikkiSubscription) {if(!writable())return;await work.run(async()=>{setUpdatingSubscription(s.id);try{await updateNikkiSubscription(work.owner,s.id,data!);refreshAfterWrite()}finally{setUpdatingSubscription(null)}})}
  async function enable(f:NikkiFile) {if(!writable()||data?.profile===f.key)return;await work.run(()=>work.commitConfirm(`启用「${f.name}」？将提交为 Nikki 选用配置，由系统触发重载；配置选择成功不代表内核已成功加载。`,async()=>{
    await selectNikkiProfile(work.owner,data!,f.key)
    refreshAfterWrite()
    if(work.current())work.setNotice("配置选择已提交；系统可能已自动重载。请核实运行效果，未生效时可在服务管理单独重载")
  }))}
  const toolbar=!supported||work.changed?undefined:kind==="rule"?{topBarTrailing:<Menu accessibilityLabel="操作" label={<Image systemName="ellipsis"/>}><Button title="排序列表" disabled={!data||!available||work.busy||data.rules.length<2} action={()=>openEdit({kind:"sort"})}/><Button title={data?.appendRules?"禁用规则":"启用规则"} disabled={!data||!available||work.busy} action={()=>writable()?work.run(()=>work.commitConfirm(`将${data!.appendRules?"禁用":"启用"} Nikki 附加规则总开关。`,async()=>{await setNikkiRulesEnabled(work.owner,data!,!data!.appendRules);refreshAfterWrite();if(work.current())work.setNotice("规则总开关已提交；系统可能已自动重载")})):undefined}/><Button title="添加规则" disabled={!data||!available||work.busy} action={()=>openEdit({kind:"rule",value:null})}/></Menu>}:kind==="subscription"?{topBarTrailing:<Button title="添加订阅" systemImage="plus" labelStyle="iconOnly" disabled={!data||!available||work.busy} action={()=>openEdit({kind:"subscription",value:null})}/>}:{topBarTrailing:<Button accessibilityLabel="刷新" disabled={work.busy} action={refresh}><Image systemName="arrow.triangle.2.circlepath"/></Button>}
  return <ScrollView {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} navigationTitle={title} navigationBarTitleDisplayMode="inline" toolbar={toolbar} onAppear={()=>{work.onAppear();setVisible(true)}} onDisappear={()=>{work.guard.sceneVis.disappear(Date.now());work.onDisappear();setVisible(false)}} navigationDestination={{isPresented:edit!==null&&!work.changed,onChanged:destinationChanged,content}}>
    <VStack spacing={16} modifiers={scrollSurface(16)}>
      {!supported?<Note>不可用：当前来源不是 OpenWrt 上的 Nikki，不会向其他插件发送管理请求。</Note>:work.changed?<Note error>来源已改变，请返回后重新进入；不会沿用上一来源的草稿。</Note>:<>
        {error?<><Note error>{error}</Note><Button title="重试" action={refresh}/></>:null}<Status work={work}/>
        {!data&&!error?<Note>正在读取…</Note>:null}
        {data&&kind==="rule"?<>
          {data.rules.length===0?<Panel><VStack spacing={12} padding={{vertical:28}} frame={{maxWidth:"infinity",alignment:"center"}}><IconBadge icon="text.badge.plus" color="systemPurple" size={48}/><Text font={18} fontWeight="semibold">没有规则</Text><Note>点击右上角菜单添加规则</Note></VStack></Panel>:<>
            <Panel>
              <HStack spacing={10}>
                <IconBadge icon="list.bullet" color="systemPurple" size={30}/>
                <VStack alignment="leading" spacing={2} frame={{maxWidth:"infinity",alignment:"leading"}}>
                  <Text font={15} fontWeight="semibold" foregroundStyle="label">{`共 ${data.rules.length} 条附加规则`}</Text>
                  <Note>提交可能自动重载 Nikki 服务</Note>
                </VStack>
                <StatusPill text={`总开关：${data.appendRules?"启用":"禁用"}`} color={data.appendRules?"systemGreen":"systemRed"}/>
              </HStack>
            </Panel>
            {data.rules.map(r=><Panel key={r.id}>
              <HStack spacing={8}>
                <Chip title={r.type} color={ruleColor(r.type)}/>
                <Spacer/>
                <StatusPill text={r.enabled?"启用":"禁用"} color={r.enabled?"systemGreen":"systemGray"}/>
              </HStack>
              <Text font={16} fontWeight="semibold" foregroundStyle="label" opacity={r.enabled?1:0.55}>{r.matcher||"所有请求"}</Text>
              <HStack spacing={6}>
                <MiniPill text={`→ ${r.node}`} color="systemBlue"/>
                {r.noResolve?<MiniPill text="no-resolve" color="systemOrange"/>:null}
                <Spacer/>
              </HStack>
              <Divider/>
              <HStack spacing={10}>
                <Button accessibilityLabel="编辑" buttonStyle="plain" disabled={work.busy||!available} action={()=>openEdit({kind:"rule",value:r})}>
                  <HStack spacing={5} padding={{horizontal:12,vertical:7}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue",0.11,0.22)}/>}>
                    <Image systemName="pencil" font={12} foregroundStyle="systemBlue"/>
                    <Text font={13} fontWeight="medium" foregroundStyle="systemBlue">编辑</Text>
                  </HStack>
                </Button>
                <Spacer/>
                <Button accessibilityLabel="删除规则" buttonStyle="plain" disabled={work.busy||!available} action={()=>{if(!writable())return;void work.run(()=>work.commitConfirm(`删除规则「${r.type} · ${r.matcher}」？`,async()=>{await deleteNikkiRule(work.owner,data,r.id);refreshAfterWrite()}))}}>
                  <HStack spacing={5} padding={{horizontal:12,vertical:7}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemRed",0.11,0.22)}/>}>
                    <Image systemName="trash" font={12} foregroundStyle="systemRed"/>
                    <Text font={13} fontWeight="medium" foregroundStyle="systemRed">删除规则</Text>
                  </HStack>
                </Button>
              </HStack>
            </Panel>)}
          </>}
        </>:null}
        {data&&kind==="subscription"?<>{data.subscriptions.length===0?<Panel><VStack spacing={12} padding={{vertical:28}} frame={{maxWidth:"infinity",alignment:"center"}}><IconBadge icon="icloud.and.arrow.down" color="systemIndigo" size={48}/><Text font={18} fontWeight="semibold">暂无订阅</Text><Note>暂无订阅，请点击右上角 + 添加</Note></VStack></Panel>:data.subscriptions.map(s=>subscriptionCard({s,busy:work.busy||!available,updating:updatingSubscription===s.id,edit:()=>openEdit({kind:"subscription",value:s}),update:()=>update(s),remove:()=>removeSubscription(s)}))}</>:null}
        {data&&kind==="profile"?<>
          {data.filesError?<Note error>部分目录无读取权限，文件列表或元信息可能不完整。</Note>:null}
          {data.files.length===0?<Panel><VStack spacing={12} padding={{vertical:28}} frame={{maxWidth:"infinity",alignment:"center"}}><IconBadge icon="doc.badge.gearshape" color="systemBlue" size={48}/><Text font={18} fontWeight="semibold">没有配置文件</Text><Note>请先在订阅管理添加并更新订阅，或通过原有设备文件管理上传本地配置。</Note></VStack></Panel>:<>{data.files.map(f=>{
            const activeFile=available&&data.profile===f.key
            return <VStack key={f.key} alignment="leading" spacing={12} padding={16} frame={{maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={activeFile?{shapeStyle:{light:"rgba(34,160,107,0.52)",dark:"rgba(52,211,153,0.58)"},strokeStyle:{lineWidth:1.2}}:CARD_STROKE}/>}>
              <Button buttonStyle="plain" disabled={work.busy||!available} action={()=>enable(f)}>
                <VStack alignment="leading" spacing={10} frame={{maxWidth:"infinity",alignment:"topLeading"}}>
                  <HStack spacing={8}>
                    <IconBadge icon={f.origin==="subscription"?"icloud.and.arrow.down":"doc.text"} color={f.origin==="subscription"?"systemIndigo":"systemBlue"} size={28}/>
                    <MiniPill text={f.origin==="subscription"?"订阅":"本地"} color={f.origin==="subscription"?"systemIndigo":"systemBlue"}/>
                    <Spacer/>
                    {activeFile?<HStack spacing={4} padding={{horizontal:8,vertical:3}} background={<RoundedRectangle cornerRadius={9} fill={tintSurface("systemGreen",0.11,0.22)}/>}><Image systemName="checkmark.circle.fill" font={11.5} foregroundStyle="systemGreen"/><Text font={11} fontWeight="medium" foregroundStyle="systemGreen">使用中</Text></HStack>:<MiniPill text={available?"点击启用":"状态未确认"}/>}
                  </HStack>
                  <Text font={18} fontWeight="semibold" foregroundStyle="label" lineLimit={2}>{f.name}</Text>
                </VStack>
              </Button>
              <Divider/>
              <HStack spacing={8}>
                <VStack alignment="leading" spacing={3} frame={{maxWidth:"infinity",alignment:"leading"}}>
                  <Note>{`更新于 ${f.mtime&&f.mtime>0?new Date(f.mtime*1000).toLocaleString():"未提供"}`}</Note>
                  <Note>{f.size===null?"文件大小未提供（可能尚未下载）":fmtBytes(f.size)}</Note>
                </VStack>
                <Button accessibilityLabel="编辑" buttonStyle="plain" disabled={work.busy||!available||f.size===null} action={()=>openEdit({kind:"file",value:f})}>{nikkiEditLabel()}</Button>
              </HStack>
            </VStack>
          })}</>}
        </>:null}
      </>}
    </VStack>
  </ScrollView>
}
export function nikkiRelativeUpdate(value:string,now=Date.now()):string {
  let at=NaN
  const trimmed=value.trim(),dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(trimmed)
  value=dateOnly?trimmed+" 00:00:00":trimmed
  const local=value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/)
  if(local){const [y,m,d,h,min,sec]=local.slice(1).map(Number),date=new Date(y,m-1,d,h,min,sec);if(date.getFullYear()===y&&date.getMonth()===m-1&&date.getDate()===d&&date.getHours()===h&&date.getMinutes()===min&&date.getSeconds()===sec)at=date.getTime()}
  else if(/^\d{10}$/.test(value))at=Number(value)*1000
  else if(/^\d{13}$/.test(value))at=Number(value)
  else if(/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value))at=Date.parse(value)
  if(!Number.isFinite(at)||at<=0)return "未知"
  const seconds=Math.floor((now-at)/1000)
  if(seconds < -60)return "时间在未来（"+value+"）"
  if(seconds<60)return "刚刚"
  if(seconds<3600)return Math.floor(seconds/60)+"分钟前"
  if(seconds<86400)return Math.floor(seconds/3600)+"小时前"
  return Math.floor(seconds/86400)+"天前"
}
function nikkiEditLabel() {return <Image systemName="pencil" font={14} foregroundStyle="systemBlue" frame={{width:34,height:34}} background={<Circle fill={tintSurface("systemBlue",0.11,0.22)}/>}/>}
function subscriptionCard({s,busy,updating,edit,update,remove}:{s:NikkiSubscription;busy:boolean;updating:boolean;edit:()=>void;update:()=>void;remove:()=>void}) {
  return <Panel key={s.id}>
    <HStack spacing={8}>
      <IconBadge icon="icloud.and.arrow.down" color="systemIndigo" size={28}/>
      <MiniPill text="订阅" color="systemIndigo"/>
      <MiniPill text={s.prefer==="local"?"本地优先":"远程优先"}/>
      <Spacer/>
      <HStack spacing={4} foregroundStyle="secondaryLabel"><Image systemName="clock" font={11}/><Text font={11.5}>{`更新: ${nikkiRelativeUpdate(s.updated)}`}</Text></HStack>
    </HStack>
    <Text font={18} fontWeight="semibold" foregroundStyle="label" lineLimit={2}>{s.name}</Text>
    <HStack spacing={6} padding={{horizontal:10,vertical:8}} frame={{maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemGroupedBackground"/>}>
      <Image systemName="link" font={11.5} foregroundStyle="secondaryLabel"/>
      <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{s.url||"未设置URL"}</Text>
    </HStack>
    {quotaPanel(nikkiQuota(s))}
    <HStack spacing={10}>
      <Button accessibilityLabel="编辑" buttonStyle="plain" disabled={busy} action={edit}>{nikkiEditLabel()}</Button>
      <Spacer/>
      <Button accessibilityLabel="更新订阅" buttonStyle="plain" disabled={busy} action={update}>{providerRefreshLabel(updating,"systemBlue")}</Button>
      <Button accessibilityLabel="删除订阅" buttonStyle="plain" disabled={busy} action={remove}><Image systemName="trash" font={14} foregroundStyle="systemRed" frame={{width:34,height:34}} background={<Circle fill={tintSurface("systemRed",0.11,0.22)}/>}/></Button>
    </HStack>
  </Panel>
}
function subscriptionFields(value:NikkiSubscription|null){
  return {name:value?.name??"",url:value?.url??"",ua:value?.userAgent??"clash",prefer:value?.prefer??"remote"}
}
type SubscriptionFields=ReturnType<typeof subscriptionFields>
type ReturnProps={c:Controller;base:NikkiManagement;entryKey?:string;done:(saved?:boolean)=>void;returned?:()=>boolean;invalidate?:()=>void}
type ReturnDraft<T>={initial:T;draft:T;pending:Promise<void>|null;saved:boolean;error:string;unknown?:NikkiCommitUnknown}
const subscriptionReturns=new Map<string,ReturnDraft<SubscriptionFields>>()
const ruleReturns=new Map<string,ReturnDraft<Omit<NikkiRule,"id">>>()
const sortReturns=new Map<string,ReturnDraft<string[]>>()
// Only the matching native pop authorizes a write. Keep an independent frozen
// record through scene cancellation, unmount and native destination reuse.
function useReturnDraft<T>(props:ReturnProps,item:string,initial:T,records:Map<string,ReturnDraft<T>>){
  const {c,entryKey="direct",returned,done,invalidate,base}=props
  const key=source(c)+":"+item,identity=key+":"+entryKey
  const work=useWork(c,identity,invalidate),[,paint]=useState(0)
  const [session]=useState({identity:"",draft:initial,restored:undefined as ReturnDraft<T>|undefined,edited:false})
  if(session.identity!==identity){
    session.identity=identity;session.edited=false
    session.restored=work.changed?undefined:records.get(key)
    session.draft=session.restored?.draft??initial
  }
  const restored=session.restored
  const conflict=!!restored&&JSON.stringify(restored.initial)!==JSON.stringify(initial)
  const locked=()=>session.identity!==identity||!!session.restored&&(!!session.restored.pending||session.restored.saved||!!session.restored.unknown||conflict)
  useEffect(()=>{
    work.resetStatus()
    if(restored?.pending)void restored.pending.then(()=>{if(work.guard.alive&&session.identity===identity)paint(n=>n+1)})
  },[identity])
  function update(draft:T){
    if(locked()||work.changed)return
    session.edited=true;session.draft=draft;paint(n=>n+1)
  }
  function leave(save:(draft:T)=>Promise<void>,confirm?:string,unchanged?:boolean){
    if(session.identity!==identity||work.changed)return Promise.resolve()
    if(work.guard.task)return work.guard.task
    const draft=session.draft
    if(locked()||restored&&!session.edited)return work.leave(async()=>{})
    if(unchanged??(JSON.stringify(initial)===JSON.stringify(draft))){
      const previous=records.get(key)
      if(previous&&!previous.pending&&!previous.unknown)records.delete(key)
      return work.leave(async()=>{})
    }
    const record:ReturnDraft<T>={initial,draft,pending:null,saved:false,error:""}
    const submit=async()=>{
      if(!returned?.()||records.get(key)!==record||!work.current())return
      try{await save(draft)}catch(e){
        record.error=errorText(e)
        if(e instanceof NikkiCommitUnknown){
          record.unknown=e
          if(session.identity===identity)session.restored=record
        }
        throw e
      }
      record.saved=true
      if(work.current())done(true)
    }
    const task=work.leave(async()=>{
      if(!returned?.()||records.get(key)!==record)return
      await work.run(()=>confirm?work.commitConfirm(confirm,submit):submit())
    })
    record.pending=task;records.set(key,record)
    void task.then(()=>{
      record.pending=null
      // Interrupted exits and failed writes are recoverable but never replayed
      // just because a restored editor is opened and then closed unchanged.
      if(records.get(key)===record&&record.saved)records.delete(key)
      if(record.unknown&&work.guard.alive&&session.identity===identity)paint(n=>n+1)
    })
    return task
  }
  function discard(){
    if(session.identity!==identity||!restored||restored.pending||restored.saved)return
    if(records.get(key)===restored)records.delete(key)
    session.restored=undefined;session.draft=initial;session.edited=false;work.resetStatus();paint(n=>n+1)
  }
  const added=restored?.unknown?.addedID
  const found=added&&(item==="subscription:+"?base.subscriptions:base.rules).some(entry=>entry.id===added)
  const recovery=restored?<>
    <Note error={!!restored.error}>{restored.pending?"上次返回正在保存，请稍候…":restored.saved?"上次修改已提交，请返回刷新后再编辑":
      restored.unknown?`提交结果未确认，已锁定草稿，不会再次提交。${found?"列表中已有对应标识，请核对已创建的项目。":"请刷新列表核对设备状态。"}核实后可放弃草稿并重新编辑。`:
      conflict?"已恢复草稿，但设备配置已改变，不会覆盖。请核对后放弃草稿。":`已恢复未保存草稿；请先核对设备状态。修改后返回才会再次提交。${restored.error}`}</Note>
    {!restored.pending&&!restored.saved?<Button title="放弃草稿" action={discard}/>:null}
  </>:null
  return {work,session,update,locked,leave,recovery}
}
export function NikkiSubscriptionEditor(props:ReturnProps&{value:NikkiSubscription|null}) {
  const {base,value}=props
  const {work,session,update,locked,leave:exit,recovery}=useReturnDraft(props,"subscription:"+(value?.id??"+"),subscriptionFields(value),subscriptionReturns)
  function change(field:keyof SubscriptionFields,v:string){update({...session.draft,[field]:v})}
  const {name,url,ua,prefer}=session.draft,setName=(v:string)=>change("name",v),setUrl=(v:string)=>change("url",v),setUA=(v:string)=>change("ua",v),setPrefer=(v:string)=>change("prefer",v)
  const leave=()=>exit(draft=>saveNikkiSubscription(work.owner,base,value?.id??null,{name:draft.name,url:draft.url,userAgent:draft.ua,prefer:draft.prefer}))
  const pageScheme = usePageColorScheme()
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle="订阅设置" navigationBarTitleDisplayMode="inline" onAppear={work.onAppear} onDisappear={leave}>
    {recovery?<Section listRowBackground={panelRowBackground()}>{recovery}</Section>:null}
    <Section listRowBackground={panelRowBackground()} header={<Text>基本信息</Text>}><TextField disabled={locked()} title="名称" value={name} onChanged={setName}/><TextField disabled={locked()} title="URL" value={url} onChanged={setUrl} autocorrectionDisabled textInputAutocapitalization="never"/></Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>User Agent</Text>}><Picker disabled={locked()} title="User Agent" pickerStyle="segmented" value={ua} onChanged={setUA}><Text tag="clash">Clash</Text><Text tag="clash.meta">Clash Meta</Text><Text tag="mihomo">Mihomo</Text></Picker>{!["clash","clash.meta","mihomo"].includes(ua)?<Note error>当前是自定义值，请明确选择后再保存</Note>:null}</Section>
    <Section listRowBackground={panelRowBackground()} header={<Text>配置优先级</Text>}><Picker disabled={locked()} title="配置优先级" pickerStyle="segmented" value={prefer} onChanged={setPrefer}><Text tag="remote">远程优先</Text><Text tag="local">本地优先</Text></Picker></Section>
    {work.error||work.notice||work.changed?<Section listRowBackground={panelRowBackground()}><Status work={work}/>{work.changed?<Note error>来源已改变，请返回后重新进入</Note>:null}</Section>:null}
  </Form>
}
export function NikkiRuleEditor(props:ReturnProps&{value:NikkiRule|null}) {
  const pageScheme = usePageColorScheme()
  const {base,value}=props
  const initial={type:value?.type??"DOMAIN-SUFFIX",matcher:value?.matcher??"",node:value?.node??"GLOBAL",enabled:value?.enabled??true,noResolve:value?.noResolve??false}
  const {work,session,update,locked,leave:exit,recovery}=useReturnDraft(props,"rule:"+(value?.id??"+"),initial,ruleReturns)
  function change<K extends keyof typeof initial>(key:K){return (v:typeof initial[K])=>{
    const next={...session.draft,[key]:v}
    if(key==="type"&&!nikkiRuleSupportsNoResolve(String(v)))next.noResolve=false
    update(next)
  }}
  const {type,matcher,node,enabled,noResolve}=session.draft
  function leave(){
    const next={...session.draft,noResolve:nikkiRuleSupportsNoResolve(session.draft.type)&&session.draft.noResolve}
    const initNoResolve=nikkiRuleSupportsNoResolve(initial.type)&&initial.noResolve
    const unchanged=next.type.trim()===initial.type&&next.matcher.trim()===initial.matcher&&next.node.trim()===initial.node&&next.enabled===initial.enabled&&next.noResolve===initNoResolve
    return exit(()=>saveNikkiRule(work.owner,base,value?.id??null,next),"保存此附加规则？",unchanged)
  }
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle={value?"编辑规则":"添加规则"} navigationBarTitleDisplayMode="inline" onAppear={work.onAppear} onDisappear={leave}>
    {recovery?<Section listRowBackground={panelRowBackground()}>{recovery}</Section>:null}
    <Section listRowBackground={panelRowBackground()}><Toggle disabled={locked()} title="启用" value={enabled} onChanged={change("enabled")}/><Picker disabled={locked()} title="规则类型" pickerStyle="menu" value={type} onChanged={change("type")}>{Array.from(new Set([...NIKKI_RULE_TYPES,type])).map(t=><Text key={t} tag={t}>{t}</Text>)}</Picker><TextField disabled={locked()} title="类型（支持自定义）" value={type} onChanged={change("type")} autocorrectionDisabled textInputAutocapitalization="never"/>{type!=="MATCH"?<TextField disabled={locked()} title="匹配内容" value={matcher} onChanged={change("matcher")} autocorrectionDisabled textInputAutocapitalization="never"/>:null}<TextField disabled={locked()} title="策略/节点" value={node} onChanged={change("node")} autocorrectionDisabled textInputAutocapitalization="never"/>{nikkiRuleSupportsNoResolve(type)?<Toggle disabled={locked()} title="不解析域名（no-resolve）" value={noResolve} onChanged={change("noResolve")}/>:null}</Section>
    <Section listRowBackground={panelRowBackground()}><Note>提交 Nikki 附加规则可能自动触发服务重载。MATCH 不需要匹配内容；复杂类型的最终合法性由 Mihomo 校验。</Note><Status work={work}/>{work.changed?<Note error>来源已改变，请返回后重新进入</Note>:null}</Section>
  </Form>
}
export function NikkiRuleSort(props:ReturnProps) {
  const pageScheme = usePageColorScheme()
  const {base}=props
  const {work,session,update,locked,leave:exit,recovery}=useReturnDraft(props,"sort",base.rules.map(r=>r.id),sortReturns)
  const ids=session.draft.filter(id=>base.rules.some(r=>r.id===id))
  function move(i:number,d:number) {
    const next=[...session.draft],at=next.indexOf(ids[i]);if(at<0||at+d<0||at+d>=next.length)return
    ;[next[at],next[at+d]]=[next[at+d],next[at]];update(next)
  }
  const leave=()=>exit(next=>reorderNikkiRules(work.owner,base,next),"提交此规则顺序？")
  return <ScrollView {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} navigationTitle="排序列表" navigationBarTitleDisplayMode="inline" onAppear={work.onAppear} onDisappear={leave}><VStack spacing={12} modifiers={scrollSurface(16)}>{recovery}<Note>调整顺序后返回保存；非规则配置的位置保持不变。</Note>{ids.map((id,i)=>{const r=base.rules.find(r=>r.id===id);if(!r)return null;return <Panel key={id}><HStack spacing={10}><Text font={12} fontWeight="bold" foregroundStyle="systemBlue" frame={{width:26,height:26}} background={<Circle fill={tintSurface("systemBlue",0.12,0.22)}/>}>{String(i+1)}</Text><Chip title={r.type} color={ruleColor(r.type)}/><Text font={14} fontWeight="medium" lineLimit={1}>{r.matcher||r.node}</Text><Spacer/></HStack><HStack spacing={10}><Button accessibilityLabel="上移" buttonStyle="plain" disabled={locked()||work.busy||i===0} action={()=>move(i,-1)}><HStack spacing={5} padding={{horizontal:12,vertical:7}} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemGroupedBackground"/>}><Image systemName="arrow.up" font={12} foregroundStyle={i===0?"tertiaryLabel":"systemBlue"}/><Text font={12.5} fontWeight="medium" foregroundStyle={i===0?"tertiaryLabel":"systemBlue"}>上移</Text></HStack></Button><Spacer/><Button accessibilityLabel="下移" buttonStyle="plain" disabled={locked()||work.busy||i===ids.length-1} action={()=>move(i,1)}><HStack spacing={5} padding={{horizontal:12,vertical:7}} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemGroupedBackground"/>}><Image systemName="arrow.down" font={12} foregroundStyle={i===ids.length-1?"tertiaryLabel":"systemBlue"}/><Text font={12.5} fontWeight="medium" foregroundStyle={i===ids.length-1?"tertiaryLabel":"systemBlue"}>下移</Text></HStack></Button></HStack></Panel>})}<Status work={work}/></VStack></ScrollView>
}
// File editing uses the existing native push stack; hiding the tab bar here
// preserves the full editor area without a downward modal dismissal.
// Recovery is source/file scoped and memory-only. A canceled confirmation, failed
// write or navigation teardown must not discard the last complete local document.
// Fold by code point, retaining original UTF-16 offsets even when lowercasing expands.
export function nikkiLiteralMatches(content:string,query:string):EditorTextRange[]{
  if(!query)return []
  let folded="",offset=0,line=1;const starts:number[]=[],ends:number[]=[],lines:number[]=[]
  for(const char of content){const lower=char.toLowerCase();for(let j=0;j<lower.length;j++){starts.push(offset);ends.push(offset+char.length);lines.push(line)}folded+=lower;offset+=char.length;if(char==="\n")line++}
  const needle=Array.from(query,char=>char.toLowerCase()).join(""),result:EditorTextRange[]=[]
  for(let i=0;(i=folded.indexOf(needle,i))!==-1;i+=needle.length){const last=i+needle.length-1;if((i===0||starts[i]!==starts[i-1])&&(last===ends.length-1||ends[last]!==ends[last+1]))result.push({start:starts[i],end:ends[last],line:lines[i]})}
  return result
}
// YAML support verified on device with the official Editor in its default script context.
export function nikkiEditorExtension(filename:string){
  const extensions:Record<string,"tsx"|"ts"|"js"|"jsx"|"txt"|"md"|"css"|"html"|"json"|"yaml">={tsx:"tsx",ts:"ts",js:"js",jsx:"jsx",txt:"txt",md:"md",css:"css",html:"html",json:"json",yaml:"yaml",yml:"yaml"}
  return extensions[filename.split(".").pop()?.toLowerCase()??""]??"txt"
}
const nikkiFileDrafts=new Map<string,{original:string;text:string}>()
// Reopening a file during a confirmed write must not race the read-back and
// construct a new editor from a partially written document or an old baseline.
const nikkiFileWrites=new Map<string,Promise<void>>()
onControllerRemoved(id=>{
  const prefix=`${id}|`
  for(const set of [proxyPrefetch,proxyPrefetched,rulesPrefetch,rulesPrefetched,connPrefetch,connPrefetched,morePrefetch]){
    for(const k of set)if(k.startsWith(prefix))set.delete(k)
  }
  for(const map of [proxyCache,rulesCache,connCache,proxyModeCache,modePrefetch,moreSnapshots,testedDelays,testedNodes,managementCache,managementPrefetch,subscriptionReturns,ruleReturns,sortReturns,nikkiFileDrafts] as Map<string,any>[]){
    for(const k of [...map.keys()])if(k.startsWith(prefix))map.delete(k)
  }
})
type NikkiEditResult="confirmed"|"conflict"|"timeout"|"closed"
type NikkiPendingEdit={check:()=>void;finish:(result:NikkiEditResult)=>void}
type NikkiEditorSession={edit:NikkiPendingEdit|null;controller:EditorController;original:string;key:string;entry:string;closed:boolean;cancel:()=>void;closedSignal:Promise<void>}
export function NikkiFileEditor({c,base:_base,file,done,entryKey="direct",onExit}:{c:Controller;base:NikkiManagement;file:NikkiFile;done:(saved?:boolean)=>void;entryKey?:string;onExit?:()=>void}) {
  const work=useWork(c),[host]=useState({session:null as NikkiEditorSession|null,exitNotified:false,searchEpoch:0,searchContent:null as string|null,localBusy:false,remoteChanged:false}),[appeared,setAppeared]=useState(false),[tick,setTick]=useState(0),[,paint]=useState(0),[loadError,setLoadError]=useState("")
  const [localBusy,setLocalBusy]=useState(false),[localError,setLocalError]=useState(""),[localNotice,setLocalNotice]=useState(""),[replacing,setReplacing]=useState(false)
  const [searching,setSearching]=useState(false),[query,setQuery]=useState(""),[replacement,setReplacement]=useState(""),[matches,setMatches]=useState<EditorTextRange[]>([]),[index,setIndex]=useState(0),[searchStatus,setSearchStatus]=useState("输入关键字后点击搜索")
  const draftKey=work.guard.origin+":"+file.key
  const valid=(s:NikkiEditorSession)=>host.session===s&&s.key===draftKey&&s.entry===entryKey&&!s.closed&&!work.changed&&work.current()
  function retain(s:NikkiEditorSession){
    const text=s.controller.content
    if(text===s.original)nikkiFileDrafts.delete(s.key)
    else setBounded(nikkiFileDrafts,s.key,{original:s.original,text},16)
    return text
  }
  function close(s:NikkiEditorSession|null){
    if(!s||s.closed)return
    retain(s);s.closed=true;s.edit?.finish("closed");s.edit=null;s.cancel();s.controller.onContentChanged=undefined;s.controller.dispose()
  }
  useEffect(()=>{
    if(!appeared||work.changed)return
    let alive=true,timer:ReturnType<typeof setTimeout>|undefined
    host.session=null;host.localBusy=false;host.searchEpoch++;work.resetStatus();setLoadError("");setMatches([]);setLocalBusy(false);setLocalError("");setLocalNotice("")
    const active=()=>alive&&work.current()
    async function load(){
      try{
        const pending=nikkiFileWrites.get(draftKey)
        if(pending){await pending;if(!active())return}
        const text=await Promise.race([readNikkiFile(work.owner,file.key),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new NikkiManagementError("完整正文读取超时；未写入文件，请重试读取")),20000)})])
        if(!active())return
        const draft=nikkiFileDrafts.get(draftKey),restored=draft&&draft.text!==draft.original?draft:null
        const controller=new EditorController({content:restored?.text??text,ext:nikkiEditorExtension(file.filename),readOnly:false})
        let cancel=()=>{};const closedSignal=new Promise<void>(resolve=>{cancel=resolve})
        const s:NikkiEditorSession={edit:null,controller,original:restored?.original??text,key:draftKey,entry:entryKey,closed:false,cancel,closedSignal}
        host.session=s;host.remoteChanged=!!(restored&&restored.original!==text)
        // Initial content is supplied before installing the user-change callback.
        controller.onContentChanged=()=>{if(active()&&!s.closed&&host.session===s){retain(s);if(s.edit){s.edit.check();paint(n=>n+1);return}if(s.controller.content!==host.searchContent){host.searchEpoch++;setMatches([]);setLocalNotice("");setSearchStatus("正文已改变，请重新搜索")}paint(n=>n+1)}}
        if(restored)work.setNotice(host.remoteChanged?"已恢复未保存草稿，但设备端文件在此期间已变更；如需查看或基于最新文件修改，请点击「放弃草稿」":"已恢复此来源的未保存草稿；保存仍会核对远端原文，不会覆盖并发修改")
        paint(n=>n+1)
      }catch(e){if(active())setLoadError(errorText(e))}
      finally{if(timer!==undefined)clearTimeout(timer)}
    }
    void load()
    return()=>{alive=false;if(timer!==undefined)clearTimeout(timer);close(host.session);host.session=null}
  },[appeared,file.key,entryKey,source(c),tick])
  function appear(){host.exitNotified=false;work.onAppear();if(appeared&&(!host.session||host.session.closed))setTick(n=>n+1);setAppeared(true)}
  work.guard.restore=appear
  function leave(){
    if(host.session&&(host.session.key!==draftKey||host.session.entry!==entryKey))return
    if(!work.guard.sceneVis.disappear(Date.now()))return
    close(host.session);work.onDisappear();if(!host.exitNotified){host.exitNotified=true;onExit?.()}
  }
  async function save(){
    const s=host.session;if(!s||!valid(s)||host.localBusy||s.edit)return
    await work.run(async()=>{
      // SDK content is the current document; onContentChanged is delayed ~100ms.
      // Read here even if the UI has not received its first dirty notification.
      const draft=retain(s);if(draft===s.original)return
      const epoch=work.guard.epoch
      const accepted=await Promise.race([Dialog.confirm({title:"确认操作",message:`目标：${work.owner.name}\n覆盖文件「${file.filename}」？可能是当前选用的配置。仅保存文件，不重载服务；大文件分块写入，失败可能留下部分内容，请勿在失败后重载。`,confirmLabel:"继续",cancelLabel:"取消"}),s.closedSignal.then(()=>false)])
      if(!accepted||!work.authorized(epoch)||!valid(s))return
      if(nikkiFileWrites.has(s.key))throw new NikkiManagementError("该文件正在保存，请稍后重新读取核对")
      let release=()=>{},failure=""
      const finished=new Promise<void>(resolve=>{release=resolve})
      nikkiFileWrites.set(s.key,finished)
      work.guard.leaving=true
      try{
        await saveNikkiFile(work.owner,file.key,s.original,draft)
        s.original=draft;host.remoteChanged=false
        if(s.closed){const kept=nikkiFileDrafts.get(s.key);if(kept?.text===draft)nikkiFileDrafts.delete(s.key);else if(kept)nikkiFileDrafts.set(s.key,{original:draft,text:kept.text})}
        else{retain(s);if(valid(s)){work.setNotice("已保存");done(true);paint(n=>n+1)}}
      }catch(e){if(s.closed)failure=errorText(e);else throw e}
      finally{
        work.guard.leaving=false
        if(nikkiFileWrites.get(s.key)===finished)nikkiFileWrites.delete(s.key)
        release()
      }
      if(failure)await Dialog.alert({title:"保存未完成",message:failure})
    })
  }
  function localDetail(error:unknown){return (error&&typeof error==="object"&&"message" in error?String(error.message):String(error)).slice(0,180)}
  function hideKeyboard(){
    try{if(typeof Keyboard==="undefined"||typeof Keyboard.hide!=="function")return "当前运行环境无 Keyboard.hide";Keyboard.hide();return ""}
    catch(e){return localDetail(e)}
  }
  async function localAction(action:(s:NikkiEditorSession)=>Promise<void>){
    const s=host.session;if(!s||!valid(s)||host.localBusy||work.guard.busy)return
    if(s.edit){setLocalError("替换仍未确认，未执行新操作；正文与草稿保留");return}
    host.localBusy=true;setLocalBusy(true);setLocalError("");setLocalNotice("")
    try{await action(s)}catch(e){if(valid(s))setLocalError("本地操作失败："+localDetail(e))}
    finally{if(host.session===s){host.localBusy=false;if(valid(s))setLocalBusy(false)}}
  }
  async function locate(s:NikkiEditorSession,m:EditorTextRange){
    try{if(typeof s.controller.setSelection!=="function")throw Error("当前运行环境无 EditorController.setSelection");await s.controller.setSelection(m.start,m.end);return valid(s)}
    catch(e){if(valid(s))setLocalError("定位失败；匹配结果仍可查看："+localDetail(e));return false}
  }
  const queryEpoch=host.searchEpoch
  async function browseLocate(s:NikkiEditorSession,m:EditorTextRange){
    if(!valid(s)||host.searchEpoch!==queryEpoch)return false
    if(s.controller.content!==host.searchContent){setMatches([]);setSearchStatus("正文已改变，请重新搜索");return false}
    try{
      if(typeof s.controller.scrollToLine!=="function")throw Error("当前运行环境无 EditorController.scrollToLine")
      await s.controller.scrollToLine(m.line)
      return valid(s)&&host.searchEpoch===queryEpoch
    }catch(e){if(valid(s)&&host.searchEpoch===queryEpoch)setLocalError("定位失败；匹配结果仍可查看："+localDetail(e));return false}
  }
  function collect(s:NikkiEditorSession,preferred=0){
    const content=s.controller.content,result=nikkiLiteralMatches(content,query),i=result.length?Math.min(preferred,result.length-1):0
    host.searchContent=content;setMatches(result);setIndex(i);setSearchStatus(!query?"请输入查找内容":result.length?"":"无匹配")
    return {result,i,content}
  }
  async function search(){await localAction(async s=>{
    if(host.searchEpoch!==queryEpoch)return
    const {result,i}=collect(s),error=hideKeyboard()
    if(error)setLocalNotice("键盘未能自动收起："+error)
    if(result.length)await browseLocate(s,result[i])
  })}
  async function go(next:number){await localAction(async s=>{
    if(!matches.length||host.searchEpoch!==queryEpoch)return
    if(s.controller.content!==host.searchContent){setMatches([]);setSearchStatus("正文已改变，请重新搜索");return}
    const i=(next+matches.length)%matches.length;setIndex(i);await browseLocate(s,matches[i])
  })}
  // Command dispatch is not a document acknowledgement. Observe the complete
  // getter through onContentChanged, with a timeout bound (not a sleep/retry).
  async function applyEdit(s:NikkiEditorSession,before:string,expected:string,payload:string,label:string,preferred=0){
    if(!valid(s)||s.edit||s.controller.content!==before)return "closed"
    const epoch=host.searchEpoch
    let resolve:(r:NikkiEditResult)=>void=()=>{},timer:ReturnType<typeof setTimeout>|undefined,settled=false,dispatchError=""
    const result=new Promise<NikkiEditResult>(r=>{resolve=r})
    const finish=(outcome:NikkiEditResult)=>{
      if(timer!==undefined)clearTimeout(timer)
      if((outcome==="confirmed"||outcome==="closed")&&s.edit===edit)s.edit=null
      if(valid(s)&&outcome!=="closed"){
        retain(s)
        if(outcome==="confirmed"||outcome==="conflict"){
          if(host.searchEpoch===epoch)collect(s,preferred)
          else{setMatches([]);setSearchStatus("查询已改变，请重新搜索")}
          setLocalError(outcome==="confirmed"?"":"正文与替换预期不同；已保留实际完整正文，暂不可保存或再次替换")
          if(outcome==="confirmed")setLocalNotice(label+(dispatchError?`；正文已核对，接口异常：${dispatchError}`:""))
        }else setLocalError("替换尚未确认；已保留当前完整正文，暂不可保存或再次替换"+(dispatchError?`：${dispatchError}`:""))
        paint(n=>n+1)
      }
      if(!settled){settled=true;resolve(outcome)}
    }
    const edit:NikkiPendingEdit={check:()=>{
      if(s.edit!==edit)return
      if(!valid(s)){finish("closed");return}
      const actual=s.controller.content
      if(actual===expected)finish("confirmed")
      else if(actual!==before)finish("conflict")
    },finish}
    s.edit=edit
    timer=setTimeout(()=>{edit.check();if(s.edit===edit&&!settled)finish("timeout")},5000)
    const rejected=(error:unknown)=>{dispatchError=localDetail(error);if(s.edit===edit)edit.check()}
    try{Promise.resolve(s.controller.replaceSelection(payload)).then(()=>{if(s.edit===edit)edit.check()},rejected)}catch(e){rejected(e)}
    return result
  }
  async function replace(){await localAction(async s=>{
    if(!matches.length||host.searchEpoch!==queryEpoch)return
    const m=matches[index],content=s.controller.content,epoch=host.searchEpoch
    if(content!==host.searchContent){collect(s);setLocalError("正文已改变，请重新选择匹配");return}
    if(!await locate(s,m)||!valid(s)||host.searchEpoch!==epoch||s.controller.content!==content)return
    if(typeof s.controller.replaceSelection!=="function"){setLocalError("此版本不支持替换；正文未改动");return}
    const expected=content.slice(0,m.start)+replacement+content.slice(m.end)
    const outcome=await applyEdit(s,content,expected,replacement,"已替换 1 处（未保存）",index)
    if(outcome==="confirmed"&&valid(s)&&host.searchEpoch===epoch){const {result,i}=collect(s,index);if(result.length)await browseLocate(s,result[i])}
  })}
  async function replaceAll(){await localAction(async s=>{
    if(!query||!matches.length||host.searchEpoch!==queryEpoch)return
    const content=s.controller.content,epoch=host.searchEpoch
    if(content!==host.searchContent){collect(s);setLocalError("正文已改变，请重新搜索后替换");return}
    const ranges=nikkiLiteralMatches(content,query)
    if(!ranges.length){collect(s);return}
    const parts:string[]=[];let offset=0
    for(const m of ranges){parts.push(content.slice(offset,m.start),replacement);offset=m.end}
    parts.push(content.slice(offset));const updated=parts.join("")
    if(updated===content){setLocalNotice("正文未改变");return}
    if(typeof s.controller.replaceSelection!=="function"){setLocalError("此版本不支持替换；正文未改动");return}
    // Use one native edit (not a setter/async loop) to keep Editor undo handling.
    if(!await locate(s,{start:0,end:content.length,line:1})||!valid(s))return
    if(host.searchEpoch!==epoch)return
    if(s.controller.content!==content){collect(s);setLocalError("正文或查询已改变，未执行全部替换");return}
    await applyEdit(s,content,updated,updated,`已替换 ${ranges.length} 处（未保存）`)
  })}
  async function discardDraft(){
    const s=host.session;if(!s||!valid(s)||host.localBusy||work.guard.busy||s.edit)return
    const epoch=work.guard.epoch
    if(!await Dialog.confirm({title:"放弃草稿",message:`确认放弃「${file.filename}」的本地未保存草稿，并重新读取设备当前文件内容吗？`,confirmLabel:"放弃草稿",cancelLabel:"取消"})||!work.authorized(epoch)||!valid(s)||host.localBusy||work.guard.busy||s.edit)return
    nikkiFileDrafts.delete(s.key)
    s.closed=true;s.cancel();s.controller.onContentChanged=undefined;s.controller.dispose()
    host.session=null;host.remoteChanged=false;work.resetStatus()
    setTick(n=>n+1)
  }
  const session=host.session,editPending=!!session?.edit,enabled=!!session&&valid(session)&&!loadError
  const hasDraft=enabled&&!!session&&(nikkiFileDrafts.has(draftKey)||session.controller.content!==session.original||host.remoteChanged)
  const pageScheme=usePageColorScheme()
  // Keep save available before the debounced dirty callback; unchanged saves are no-ops.
  const toolbar={topBarTrailing:<Button accessibilityLabel="保存" buttonStyle="plain" disabled={!enabled||work.busy||localBusy||editPending} action={save}><Image systemName="checkmark.circle"/></Button>}
  return <VStack {...pageBars(pageScheme, "systemBackground", true)} preferredColorScheme={pageScheme} alignment="leading" spacing={0} tabBarVisibility="hidden" background="systemBackground" frame={{maxWidth:"infinity",maxHeight:"infinity"}} navigationTitle={file.filename} navigationBarTitleDisplayMode="inline" toolbar={toolbar} onAppear={appear} onDisappear={leave}>
    {/* Keep all changing controls/status inside one intrinsic-height header.
        The remaining-space body is a permanent sibling, so opening Find cannot
        shift the native Editor host even when null children are filtered. */}
    <VStack alignment="leading" spacing={0} frame={{maxWidth:"infinity"}}>
    <Status work={hasDraft&&work.notice==="已保存"?{...work,notice:"修改尚未保存"}:work}/>{work.changed?<Note error>来源已改变，请返回后重新进入</Note>:null}
    {loadError?<><Note error>{loadError}</Note><Button title="重试读取" action={()=>setTick(n=>n+1)}/></>:!session?<Note>正在完整读取配置正文…</Note>:null}
    {enabled?<><HStack spacing={12} padding={{horizontal:12,vertical:2}}><Button accessibilityLabel="撤销" buttonStyle="plain" disabled={work.busy||localBusy||editPending} action={()=>{if(session&&valid(session))session.controller.undo()}}><Image systemName="arrow.uturn.backward" frame={{minWidth:44,minHeight:44}}/></Button><Button accessibilityLabel="重做" buttonStyle="plain" disabled={work.busy||localBusy||editPending} action={()=>{if(session&&valid(session))session.controller.redo()}}><Image systemName="arrow.uturn.forward" frame={{minWidth:44,minHeight:44}}/></Button>{hasDraft?<Button accessibilityLabel="放弃草稿" buttonStyle="plain" disabled={work.busy||localBusy||editPending} action={discardDraft}><Text font={13} fontWeight="medium" foregroundStyle="systemRed">放弃草稿</Text></Button>:null}<Spacer/><Button accessibilityLabel="查找 / 替换" buttonStyle="plain" disabled={work.busy} action={()=>setSearching(!searching)}><Image systemName="magnifyingglass" frame={{minWidth:44,minHeight:44}}/></Button></HStack>
      {searching?<VStack spacing={2} padding={{horizontal:12}}>
        <HStack spacing={4}><TextField title="查找" prompt="查找" labelsHidden textFieldStyle="roundedBorder" value={query} onChanged={(v:string)=>{host.searchEpoch++;setQuery(v);setMatches([]);setLocalError("");setLocalNotice("");setSearchStatus("输入关键字后点击搜索")}}/><Button accessibilityLabel="搜索" buttonStyle="plain" disabled={work.busy||localBusy||editPending} action={search}><Image systemName="magnifyingglass" frame={{minWidth:44,minHeight:44}}/></Button><Button accessibilityLabel="展开替换" buttonStyle="plain" action={()=>setReplacing(!replacing)}><Image systemName={replacing?"chevron.up":"chevron.down"} frame={{minWidth:44,minHeight:44}}/></Button></HStack>
        <HStack spacing={4}><Text>{matches.length?`${index+1} / ${matches.length}`:searchStatus}</Text><Spacer/><Button accessibilityLabel="上一个" buttonStyle="plain" disabled={!matches.length||work.busy||localBusy||editPending} action={()=>go(index-1)}><Image systemName="chevron.up" frame={{minWidth:44,minHeight:44}}/></Button><Button accessibilityLabel="下一个" buttonStyle="plain" disabled={!matches.length||work.busy||localBusy||editPending} action={()=>go(index+1)}><Image systemName="chevron.down" frame={{minWidth:44,minHeight:44}}/></Button></HStack>
        {replacing?<HStack spacing={4}><TextField title="替换为" prompt="替换为" labelsHidden textFieldStyle="roundedBorder" value={replacement} onChanged={setReplacement}/><Button accessibilityLabel="替换" buttonStyle="plain" disabled={!matches.length||work.busy||localBusy||editPending} action={replace}><Image systemName="arrow.left.arrow.right" frame={{minWidth:44,minHeight:44}}/></Button><Button title="全部" accessibilityLabel="全部替换" disabled={!query||!matches.length||work.busy||localBusy||editPending} action={replaceAll} frame={{minWidth:44,minHeight:44}}/></HStack>:null}
        {localError?<Text foregroundStyle="red">{localError}</Text>:localNotice?<Text>{localNotice}</Text>:null}
      </VStack>:null}
    </>:null}
    </VStack>
    <VStack alignment="leading" spacing={0} frame={{maxWidth:"infinity",maxHeight:"infinity"}}>
      {enabled?<Editor controller={session!.controller} showAccessoryView disabled={work.busy} frame={{maxWidth:"infinity",maxHeight:"infinity"}}/>:null}
    </VStack>
  </VStack>
}
