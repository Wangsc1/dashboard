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
      /^(utun|ipsec|tun|tap|ppp|wg|wireguard)/i.test(name) && rows.some(row=>!row.isInternal && !!row.address))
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
  const hosting=/数据中心|\bIDC\b|amazon|google cloud|tencent cloud|alibaba cloud|cloudflare|dmit|vultr|digitalocean|linode|\bovh\b|hosting|datacenter/i.test(names)
  const home=/电信|移动|联通|宽带|comcast|verizon|chinanet|residential|broadband/i.test(names)
  const proxy=/\bvpn\b|proxy|tunnel|加速器/i.test(names)
  const comparable=!!other && other.includes(":")===info.ip.includes(":")
  const split=comparable && expanded(other)!==expanded(info.ip)
  const vpn=[tunnel?"检测到隧道接口":"",split?"疑似分流":"",proxy?"代理服务商特征":""].filter(Boolean).join(" · ") ||
    (comparable && tunnel===false ? "未见明显特征" : "无法确定")
  const line=proxy?"代理网络特征":hosting?"数据中心特征":home?"疑似家宽":"未知"
  // This is a local signal score, not a probability, a reputation lookup or proof of native routing.
  const evidence=(split?50:0)+(tunnel?40:0)+(proxy?35:hosting?25:0)-(home&&!hosting?20:0)
  const confidence=Math.min(95,50+(hosting?30:0)+(proxy?20:0)-(home?20:0)+Math.max(0,evidence))
  const proxySignal=split||evidence>=60
  const score=proxySignal||hosting||home ? Math.max(0,Math.round((proxySignal?confidence/2:0)+(hosting?20:0)-(home?15:0))) : null
  return {vpn,line,score,comparison:comparable?(split?"不同":"相同"):other?"地址族不同":"未取得对照地址"}
}
export type ExitReport = ExitInfo & ReturnType<typeof exitAssessment>
export async function inspectExit(signal: AbortController["signal"]): Promise<ExitReport> {
  const [info,other]=await Promise.all([checkPhoneExit(signal).catch(()=>null),compareExit(signal)])
  if (!info || signal.aborted) throw new Error("未获得出口信息")
  return {...info,...exitAssessment(info,other,tunnelPresent())}
}
