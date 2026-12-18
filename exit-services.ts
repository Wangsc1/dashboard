import { Device } from "scripting"
import { Conn, getActive, loadConnections, validExitAddress } from "./api"
import { expanded } from "./exit-network"
import { sourceKey } from "./dashboard-model"
export interface Service {
  id:string; name:string; url:string; extra?:"spotify"
}
export const EXIT_SERVICES:readonly Service[] = [
  {id:"netflix",name:"Netflix",url:"https://www.netflix.com/title/81215567"},
  {id:"disney",name:"Disney+",url:"https://www.disneyplus.com/"},
  {id:"spotify",name:"Spotify",url:"https://open.spotify.com/",extra:"spotify"},
  {id:"tiktok",name:"TikTok",url:"https://www.tiktok.com/"},
  {id:"youtube",name:"YouTube",url:"https://www.youtube.com/"},
  {id:"prime",name:"Prime Video",url:"https://www.primevideo.com/"},
]
export interface ServiceCheck {
  state:"可用"|"受限"|"失败"|"未知"; status:number|null; ms:number|null; reason:string
  region:string; source:string
  pending?:"details"
}
const countries=new Set(("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ "+
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR "+
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP "+
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ "+
  "NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ "+
  "TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW").split(" "))
function country(raw:unknown) {
  const code=typeof raw==="string"?raw.trim().toUpperCase():""
  return code==="UK"?"GB":countries.has(code)?code:""
}
export function regionFlag(value:string){
  const code=country(value)
  return code?String.fromCodePoint(0x1f1e6+code.charCodeAt(0)-65,0x1f1e6+code.charCodeAt(1)-65):""
}
function uniqueCode(text:string,pattern:RegExp) {
  let found=""
  for(const match of text.matchAll(pattern)){
    const code=country(match[1])
    if(found&&code&&code!==found)return ""
    if(code)found=code
  }
  return found
}
function pageRegion(id:string,raw:string,path:string) {
  if(!["netflix","youtube","prime","tiktok"].includes(id))return ""
  let text=raw
  for(let n=0;n<3;n++){
    const decoded=text.replace(/&amp;/gi,"&").replace(/&quot;|&#0*34;|&#x0*22;|\\u0022|\\x22/gi,'"').replace(/&apos;|&#0*39;/gi,"'").replace(/\\u003a/gi,":").replace(/\\(["'\\/])/g,"$1")
    if(text===decoded)break
    text=decoded
  }
  const field=(key:string,scope=text)=>uniqueCode(scope,new RegExp(`\\b${key}\\b["']?\\s*[:=]\\s*["']([a-z]{2})["']`,"gi"))
  if(id==="netflix"){
    const inside=(name:string)=>text.match(new RegExp(`\\b${name}\\b["']?\\s*[:=]\\s*\\{[^{}]{0,4096}\\}`,"gi"))?.join("\n")||""
    return field("id",inside("requestCountry"))||field("country",inside("iframeData"))||country(/^\/([a-z]{2})(?:-[a-z]{2,4})?(?:\/|$)/i.exec(path)?.[1])
  }
  if(id==="youtube")return field("INNERTUBE_CONTEXT_GL")||field("contentRegion")
  if(id==="prime")return field("currentTerritory")||field("recordTerritory")
  return field("VRegion")||field("data-region")
}
function sameSite(service:Service,url:string) {
  const host=/^https:\/\/([a-z0-9.-]+)(?:\/|$)/i.exec(url)?.[1].toLowerCase()
  const target=service.url.split("/")[2]
  return !!host&&(host===target||host===target.replace(/^www\./,"")||host==="www."+target||(service.id==="youtube"&&host==="m.youtube.com"))
}
function classify(status:number,body:string,read:boolean):Pick<ServiceCheck,"state"|"reason"> {
  if([401,403,407,429,451].includes(status))return {state:"受限",reason:status===429?"请求限流":""}
  if(status>=300&&status<400)return {state:"未知",reason:"重定向未完成"}
  if(status<200||status>=400)return {state:"失败",reason:"请求失败"}
  if(!read)return {state:"未知",reason:"正文读取失败"}
  if(!body.trim())return {state:"未知",reason:"响应为空"}
  const page=body.slice(0,200000)
  if(/cf-chl-|challenge-platform|<title>\s*(just a moment|attention required)|unusual traffic|verify (that )?you are human|(?:complete|solve|enter|verify) (?:the |this |a )?captcha|not available in your (country|region)|unsupported_country|access denied/i.test(page))return {state:"受限",reason:"验证或地区限制"}
  return {state:"可用",reason:""}
}
async function sample(response:any,limit:number) {
  let text="",read=false
  try{
    const reader=response.body.getReader()
    try{
      const decoder=new TextDecoder()
      while(limit>0){
        const part=await reader.read()
        if(part.done)break
        const chunk=part.value?.toUint8Array?.()??part.value
        if(!chunk?.length)throw new Error("读取中断")
        const bytes=chunk.subarray(0,limit)
        text+=decoder.decode(bytes,{stream:true});limit-=bytes.length
      }
      text+=decoder.decode(new Uint8Array(0));read=true
    }finally{
      try{await reader.cancel()}catch{}
      try{reader.releaseLock?.()}catch{}
    }
  }catch{}
  return {text,read}
}
const spotifyConfig="https://spclient.wg.spotify.com/signup/public/v1/account?validate=1"
async function spotifyRegion(signal:AbortController["signal"]) {
  const response=await fetch(spotifyConfig,{headers:{"Cache-Control":"no-cache"},timeout:6.5,signal,handleRedirect:async()=>null})
  const type=response.headers.get("content-type")||""
  const {text,read}=await sample(response,65536)
  if(!read||!response.ok||response.url&&response.url!==spotifyConfig||!/^application\/json(?:;|$)/i.test(type))return ""
  const data=JSON.parse(text)
  return data?.status===1?country(data.country):""
}
async function probe(service:Service,signal:AbortController["signal"]):Promise<ServiceCheck> {
  const started=Date.now()
  let final=service.url,redirects=0
  const response=await fetch(service.url,{signal,timeout:6.5,headers:{"Cache-Control":"no-cache"},
    handleRedirect:async(request:{url:string})=>{
      if(signal.aborted||++redirects>4||!sameSite(service,request.url))return null
      final=request.url;return request
    }})
  const status=response.status,ms=Math.max(0,Date.now()-started)
  final=response.url||final
  const {text,read}=await sample(response,1048576)
  if(!sameSite(service,final))return {status,ms,state:"未知",reason:"站外重定向",source:"",region:""}
  let region="",source=""
  for(const header of ["x-country-code","x-country","x-geo-country","cf-ipcountry","x-vercel-ip-country","x-appengine-country","country-code"]){
    region=country(response.headers.get(header))
    if(region){source="响应地区";break}
  }
  if(!region){
    region=service.id==="disney"?country(response.headers.get("region")):pageRegion(service.id,text,final.replace(/^https:\/\/[^/]+/,""))
    if(region)source=service.id==="tiktok"?"服务区域":"站点地区"
  }
  return {status,ms,region,source,...classify(status,text,read)}
}
export async function inspectMedia(signal:AbortController["signal"],publish:(id:string,result:ServiceCheck)=>void){
  await Promise.all(EXIT_SERVICES.map(async service=>{
    if(signal.aborted)return
    const result=await probe(service,signal).catch(():ServiceCheck=>({state:"未知",status:null,ms:null,reason:"连接失败或超时",region:"",source:""}))
    if(signal.aborted)return
    if(service.extra==="spotify"&&!result.region){
      publish(service.id,{...result,pending:"details"})
      const region=await spotifyRegion(signal).catch(()=>"")
      if(region){result.region=region;result.source="匿名配置"}
    }
    if(!signal.aborted)publish(service.id,result)
  }))
}

export const aiNames=["Claude","ChatGPT / Codex","Gemini App","Gemini API"]
const aiHosts=["claude.ai","chatgpt.com","gemini.google.com","generativelanguage.googleapis.com"]
const aiSnapshot=`
if(location.origin!=="https://cleanip.io"||!["/ai","/ai/"].includes(location.pathname))return null;
if(!document.querySelector('.fcx--ai .fcx__mine'))return "";
if(document.querySelector('.fcx__state[role="alert"]'))return "failed";
const root=document.querySelector('.fcx__rows');
if(!root)return "";
const rows=Array.from(root.querySelectorAll('.fcx__row'),row=>[
  row.querySelector('dt')?.textContent?.trim(),row.querySelector('.fcx__value')?.textContent?.trim(),row.getAttribute('data-tone')
]);
return JSON.stringify({ip:document.querySelector('.fcx__addr code')?.textContent?.trim(),region:document.querySelector('.fcx__flag')?.alt,rows});`

function parseAI(raw:string){
  if(typeof raw!=="string"||raw.length>6144)throw Error()
  const data=JSON.parse(raw)
  if(typeof data?.ip!=="string"||!validExitAddress(data.ip)||!Array.isArray(data.rows)||data.rows.length!==6)throw Error()
  const names=[...aiNames,"匿名出口","地址类型"]
  const rows=names.map((name,i)=>{
    const row=data.rows[i]
    if(!Array.isArray(row)||row.length!==3||typeof row[0]!=="string"||typeof row[1]!=="string"||!row[1].trim()||row[1].length>120)throw Error()
    if(i<4&&row[0].replace(/\s/g,"").toLowerCase()!==name.replace(/\s/g,"").toLowerCase())throw Error()
    const tone=String(row[2]),value=row[1].trim()
    const color=tone==="success"?"systemGreen":tone==="danger"?"systemRed":tone==="warning"?"systemOrange":tone==="info"?"systemBlue":"secondaryLabel"
    return {name,value,color,supported:tone==="success",known:tone==="success"||tone==="danger"||tone==="warning"}
  })
  return {ip:data.ip as string,region:country(data.region),platforms:rows.slice(0,4),network:rows.slice(4)}
}
type AIReport=ReturnType<typeof parseAI>
export type AIRoute={ip?:string;message?:string;report?:AIReport}
function addressOnly(raw:string){
  const host=/^\[([^\]]+)\](?::\d+)?$/.exec(raw)?.[1]??raw.replace(/^(\d+(?:\.\d+){3}):\d+$/,"$1")
  return host.replace(/^::ffff:(?=\d+\.)/i,"")
}
function publicNode(ip:string){
  if(!validExitAddress(ip))return false
  if(ip.includes(":"))return /^[23][0-9a-f]{3}:/i.test(ip)&&!/^2001:0?db8:/i.test(ip)
  const [a,b,c]=ip.split(".").map(Number)
  return a!==0&&a!==10&&a!==127&&a<224&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
    !(a===192&&(b===168||b===0&&(c===0||c===2)))&&!(a===100&&b>=64&&b<=127)&&
    !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)
}
function phoneIPs(){
  return new Set(Object.values(Device.networkInterfaces()).flat().filter(x=>!x.isInternal)
    .map(x=>addressOnly(x.address.split("%")[0])).filter(validExitAddress).map(expanded))
}
function matchNode(flows:Conn[]):AIRoute{
  if(!flows.length)return {message:"未匹配连接"}
  const ips=new Map<string,string>()
  let direct=false
  for(const x of flows){
    const chain=x.chains??[],node=chain[chain.length-1]?.trim()
    if(!node||/^(REJECT(?:-DROP)?|PASS|COMPATIBLE|BLOCK)$/i.test(node))return {message:"未匹配代理"}
    if(/^DIRECT$/i.test(node)){direct=true;continue}
    const ip=addressOnly(x.info?.remoteDestination?.trim()||"")
    if(!publicNode(ip)||expanded(ip)===expanded(addressOnly(x.dst)))return {message:"无有效节点 IP"}
    ips.set(expanded(ip),ip)
  }
  if(direct&&!ips.size)return {message:"直连"}
  if(direct||ips.size!==1)return {message:"多条分流冲突"}
  return {ip:[...ips.values()][0]}
}
async function detectNodes(controller:NonNullable<ReturnType<typeof getActive>>,signal:AbortController["signal"],valid:()=>boolean){
  const local=phoneIPs()
  if(!local.size)throw Error()
  const history=await loadConnections(controller,signal)
  if(!valid())throw Error()
  const baseline=new Map(history.map(x=>[x.id,x.down+x.up]))
  const samples=aiHosts.map(()=>new Map<string,Conn>())
  async function capture(){
    if(!valid())return
    const connections=await loadConnections(controller,signal)
    if(!valid())return
    for(const x of connections){
      const index=aiHosts.indexOf((x.info?.sniffHost||x.host).toLowerCase().replace(/\.$/,""))
      if(index<0||!x.dst.endsWith(":443")||!x.sourceIP||!validExitAddress(addressOnly(x.sourceIP))||!local.has(expanded(addressOnly(x.sourceIP))))continue
      if(x.up+x.down<=(baseline.get(x.id)??-1))continue
      samples[index].set(x.id,x)
    }
  }
  let snapshot:Promise<void>|undefined
  const probes=aiHosts.map(async host=>{
    try{
      const res=await fetch(`https://${host}/`,{headers:{"Cache-Control":"no-cache"},timeout:8,signal,handleRedirect:async()=>null})
      if(!snapshot&&valid())snapshot=capture().catch(()=>{})
      await sample(res,0)
    }catch{}
  })
  await Promise.all(probes)
  await snapshot
  if(!valid())throw Error()
  await capture()
  if(!valid())throw Error()
  return samples.map(rows=>matchNode([...rows.values()]))
}
function submitAI(ip:string){
  return `
    if(location.origin!=="https://cleanip.io"||!["/ai","/ai/"].includes(location.pathname))return "stopped";
    const root=document.querySelector(".fcx--ai"),input=root?.querySelector(".fcx__input"),button=root?.querySelector(".fcx__submit");
    if(!input||!button||root.querySelector('.fcx__state[aria-live]'))return "waiting";
    const target=${JSON.stringify(ip)};
    if(input.value!==target){input.value=target;input.dispatchEvent(new Event('input',{bubbles:true}));return "waiting"}
    if(button.disabled)return "waiting";
    button.click();return "sent";`
}
export function cleanAIReader(){
  let active:WebViewController|null=null,epoch=0
  function close(){epoch++;const old=active;active=null;old?.dispose()}
  async function read(signal:AbortController["signal"],publish:(rows:AIRoute[])=>void){
    close()
    const visit=epoch,controller=getActive()
    if(!controller)throw Error()
    const identity=sourceKey(controller)
    const valid=()=>{
      const current=getActive()
      return !signal.aborted&&visit===epoch&&!!current&&sourceKey(current)===identity
    }
    const routes=await detectNodes(controller,signal,valid)
    if(!valid())throw Error()
    const update=()=>publish(routes.map(row=>({...row})))
    update()
    const addresses=new Map<string,string>()
    for(const {ip} of routes)if(ip)addresses.set(expanded(ip),ip)
    if(!addresses.size)return
    try{
      const ctrl=new WebViewController({ephemeral:true})
      active=ctrl
      if(!await ctrl.loadURL("https://cleanip.io/ai"))throw Error()
      for(const [key,ip] of addresses){
        let sent=false,report:AIReport|undefined
        for(let attempt=0;attempt<100&&valid();attempt++){
          const raw:string|null=await ctrl.evaluateJavaScript<string|null>(sent?aiSnapshot:submitAI(ip))
          if(!valid()||raw===null||raw==="stopped")throw Error()
          if(!sent)sent=raw==="sent"
          else if(raw==="failed")break
          else if(raw){
            const parsed=parseAI(raw)
            if(expanded(parsed.ip)===key){report=parsed;break}
          }
          await new Promise<void>(resolve=>setTimeout(resolve,400))
        }
        if(!valid())throw Error()
        for(const row of routes)if(row.ip&&expanded(row.ip)===key){
          if(report)row.report=report
          else row.message="报告未取得"
        }
        update()
        if(!sent)break
      }
    }catch{
      if(!valid())throw Error()
    }finally{if(visit===epoch)close()}
    if(routes.some(row=>row.ip&&!row.report)){
      for(const row of routes)if(row.ip&&!row.report)row.message="报告未取得"
      update()
    }
  }
  return {read,close}
}
