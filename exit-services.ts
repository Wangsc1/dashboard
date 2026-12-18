import { validExitAddress } from "./api"
import { expanded } from "./exit-network"
export type ServiceGroup = "media" | "ai"
export interface Service {
  id:string; name:string; group:ServiceGroup; url:string; extra?:"spotify"|"trace"
}
export const EXIT_SERVICES:readonly Service[] = [
  {id:"netflix",name:"Netflix",group:"media",url:"https://www.netflix.com/title/81215567"},
  {id:"disney",name:"Disney+",group:"media",url:"https://www.disneyplus.com/"},
  {id:"spotify",name:"Spotify",group:"media",url:"https://open.spotify.com/",extra:"spotify"},
  {id:"tiktok",name:"TikTok",group:"media",url:"https://www.tiktok.com/"},
  {id:"youtube",name:"YouTube",group:"media",url:"https://www.youtube.com/"},
  {id:"prime",name:"Prime Video",group:"media",url:"https://www.primevideo.com/"},
  {id:"chatgpt",name:"ChatGPT",group:"ai",url:"https://chatgpt.com/",extra:"trace"},
  {id:"claude",name:"Claude",group:"ai",url:"https://claude.ai/",extra:"trace"},
  {id:"gemini",name:"Gemini",group:"ai",url:"https://gemini.google.com/"},
  {id:"grok",name:"Grok",group:"ai",url:"https://grok.com/",extra:"trace"},
]
export interface ServiceCheck {
  state:"可用"|"受限"|"失败"|"未知"; status:number|null; ms:number|null; reason:string
  region:string; source:string
  ip?:string; node?:string; purity?:number; pending?:"details"|"score"
  gemini?:GeminiCheck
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
  if(id==="gemini"){
    const start=raw.search(/\bWIZ_global_data\s*=\s*\{/)
    if(start<0)return ""
    const script=raw.slice(start,start+300000).split("</script",1)[0]
    const value=/["']vXmutd["']\s*:\s*("(?:\\.|[^"\\])*")/.exec(script)?.[1]
    try{return value?country(/^%\.@\."([A-Z]{2})","[A-Z]{2}"(?:,|\])/.exec(JSON.parse(value))?.[1]):""}catch{return ""}
  }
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
function publicAddress(value:string){
  if(!validExitAddress(value))return ""
  if(value.includes(":"))return /^[23][0-9a-f]{3}:/i.test(value)?value:""
  const [a,b]=value.split(".").map(Number)
  if(!a||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127)return ""
  return value
}
const cleanIPURL="https://cleanip.io/cli"
const geminiHosts=["gemini.google.com","aistudio.google.com","generativelanguage.googleapis.com"]
const webExcluded=new Set("AF BV BY CN CU IR KP RU SY".split(" "))
const apiExcluded=new Set("AF BV BY CN CU GP HK IR KP MF MM MO MQ PF RU SJ SX TF YT".split(" "))
interface CleanExit {ip:string;region:string;node:string;score?:number;grade:string}
interface GeminiCheck {exit?:CleanExit;web:string;api:string;responses:boolean[]}
async function cleanIPExit(signal:AbortController["signal"]):Promise<CleanExit|undefined>{
  const response=await fetch(cleanIPURL,{headers:{"Cache-Control":"no-cache"},timeout:8,signal,handleRedirect:async()=>null})
  const {text,read}=await sample(response,16384)
  if(signal.aborted||!read||!response.ok||response.url&&response.url!==cleanIPURL)return
  if(!/^text\/plain(?:;|$)/i.test(response.headers.get("content-type")||""))return
  const plain=text.replace(/\x1b\[[0-9;]*m/g,"")
  const matches=Array.from(plain.matchAll(/^[ \t]*IP[ \t]+([a-f0-9:.]+)[ \t]*\(IPv([46])\)[ \t]*\r?$/gim))
  if(matches.length!==1)return
  const ip=publicAddress(matches[0][1])
  if(!ip||(ip.includes(":")?"6":"4")!==matches[0][2]||/^(?:198\.(?:18|19)\.|192\.0\.0\.)/.test(ip))return
  const flag=/^[ \t]*(?:归属地|Location|Geo)[ \t]+([\u{1f1e6}-\u{1f1ff}]{2})/imu.exec(plain)?.[1]
  const region=flag?country(Array.from(flag,c=>String.fromCharCode(c.codePointAt(0)!-0x1f1e6+65)).join("")):""
  const rating=/^[ \t]*CleanIP[ \t]+(?:评分|Score)[^\d\r\n]*(\d{1,3})\s*\/\s*100(?:[ \t]*\(([A-F][+-]?)\))?/im.exec(plain)
  const score=rating&&Number(rating[1])<=100?Number(rating[1]):undefined
  const node=/^[a-f0-9]+-([a-z]{3})$/i.exec(response.headers.get("cf-ray")||"")?.[1]?.toUpperCase()||""
  return {ip,region,node,score,grade:rating?.[2]||""}
}
async function geminiEnvironment(signal:AbortController["signal"]):Promise<GeminiCheck>{
  const checks=geminiHosts.map(async host=>{
    try{
      const response=await fetch(`https://${host}/favicon.ico?_t=${Date.now()}`,{headers:{"Cache-Control":"no-cache"},signal,timeout:6,handleRedirect:async()=>null})
      await sample(response,0)
      return response.status>=100&&response.status<600
    }catch{return false}
  })
  const [exit,responses]=await Promise.all([cleanIPExit(signal).catch(()=>undefined),Promise.all(checks)])
  const region=exit?.region
  const support=(excluded:Set<string>)=>!region?"未知":excluded.has(region)?"不支持":"支持"
  return {exit,responses,web:region==="CN"?"仅 Workspace":support(webExcluded),api:support(apiExcluded)}
}
async function supplement(service:Service,signal:AbortController["signal"]):Promise<Partial<ServiceCheck>> {
  const config=service.extra==="spotify",url=config?spotifyConfig:service.url+"cdn-cgi/trace"
  const response=await fetch(url,{headers:{"Cache-Control":"no-cache"},timeout:6.5,signal,handleRedirect:async()=>null})
  const type=response.headers.get("content-type")||""
  const {text,read}=await sample(response,config?65536:16384)
  if(!read||!response.ok||response.url&&response.url!==url)return {}
  if(config){
    if(!/^application\/json(?:;|$)/i.test(type))return {}
    const data=JSON.parse(text)
    return data?.status===1?{region:country(data.country)}:{}
  }
  if(!/^text\/plain(?:;|$)/i.test(type)||/[<>]/.test(text))return {}
  const field=(key:string)=>{
    const values=text.split(/\r?\n/).filter(line=>line.startsWith(key+"="))
    return values.length===1?values[0].slice(key.length+1).trim():""
  }
  const colo=field("colo"),ip=publicAddress(field("ip"))
  return {region:country(field("loc")),ip,node:/^[A-Z]{3}$/.test(colo)?colo:""}
}
async function probe(service:Service,signal:AbortController["signal"]):Promise<ServiceCheck> {
  const started=Date.now()
  const ai=service.group==="ai"
  let final=service.url
  async function request(){
    final=service.url
    let redirects=0
    return fetch(service.url,{signal,timeout:ai?12:6.5,headers:{"Cache-Control":"no-cache"},
      handleRedirect:async(request:{url:string})=>{
        if(signal.aborted||++redirects>4||!sameSite(service,request.url))return null
        final=request.url;return request
      }})
  }
  let response
  try{response=await request()}catch(error){
    if(!ai||signal.aborted)throw error
    await new Promise<void>(resolve=>setTimeout(resolve,350))
    if(signal.aborted)throw error
    response=await request()
  }
  const status=response.status,ms=Math.max(0,Date.now()-started)
  final=response.url||final
  const limit=ai?(response.ok?(service.id==="gemini"?1048576:200000):0):1048576
  const {text,read}=await sample(response,limit)
  if(!sameSite(service,final))return {status,ms,state:"未知",reason:"站外重定向",source:"",region:""}
  let region="",source=""
  for(const header of ["x-country-code","x-country","x-geo-country","cf-ipcountry","x-vercel-ip-country","x-appengine-country","country-code"]){
    region=country(response.headers.get(header))
    if(region){source="响应地区";break}
  }
  if(!region){
    region=service.id==="disney"?country(response.headers.get("region")):pageRegion(service.id,text,final.replace(/^https:\/\/[^/]+/,""))
    if(region)source=service.id==="tiktok"?"服务区域":service.id==="gemini"?"页面区域":"站点地区"
  }
  const detected=ai?publicAddress(response.headers.get("x-client-ip")?.trim()||""):""
  const node=ai?/^[a-f0-9]+-([A-Z]{3})$/i.exec(response.headers.get("cf-ray")||"")?.[1]?.toUpperCase():undefined
  return {status,ms,region,source,...classify(status,text,read),...(detected?{ip:detected}:{}),...(node?{node}:{})}
}
export async function inspectServices(group:ServiceGroup|"all",signal:AbortController["signal"],publish:(id:string,result:ServiceCheck)=>void,score?:(ip:string)=>Promise<number|undefined>) {
  const scores=new Map<string,Promise<number|undefined>>()
  const queue=EXIT_SERVICES.filter(s=>group==="all"||s.group===group)
  async function worker(){
    while(!signal.aborted){
      const service=queue.shift()
      if(!service)return
      const result=await probe(service,signal).catch(():ServiceCheck=>({state:"未知",status:null,ms:null,reason:"连接失败或超时",region:"",source:""}))
      if(signal.aborted)return
      let current=result
      if(service.extra&&(service.extra==="trace"||!result.region)&&(service.group!=="ai"||result.status!==null)){
        publish(service.id,{...result,pending:"details"})
        const extra:Partial<ServiceCheck>=await supplement(service,signal).catch(()=>({}))
        if(signal.aborted)return
        const region=result.region||extra.region||""
        const source=result.region||!region?result.source:service.extra==="spotify"?"匿名配置":"同域观测"
        current={...result,region,source,ip:extra.ip||result.ip,node:extra.node||result.node}
      }
      if(service.id==="gemini"&&!signal.aborted){
        publish(service.id,{...current,pending:"details"})
        const gemini=await geminiEnvironment(signal)
        if(signal.aborted)return
        current={...current,gemini}
      }
      if(service.group==="ai"&&current.ip&&score&&!signal.aborted){
        const address=current.ip
        publish(service.id,{...current,pending:"score"})
        const key=expanded(address)
        if(!scores.has(key))scores.set(key,score(address).catch(()=>undefined))
        const purity=await scores.get(key)
        if(signal.aborted)return
        current={...current,purity}
      }
      if(!signal.aborted)publish(service.id,current)
    }
  }
  await Promise.all(Array.from({length:6},worker))
}
