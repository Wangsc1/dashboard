import { Controller, getSecret, listControllers, onControllerRemoved, overviewSource } from "./api"
import { customHeaders, getPreferences } from "./preferences"

export type LuCIEntry = { key:string; title:string; readonly:boolean }
export type LuCIGroup = { key:string; title:string; items:LuCIEntry[] }
interface MenuNode {
  title?:string; order?:number|string; satisfied?:boolean; readonly?:boolean; firstchild_ineligible?:boolean
  action?:{type?:string}; children?:Record<string,MenuNode>
}
const groups:Record<string,string>={status:"状态",system:"系统",services:"服务",network:"网络"}
const common:Record<string,string>={
  Overview:"概览",Routing:"路由",Firewall:"防火墙","System Log":"系统日志",Processes:"进程","Realtime Graphs":"实时信息",
  "Channel Analysis":"信道分析",System:"系统",Administration:"管理权",Software:"软件包",Startup:"启动项",
  "Scheduled Tasks":"计划任务","Mount Points":"挂载点","LED Configuration":"LED 配置","Backup / Flash Firmware":"备份与升级",
  Reboot:"重启",Switch:"交换机",Wireless:"无线",Interfaces:"接口",Diagnostics:"网络诊断","DHCP and DNS":"DHCP/DNS",
  "frp Client":"frp 客户端","FRP Client":"FRP 客户端","Port Forwards":"端口转发"
}
const validKey=(key:string)=>/^[a-zA-Z0-9_][a-zA-Z0-9_.+-]{0,127}$/.test(key)&&key!=="__proto__"&&key!=="constructor"
const object=(o:unknown)=>!!o&&typeof o==="object"&&!Array.isArray(o)

// LuCI translation catalogs index menu titles with a 32-bit SuperFastHash.
function messageKey(text:string){
  const encoded=encodeURIComponent(text.trim().replace(/[ \t\n]+/g," "))
  const bytes:number[]=[]
  for(let i=0;i<encoded.length;i++){
    if(encoded[i]==="%") {bytes.push(parseInt(encoded.slice(i+1,i+3),16));i+=2}
    else bytes.push(encoded.charCodeAt(i))
  }
  const word=(i:number)=>bytes[i]|bytes[i+1]<<8
  const signed=(i:number)=>bytes[i]<<24>>24
  let h=bytes.length,i=0
  for(;i+3<bytes.length;i+=4){
    h+=word(i)
    h=((h<<16)^(word(i+2)<<11)^h)>>>0
    h+=h>>>11
  }
  switch(bytes.length-i){
    case 3: h+=word(i);h^=h<<16;h^=signed(i+2)<<18;h+=h>>>11;break
    case 2: h+=word(i);h^=h<<11;h+=h>>>17;break
    case 1: h+=signed(i);h^=h<<10;h+=h>>>1;break
  }
  h^=h<<3;h+=h>>>5;h^=h<<4;h+=h>>>17;h^=h<<25;h+=h>>>6
  return (h>>>0).toString(16).padStart(8,"0")
}
function menuTitle(raw:string,translations:Record<string,string>){
  const title=raw.trim().replace(/[\x00-\x1f\x7f]/g," ").slice(0,160)
  const fallback=Object.prototype.hasOwnProperty.call(common,title)?common[title]:title
  try{
    const translated=translations[messageKey(title)]
    return typeof translated==="string"&&translated.trim()?translated.trim().slice(0,160):fallback
  }catch{return fallback}
}
// A firstchild directory has no action of its own. Only eligible, visible
// descendants can make it visible, and at least one must permit editing.
function access(node:MenuNode,depth=0):"read"|"write"|undefined {
  if(!node||node.satisfied!==true||typeof node.title!=="string"||!node.title.trim()||depth>16)return undefined
  if(node.action?.type!=="firstchild")return node.readonly?"read":"write"
  if(!object(node.children))return undefined
  let visible=false
  for(const [key,child] of Object.entries(node.children!)){
    if(!validKey(key)||child?.firstchild_ineligible)continue
    const mode=access(child,depth+1)
    if(!mode)continue
    if(!node.readonly && mode==="write")return "write"
    visible=true
  }
  return visible?"read":undefined
}
function entries(node:MenuNode){
  const order=(x:MenuNode)=>x.order!=null&&Number.isFinite(+x.order)?+x.order:1000
  return Object.entries(node.children??{}).filter(([key,item])=>validKey(key)&&access(item))
    .sort(([a,x],[b,y])=>order(x)-order(y)||a.localeCompare(b,"en",{numeric:true}))
}
export function parseLuCIMenu(root:MenuNode,translations:Record<string,string>={}):LuCIGroup[]{
  const admin=root?.children?.admin
  if(!admin||!object(admin.children))throw new Error("LuCI 菜单格式无效")
  if(admin.satisfied===false)return []
  const result:LuCIGroup[]=[]
  for(const [key,section] of entries(admin)){
    if(!Object.prototype.hasOwnProperty.call(groups,key))continue
    const items=entries(section).map(([name,node])=>({key:name,title:menuTitle(node.title!,translations),
      readonly:!!(admin.readonly||section.readonly||access(node)==="read")}))
    if(items.length)result.push({key,title:groups[key],items})
  }
  return result
}

function baseURL(c:Controller){
  if(c.kind!=="openwrt"||!/^https?:\/\/(?:[a-z0-9._-]+|\[[a-f0-9:.]+\])(?::\d{1,5})?\/?$/i.test(c.url))throw new Error("LuCI 地址无效")
  return c.url.replace(/\/$/,"")+"/cgi-bin/luci"
}
const logins=new Map<string,{source:string;cookie:string;until:number}>()
onControllerRemoved(id=>logins.delete(id))
function parseCatalog(text:string):Record<string,string>{
  const data=/^\s*window\.TR\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(text)
  if(!data)return {}
  return JSON.parse(data[1].replace(/,\s*\}$/, "}"))
}
export async function loadLuCIMenu(c:Controller,alive:()=>boolean){
  const base=baseURL(c),source=overviewSource(c)
  const check=()=>{
    const saved=listControllers().find(x=>x.id===c.id)
    if(!alive()||!saved||overviewSource(saved)!==source||overviewSource(c)!==source)throw new Error("路由器已改变")
  }
  const options={allowInsecureRequest:true,timeout:getPreferences().requestTimeout,handleRedirect:async()=>null}
  const headers={...customHeaders(c,"luci"),"Accept-Language":"zh-CN,zh;q=0.9","Cache-Control":"no-cache"}
  const login=async()=>{
    check()
    const body=`luci_username=${encodeURIComponent(c.username||"root")}&luci_password=${encodeURIComponent(getSecret(c.id))}`
    const response=await fetch(base+"/",{...options,method:"POST",headers:{...headers,"Content-Type":"application/x-www-form-urlencoded"},body})
    check()
    if(![200,301,302,303].includes(response.status))throw new Error("LuCI 登录失败")
    const names=base.startsWith("https:")?["sysauth_https","sysauth_http","sysauth"]:["sysauth_http","sysauth"]
    for(const name of names){
      const raw=response.cookies?.find((x:{name:string})=>x.name===name)?.value??
        new RegExp(`(?:^|,\\s*)${name}=([a-f0-9]{32})(?:;|$)`,"i").exec(response.headers.get("set-cookie")||"")?.[1]
      if(typeof raw==="string"&&/^[a-f0-9]{32}$/i.test(raw)){
        const session={source,cookie:`${name}=${raw}`,until:Date.now()+240000}
        logins.set(c.id,session);return session
      }
    }
    throw new Error("未取得 LuCI 会话")
  }
  const cached=logins.get(c.id)
  const reuse=cached?.source===source&&cached.until>Date.now()
  const session=reuse?cached:await login()
  const forget=()=>{if(logins.get(c.id)===session)logins.delete(c.id)}
  const read=async()=>{
    check()
    const response=await fetch(base+"/admin/menu",{...options,headers:{...headers,Cookie:session.cookie}})
    if(response.status===403){check();forget();return null}
    if(!response.ok)throw new Error("菜单读取失败")
    const data=JSON.parse(await response.text())
    check()
    if(!object(data))throw new Error("菜单格式无效")
    return data
  }
  let tree
  try{
    tree=await read()
    if(tree===null)return []
    if(tree?.children?.admin?.satisfied===false)forget()
    if(!parseLuCIMenu(tree).length)return []
  }catch{
    forget()
    throw new Error("LuCI 菜单读取失败")
  }
  let translations:Record<string,string>={}
  try{
    check()
    const response=await fetch(base+"/admin/translations/zh-cn",{...options,timeout:3,headers})
    if(response.ok)translations=parseCatalog(await response.text())
  }catch{}
  check()
  return parseLuCIMenu(tree,translations)
}
