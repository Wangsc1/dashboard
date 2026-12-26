import { CpuSampler, CpuUsage, CpuMeta, parseCpuInfo, cpuRowsComplete, thermalCelsius } from "./openwrt-metrics"

import { getPreferences, customHeaders, headerProfile, identityVersion, clearControllerHeaders, recordEvent, controllerHealth } from "./preferences"
export const VERSION = "1.228"

export type Kind = "clash" | "openwrt"
export type Plugin = "openclash" | "nikki" | "mihomo"
export const PLUGINS: [Plugin, string][] = [["openclash", "OpenClash"], ["nikki", "Nikki"], ["mihomo", "MihomoTProxy"]]
export interface Controller {
  id: string; name: string; kind: Kind; url: string; username?: string
  host?: string; port?: number; https?: boolean; plugin?: Plugin; auto?: boolean; cport?: number; chttps?: boolean
}
export interface ControllerInput { id?: string; name: string; host: string; port: number; https: boolean; username: string; plugin: Plugin; auto: boolean; cport: number; chttps?: boolean }
export interface ProxyTestTarget { name: string; provider?: string; type?: string }
export interface Group { name: string; type: string; now: string; all: string[]; delays: Record<string, number>; types?: Record<string, string>; hidden?: boolean; icon?: string; testUrl?: string; testTargets?: Record<string, ProxyTestTarget> }
export interface ConnectionInfo {
  sniffHost?: string; process?: string; processPath?: string; dnsMode?: string; inboundName?: string
  destinationGeoIP?: string; destinationIPASN?: string; remoteDestination?: string
}
function connectionInfo(meta:any):ConnectionInfo|undefined {
  const info:ConnectionInfo={}
  for(const key of ["sniffHost","process","processPath","dnsMode","inboundName","destinationGeoIP","destinationIPASN","remoteDestination"] as const){
    const v=meta[key],value=Array.isArray(v)?v.filter(x=>typeof x==="string").join(" · "):v
    if(typeof value==="string"&&value.trim())info[key]=value.trim()
  }
  return Object.keys(info).length?info:undefined
}
export interface Conn { info?:ConnectionInfo; id: string; host: string; src: string; dst: string; network: string; rule: string; chain: string; up: number; down: number; start: number; upSpeed?: number; downSpeed?: number; ruleType?: string; rulePayload?: string; sourceIP?: string; inboundType?: string; chains?: string[]; closedAt?: number }
// index/disabled come from Mihomo GET /rules (index, extra.disabled); absent on kernels without rule toggling.
export interface Rule { hitCount?:number; hitAt?:number; type: string; payload: string; proxy: string; index?: number; disabled?: boolean }
export interface Traffic { up?: number; down?: number; upTotal?: number; downTotal?: number }
export interface WrtInfo { model: string; release: string; uptime?: number; load: (number|undefined)[]; memTotal?: number; memFree?: number; wan: string; target?: string; kernel?: string; cpu?: number; cpus?: CpuUsage[]; cpuModel?: string; cpuMeta?: Record<string,CpuMeta>; arch?: string; temperature?: number; disk?: DiskUsage | null }
export interface Overview { version: string; mode: string; traffic: Traffic; upTotal?: number; downTotal?: number; connCount?: number; wrt?: WrtInfo; mem?: number }
export interface WrtIface { name: string; proto: string; up: boolean; ip: string; device: string; uptime: number }
export interface DockerContainer { id: string; name: string; image: string; state: string; status: string }
export interface FrpProxy { id: string; name: string; type: string; local: string; remote: string }
export interface FrpInfo { running: boolean; enabled: boolean; server: string; proxies: FrpProxy[]; common: { addr: string; port: string; tls: boolean; token: string } }
export interface DockerContainerDetail { id: string; name: string; state: string; image: string; network: string; ports: string; command: string; created: number; paused: boolean; policy: string }
export interface DockerImage { id: string; tags: string[]; size: number; created: number; containers: string[]; containerIds: string[] }
export interface DockerOverview { version: string; api: string; threads?: number; memTotal?: number; root: string; index: string; mirrors?: string[]; containers?: number; running?: number; images?: number }
export interface DockerSettings { logLevel: string; httpProxy: string; httpsProxy: string; noProxy: string; dataRoot: string }
export interface WrtLease { host: string; ip: string; mac: string; expires: number }

const K_LIST = "neko_controllers_v1"
const K_ACTIVE = "neko_active_v1"

export function listControllers(): Controller[] { return (Storage.get<Controller[]>(K_LIST) ?? []).filter(c => c.kind === "clash" || c.kind === "openwrt") }
function saveList(l: Controller[]) { if (!Storage.set(K_LIST, l)) throw new Error("控制器列表保存失败") }
const clashCache: Record<string, { key: string; at: number; c: Controller | null }> = {}
const controllerEpoch: Record<string, number> = {}
export function getSecret(id: string): string { return Keychain.get("neko_secret_" + id) ?? "" }
function cleanHost(raw: string): string {
  let s = raw.trim().replace(/^https?:\/\//i, "").replace(/[/?#].*$/, "")
  if (!s || /[\s@]/.test(s)) return ""
  if (s.startsWith("[")) {
    const bracket = /^\[([^\][]+)\](?::(\d+))?$/.exec(s)
    return bracket ? bracket[1].trim() : ""
  }
  if (s.includes("[") || s.includes("]")) return ""
  if (s.indexOf(":") === s.lastIndexOf(":")) s = s.replace(/:\d+$/, "")
  if (s.indexOf(":") !== -1 && s.indexOf(":") === s.lastIndexOf(":")) return ""
  return s.trim()
}
function formatUrlHost(host: string): string {
  const clean = cleanHost(host)
  return clean.includes(":") ? `[${clean}]` : clean
}
export function routerAddress(raw:string, https:boolean, port:number) {
  const text=raw.trim(), scheme=/^(https?):\/\//i.exec(text)
  const authority=text.slice(scheme?.[0].length??0).split(/[/?#]/,1)[0]
  if(!authority||/[\s@\\]/.test(authority)||(!scheme&&authority!==text))throw new Error("请填写路由器地址，不能包含账号密码")
  const bracket=authority.startsWith("["), ipv6=!bracket&&authority.split(":").length>2
  const match=bracket?/^\[([^\[\]]+)\](?::(\d+))?$/.exec(authority):ipv6?null:/^([^:\[\]]+)(?::(\d+))?$/.exec(authority)
  const host=ipv6?authority:match?.[1]??""
  if(!host||((ipv6||bracket)&&(!host.includes(":")||!validExitAddress(host)))||(ipv6&&scheme))throw new Error("请填写路由器地址，IPv6 网址须使用方括号")
  if(scheme){https=scheme[1].toLowerCase()==="https";port=https?443:80}
  if(match?.[2])port=Number(match[2])
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error("端口无效")
  return {host,https,port}
}
export function saveController(input: ControllerInput, password: string, clashSecret: string): Controller {
  const c={...input,...routerAddress(input.host,input.https,input.port)}
  const host=c.host
  if (c.auto === false && (!Number.isInteger(c.cport) || c.cport < 1 || c.cport > 65535)) throw new Error("控制器端口无效（1–65535）")
  const id = c.id ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const defPort = c.https ? 443 : 80
  const url = `${c.https ? "https" : "http"}://${formatUrlHost(host)}${c.port === defPort ? "" : ":" + c.port}`
  const item: Controller = { id, name: c.name.trim() || host, kind: "openwrt", url, username: c.username.trim() || "root",
    host, port: c.port, https: c.https, plugin: c.plugin, auto: c.auto, cport: c.cport, chttps:!!c.chttps }
  const l = listControllers()
  const i = l.findIndex(x => x.id === id)
  if (i >= 0) l[i] = item; else l.push(item)
  // Keep the previous endpoint and credentials paired if either store rejects the edit.
  const credentials = [["neko_secret_" + id, password], ["neko_csecret_" + id, clashSecret.trim()]]
  const previous = credentials.map(([k]) => Keychain.get(k))
  const revisionKey = "dashboard_auth_v2_" + id
  if(!Keychain.get(revisionKey)||credentials.some(([,v],j)=>previous[j]!==v)){
    previous.push(Keychain.get(revisionKey))
    credentials.push([revisionKey,identityVersion()])
  }
  let written = 0
  try {
    for (const [k,v] of credentials) {
      if (!Keychain.set(k,v)) throw new Error("控制器凭据保存失败")
      written++
    }
    saveList(l)
  } catch (error) {
    for (let j = 0; j < written; j++) {
      const k = credentials[j][0], v = previous[j]
      if (v == null || !Keychain.set(k,v)) Keychain.remove(k)
    }
    throw error
  }
  Keychain.remove("neko_secret_" + id + "~clash")
  controllerEpoch[id] = (controllerEpoch[id] ?? 0) + 1
  delete clashCache[id]; delete sessions[id]; delete controllerHealth[id]
  authTags.delete(id)
  if (!getActive()) setActive(id)
  recordEvent("controller", true)
  return item
}
const removeListeners = new Set<(id: string, removed?: Controller) => void>()
export function onControllerRemoved(fn: (id: string, removed?: Controller) => void) {
  removeListeners.add(fn)
  return () => { removeListeners.delete(fn) }
}
export function removeController(id: string) {
  const existing = listControllers()
  const removed = existing.find(c => c.id === id)
  saveList(existing.filter(c => c.id !== id))
  let cleaned = clearControllerHeaders(id)
  for (const k of ["dashboard_auth_v2_" + id, "neko_secret_" + id, "neko_csecret_" + id, "neko_secret_" + id + "~clash"]) {
    try { if (Keychain.remove(k) === false && Keychain.get(k) != null) cleaned = false } catch { cleaned = false }
  }
  try { Storage.remove("neko_prev_" + id) } catch { cleaned = false }
  if (removed) {
    const prefix = `${id}|`
    try { Storage.remove(`dashboard_clients_${[removed.id, removed.url, removed.plugin, removed.auto, removed.cport].join("|")}`) } catch { cleaned = false }
    for (const snapKey of ["dashboard_proxy_snapshot_v1", "dashboard_rules_snapshot_v1", "dashboard_connections_snapshot_v1", "dashboard_home_snapshot_v1"]) {
      try { const raw = Storage.get<any>(snapKey); if (typeof raw?.key === "string" && raw.key.startsWith(prefix)) Storage.remove(snapKey) } catch { cleaned = false }
    }
    for (const snapKey of ["dashboard_mode_snapshot_v1", "dashboard_versions_snapshot_v1"]) {
      try { const raw = Storage.get<any>(snapKey); if (typeof raw?.source === "string" && raw.source.includes(`"id":${JSON.stringify(id)}`)) Storage.remove(snapKey) } catch { cleaned = false }
    }
  }
  controllerEpoch[id] = (controllerEpoch[id] ?? 0) + 1
  delete clashCache[id]; delete sessions[id]; delete controllerHealth[id]
  sourceIds.delete(id); authTags.delete(id)
  try { if (Storage.get<string>(K_ACTIVE) === id) Storage.remove(K_ACTIVE) } catch { cleaned = false }
  for (const fn of removeListeners) { try { fn(id, removed) } catch { cleaned = false } }
  recordEvent("remove", true, {warning: !cleaned})
  return cleaned
}
export function getClashSecret(id: string): string { return Keychain.get("neko_csecret_" + id) ?? "" }
export function getActive(): Controller | null {
  const l = listControllers(); const id = Storage.get<string>(K_ACTIVE)
  return l.find(c => c.id === id) ?? l[0] ?? null
}
export function setActive(id: string) {
  const saved = listControllers().some(c => c.id === id) && Storage.set(K_ACTIVE, id)
  recordEvent("switch", saved)
  if (!saved) throw new Error("切换控制器失败")
}

class ControllerHTTPError extends Error {}
export class ControllerRejectedError extends ControllerHTTPError {}
const resolvedClashMeta = new WeakMap<Controller, { parent: Controller; key: string; url: string; secret: string }>()
const changedSource = () => new ControllerHTTPError("控制器配置已改变，请重试")
function assertControllerEndpointCurrent(c: Controller) {
  const meta = resolvedClashMeta.get(c), owner = meta?.parent ?? c
  if (meta && (c.url !== meta.url || clashResolveKey(owner) !== meta.key)) throw changedSource()
  const saved = listControllers().find(x => x.id === owner.id)
  if (!saved) {
    // Also support explicit, never-persisted controllers. Removed IDs are not such controllers.
    if (controllerEpoch[owner.id] !== undefined) throw changedSource()
  } else if (saved.kind !== owner.kind || saved.url !== owner.url || saved.host !== owner.host ||
    saved.username !== owner.username || saved.plugin !== owner.plugin || saved.auto !== owner.auto || saved.cport !== owner.cport || !!saved.chttps !== !!owner.chttps) throw changedSource()
}
// Check the original identity again after awaits, before using an SID or publishing data.
function sourceGuard(c: Controller, pinnedDelay = false) {
  const owner = resolvedClashMeta.get(c)?.parent ?? c
  const epoch = controllerEpoch[owner.id], source = overviewSource(owner)
  return () => {
    if (epoch !== controllerEpoch[owner.id] || (!pinnedDelay && source !== overviewSource(owner))) throw changedSource()
    assertControllerEndpointCurrent(c)
  }
}
const noRedirect = async () => null
const isRecord = (x:any):boolean => !!x && typeof x === "object" && !Array.isArray(x)
async function http(c: Controller, path: string, init: { method?: "GET"|"PUT"|"POST"|"PATCH"|"DELETE"; body?: any; timeout?: number; headers?: Record<string, string>; signal?: AbortController["signal"]; response?: "ack"|"empty"|"dns" } = {}): Promise<any> {
  // Delay reads carry their own immutable header snapshot. Endpoint edits and deletion still invalidate them.
  const check = sourceGuard(c, !!init.headers && !init.method); check()
  const meta = resolvedClashMeta.get(c)
  const secret = meta ? meta.secret : getSecret(c.id)
  const headers: Record<string, string> = init.headers ? { ...init.headers } : customHeaders(meta?.parent ?? c,"kernel")
  if (init.body !== undefined) headers["Content-Type"] = "application/json"
  if (!init.headers && secret) headers["Authorization"] = "Bearer " + secret
  const at = Date.now(), route = routeOf(path)
  const operation = init.method ?? "GET"
  let status: number | undefined, confirmed = false
  try {
    const r = await fetch(c.url + path, {
      method: operation, headers, allowInsecureRequest: true, handleRedirect: noRedirect, timeout: init.timeout ?? getPreferences().requestTimeout,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined, signal: init.signal,
    } as any)
    status = r.status
    const result = await controllerReply(r, path, init, check)
    confirmed = true
    return result
  } finally {
    recordEvent("api", confirmed, { operation, route, status, duration: Date.now() - at })
  }
}
function validateDNSReply(j:any) {
  const uint=(v:unknown,max:number)=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=max
  if(!uint(j.Status,4095)||("Answer" in j&&(!Array.isArray(j.Answer)||j.Answer.some((x:any)=>!x||typeof x!=="object"||typeof x.data!=="string"||!uint(x.TTL,4294967295)||!uint(x.type,65535)||x.type===0))))throw new ControllerHTTPError("DNS响应状态或答案结构异常")
}
async function controllerReply(r: { ok: boolean; status: number; text(): Promise<string> }, path: string, init: { method?: string; response?: "ack"|"empty"|"dns" }, check: () => void) {
  if (!r.ok) {
    if (r.status === 401 || r.status === 403) throw new ControllerRejectedError("认证失败，请检查密钥")
    if (r.status === 404) throw new ControllerRejectedError(path.startsWith("/proxies/") || path.startsWith("/providers/proxies/")
      ? "HTTP 404：节点或提供者不存在，或当前内核不支持此接口"
      : "HTTP 404：接口或资源不存在，请检查请求路径及内核支持")
    throw new ControllerRejectedError(`请求失败 HTTP ${r.status}`)
  }
  const text = await r.text()
  check()
  if(init.response){
    if(init.response==="empty"){
      if(r.status!==204||text.trim())throw new ControllerHTTPError("核心操作响应不符合接口契约，尚未确认完成")
      return {}
    }
    let value:any
    try{value=JSON.parse(text)}catch{throw new ControllerHTTPError("核心接口响应不是有效JSON")}
    if(r.status!==200||!value||typeof value!=="object"||Array.isArray(value)||"error" in value||"message" in value)throw new ControllerHTTPError("核心接口响应结构异常")
    if(init.response==="dns")validateDNSReply(value)
    if(init.response==="ack"&&value.status!=="ok")throw new ControllerHTTPError("核心操作未返回有效确认")
    return value
  }
  // Legacy Clash writes may reply with 200 + JSON rather than Mihomo's 204.
  // Neither captive HTML nor a structured failure is an acknowledgement.
  const write = init.method !== undefined && init.method !== "GET"
  if (write && r.status === 204 && !text.trim()) return {}
  let value:any
  try { value = JSON.parse(text) } catch { throw new ControllerHTTPError("控制器响应不是有效 JSON") }
  if ((r.status !== 200 && !(write && r.status === 204)) || !isRecord(value) || "error" in value || "message" in value ||
      value.success === false || value.status === "error" || value.status === "failed") throw new ControllerHTTPError("控制器响应结构异常，操作未确认")
  return value
}
function routeOf(path: string): "configs" | "connections" | "proxies" | "rules" | "version" | "delay" | "other" {
  if (path.includes("/delay")) return "delay"
  const first = path.split("/")[1]?.split("?")[0]
  return ["configs", "connections", "proxies", "rules", "version"].includes(first) ? first as any : "other"
}
const enc = encodeURIComponent
function pathSegment(value:string) {
  if (!value || value === "." || value === "..") throw new ControllerHTTPError("请求路径标识无效")
  return enc(value)
}
const num = (v: any) => typeof v === "number" && Number.isFinite(v) ? v : 0

// 私有内存比较完整来源/认证，向界面与缓存只暴露不含凭证的不透明代次。
let sourceSerial = 0
const sourceIds = new Map<string,{signature:string;token:string}[]>()
export function overviewSource(c:Controller):string {
  const signature=JSON.stringify([c.kind,c.url,c.host,c.port,c.https,c.username,getSecret(c.id),headerProfile(c,"luci").version,headerProfile(c,"kernel").version])
  const identities=sourceIds.get(c.id)??[],prior=identities.find(x=>x.signature===signature);if(prior)return prior.token
  const token="wrt-source-"+(++sourceSerial);sourceIds.set(c.id,[...identities,{signature,token}].slice(-8));return token
}
// Disk keys must survive relaunch without disclosing credentials or matching unversioned snapshots.
const authTags = new Map<string,{signature:string;tag:string}>()
export function controllerAuthTag(c:Controller):string {
  const version=[Keychain.get("dashboard_auth_v2_"+c.id)??"legacy",headerProfile(c,"luci").version,headerProfile(c,"kernel").version,!!c.chttps].join(":")
  const signature=JSON.stringify([getSecret(c.id),getClashSecret(c.id)])
  const previous=authTags.get(c.id)
  if(previous?.signature!==signature){
    authTags.set(c.id,{signature,tag:previous?identityVersion():""})
  }
  return "|v2:"+version+":"+authTags.get(c.id)!.tag
}
function clashStateKey(c:Controller):string {
  return JSON.stringify(c)+controllerAuthTag(c)+"|"+overviewSource(c)
}
const NULL_SID = "00000000000000000000000000000000"
const sessions: Record<string, { sid: string; at: number; source:string; auth?:string }> = {}
async function ubusRaw(c: Controller, sid: string, obj: string, method: string, params: any, timeout?: number): Promise<any> {
  try { return await ubusRequest(c, sid, obj, method, params, timeout) }
  catch (e) { recordEvent("ubus", false); throw e }
}
type RpcFailureKind = "http"|"ubus"|"jsonrpc"|"body"|"shape"|"session"
const rpcFailures = new WeakMap<Error,{kind:RpcFailureKind;code?:number}>()
function rpcFailure(message:string,kind:RpcFailureKind,code?:unknown):Error {
  const error=new Error(message)
  rpcFailures.set(error,{kind,code:typeof code==="number"&&Number.isSafeInteger(code)&&Math.abs(code)<=2147483648?code:undefined})
  return error
}
export function sanitizeErrorText(error: unknown, fallback = "路由器未响应或权限不足。"): string {
  const raw = String((error as any)?.message ?? error ?? "").trim()
  if (!raw || /^\s*<(?:!doctype html|html)/i.test(raw)) return fallback
  const cleaned = raw
    .replace(/(?:https?|wss?):\/\/[^\s"'<>)]+/gi, "[已隐藏地址]")
    .replace(/(?<![A-Za-z0-9])"?(ubus_rpc_session|dashboard_password|sessionid|token|secret|password|authorization|api_secret|key)"?\s*([=:])\s*(?:(?:Bearer|Basic)\s+[^\s&"',;}]+|"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s&"',;}]+)/gi, "$1$2***")
    .replace(/\bBearer\s+[^\s"',;}]+/gi, "Bearer ***")
    .replace(/(?<![\da-f:])::ffff:(\d{1,3}\.\d{1,3}\.)\d{1,3}\.\d{1,3}\b/gi, "::ffff:$1*.*")
    .replace(/(?<![\da-f:])[\da-f]{0,4}(?::[\da-f]{0,4}){2,8}(?![\da-f:]|\.\d)/gi, address => {
      const parts = address.split(":")
      if (!address.includes("::") && parts.length !== 8) return address
      return parts.slice(0, 2).join(":") + ":*"
    })
    .replace(/\b(\d{1,3}\.\d{1,3}\.)\d{1,3}\.\d{1,3}\b/g, "$1*.*")
    .replace(/\s+/g, " ")
    .trim()
  return (cleaned || fallback).slice(0, 120)
}
async function ubusRequest(c: Controller, sid: string, obj: string, method: string, params: any, timeout?: number): Promise<any> {
  const check = sourceGuard(c); check()
  const r = await fetch(c.url + "/ubus", {
    handleRedirect: noRedirect,
    method: "POST", headers: { ...customHeaders(c,"luci"), "Content-Type": "application/json" }, allowInsecureRequest: true, timeout: timeout ?? getPreferences().requestTimeout,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "call", params: [sid, obj, method, params] }),
  } as any)
  if (r.status === 404) throw rpcFailure("HTTP 404：该地址不是 OpenWrt 的 LuCI 地址，请检查端口","http",404)
  if (!r.ok) throw rpcFailure(`请求失败 HTTP ${r.status}`,"http",r.status)
  let j: any
  try { j = JSON.parse(await r.text()) } catch { throw rpcFailure("返回内容不是 ubus 接口，请确认地址是 LuCI 后台（如 http://路由器IP）","body") }
  check()
  if (!isRecord(j)) throw rpcFailure("ubus 返回异常","shape")
  if (j.error) throw rpcFailure("ubus 错误：" + sanitizeErrorText(j.error.message ?? "未知", "未知"),"jsonrpc",j.error.code)
  const res = j.result
  if (("id" in j && j.id !== 1) || ("jsonrpc" in j && j.jsonrpc !== "2.0") ||
      !Array.isArray(res) || !Number.isSafeInteger(res[0]) || res.length > 2 || (res[1] != null && !isRecord(res[1]))) throw rpcFailure("ubus 返回异常","shape")
  if (res[0] === 0 && obj === "uci" && method === "changes" && !res[1]) throw rpcFailure("未能核验 UCI 暂存状态","shape")
  if (res[0] === 6) throw rpcFailure("ACCESS","ubus",6)
  if (res[0] !== 0) throw rpcFailure("ubus 调用失败，代码 " + res[0],"ubus",res[0])
  recordEvent("ubus", true)
  return res[1] ?? {}
}
const loginPending: Record<string, Promise<string> | undefined> = {}
async function wrtLogin(c: Controller): Promise<string> {
  const key=overviewSource(c)+"|"+(controllerEpoch[c.id]??0)
  if (loginPending[key]) return loginPending[key]!
  const p = wrtLoginOnce(c)
  loginPending[key] = p
  try { return await p } finally { if (loginPending[key] === p) delete loginPending[key] }
}
async function wrtLoginOnce(c: Controller): Promise<string> {
  const user = c.username || "root", source=[c.url,c.username].join("|"), auth=overviewSource(c), epoch=controllerEpoch[c.id]??0
  try {
    const r = await ubusRaw(c, NULL_SID, "session", "login", { username: user, password: getSecret(c.id), timeout: 3600 })
    const sid = r.ubus_rpc_session
    if (typeof sid !== "string" || !sid.trim() || sid === NULL_SID) throw rpcFailure("登录失败","session")
    if ((controllerEpoch[c.id] ?? 0) !== epoch || overviewSource(c) !== auth) throw changedSource()
    recordEvent("login", true)
    sessions[c.id] = { sid, at: Date.now(), source, auth }
    return sid
  } catch (e: any) {
    recordEvent("login", false)
    if (ubusStatus(e,6)) throw rpcFailure("登录失败，请检查用户名和密码","ubus",6)
    throw e
  }
}
function ubusStatus(error:unknown, code:number) {
  const info = error instanceof Error ? rpcFailures.get(error) : undefined
  return info?.kind === "ubus" && info.code === code
}
// Only these read operations can be retried on an actual rpcd ACCESS status.
// Return the SID that passed preflight, not a later session installed by another read.
async function ubusWithSession(c:Controller, obj:string, method:string, params:any) {
  const check = sourceGuard(c)
  let sid = sessions[c.id]?.sid
  if (!sid || sessions[c.id].auth !== overviewSource(c) || Date.now() - sessions[c.id].at > 50 * 60 * 1000) sid = await wrtLogin(c)
  for (let attempt=0;;attempt++) {
    check()
    try { return {sid, value:await ubusRaw(c, sid, obj, method, params)} }
    catch (e) {
      if (!ubusStatus(e,6)) throw e
      if (attempt || (!(obj==="network.wireless" && method==="status") && !["list","get","changes","dump","getDHCPLeases","getMountPoints","inspect","version","stat","lstat"].includes(method)))
        throw rpcFailure("没有权限访问 " + obj + "." + method,"ubus",6)
      check()
      sid = await wrtLogin(c)
    }
  }
}
async function ubus(c:Controller, obj:string, method:string, params:any = {}):Promise<any> {
  return (await ubusWithSession(c,obj,method,params)).value
}

type UbusCall = [string, string, any?]
async function ubusBatchRaw(c: Controller, sid: string, calls: UbusCall[], signal?: AbortController["signal"]): Promise<any[]> {
  if (signal?.aborted) throw new Error("来源或采样代次已改变")
  const check = sourceGuard(c); check()
  const r = await fetch(c.url + "/ubus", {
    handleRedirect: noRedirect,
    method: "POST", headers: { ...customHeaders(c,"luci"), "Content-Type": "application/json" }, allowInsecureRequest: true, timeout: getPreferences().requestTimeout, signal,
    body: JSON.stringify(calls.map((x, i) => ({ jsonrpc: "2.0", id: i + 1, method: "call", params: [sid, x[0], x[1], x[2] ?? {}] }))),
  } as any)
  if (!r.ok) throw new Error(`请求失败 HTTP ${r.status}`)
  let j: any
  try {
    j=JSON.parse(await r.text())
  } catch { throw new Error("返回内容不是 ubus 接口") }
  check()
  const arr: any[] = Array.isArray(j) ? j : [j]
  const out: any[] = calls.map(() => null)
  let denied = false
  for (const x of arr) {
    if (!Number.isSafeInteger(x?.id) || x.id < 1 || x.id > calls.length || x.error) continue
    const i = x.id - 1
    const res = x.result
    if (Array.isArray(res) && res[0] === 0 && isRecord(res[1])) out[i] = res[1]
    else if (Array.isArray(res) && res[0] === 6) denied = true
  }
  if (denied && out.every(v => v === null)) throw rpcFailure("ACCESS","ubus",6)
  recordEvent("ubus", true)
  return out
}
async function ubusBatch(c: Controller, calls: UbusCall[], signal?: AbortController["signal"], auth = overviewSource(c)): Promise<any[]> {
  const check = sourceGuard(c)
  let sid = sessions[c.id]?.sid
  if (!sid || sessions[c.id].auth !== auth || Date.now() - sessions[c.id].at > 50 * 60 * 1000) sid = await wrtLogin(c)
  check()
  try { return await ubusBatchRaw(c, sid, calls, signal) } catch (e) {
    if (!ubusStatus(e,6) || signal?.aborted) throw e
    check()
    sid = await wrtLogin(c)
    check()
    return await ubusBatchRaw(c, sid, calls, signal)
  }
}
function pickWan(dump: any, devices: any): { name: string; device: string } {
  // Prefer confirmed live defaults, then IPv4 over IPv6; metrics are only
  // comparable within a family. Missing masks are a legacy, lower-confidence hint.
  const choices: { name:string; device:string; inactive:number; kind:number; family:number; metric:number }[]=[]
  for(const i of Array.isArray(dump?.interface)?dump.interface:[]){
    const name=i?.interface,device=i?.l3_device||i?.device
    if(typeof name!=="string"||name==="loopback"||typeof device!=="string"||!device||
       i.up===false||i.available===false||devices[device]?.up===false)continue
    const inactive=i.up===true?0:1
    const routes=Array.isArray(i.route)?i.route:[]
    for(const r of routes){
      const target=typeof r?.target==="string"?r.target:""
      if(!/^(?:0\.0\.0\.0|::|(?:0:){7}0)(?:\/0)?$/.test(target))continue
      if(r.mask!=null&&r.mask!==0&&r.mask!=="0")continue
      const metric=[r.metric,i.metric].find(x=>Number.isSafeInteger(x)&&x>=0)??Number.MAX_SAFE_INTEGER
      choices.push({name,device,inactive,kind:r.mask==null&&!target.endsWith("/0")?1:0,family:target.includes(":")?6:4,metric})
    }
    // Without route metadata use a named WAN, never arbitrary LAN/VPN traffic.
    if(!routes.length&&/^(wan|wan6)$/.test(name))choices.push({name,device,inactive,kind:2,family:name==="wan"?4:6,metric:0})
  }
  choices.sort((a,b)=>a.kind-b.kind||a.inactive-b.inactive||a.family-b.family||a.metric-b.metric)
  return choices[0]??{name:"",device:""}
}
const MAX_RATE = 1.31e9
interface RateTime { start:number; end:number; bootMs?:number; uptime?:number }
interface CounterSample { bytes:number; time:RateTime }
function sampleRate(bytes:number|undefined,time:RateTime,old?:CounterSample):{sample?:CounterSample;rate?:number} {
  // Never reuse a negative-duration window as the start of the next delta.
  if(time.end<time.start)return {sample:bytes===undefined?undefined:{bytes,time:{...time,start:time.end}}}
  if(bytes===undefined)return {sample:old}
  const sample={bytes,time}
  if(!old||bytes<old.bytes||time.start<old.time.end)return {sample}
  const before=old.time,startGap=time.start-before.start,endGap=time.end-before.end
  const bootGap=time.bootMs!==undefined&&before.bootMs!==undefined?time.bootMs-before.bootMs:undefined
  const uptimeGap=time.uptime!==undefined&&before.uptime!==undefined?Math.round((time.uptime-before.uptime)*1000):undefined
  // /proc/uptime is collected beside the counters. Some ubus implementations
  // also supply fractional uptime. Do not quantize a one-second sample to seconds.
  let ms:number
  if(bootGap!==undefined)ms=bootGap
  else if(uptimeGap!==undefined&&(!Number.isInteger(time.uptime)||!Number.isInteger(before.uptime)))ms=uptimeGap
  else if(Math.abs(startGap-endGap)>Math.min(startGap,endGap)*0.25){
    // Without a precise device clock, avoid dividing by a jitter-compressed
    // delivery interval. Average across a longer window or wait for a better pair.
    if(uptimeGap===undefined||uptimeGap<4000)return {sample:endGap>startGap?old:sample}
    ms=uptimeGap
  }else ms=(startGap+endGap)/2
  if(ms<0||ms>=600000)return {sample}
  if(ms<500)return {sample:old}
  const rate=(bytes-old.bytes)*1000/ms
  return {sample,rate:rate<=MAX_RATE?rate:undefined}
}
export interface DiskUsage { size:number; used:number; avail:number; mount?:string; device?:string }
const slowCache: Record<string, { at: number; board: any; dump: any; arch?:string; thermal:string[]; disk:DiskUsage|null }> = {}
const cpuSamplers: Record<string,CpuSampler>={}
const ratePrevious: Record<string,{device:string;name:string;rx?:CounterSample;tx?:CounterSample;uptime?:number}>={}
const samplingEpoch:Record<string,number>={}
const overviewPending:Record<string,Promise<Overview>|undefined>={}
const overviewAbort:Record<string,AbortController|undefined>={}
// rpcd file.read reads only 4096 bytes for st_size=0 (/proc). Never use it for cpuinfo.
// Fixed path only; does not relax Nikki's path validation or grant any new ACL.
const CPUINFO_MAX_BYTES=2*1024*1024
const cpuInfoCache:Record<string,{at:number;loaded?:boolean;ids:string;meta:ReturnType<typeof parseCpuInfo>;pending?:Promise<void>;abort?:AbortController}>={}
async function readCompleteCpuInfo(c:Controller,ids:string[],abort:AbortController):Promise<ReturnType<typeof parseCpuInfo>> {
  const check=sourceGuard(c)
  let sid=sessions[c.id]?.sid
  if(!sid||sessions[c.id].auth!==overviewSource(c)||Date.now()-sessions[c.id].at>50*60*1000)sid=await wrtLogin(c)
  check()
  if(abort.signal.aborted)throw new Error("CPU读取已取消")
  const r=await fetch(c.url+"/cgi-bin/cgi-download",{method:"POST",handleRedirect:noRedirect,headers:{...customHeaders(c,"luci"),"Content-Type":"application/x-www-form-urlencoded"},
    body:"sessionid="+enc(sid)+"&path="+enc("/proc/cpuinfo"),allowInsecureRequest:true,timeout:getPreferences().requestTimeout,signal:abort.signal} as any)
  if(!r.ok)throw new Error("CPU完整读取不可用")
  const reader=r.body?.getReader?.()
  if(!reader)throw new Error("CPU完整读取需要流式响应")
  const chunks:Uint8Array[]=[];let length=0
  // proc stat size may be zero: only compare a positive HTTP Content-Length, never file stat.
  const declared=Number(r.headers.get("Content-Length"))
  try{
    if(Number.isFinite(declared)&&declared>CPUINFO_MAX_BYTES)throw new Error("CPU信息超过读取上限")
    while(true){const {done,value}=await reader.read();if(done)break
      if(abort.signal.aborted)throw new Error("CPU读取已取消")
      if(value){length+=value.byteLength;if(length>CPUINFO_MAX_BYTES)throw new Error("CPU信息超过读取上限");chunks.push(value)}
    }
    if(abort.signal.aborted||(Number.isFinite(declared)&&declared>0&&declared!==length))throw new Error("CPU读取未完整")
    const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    const text=Data.fromUint8Array(bytes)?.toRawString("utf-8")
    if(!text||text.includes("\u0000")||!text.endsWith("\n"))throw new Error("CPU信息不是完整文本")
    const meta=parseCpuInfo(text)
    // Presence, not frequency/cache equality: legitimate missing fields remain unknown.
    if(!ids.length||ids.some(id=>!Object.prototype.hasOwnProperty.call(meta.cores,id)))throw new Error("CPU逻辑核信息不完整")
    return meta
  }catch(e){try{await reader.cancel()}catch{}throw e}finally{reader.releaseLock?.()}
}
function cpuInfoSnapshot(c:Controller,ids:string[],epoch:number,rebooted=false,key=overviewSource(c)):ReturnType<typeof parseCpuInfo> {
  const identity=ids.join(",")
  let entry=cpuInfoCache[key]
  if(!entry||entry.ids!==identity||rebooted){entry?.abort?.abort();entry={at:0,loaded:false,ids:identity,meta:{cores:{}}};cpuInfoCache[key]=entry}
  if(!entry.loaded&&!entry.pending&&(Date.now()<entry.at||Date.now()-entry.at>=15000)&&ids.length){
    const current=entry,abort=new AbortController();current.abort=abort;current.at=Date.now()
    const pending=readCompleteCpuInfo(c,ids,abort).then(meta=>{
      if(cpuInfoCache[key]===current&&!abort.signal.aborted&&(samplingEpoch[key]??0)===epoch){current.meta=meta;current.loaded=true}
    }).catch(()=>{if(cpuInfoCache[key]===current&&!abort.signal.aborted){current.meta={cores:{}};current.loaded=false;current.at=Date.now()}}).finally(()=>{
      if(current.pending===pending){current.pending=undefined;current.abort=undefined}
    });current.pending=pending
  }
  // Metadata IO never delays the one-second usage sampling loop; once verified for this boot/topology, reuse without 5s polling.
  return entry.meta
}
export function resetOverviewSampling(c:Controller, key=overviewSource(c)) { overviewAbort[key]?.abort();delete cpuSamplers[key];delete ratePrevious[key];samplingEpoch[key]=(samplingEpoch[key]??0)+1;const info=cpuInfoCache[key];if(info){info.abort?.abort();if(!info.loaded)info.at=0} }
function mountUsage(r:any):DiskUsage|null {
  const list:any[]=Array.isArray(r?.result)?r.result:[]
  const m=list.find(x=>x.mount==="/overlay")??list.find(x=>x.mount==="/")
  return m&&typeof m.size==="number"&&m.size>0&&typeof m.avail==="number" ? {size:m.size,used:Math.max(0,m.size-m.avail),avail:m.avail,mount:String(m.mount),device:typeof m.device==="string"?m.device:undefined}:null
}
async function wrtOverview(c: Controller, signal?: AbortController["signal"], key = overviewSource(c)): Promise<Overview> {
  const start=Date.now(),cached=slowCache[key], stale=!cached||start<cached.at||start-cached.at>60000
  const epoch=samplingEpoch[key]??0, sampler=cpuSamplers[key]??(cpuSamplers[key]=new CpuSampler())
  if(Object.keys(cpuSamplers).length>16){const old=Object.keys(cpuSamplers).find(k=>k!==key);if(old){delete cpuSamplers[old];delete ratePrevious[old];delete slowCache[old];cpuInfoCache[old]?.abort?.abort();delete cpuInfoCache[old]}}
  const zones=cached?.thermal??["thermal_zone0","thermal_zone1","thermal_zone2","thermal_zone3"]
  const calls:UbusCall[]=[
    ["system","info"],["network.device","status"],["file","read",{path:"/proc/uptime"}],["file","read",{path:"/proc/stat"}],["file","read",{path:"/proc/sys/net/netfilter/nf_conntrack_count"}],
    ...zones.flatMap(z=>[["file","read",{path:`/sys/class/thermal/${z}/type`}],["file","read",{path:`/sys/class/thermal/${z}/temp`}]] as UbusCall[]),
    ...(stale?[["system","board"],["network.interface","dump"],["file","list",{path:"/sys/class/thermal"}],["file","read",{path:"/etc/openwrt_release"}],["luci","getMountPoints"]] as UbusCall[]:[]),
  ]
  const r=await ubusBatch(c,calls,signal,key)
  const [info,deviceStatus,clock,stat,ct]=r,end=Date.now()
  const nonnegative=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v:undefined
  const uptime=nonnegative(info?.uptime)
  const loads:unknown[]=Array.isArray(info?.load)?info.load.slice(0,3):[]
  const load=loads.map(nonnegative).map(v=>v===undefined?undefined:v/65536)
  const memTotal=nonnegative(info?.memory?.total)||undefined
  const available=nonnegative(info?.memory?.available)??nonnegative(info?.memory?.free)
  const memFree=memTotal!==undefined&&available!==undefined&&available<=memTotal?available:undefined
  if(uptime===undefined&&!memTotal&&!load.some(v=>v!==undefined))throw new Error("路由器未返回有效系统信息")
  // 同id改地址/认证后返回的旧响应不得进入任何新来源缓存。
  if(overviewSource(c)!==key||(samplingEpoch[key]??0)!==epoch)throw new Error("来源或采样代次已改变")
  if(stale){
    const i=5+zones.length*2
    const names=(r[i+2]?.entries??[]).map((x:any)=>String(x.name??"" )).filter((x:string)=>/^thermal_zone\d+$/.test(x)).slice(0,32)
    const arch=/^DISTRIB_ARCH=['"]?([^'"\s]+)["']?$/m.exec(String(r[i+3]?.data??""))?.[1]
    slowCache[key]={at:Date.now(),board:r[i]??cached?.board??{},dump:r[i+1]??cached?.dump??{},thermal:names,disk:mountUsage(r[i+4]),arch}
    if(Object.keys(slowCache).length>16){const oldest=Object.keys(slowCache).find(k=>k!==key);if(oldest){delete slowCache[oldest];delete ratePrevious[oldest];delete cpuSamplers[oldest];cpuInfoCache[oldest]?.abort?.abort();delete cpuInfoCache[oldest]}}
  }
  const slow=slowCache[key]??cached!,board=slow.board,devs=deviceStatus??{},wan=pickWan(slow.dump,devs)
  const st=wan.device?devs[wan.device]?.statistics:undefined,rx=nonnegative(st?.rx_bytes),tx=nonnegative(st?.tx_bytes)
  const count=String(ct?.data??"").trim()
  const connCount=/^\d+$/.test(count)&&Number.isSafeInteger(+count)?+count:undefined
  const prev=ratePrevious[key],rebooted=uptime!==undefined&&prev?.uptime!==undefined&&uptime<prev.uptime
  const sameWan=!rebooted&&prev?.device===wan.device&&prev.name===wan.name
  const clockMatch=/^(\d+\.\d+)\s+\d+(?:\.\d+)?$/.exec(String(clock?.data??"").trim())
  const bootMs=clockMatch?nonnegative(Math.round(Number(clockMatch[1])*1000)):undefined
  const time={start,end,bootMs,uptime}
  const down=sampleRate(rx,time,sameWan?prev.rx:undefined),up=sampleRate(tx,time,sameWan?prev.tx:undefined)
  ratePrevious[key]={device:wan.device,name:wan.name,rx:down.sample,tx:up.sample,uptime:uptime??prev?.uptime}
  const raw=String(stat?.data??""),sampled=sampler.sample(raw,uptime)
  const cpus=cpuRowsComplete(raw,sampled)?sampled:sampled.filter(x=>x.id==="cpu")
  const meta=cpuInfoSnapshot(c,sampled.filter(x=>x.id!=="cpu").map(x=>x.id),epoch,rebooted,key)
  let temperature:number|undefined
  const confirmedZones=stale?new Set(slow.thermal):null
  for(let i=0;i<zones.length;i++){if(confirmedZones&&!confirmedZones.has(zones[i]))continue;const value=thermalCelsius(String(r[5+i*2]?.data??""),String(r[6+i*2]?.data??""));if(value!==undefined){temperature=value;break}}
  return {version:String(board.release?.description??""),mode:"",traffic:{up:up.rate,down:down.rate},upTotal:tx,downTotal:rx,
    connCount,
    wrt:{model:String(board.model??board.hostname??""),release:String(board.release?.description??""),uptime,
      load,memTotal,memFree,wan:wan.name,
      target:board.release?.target?String(board.release.target):undefined,kernel:board.kernel?String(board.kernel):undefined,cpu:cpus.find(x=>x.id==="cpu")?.usage,cpus,
      cpuMeta:meta.cores,cpuModel:meta.model,arch:typeof board.release?.arch==="string"?board.release.arch:slow.arch,temperature,
      disk:slow.disk}}
}
export async function loadWrtInterfaces(c: Controller): Promise<WrtIface[]> {
  const j = await ubus(c, "network.interface", "dump")
  if (!Array.isArray(j.interface) || j.interface.some((i:any) => typeof i?.interface !== "string" || !i.interface || typeof i.up !== "boolean")) throw new Error("网络接口响应无效")
  return j.interface.filter((i: any) => i.interface !== "loopback").map((i: any): WrtIface => ({
    name: String(i.interface), proto: String(i.proto ?? ""), up: !!i.up, device: String(i.l3_device ?? i.device ?? ""),
    ip: String(i["ipv4-address"]?.[0]?.address ?? ""), uptime: num(i.uptime),
  }))
}
export async function loadWrtLeases(c: Controller): Promise<WrtLease[]> {
  const j = await ubus(c, "luci-rpc", "getDHCPLeases", { family: 4 })
  if (!Array.isArray(j.dhcp_leases) || j.dhcp_leases.some((l:any) => typeof l?.ipaddr !== "string" || !l.ipaddr)) throw new Error("DHCP 租约响应无效")
  return j.dhcp_leases.map((l: any): WrtLease => ({ host: String(l.hostname ?? ""), ip: String(l.ipaddr ?? ""), mac: String(l.macaddr ?? ""), expires: num(l.expires) }))
}

export type WrtPanel = "overview" | "routes" | "system" | "startup" | "mounts" | "wireless"
export interface WrtPanelRow { title: string; value: string }
export async function loadWrtPanel(c:Controller, panel:WrtPanel):Promise<WrtPanelRow[]> {
  if(c.kind!=="openwrt")throw new Error("仅支持 OpenWrt")
  const rows:WrtPanelRow[]=[]
  const invalid=()=>new Error("路由器未提供有效数据，请检查接口与权限")
  function add(title:string,value:unknown){
    if((typeof value==="string"&&value.trim())||Number.isFinite(value))rows.push({title,value:String(value).trim()})
  }
  function checkSkipped(skipped:number){
    if(!skipped)return
    if(!rows.length)throw invalid()
    add("数据不完整",`有 ${skipped} 条记录无法解析`)
  }
  if(panel==="overview"){
    const [board,info]=await ubusBatch(c,[["system","board"],["system","info"]])
    add("主机名",board?.hostname);add("型号",board?.model);add("架构",board?.system)
    add("目标平台",board?.release?.target);add("固件版本",board?.release?.description);add("内核版本",board?.kernel)
    if(Number.isFinite(info?.uptime)&&info.uptime>=0)add("已运行时长",fmtUptime(info.uptime,true))
    if(Array.isArray(info?.load)&&info.load.length===3&&info.load.every(Number.isFinite))add("平均负载",info.load.map((x:number)=>(x/65536).toFixed(2)).join(" / "))
    const mem=info?.memory
    if(Number.isFinite(mem?.total)&&mem.total>0)add("内存总量",fmtBytes(mem.total))
    if(Number.isFinite(mem?.available)&&mem.available>=0)add("可用内存",fmtBytes(mem.available))
    if(!rows.length)throw invalid()
  }else if(panel==="routes"){
    const data=await ubus(c,"network.interface","dump")
    if(!Array.isArray(data.interface))throw invalid()
    let skipped=0
    for(const iface of data.interface){
      if(!Array.isArray(iface?.route)){
        if(iface?.up!==false || iface.route!==undefined)skipped++
        continue
      }
      for(const route of iface.route){
        if(typeof route?.target!=="string"||!route.target.trim()){skipped++;continue}
        const prefix=Number.isInteger(route.mask)?`/${route.mask}`:""
        const detail=[iface.interface,route.nexthop,Number.isFinite(route.metric)?`跃点 ${route.metric}`:""].filter(Boolean).join(" · ")
        add(route.target+prefix,detail||"—")
      }
    }
    checkSkipped(skipped)
  }else if(panel==="system"){
    const data=await ubus(c,"uci","get",{config:"system",type:"system"})
    const system=Object.values(data.values??{}).find((v:any)=>v?.[".type"]==="system") as Record<string,unknown>|undefined
    if(!system)throw invalid()
    add("主机名",system.hostname);add("时区",system.zonename);add("时区规则",system.timezone)
    add("语言",system.language);add("日志级别",system.conloglevel);add("日志协议",system.log_proto)
    if(!rows.length)throw invalid()
  }else if(panel==="startup"){
    const data=await ubus(c,"rc","list")
    const services=Object.entries(data).filter(([,v]:[string,any])=>typeof v?.enabled==="boolean"||typeof v?.running==="boolean")
    services.sort(([a],[b])=>a.localeCompare(b))
    for(const [name,state] of services){
      const service=state as {enabled?:boolean;running?:boolean}
      add(name,[typeof service.enabled==="boolean"?(service.enabled?"开机启动":"不开机启动"):"",typeof service.running==="boolean"?(service.running?"运行中":"未运行"):""].filter(Boolean).join(" · "))
    }
    if(!rows.length&&Object.keys(data).length)throw invalid()
  }else if(panel==="mounts"){
    const data=await ubus(c,"luci","getMountPoints")
    if(!Array.isArray(data.result))throw invalid()
    let skipped=0
    for(const mount of data.result){
      if(typeof mount?.mount!=="string"||!mount.mount.trim()){skipped++;continue}
      const size=Number.isFinite(mount.size)&&mount.size>0?`总计 ${fmtBytes(mount.size)}`:""
      const free=Number.isFinite(mount.avail)&&mount.avail>=0?`可用 ${fmtBytes(mount.avail)}`:""
      add(mount.mount,[mount.device,size,free].filter(Boolean).join(" · ")||"—")
    }
    checkSkipped(skipped)
  }else if(panel==="wireless"){
    const data=await ubus(c,"network.wireless","status")
    for(const [name,value] of Object.entries(data)){
      const radio=value as {up?:boolean;config?:{band?:string;channel?:string|number};interfaces?:{config?:{ssid?:string}}[]}
      if(typeof radio?.up!=="boolean")continue
      const channel=radio.config?.channel
      const names=Array.isArray(radio.interfaces)?radio.interfaces.map(x=>x?.config?.ssid).filter(x=>typeof x==="string").join("、"):""
      add(name,[radio.up?"已启用":"未启用",radio.config?.band,channel?`信道 ${channel}`:"",names].filter(Boolean).join(" · "))
    }
    if(!rows.length&&Object.keys(data).length)throw invalid()
  }else throw invalid()
  return rows
}

function discoveryPort(raw:unknown) {
  const text=String(raw??"").trim()
  return /^\d+$/.test(text) ? Number(text) : NaN
}
const UCI: Record<Plugin, { config: string; section: string; port: (v: any) => number; secret: string }> = {
  openclash: { config: "openclash", section: "config", port: v => discoveryPort(v.cn_port), secret: "dashboard_password" },
  nikki: { config: "nikki", section: "mixin", port: v => discoveryPort(String(v.api_listen ?? "").split(":").pop()), secret: "api_secret" },
  mihomo: { config: "mihomo", section: "mixin", port: v => discoveryPort(String(v.api_listen ?? "").split(":").pop()), secret: "api_secret" },
}
function clashResolveKey(c: Controller): string {
  return `${c.id}|${controllerEpoch[c.id] ?? 0}|${overviewSource(c)}|${c.plugin ?? "openclash"}|${c.auto !== false}|${c.cport ?? 9090}|${!!c.chttps}|${getClashSecret(c.id)}`
}
const resolvePending: Record<string, Promise<Controller> | undefined> = {}
export async function resolveClash(c: Controller): Promise<Controller> {
  assertControllerEndpointCurrent(c)
  const rKey = clashResolveKey(c)
  if (resolvePending[rKey]) return resolvePending[rKey]!
  const p = resolveClashOnce(c, rKey).catch(e => { recordEvent(c.auto !== false ? "discovery" : "manual", false); throw e })
  resolvePending[rKey] = p
  try { return await p } finally { if (resolvePending[rKey] === p) delete resolvePending[rKey] }
}
async function resolveClashOnce(c: Controller, rKey: string): Promise<Controller> {
  const epoch = controllerEpoch[c.id] ?? 0
  const hit = clashCache[c.id]
  if (hit && hit.key === rKey && Date.now() - hit.at < 60000 && hit.c) return hit.c
  const host = cleanHost(c.host ?? c.url)
  let port = c.cport ?? 9090, secret = getClashSecret(c.id)
  if (c.auto !== false) {
    const u = UCI[c.plugin ?? "openclash"]
    let v: any
    try { v = (await ubus(c, "uci", "get", { config: u.config, section: u.section })).values } catch (e: any) {
      throw new Error("自动获取配置失败：" + String(e?.message ?? e) + "（可关闭“自动获取配置”手动填写端口和密钥）")
    }
    if (!v) throw new Error("未找到 " + u.config + " 的配置，请确认插件类型是否选对")
    const p = u.port(v)
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error("没有从插件配置里读到控制器端口")
    port = p; secret = String(v[u.secret] ?? "")
  }
  if ((controllerEpoch[c.id] ?? 0) !== epoch || clashResolveKey(c) !== rKey) throw new Error("控制器配置已改变，请重试")
  assertControllerEndpointCurrent(c)
  const id = c.id + "~clash"
  Keychain.set("neko_secret_" + id, secret)
  const cc: Controller = { id, name: c.name, kind: "clash", url: `${c.chttps ? "https" : "http"}://${formatUrlHost(host)}:${port}` }
  resolvedClashMeta.set(cc, { parent: c, key: rKey, url: cc.url, secret })
  recordEvent(c.auto !== false ? "discovery" : "manual", true)
  clashCache[c.id] = { key: rKey, at: Date.now(), c: cc }
  return cc
}
async function cc(c: Controller): Promise<Controller> { return c.kind === "clash" ? c : resolveClash(c) }

export async function loadOverview(c: Controller): Promise<Overview> {
  const check=sourceGuard(c),source=overviewSource(c),epoch=samplingEpoch[source]
  const fresh=()=>c.kind!=="openwrt"||epoch===samplingEpoch[source]
  try {
    let o:Overview
    if(c.kind==="openwrt"){
      const key=source
      if(overviewAbort[key]?.signal.aborted){
        await overviewPending[key]?.catch(()=>{})
        check()
        if(!fresh())throw changedSource()
      }
      if(!overviewPending[key]){
        const abort=new AbortController(),pending=wrtOverview(c,abort.signal,key)
        overviewAbort[key]=abort;overviewPending[key]=pending
        void pending.finally(()=>{if(overviewPending[key]===pending){delete overviewPending[key];delete overviewAbort[key]}}).catch(()=>{})
      }
      o=await overviewPending[key]!
    }else o=await loadClashOverview(c)
    check()
    if(fresh())controllerHealth[c.id] = true
    return o
  } catch (e) { check(); if(fresh())controllerHealth[c.id] = false; throw e }
}
// Compare request order, not wall time: a PATCH acknowledged while a GET was
// pending wins over that read. /configs also feeds the separate mode cache.
const configRevisions = new Map<string,{snapshot:number;mode:number}>()
let configSerial = 0
function configRevision(c:Controller) {
  const key=clashStateKey(c)
  let revision=configRevisions.get(key)
  if(!revision){
    if(configRevisions.size>=32)configRevisions.delete(configRevisions.keys().next().value!)
    configRevisions.set(key,revision={snapshot:0,mode:0})
  }
  return revision
}
function configRead(c:Controller) {
  const revision=configRevision(c), order=++configSerial
  return (cfg:ClashConfig, includeSnapshot:boolean) => {
    if(configRevision(c)!==revision)return
    if(order>revision.mode && cfg.mode){revision.mode=order;observeMode(c,cfg.mode)}
    if(includeSnapshot && order>revision.snapshot){revision.snapshot=order;rememberKernelConfig(c,cfg)}
  }
}
const observedModes=new Map<string,{mode:string;at:number}>()
export function lastControllerMode(c:Controller):string|null {const x=observedModes.get(clashStateKey(c));return x&&Date.now()-x.at<60000?x.mode:null}
function observeMode(c:Controller,mode:unknown){if(typeof mode!=="string"||!mode)return;if(observedModes.size>30)observedModes.clear();observedModes.set(clashStateKey(c),{mode,at:Date.now()})}
export async function loadClashOverview(c0: Controller): Promise<Overview> {
  const publish = configRead(c0), c = await cc(c0)
  {
    const [ver, cfg, conns] = await Promise.all([
      http(c, "/version").catch(() => ({})), http(c, "/configs"), http(c, "/connections"),
    ])
    publish(cfg,false)
    return {
      version: String(ver.version ?? ""), mode: String(cfg.mode ?? ""), traffic: { up: 0, down: 0 },
      mem: typeof conns.memory === "number" ? conns.memory : undefined,
      upTotal: num(conns.uploadTotal), downTotal: num(conns.downloadTotal), connCount: (conns.connections ?? []).length,
    }
  }
}

export const CLASH_MODES = [["rule", "规则"], ["global", "全局"], ["direct", "直连"]]
export async function setMode(c: Controller, mode: string) { await patchConfig(c, { mode }) }

export type TimedGroup = Group & { delayTimes?: Record<string,number> }
export async function loadGroups(c0: Controller, options: { includeGlobal?: boolean } = {}): Promise<TimedGroup[]> {
  const c = await cc(c0)
  {
    const [j, pj] = await Promise.all([http(c, "/proxies"), fetchProvidersRaw(c, "proxies").catch(() => ({}))])
    if (!isRecord(j.proxies) || Object.values<any>(j.proxies).some(x => !isRecord(x) || (x.all != null && (!Array.isArray(x.all) || x.all.some((n:any)=>typeof n!=="string"))))) throw new ControllerHTTPError("代理组响应无效")
    const all: Record<string, any> = j.proxies, nodes: Record<string, any> = Object.create(null)
    // Select the metadata and the route from the same provider. A bare name
    // is not an identity when several independent subscriptions export it.
    const providers = new Map<string,Map<string,any>>(), testable = new Set<string>()
    const providerNames: Record<string,string> = Object.create(null)
    for (const [source, provider] of Object.entries<any>(pj.providers ?? {})) {
      if (source !== "default" && provider.vehicleType !== "Compatible") testable.add(source)
      for (const node of provider.proxies ?? []) if (typeof node?.name === "string") {
        let entries = providers.get(node.name)
        if (!entries) providers.set(node.name,entries=new Map())
        entries.set(source,node)
      }
    }
    for (const name of new Set([...Object.keys(all),...providers.keys()])) {
      const global = Object.prototype.hasOwnProperty.call(all,name) ? all[name] : undefined
      const entries = providers.get(name), declared = global?.["provider-name"]
      const source = typeof declared === "string" && declared ? declared : entries?.size === 1 ? entries.keys().next().value : undefined
      // With conflicting exports use only the global lookup, if any; never
      // synthesize one provider's target from another provider's history.
      if (source && testable.has(source)) providerNames[name] = source
      const local = source ? entries?.get(source) : undefined
      if (global || local) nodes[name] = global && local ? { ...local, ...global } : global ?? local
    }
    function targetOf(name: string): ProxyTestTarget {
      const seen = new Set<string>()
      let current = name, node = nodes[current]
      while (node?.now && node.now !== current && !seen.has(current)) {
        seen.add(current)
        if (!nodes[node.now]) break
        current = String(node.now); node = nodes[current]
      }
      const provider = providerNames[current]
      return { name: current, ...(provider ? { provider } : {}), ...(typeof node?.type === "string" ? { type: node.type } : {}) }
    }
    const order: string[] = all.GLOBAL?.all ?? Object.keys(all)
    const ordered = new Set(order)
    const names = [...order.filter(n => all[n]?.all), ...Object.keys(all).filter(n => all[n]?.all && !ordered.has(n))]
    const prefs = getPreferences()
    function lastDelay(node: any): {delay:number; at:number} | undefined {
      const h = node?.history, last = h?.length ? h[h.length - 1] : undefined
      const main = Number.isFinite(last?.delay) && last.delay >= 0 ? {delay:last.delay,at:typeof last.time === "string" ? Date.parse(last.time) || 0 : 0} : undefined
      if (main && !main.at && main.delay > 0) return main
      let best: {delay:number; at:number} | undefined
      for (const st of Object.values<any>(node?.extra ?? {})) {
        const eh = st?.history, sample = eh?.length ? eh[eh.length - 1] : undefined
        if (!Number.isFinite(sample?.delay) || sample.delay < 0) continue
        const at = Date.parse(sample.time) || 0
        if (!best || at > best.at) best = {at, delay:num(sample.delay)}
      }
      if (main?.at && main.at >= (best?.at ?? 0)) return main
      return best ?? main
    }
    function delayOf(name: string, seen = new Set<string>()): ReturnType<typeof lastDelay> {
      if (seen.has(name)) return undefined
      seen.add(name)
      const node = nodes[name]
      if (prefs.nestedDelay && node?.all && node?.now) return delayOf(node.now, seen)
      return lastDelay(node)
    }
    const visible = names.filter(n => (n !== "GLOBAL" || prefs.showGlobal || options.includeGlobal === true) && (prefs.showHidden || !all[n]?.hidden))
    function protocolOf(name: string, seen = new Set<string>()): string | undefined {
      if (seen.has(name)) return undefined
      seen.add(name)
      const node = nodes[name]
      if (node?.all && node?.now) return protocolOf(String(node.now), seen) ?? (typeof node.type === "string" ? node.type : undefined)
      return typeof node?.type === "string" ? node.type : undefined
    }
    // Request-local, top-level results only: shared members need one traversal,
    // while recursive cycle detection keeps its original per-start semantics.
    const members = new Map<string, { delay: ReturnType<typeof lastDelay>; type: string; target: ProxyTestTarget }>()
    return visible.map(n => {
      const g = all[n], delayTimes: Record<string,number> = Object.create(null)
      const delays: Record<string, number> = Object.create(null), types: Record<string, string> = Object.create(null), testTargets: Record<string, ProxyTestTarget> = Object.create(null)
      for (const m of g.all as string[]) {
        let member = members.get(m)
        if (!member) { member = { delay: delayOf(m), type: protocolOf(m) || (nodes[m] ? "无type字段" : "无节点信息"), target: targetOf(m) }; members.set(m, member) }
        if (member.delay) {
          delays[m] = member.delay.delay
          if (member.delay.at) delayTimes[m] = member.delay.at
        }
        types[m] = member.type; testTargets[m] = { ...member.target }
      }
      return { name: n, type: String(g.type ?? ""), now: String(g.now ?? ""), all: g.all, delays, delayTimes, types, testTargets, hidden: !!g.hidden, icon: typeof g.icon === "string" ? g.icon : undefined, testUrl: typeof g.testUrl === "string" && /^https?:\/\/[^\s]+$/i.test(g.testUrl) ? g.testUrl : undefined }
    })
  }
}
// A multi-request operation must not follow rediscovery to a different kernel.
// Keep the original handle (including its WeakMap credentials) for every step.
export async function pinDashboardKernel(source: Controller) {
  const check = sourceGuard(source), auth = controllerAuthTag(source)
  const controller = await cc(source)
  check()
  const meta = resolvedClashMeta.get(controller)
  function current() {
    try {
      check()
      if (auth !== controllerAuthTag(source)) return false
      if (!meta) return true
      const hit = clashCache[meta.parent.id]
      if (!hit?.c || hit.key !== meta.key || hit.c.url !== controller.url || resolvedClashMeta.get(hit.c)?.secret !== meta.secret) return false
      const age = Date.now() - hit.at
      return meta.parent.auto === false || (age >= 0 && age < 60000)
    } catch { return false }
  }
  async function verify() {
    if (current()) return true
    // An expired discovery can be renewed, but never silently retarget a write.
    try {
      check()
      if (!meta || auth !== controllerAuthTag(source)) return false
      await resolveClash(meta.parent)
      return current()
    } catch { return false }
  }
  return { controller, current, verify }
}

// loadConnections normalizes the chain to outer group -> ... -> actual leaf.
// An old route must be a complete suffix, never a bare node name or substring.
function selectedRoute(proxies: Record<string,any>, group: string): string[] | undefined {
  const route = [group], seen = new Set(route)
  let node = proxies[group]
  while (Array.isArray(node?.all)) {
    const next = node.now
    if (typeof next !== "string" || !next || node.all.indexOf(next) < 0 || node.all.indexOf(next) !== node.all.lastIndexOf(next) || seen.has(next)) return undefined
    seen.add(next); route.push(next)
    node = Object.prototype.hasOwnProperty.call(proxies,next) ? proxies[next] : undefined
  }
  return route.length > 1 ? route : undefined
}
function oldRouteConnections(xs: Conn[], route: string[]) {
  const found = new Map<string,Conn>(), seen = new Set<string>()
  for (const x of xs) {
    if (seen.has(x.id)) { found.delete(x.id); continue }
    seen.add(x.id)
    const chain = x.chains ?? [], start = chain.length - route.length
    if (start >= 0 && new Set(chain).size === chain.length && route.every((hop,i) => chain[start+i] === hop)) found.set(x.id,x)
  }
  return found
}
export class ProxySwitchedDisconnectError extends Error {}
const pendingProxyCleanup = new Map<string,object>()
export async function selectProxy(c0: Controller, group: string, name: string, expected?: string, interactive = false, expectedType?: string) {
  const cleanupKey = JSON.stringify([c0.id,group])
  pendingProxyCleanup.delete(cleanupKey)
  const disconnect = getPreferences().disconnectOnSwitch, pin = await pinDashboardKernel(c0), c = pin.controller
  const permitted = () => disconnect && getPreferences().disconnectOnSwitch && pin.current()
  let before: Conn[] | undefined, route: string[] | undefined
  if (permitted()) before = await loadConnections(c).catch(() => undefined)
  if (disconnect || expected !== undefined) {
    const {proxies} = await http(c, "/proxies")
    const g = isRecord(proxies) && Object.prototype.hasOwnProperty.call(proxies,group) ? proxies[group] : undefined
    if (!Array.isArray(g?.all) || (expectedType !== undefined && g.type !== expectedType) || !g.all.includes(name) || typeof g.now !== "string" || !g.now) throw new ControllerHTTPError("策略组已变化，请刷新后重试")
    if (g.now === name) {
      if (!pin.current()) throw changedSource()
      return
    }
    if (expected !== undefined && expected !== g.now) throw new ControllerHTTPError("当前节点已变化，请刷新后重试")
    route = selectedRoute(proxies,group)
  }
  if (!await pin.verify() || !pin.current()) throw changedSource()
  await http(c, "/proxies/" + pathSegment(group), { method: "PUT", body: { name } })
  if (!disconnect || !getPreferences().disconnectOnSwitch) {
    if (interactive) {
      const g = await http(c, "/proxies/" + pathSegment(group))
      if (!pin.current() || g.name !== group || g.now !== name || !Array.isArray(g.all) || !g.all.includes(name)) throw new ControllerHTTPError("未确认新节点")
    }
    return
  }
  // Acknowledgement alone does not establish a switch. Never fall back to DELETE /connections.
  if (!await pin.verify() || !permitted()) throw new ProxySwitchedDisconnectError("切换已提交，来源变化，未自动断开连接")
  const after = await http(c,"/proxies").catch(() => undefined)
  const next = isRecord(after?.proxies) ? selectedRoute(after.proxies,group) : undefined
  if (!pin.current() || !next || next[1] !== name) throw new ProxySwitchedDisconnectError("切换已提交，但未核实新节点，未自动断开连接")
  const token = {}
  const canClose = () => pendingProxyCleanup.get(cleanupKey) === token && permitted()
  const cleanup = async () => {
    if (!before || !route) throw new ProxySwitchedDisconnectError("代理已切换，但无法确认旧链路，未自动断开连接")
    if (route[route.length-1] === next[next.length-1]) return
    const old = oldRouteConnections(before,route)
    if (!old.size || !canClose()) return
    const latest = await loadConnections(c).catch(() => undefined)
    if (!canClose()) return
    if (!latest) throw new ProxySwitchedDisconnectError("代理已切换，但无法核对旧连接，未自动断开连接")
    const ids:string[] = []
    for (const [id,x] of oldRouteConnections(latest,route)) {
      const prev = old.get(id)
      if (prev && prev.start === x.start && prev.src === x.src && prev.dst === x.dst && prev.host === x.host && prev.network === x.network &&
          JSON.stringify(prev.chains) === JSON.stringify(x.chains)) ids.push(id)
    }
    if (!canClose()) return
    const result = await disconnectById(c,ids,canClose)
    if (!canClose()) return
    if (result.failed || result.attempted < ids.length) throw new ProxySwitchedDisconnectError("代理已切换，但部分旧连接未能断开，请手动检查连接")
  }
  pendingProxyCleanup.set(cleanupKey,token)
  const task = cleanup().finally(()=>{
    if (pendingProxyCleanup.get(cleanupKey) === token) pendingProxyCleanup.delete(cleanupKey)
  })
  if (interactive) return { cleanup: task }
  await task
  return
}

// Only share requests still in flight. Completed measurements are never reused as a new test.
type DelayJob = { promise:Promise<any>; interested:Set<()=>boolean> }
const pendingDelayRequests = new Map<string, DelayJob>()
const manualDelay = () => true
function needed(subscribers:Set<()=>boolean>) {
  for (const current of subscribers) if (current()) return true
  return false
}
const delayQueue: Array<() => void> = []
let activeDelayRequests = 0
function pumpDelayQueue() {
  while (activeDelayRequests < 5 && delayQueue.length) { activeDelayRequests++; delayQueue.shift()!() }
}
function scheduleDelay(request: () => Promise<any>): Promise<any> {
  return new Promise((resolve, reject) => {
    delayQueue.push(() => { void request().then(resolve, reject).finally(() => { activeDelayRequests--; pumpDelayQueue() }) })
    pumpDelayQueue()
  })
}
async function delayRequest(c: Controller, path: string, timeout: number, canStart?: () => boolean): Promise<any> {
  const headers = customHeaders(resolvedClashMeta.get(c)?.parent ?? c,"kernel"), secret = resolvedClashMeta.get(c)?.secret ?? getSecret(c.id)
  if (secret) headers["Authorization"] = "Bearer " + secret
  const key = JSON.stringify([c, headers, path, timeout])
  const previous = pendingDelayRequests.get(key), interested = canStart ?? manualDelay
  // A queued request belongs to all live consumers. Manual actions cannot
  // be cancelled by hiding a group, and a retired job is never resurrected.
  if (previous && needed(previous.interested)) {
    previous.interested.add(interested)
    return previous.promise
  }
  const check = sourceGuard(c,true), subscribers = new Set([interested])
  const promise = scheduleDelay(async () => {
    if (!needed(subscribers)) return undefined
    check()
    return http(c, path, { timeout: Math.ceil(timeout / 1000) + 2, headers })
  })
  const job = {promise, interested:subscribers}
  pendingDelayRequests.set(key,job)
  try { return await promise } finally { if (pendingDelayRequests.get(key) === job) pendingDelayRequests.delete(key) }
}
// Global proxies and provider-owned proxies have different lookup tables/routes.
function proxyNodePath(target: ProxyTestTarget): string {
  return target.provider ? `/providers/proxies/${pathSegment(target.provider)}/${pathSegment(target.name)}` : `/proxies/${pathSegment(target.name)}`
}
function proxyNodeDelayPath(target: ProxyTestTarget): string {
  return proxyNodePath(target) + (target.provider ? "/healthcheck" : "/delay")
}
type ProbeFailure = (name:string, message:string) => void
async function probeNodes(c: Controller, names: string[], url: string, timeout: number, targets?: Record<string, ProxyTestTarget>, onProgress?: (name: string, delay: number) => void, canStart?: () => boolean, onFailure?: ProbeFailure): Promise<Record<string, number>> {
  const res: Record<string, number> = Object.create(null)
  await Promise.all([...new Set(names)].map(async n => {
    const target = targets && Object.prototype.hasOwnProperty.call(targets,n) ? targets[n] : { name: n }
    if (["reject", "rejectdrop", "reject-drop", "block"].includes(target.type?.toLowerCase() ?? "")) return
    let d: number
    try {
      const route = proxyNodeDelayPath(target)
      const j = await delayRequest(c, `${route}?url=${enc(url)}&timeout=${timeout}`, timeout, canStart)
      if (j === undefined) return // no live consumer when dequeued
      if (!Number.isFinite(j.delay) || j.delay < 0) throw new ControllerHTTPError("内核未返回有效延迟")
      d = j.delay
    } catch (e) {
      // A kernel timeout is a measurement. Rejected access, malformed replies and
      // transport failures are not evidence about the node and must not hide it.
      if (canStart && !canStart() || (e as any)?.name === "AbortError") return
      if (e instanceof ControllerHTTPError && /HTTP 504\b/.test(e.message)) d = 0
      else { try { onFailure?.(n,proxyNodeError(e)) } catch {} return }
    }
    if (canStart && !canStart()) return
    res[n] = d
    try { onProgress?.(n, d) } catch {}
  }))
  return res
}
// Explicit single-node actions retain failures instead of turning them into 0ms.
export interface ProxyNodeDetail {
  type?: string; udp?: boolean; xudp?: boolean; tfo?: boolean; mptcp?: boolean; alive?: boolean
  history: { time?: string; delay: number }[]
}
export function proxyNodeError(error: unknown): string {
  return error instanceof ControllerHTTPError ? error.message : "请求失败：请检查网络、认证及内核支持"
}
export async function loadProxyNode(c0: Controller, name: string, target: ProxyTestTarget = { name }): Promise<ProxyNodeDetail> {
  const c = await cc(c0), j = await http(c, proxyNodePath(target))
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new ControllerHTTPError("代理详情响应无效")
  const detail: ProxyNodeDetail = { history: [] }
  if (typeof j.type === "string") detail.type = j.type
  for (const key of ["udp", "xudp", "tfo", "mptcp", "alive"] as const) if (typeof j[key] === "boolean") detail[key] = j[key]
  if (Array.isArray(j.history)) for (const h of j.history.slice(-10)) {
    if (!h || typeof h.delay !== "number" || !Number.isFinite(h.delay) || h.delay < 0) continue
    const time = typeof h.time === "string" ? Date.parse(h.time) : NaN
    detail.history.push({ delay: h.delay, ...(Number.isFinite(time) ? { time: new Date(time).toISOString() } : {}) })
  }
  return detail
}
export async function testProxyNode(c0: Controller, name: string, target: ProxyTestTarget = { name }): Promise<number> {
  const c = await cc(c0), prefs = getPreferences(), timeout = prefs.testTimeout
  const j = await delayRequest(c, `${proxyNodeDelayPath(target)}?url=${enc(prefs.testURL)}&timeout=${timeout}`, timeout)
  if (typeof j?.delay !== "number" || !Number.isFinite(j.delay) || j.delay <= 0) throw new ControllerHTTPError("延迟测试失败：内核未返回有效延迟")
  return j.delay
}
export async function testGroup(c0: Controller, g: Group, onProgress?: (name: string, delay: number) => void, canStart?: () => boolean, onFailure?: ProbeFailure): Promise<Record<string, number>> {
  const c = await cc(c0)
  const prefs = getPreferences(), testURL = prefs.testURL, timeout = prefs.testTimeout
  const names = [...new Set(g.now && g.all.includes(g.now) ? [g.now, ...g.all] : g.all)]
  const res = await probeNodes(c, names, testURL, timeout, g.testTargets, onProgress, canStart, onFailure)
  recordEvent("test", Object.values(res).some(v => v > 0))
  return res
}

export function joinHostPort(ip: unknown, port: unknown): string {
  const h = String(ip ?? ""), p = String(port ?? "")
  if (!p) return h
  return h.includes(":") && !h.startsWith("[") ? `[${h}]:${p}` : `${h}:${p}`
}
export interface ExitInfo {
  ip:string; location:string; countryCode:string; isp:string; org:string; asn:string
  point?:{latitude:number;longitude:number;radius:number}
}
export function validExitAddress(ip:string) {
  if(!ip.includes(":"))return ip.split(".").length===4&&ip.split(".").every(v=>/^(0|[1-9]\d{0,2})$/.test(v)&&Number(v)<=255)
  const blocks=ip.split(":"),compressed=ip.includes("::")
  return /^[a-f0-9:]+$/i.test(ip)&&!ip.includes(":::")&&ip.split("::").length<=2&&blocks.every(v=>v.length<=4)&&
    (!ip.startsWith(":")||ip.startsWith("::"))&&(!ip.endsWith(":")||ip.endsWith("::"))&&
    (compressed?blocks.filter(Boolean).length<8:blocks.length===8&&blocks.every(Boolean))
}
// Keep syntax checks separate: masking must also recognize private and example addresses.
export function publicExitAddress(ip:string):string {
  if(!validExitAddress(ip))return ""
  if(ip.includes(":")){
    const [a,b]=ip.split(":",2).map(v=>parseInt(v||"0",16))
    // Global unicast only; exclude special-purpose, documentation and 6to4 prefixes.
    if(a<0x2000||a>=0x4000||a===0x2002||a===0x2001&&(b<0x200||b===0xdb8)||a===0x3fff&&b<0x1000)return ""
    return ip
  }
  const [a,b,c,d]=ip.split(".").map(Number)
  if(!a||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===100&&b>=64&&b<=127)return ""
  if(a===192&&(b===168||b===0&&(c===2||c===0&&d!==9&&d!==10)||b===88&&c===99))return ""
  if(a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113)return ""
  return ip
}
export async function checkPhoneExit(signal:AbortController["signal"]):Promise<ExitInfo> {
  const response=await fetch("https://ipwho.is/",{headers:{},signal,timeout:10,handleRedirect:async()=>null})
  if(!response.ok)throw new Error("出口检测失败")
  const data=JSON.parse(await response.text())
  const field=(v:unknown)=>typeof v==="string"?v.trim().slice(0,120):""
  const ip=field(data?.ip)
  if(data?.success!==true||!publicExitAddress(ip))throw new Error("未获得有效的公网地址")
  const location=Array.from(new Set([data.country,data.region,data.city].map(field).filter(Boolean))).join(" · ")
  const {latitude,longitude}=data,asn=data.connection?.asn,org=field(data.connection?.org)
  const point=Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180&&(latitude!==0||longitude!==0)
    ?{latitude,longitude,radius:field(data.city)?3500:field(data.region)?12000:25000}:undefined
  return {ip,location,countryCode:field(data.country_code).toUpperCase(),isp:field(data.connection?.isp)||org,org,asn:Number.isSafeInteger(asn)&&asn>0?`AS${asn}`:"",point}
}

export async function openCoreLogs(owner:Controller,signal:AbortController["signal"]):Promise<any> {
  const key=overviewSource(owner),c=await cc(owner)
  if(signal.aborted||key!==overviewSource(owner))throw new Error("读取已取消")
  assertControllerEndpointCurrent(c)
  const meta=resolvedClashMeta.get(c),secret=meta?meta.secret:getSecret(c.id),headers:Record<string,string>=customHeaders(owner,"kernel")
  if(secret)headers.Authorization="Bearer "+secret
  const response=await fetch(c.url+"/logs?level=debug",{method:"GET",headers,signal,timeout:300,allowInsecureRequest:true,handleRedirect:async()=>null})
  if(!response.ok||signal.aborted||!response.body?.getReader){
    try{await response.body?.cancel()}catch{}
    throw new Error("日志流不可用")
  }
  return response
}

export async function loadConnections(c0: Controller, signal?: AbortController["signal"]): Promise<Conn[]> {
  const c = await cc(c0)
  if (signal?.aborted) throw new Error("Connection read cancelled")
  if (c.kind === "clash") {
    const j = await http(c, "/connections", { signal })
    // Only an actual connections array (or Mihomo's null) is a real sample.
    if (!j || typeof j !== "object" || !("connections" in j) || (j.connections !== null && !Array.isArray(j.connections))) throw new ControllerHTTPError("连接响应无效")
    return (j.connections ?? []).map((x: any): Conn => {
      if (typeof x?.id !== "string" || !x.id || (x.chains != null && (!Array.isArray(x.chains) || x.chains.some((hop:unknown)=>typeof hop!=="string")))) throw new ControllerHTTPError("连接响应无效")
      const m = x.metadata ?? {}
      return {
        info: connectionInfo(m), sourceIP: String(m.sourceIP ?? ""), inboundType: String(m.type ?? ""), chains: (x.chains ?? []).slice().reverse(),
        id: String(x.id), host: String(m.host || m.destinationIP || "-"), src: joinHostPort(m.sourceIP, m.sourcePort),
        dst: joinHostPort(m.destinationIP, m.destinationPort), network: String(m.network ?? "").toUpperCase(),
        rule: [x.rule, x.rulePayload].filter(Boolean).join(" · "), ruleType: String(x.rule ?? ""), rulePayload: String(x.rulePayload ?? ""), chain: (x.chains ?? []).slice().reverse().join(" → "),
        up: num(x.upload), down: num(x.download), start: Date.parse(x.start) || 0,
      }
    })
  }
  return []
}

// Read-only point-in-time view; does not publish to ConnectionHistory or sampling owners.
export interface ProxyNodeConnections {
  name: string; at: number; connections: Conn[]; upload: number; download: number
}
export async function loadProxyNodeConnections(c: Controller, name: string): Promise<ProxyNodeConnections> {
  const connections = (await loadConnections(c)).filter(x => x.chains?.includes(name))
  return { name, at: Date.now(), connections,
    upload: connections.reduce((sum,x) => sum+x.up,0), download: connections.reduce((sum,x) => sum+x.down,0) }
}
export async function closeConnection(c: Controller, id: string) { await http(await cc(c), "/connections/" + pathSegment(id), { method: "DELETE" }) }
export async function closeAllConnections(c: Controller) {
  await http(await cc(c), "/connections", { method: "DELETE" })
}

export async function loadRules(c0: Controller): Promise<Rule[]> {
  const c = await cc(c0)
  {
    const j = await http(c, "/rules")
    if (!Array.isArray(j.rules)) throw new ControllerHTTPError("规则响应无效")
    return j.rules.map((r: any) => {
      if (typeof r?.type !== "string" || !r.type) throw new ControllerHTTPError("规则响应无效")
      const rule: Rule = { type: String(r.type), payload: String(r.payload ?? ""), proxy: String(r.proxy ?? "") }
      const count=r.extra?.hitCount,at=typeof r.extra?.hitAt==="string"?Date.parse(r.extra.hitAt):NaN
      if(Number.isSafeInteger(count)&&count>=0)rule.hitCount=count
      if(Number.isFinite(at)&&at>0&&count!==0)rule.hitAt=at
      // Only a complete (integer index + boolean extra.disabled) pair means the kernel supports toggling.
      if (Number.isInteger(r.index) && typeof r.extra?.disabled === "boolean") { rule.index = r.index; rule.disabled = r.extra.disabled }
      return rule
    })
  }
}
export function ruleToggleSupported(r: Rule): boolean { return Number.isInteger(r.index) && typeof r.disabled === "boolean" }
// Mihomo PATCH /rules/disable: JSON object, key = rule index, value = disabled. Runtime state only (not persisted).
export async function setRuleDisabled(c: Controller, index: number, disabled: boolean) {
  await http(c.kind === "clash" ? c : await cc(c), "/rules/disable", { method: "PATCH", body: { [String(index)]: disabled } })
}
const INTERRUPT_MAX = 500, INTERRUPT_CONCURRENCY = 5
async function disconnectById(resolved: Controller, ids: string[], permitted: () => boolean) {
  let attempted = 0, failed = 0
  const limit = Math.min(ids.length, INTERRUPT_MAX)
  await Promise.all(Array.from({length:Math.min(INTERRUPT_CONCURRENCY,limit)},async()=>{
    while (attempted < limit && permitted()) {
      const id = ids[attempted++]
      try { await http(resolved, "/connections/" + pathSegment(id), {method:"DELETE"}) }
      catch { failed++ }
    }
  }))
  return { attempted, failed }
}
// Only disconnect exact hits. Keep the work limit visible to the caller, and
// check the user's permission again before each DELETE, not just before GET.
export async function closeRuleConnections(c: Controller, type: string, payload: string, permitted:()=>boolean = ()=>true) {
  const result = {matched:0, attempted:0, failed:0, skipped:0, readFailed:false}
  let xs: Conn[], resolved:Controller
  try { resolved = await cc(c); xs = await loadConnections(resolved) }
  catch { result.readFailed = true; return result }
  const ids:string[] = []
  for (const x of xs) if (x.ruleType === type && (x.rulePayload ?? "") === payload) {
    result.matched++
    if (ids.length < INTERRUPT_MAX) ids.push(x.id)
  }
  Object.assign(result, await disconnectById(resolved,ids,permitted))
  result.skipped = result.matched - result.attempted
  return result
}

export interface ClashConfig { mode?: string; "log-level"?: string; port?: number; "socks-port"?: number; "mixed-port"?: number; "redir-port"?: number; "tproxy-port"?: number; "allow-lan"?: boolean; ipv6?: boolean; "bind-address"?: string; tun?: { enable?: boolean; [key:string]: any } }
// Memory-only, source-scoped copy of the non-sensitive fields shown on the kernel config page.
// The raw /configs object (secret, authentication, ...) is never retained here.
const KERNEL_CONFIG_KEYS = ["port", "socks-port", "mixed-port", "redir-port", "tproxy-port", "allow-lan", "ipv6", "bind-address", "log-level"] as const
const kernelConfigSnapshots = new Map<string, ClashConfig>()
function rememberKernelConfig(c: Controller, cfg: any) {
  if (!cfg || typeof cfg !== "object") return
  const snap: any = {}
  for (const k of KERNEL_CONFIG_KEYS) if (cfg[k] !== undefined && cfg[k] !== null) snap[k] = cfg[k]
  if (typeof cfg.tun?.enable === "boolean" || typeof cfg.tun?.stack === "string") {
    snap.tun = {}
    if (typeof cfg.tun.enable === "boolean") snap.tun.enable = cfg.tun.enable
    if (typeof cfg.tun.stack === "string") snap.tun.stack = cfg.tun.stack
  }
  const key = clashStateKey(c)
  if (!Object.keys(snap).length) { kernelConfigSnapshots.delete(key); return }
  if (kernelConfigSnapshots.size > 30 && !kernelConfigSnapshots.has(key)) kernelConfigSnapshots.clear()
  kernelConfigSnapshots.set(key, snap)
}
export function cachedKernelConfig(c: Controller): ClashConfig | null { const x = kernelConfigSnapshots.get(clashStateKey(c)); return x ? { ...x, ...(x.tun ? { tun: { ...x.tun } } : {}) } : null }
export function forgetKernelConfig(c: Controller) {
  configRevision(c).snapshot=++configSerial
  kernelConfigSnapshots.delete(clashStateKey(c))
}
export async function loadConfig(c: Controller): Promise<ClashConfig> {
  const publish=configRead(c),cfg=await http(await cc(c),"/configs")
  publish(cfg,true)
  return cfg
}
export function validateConfigPatch(patch: Partial<ClashConfig>): Partial<ClashConfig> {
  const out: any = {}
  for (const [k, v] of Object.entries(patch)) {
    if (["port", "socks-port", "mixed-port", "redir-port", "tproxy-port"].includes(k)) {
      if (!Number.isInteger(v) || Number(v) < 0 || Number(v) > 65535) throw new Error("端口须为 0–65535 的整数")
    } else if (k === "allow-lan" || k === "ipv6") { if (typeof v !== "boolean") throw new Error("网络开关无效") }
    else if (k === "bind-address") { if (typeof v !== "string" || !v.trim() || v.length > 253 || /[\s/?#@]/.test(v)) throw new Error("绑定地址无效") }
    else if (k === "tun") { if (!v || typeof v !== "object" || Array.isArray(v) || typeof v.enable !== "boolean" || Object.keys(v).some(key=>key!=="enable")) throw new Error("仅支持修改 TUN 开关") }
    else if (k === "tun.stack") { if (!TUN_STACKS.some(([value]) => value === v)) throw new Error("Tun 堆栈值无效") }
    else if (k === "log-level") { if (!LOG_LEVELS.includes(String(v))) throw new Error("日志级别无效") }
    else if (k === "mode") { if (!CLASH_MODES.some(x => x[0] === v)) throw new Error("模式无效") }
    else throw new Error("不支持修改该配置字段")
    out[k] = v
  }
  if (!Object.keys(out).length) throw new Error("没有待保存的配置")
  return out
}
export async function patchConfig(c: Controller, patch: Partial<ClashConfig>) {
  const { "tun.stack": stack, ...flat } = patch as any
  const flatBody = validateConfigPatch("tun.stack" in (patch as any) ? { ...flat, "tun.stack": stack } : patch)
  const check=sourceGuard(c)
  try {
    let body = flatBody
    if ("tun.stack" in flatBody) {
      const enable = flatBody.tun?.enable ?? (await loadConfig(c)).tun?.enable
      check()
      if (typeof enable !== "boolean") throw new Error("无法确认 TUN 开关状态，未修改堆栈")
      body = { ...flat, tun: { enable, stack } }
    }
    const resolved=await cc(c)
    check()
    await http(resolved, "/configs", { method:"PATCH", body })
    check()
    if(!body.tun)recordEvent("config",true)
    const revision=configRevision(c),known=cachedKernelConfig(c)
    revision.snapshot=++configSerial
    if(body.mode){revision.mode=configSerial;observeMode(c,body.mode)}
    if(body.tun){
      kernelConfigSnapshots.delete(clashStateKey(c))
      return body.tun.enable
    }
    if(known)rememberKernelConfig(c,{...known,...body})
    return undefined
  }
  catch (e) { recordEvent("config", false); throw e }
}
export const LOG_LEVELS = ["silent", "error", "warning", "info", "debug"]
// Canonical PATCH values are lowercase; Mihomo's GET /configs serializes TUNStack
// as "gVisor"/"System"/"Mixed"/"Mips" (constant/tun.go String()), so display
// matching must be case-insensitive while written values stay lowercase.
export const TUN_STACKS: [string, string][] = [["gVisor", "gVisor"], ["system", "System"], ["mixed", "Mixed"], ["mips", "Mips"]]
export function tunStackLabel(value: unknown): string | null {
  if (typeof value !== "string") return null
  const hit = TUN_STACKS.find(([canonical]) => canonical.toLowerCase() === value.toLowerCase())
  return hit ? hit[0] : null
}

export function fmtBytes(n: number): string {
  if (!n || n < 0) return "0 B"
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0, v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`
}
export function fmtUptime(sec: number, detailed = false): string {
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60)
  if (detailed) return `${d}天 ${h}时 ${m}分 ${Math.floor(sec % 60)}秒`
  return d ? `${d}天${h}时` : h ? `${h}时${m}分` : `${m}分`
}

export const fmtSpeed = (n: number) => fmtBytes(n) + "/s"
export function delayColor(ms: number | undefined): string {
  if (ms === undefined) return "secondaryLabel"
  if (ms <= 0) return "systemRed"
  const p = getPreferences()
  return ms < p.delayGreen ? "systemGreen" : ms <= p.delayRed ? "systemOrange" : "systemRed"
}

export interface Quota { used?:number; total?:number; remaining?:number; expire?:string }
function quotaBytes(input:unknown):number|undefined {
  if(typeof input==="number")return Number.isSafeInteger(input)&&input>=0?input:undefined
  if(typeof input!=="string")return undefined
  const m=input.trim().match(/^(\d+(?:\.\d+)?)\s*([KMGTPE]?)(?:i?B)?$/i)
  if(!m)return undefined
  const bytes=Math.round(Number(m[1])*1024**(" KMGTPE".indexOf(m[2].toUpperCase()||" ")))
  return Number.isSafeInteger(bytes)?bytes:undefined
}
function quota(used:number|undefined,total:number|undefined,expire:unknown,available?:number):Quota|undefined {
  if(!total)total=undefined
  const raw=String(expire??"").trim()
  let date:string|undefined
  if(/^\d{10}(?:\d{3})?$/.test(raw)){
    const d=new Date(Number(raw)*(raw.length===10?1000:1))
    if(d.getTime()>0)date=[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-")
  }else if(/^\d{4}-\d{2}-\d{2}(?:[ T].*)?$/.test(raw)&&raw.slice(0,10)>"1970-01-02"){
    const d=new Date(raw.slice(0,10)+"T00:00:00Z")
    if(Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===raw.slice(0,10))date=raw.slice(0,10)
  }
  if(!total&&used===undefined&&!date)return undefined
  const remaining=total===undefined?undefined:available!==undefined&&available<=total?available:used===undefined?undefined:Math.max(0,total-used)
  return {used,total,remaining,expire:date}
}
export function nikkiQuota(s:NikkiSubscription) {
  return quota(quotaBytes(s.used),quotaBytes(s.total),s.expire,quotaBytes(s.available))
}
function providerQuota(info:any) {
  if(!info)return undefined
  const up=quotaBytes(info.Upload),down=quotaBytes(info.Download)
  return quota(up===undefined||down===undefined?undefined:up+down,quotaBytes(info.Total),info.Expire)
}
export interface Provider { quota?:Quota; name: string; type: string; vehicleType: string; count: number | null; updatedAt: string; behavior?: string; format?: string }
export function parseProviders(j: any, kind: "proxies" | "rules"): Provider[] {
  return Object.entries<any>(j?.providers ?? {}).map(([name,p]) => ({ name, type: String(p.type ?? "未提供"), vehicleType: String(p.vehicleType ?? "未提供"),
    count: kind === "proxies" ? (Array.isArray(p.proxies) ? p.proxies.length : null) : (typeof p.ruleCount === "number" ? p.ruleCount : null),
    updatedAt: typeof p.updatedAt === "string" && Date.parse(p.updatedAt)>0 ? p.updatedAt : "", behavior: p.behavior, format: p.format, ...(kind==="proxies"&&p.subscriptionInfo?{quota:providerQuota(p.subscriptionInfo)}:{}) }))
}
const pendingProviders = new Map<string, Promise<any>>()
function providerRequestKey(c: Controller, kind: "proxies" | "rules") {
  const meta = resolvedClashMeta.get(c)
  return JSON.stringify([c.id, c.url, kind, meta?.key, meta?.secret ?? getSecret(c.id), customHeaders(meta?.parent ?? c,"kernel")])
}
async function fetchProvidersRaw(c: Controller, kind: "proxies" | "rules"): Promise<any> {
  const key = providerRequestKey(c,kind)
  const existing = pendingProviders.get(key)
  if (existing) return existing
  const req = http(c, "/providers/" + kind).then(j=>{
    if (!isRecord(j.providers) || Object.values<any>(j.providers).some(p=>!isRecord(p) || (p.proxies != null && !Array.isArray(p.proxies)))) throw new ControllerHTTPError("提供者响应无效")
    return j
  })
  pendingProviders.set(key, req)
  try { return await req } finally { if (pendingProviders.get(key) === req) pendingProviders.delete(key) }
}
export function providerLoadError(error: unknown): string {
  if (error instanceof ControllerHTTPError) {
    if (error.message.includes("404")) return "代理来源读取失败：当前内核不支持代理提供者接口。"
    if (error.message.includes("认证失败")) return "代理来源读取失败：控制器认证失败，请检查密钥。"
    return "代理来源读取失败：" + error.message
  }
  return "代理来源读取超时或网络异常，请稍后重试。"
}
export function providerUpdateError(error: unknown, kind: "proxies" | "rules"): string {
  const target = kind === "proxies" ? "代理来源" : "规则提供者"
  if (error instanceof ControllerHTTPError) {
    if (error.message.includes("认证失败")) return "控制器认证失败，请检查密钥。"
    if (error.message.includes("404")) return `未找到该${target}，或当前内核不支持此接口。`
    const match = error.message.match(/HTTP (\d{3})/)
    if (match) {
      const code = Number(match[1])
      if (code === 502 || code === 503 || code === 504) return `内核返回 HTTP ${code}（上游订阅或规则拉取失败，请检查上游链接与网络）。`
      return `内核返回 HTTP ${code}。`
    }
    return "请求未完成，请检查内核状态。"
  }
  const text = String((error as any)?.message ?? error ?? "")
  if (/timeout|timed out|超时|abort/i.test(text)) return "更新超时，上游订阅或规则下载过慢或网络不可达。"
  return "网络连接失败或上游拉取中断，请稍后重试。"
}
export async function loadProviders(c: Controller, kind: "proxies" | "rules") { return parseProviders(await fetchProvidersRaw(await cc(c), kind), kind) }
const providerWrites = new Map<string,Map<string,Promise<void>>>()
// A batch must also join writes which finish before its workers reach that name.
export function providerUpdatesInFlight(resolved: Controller, kind: "proxies" | "rules") {
  return new Map(providerWrites.get(providerRequestKey(resolved,kind)))
}
export async function updateProvider(c: Controller, kind: "proxies" | "rules", name: string, permitted:()=>boolean = ()=>true) {
  const check = sourceGuard(c), resolved = c.kind === "clash" ? c : await cc(c)
  check()
  if (!permitted()) throw changedSource()
  const key = providerRequestKey(resolved,kind), writes = providerWrites.get(key) ?? new Map<string,Promise<void>>()
  const pending = writes.get(name)
  if (pending) return pending
  const work = http(resolved, "/providers/" + kind + "/" + pathSegment(name), { method: "PUT", timeout: Math.max(getPreferences().requestTimeout, 30) }).then(()=>{})
  writes.set(name,work); providerWrites.set(key,writes)
  try { await work }
  finally {
    writes.delete(name)
    if (!writes.size) providerWrites.delete(key)
    pendingProviders.delete(key) // Even a lost acknowledgement may have changed the provider.
  }
}
function requireNikki(c: Controller) { if (c.kind !== "openwrt" || c.plugin !== "nikki") throw new Error("仅支持 Nikki 的 LuCI RPC；当前来源不是 Nikki") }
export async function nikkiInfo(c: Controller): Promise<{ app: string; core: string }> { requireNikki(c); const j = await ubus(c,"luci.nikki","version"); return { app: String(j.app || "未提供"), core: String(j.core || "未提供") } }
export async function coreVersion(c: Controller) { return String((await http(await cc(c),"/version")).version || "未提供") }
// Official updater uses Prerelease-Alpha for alpha builds, latest release otherwise.
// Unknown/custom builds are deliberately not treated as upgradeable. Public requests
// never use http()/customHeaders(), controller URLs, or controller credentials.
const coreUpdatePending = new Map<string, Promise<boolean | null>>()
export async function checkCoreUpdate(version: string): Promise<boolean | null> {
  if (!/^alpha-[0-9a-f]{7,40}$/.test(version) && !/^v?\d+\.\d+\.\d+$/.test(version)) return null
  const pending = coreUpdatePending.get(version)
  if (pending) return pending
  const request = readCoreUpdate(version).catch(() => null)
  coreUpdatePending.set(version, request)
  try { return await request } finally { if (coreUpdatePending.get(version) === request) coreUpdatePending.delete(version) }
}
async function readCoreUpdate(version: string): Promise<boolean | null> {
  const alpha = version.startsWith("alpha-")
  const response = await fetch(alpha
    ? "https://github.com/MetaCubeX/mihomo/releases/download/Prerelease-Alpha/version.txt"
    : "https://github.com/MetaCubeX/mihomo/releases/latest/download/version.txt",
    { headers: {}, timeout: getPreferences().requestTimeout })
  if (!response.ok) return null
  const latest = (await response.text()).trim()
  if (alpha) {
    if (!/^alpha-[0-9a-f]{7,40}$/.test(latest)) return null
    if (latest === version) return false
    // Different hashes alone do not prove newer: require official commit ancestry.
    const comparison = await fetch(`https://api.github.com/repos/MetaCubeX/mihomo/compare/${version.slice(6)}...${latest.slice(6)}`,
      { headers: { Accept: "application/vnd.github+json" }, timeout: getPreferences().requestTimeout })
    if (!comparison.ok) return null
    const result = JSON.parse(await comparison.text())
    if (result.status === "ahead" && result.ahead_by > 0 && result.behind_by === 0) return true
    if (result.status === "identical" || result.status === "behind") return false
    return null
  }
  return newerStableCore(version,latest)
}
// Only a strict increase of a comparable release proves an upgrade. Hashes,
// custom builds and channel changes have no reliable local ordering.
function newerStableCore(version:string,latest:string):boolean|null {
  const parse = (s: string) => /^v?\d+\.\d+\.\d+$/.test(s) ? s.replace(/^v/, "").split(".").map(Number) : null
  const current = parse(version), target = parse(latest)
  if (!current || !target || [...current, ...target].some(n => !Number.isSafeInteger(n))) return null
  for (let i = 0; i < 3; i++) if (target[i] !== current[i]) return target[i] > current[i]
  return false
}
// Prefer the live core API, with Nikki's local version as a read-only fallback.
// Resolve both results together so a slower missing value cannot overwrite a valid version.
export async function loadRuntimeVersions(c: Controller, onUpdate?: (value:{core:string;app:string;failed:boolean})=>void): Promise<{core:string;app:string;failed:boolean}> {
  const nikki=c.kind==="openwrt"&&c.plugin==="nikki"
  const present=(v:any)=>typeof v==="string"&&v.trim()&&v!=="未提供"?v.trim():null
  let direct:string|null=null,local:{core:string;app:string}|null=null
  const result=()=>({core:present(direct)??present(local?.core)??"未提供",app:nikki?present(local?.app)??"未提供":"不适用",failed:!(present(direct)??present(local?.core))||(nikki&&!present(local?.app))})
  await Promise.all([
    coreVersion(c).then(x=>{direct=x;onUpdate?.(result())}).catch(()=>{}),
    nikki?nikkiInfo(c).then(x=>{local=x;onUpdate?.(result())}).catch(()=>{}):Promise.resolve()
  ])
  return result()
}
// AT_CLKTCK is read from rpcd's auxiliary vector, rather than assuming a kernel HZ.
export function linuxClockTicks(encoded: string): number | null {
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",bytes:number[]=[]
  let acc=0,bits=0
  for(const char of encoded.replace(/\s/g,"")) { if(char==="=")break;const n=alphabet.indexOf(char);if(n<0)return null;acc=(acc<<6)|n;bits+=6;if(bits>=8){bits-=8;bytes.push((acc>>bits)&255);acc&=(1<<bits)-1} }
  const candidates=new Set<number>()
  for(const size of [4,8])for(const little of [true,false]){
    if(!bytes.length||bytes.length%(size*2))continue
    const integer=(at:number)=>{let n=0;for(let i=0;i<size;i++)n=n*256+bytes[at+(little?size-1-i:i)];return n}
    let tick:number|null=null,valid=true,ended=false
    for(let at=0;at<bytes.length;at+=size*2){const type=integer(at),value=integer(at+size);if(type===0){ended=true;break}if(!Number.isSafeInteger(type)||type>255){valid=false;break}if(type===17){if(!Number.isSafeInteger(value)||value<1||value>1000000){valid=false;break}tick=value}}
    if(valid&&ended&&tick!==null)candidates.add(tick)
  }
  return candidates.size===1?[...candidates][0]:null
}
export function linuxProcessSeconds(uptime: string, stat: string, ticks: number, pid: number): number | null {
  const end=stat.lastIndexOf(")"),start=Number(stat.slice(end+2).trim().split(/\s+/)[19]),now=Number(uptime.trim().split(/\s+/)[0])
  if(end<0||!stat.startsWith(pid+" (")||!Number.isFinite(now)||!Number.isSafeInteger(start)||start<0||!Number.isFinite(ticks)||ticks<=0)return null
  const seconds=now-start/ticks
  return seconds>=0?Math.floor(seconds):null
}
// ubus localtime includes the POSIX timezone offset. Refuse DST/unknown zones rather than guess.
export function nikkiServiceSeconds(localtime: unknown, uptime: unknown, timezone: string, mtime: unknown): number | null {
  const zone=timezone.trim().match(/^(?:[A-Za-z]{3,}|<[^>]+>)([+-]?)(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?$/)
  if(!zone||typeof localtime!=="number"||!Number.isFinite(localtime)||typeof uptime!=="number"||!Number.isFinite(uptime)||uptime<0||typeof mtime!=="number"||!Number.isSafeInteger(mtime))return null
  const hours=Number(zone[2]),minutes=Number(zone[3]??0),seconds=Number(zone[4]??0)
  if(hours>24||minutes>59||seconds>59)return null
  const offset=(hours*3600+minutes*60+seconds)*(zone[1]==="-"?-1:1),age=localtime+offset-mtime
  return age>=0&&age<=uptime?Math.floor(age):null
}
export function linuxCoreIdentity(stat:string,pid:number):string|null {
  const end=stat.lastIndexOf(")"),fields=stat.slice(end+2).trim().split(/\s+/)
  if(end<0||!stat.startsWith(pid+" (")||![fields[19],fields[25]].every(x=>/^\d+$/.test(x??"")&&Number(x)>0))return null
  // execve keeps PID/starttime, but replaces the user stack. Never rely on PID alone.
  return `${pid}:${fields[19]}:${fields[25]}`
}
export interface NikkiRuntime { coreSeconds:number|null;serviceSeconds:number|null;measuredAt:number;coreIdentity?:string|null;running?:boolean|null }
export async function loadNikkiRuntime(c: Controller,onUpdate?:(value:NikkiRuntime)=>void): Promise<NikkiRuntime> {
  requireNikki(c)
  const result:NikkiRuntime={coreSeconds:null,serviceSeconds:null,measuredAt:Date.now(),coreIdentity:null,running:null}
  const [services,info,flag,tz]=await ubusBatch(c,[
    ["service","list",{name:"nikki"}], ["system","info"],
    ["file","stat",{path:"/var/run/nikki/started.flag"}], ["file","read",{path:"/etc/TZ"}]
  ])
  const listed=services?.nikki?.instances
  const instances:any[]=isRecord(listed)?Object.values(listed):[]
  const running=instances.filter(x=>x?.running===true)
  result.running=running.length?true:isRecord(listed)&&instances.every(x=>x?.running===false)?false:null
  const instance=running.find(x=>Number.isInteger(x.pid)&&x.pid>0)
  if(result.running&&flag?.type==="file")result.serviceSeconds=nikkiServiceSeconds(info?.localtime,info?.uptime,String(tz?.data??""),flag.mtime)
  result.measuredAt=Date.now();onUpdate?.({...result})
  if(!instance)return result // PID visibility is not a service state or proof of a restart.
  const pid=instance.pid
  const [uptime,aux,stat,comm]=await ubusBatch(c,[
    ["file","read",{path:"/proc/uptime"}], ["file","read",{path:"/proc/self/auxv",base64:true}],
    ["file","read",{path:`/proc/${pid}/stat`}], ["file","read",{path:`/proc/${pid}/comm`}]
  ])
  const ticks=linuxClockTicks(String(aux?.data??""))
  if(String(comm?.data??"").trim()==="mihomo"){
    result.coreIdentity=linuxCoreIdentity(String(stat?.data??""),pid)
    if(ticks!==null)result.coreSeconds=linuxProcessSeconds(String(uptime?.data??""),String(stat?.data??""),ticks,pid)
  }
  // Keep plugin age aligned with the later sample.
  if(result.serviceSeconds!==null)result.serviceSeconds+=Math.max(0,Math.floor((Date.now()-result.measuredAt)/1000))
  result.measuredAt=Date.now()
  return result
}
async function coreHealthIssue(c:Controller){
  try{
    const {version}=await http(c,"/version",{timeout:2})
    return typeof version==="string"&&version.trim()?"":"内核版本响应无效"
  }catch(e){
    // ControllerHTTPError messages are local protocol/validation diagnostics,
    // unlike arbitrary errors thrown by the transport.
    return e instanceof ControllerHTTPError?e.message:"内核连接中断或超时"
  }
}
export async function verifyCoreRestart(c:Controller,before:NikkiRuntime|null,current:()=>boolean=()=>true,_acknowledged=true) {
  let issue="未完成运行检查",last:NikkiRuntime|null=null
  const resolved=await cc(c)
  for(let attempt=0;attempt<6&&current();attempt++){
    await new Promise<void>(resolve=>setTimeout(resolve,700))
    if(!current())break
    const [problem,runtime]=await Promise.all([
      coreHealthIssue(resolved),
      c.kind==="openwrt"&&c.plugin==="nikki"?loadNikkiRuntime(c).catch(()=>null):Promise.resolve(null)
    ])
    if(!current())break
    if(runtime)last=runtime
    // A health transition (including transport, schema and authentication failures)
    // is not generation evidence. Only a verified process change establishes restart.
    issue=problem
    if(!issue&&before?.coreIdentity&&runtime?.coreIdentity&&before.coreIdentity!==runtime.coreIdentity)return {verified:true,runtime:last,issue}
  }
  return {verified:false,runtime:last,issue}
}
// A dropped POST response can be caused by the upgrade's restart. Never retry
// that write: only bounded live /version reads can establish a changed version.
export async function upgradeCoreAndVerify(c:Controller,current:()=>boolean=()=>true):Promise<{verified:boolean;version:string|null}> {
  const resolved=await cc(c)
  const read=async()=>{
    try {
      const value=(await http(resolved,"/version",{timeout:2})).version
      return typeof value==="string"&&value.trim()&&!/^(unknown|未提供|读取失败)$/i.test(value.trim())?value.trim():null
    } catch { return null }
  }
  if(!current())return {verified:false,version:null}
  const before=await read()
  if(!current())return {verified:false,version:null}
  try {
    const write=()=>coreAction(resolved,"upgrade")
    if(c.kind==="openwrt"&&c.plugin==="nikki")await nikkiExclusive(c,write)
    else await write()
  } catch(error) {
    if(!coreActionMayHaveExecuted(error))throw error
    // Transport timeout/disconnect is not an acknowledgement, nor proof of failure.
  }
  let last:string|null=null
  for(let attempt=0;attempt<8&&current();attempt++){
    await new Promise<void>(resolve=>setTimeout(resolve,1000))
    if(!current())break
    const version=await read()
    if(!current())break
    if(version)last=version
    if(before&&version&&newerStableCore(before,version)===true)return {verified:true,version}
  }
  return {verified:false,version:last}
}
// Read-only, bounded verification after a single explicit service command.
export async function verifyNikkiService(c:Controller,action:"start"|"stop"|"restart"|"reload",before:NikkiRuntime|null,current:()=>boolean=()=>true):Promise<{verified:boolean;running:boolean|null;runtime:NikkiRuntime|null}> {
  let running:boolean|null=null,runtime:NikkiRuntime|null=null
  // rc.init's callback ignores the script exit status. A [0] reply alone cannot
  // prove reload applied; require a live core with a reliably changed generation.
  if(action==="reload"&&!before?.coreIdentity)return {verified:false,running,runtime}
  for(let attempt=0;attempt<6&&current();attempt++){
    await new Promise<void>(resolve=>setTimeout(resolve,700))
    if(!current())break
    if(action==="restart"||action==="reload"){
      runtime=await loadNikkiRuntime(c).catch(()=>null)
      if(!current())break
      running=runtime?.running??null
      if(running===true&&before?.coreIdentity&&runtime?.coreIdentity&&before.coreIdentity!==runtime.coreIdentity)return {verified:true,running,runtime}
    }else{
      running=await nikkiServiceStatus(c).catch(()=>null)
      if(!current())break
      if(running===(action==="start")){
        if(action==="start")runtime=await loadNikkiRuntime(c).catch(()=>null)
        if(!current())break
        if(action==="start"&&runtime?.running===false){running=false;continue}
        return {verified:true,running,runtime}
      }
    }
  }
  return {verified:false,running,runtime}
}
const serviceFailures = new WeakMap<Error,{message:string;verify:boolean}>()
function serviceFailure(error:unknown,session:boolean):Error {
  const info=error instanceof Error?rpcFailures.get(error):undefined
  const labels:Record<RpcFailureKind,string>={http:"HTTP",ubus:"ubus",jsonrpc:"JSONRPC",body:"响应正文读取或解析失败",shape:"响应结构异常",session:"登录未取得有效会话"}
  const category=info?labels[info.kind]+(info.code===undefined?"":` ${info.code}`):"网络、传输或本地异常"
  const message=(session?"会话获取失败，未发送服务动作":"动作请求或响应未确认，可能已执行；不会自动重试")+`。类别：${category}`
  const safe=new Error(message)
  serviceFailures.set(safe,{message,verify:!session&&(!info||info.kind==="body"||info.kind==="shape")})
  return safe
}
// Only trusted, locally constructed categories reach the four service-button alerts.
export function nikkiServiceErrorText(error:unknown):string {
  if(error instanceof NikkiBusyError)return "管理操作进行中，未发送服务动作，请稍后重试。"
  return (error instanceof Error?serviceFailures.get(error)?.message:undefined)??"动作请求或响应未确认，可能已执行；不会自动重试。类别：未知异常"
}
// Session failures and explicit HTTP/RPC rejections must not turn an old running state into success.
export function nikkiServiceNeedsVerification(error:unknown):boolean {
  return error instanceof Error&&serviceFailures.get(error)?.verify===true
}
// rc.init waits for the init script to exit (including remote subscription download).
// uhttpd ubus.c bounds it by script_timeout: 60s on the supported device; allow
// 5s to receive that response rather than aborting at the ordinary read timeout.
const NIKKI_SERVICE_TIMEOUT = 65
export async function nikkiService(c: Controller, action: "start"|"stop"|"restart"|"reload") {
  requireNikki(c); if (!["start","stop","restart","reload"].includes(action)) throw new Error("不支持的服务动作")
  await nikkiExclusive(c,async()=>{
    let sid:string
    try {
      const check=sourceGuard(c),cached=sessions[c.id]
      sid=cached?.sid&&cached.auth===overviewSource(c)&&Date.now()-cached.at<=50*60*1000?cached.sid:await wrtLogin(c)
      check()
    } catch(error) { throw serviceFailure(error,true) }
    // Never replay a service write, including when its response is ACCESS.
    try { await ubusRaw(c,sid,"rc","init",{name:"nikki",action},NIKKI_SERVICE_TIMEOUT) }
    catch(error) { throw serviceFailure(error,false) }
  })
}
export type CoreAction = "upgrade"|"restart"|"reload"|"geo"|"dns"|"fakeip"
// Definite HTTP/contract rejection must never be reinterpreted as a restart.
export function coreActionMayHaveExecuted(error:unknown):boolean { return !(error instanceof ControllerHTTPError||error instanceof NikkiBusyError) }
export async function coreAction(c: Controller, action: CoreAction) {
  // Mihomo hub/route/upgrade.go: POST /upgrade uses the core's default channel,
  // downloads/replaces its executable and schedules a restart (not a version probe).
  const paths = { upgrade: ["POST","/upgrade"], restart: ["POST","/restart"], reload: ["PUT","/configs?force=true"], geo: ["POST","/configs/geo"], dns: ["POST","/cache/dns/flush"], fakeip: ["POST","/cache/fakeip/flush"] } as const
  const entry = paths[action]; if (!entry) throw new Error("不支持的核心动作")
  const write=async()=>{await http(await cc(c),entry[1],{method:entry[0],response:action==="upgrade"||action==="restart"?"ack":"empty", ...(action === "reload" ? {body:{}} : {})})}
  if(c.kind==="openwrt"&&c.plugin==="nikki"&&["restart","reload","upgrade"].includes(action))await nikkiExclusive(c,write)
  else await write()
}
export function isValidDnsQuery(name: string, type: string): boolean {
  // ASCII-only labels: character and wire octet counts coincide, excluding the root dot.
  const domain = name.replace(/\.$/, "")
  return domain.length <= 253 && /^[a-z0-9_*-]{1,63}(?:\.[a-z0-9_-]{1,63})*$/i.test(domain) && ["A","AAAA","CNAME","TXT","MX","HTTPS"].includes(type)
}
export async function queryDNS(c: Controller, name: string, type: string) {
  if (!isValidDnsQuery(name, type)) throw new Error("域名或查询类型无效")
  const j = await http(await cc(c),`/dns/query?name=${enc(name)}&type=${enc(type)}`,{response:"dns"})
  return { status: j.Status, answers: (j.Answer ?? []).map((x:any) => ({ data:x.data, type:x.type, ttl:x.TTL })) }
}
// Nikki semantics: OpenWrt-nikki 78e1a751, tools/nikki.js + view/nikki/{app,profile,mixin,editor}.js.
// All bodies, UCI snapshots and drafts stay in memory; never send them to recordEvent/Storage.
export interface NikkiSubscription { available?:string; id:string; name:string; url:string; userAgent:string; prefer:string; updated:string; used:string; total:string; expire:string }
export interface NikkiRule { id:string; type:string; matcher:string; node:string; enabled:boolean; noResolve:boolean }
export interface NikkiFile { key:string; name:string; filename:string; origin:"file"|"subscription"; size:number|null; mtime:number|null }
export interface NikkiManagement { profile:string; files:NikkiFile[]; subscriptions:NikkiSubscription[]; rules:NikkiRule[]; appendRules:boolean; filesError:boolean }
export class NikkiManagementError extends Error {}
export class NikkiCommitUnknown extends NikkiManagementError {
  constructor(message:string,readonly addedID?:string){super(message)}
}
const nikkiFail = (message:string):never => { throw new NikkiManagementError(message) }
const nikkiSnapshots = new WeakMap<NikkiManagement,{source:string; values:any}>()
class NikkiBusyError extends NikkiManagementError {}
const nikkiBusy = new Set<string>()
const nikkiSource = (c:Controller) => [c.id,c.kind,c.plugin,c.url,c.username,overviewSource(c)].join("|")
function nikkiID(id:string) { if (!/^[a-zA-Z0-9_]+$/.test(id)) nikkiFail("标识无效") }
function nikkiFilename(name:string) { if (!name || name.length>255 || /[:\/\\\x00-\x1f\x7f]/.test(name) || name==="." || name===".." || !/\.ya?ml$/i.test(name)) nikkiFail("配置文件名无效") }
export function nikkiFilePath(key:string) {
  if(key.startsWith("file:")){const name=key.slice(5);nikkiFilename(name);return "/etc/nikki/profiles/"+name}
  if(key.startsWith("subscription:")){const id=key.slice(13);nikkiID(id);return "/etc/nikki/subscriptions/"+id+".yaml"}
  return nikkiFail("配置来源无效")
}
function canonical(v:any):string { if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";if(v&&typeof v==="object")return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";return JSON.stringify(v) }
async function nikkiSession(c:Controller) {
  requireNikki(c)
  const src=[c.url,c.username].join("|"),auth=overviewSource(c)
  if(!sessions[c.id]||sessions[c.id].source!==src||sessions[c.id].auth!==auth||Date.now()-sessions[c.id].at>50*60*1000)await wrtLogin(c)
  if(sessions[c.id]?.source!==src||sessions[c.id]?.auth!==auth)return nikkiFail("认证来源已改变，请重试")
  return sessions[c.id].sid
}
async function nikkiDownload(c:Controller,path:string):Promise<any> {
  const check=sourceGuard(c)
  for(let attempt=0;attempt<2;attempt++){
    check()
    const cachedAt=sessions[c.id]?.at??0
    const sid=await nikkiSession(c)
    check()
    const reused=cachedAt>0&&sessions[c.id]?.at===cachedAt&&Date.now()-cachedAt>2000
    const r=await fetch(c.url+"/cgi-bin/cgi-download",{method:"POST",handleRedirect:noRedirect,headers:{...customHeaders(c,"luci"),"Content-Type":"application/x-www-form-urlencoded"},body:"sessionid="+enc(sid)+"&path="+enc(path),allowInsecureRequest:true,timeout:getPreferences().requestTimeout} as any)
    check()
    if(r.status===403&&attempt===0&&reused){if(sessions[c.id]?.sid===sid)delete sessions[c.id];continue}
    return r
  }
  return {ok:false,status:403}
}
// Read-only requests may refresh an expired shared login; writes below never replay.
async function nikkiRead(c:Controller,obj:string,method:string,args:any) {requireNikki(c);return ubus(c,obj,method,args)}
// Even a fully reverted transaction may have exposed a provisional value to
// concurrent uci.get. Reject snapshots intersecting either transaction boundary.
const nikkiGeneration=new Map<string,number>()
async function nikkiExclusive<T>(c:Controller,fn:()=>Promise<T>,uci=false):Promise<T> {
  requireNikki(c);const key=nikkiSource(c);if(nikkiBusy.has(key))throw new NikkiBusyError("该来源正在执行管理操作，请稍后重试")
  nikkiBusy.add(key)
  const generation=nikkiGeneration.get(key)??0
  if(uci)nikkiGeneration.set(key,generation+1)
  try{return await fn()}finally{
    if(uci)nikkiGeneration.set(key,generation+2)
    nikkiBusy.delete(key)
  }
}
// uci.get includes this session's uncommitted changes. Never publish those as
// active settings. If authentication expires, restart the entire read bracket.
async function readNikkiSnapshot(c:Controller,check:()=>void,options:{section?:string;option?:string}={}) {
  const clean=(result:any)=>{
    if(!Array.isArray(result.changes))return nikkiFail("无法核验 Nikki 暂存状态，当前配置未确认，请重试")
    if(result.changes.length)return nikkiFail("当前会话有未提交的 Nikki 暂存改动，当前配置未确认；请先处理暂存改动后刷新")
  }
  let sid=await nikkiSession(c)
  for(let attempt=0;;attempt++){
    const read=(method:string)=>{check();return ubusRaw(c,sid,"uci",method,{config:"nikki",...(method==="get"?options:{})})}
    try{
      clean(await read("changes"))
      const snapshot=await read("get")
      clean(await read("changes"))
      return {snapshot,sid}
    }catch(error){
      if(attempt||!ubusStatus(error,6))throw error
      check();sid=await wrtLogin(c)
    }
  }
}
export async function loadNikkiManagement(c:Controller):Promise<NikkiManagement> {
  requireNikki(c)
  const check=sourceGuard(c),call=(obj:string,method:string,args:any)=>nikkiRead(c,obj,method,args)
  const key=nikkiSource(c),generation=nikkiGeneration.get(key)??0
  if(generation%2)return nikkiFail("Nikki 配置正在提交，当前状态未确认，请稍后刷新")
  const [{snapshot:j},local,remote]=await Promise.all([readNikkiSnapshot(c,check),call("file","list",{path:"/etc/nikki/profiles"}).catch(()=>null),call("file","list",{path:"/etc/nikki/subscriptions"}).catch(()=>null)])
  check()
  if(generation!==(nikkiGeneration.get(key)??0))return nikkiFail("读取期间发生 Nikki 配置操作，当前状态未确认，请刷新")
  if(!isRecord(j.values)||!Object.values(j.values).every(isRecord))return nikkiFail("未能读取 Nikki 配置")
  const vs:any[]=Object.entries(j.values).map(([id,v]:[string,any])=>({...v,".name":id})).sort((a,b)=>(a[".index"]??0)-(b[".index"]??0))
  const subscriptions:NikkiSubscription[]=vs.filter(x=>x[".type"]==="subscription").map(x=>({id:x[".name"],name:String(x.name||x[".name"]),url:String(x.url??""),userAgent:String(x.user_agent??"clash"),prefer:String(x.prefer??"remote"),updated:String(x.update||"未提供"),used:String(x.used??"未提供"),total:String(x.total??"未提供"),expire:String(x.expire??"未提供"),available:String(x.avaliable??x.available??"")}))
  const safeEntries=(j:any)=>(Array.isArray(j?.entries)?j.entries:[]).filter((x:any)=>{try{nikkiFilename(x.name);return x.type==="file"}catch{return false}})
  const localFiles:NikkiFile[]=safeEntries(local).map((x:any)=>({key:"file:"+x.name,name:String(x.name),filename:String(x.name),origin:"file",size:typeof x.size==="number"?x.size:null,mtime:typeof x.mtime==="number"?x.mtime:null}))
  const remoteEntries=safeEntries(remote)
  const files=[...localFiles,...subscriptions.map(s=>{const x=remoteEntries.find((f:any)=>f.name===s.id+".yaml");return {key:"subscription:"+s.id,name:s.name,filename:s.id+".yaml",origin:"subscription" as const,size:x?.size??null,mtime:x?.mtime??null}})]
  const result:NikkiManagement={profile:String(j.values.config?.profile??""),appendRules:j.values.mixin?.rule==="1",files,subscriptions,rules:vs.filter(x=>x[".type"]==="rule").map(x=>({id:x[".name"],type:String(x.type??""),matcher:String(x.matcher??""),node:String(x.node??""),enabled:x.enabled==="1",noResolve:x.no_resolve==="1"})),filesError:!Array.isArray(local?.entries)||!Array.isArray(remote?.entries)}
  nikkiSnapshots.set(result,{source:nikkiSource(c),values:j.values});return result
}
// A get alone can echo session staging. Only a matching full target bracketed by
// clean changes reads on the SAME pinned session can confirm a lost commit reply.
async function verifyNikkiCommit(c:Controller,sid:string,expected:string,check:()=>void):Promise<boolean> {
  for(let attempt=0;attempt<3;attempt++){
    if(attempt)await new Promise<void>(resolve=>setTimeout(resolve,500))
    try {
      const read=(method:string)=>{check();return ubusRaw(c,sid,"uci",method,{config:"nikki"},2)}
      const before=await read("changes")
      if(!Array.isArray(before.changes))return false
      if(before.changes.length)continue
      const actual=await read("get"),after=await read("changes")
      check()
      if(Array.isArray(after.changes)&&after.changes.length===0&&actual.values&&canonical(actual.values)===expected)return true
    } catch { /* Read-only retries only; never re-login into another session's staging. */ }
  }
  return false
}
// Mutations pin one authenticated session: never replay add/append/commit after an ambiguous response.
// Refuse dirty sessions rather than committing/reverting somebody else's staged UCI changes.
async function nikkiTransaction(c:Controller,base:NikkiManagement,mutate:(call:(method:string,args?:any)=>Promise<any>,values:any)=>Promise<void>,validate?:(target:any,current:any)=>void) {
  return nikkiExclusive(c,async()=>{
    const snap=nikkiSnapshots.get(base);if(!snap||snap.source!==nikkiSource(c))return nikkiFail("来源已改变，请返回并刷新")
    const check=sourceGuard(c),{sid,value:changes}=await ubusWithSession(c,"uci","changes",{config:"nikki"})
    if(!Array.isArray(changes.changes))return nikkiFail("无法核验当前会话的 Nikki 暂存状态（uci.changes 返回结构异常），未写入；草稿仍保留")
    if(changes.changes.length>0)return nikkiFail("当前会话有未提交的 Nikki 改动，未写入；请先处理暂存改动后刷新，草稿仍保留")
    let staged=false,committing=false,deletedID:string|undefined
    const call=(method:string,args:any={})=>{
      check()
      if(method==="delete")deletedID=args.section
      if(["set","add","delete","order"].includes(method))staged=true
      return ubusRaw(c,sid,"uci",method,{config:"nikki",...args})
    }
    const current=(await call("get")).values
    if(canonical(current)!==canonical(snap.values))return nikkiFail("设备配置已改变，请刷新后重新编辑；当前草稿未丢弃")
    // rpcd commit emits config.change; Nikki registers procd_add_reload_trigger("nikki").
    // No explicit rc.init: committing can still trigger this upstream side effect.
    let expected="",addedID:string|undefined
    try {
      await mutate(call,current)
      // Capture rpcd's complete staged target, including generated section ids/order.
      const target=(await call("get")).values
      if(!isRecord(target))return nikkiFail("未能读取本次暂存目标，未提交；草稿仍保留")
      validate?.(target,current)
      const created=Object.keys(target).filter(id=>!(id in current))
      if(created.length===1)addedID=created[0]
      expected=canonical(target)
      committing=true;await call("commit")
    }
    catch(e) {
      if(!committing&&staged){
        try{
          // rpcd reverts a whole config. On a delete conflict, never revert a
          // second writer's newly visible staging along with our deletion.
          if(deletedID){
            const pending=(await call("changes")).changes
            if(!Array.isArray(pending)||pending.length>1||pending.some((row:any)=>!Array.isArray(row)||!["delete","remove"].includes(row[0])||row[1]!==deletedID))
              return nikkiFail("无法确认暂存仅含本次删除，未提交或清理，请核对设备暂存改动")
          }
          await call("revert")
        }catch(error){
          if(error instanceof NikkiManagementError)throw error
          return nikkiFail("保存未完成且清理暂存失败，请检查设备；草稿仍保留")
        }
      }
      if(committing&&await verifyNikkiCommit(c,sid,expected,check))return
      if(!committing&&e instanceof NikkiManagementError)throw e
      // Keep only protocol status, never arbitrary transport text (which may contain private URLs).
      const message=e instanceof Error?e.message:"",status=message==="ACCESS"?"ubus状态6（权限拒绝）":/^ubus 调用失败，代码 \d+$/.test(message)?message:/^请求失败 HTTP \d+$/.test(message)?message:"未取得有效提交响应"
      if(committing)throw new NikkiCommitUnknown(`提交结果未确认（${status}），只读核验未通过，系统可能已触发重载。请刷新核实；不会自动重试`,addedID)
      return nikkiFail("保存未完成；草稿仍保留，请检查权限与连接")
    }
  },true)
}
export function validateNikkiSubscription(s:Pick<NikkiSubscription,"name"|"url"|"userAgent"|"prefer">) {
  if(!s.name.trim()||s.name.length>200)return nikkiFail("请填写订阅名称（最多200字）")
  if(!/^https?:\/\/[^/?#\s]+(?:[/?#][^\s]*)?$/i.test(s.url)||/[\x00-\x20\x7f]/.test(s.url))return nikkiFail("订阅URL须为完整的HTTP或HTTPS地址")
  if(!["clash","clash.meta","mihomo"].includes(s.userAgent)||!["remote","local"].includes(s.prefer))return nikkiFail("不支持的 User Agent 或配置优先级，请明确选择")
}
export async function saveNikkiSubscription(c:Controller,base:NikkiManagement,id:string|null,s:Pick<NikkiSubscription,"name"|"url"|"userAgent"|"prefer">) {
  requireNikki(c);validateNikkiSubscription(s);if(id)nikkiID(id)
  await nikkiTransaction(c,base,async(call,vs)=>{const values={name:s.name,url:s.url,user_agent:s.userAgent,prefer:s.prefer};if(id){if(vs[id]?.[".type"]!=="subscription")return nikkiFail("订阅已不存在");await call("set",{section:id,values})}else await call("add",{type:"subscription",values})})
}
export async function deleteNikkiSubscription(c:Controller,base:NikkiManagement,id:string) {
  nikkiID(id);await nikkiTransaction(c,base,async(call,vs)=>{if(vs[id]?.[".type"]!=="subscription")return nikkiFail("订阅已不存在");if(vs.config?.profile==="subscription:"+id)return nikkiFail("不能删除当前选用订阅，请先切换配置")
    // Match LuCI: remove only this UCI section, not the downloaded file or unrelated sections.
    await call("delete",{section:id})
  },(target,current)=>{
    if(id in target||!isRecord(target.config)||target.config.profile==="subscription:"+id||target.config.profile!==current.config?.profile)
      nikkiFail("选用配置或订阅在删除期间已改变，未提交删除；请刷新核实")
  })
}
export const NIKKI_RULE_TYPES=["DOMAIN","DOMAIN-SUFFIX","DOMAIN-WILDCARD","DOMAIN-KEYWORD","DOMAIN-REGEX","IP-CIDR","IP-CIDR6","DST-PORT","SRC-PORT","PROCESS-NAME","RULE-SET","GEOSITE","GEOIP","IP-ASN","MATCH"]
export function nikkiRuleSupportsNoResolve(type:string):boolean {
  return /^(?:IP-CIDR6?|IP-ASN|GEOIP|RULE-SET)$/.test(type.trim())
}
export function validateNikkiRule(r:Omit<NikkiRule,"id">) {
  const type=r.type.trim(),matcher=r.matcher.trim(),node=r.node.trim()
  if(!/^[A-Z][A-Z0-9-]*$/.test(type)||!node||/[\r\n,\x00]/.test(node))return nikkiFail("请填写有效规则类型和策略名称")
  if(type!=="MATCH"&&(!matcher||/[\r\n\x00]/.test(matcher)))return nikkiFail("请填写匹配内容")
  if(type!=="MATCH"&&type!=="DOMAIN-REGEX"&&matcher.includes(","))return nikkiFail("匹配内容不能包含逗号")
  if(/^(DST|SRC)-PORT$/.test(type)&&!matcher.split("/").every(v=>{const m=v.match(/^(\d+)(?:-(\d+))?$/);return !!m&&+m[1]>=1&&+m[1]<=65535&&(!m[2]||(+m[2]>=+m[1]&&+m[2]<=65535))}))return nikkiFail("端口须为1–65535或有效范围，可用 / 分隔")
  if(type==="DOMAIN"||type==="DOMAIN-SUFFIX")if(!/^(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)*[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.?$/i.test(matcher))return nikkiFail("域名匹配内容无效")
  if(type==="IP-CIDR"){const m=matcher.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);if(!m||m.slice(1,5).some(v=>+v>255)||+m[5]>32)return nikkiFail("请填写有效IPv4 CIDR")}
  if(type==="IP-CIDR6"){
    const [raw,prefix,...rest]=matcher.split("/");let ip=raw
    if(ip.includes(".")){const pos=ip.lastIndexOf(":"),tail=ip.slice(pos+1).split(".");if(tail.length!==4||tail.some(v=>!/^\d{1,3}$/.test(v)||+v>255))return nikkiFail("请填写有效IPv6 CIDR");ip=ip.slice(0,pos+1)+"0:0"}
    const halves=ip.split("::"),valid=(s:string)=>s.split(":").every(v=>/^[0-9a-f]{1,4}$/i.test(v))
    const validIP=halves.length===1?valid(ip)&&ip.split(":").length===8:halves.length===2&&halves.every(s=>!s||valid(s))&&halves.reduce((n,s)=>n+(s?s.split(":").length:0),0)<8
    if(rest.length||!/^\d{1,3}$/.test(prefix??"")||+prefix>128||!validIP)return nikkiFail("请填写有效IPv6 CIDR")
  }
  // DOMAIN-REGEX is a Mihomo/Go expression, not JavaScript RegExp; do not reject valid Go syntax here.
}
export async function saveNikkiRule(c:Controller,base:NikkiManagement,id:string|null,r:Omit<NikkiRule,"id">) {
  const type=r.type.trim(),matcher=type==="MATCH"?"":r.matcher.trim(),node=r.node.trim(),noResolve=nikkiRuleSupportsNoResolve(type)?r.noResolve:false
  requireNikki(c);validateNikkiRule({...r,type,matcher,node,noResolve});if(id)nikkiID(id)
  await nikkiTransaction(c,base,async(call,vs)=>{const values={type,matcher,node,enabled:r.enabled?"1":"0",no_resolve:noResolve?"1":"0"};if(id){if(vs[id]?.[".type"]!=="rule")return nikkiFail("规则已不存在");await call("set",{section:id,values})}else await call("add",{type:"rule",values})})
}
export async function deleteNikkiRule(c:Controller,base:NikkiManagement,id:string) {nikkiID(id);await nikkiTransaction(c,base,async(call,vs)=>{if(vs[id]?.[".type"]!=="rule")return nikkiFail("规则已不存在");await call("delete",{section:id})})}
export async function setNikkiRulesEnabled(c:Controller,base:NikkiManagement,enabled:boolean) {await nikkiTransaction(c,base,async(call,vs)=>{if(!vs.mixin)return nikkiFail("mixin配置不存在");await call("set",{section:"mixin",values:{rule:enabled?"1":"0"}})})}
export async function reorderNikkiRules(c:Controller,base:NikkiManagement,ids:string[]) {
  ids.forEach(nikkiID)
  if(ids.length!==base.rules.length||new Set(ids).size!==ids.length||ids.some(id=>!base.rules.some(r=>r.id===id)))return nikkiFail("规则排序列表无效")
  await nikkiTransaction(c,base,async(call,vs)=>{let i=0;const all=Object.keys(vs).sort((a,b)=>(vs[a][".index"]??0)-(vs[b][".index"]??0));await call("order",{sections:all.map(id=>vs[id][".type"]==="rule"?ids[i++]:id)})})
}
export async function selectNikkiProfile(c:Controller,base:NikkiManagement,key:string) {
  nikkiFilePath(key);if(!base.files.some(f=>f.key===key))return nikkiFail("配置不在当前文件列表")
  await nikkiRegularFile(c,key)
  await nikkiTransaction(c,base,async(call,vs)=>{if(!vs.config)return nikkiFail("config配置不存在");await call("set",{section:"config",values:{profile:key}})})
  // No extra rc.init: rpcd commit may already trigger Nikki reload. Never reload twice implicitly.
}
// Compare all available stable file identifiers. Reading may change atime.
const nikkiStatFields=["size","mtime","ctime","mode","ino","inode","dev","device","uid","gid"]
function sameNikkiFile(a:any,b:any){return nikkiStatFields.every(field=>a[field]===b[field])}
async function nikkiRegularFile(c:Controller,key:string) {
  requireNikki(c);const path=nikkiFilePath(key),slash=path.lastIndexOf("/")
  // file.list on older rpcd follows links. lstat every non-root ancestor and the leaf,
  // concurrently with the metadata listing: no exec permission and no serial path RTTs.
  const parts=path.split("/").filter(Boolean),paths=parts.map((_,i)=>"/"+parts.slice(0,i+1).join("/"))
  const [list,checks]=await Promise.all([
    nikkiRead(c,"file","list",{path:path.slice(0,slash)}),
    Promise.all(paths.map(async p=>{try{return {value:await nikkiRead(c,"file","lstat",{path:p}),error:false,unsupported:false}}catch(e){return {value:null,error:true,unsupported:ubusStatus(e,3)}}}))
  ])
  const entry=list.entries?.find((x:any)=>x.name===path.slice(slash+1))
  if(!entry||entry.type!=="file"||typeof entry.size!=="number")return nikkiFail("配置文件不存在、不是普通文件或无读取权限；订阅请先更新")
  for(let i=0;i<checks.length;i++)if(!checks[i].error&&checks[i].value?.type!==(i===checks.length-1?"file":"directory"))return nikkiFail("文件或祖先路径不是普通文件/目录（可能含符号链接），已拒绝操作")
  if(checks.every(x=>!x.error)){
    const leaf=checks[checks.length-1].value
    if(nikkiStatFields.some(field=>entry[field]!==undefined&&leaf[field]!==undefined&&entry[field]!==leaf[field]))return nikkiFail("核验期间设备文件已改变，请刷新核对")
    return {...leaf,...entry}
  }
  // Only METHOD_NOT_FOUND for every path proves an old rpcd without lstat. Permission
  // errors, missing paths, malformed metadata, and mixed results never authorize fallback.
  if(!checks.every(x=>x.unsupported))return nikkiFail("file.lstat 路径核验未完成，请检查读取权限或文件状态；已拒绝文件操作")
  let resolved:any
  try{resolved=await nikkiRead(c,"file","exec",{command:"/bin/busybox",params:["readlink","-f",path]})}
  catch{return nikkiFail("旧设备不支持 file.lstat 且缺少只读路径核验权限（BusyBox readlink），已拒绝文件操作")}
  if(resolved.code!==0||String(resolved.stdout??"").replace(/\n$/,"")!==path)return nikkiFail("文件路径含符号链接、不能核验或已越出 Nikki 配置目录，已拒绝操作")
  return entry
}
// LuCI fs.read_direct -> cgi-io download streams to EOF. file.read is NOT a full-file API:
// rpcd file.c uses a single read(st_size), 4096 for size=0, and rejects >=256KiB.
export async function readNikkiFile(c:Controller,key:string):Promise<string> {
  return (await readNikkiDocument(c,key)).text
}
async function readNikkiDocument(c:Controller,key:string) {
  requireNikki(c);const check=sourceGuard(c),path=nikkiFilePath(key),before=await nikkiRegularFile(c,key)
  check()
  const r=await nikkiDownload(c,path)
  if(!r.ok)return nikkiFail("完整文件读取失败：需要 LuCI cgi-download 及该路径的读取权限；不回退到截断读取")
  const text=await r.text()
  check()
  const after=await nikkiRegularFile(c,key)
  check()
  if(utf8Length(text)!==before.size||!sameNikkiFile(before,after))return nikkiFail("文件未完整读取、编码不是UTF-8或读取期间已改变，请重试")
  if(text.includes("\u0000"))return nikkiFail("文件不是可编辑的UTF-8文本")
  return {text,stat:after}
}
export type NikkiLogKind="app"|"core"|"debug"
export class NikkiLogError extends Error {
  constructor(readonly status:string,message:string){super(message)}
}
function logAccessDenied(error:unknown){
  if(!(error instanceof Error))return false
  const info=rpcFailures.get(error)
  return (info?.kind==="ubus"&&info.code===6)||(info?.kind==="http"&&(info.code===401||info.code===403))||error.message==="没有权限访问 file.stat"
}
// Opening and refreshing a log must never invoke the diagnostic script.
export async function readNikkiLog(c:Controller,kind:NikkiLogKind,current:()=>boolean=()=>true):Promise<{text:string;mtime:number|null}> {
  requireNikki(c)
  if(!["app","core","debug"].includes(kind))throw new Error("不支持的日志类型")
  const path=`/var/log/nikki/${kind}.log`
  const large=new NikkiLogError("文件过大","日志超过 2 MiB，请在 LuCI 中查看。")
  const denied=new NikkiLogError("访问受限","请检查 LuCI 登录状态和日志读取权限。")
  let downloading=false
  try{
    const check=sourceGuard(c)
    if(!current())throw new Error("stale")
    const info=await nikkiRead(c,"file","stat",{path})
    if(!current())throw new Error("stale")
    if(info.type!=="file"||!Number.isInteger(info.size)||info.size<0)throw new NikkiLogError("文件异常","未取得有效的日志文件信息。")
    if(info.size>2*1024*1024)throw large
    downloading=true
    const r=await nikkiDownload(c,path)
    if(r.status===401||r.status===403)throw denied
    if(!r.ok)throw new Error("read")
    const text=await r.text()
    check()
    if(utf8Length(text)>2*1024*1024)throw large
    if(text.includes("\u0000")||/^\s*<(?:!doctype html|html)/i.test(text))throw new NikkiLogError("响应异常","返回内容不是日志，请检查 LuCI 登录状态。")
    return {text,mtime:typeof info.mtime==="number"&&Number.isFinite(info.mtime)?info.mtime:null}
  }catch(error){
    if(error instanceof NikkiLogError)throw error
    const info=error instanceof Error?rpcFailures.get(error):undefined
    if(!downloading&&info?.kind==="ubus"&&info.code===4){
      if(kind==="debug")throw new NikkiLogError("尚未生成","未找到调试报告。点「生成并读取」创建报告，刷新只读取已有文件。")
      throw new NikkiLogError("未找到文件","日志文件不存在，请检查 Nikki 运行状态。")
    }
    if(logAccessDenied(error))throw denied
    if(downloading)throw new NikkiLogError("下载失败","日志下载失败，请检查连接后刷新。")
    throw new NikkiLogError("读取失败","无法获取日志文件信息，请检查连接和 LuCI 登录状态。")
  }
}
export async function generateNikkiDebug(c:Controller,current:()=>boolean){
  const source=nikkiSource(c)
  const check=()=>{if(!current()||source!==nikkiSource(c))throw new NikkiLogError("已取消","页面或连接已改变，未生成报告。")}
  return nikkiExclusive(c,async()=>{
    let sid:string
    try{
      check()
      if(await nikkiServiceStatus(c)!==true)throw new NikkiLogError("未生成","未确认 Nikki 正在运行，请先检查运行状态。")
      check()
      // debug.sh changes UCI and restarts Nikki when disabled. Fail closed even if rc says running.
      const {snapshot:config,sid:pinned}=await readNikkiSnapshot(c,check,{section:"config",option:"enabled"})
      if(config.value!=="1"&&config.value!==1)throw new NikkiLogError("未生成","未确认 Nikki 已启用，已阻止生成。")
      sid=pinned
      check()
    }catch(error){
      if(error instanceof NikkiLogError)throw error
      throw new NikkiLogError("未生成","无法核实 Nikki 状态或登录权限，未发送生成请求。")
    }
    // Never replay this write on ACCESS, timeout or unknown results.
    let result
    try{result=await ubusRaw(c,sid,"luci.nikki","debug",{},NIKKI_SERVICE_TIMEOUT)}
    catch(error){
      if(logAccessDenied(error))throw new NikkiLogError("访问受限","没有生成调试报告的权限，请检查 LuCI 授权。")
      throw new NikkiLogError("结果未知","未确认生成结果，请先点「刷新」读取，不要重复生成。")
    }
    if(result.success!==true)throw new NikkiLogError("生成未确认","Nikki 未确认生成成功，请在 LuCI 检查调试报告。")
  })
}
function utf8Length(s:string) {let n=0;for(const ch of s){const cp=ch.codePointAt(0)!;n+=cp<0x80?1:cp<0x800?2:cp<0x10000?3:4}return n}
export async function saveNikkiFile(c:Controller,key:string,original:string,text:string) {
  requireNikki(c);const path=nikkiFilePath(key);if(text.includes("\u0000"))return nikkiFail("配置不能包含NUL字符")
  await nikkiExclusive(c,async()=>{
    const check=sourceGuard(c)
    const document=await readNikkiDocument(c,key)
    if(document.text!==original)return nikkiFail("设备文件已改变，未覆盖；请保留草稿并重新打开文件核对")
    const sid=await nikkiSession(c),stat=await nikkiRegularFile(c,key)
    if(!sameNikkiFile(document.stat,stat))return nikkiFail("设备文件已改变，未覆盖；请保留草稿并重新打开文件核对")
    if(!Number.isInteger(stat.mode))return nikkiFail("文件权限元信息缺失，未写入；请检查设备文件接口")
    // Same chunked protocol as Nikki.writefile, but split by Unicode code point to preserve UTF-8.
    let chunk="",bytes=0,append=false
    const write=async()=>{check();await ubusRaw(c,sid,"file","write",{path,data:chunk,append,mode:stat.mode&0o777});append=true;chunk="";bytes=0}
    try{for(const ch of text){const n=utf8Length(ch);if(bytes+n>8192)await write();chunk+=ch;bytes+=n}if(chunk||!append)await write();check();if(await readNikkiFile(c,key)!==text)throw new Error("verify")}
    catch{return nikkiFail("文件保存或完整性核验失败，设备可能只写入部分内容。草稿仍保留，请勿重载服务；核对设备文件后恢复/重试")}
  })
}
export async function updateNikkiSubscription(c:Controller,id:string,base?:NikkiManagement) {
  requireNikki(c);nikkiID(id);await nikkiExclusive(c,async()=>{
    const snap=base?nikkiSnapshots.get(base):undefined
    if(base&&(!snap||snap.source!==nikkiSource(c)))return nikkiFail("来源已改变，请刷新后更新")
    const check=sourceGuard(c),{sid,value:changes}=await ubusWithSession(c,"uci","changes",{config:"nikki"})
    if(!Array.isArray(changes.changes)||changes.changes.length)return nikkiFail("存在未提交的 Nikki 改动或无法核验，请先处理后再更新订阅")
    check()
    const current=await ubusRaw(c,sid,"uci","get",{config:"nikki",section:id})
    if(current.values?.[".type"]!=="subscription")return nikkiFail("订阅已不存在或类型不符")
    const options=(v:any)=>Object.fromEntries(Object.entries(v??{}).filter(([k])=>!k.startsWith(".")))
    if(snap&&canonical(options(snap.values[id]))!==canonical(options(current.values)))return nikkiFail("订阅设置已改变，请刷新后更新")
    check()
    const j=await ubusRaw(c,sid,"luci.nikki","update_subscription",{section_id:id},Math.max(getPreferences().requestTimeout,30))
    if(j.success!==true)return nikkiFail("Nikki报告订阅更新失败，请核对下载文件；不会自动重试")
  })
}
export async function nikkiServiceStatus(c: Controller): Promise<boolean | null> { requireNikki(c); const j = await ubus(c,"rc","list",{name:"nikki"}); return typeof j.nikki?.running === "boolean" ? j.nikki.running : null }

const dockerBody = (j: any) => {
  if (!Number.isInteger(j?.code) || j.code < 200 || j.code >= 300) throw new Error("Docker 请求失败（" + (Number.isInteger(j?.code) ? j.code : "无响应") + "）")
  return j.body
}
export async function loadDockerContainers(c: Controller): Promise<DockerContainer[]> {
  const body = dockerBody(await ubus(c, "docker.container", "list", { query: { all: "true" } }))
  if (!Array.isArray(body)) throw new Error("Docker 容器列表响应无效")
  return body.map((x: any): DockerContainer => ({
    id: String(x.Id ?? ""), name: String((x.Names?.[0] ?? "").replace(/^\//, "") || String(x.Id ?? "").slice(0, 12)),
    image: String(x.Image ?? ""), state: String(x.State ?? ""), status: String(x.Status ?? ""),
  })).filter(x => /^[0-9a-f]{12,64}$/.test(x.id))
}
export async function dockerAction(c: Controller, id: string, action: "start" | "stop" | "restart") {
  if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error("容器标识无效")
  if (!["start","stop","restart"].includes(action)) throw new Error("容器动作无效")
  dockerBody(await ubus(c, "docker.container", action, { id, query: {} }))
}
function frpCommon(common:any):FrpInfo["common"] {
  return { addr: String(common.server_addr ?? ""), port: String(common.server_port ?? ""), tls: common.tls_enable === "true" || common.tls_enable === "1", token: String(common.token ?? "") }
}
// Keep the full UCI section (including options not shown by the editor) off the UI model.
const frpSnapshots = new WeakMap<FrpProxy, { source:string; id:string; section:Record<string,any> }>()
export async function loadFrp(c: Controller): Promise<FrpInfo> {
  const source=overviewSource(c)
  const [rc, uci] = await Promise.all([ubus(c, "rc", "list", { name: "frpc" }), ubus(c, "uci", "get", { config: "frpc" })])
  const values: Record<string, any> = uci.values, st = rc.frpc
  if(typeof st?.running !== "boolean" || typeof st.enabled !== "boolean" || !isRecord(values) || !Object.values(values).every(isRecord))throw new Error("FRP 状态或配置响应无效")
  const proxies:FrpProxy[]=[]
  for(const [id,v] of Object.entries(values)){
    if(id==="common" || v[".type"]!=="conf" || !v.type || !v.name)continue
    if(v[".name"]!==undefined && v[".name"]!==id)throw new Error("FRP 规则标识不一致")
    const proxy={id,name:String(v.name),type:String(v.type),local:joinHostPort(v.local_ip,v.local_port),remote:String(v.remote_port ?? v.custom_domains ?? v.subdomain ?? "")}
    frpSnapshots.set(proxy,{source,id,section:v})
    proxies.push(proxy)
  }
  const common = values.common ?? {}
  return { running: st.running, enabled: st.enabled, server: common.server_addr ? joinHostPort(common.server_addr, common.server_port ?? "") : "", proxies,
    common: frpCommon(common) }
}
export async function frpAction(c: Controller, action: "start" | "stop" | "restart") {
  if (!["start","stop","restart"].includes(action)) throw new Error("服务动作无效")
  await ubus(c, "rc", "init", { name: "frpc", action })
}

const okName = (v: string) => /^[A-Za-z0-9_.-]{1,40}$/.test(v)
const okHost = (v: string) => {
  if (!v || v.length > 253) return false
  const ipv4 = (address:string) => {
    const parts=address.split(".")
    return parts.length===4 && parts.every(n => /^(0|[1-9]\d{0,2})$/.test(n) && +n <= 255)
  }
  if (v.includes(":")) {
    // An embedded IPv4 tail occupies exactly two IPv6 words.
    if(v.includes(".")){
      const start=v.lastIndexOf(":")+1
      if(!ipv4(v.slice(start)))return false
      v=v.slice(0,start)+"0:0"
    }
    const halves=v.split("::"), words=halves.flatMap(h=>h?h.split(":"):[])
    return (halves.length===1 ? words.length===8 : halves.length===2 && words.length<8) && words.every(w=>/^[0-9a-f]{1,4}$/i.test(w))
  }
  if (/^[0-9.]+$/.test(v)) return ipv4(v)
  return v.replace(/\.$/,"").split(".").every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}
const okPort = (v: string) => /^\d{1,5}$/.test(v) && +v >= 1 && +v <= 65535
type UciCall = (method:string, args?:any)=>Promise<any>
const uciBusy = new Set<string>()
export class UciSaveError extends Error {
  constructor(readonly phase:"notCommitted"|"uncertain"|"restart", message:string) { super(message) }
}
async function uciSection(call:UciCall,section:string) {
  try { return await call("get",{section}) }
  catch(e) { if (ubusStatus(e,4)) return null; throw e }
}
async function uciCommit(c:Controller, config:"frpc"|"dockerd", mutate:(call:UciCall)=>Promise<void>) {
  const key=overviewSource(c)+"|"+config, check=sourceGuard(c)
  if(uciBusy.has(key))throw new Error(`正在保存 ${config}，请稍后重试`)
  uciBusy.add(key)
  try {
    const {sid,value:ch}=await ubusWithSession(c,"uci","changes",{config})
    // Legacy detail endpoints also return [0,{}] for an empty change set.
    if (!Array.isArray(ch.changes) && Object.keys(ch).length) throw new Error(`无法核验 ${config} 暂存状态，未写入`)
    if (ch.changes?.length) throw new Error(`存在未提交的 ${config} 改动，请先处理暂存改动后再保存`)
    let staged=false
    const call:UciCall=(method,args={})=>{
      check()
      if(["set","add","delete"].includes(method))staged=true
      return ubusRaw(c,sid,"uci",method,{config,...args})
    }
    try { await mutate(call) }
    catch(e) {
      if(staged){try{await call("revert")}catch{throw new Error("保存未完成且清理暂存失败，请检查设备")}}
      throw e
    }
    // Once commit has been sent even a timeout may mean success. Never revert or replay it.
    check()
    try { await call("commit") }
    catch { throw new UciSaveError("uncertain",`${config} 提交结果未确认，可能已保存。未发送重启，请返回刷新核实，勿重复提交。`) }
    try {
      check()
      await ubusRaw(c,sid,"rc","init",{name:config,action:"restart"})
    } catch { throw new UciSaveError("restart",`${config} 配置已提交，但重启未确认。请核实服务状态，必要时单独重启，勿重复提交。`) }
  } catch(e) {
    if(e instanceof UciSaveError)throw e
    throw new UciSaveError("notCommitted",`${config} 本次未提交：${sanitizeErrorText(e)}`)
  } finally { uciBusy.delete(key) }
}
// Forms pass the snapshot from which editing started, not a later background refresh.
// Compare only edited fields and never re-send untouched options (particularly credentials).
export async function saveFrpCommon(c: Controller, v: { addr: string; port: string; tls: boolean; token?: string }, base?:FrpInfo["common"]) {
  if (!okHost(v.addr)) throw new Error("服务器地址无效"); if (!okPort(v.port)) throw new Error("服务器端口无效（1-65535）")
  const changed=(["addr","port","tls","token"] as const).filter(k=>v[k]!==undefined && (!base||v[k]!==base[k]))
  if(!changed.length)return
  const token=changed.includes("token")?v.token:undefined
  if (token !== undefined && !/^[\x21-\x7e]{0,128}$/.test(token)) throw new Error("Token 含非法字符")
  const values: Record<string, string> = {}
  if(changed.includes("addr"))values.server_addr=v.addr
  if(changed.includes("port"))values.server_port=v.port
  if(changed.includes("tls"))values.tls_enable=v.tls?"true":"false"
  if(token)values.token=token
  await uciCommit(c,"frpc",async call=>{
    const common=await uciSection(call,"common")
    if(base){
      if(common&&!isRecord(common.values))throw new Error("无法核验服务端配置，请返回刷新")
      const current=frpCommon(common?.values??{})
      if((!common&&(base.addr||base.port||base.token||base.tls))||changed.some(k=>current[k]!==base[k]))throw new Error("服务端配置已改变，请返回刷新后重新编辑")
    }
    if (!common) await call("add",{type:"conf",name:"common",values:{tls_enable:v.tls?"true":"false",...values}})
    else {
      if(Object.keys(values).length)await call("set",{section:"common",values})
      if(token==="" && (!common.values || "token" in common.values))await call("delete",{section:"common",options:["token"]})
    }
  })
}
function frpBase(c:Controller,id:string,base?:FrpProxy){
  const snap=base&&frpSnapshots.get(base)
  if(!okName(id)||id==="common"||!snap||snap.id!==id||snap.source!==overviewSource(c)||!["tcp","udp"].includes(snap.section.type))throw new Error("无法核验原穿透规则，请返回刷新")
  return snap.section
}
async function frpSections(call:UciCall,id?:string,base?:Record<string,any>){
  const current=(await call("get")).values
  if(!isRecord(current)||!Object.values(current).every(isRecord))throw new Error("无法核验现有穿透规则，请刷新后重试")
  if(id && (!base || !Object.prototype.hasOwnProperty.call(current,id) || canonical(current[id])!==canonical(base)))throw new Error("穿透规则已改变，请返回刷新后重新编辑")
  return current
}
export async function saveFrpProxy(c: Controller, p: { id?: string; name: string; type: string; local_ip: string; local_port: string; remote_port: string }, base?:FrpProxy) {
  if (!okName(p.name)) throw new Error("规则名只能含字母数字._-"); if (!["tcp", "udp"].includes(p.type)) throw new Error("类型仅支持 tcp/udp")
  if (!okHost(p.local_ip)) throw new Error("本地 IP 无效"); if (!okPort(p.local_port) || !okPort(p.remote_port)) throw new Error("端口无效（1-65535）")
  if(base && p.id===undefined)throw new Error("规则标识无效")
  const original=p.id===undefined?undefined:frpBase(c,p.id,base)
  const values:Record<string,string>={}
  for(const k of ["name","type","local_ip","local_port","remote_port"] as const){
    if(!original||String(original[k]??"")!==p[k])values[k]=p[k]
  }
  if(!Object.keys(values).length)return
  await uciCommit(c,"frpc",async call=>{
    const current=await frpSections(call,p.id,original)
    if(values.name && Object.entries(current).some(([id,v]:[string,any])=>id!==p.id && v.name===values.name))throw new Error("同名穿透规则已存在，请返回核实或编辑现有规则")
    if(p.id)await call("set",{section:p.id,values})
    else await call("add",{type:"conf",values})
  })
}
export async function deleteFrpProxy(c: Controller, base: FrpProxy) {
  const id=base.id, original=frpBase(c,id,base)
  await uciCommit(c,"frpc",async call=>{
    await frpSections(call,id,original)
    await call("delete",{section:id})
  })
}
function dockerSettings(v:any):DockerSettings {
  if(!isRecord(v)||!isRecord(v.globals)||(v.proxies!==undefined&&!isRecord(v.proxies)))throw new Error("无法核验 Docker 参数，请返回刷新")
  const g=v.globals,p=v.proxies??{}
  return { logLevel: String(g.log_level ?? ""), httpProxy: String(p.http_proxy ?? ""), httpsProxy: String(p.https_proxy ?? ""), noProxy: String(p.no_proxy ?? ""), dataRoot: String(g.data_root ?? "") }
}
export async function loadDockerSettings(c: Controller): Promise<DockerSettings> {
  return dockerSettings((await ubus(c, "uci", "get", { config: "dockerd" })).values)
}
type DockerOptions=Omit<DockerSettings,"dataRoot">
// Scripting does not require a browser URL constructor. Parse authority separately
// so a port in the userinfo/path cannot be mistaken for the proxy endpoint.
function validDockerProxy(value:string):boolean {
  if(value==="")return true
  if(/[^\x21-\x7e]|['"`$;&|<>\\]|%(?![\da-f]{2})/i.test(value))return false
  const match=/^https?:\/\/(?:[a-z\d._~!%()*+,=:-]+@)?(\[[a-f\d:.]+\]|[a-z\d.-]+)(?::(\d{1,5}))?(?:\/[a-z\d._~!%()*+,=:@\/-]*)?(?:\?[a-z\d._~!%()*+,=:@\/?-]*)?$/i.exec(value)
  if(!match || (match[2]!==undefined&&!okPort(match[2])))return false
  const host=match[1]
  return host.startsWith("[") ? host.includes(":") && okHost(host.slice(1,-1)) : okHost(host)
}
export async function saveDockerSettings(c: Controller, s: DockerOptions, base?:DockerOptions) {
  const changed=(["logLevel","httpProxy","httpsProxy","noProxy"] as const).filter(k=>!base||s[k]!==base[k])
  if(!changed.length)return
  if (changed.includes("logLevel")&&!["debug", "info", "warn", "error", "fatal"].includes(s.logLevel)) throw new Error("日志级别无效")
  if (changed.includes("httpProxy")&&!validDockerProxy(s.httpProxy)||changed.includes("httpsProxy")&&!validDockerProxy(s.httpsProxy)) throw new Error("代理地址需为空或有效的 HTTP(S) 地址，端口范围 1–65535")
  if (changed.includes("noProxy")&&!/^[A-Za-z0-9.,:/_-]*$/.test(s.noProxy)) throw new Error("no_proxy 含非法字符")
  await uciCommit(c,"dockerd",async call=>{
    const v=(await call("get")).values,current=dockerSettings(v)
    if(base&&changed.some(k=>current[k]!==base[k]))throw new Error("正在编辑的 Docker 参数已改变，请返回刷新后重新编辑")
    const proxies: Record<string, string> = {}, drop: string[] = []
    for (const [field,key] of [["httpProxy","http_proxy"],["httpsProxy","https_proxy"],["noProxy","no_proxy"]] as const) {
      if(!changed.includes(field))continue
      if(s[field])proxies[key]=s[field]
      else if(v.proxies&&key in v.proxies)drop.push(key)
    }
    if(changed.includes("logLevel"))await call("set",{section:"globals",values:{log_level:s.logLevel}})
    if (Object.keys(proxies).length) {
      if(v.proxies)await call("set",{section:"proxies",values:proxies})
      else await call("add",{type:"proxies",name:"proxies",values:proxies})
    }
    if(drop.length)await call("delete",{section:"proxies",options:drop})
  })
}
export async function saveContainerPolicy(c: Controller, id: string, name: string) {
  if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error("容器标识无效")
  if (!["no", "always", "unless-stopped", "on-failure"].includes(name)) throw new Error("重启策略无效")
  dockerBody(await ubus(c, "docker.container", "update", { id, body: { RestartPolicy: { Name: name } } }))
}

export async function loadDockerOverview(c: Controller): Promise<DockerOverview> {
  const [info, ver, imgs] = await ubusBatch(c, [["docker", "info"], ["docker", "version"], ["docker.image", "list", { query: {} }]])
  const i = dockerBody(info), v = dockerBody(ver), im = imgs ? dockerBody(imgs) : undefined
  if (!isRecord(i) || !isRecord(v)) throw new Error("Docker 概览响应无效")
  const metric=(n:unknown)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0?n:undefined
  const field=(s:unknown)=>typeof s==="string"?s.trim():""
  const version=field(v.Version)||field(i.ServerVersion), api=field(v.ApiVersion)
  const containers=metric(i.Containers),running=metric(i.ContainersRunning),threads=metric(i.NGoroutines),memTotal=metric(i.MemTotal)
  if(!version&&!api&&[containers,running,threads,memTotal,metric(i.Images)].every(n=>n===undefined))throw new Error("Docker 概览响应无效")
  const mirrors = Array.isArray(i.RegistryConfig?.Mirrors) ? i.RegistryConfig.Mirrors.map(String) : undefined
  return {
    version, api, threads, memTotal, containers, running, mirrors,
    root: field(i.DockerRootDir), index: field(i.IndexServerAddress), images: Array.isArray(im) ? im.length : metric(i.Images),
  }
}

export async function loadContainerDetail(c: Controller, id: string): Promise<DockerContainerDetail> {
  if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error("容器标识无效")
  const b = dockerBody(await ubus(c, "docker.container", "inspect", { id, query: {} }))
  if (!isRecord(b) || typeof b.Id!=="string" || !b.Id.startsWith(id) || !/^[0-9a-f]{12,64}$/.test(b.Id) ||
      !["created","running","paused","restarting","removing","exited","dead"].includes(b.State?.Status) ||
      (b.State.Paused!==undefined && typeof b.State.Paused!=="boolean")) throw new Error("Docker 容器标识或状态无效")
  const ports = Object.entries(b.NetworkSettings?.Ports ?? {}).map(([k, v]: [string, any]) => v?.[0]?.HostPort ? `${v[0].HostPort}→${k}` : k).join(", ")
  const cmd = [b.Path, ...(Array.isArray(b.Args) ? b.Args : [])].filter(Boolean).join(" ")
  return {
    id: b.Id, name: typeof b.Name==="string" ? b.Name.replace(/^\//, "") : "", state: b.State.Status, image: String(b.Config?.Image ?? ""),
    network: String(b.HostConfig?.NetworkMode ?? ""), ports, command: cmd, created: Date.parse(b.Created) || 0, paused: b.State.Paused===true || b.State.Status==="paused", policy: typeof b.HostConfig?.RestartPolicy?.Name==="string" ? b.HostConfig.RestartPolicy.Name || "no" : "",
  }
}
export async function dockerContainerOp(c: Controller, id: string, op: "pause" | "unpause" | "kill" | "remove" | "force-remove") {
  if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error("容器标识无效")
  if (!["pause","unpause","kill","remove","force-remove"].includes(op)) throw new Error("容器动作无效")
  if (op === "pause" || op === "unpause") dockerBody(await ubus(c, "docker.container", op, { id }))
  else if (op === "kill") dockerBody(await ubus(c, "docker.container", "kill", { id, query: {} }))
  else dockerBody(await ubus(c, "docker.container", "remove", { id, query: op === "force-remove" ? { force: "true" } : {} }))
}
export async function loadDockerImages(c: Controller): Promise<DockerImage[]> {
  const [imgs, ctrs] = await ubusBatch(c, [["docker.image", "list", { query: {} }], ["docker.container", "list", { query: { all: "true" } }]])
  const list = dockerBody(imgs), cs = dockerBody(ctrs)
  if (!Array.isArray(list) || !Array.isArray(cs)) throw new Error("Docker 镜像或容器列表响应无效")
  const imageId=(id:unknown)=>typeof id==="string"&&/^(?:sha256:[0-9a-f]{64}|[0-9a-f]{12,64})$/.test(id)
  if(list.length && cs.some(k=>!imageId(k?.ImageID)||typeof k.Id!=="string"||!/^[0-9a-f]{12,64}$/.test(k.Id)))throw new Error("无法核验镜像的容器引用")
  return list.map((x: any): DockerImage => {
    if(!imageId(x?.Id) || (x.RepoTags!==null && (!Array.isArray(x.RepoTags)||x.RepoTags.some((tag:unknown)=>typeof tag!=="string"||!tag.trim()))))throw new Error("Docker 镜像标识或标签无效")
    // A daemon may return the digest with or without the sha256 prefix. Treat
    // a matching abbreviated digest conservatively as a possible reference.
    const digest=x.Id.replace(/^sha256:/,"")
    const refs=cs.filter(k=>{
      const image=k.ImageID.replace(/^sha256:/,"")
      return image.startsWith(digest)||digest.startsWith(image)
    }).sort((a,b)=>a.Id.localeCompare(b.Id))
    return {
      id: x.Id, tags: x.RepoTags??[], size: num(x.Size), created: num(x.Created) * 1000,
      containers: refs.map(k=>Array.isArray(k.Names)&&typeof k.Names[0]==="string"&&k.Names[0].replace(/^\//,"")||k.Id.slice(0,12)), containerIds: refs.map(k=>k.Id),
    }
  })
}
export async function dockerImageRemove(c: Controller, id: string, force: boolean) {
  if (!/^sha256:[0-9a-f]{64}$/.test(id) && !/^[0-9a-f]{12,64}$/.test(id)) throw new Error("镜像标识无效")
  dockerBody(await ubus(c, "docker.image", "remove", { id, query: force ? { force: "true" } : {} }))
}

export interface Pkg { name: string; version: string; size: number; desc: string; installed: boolean; upgradeTo?: string }
const PKG = "/usr/libexec/package-manager-call"
class PackageDeniedError extends Error {}
const okPkg = (n: string) => /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(n)
async function pkgExec(c: Controller, args: string[], timeoutSec = 60, beforeSend?: () => void): Promise<string> {
  const check=sourceGuard(c), read=args[0]==="list-installed"||args[0]==="list-available"
  for (let attempt = 0; attempt < 2; attempt++) {
    check()
    let sid = sessions[c.id]?.sid
    if (!sid || sessions[c.id].auth !== overviewSource(c) || Date.now() - sessions[c.id].at > 50 * 60 * 1000) sid = await wrtLogin(c)
    check()
    beforeSend?.()
    const body = `sessionid=${enc(sid)}&command=${enc([PKG, ...args].join(" "))}&stderr=1`
    const r = await fetch(c.url + "/cgi-bin/cgi-exec", {
      method: "POST", handleRedirect:noRedirect, headers: { ...customHeaders(c,"luci"), "Content-Type": "application/x-www-form-urlencoded" }, body, allowInsecureRequest: true, timeout: timeoutSec,
    } as any)
    check()
    if (r.status === 403) {
      if(sessions[c.id]?.sid===sid) delete sessions[c.id]
      if(read && attempt===0) continue
      throw new PackageDeniedError("没有权限执行软件包命令")
    }
    if (!r.ok) throw new Error(`请求失败 HTTP ${r.status}`)
    const text=await r.text()
    check()
    return text
  }
  throw new Error("请求失败")
}
function parsePkgs(text: string, installed: boolean): Pkg[] {
  let arr: any[]
  try { arr = JSON.parse(text) } catch { throw new Error("软件包列表格式无法识别") }
  if (!Array.isArray(arr) || arr.some(x=>typeof x?.name!=="string"||!x.name)) throw new Error("软件包列表格式无法识别")
  return arr.map((x: any): Pkg => ({
    name: String(x.name ?? ""), version: typeof x.version === "string" ? x.version : "", size: num(installed ? x["installed-size"] : x["file-size"]),
    desc: String(x.description ?? "").slice(0, 400), installed,
  })).filter(x => x.name)
}
export async function loadInstalledPkgs(c: Controller): Promise<Pkg[]> {
  const list = parsePkgs(await pkgExec(c, ["list-installed"], 90), true)
  list.sort((a, b) => a.name.localeCompare(b.name))
  return list
}
const availableCache: Record<string, { at: number; list: Pkg[] }> = {}
const availableReads=new Map<string,object>()
function invalidateAvailable(key:string){availableReads.delete(key);delete availableCache[key]}
export async function loadAvailablePkgs(c: Controller, force = false): Promise<Pkg[]> {
  const key=overviewSource(c), hit = availableCache[key]
  if (!force && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.list
  const read={}
  availableReads.set(key,read)
  let list:Pkg[]
  try {
    list=parsePkgs(await pkgExec(c, ["list-available"], 120), false)
    list.sort((a, b) => a.name.localeCompare(b.name))
    if(overviewSource(c)!==key)throw changedSource()
    if(availableReads.get(key)!==read)return list
  } finally { if(availableReads.get(key)===read)availableReads.delete(key) }
  const keys = Object.keys(availableCache)
  if (!availableCache[key] && keys.length >= 8) { const oldest = keys.find(k => k !== key); if (oldest) delete availableCache[oldest] }
  availableCache[key] = { at: Date.now(), list }
  return list
}
// No solver result is supplied by list-available. Only compare plain numeric releases,
// opkg epochs and numeric -N/-rN revisions. Do not guess prerelease, hash or vendor order.
function newerPackageVersion(installed:string, candidate:string):boolean {
  const numeric=/^(?:(\d+):)?(\d+(?:\.\d+)*)(?:-(r?)(\d+))?$/
  const a=numeric.exec(installed),b=numeric.exec(candidate)
  if(!a||!b)return false
  const left=[a[1]??"0",...a[2].split(".")], right=[b[1]??"0",...b[2].split(".")]
  for(let i=0;i<Math.min(left.length,right.length);i++){
    const x=left[i],y=right[i]
    if(x===y)continue
    // apk can order zero-prefixed components as strings rather than integers.
    if(i>1 && (x.startsWith("0")||y.startsWith("0")) && y<=x)return false
    return Number.isSafeInteger(+x)&&Number.isSafeInteger(+y)&&+y>+x
  }
  if(left.length!==right.length)return right.length>left.length
  if(a[3]!==undefined&&b[3]!==undefined&&a[3]!==b[3])return false
  const old=Number(a[4]??0),next=Number(b[4]??0)
  return Number.isSafeInteger(old)&&Number.isSafeInteger(next)&&next>old
}
export function upgradablePkgs(installed: Pkg[], available: Pkg[]): Pkg[] {
  // The actual upgrade command names a package, not a feed or a version.
  const av = new Map<string,string>()
  for(const p of available)av.set(p.name,av.has(p.name)&&av.get(p.name)!==p.version?"":p.version)
  const updates:Pkg[]=[]
  for(const p of installed){
    const version=av.get(p.name)
    if(version&&version!==p.version&&newerPackageVersion(p.version,version))updates.push({...p,upgradeTo:version})
  }
  return updates
}
export function filterPkgs(list: Pkg[], q: string, limit = 100, offset = 0): { items: Pkg[]; total: number } {
  const k = q.trim().toLowerCase()
  if (!k) return { items: list.slice(offset, offset + limit), total: list.length }
  // Keep Array.slice coercion/negative-index semantics outside ordinary paging.
  if (!Number.isInteger(limit) || !Number.isInteger(offset) || limit < 0 || offset < 0) {
    const hit = list.filter(p => p.name.toLowerCase().includes(k) || p.desc.toLowerCase().includes(k))
    return { items: hit.slice(offset, offset + limit), total: hit.length }
  }
  const items: Pkg[] = []
  let total = 0
  for (const p of list) {
    if (k && !p.name.toLowerCase().includes(k) && !p.desc.toLowerCase().includes(k)) continue
    if (total >= offset && items.length < limit) items.push(p)
    total++
  }
  return { items, total }
}
export interface PkgResult { code: number; out: string }
// Own the whole transaction, including post-confirmation list checks. A native
// destination can be recreated while the previous CGI request is still in flight.
const packageWrites=new Set<string>()
async function pkgOp(c: Controller, args: string[], preflight?: () => Promise<void>, beforeSend?: () => void): Promise<PkgResult> {
  const key=overviewSource(c),check=sourceGuard(c)
  if(packageWrites.has(key))throw new Error("已有软件包操作进行中，请等待完成后刷新核实")
  packageWrites.add(key)
  invalidateAvailable(key)
  let text:string, sent=false
  try {
    if(preflight)await preflight()
    check()
    text=await pkgExec(c,args,300,()=>{check();beforeSend?.();sent=true})
  } catch(e) {
    if(sent && !(e instanceof PackageDeniedError))throw new Error(`软件包操作结果未确认，请先刷新核实，勿重复提交。${sanitizeErrorText(e)}`)
    throw e
  } finally { invalidateAvailable(key);packageWrites.delete(key) }
  try {
    const j=JSON.parse(text)
    if(Number.isSafeInteger(j?.code))return {code:j.code,out:[j.stdout,j.stderr].filter(Boolean).join("\n").slice(0,3000)}
  } catch {}
  return {code:255,out:"软件包操作未返回有效结果，请刷新核实"}
}
export async function pkgUpdateLists(c: Controller) { return pkgOp(c, ["update"]) }
export async function pkgInstall(c: Controller, names: string[]) { if (!names.length || !names.every(okPkg)) throw new Error("软件包名称无效"); return pkgOp(c, ["install", ...names]) }
export async function pkgRemove(c: Controller, expected: Pkg[], current: () => Pkg[] | undefined) {
  const names=expected.map(p=>p.name)
  if(!names.length || new Set(names).size!==names.length || expected.some(p=>!p.installed||!p.name||!okPkg(p.name)||!p.version))throw new Error("软件包名称或安装版本无效")
  function verify(actual:Pkg[]|undefined){
    if(!actual || expected.some(p=>{
      const matches=actual.filter(x=>x.name===p.name)
      return matches.length!==1 || !matches[0].installed || matches[0].version!==p.version
    }))throw new Error("卸载确认已过期或安装版本已改变，未卸载，请刷新后重新确认")
  }
  return pkgOp(c,["remove",...names],async()=>{
    verify(current())
    let installed:Pkg[]
    try { installed=await loadInstalledPkgs(c) }
    catch { throw new Error("无法核验安装版本，未卸载，请刷新后重新确认") }
    verify(installed)
  },()=>verify(current()))
}
// The CGI command takes only names. Revalidate the exact approved versions using
// fresh lists after confirmation, including the complete set for upgrade-all.
export async function pkgUpgrade(c: Controller, expected: Pkg[], all: boolean, current: () => Pkg[] | undefined) {
  const names=expected.map(p=>p.name)
  if (!names.length || !names.every(okPkg) || new Set(names).size!==names.length) throw new Error("软件包名称无效")
  const check=sourceGuard(c)
  function verify(actual:Pkg[]|undefined){
    check()
    const candidates=new Map(actual?.map(p=>[p.name,p]))
    if(!actual || (all && actual.length!==expected.length) || expected.some(p=>{
      const next=candidates.get(p.name)
      return !next || next.version!==p.version || next.upgradeTo!==p.upgradeTo
    }))throw new Error("升级确认已过期或候选已改变，未升级，请刷新后重新确认")
  }
  return pkgOp(c,["upgrade",...names],async()=>{
    verify(current())
    let installed:Pkg[],available:Pkg[]
    try { [installed,available]=await Promise.all([loadInstalledPkgs(c),loadAvailablePkgs(c,true)]) }
    catch { throw new Error("无法核验软件包版本，未升级，请刷新后重新确认") }
    verify(upgradablePkgs(installed,available))
  },()=>verify(current()))
}

export async function loadDiskUsage(c: Controller): Promise<DiskUsage | null> {
  return mountUsage(await ubus(c,"luci","getMountPoints"))
}
