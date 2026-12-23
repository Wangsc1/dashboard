import type { Controller } from "./api"
const HOME_ROWS = {
  traffic: ["up", "down"], cpu: ["cpu"], resources: ["ram", "load"], disk: ["disk"], connections: ["connections"],
} as const
export type HomeRow = keyof typeof HOME_ROWS
export type HomeCardId = typeof HOME_ROWS[HomeRow][number]
export interface HomeLayout { order: HomeRow[]; hidden: HomeCardId[]; reversed: HomeRow[] }
const HOME_ORDER = Object.keys(HOME_ROWS) as HomeRow[]
const HOME_CARDS = Object.values(HOME_ROWS).flat()

// Keep hidden cards in their original slots so showing one never resets the order.
export function homeRowCards(layout: HomeLayout, row: HomeRow): HomeCardId[] {
  const cards = [...HOME_ROWS[row]]
  return layout.reversed.includes(row) ? cards.reverse() : cards
}
function normalizeHomeLayout(layout: HomeLayout): HomeLayout {
  const order = Array.isArray(layout.order) ? layout.order.filter(row => HOME_ORDER.includes(row)) : []
  const hidden = HOME_CARDS.filter(card => Array.isArray(layout.hidden) && layout.hidden.includes(card))
  const reversed = !order.length && !Array.isArray(layout.reversed) ? [...DEFAULTS.homeLayout.reversed] : HOME_ORDER.filter(row => HOME_ROWS[row].length > 1 && Array.isArray(layout.reversed) && layout.reversed.includes(row))
  return { order: [...new Set([...order, ...HOME_ORDER])], hidden: hidden.length === HOME_CARDS.length ? [] : hidden, reversed }
}
function copyHomeLayout({ order, hidden, reversed }: HomeLayout): HomeLayout {
  return { order: [...order], hidden: [...hidden], reversed: [...reversed] }
}

export interface Preferences {
  theme: "system" | "light" | "dark"; connectionStyle: "standard" | "compact"; proxyStyle: "list" | "compact"
  collapseGesture: boolean; delayGreen: number; delayRed: number
  showHidden: boolean; customIcons: boolean; groupIcons: Record<string, string>
  disconnectOnSwitch: boolean; interruptOnRuleDisable: boolean
  defaultPage: "overview" | "proxies" | "rules" | "connections" | "more"
  homeLayout: HomeLayout
  nestedDelay: boolean; nodeSort: "default" | "delay" | "name" | "nameDesc" | "delayDesc"; showGlobal: boolean
  headersEnabled: boolean; requestTimeout: number; testURL: string; testTimeout: number; logLimit: number; detailedAPI: boolean
}
export const DEFAULTS: Preferences = {
  theme: "system", connectionStyle: "standard", proxyStyle: "list", collapseGesture: false,
  delayGreen: 240, delayRed: 500, showHidden: false, customIcons: true, groupIcons: {},
  disconnectOnSwitch: false, interruptOnRuleDisable: false, defaultPage: "overview",
  homeLayout: { order: [...HOME_ORDER], hidden: [], reversed: ["traffic"] },
  headersEnabled: true, nestedDelay: false, nodeSort: "default", showGlobal: false, requestTimeout: 8,
  testURL: "https://www.gstatic.com/generate_204", testTimeout: 5000, logLimit: 500, detailedAPI: false,
}
const KEY = "dashboard_preferences_v140"
const listeners = new Set<() => void>()
export function subscribePreferences(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
// Storage persists asynchronously. Keep an accepted write visible to this instance
// instead of rereading an older persisted value during navigation/subscriber updates.
let preferenceSnapshot: Preferences | undefined
export function getPreferences(): Preferences {
  if (!preferenceSnapshot) preferenceSnapshot = normalizePreferences(Storage.get<Partial<Preferences>>(KEY) ?? {})
  return { ...preferenceSnapshot, groupIcons: { ...preferenceSnapshot.groupIcons }, homeLayout: copyHomeLayout(preferenceSnapshot.homeLayout) }
}
export function normalizePreferences(raw: Partial<Preferences>): Preferences {
  const p = { ...DEFAULTS }
  for (const k of Object.keys(DEFAULTS) as (keyof Preferences)[]) {
    const v = raw[k]
    if (typeof v === typeof DEFAULTS[k] && v !== null) (p as any)[k] = v
  }
  for (const [k, choices] of Object.entries({ theme: ["system", "light", "dark"], connectionStyle: ["standard", "compact"], proxyStyle: ["list", "compact"], defaultPage: ["overview", "proxies", "rules", "connections", "more"], nodeSort: ["default", "name", "nameDesc", "delay", "delayDesc"] })) {
    if (!choices.includes((p as any)[k])) (p as any)[k] = (DEFAULTS as any)[k]
  }
  for (const [k, min, max] of [["requestTimeout", 1, 30], ["testTimeout", 1000, 10000], ["logLimit", 100, 2000], ["delayGreen", 0, 9999], ["delayRed", 1, 10000]] as [keyof Preferences, number, number][]) {
    if (!Number.isInteger(p[k]) || Number(p[k]) < min || Number(p[k]) > max) (p as any)[k] = DEFAULTS[k]
  }
  if (p.delayGreen >= p.delayRed) { p.delayGreen = DEFAULTS.delayGreen; p.delayRed = DEFAULTS.delayRed }
  if (!/^https?:\/\/[^\s]+$/i.test(p.testURL) || /https?:\/\/[^/]*@/i.test(p.testURL)) p.testURL = DEFAULTS.testURL
  p.homeLayout = normalizeHomeLayout(p.homeLayout)
  if (Array.isArray(p.groupIcons) || typeof p.groupIcons !== "object") p.groupIcons = {}
  p.groupIcons = Object.fromEntries(Object.entries(p.groupIcons).filter(([k, v]) => k.length <= 200 && typeof v === "string" && /^[A-Za-z0-9.]+$/.test(v)))
  return p
}
export function savePreferences(patch: Partial<Preferences>) {
  const p = normalizePreferences({ ...getPreferences(), ...patch })
  if (!Storage.set(KEY, p)) throw new Error("本地设置保存失败")
  preferenceSnapshot = p
  // The write has succeeded. Maintenance or one failed UI listener must not
  // block the other pages or turn an accepted write into a save-failed alert.
  try { trimLogs(p.logLimit) } catch {}
  for (const fn of [...listeners]) {
    if (!listeners.has(fn)) continue
    try { fn() } catch {}
  }
}
export type LogLevel = "info" | "success" | "warning" | "error"
export interface AppLog { id: string; at: number; level: LogLevel; category: "NETWORK" | "CONFIG" | "APP"; title: string; detail: string; count: number }
const LOG_KEY = "dashboard_logs_v140"

const EVENTS = {
  login: "路由器登录", discovery: "自动获取代理配置", manual: "手动代理配置解析", test: "策略组测速", api: "控制器 API", ubus: "路由器 API",
  start: "脚本启动", fallback: "组测速回退逐节点测速", config: "内核配置更新", controller: "控制器保存", remove: "控制器删除", switch: "切换控制器", cache: "清除图片缓存",
} as const
export type LogEvent = keyof typeof EVENTS
function readLogs(): AppLog[] {
  const logs = Storage.get<AppLog[]>(LOG_KEY)
  if (!Array.isArray(logs)) return []
  return logs.filter(l => l && typeof l.id === "string" && typeof l.title === "string" && typeof l.detail === "string" &&
    Number.isFinite(l.at) && Math.abs(l.at) <= 8640000000000000 && Number.isSafeInteger(l.count) && l.count > 0 &&
    ["info", "success", "warning", "error"].includes(l.level) && ["NETWORK", "CONFIG", "APP"].includes(l.category))
}
export function getLogs(): AppLog[] {
  try { return readLogs() } catch { return [] }
}
export function trimLogs(limit = getPreferences().logLimit) {
  const logs = getLogs(); if (logs.length > limit) Storage.set(LOG_KEY, logs.slice(-limit))
}
export function clearLogs() { Storage.remove(LOG_KEY) }
export function recordEvent(event: LogEvent, ok: boolean, options: { status?: number; duration?: number; operation?: "GET" | "PATCH" | "PUT" | "DELETE" | "POST"; route?: "configs" | "connections" | "proxies" | "rules" | "version" | "delay" | "other"; warning?: boolean } = {}) {
  // Diagnostic storage must never change the result of a controller operation.
  try { appendEvent(event, ok, options) } catch {}
}
function appendEvent(event: LogEvent, ok: boolean, options: NonNullable<Parameters<typeof recordEvent>[2]>) {
  if (!Object.prototype.hasOwnProperty.call(EVENTS, event)) return
  const p = getPreferences()

  if ((event === "api" || event === "ubus") && ok && !p.detailedAPI && (!options.operation || options.operation === "GET" || event === "ubus")) return
  const level: LogLevel = event === "start" ? "info" : options.warning ? "warning" : ok ? "success" : "error"
  const detail = [["GET", "PATCH", "PUT", "DELETE", "POST"].includes(options.operation ?? "") ? options.operation : "", ["configs", "connections", "proxies", "rules", "version", "delay", "other"].includes(options.route ?? "") ? options.route : "",
    Number.isInteger(options.status) ? `HTTP ${options.status}` : "",
    Number.isFinite(options.duration) ? `${Math.max(0, Math.round(options.duration!))} ms` : ""].filter(Boolean).join(" · ")
  const title = EVENTS[event] + (event === "start" || event === "fallback" ? "" : ok ? "成功" : "失败")
  const category = event === "config" ? "CONFIG" : ["api", "ubus", "login", "discovery", "manual", "test"].includes(event) ? "NETWORK" : "APP"
  const logs = readLogs(), now = Date.now()
  const prior = logs.slice().reverse().find(x => x.title === title && x.level === level && x.detail.replace(/\d+ ms/g, "") === detail.replace(/\d+ ms/g, "") && now - x.at < 60000)
  if (prior) { prior.at = now; prior.count++; prior.detail = detail; logs.splice(logs.indexOf(prior), 1); logs.push(prior) }
  else logs.push({ id: now.toString(36) + Math.random().toString(36).slice(2, 7), at: now, level, category, title, detail, count: 1 })
  Storage.set(LOG_KEY, logs.slice(-p.logLimit))
}
export function logTime(at: number) { const d = new Date(at); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, "0")).join(":") + "." + String(d.getMilliseconds()).padStart(3, "0") }
export function exportLogs() { return getLogs().map(l => `${new Date(l.at).toISOString()} [${l.level}] ${l.category} ${l.title}${l.count > 1 ? ` ×${l.count}` : ""}${l.detail ? " — " + l.detail : ""}`).join("\n") }

const headerListeners = new Set<() => void>()
export function subscribeHeaders(fn: () => void) { headerListeners.add(fn); return () => { headerListeners.delete(fn) } }
function headersChanged() {
  for (const fn of [...headerListeners]) { try { fn() } catch {} }
}
const HEADERS_KEY = "dashboard_headers_v140"
export function legacyHeaders() {
  try { return parseHeaders(Keychain.get(HEADERS_KEY) ?? "{}") } catch { return {} }
}
export function parseHeaders(text: string): Record<string, string> {
  let obj: any
  try { obj = JSON.parse(text) } catch { throw new Error("请输入 JSON 对象，例如 {\"X-Client\":\"dashboard\"}") }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("请求头必须是 JSON 对象")
  const out: Record<string, string> = Object.create(null)
  const seen = new Set<string>()
  for (const [k, v] of Object.entries(obj)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) || typeof v !== "string" || /[\x00-\x08\x0a-\x1f\x7f]/.test(v)) throw new Error("请求头名称或值无效")
    if (["authorization", "cookie", "host", "content-type", "content-length", "connection", "proxy-authorization"].includes(k.toLowerCase())) throw new Error("认证及传输请求头由脚本管理，不可覆盖")
    if (seen.has(k.toLowerCase())) throw new Error("Key 不能重复")
    seen.add(k.toLowerCase())
    out[k] = v
  }
  return out
}
export type HeaderChannel = "luci" | "kernel"
type HeaderRecord = { target:string; headers:Record<string,string>; enabled:boolean; version:string }
const profiles = new Map<string,HeaderRecord | null>()
const headerKey = (id:string,channel:HeaderChannel) => `dashboard_headers_v2_${channel}_${id}`
function headerTarget(c:Controller,channel:HeaderChannel) {
  return JSON.stringify([c.kind,c.url,c.username,...(channel==="kernel"?[c.plugin,c.auto,c.cport,!!c.chttps]:[])])
}
export function headerProfile(c:Controller,channel:HeaderChannel):HeaderRecord {
  const key=headerKey(c.id,channel), target=headerTarget(c,channel)
  let profile=profiles.get(key)
  if(profile===undefined){
    const raw=Keychain.get(key)
    if(raw){
      try {
        const stored=JSON.parse(raw)
        if(typeof stored.target==="string"&&typeof stored.version==="string")profile={target:stored.target,headers:parseHeaders(JSON.stringify(stored.headers)),enabled:stored.enabled===true,version:stored.version}
      } catch { /* Invalid records cannot supply request headers. */ }
    }
    profiles.set(key,profile??null)
  }
  return profile?.target===target?profile:{target,headers:{},enabled:false,version:""}
}
export function customHeaders(c:Controller,channel:HeaderChannel) {
  const profile=headerProfile(c,channel)
  return profile.enabled?{...profile.headers}:{}
}
export function identityVersion() {
  return Date.now().toString(36)+"-"+Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2)
}
export function saveHeaders(c:Controller,channel:HeaderChannel,text:string,enabled=true) {
  const headers=parseHeaders(text), previous=headerProfile(c,channel)
  if(previous.enabled===enabled&&JSON.stringify(previous.headers)===JSON.stringify(headers))return
  const changed=JSON.stringify(previous.enabled?previous.headers:{})!==JSON.stringify(enabled?headers:{})
  const next={target:previous.target,headers,enabled,version:changed?identityVersion():previous.version}
  const key=headerKey(c.id,channel)
  if(!Keychain.set(key,JSON.stringify(next)))throw new Error("请求头保存失败")
  profiles.set(key,next)
  if(changed)headersChanged()
}
export function clearControllerHeaders(id:string) {
  let ok=true
  for(const channel of ["kernel","luci"] as const){
    const key=headerKey(id,channel)
    profiles.delete(key)
    try{if(!Keychain.remove(key)&&Keychain.get(key)!=null)ok=false}catch{ok=false}
  }
  return ok
}

export const controllerHealth: Record<string, boolean | undefined> = {}

const IMAGE_INDEX = "dashboard_image_index_v140"
function imageKeys(): string[] {
  const keys = Storage.get<string[]>(IMAGE_INDEX)
  if (!Array.isArray(keys)) return []
  return [...new Set(keys.filter(k => typeof k === "string" && k.startsWith("dashboard_image_v140_")))]
}
let imageGeneration = 0
const pendingIcons = new Map<string, Promise<any>>()
const decodedIcons = new Map<string, any>()
function iconKey(url: string): string | null {
  if (!/^https:\/\//i.test(url) || /[?#]/.test(url) || /^https:\/\/[^/]*@/i.test(url)) return null
  return "dashboard_image_v140_" + encodeURIComponent(url)
}
function rememberIcon(key: string, image: any) {
  if (!image) return
  if (!decodedIcons.has(key) && decodedIcons.size >= 100) decodedIcons.delete(decodedIcons.keys().next().value!)
  decodedIcons.set(key, image)
}
// Synchronous, cache-only read for the first frame; validation is shared with downloads.
export function readCachedIcon(url: string): any {
  const key = iconKey(url)
  if (!key) return null
  if (decodedIcons.has(key)) return decodedIcons.get(key)
  try {
    const data = Storage.getData(key)
    const image = data ? UIImage.fromData(data) : null
    rememberIcon(key, image)
    return image
  } catch { return null }
}
export async function cachedIcon(url: string): Promise<any> {
  const key = iconKey(url)
  if (!key) return null
  const image = readCachedIcon(url)
  if (image) return image
  const pending = pendingIcons.get(key)
  if (pending) return pending
  const request = loadIcon(url, key, imageGeneration)
  pendingIcons.set(key, request)
  try { return await request } finally { if (pendingIcons.get(key) === request) pendingIcons.delete(key) }
}
async function loadIcon(url: string, key: string, generation: number): Promise<any> {
  const r = await fetch(url, { timeout: getPreferences().requestTimeout })
  if (!r.ok) return null
  const content = r.headers.get("content-type") ?? ""
  if (!content.startsWith("image/")) return null
  const bytes = await r.data()
  const image = UIImage.fromData(bytes)
  if (image && generation === imageGeneration) {
    rememberIcon(key, image)
    try {
      const keys = imageKeys().filter(k => k !== key)
      const retained = keys.slice(-99)
      if (Storage.set(IMAGE_INDEX, [...retained, key])) {
        Storage.setData(key, bytes)
        for (const old of keys.slice(0, keys.length - retained.length)) {
          Storage.remove(old); decodedIcons.delete(old)
        }
      }
    } catch { /* The decoded image is still usable in memory. */ }
  }
  return image
}
export function clearImageCache() {
  imageGeneration++
  // New reads must not join a pre-clear download. Its generation still prevents
  // stale bytes from being persisted when that download eventually completes.
  pendingIcons.clear()
  decodedIcons.clear()
  const keys = imageKeys()
  for (const k of keys) Storage.remove(k)
  Storage.remove(IMAGE_INDEX); recordEvent("cache", true)
  return keys.length
}

export const NODE_SORT_OPTIONS: [Preferences["nodeSort"], string][] = [["default", "默认（按配置排序）"], ["name", "按名称升序"], ["nameDesc", "按名称降序"], ["delay", "按测速延迟升序"], ["delayDesc", "按测速延迟降序"]]
