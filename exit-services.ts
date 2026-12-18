import { validExitAddress } from "./api"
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
const aiSnapshot=`
if(location.origin!=="https://cleanip.io"||!["/ai","/ai/"].includes(location.pathname))return null;
if(document.querySelector('.fcx__state[role="alert"]'))return null;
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
export type AIReport=ReturnType<typeof parseAI>
export function cleanAIReader(){
  let active:WebViewController|null=null
  function close(){const old=active;active=null;old?.dispose()}
  async function read(){
    close()
    const ctrl=new WebViewController({ephemeral:true})
    active=ctrl
    try{
      if(!await ctrl.loadURL("https://cleanip.io/ai"))throw Error()
      for(let attempt=0;attempt<60&&active===ctrl;attempt++){
        const raw=await ctrl.evaluateJavaScript<string|null>(aiSnapshot)
        if(active!==ctrl||raw===null)throw Error()
        if(raw)return parseAI(raw)
        await new Promise<void>(resolve=>setTimeout(resolve,500))
      }
      throw Error()
    }finally{if(active===ctrl)close()}
  }
  return {read,close}
}
