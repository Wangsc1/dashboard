import { Conn, Controller, Group, controllerAuthTag, onControllerRemoved } from "./api"
import { getPreferences } from "./preferences"
export function sourceKey(c: Controller) {
  // Preserve existing keys for the default LuCI account and direct controllers.
  const user = c.kind === "openwrt" && c.username && c.username !== "root" ? "|user:" + JSON.stringify(c.username) : ""
  return [c.id, c.url, c.plugin, c.auto, c.cport].join("|") + user + controllerAuthTag(c)
}
export function selectable(g: Group) { return ["Selector","URLTest","Fallback"].includes(g.type) }
export function sortedNodes(g: Group, delays = g.delays) {
  const xs = [...g.all], sort = getPreferences().nodeSort
  if (sort === "name" || sort === "nameDesc") xs.sort((a,b) => sort === "name" ? a.localeCompare(b) : b.localeCompare(a))
  if (sort === "delay" || sort === "delayDesc") xs.sort((a,b) => {
    const da = delays[a], db = delays[b], va = Number.isFinite(da) && da > 0, vb = Number.isFinite(db) && db > 0
    if (!va || !vb) return va ? -1 : vb ? 1 : 0
    return sort === "delay" ? da - db : db - da
  })
  return xs
}

export type ConnectionAxis = "device" | "host" | "node" | "path"
export type TransferMetric = "traffic" | "down" | "up" | "downSpeed" | "upSpeed" | "count"
export interface ConnectionBucket {
  key:string; title:string; path:string[]; items:Conn[]; down:number; up:number; downSpeed:number; upSpeed:number
}
export function groupConnections(xs:Conn[],axis:ConnectionAxis,labels:Record<string,string>) {
  const groups=new Map<string,ConnectionBucket>()
  for(const x of xs){
    const device=x.sourceIP||"来源未提供",host=x.host&&x.host!=="-"?x.host.toLowerCase():"目标未提供"
    // loadConnections reverses Mihomo's chain; the last hop is the actual outbound.
    const chain=x.chains??[],node=chain[chain.length-1]||"出口未提供"
    const key=axis==="path"?JSON.stringify([device,chain,host]):axis==="device"?device:axis==="node"?node:host
    let group=groups.get(key)
    if(!group){
      const source=labels[device]?`${labels[device]} · ${device}`:device
      const path=axis==="path"?[source,...(chain.length?chain:[node]),host]:[]
      group={key,title:axis==="device"?source:axis==="path"?host:key,path,items:[],down:0,up:0,downSpeed:0,upSpeed:0}
      groups.set(key,group)
    }
    group.items.push(x);group.down+=x.down;group.up+=x.up;group.downSpeed+=x.downSpeed??0;group.upSpeed+=x.upSpeed??0
  }
  return Array.from(groups.values())
}
export function transferValue(group:ConnectionBucket,metric:TransferMetric) {
  return metric==="traffic"?group.up+group.down:metric==="count"?group.items.length:group[metric]
}
export function rankTransfers(groups:ConnectionBucket[],metric:TransferMetric) {
  return [...groups].sort((a,b)=>transferValue(b,metric)-transferValue(a,metric)||a.title.localeCompare(b.title))
}

export class ConnectionHistory {
  active: Conn[] = []; closed: Conn[] = []; private at = 0
  display?: Conn[]
  hasBaseline(now:number) {
    const age=now-this.at
    return this.at>0&&age>=0&&age<=10000
  }
  private seed?:{rows:Conn[];at:number}
  prefetch(rows:Conn[],at:number){
    if(!this.display&&!this.at)this.seed={rows,at}
  }
  sampleForDisplay(xs:Conn[],at:number,requestedAt=at){
    // Resetting the counter baseline must not erase the last displayed rates.
    const seed=this.seed
    this.seed=undefined
    if(!this.hasBaseline(at))this.resume()
    const elapsed=seed?(at-seed.at)/1000:0
    const useSeed=!!seed&&seed.at<=requestedAt&&!this.at&&!this.display&&elapsed>=0.25&&elapsed<=10
    const prior=this.display??(useSeed?seed?.rows:undefined)
    const previous=!this.at&&prior?.length?new Map(prior.map(x=>[x.id,x])):undefined
    this.sample(xs,at)
    this.display=previous?this.active.map(x=>{
      const p=previous.get(x.id)
      if(!p||p.start!==x.start||p.src!==x.src||p.dst!==x.dst||p.host!==x.host||p.network!==x.network||p.up>x.up||p.down>x.down)return x
      if(useSeed)return {...x,upSpeed:(x.up-p.up)/elapsed,downSpeed:(x.down-p.down)/elapsed}
      return {...x,upSpeed:p.upSpeed,downSpeed:p.downSpeed}
    }):this.active
    return this.display
  }
  invalidate(){this.resume();this.display=undefined}
  sample(xs: Conn[], at: number) {
    const prev = new Map(this.active.map(x => [x.id, x])), ids = new Set(xs.map(x => x.id)), dt = (at - this.at) / 1000
    // Head insertion used to move the whole history once per disappeared row.
    // Read backwards to preserve that order and materialize only retained rows.
    const closed: Conn[] = []
    for (let i = this.active.length - 1; i >= 0 && closed.length < 300; i--) {
      const old = this.active[i]
      if (!ids.has(old.id)) closed.push({ ...old, upSpeed: 0, downSpeed: 0, closedAt: at })
    }
    for (const old of this.closed) {
      if (closed.length >= 300) break
      if (at - (old.closedAt ?? at) < 3600000) closed.push(old)
    }
    this.active = xs.map(x => { const p = prev.get(x.id); return { ...x, upSpeed: p && dt > 0 ? Math.max(0, x.up-p.up)/dt : 0, downSpeed: p && dt > 0 ? Math.max(0, x.down-p.down)/dt : 0 } })
    this.closed = closed; this.at = at
  }

  resume() { this.active = []; this.at = 0; this.seed=undefined }
  clear() { this.closed = [] }
}
// Native views can report onDisappear for app lock/background without a matching
// onAppear on return. Distinguish that from navigation pushes by scene ordering,
// so a retained selected page does not stay logically hidden until a tab change.
export class SceneVisibility {
  static readonly ORDER_WINDOW = 500
  private sceneActive = true; private hiddenAt = -Infinity; private sceneHidden = false
  /** Returns whether the page should become hidden. */
  disappear(at: number): boolean {
    // A completed inactive/active cycle cannot explain a new navigation hide.
    if (!this.sceneActive) { this.sceneHidden = true; return false }
    this.hiddenAt = at; return true
  }
  appear() { this.sceneHidden = false; this.hiddenAt = -Infinity }
  /** Returns true when a scene-caused logical hide must be restored. */
  scene(active: boolean, at: number): boolean {
    if (!active) {
      // The scene callback itself can arrive slightly after the native hide.
      if (this.sceneActive && at - this.hiddenAt <= SceneVisibility.ORDER_WINDOW) this.sceneHidden = true
      this.sceneActive = false; return false
    }
    this.sceneActive = true
    const restore = this.sceneHidden; this.sceneHidden = false; this.hiddenAt = -Infinity; return restore
  }
}
const histories = new Map<string, ConnectionHistory>()
export function historyFor(c: Controller) {
  const k = sourceKey(c); let h = histories.get(k)
  if (!h) { h = new ConnectionHistory(); if (histories.size >= 8) histories.delete(histories.keys().next().value!); histories.set(k,h) }
  h.closed = h.closed.filter(x => Date.now()-(x.closedAt ?? 0)<3600000)
  return h
}
const labelPrefix = "dashboard_clients_"
onControllerRemoved(id => {
  const prefix = id + "|"
  for (const key of histories.keys()) if (key.startsWith(prefix)) histories.delete(key)
  // The account, endpoint or authentication tag may have changed since a label was saved.
  for (const key of Storage.keys?.() ?? []) if (key.startsWith(labelPrefix + prefix)) Storage.remove(key)
})
function readLabels(key: string): Record<string,string> {
  const value = Storage.get<Record<string,unknown>>(key)
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string,string] => typeof entry[1] === "string"))
}
export function clientLabels(c: Controller): Record<string,string> {
  try { return readLabels(labelPrefix + sourceKey(c)) } catch { return {} }
}
export function saveClientLabel(c: Controller, ip: string, label: string) {
  if (!ip || ip.length > 100 || label.length > 80) throw new Error("来源地址或标签无效")
  try {
    const key = labelPrefix + sourceKey(c), labels = readLabels(key)
    if (label.trim()) labels[ip] = label.trim(); else delete labels[ip]
    if (Storage.set(key, labels)) return labels
  } catch {}
  throw new Error("本地标签保存失败")
}
export function filterConnections(xs: Conn[], q: string, ip: string, labels: Record<string,string>, exactHost = false) {
  const needle = q.toLowerCase()
  return xs.filter(x => {
    if (ip && x.sourceIP !== ip) return false
    if (!needle) return true
    if (exactHost) return x.host.toLowerCase() === needle
    return [x.host,x.src,x.rule,x.chain,labels[x.sourceIP ?? ""]].join(" ").toLowerCase().includes(needle)
  })
}
export async function confirmed(target: string, effect: string, action: () => Promise<any>): Promise<boolean> {
  if (!await Dialog.confirm({ title: "确认操作", message: `目标：${target}\n影响：${effect}`, confirmLabel: "继续", cancelLabel: "取消" })) return false
  await action(); return true
}

// Temporary connection refresh observation. Only fixed labels and primitive counters
// enter the bounded memory ring; no controller/connection objects are serialized.
type RefreshEvent = "view"|"scene"|"appear"|"disappear"|"source-change"|"effect-start"|"effect-skip"|"effect-stop"|"request-start"|"request-end"|"publish"|"drop"|"schedule"|"join"|"expire"|"render"
type RefreshReason = "ok"|"owner-stopped"|"scene-inactive"|"epoch-changed"|"request-replaced"|"request-expired"|"no-source"|"not-selected"|"not-visible"|"not-foreground"|"cleanup"|"error"
let refreshOwnerSerial=0
export class ConnectionRefreshDiagnostic {
  private rows:Record<string,string|number|boolean>[]=[]
  private at=Date.now();private seq=0;private view="";private rendered=""
  private snapshots=new WeakMap<Conn[],number>()
  owner=0
  start(){this.owner=++refreshOwnerSerial;this.add("effect-start");return this.owner}
  add(event:RefreshEvent,fields:{owner?:number;request?:number;snapshot?:number;selected?:boolean;visible?:boolean;foreground?:boolean;scene?:boolean;epoch?:number;count?:number;up?:number;down?:number;shown?:number;fresh?:number;afterMs?:number;reason?:RefreshReason;status?:number}={}){
    if(!["view","scene","appear","disappear","source-change","effect-start","effect-skip","effect-stop","request-start","request-end","publish","drop","schedule","join","expire","render"].includes(event))return
    const row:Record<string,string|number|boolean>={seq:++this.seq,ms:Math.max(0,Date.now()-this.at),event,owner:this.owner}
    // Runtime whitelist too: even malformed callers cannot append arbitrary text.
    for(const key of ["owner","request","snapshot","epoch","count","up","down","shown","fresh","afterMs","status"] as const){const v=fields[key];if(typeof v==="number"&&Number.isFinite(v))row[key]=v}
    for(const key of ["selected","visible","foreground","scene"] as const)if(typeof fields[key]==="boolean")row[key]=fields[key]!
    if(fields.reason&&["ok","owner-stopped","scene-inactive","epoch-changed","request-replaced","request-expired","no-source","not-selected","not-visible","not-foreground","cleanup","error"].includes(fields.reason))row.reason=fields.reason
    this.rows.push(row);if(this.rows.length>160)this.rows.shift()
  }
  observe(selected:boolean,visible:boolean,foreground:boolean,scene:boolean,epoch:number){const key=[selected,visible,foreground,scene,epoch].join();if(key!==this.view){this.view=key;this.add("view",{selected,visible,foreground,scene,epoch})}}
  received(xs:Conn[],request:number,owner:number){let up=0,down=0;for(const x of xs){up+=x.up;down+=x.down}const totals={count:xs.length,up,down};this.add("request-end",{owner,request,reason:"ok",...totals});return totals}
  publish(xs:Conn[],request:number,owner:number,totals:{count:number;up:number;down:number}){const snapshot=this.seq+1;this.snapshots.set(xs,snapshot);this.add("publish",{owner,request,snapshot,...totals})}
  render(xs:Conn[],shown:number,fresh:number){const snapshot=this.snapshots.get(xs)??0,key=[snapshot,shown,fresh].join();if(key!==this.rendered){this.rendered=key;this.add("render",{snapshot,count:xs.length,shown,fresh})}}
  copy(){return JSON.stringify({format:"connections-refresh-v1",limit:160,events:this.rows})}
}
