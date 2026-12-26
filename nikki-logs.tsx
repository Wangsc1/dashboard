import { AppEvents, NavigationLink, Button, Form, HStack, Image, LazyVStack, Menu, Picker, ProgressView, Section, Text, TextField, ScrollView, RoundedRectangle, VStack, useEffect, useMemo, useState } from "scripting"
import { Controller, NikkiLogError, NikkiLogKind, generateNikkiDebug, controllerAuthTag, openCoreLogs, readNikkiLog, overviewSource } from "./api"
import { invalidateDetails, peekDetail, readDetail, useDetailPage } from "./router-details"
import { KernelLogLevel, LogsPage } from "./settings-ui"
import { pageBars, HOME_BG, CARD_BG, IconBadge, StatusPill, tintSurface, usePageColorScheme } from "./home-ui"

function logSearch(value:string,onChanged:(value:string)=>void,count:string){
  return <HStack spacing={8}>
    <Image systemName="magnifyingglass" foregroundStyle="secondaryLabel"/>
    <TextField title="搜索日志" prompt="输入关键词" labelsHidden textFieldStyle="plain" value={value} onChanged={onChanged} autocorrectionDisabled textInputAutocapitalization="never"/>
    {value?<Button accessibilityLabel="清除搜索" buttonStyle="plain" action={()=>onChanged("")}><Image systemName="xmark.circle.fill" foregroundStyle="secondaryLabel"/></Button>:null}
    <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{count}</Text>
  </HStack>
}

// Bound both the native text height and the number of views sent across the bridge.
function filterSnapshot(text:string,query:string){
  const keyword=query.trim().toLowerCase(),blocks:string[]=[]
  const lines=/[^\r\n]*(?:\r\n?|\n|$)/g
  let total=0,matched=0,line:RegExpExecArray|null,block="",lineCount=0
  const flush=()=>{if(block)blocks.push(block);block="";lineCount=0}
  while((line=lines.exec(text))&&line[0]){
    total++
    const value=line[0]
    if(keyword&&!value.toLowerCase().includes(keyword))continue
    matched++
    if(lineCount>=12||block.length+value.length>1200)flush()
    let start=0
    while(value.length-start>1200){
      let end=start+1200
      if(/[\uD800-\uDBFF]/.test(value[end-1])||value[end-1]==="\r"&&value[end]==="\n")end--
      blocks.push(value.slice(start,end));start=end
    }
    block+=value.slice(start);lineCount++
  }
  flush()
  return {blocks,count:keyword?`匹配 ${matched} / ${total} 行`:`共 ${total} 行`}
}
const BLOCKS_PER_PAGE=8

export const nikkiLogTitles:Record<NikkiLogKind,string>={app:"插件日志",core:"核心日志",debug:"调试日志"}
const LIVE_LOG_META=["waveform.path.ecg","systemBlue"] as const
const LOG_META:Record<NikkiLogKind,[string,string]>={app:["app.badge","systemBlue"],core:["cpu","systemOrange"],debug:["ladybug","systemPurple"]}
const LOG_DESCRIPTIONS:Record<NikkiLogKind,string>={app:"插件启动与订阅更新记录",core:"已写入文件的内核运行记录",debug:"按需生成的排障报告"}
function logEntry(title:string,subtitle:string,icon:string,color:string){
  return <HStack spacing={12} padding={{vertical:4}}>
    <IconBadge icon={icon} color={color} size={30}/>
    <VStack alignment="leading" spacing={3} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
      <Text font={15} foregroundStyle="label">{title}</Text>
      <Text font={12} foregroundStyle="secondaryLabel">{subtitle}</Text>
    </VStack>
  </HStack>
}
const LOG_KINDS=["app","core","debug"] as const
function readLogFile(c:Controller,kind:NikkiLogKind,current:()=>boolean,prefetch=false){
  return readDetail(c,`log:${kind}`,async valid=>{
    try{
      const result=await readNikkiLog(c,kind,valid)
      return {...result,loaded:true,status:result.text?"":"日志文件为空",detail:"",updated:Date.now(),prefetch}
    }catch(error){
      if(!(error instanceof NikkiLogError)||!["尚未生成","未找到文件"].includes(error.status))throw error
      return {text:"",mtime:null,loaded:false,status:error.status,detail:error.message,updated:Date.now(),prefetch}
    }
  },current,prefetch)
}
type LogSnapshot=Awaited<ReturnType<typeof readLogFile>>
function recentLog(value?:LogSnapshot){
  const age=Date.now()-(value?.updated??-Infinity)
  return age>=0&&age<10000
}
function useLogPrefetch(c:Controller|null){
  const source=c?.kind==="openwrt"&&c.plugin==="nikki"?overviewSource(c):""
  const [owner]=useState({visible:false,foreground:true})
  const warm=()=>{
    if(!c||!source||!owner.visible||!owner.foreground||source!==overviewSource(c))return
    for(const kind of LOG_KINDS){
      if(recentLog(peekDetail<LogSnapshot>(c,`log:${kind}`)))continue
      void readLogFile(c,kind,()=>owner.visible&&owner.foreground,true).catch(()=>{})
    }
  }
  useEffect(()=>{
    const phase=(value:string)=>{owner.foreground=value==="active";if(owner.foreground)warm()}
    AppEvents.scenePhase.addListener(phase)
    warm()
    return()=>AppEvents.scenePhase.removeListener(phase)
  },[source])
  useEffect(()=>()=>{owner.visible=false},[])
  return {onAppear:()=>{owner.visible=true;warm()},onDisappear:()=>{owner.visible=false}}
}
export function LogCenterPage({c}:{c:Controller|null}){
  const scheme=usePageColorScheme(),nikki=c?.kind==="openwrt"&&c.plugin==="nikki"
  const prefetch=useLogPrefetch(c)
  return <Form {...prefetch} {...pageBars(scheme)} preferredColorScheme={scheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle="日志中心" navigationBarTitleDisplayMode="inline">
    {c?<Section header={<Text>内核设置</Text>} listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      <KernelLogLevel c={c}/>
    </Section>:null}
    {c?<Section header={<Text>实时日志</Text>} listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      <NavigationLink destination={<LiveLogsPage c={c}/>}>
        {logEntry("实时日志","接收内核新日志，可暂停和筛选",...LIVE_LOG_META)}
      </NavigationLink>
    </Section>:null}
    {nikki?<Section header={<Text>Nikki 日志文件</Text>} listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      {LOG_KINDS.map(kind=><NavigationLink key={kind} destination={<NikkiLogPage c={c} kind={kind}/>}>
        {logEntry(nikkiLogTitles[kind],LOG_DESCRIPTIONS[kind],...LOG_META[kind])}
      </NavigationLink>)}
    </Section>:null}
    <Section header={<Text>面板日志</Text>} listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      <NavigationLink destination={<LogsPage/>}>
        {logEntry("面板日志","本机事件记录与日志设置","doc.text","systemGray")}
      </NavigationLink>
    </Section>
  </Form>
}
export function NikkiLogPage({c,kind}:{c:Controller;kind:NikkiLogKind}){
  const page=useDetailPage(),origin=overviewSource(c)
  const supported=c.kind==="openwrt"&&c.plugin==="nikki",source=`${origin}:${c.plugin}:${kind}`
  const cached=supported?peekDetail<LogSnapshot>(c,`log:${kind}`):undefined
  const initial={source,text:"",status:supported?"":"当前来源不支持",detail:"",loaded:false,busy:supported&&!cached,generating:false,mtime:null as number|null,...cached}
  const [view,setView]=useState(initial)
  const [owner]=useState({source,foreground:true,refresh:async(_generate:boolean)=>{}})
  const [pageIndex,setPageIndex]=useState(0)
  owner.source=source
  useEffect(()=>{
    let alive=true,confirming=false,epoch=0,flight:Promise<void>|undefined
    const valid=(at:number)=>alive&&page.alive&&page.visible&&owner.foreground&&owner.source===source&&at===epoch
    const read=async(generate:boolean,at:number)=>{
      let generated=false
      try{
        if(generate){
          setView(v=>({...v,busy:true,generating:true,status:"生成中",detail:""}))
          try{await generateNikkiDebug(c,()=>valid(at))}
          finally{invalidateDetails(c,"debugLog",origin)}
          if(!valid(at))return
          generated=true
          setPageIndex(0)
        }else setView(v=>({...v,source,busy:true,generating:false}))
        const result=await readLogFile(c,kind,()=>valid(at))
        if(generated&&!result.loaded)throw new NikkiLogError(result.status,result.detail)
        if(valid(at))setView({source,...result,busy:false,generating:false})
      }catch(error){
        if(!valid(at))return
        const failure=error instanceof NikkiLogError?error:new NikkiLogError(generate?"操作失败":"读取失败","请检查连接或稍后重试。")
        setView(v=>({...v,source,busy:false,generating:false,status:failure.status,detail:(generated?"已生成，但读取未完成。":"")+failure.message}))
      }
    }
    const refresh=async(generate=false):Promise<void>=>{
      const at=epoch
      if(!valid(at)||!supported)return
      if(generate){
        if(kind!=="debug"||confirming)return
        confirming=true
        try{
          const accepted=await Dialog.confirm({title:"生成调试报告？",message:`目标：${c.name}\n将在路由器上生成或覆盖调试报告，可能包含网络、配置等敏感信息。仅限 Nikki 已启用并正在运行时操作，生成期间请勿停用服务。`,confirmLabel:"生成并读取",cancelLabel:"取消"}).catch(()=>false)
          if(!accepted||!valid(at))return
          if(flight)await flight
          if(!valid(at)||overviewSource(c)!==origin)return
          await start(true,at)
        }finally{confirming=false}
      }else if(flight)return flight
      else await start(false,at)
    }
    function start(generate:boolean,at:number){
      flight=read(generate,at).finally(()=>{
        flight=undefined
        if(valid(epoch)&&at!==epoch)void refresh()
      })
      return flight
    }
    const visibility=(shown:boolean)=>{epoch++;if(shown)void refresh()}
    const phase=(p:string)=>{
      const active=p==="active"
      if(owner.foreground===active)return
      owner.foreground=active;epoch++;if(active)void refresh()
    }
    owner.refresh=refresh
    setView(initial)
    setPageIndex(0)
    page.listeners.add(visibility);AppEvents.scenePhase.addListener(phase)
    if(!cached?.prefetch||!recentLog(cached))void refresh()
    return()=>{alive=false;epoch++;page.listeners.delete(visibility);AppEvents.scenePhase.removeListener(phase)}
  },[source,page,supported])
  const shown=view.source===source?view:initial
  const [search,setSearch]=useState({source,value:""})
  const query=search.source===source?search.value:""
  const selectPage=(index:number)=>{if(owner.source===source)setPageIndex(index)}
  const filtered=useMemo(()=>filterSnapshot(shown?.text??"",query),[shown?.text,query])
  const pageCount=Math.ceil(filtered.blocks.length/BLOCKS_PER_PAGE)
  const activePage=Math.max(0,Math.min(pageIndex,pageCount-1)),start=activePage*BLOCKS_PER_PAGE
  const [icon,color]=LOG_META[kind]
  const pageScheme=usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle={nikkiLogTitles[kind]} navigationBarTitleDisplayMode="inline" onAppear={page.onAppear} onDisappear={page.onDisappear}>
    <Section listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      <HStack spacing={12} padding={{vertical:3}}>
        <IconBadge icon={icon} color={color} size={32}/>
        <VStack alignment="leading" spacing={3} frame={{maxWidth:"infinity",alignment:"leading"}}>
          <HStack spacing={6}>
            <Text font={15} fontWeight="semibold" foregroundStyle="label">{nikkiLogTitles[kind]}</Text>
            {shown?.status?<StatusPill text={shown.status} color={supported?"systemOrange":"systemRed"} dot={false}/>:null}
          </HStack>
          {shown?.mtime!==null&&shown?.mtime!==undefined?<Text font={11.5} foregroundStyle="secondaryLabel">更新时间：{new Date(shown.mtime*1000).toLocaleString()}</Text>:null}
        </VStack>
        <Button accessibilityLabel="刷新" buttonStyle="plain" disabled={!supported||!!shown?.generating} action={()=>owner.source===source?owner.refresh(false):undefined}>
          <HStack spacing={4} padding={{horizontal:10,vertical:6}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue",0.12,0.22)}/>}>
            <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" foregroundStyle="systemBlue"/>
            <Text font={12.5} fontWeight="medium" foregroundStyle="systemBlue">刷新</Text>
          </HStack>
        </Button>
      </HStack>
      {supported&&kind==="debug"?<Button title="生成并读取" systemImage="doc.badge.plus" buttonStyle="borderless" disabled={!shown||shown.generating} action={()=>owner.source===source?owner.refresh(true):undefined}/>:null}
      {shown?.detail&&shown.text?<Text font={12} foregroundStyle="secondaryLabel">{`${shown.detail} 下方仍为上次读取的内容。`}</Text>:null}
      {logSearch(query,value=>{if(owner.source===source){setPageIndex(0);setSearch({source,value})}},shown?.loaded?filtered.count:"")}
    </Section>
    <Section listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      {pageCount>1?<HStack spacing={10}>
        <Button buttonStyle="borderless" accessibilityLabel="日志首页" systemImage="backward.end" disabled={activePage===0} action={()=>selectPage(0)}/>
        <Button buttonStyle="borderless" title="上一页" disabled={activePage===0} action={()=>selectPage(activePage-1)}/>
        <Text font={12} foregroundStyle="secondaryLabel" monospacedDigit frame={{minWidth:0,maxWidth:"infinity"}}>{`${activePage+1} / ${pageCount}`}</Text>
        <Button buttonStyle="borderless" title="下一页" disabled={activePage===pageCount-1} action={()=>selectPage(activePage+1)}/>
        <Button buttonStyle="borderless" accessibilityLabel="日志末页" systemImage="forward.end" disabled={activePage===pageCount-1} action={()=>selectPage(pageCount-1)}/>
      </HStack>:null}
      {pageCount?<VStack key={String(activePage)} alignment="leading" spacing={0} padding={{vertical:4}} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
        {filtered.blocks.slice(start,start+BLOCKS_PER_PAGE).map((part,i)=><Text key={String(start+i)} font={12} foregroundStyle="label" fixedSize={{horizontal:false,vertical:true}}>{part}</Text>)}
      </VStack>:
        shown.busy&&!shown.generating&&!shown.loaded&&!shown.detail?
          <ProgressView controlSize="small" accessibilityLabel="加载日志" frame={{maxWidth:"infinity",minHeight:32,alignment:"leading"}}/>:
          <Text font={12} foregroundStyle="secondaryLabel" frame={{maxWidth:"infinity",minHeight:32,alignment:"leading"}}>{shown.text?"没有匹配的日志":shown.generating?"正在生成调试报告…":shown.detail||(shown.loaded?"（空日志）":"尚无可显示的日志")}</Text>}
    </Section>
  </Form>
}

const LIVE_LIMIT=200, LINE_BYTES=8192, BATCH_MS=350
const LEVELS=[["all","全部"],["debug","调试"],["info","信息"],["warning","警告"],["error","错误"]]
interface LiveLine { type:string; payload:string }
interface LiveRow extends LiveLine { id:number; receivedAt:number; display:string }
function liveRow(line:LiveLine,id:number):LiveRow {
  const receivedAt=Date.now(),date=new Date(receivedAt)
  const pad=(n:number)=>String(n).padStart(2,"0")
  const stamp=`${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return {...line,id,receivedAt,display:`[${stamp}] [${line.type.toUpperCase()}] ${line.payload}`}
}
type LiveStatus="连接中"|"已连接"|"已暂停"|"连接中断"

// Split NDJSON at LF bytes before UTF-8 decoding. A split character is never decoded
// on its own; even an unterminated or oversized line uses one fixed-size buffer.
function liveParser(emit:(line:LiveLine|null)=>void){
  const buffer=new Uint8Array(LINE_BYTES)
  let length=0,discard=false
  function finish(){
    if(length&&!discard){
      const text=Data.fromUint8Array(buffer.slice(0,length))?.toRawString("utf-8")
      if(text===null||text===undefined)emit(null)
      else if(text.trim()){
        let data:{type?:unknown;payload?:unknown}|null=null
        try{data=JSON.parse(text)}catch{}
        const type=typeof data?.type==="string"?data.type.toLowerCase():""
        const level=type==="warn"?"warning":type==="fatal"?"error":type
        if(["debug","info","warning","error"].includes(level)&&typeof data?.payload==="string")emit({type:level,payload:data.payload})
        else emit(null)
      }
    }
    length=0;discard=false
  }
  return {
    push(bytes:Uint8Array){
      for(let start=0;start<bytes.length;){
        const lf=bytes.indexOf(10,start),end=lf<0?bytes.length:lf
        if(!discard){
          if(length+end-start>LINE_BYTES){discard=true;emit(null)}
          else{buffer.set(bytes.subarray(start,end),length);length+=end-start}
        }
        if(lf<0)break
        finish();start=lf+1
      }
    },
    finish,
    clear(){if(length)discard=true;length=0},
  }
}

interface LiveReader {
  read():Promise<{done:boolean;value?:Uint8Array|{toUint8Array():Uint8Array|null}}>
  cancel():Promise<void>
  releaseLock():void
}
interface LiveStream {
  abort:AbortController
  reader?:LiveReader
  parser:ReturnType<typeof liveParser>
  timer?:ReturnType<typeof setTimeout>
}
function closeReader(reader:LiveReader){
  try{void reader.cancel().catch(()=>{})}catch{}
  try{reader.releaseLock()}catch{}
}

export function LiveLogsPage({c}:{c:Controller}){
  const page=useDetailPage(),pageScheme=usePageColorScheme(page)
  const source=JSON.stringify(c)+controllerAuthTag(c)
  // Native navigation may build a destination before the user opens it. Only
  // onAppear can arm this page, independently of useDetailPage's initial visibility.
  const [owner]=useState({source,appeared:false,foreground:true,paused:false,sync:()=>{},clear:()=>{}})
  owner.source=source
  const [view,setView]=useState({source,status:"连接中" as LiveStatus,rows:[] as LiveRow[],skipped:0})
  const [filter,setFilter]=useState({source,query:"",level:"all"})
  useEffect(()=>{
    const rows:LiveRow[]=[]
    let alive=true,seq=0,skipped=0,stream:LiveStream|null=null,status:LiveStatus="连接中"
    const visible=()=>alive&&page.alive&&page.visible&&owner.appeared&&owner.foreground&&owner.source===source
    const publish=(next:LiveStatus=status)=>{
      status=next
      setView({source,status,rows:rows.slice().reverse(),skipped})
    }
    const stop=()=>{
      const old=stream
      if(!old)return
      stream=null
      if(old.timer!==undefined)clearTimeout(old.timer)
      old.abort.abort()
      if(old.reader)closeReader(old.reader)
    }
    const receive=async(s:LiveStream)=>{
      const current=()=>stream===s&&visible()
      try{
        const response=await openCoreLogs(c,s.abort.signal)
        const reader:LiveReader=response.body.getReader()
        if(!current()){closeReader(reader);return}
        s.reader=reader
        publish("已连接")
        while(current()){
          const {done,value}=await reader.read()
          if(!current())return
          if(done){s.parser.finish();break}
          const bytes=value&&"toUint8Array" in value?value.toUint8Array():value
          if(!bytes||!ArrayBuffer.isView(bytes)||bytes.BYTES_PER_ELEMENT!==1)throw Error()
          s.parser.push(bytes)
        }
      }catch{
        // Never surface a transport exception, URL, response body or malformed record.
      }finally{
        if(stream===s){stop();if(visible())publish("连接中断")}
      }
    }
    const sync=()=>{
      if(!visible()){stop();return}
      if(owner.paused){stop();publish("已暂停");return}
      if(stream)return
      const s:LiveStream={abort:new AbortController(),parser:liveParser(line=>{
        if(line){
          if(rows.length===LIVE_LIMIT)rows.shift()
          rows.push(liveRow(line,++seq))
        }else skipped++
        if(s.timer===undefined)s.timer=setTimeout(()=>{
          s.timer=undefined
          if(stream===s&&visible())publish()
        },BATCH_MS)
      })}
      stream=s;publish("连接中");void receive(s)
    }
    const phase=(value:string)=>{
      const active=value==="active"
      if(owner.foreground===active)return
      owner.foreground=active;sync()
    }
    owner.sync=sync
    owner.clear=()=>{
      if(!visible())return
      stream?.parser.clear();rows.length=0;skipped=0;publish()
    }
    // Arm once on a real native appearance; after that, logical visibility
    // (including scene restoration without a second onAppear) owns the stream.
    page.listeners.add(sync)
    AppEvents.scenePhase.addListener(phase)
    sync()
    return ()=>{alive=false;page.listeners.delete(sync);stop();AppEvents.scenePhase.removeListener(phase)}
  },[source,page])

  const {query,level}=filter.source===source?filter:{query:"",level:"all"}
  const updateFilter=(patch:{query?:string;level?:string})=>{
    if(owner.source!==source)return
    setFilter(previous=>({...(previous.source===source?previous:{source,query:"",level:"all"}),...patch}))
  }
  const rows=view.source===source?view.rows:[],keyword=query.trim().toLowerCase()
  const matches=rows.filter(row=>(level==="all"||row.type===level)&&(!keyword||row.payload.toLowerCase().includes(keyword)))
  const status=view.source===source?view.status:"连接中",failed=status==="连接中断",paused=status==="已暂停"
  const action=failed?"重试":paused?"继续":"暂停"
  const appear=()=>{page.onAppear();owner.appeared=true;owner.sync()}
  const disappear=()=>page.onDisappear()
  const last=rows[0]?.receivedAt
  const count=keyword||level!=="all"?`匹配 ${matches.length} / ${rows.length} 条`:`共 ${rows.length} 条`
  const toolbar={topBarTrailing:<Menu accessibilityLabel="实时日志选项" label={<Image systemName="ellipsis"/>}>
    <Picker title="日志等级" pickerStyle="menu" value={level} onChanged={(value:string)=>updateFilter({level:value})}>
      {LEVELS.map(([key,title])=><Text key={key} tag={key}>{title}</Text>)}
    </Picker>
    <Button title="清空" accessibilityLabel="清空本地日志" systemImage="trash" action={()=>{if(owner.source===source)owner.clear()}}/>
  </Menu>}
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle="实时日志" navigationBarTitleDisplayMode="inline" toolbar={toolbar} onAppear={appear} onDisappear={disappear}>
    <Section listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      <HStack spacing={12} padding={{vertical:3}}>
        <IconBadge icon={LIVE_LOG_META[0]} color={LIVE_LOG_META[1]} size={32}/>
        <VStack alignment="leading" spacing={3} frame={{maxWidth:"infinity",alignment:"leading"}}>
          <HStack spacing={6}>
            <Text font={15} fontWeight="semibold" foregroundStyle="label">实时日志</Text>
            {status!=="已连接"?<StatusPill text={status} color={failed?"systemRed":paused?"systemOrange":"systemBlue"} dot={false}/>:null}
          </HStack>
          <Text font={11.5} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.75}>{last!==undefined?`更新时间：${new Date(last).toLocaleString()}`:status==="已连接"?"已连接 · 等待日志":"尚未收到日志"}</Text>
        </VStack>
        <Button accessibilityLabel={action} buttonStyle="plain" action={()=>{if(owner.source===source){owner.paused=action==="暂停";owner.sync()}}}>
          <HStack spacing={4} padding={{horizontal:10,vertical:6}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue",0.12,0.22)}/>}>
            <Image systemName={failed?"arrow.clockwise":paused?"play.fill":"pause.fill"} font={12} fontWeight="semibold" foregroundStyle="systemBlue"/>
            <Text font={12.5} fontWeight="medium" foregroundStyle="systemBlue">{action}</Text>
          </HStack>
        </Button>
      </HStack>
      {logSearch(query,value=>updateFilter({query:value}),level==="all"?count:`${LEVELS.find(([id])=>id===level)?.[1]} · ${count}`)}
      {view.source===source&&view.skipped?<Text font={12} foregroundStyle="systemOrange">{`已跳过 ${view.skipped} 条无效或过长的日志`}</Text>:null}
    </Section>
    <Section listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>
      {matches.length?<ScrollView><LazyVStack alignment="leading" spacing={0} padding={{vertical:4}}>
        {matches.map(row=><Text key={row.id} font={12} foregroundStyle="label" fixedSize={{horizontal:false,vertical:true}} frame={{maxWidth:"infinity",alignment:"leading"}}>{row.display}</Text>)}
      </LazyVStack></ScrollView>:<Text font={12} foregroundStyle="secondaryLabel" frame={{maxWidth:"infinity",minHeight:32,alignment:"leading"}}>{rows.length?"没有匹配的日志":failed?"无法读取实时日志，请重试":paused?"已暂停接收":"等待日志…"}</Text>}
    </Section>
  </Form>
}
