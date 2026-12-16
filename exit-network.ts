import { Device } from "scripting"
import { checkPhoneExit, ExitInfo, validExitAddress } from "./api"

const PRIVACY_KEY = "dashboard_exit_mask_v1"
export function exitPrivacy() {
  try { return Storage.get(PRIVACY_KEY) !== false } catch { return true }
}
export function saveExitPrivacy(value: boolean) {
  try { return Storage.set(PRIVACY_KEY,value) } catch { return false }
}
function expanded(ip: string) {
  if (!ip.includes(":")) return ip
  const [head,tail] = ip.toLowerCase().split("::")
  const left = head ? head.split(":") : [], right = tail ? tail.split(":") : []
  return [...left,...Array(8-left.length-right.length).fill("0"),...right].map(n=>n.padStart(4,"0")).join(":")
}
export function displayExitIP(ip: string, masked: boolean) {
  if (!validExitAddress(ip)) return "—"
  if (!masked) return ip
  return ip.includes(":") ? expanded(ip).split(":").slice(0,4).join(":")+"::/64" : ip.split(".").slice(0,2).join(".")+".x.x"
}
function tunnelPresent(): boolean | null {
  try {
    return Object.entries(Device.networkInterfaces()).some(([name,rows])=>
      /(utun|ipsec|tun|tap|ppp|wg|wireguard)/i.test(name) && rows.some(row=>!row.isInternal && row.family==="IPv4"))
  } catch { return null }
}
async function compareExit(signal: AbortController["signal"]) {
  try {
    const response=await fetch("https://ip.3322.net/",{headers:{},signal,timeout:4,handleRedirect:async()=>null})
    if (!response.ok) return ""
    const other=(await response.text()).trim()
    return validExitAddress(other) ? other : ""
  } catch { return "" }
}
export function exitAssessment(info: ExitInfo, other: string, tunnel: boolean | null) {
  const names=`${info.isp} ${info.org}`
  const hosting=/数据中心|amazon|google|tencent|alibaba|cloudflare|idc|dmit|vultr|digitalocean|linode|ovh/i.test(names)
  const home=/电信|移动|联通|宽带|comcast|verizon|chinanet|家庭|住宅/i.test(names)
  const provider=/vpn|proxy|tunnel|虚拟|加速器|节点/i.test(names)
  const split=!!other && expanded(other)!==expanded(info.ip)
  const overseas=!other && !!info.countryCode && info.countryCode!=="CN"
  const proxy=split||overseas
  const evidence=(split?50:overseas?45:0)+(tunnel?40:0)+(provider?35:hosting?25:0)-(home&&!hosting?20:0)
  const connected=evidence>=60 || (proxy&&tunnel===true)
  const vpn=connected?"已连接":split?"分流代理":overseas?"代理":"未连接"
  const base=50+(hosting?30:0)+(provider?20:0)-(home?20:0)
  const confidence=evidence>0?Math.min(95,base+evidence):Math.max(5,base)
  const regional=["RU","IN","UA"].includes(info.countryCode)
  const risk=(connected||proxy?confidence/2:0)+(hosting?20:0)-(home?15:0)+(regional?25:0)
  const score=Math.round(Math.max(0,Math.min(100,risk)))
  const line=`${risk<50?"原生":"非原生"} · ${home?"家宽":"非家宽"}`
  const comparison=!other?"未取得对照地址":other.includes(":")!==info.ip.includes(":")?"地址族不同":split?"不同":"相同"
  return {vpn,line,score,comparison}
}
export type ExitReport = ExitInfo & ReturnType<typeof exitAssessment>
export async function inspectExit(signal: AbortController["signal"]): Promise<ExitReport> {
  const [info,other]=await Promise.all([checkPhoneExit(signal).catch(()=>null),compareExit(signal)])
  if (!info || signal.aborted) throw new Error("未获得出口信息")
  return {...info,...exitAssessment(info,other,tunnelPresent())}
}
