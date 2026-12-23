import { publicExitAddress, validExitAddress } from "./api"
import { displayExitIP, expanded } from "./exit-network"

export const finalSnapshot=String.raw`
if(location.origin!=="https://ipfinal.com"||location.pathname!=="/")return null;
const root=document.querySelector("#app main");
if(!root)return null;
const one=(el,sel)=>el?.querySelector(sel),all=(el,sel)=>Array.from(el?.querySelectorAll(sel)||[]).slice(0,128);
const clean=value=>(value||"").replace(/\s+/g," ").trim().slice(0,240);
const text=(el,sel)=>{
 const node=sel?one(el,sel):el;
 if(!node?.childNodes?.length||node.childNodes.length===1)return clean(node?.textContent);
 // Do not concatenate a numeric label (IPv4, AS123) with the following address.
 let value="";
 for(const child of node.childNodes){
  if(child.nodeType===8||child.nodeType===7)continue; // Match element.textContent: no comments or processing instructions.
  const part=child.textContent||"";
  if(/\d$/.test(value)&&/^\d+(?:\.\d+){3}/.test(part))value+=" ";
  value+=part;
 }
 return clean(value);
};
const info=one(root,"#sec-info"),risk=one(root,"#sec-risk"),bgp=one(root,"#sec-bgp"),net=one(root,"#sec-net");
const rows=all(info,".info-list .info").map(row=>{
 const v=one(row,".v"),copy=v?.cloneNode(true);
 all(copy,".chip,button,svg").forEach(el=>el.remove());
 return [text(row,".k"),text(copy),text(v,".chip")];
});
const graph=one(bgp,"svg[role=img]"),pings=all(net,".ping-grid .ping");
const reportError=!!one(root,".error-card"),graphMessage=text(bgp,".box-body.muted");
const pending=value=>/(?:加载|检测|查询|计算)(?:中|…|\.\.\.)|正在(?:加载|检测|查询|计算)|\bloading\b|^(?:加载|…+|\.{3,})$/i.test(value);
const graphError=!!graphMessage&&!pending(graphMessage)&&!/加载|…|\.\.\./.test(graphMessage);
const timings=pings.map(el=>[text(el,".name"),text(el,".ms")]);
const networkReady=timings.length>0&&timings.every(([name,time])=>name&&/^(?:\d+(?:\.\d+)?\s*(?:ms|毫秒)|超时|失败|不可达|timeout|failed)$/i.test(time))&&!one(pings[0].closest(".box"),"button:disabled");
const factors=all(risk,".factor").map(el=>[text(el.closest(".fg"),".fg-title"),text(el,".f-name"),text(el,".f-state"),el.className]);
const lists=all(risk,".chip").map(el=>text(el));
const ip=text(info,".hero-ip"),score=text(info,".score-big"),confidence=text(info,".score-head .chip"),level=text(info,".lv-badge"),description=text(info,".lv-desc");
const signals=all(info,".signals li").map(el=>[el.classList.contains("sg-good")?"good":el.classList.contains("sg-warn")?"warn":"bad",text(el)]);
const ratio=all(info,".ratio i[title]").map(el=>el.title);
const origin=text(graph,".t-origin .asn,.t-origin-tier1 .asn"),note=text(bgp,".bgp .note");
const paths=all(bgp,".paths li").map(el=>all(el,".hop").map(h=>[text(h,"b"),text(h,"small")]));
// Empty optional cells (e.g. postal code) are valid, but explicit progress is not.
const waiting=[ip,confidence,level,description,origin,note,graphMessage,...signals.flat(),...rows.flat(),...ratio,
 ...factors.flatMap(f=>f.slice(0,3)),...lists,...paths.flat(2),...timings.flat()].some(pending);
const present=value=>!!value&&!/^[-—]+$/.test(value);
const riskReady=factors.length?factors.every(([,name,state])=>name&&present(state)):lists.some(present);
const reportReady=!waiting&&rows.some(([key,val])=>key&&present(val))&&/^(?:\d{1,2}|100)$/.test(score)&&riskReady;
const graphReady=!!(graphError||one(graph,".node")||one(bgp,".paths li .hop"));
const done=networkReady&&(reportError||reportReady&&graphReady);
const optionalGraph=networkReady&&reportReady&&!bgp;
return JSON.stringify({done,optionalGraph,reportError,graphError,ip,score,confidence,level,description,
 signals,rows,ratio,factors,lists,origin,note,paths,
 bounds:graph?.getAttribute("viewBox"),
 layout:all(graph,".node").map(el=>[text(el,".asn"),el.getAttribute("transform"),el.classList.contains("t-tier1")?"tier1":""]),
 edges:all(graph,".edges path").map(el=>[el.getAttribute("d"),el.classList.contains("peer")?"peer":"transit"]),
 pings:timings
});`

type Rows=string[][]
function strings(raw:unknown):string[]{
  return Array.isArray(raw)?raw.slice(0,128).map(v=>typeof v==="string"?v.trim().slice(0,240):""):[]
}
function records(raw:unknown,n:number):Rows{
  return Array.isArray(raw)?raw.slice(0,128).map(strings).filter(row=>row.length===n&&!!row[0]):[]
}
function topology(bounds:unknown,layout:Rows,edges:Rows,origin:string){
  if(typeof bounds!=="string"||!/^0 0 [0-9.]+ [0-9.]+$/.test(bounds))return null
  const [,,width,height]=bounds.split(" ").map(Number)
  if(!(width>=100&&width<10000&&height>=60&&height<10000))return null
  const lines=edges.map(([path,kind])=>{
    if(!/^M[0-9., CL-]+$/.test(path))return ""
    return `<path d="${path}" fill="none" stroke="#8493ac" stroke-width="3"${kind==="peer"?' stroke-dasharray="6 4"':""}/>`
  })
  const boxes=layout.map(([asn,transform,type])=>{
    if(!/^AS[0-9]+$/.test(asn)||!/^translate\([0-9.]+, ?[0-9.]+\)$/.test(transform))return ""
    const color=asn===origin?"#5655bc":type==="tier1"?"#128358":"#2871be"
    return `<g transform="${transform}"><rect width="136" height="46" rx="8" fill="${color}"/><text x="68" y="30" font-size="19" text-anchor="middle" fill="white">${asn}</text></g>`
  }).join("")
  if(!boxes)return null
  const frame=Math.ceil(300*(height-34)/width)
  return {height:frame,code:`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="${frame}" viewBox="0 34 ${width} ${height-34}">${lines.join("")}${boxes}</svg>`}
}
const allowed=new Set(["位置","ASN 号码","ASN 归属","企业归属","实际用途","人机比例","邮编","经纬度"])
export function parseFinalSnapshot(json:string){
  if(typeof json!=="string"||json.length>180000)throw Error("报告不可用")
  const data=JSON.parse(json)
  const [ip,score,confidence,level,description,origin,note]=strings([data.ip,data.score,data.confidence,data.level,data.description,data.origin,data.note])
  // Reject a report explicitly tied to a non-public address; independent timings remain usable.
  const address=publicExitAddress(ip),invalidIP=!!ip&&!address
  const ratios=strings(data.ratio).map(v=>/^(人类|机器)\s*([\d.]+)%$/.exec(v)).filter(m=>m&&Number(m[2])<=100)
  const human=ratios.find(m=>m?.[1]==="人类"),machine=ratios.find(m=>m?.[1]==="机器")
  const paths:Rows[]=Array.isArray(data.paths)?data.paths.slice(0,12).map((p:unknown)=>records(p,2).filter(([as])=>/^AS\d+$/.test(as))).filter((r:Rows)=>r.length):[]
  return {
    done:data.done===true,optionalGraph:data.optionalGraph===true,reportError:data.reportError===true||invalidIP,graphError:data.graphError===true,
    ip:address,score:!invalidIP&&/^\d{1,3}$/.test(score)&&Number(score)<=100?Number(score):null,confidence,level,description,
    signals:records(data.signals,2),rows:records(data.rows,3).filter(([key])=>allowed.has(key)),
    human:human?Number(human[2]):machine&&Number(machine[2])===100?0:null,
    factors:records(data.factors,4),lists:strings(data.lists),origin:/^AS\d+$/.test(origin)?origin:"",note,paths,
    graph:topology(data.bounds,records(data.layout,3),records(data.edges,2),origin),
    pings:records(data.pings,2).filter(([,time])=>time&&!/^(?:[—–.…-]+|检测中|加载中|loading)$/i.test(time)),
  }
}
export type FinalReport=ReturnType<typeof parseFinalSnapshot>
export function finalText(value:string,privacy:boolean){
  if(!privacy)return value
  // Match a whole colon run first: a hex-like label (IPv6:, AS64512:) or trailing
  // punctuation can make the complete run invalid even when it contains an address.
  return value.replace(/(?:[\da-f]*:){2,}(?:\d+(?:\.\d+){3,}|[\da-f]*)|\d+(?:\.\d+){3,}/gi,(token,offset:number)=>{
    const cut=token.indexOf(":")+1
    const labelled=cut===1&&!token.startsWith("::")||cut>1&&offset>0&&/[a-z_]/i.test(value[offset-1])
    const starts=labelled?[cut,0]:cut===2&&offset>0&&/[一-龥]/.test(value[offset-1])?[0,cut]:[0]
    for(const start of starts){
      const address=token.slice(start)
      for(const suffix of address.endsWith(":")?["",":"]:[""]){
        const ip=address.slice(0,address.length-suffix.length)
        if(validExitAddress(ip))return token.slice(0,start)+displayExitIP(ip,true)+suffix
      }
    }
    // Ambiguous long runs, mapped IPv4 and unbracketed IPv6:port must fail closed.
    if(token.includes("::")||token.split(":").length>=8||token.includes(".")&&cut)return "IPv6 已隐藏"
    // Flattened labels can make the first octet too long or greater than 255.
    if(token.includes("."))return "IPv4 已隐藏"
    return token
  })
}

const puritySnapshot=`
if(location.origin!=="https://ipfinal.com"||!["/ip","/ip/"].includes(location.pathname)||document.querySelector(".error-card"))return null;
const info=document.querySelector("#sec-info");
const ip=info?.querySelector(".hero-ip")?.textContent?.trim();
const score=info?.querySelector(".score-big")?.textContent?.trim();
return ip&&score?JSON.stringify([ip,score]):"";`

export function aiPurityReader(){
  const active=new Set<WebViewController>()
  function release(ctrl:WebViewController){if(active.delete(ctrl))ctrl.dispose()}
  async function score(ip:string){
    if(!publicExitAddress(ip))return
    const ctrl=new WebViewController({ephemeral:true})
    active.add(ctrl)
    try{
      if(!await ctrl.loadURL("https://ipfinal.com/ip/?q="+encodeURIComponent(ip)))return
      for(let attempt=0;attempt<80&&active.has(ctrl);attempt++){
        const raw=await ctrl.evaluateJavaScript<string|null>(puritySnapshot)
        if(raw===null||!active.has(ctrl))return
        if(raw){
          const [address,value]=strings(JSON.parse(raw))
          if(address&&validExitAddress(address)&&expanded(address)===expanded(ip)&&/^\d{1,3}$/.test(value)&&Number(value)<=100)return Number(value)
          return
        }
        await new Promise<void>(resolve=>setTimeout(resolve,500))
      }
      return undefined
    }finally{release(ctrl)}
  }
  return {score,close:()=>{for(const ctrl of active)release(ctrl)}}
}

const connectivityTargets=[
  ["字节跳动","https://perfops.byte-test.com/500b-bench.jpg"],
  ["淘宝","https://www.taobao.com/favicon.ico"],
  ["微信","https://res.wx.qq.com/a/wx_fed/assets/res/NTI4MWU5.ico"],
  ["百度","https://www.baidu.com/favicon.ico"],
  ["GitHub","https://github.githubassets.com/favicons/favicon.svg"],
  ["Cloudflare","https://1.1.1.1/cdn-cgi/trace"],
  ["Google","https://www.google.com/generate_204"],
  ["YouTube","https://www.youtube.com/generate_204"],
  ["ChatGPT","https://chatgpt.com/cdn-cgi/trace"],
  ["Claude","https://claude.ai/cdn-cgi/trace"],
  ["X","https://abs.twimg.com/favicons/twitter.3.ico"],
  ["Netflix","https://assets.nflxext.com/us/ffe/siteui/common/icons/nficon2016.ico"],
]
const browserTimings=`
const targets=${JSON.stringify(connectivityTargets)};
async function measure(url){
  const ctrl=new AbortController();
  const timer=setTimeout(()=>ctrl.abort(),3000);
  const start=performance.now();
  try{
    await fetch(url,{method:"GET",mode:"no-cors",cache:"no-store",signal:ctrl.signal});
    return Math.round(performance.now()-start);
  }catch{return -1}finally{clearTimeout(timer)}
}
window.dashboardTimings=null;
(async()=>{
  await Promise.all(targets.map(([,url])=>measure(url)));
  const values=await Promise.all(targets.map(async([,url])=>{
    const samples=[];
    for(let i=0;i<6;i++){
      const ms=await measure(url);
      if(ms>=0)samples.push(ms);
    }
    samples.sort((a,b)=>a-b);
    return samples.length?samples[Math.floor(samples.length/2)]:-1;
  }));
  window.dashboardTimings=JSON.stringify(values);
})();
return true;`

export async function refreshConnectivity(ctrl:WebViewController,valid:()=>boolean):Promise<Rows>{
  if(!await ctrl.loadHTML("<!doctype html><meta charset=utf-8><title>Network</title>")||!valid())throw Error()
  await ctrl.evaluateJavaScript(browserTimings)
  for(let i=0;i<110&&valid();i++){
    const data=await ctrl.evaluateJavaScript<string|null>("return window.dashboardTimings;")
    if(data){
      const values=JSON.parse(data)
      if(!Array.isArray(values)||values.length!==connectivityTargets.length||values.some(v=>!Number.isSafeInteger(v)||v< -1))throw Error()
      return connectivityTargets.map(([name],index)=>[name,values[index]===-1?"超时":`${values[index]} ms`])
    }
    await new Promise<void>(resolve=>setTimeout(resolve,250))
  }
  throw Error()
}
