import { publicExitAddress } from "./api"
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
  routeConflict?:{mainRegion:string;traceRegion:string;usingTrace:boolean}
  verdict?:{text:string;tone:"good"|"warn"|"bad"|"neutral"}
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
  // The byte sample may end inside a script. Do not treat bundles, translation tables
  // or an ordinary challenge-platform resource URL as a challenge page.
  const page=body.slice(0,200000).replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|svg|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)/gi," ")
  const plain=(html:string)=>html.replace(/<[^>]*>?/g," ").replace(/&(?:nbsp|#160|#xA0);/gi," ").replace(/\s+/g," ").trim()
  const visible=plain(page)
  const unknown={state:"未知",reason:"未识别有效页面"} as const
  if(/^(?:[\[{]|(?:window\.|var |let |const )\w+\s*=)/i.test(visible))return unknown
  const challenge=/<title\b[^>]*>\s*(just a moment|attention required)|<(?:form|div|input)\b[^>]*\b(?:id|name)\s*=\s*["'](?:challenge-form|cf-chl-[^"']+)["']/i.test(page)
  const verification=/unusual traffic|checking (?:your browser|if the site connection is secure)|browser verification|verify (?:that )?you are (?:a )?human|(?:complete|solve|enter|verify) (?:the |this |a )?captcha|access denied/i.test(visible)
  const unavailable=/(?:(?:not|isn['’]t) (?:yet |currently )?(?:available|supported|accessible)|unavailable|unsupported|restricted|blocked) (?:in|from|for) (?:your|this|the current) (?:country|region|area|location|territory)/i.test(visible)
  const unsupported=/(?:your|this) (?:country|region|location) is (?:not supported|unsupported)|unsupported_country|(?:国家|地区).{0,12}(?:不可用|无法使用|不受支持)|(?:不支持|不适用).{0,12}(?:国家|地区)/i.test(visible)
  if(challenge||verification||unavailable||unsupported)return {state:"受限",reason:"验证或地区限制"}
  // A brand title can precede a short error body, or the same error can occur twice.
  const title=/<title\b[^>]*>([\s\S]*?)(?:<\/title\s*>|$)/i.exec(page)
  const heading=/<h1\b[^>]*>([\s\S]*?)(?:<\/h1\s*>|$)/i.exec(page)
  const shortBody=visible.length<=320?plain(title?page.replace(title[0],""):page):""
  const failed=(text:string)=>/^(?:loading|please wait|加载中|error)[. …!]*$/i.test(text)||
    /(?:^|[:|–—]|\s-)\s*(?:\d{3}\s*[-:]?\s*)?(?:service unavailable|something went wrong|internal server error|bad gateway|gateway timeout)\b/i.test(text)
  if(!/[a-z\u00c0-\uffef]/i.test(visible)||failed(plain(title?.[1]||""))||failed(plain(heading?.[1]||""))||failed(shortBody))return unknown
  if(!/<(?:title|h[1-6]|main|article|body|p|div|section|nav|a)\b/i.test(page)&&!/^ok$/i.test(visible))return unknown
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
  const colo=field("colo"),ip=publicExitAddress(field("ip"))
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
  const detected=ai?publicExitAddress(response.headers.get("x-client-ip")?.trim()||""):""
  const node=ai?/^[a-f0-9]+-([A-Z]{3})$/i.exec(response.headers.get("cf-ray")||"")?.[1]?.toUpperCase():undefined
  return {status,ms,region,source,...classify(status,text,read),...(detected?{ip:detected}:{}),...(node?{node}:{})}
}
// An auxiliary request can use another route. Never splice fields from two observations.
function withTrace(main:ServiceCheck,trace:Partial<ServiceCheck>):ServiceCheck {
  const differentIP=main.ip&&trace.ip&&expanded(main.ip)!==expanded(trace.ip)
  const differentRegion=main.region&&trace.region&&main.region!==trace.region
  const differentNode=main.node&&trace.node&&main.node!==trace.node
  const conflict=differentIP||differentRegion?"主站与补查出口不同":differentNode?"主站与补查节点不同":""
  const reason=[main.reason,conflict].filter(Boolean).join(" · ")
  // Prefer a main-site IP. Otherwise prefer the trace with an IP, then a location.
  const usingTrace=!main.ip&&!!(trace.ip||!main.region&&(trace.region||trace.node))
  const routeConflict=conflict?{mainRegion:main.region,traceRegion:trace.region||"",usingTrace}:undefined
  if(usingTrace){
    return {...main,reason,routeConflict,region:trace.region||"",source:"同域观测",ip:trace.ip,node:trace.node}
  }
  return {...main,reason,routeConflict}
}
const aiRestricted=new Set(["CN","HK","MO","RU","BY","IR","KP","SY","CU"])
async function officialStatus(id:string,signal:AbortController["signal"]):Promise<string|undefined>{
  const host=id==="chatgpt"?"status.openai.com":id==="claude"?"status.claude.com":""
  if(!host||signal.aborted)return
  const url=`https://${host}/api/v2/status.json`
  const response=await fetch(url,{headers:{"Cache-Control":"no-cache"},timeout:5,signal,handleRedirect:async()=>null})
  const {text,read}=await sample(response,32768)
  if(!read||!response.ok||response.url&&response.url!==url||!/^application\/json(?:;|$)/i.test(response.headers.get("content-type")||""))return
  const indicator=JSON.parse(text)?.status?.indicator
  return ["none","minor","major","critical","maintenance"].includes(indicator)?indicator:undefined
}
export function aiVerdict(id:string,result:ServiceCheck,indicator?:string):NonNullable<ServiceCheck["verdict"]>{
  if(id==="gemini")return {text:"IPFinal 未收录",tone:"neutral"}
  if(result.routeConflict)return {text:"观测不一致，无法综合判定",tone:"warn"}
  const {region,state,purity}=result
  if(aiRestricted.has(region)||id!=="grok"&&["AF","VE"].includes(region))return {text:"不可用：地区受限",tone:"bad"}
  if(result.status===null)return {text:"无法连接，可能被拦截",tone:"warn"}
  if(indicator==="major"||indicator==="critical")return {text:"官方服务故障中",tone:"bad"}
  if(state==="受限")return {text:"主站访问受限",tone:"warn"}
  if(state==="失败")return {text:"主站请求失败",tone:"warn"}
  if(!region||state!=="可用"||purity==null)return {text:"数据不足",tone:"neutral"}
  if(purity<50)return {text:"可用，但出口风险较高，易触发验证或封号",tone:"warn"}
  if(indicator==="minor")return {text:"可用，官方存在轻微故障",tone:"warn"}
  if(indicator==="maintenance")return {text:"官方维护中",tone:"warn"}
  if(purity<70)return {text:"可用，出口纯净度一般",tone:"neutral"}
  if(id!=="grok"&&!indicator)return {text:"官方状态未知",tone:"neutral"}
  return {text:"推荐使用",tone:"good"}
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
        if(service.extra==="trace")current=withTrace(result,extra)
        else if(extra.region)current={...result,region:extra.region,source:"匿名配置"}
      }
      if(service.group==="ai"&&!signal.aborted){
        publish(service.id,{...current,pending:"score"})
        const status=officialStatus(service.id,signal).catch(()=>undefined)
        if(current.ip&&score){
          const address=current.ip,key=expanded(address)
          if(!scores.has(key))scores.set(key,score(address).catch(()=>undefined))
          current={...current,purity:await scores.get(key)}
        }
        const indicator=await status
        if(signal.aborted)return
        current={...current,verdict:aiVerdict(service.id,current,indicator)}
      }
      if(!signal.aborted)publish(service.id,current)
    }
  }
  await Promise.all(Array.from({length:6},worker))
}
