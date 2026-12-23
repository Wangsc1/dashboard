import { validExitAddress } from "./api"

const PRIVACY_KEY = "dashboard_exit_mask_v1"
// Storage may still return the previous value while an accepted write persists.
let acceptedPrivacy: boolean | undefined
export function exitPrivacy() {
  if (acceptedPrivacy !== undefined) return acceptedPrivacy
  try { return Storage.get(PRIVACY_KEY) !== false } catch { return true }
}
export function saveExitPrivacy(value: boolean) {
  try {
    if (!Storage.set(PRIVACY_KEY,value)) return false
    acceptedPrivacy = value
    return true
  } catch { return false }
}
export function expanded(ip: string) {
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
