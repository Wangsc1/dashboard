import { AppEvents, NavigationLink, Button, Divider, Form, HStack, Image, LazyVStack, Menu, Picker, Section, Text, TextField, ScrollView, RoundedRectangle, Spacer, VStack, modifiers, useEffect, useMemo, useState } from "scripting"
import { Controller, NikkiLogError, NikkiLogKind, generateNikkiDebug, controllerAuthTag, openCoreLogs, readNikkiLog, overviewSource } from "./api"
import { useDetailPage } from "./router-details"
import { KernelLogLevel, LogsPage } from "./settings-ui"
import { HOME_BG, CARD_BG, CARD_RADIUS, CARD_STROKE, IconBadge, StatusPill, tintSurface, usePageColorScheme } from "./home-ui"

const logBlue={light:"#1263ea",dark:"#72a7ff"},logAmber={light:"#bb5a04",dark:"#ffb369"},logRed={light:"#ce3445",dark:"#ff7f8e"}
function logSurface(radius=CARD_RADIUS){
  return <RoundedRectangle cornerRadius={radius} fill={CARD_BG} stroke={CARD_STROKE}/>
}
function logSearch(value:string,onChanged:(value:string)=>void,count:string,standalone=false){
  return <HStack spacing={8} font={14} modifiers={standalone?modifiers().padding({horizontal:13,vertical:11}).background(logSurface(15)):undefined}>
    <Image systemName="magnifyingglass" foregroundStyle="secondaryLabel"/>
    <TextField title="搜索日志" prompt={standalone?"按域名或关键词筛选":"输入关键词"} labelsHidden textFieldStyle="plain" value={value} onChanged={onChanged} autocorrectionDisabled textInputAutocapitalization="never"/>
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
  return <HStack spacing={10} frame={{minHeight:64}} contentShape="rect">
    <IconBadge icon={icon} color={color} size={36}/>
    <VStack alignment="leading" spacing={4} frame={{minWidth:0,maxWidth:"infinity",alignment:"leading"}}>
      <Text font={14.5} fontWeight="semibold" foregroundStyle="label">{title}</Text>
      <Text font={12} foregroundStyle="secondaryLabel">{subtitle}</Text>
    </VStack>
    <Image systemName="chevron.right" font={11} foregroundStyle="secondaryLabel"/>
  </HStack>
}
function logHeading(title:string){
  return <Text font={17} fontWeight="bold" foregroundStyle="label" padding={{leading:3,top:4}}>{title}</Text>
}
export function LogCenterPage({c}:{c:Controller|null}){
  const scheme=usePageColorScheme(),nikki=c?.kind==="openwrt"&&c.plugin==="nikki"
  // The directory must not subscribe to a stream or open a remote file by default.
  return <ScrollView preferredColorScheme={scheme} background={HOME_BG} navigationTitle="日志中心" navigationBarTitleDisplayMode="inline">
    <VStack alignment="leading" spacing={12} padding={{horizontal:16,vertical:10}}>
      {logHeading("日志查看")}
      <VStack spacing={0} padding={{horizontal:15}} background={logSurface()}>
        {c?<><NavigationLink destination={<LiveLogsPage c={c}/>}>
          {logEntry("实时日志","接收内核新日志，可暂停和筛选",...LIVE_LOG_META)}
        </NavigationLink><Divider/></>:null}
        <NavigationLink destination={<LogsPage/>}>
          {logEntry("面板日志","本机事件记录与日志设置","terminal","systemGreen")}
        </NavigationLink>
      </VStack>
      {nikki?<>
        {logHeading("Nikki 日志文件")}
        <VStack spacing={0} padding={{horizontal:15}} background={logSurface()}>
          {(["app","core","debug"] as const).map((kind,i)=><VStack key={kind} spacing={0}>
            {i>0?<Divider/>:null}
            <NavigationLink destination={<NikkiLogPage c={c} kind={kind}/>}>{logEntry(nikkiLogTitles[kind],LOG_DESCRIPTIONS[kind],...LOG_META[kind])}</NavigationLink>
          </VStack>)}
        </VStack>
      </>:null}
      {c?<>
        {logHeading("内核设置")}
        <VStack padding={{horizontal:15,vertical:12}} background={logSurface()}><KernelLogLevel c={c}/></VStack>
      </>:null}
    </VStack>
  </ScrollView>
}
export function NikkiLogPage({c,kind}:{c:Controller;kind:NikkiLogKind}){
  const page=useDetailPage(),source=`${overviewSource(c)}:${kind}`
  const supported=c.kind==="openwrt"&&c.plugin==="nikki"
  const initial={source,text:"",status:supported?"尚未读取":"当前来源不支持",detail:"",loaded:false,busy:false,mtime:null as number|null}
  const [view,setView]=useState(initial)
  const [owner]=useState({source,foreground:true,refresh:async(_generate:boolean)=>{}})
  const [pageIndex,setPageIndex]=useState(0)
  owner.source=source
  useEffect(()=>{
    let alive=true,busy=false,epoch=0,pending=false
    const valid=(at:number)=>alive&&page.alive&&page.visible&&owner.foreground&&owner.source===source&&at===epoch
    const refresh=async(generate=false)=>{
      if(!valid(epoch)||!supported||(generate&&kind!=="debug"))return
      if(busy){if(!generate)pending=true;return}
      busy=true;pending=false;const at=epoch
      let generated=false
      try{
        if(generate){
          const accepted=await Dialog.confirm({title:"生成调试报告？",message:`目标：${c.name}\n将在路由器上生成或覆盖调试报告，可能包含网络、配置等敏感信息。仅限 Nikki 已启用并正在运行时操作，生成期间请勿停用服务。`,confirmLabel:"生成并读取",cancelLabel:"取消"})
          if(!accepted||!valid(at)||`${overviewSource(c)}:${kind}`!==source)return
          setView(v=>({...v,busy:true,status:"生成中",detail:""}))
          await generateNikkiDebug(c,()=>valid(at))
          if(!valid(at))return
          generated=true
          setPageIndex(0)
        }
        setView(v=>({...v,source,busy:true,status:"",detail:""}))
        const result=await readNikkiLog(c,kind,()=>valid(at))
        if(valid(at))setView({source,text:result.text,loaded:true,busy:false,status:result.text?"":"日志文件为空",detail:"",mtime:result.mtime})
      }catch(error){
        if(!valid(at))return
        const failure=error instanceof NikkiLogError?error:new NikkiLogError(generate?"操作失败":"读取失败","请检查连接或稍后重试。")
        setView(v=>({...v,source,busy:false,status:failure.status,detail:(generated?"已生成，但读取未完成。":"")+failure.message}))
      }finally{
        busy=false
        if(valid(epoch)&&(pending||at!==epoch))void refresh()
      }
    }
    const visibility=(shown:boolean)=>{epoch++;if(shown)void refresh();else pending=false}
    const phase=(p:string)=>{
      const active=p==="active"
      if(owner.foreground===active)return
      owner.foreground=active;epoch++;if(active)void refresh();else pending=false
    }
    owner.refresh=refresh
    setView(initial)
    setPageIndex(0)
    page.listeners.add(visibility);AppEvents.scenePhase.addListener(phase);void refresh()
    return()=>{alive=false;epoch++;page.listeners.delete(visibility);AppEvents.scenePhase.removeListener(phase)}
  },[source,page,supported])
  const shown=view.source===source?view:null
  const [search,setSearch]=useState({source,value:""})
  const query=search.source===source?search.value:""
  const selectPage=(index:number)=>{if(owner.source===source)setPageIndex(index)}
  const filtered=useMemo(()=>filterSnapshot(shown?.text??"",query),[shown?.text,query])
  const pageCount=Math.ceil(filtered.blocks.length/BLOCKS_PER_PAGE)
  const activePage=Math.max(0,Math.min(pageIndex,pageCount-1)),start=activePage*BLOCKS_PER_PAGE
  const [icon,color]=LOG_META[kind]
  const pageScheme=usePageColorScheme(page)
  return <Form preferredColorScheme={pageScheme} background={HOME_BG} scrollContentBackground="hidden" navigationTitle={nikkiLogTitles[kind]} navigationBarTitleDisplayMode="inline" onAppear={page.onAppear} onDisappear={page.onDisappear}>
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
        <Button accessibilityLabel="刷新" buttonStyle="plain" disabled={!supported||!!shown?.busy} action={()=>owner.source===source?owner.refresh(false):undefined}>
          <HStack spacing={4} padding={{horizontal:10,vertical:6}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue",0.12,0.22)}/>}>
            <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" foregroundStyle="systemBlue"/>
            <Text font={12.5} fontWeight="medium" foregroundStyle="systemBlue">刷新</Text>
          </HStack>
        </Button>
      </HStack>
      {supported&&kind==="debug"?<Button title="生成并读取" systemImage="doc.badge.plus" buttonStyle="borderless" disabled={!shown||shown.busy} action={()=>owner.source===source?owner.refresh(true):undefined}/>:null}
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
        <Text font={12} foregroundStyle="secondaryLabel" frame={{maxWidth:"infinity",minHeight:32,alignment:"leading"}}>{shown?.text?"没有匹配的日志":shown?.busy?(shown.status==="生成中"?"正在生成调试报告…":"正在读取日志…"):shown?.detail||(shown?.loaded?"（空日志）":"尚无可显示的日志")}</Text>}
    </Section>
  </Form>
}

const LIVE_LIMIT=200, LINE_BYTES=8192, BATCH_MS=350
const LEVELS=[["all","全部"],["debug","调试"],["info","信息"],["warning","警告"],["error","错误"]]
interface LiveLine { type:string; payload:string }
interface LiveRow extends LiveLine { id:number; receivedAt:number; stamp:string; host?:string }
function liveRow(line:LiveLine,id:number):LiveRow {
  const receivedAt=Date.now(),date=new Date(receivedAt)
  const pad=(n:number)=>String(n).padStart(2,"0")
  const stamp=`${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  // Highlight a destination only for the explicit Mihomo transport format.
  // Show (and filter) the original payload verbatim, including unmatched lines.
  const host=/^\[(?:TCP|UDP)\]\s+\S+\s+-->\s+([A-Za-z0-9._-]{1,253})(?::\d{1,5})?(?=\s|$)/.exec(line.payload)?.[1]
  return {...line,id,receivedAt,stamp,host}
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
  const nikki=c.kind==="openwrt"&&c.plugin==="nikki"
  const [route,setRoute]=useState({source,target:"live"})
  const target=route.source===source?route.target:"live"
  const select=(next:string)=>{
    if(owner.source!==source||!(next==="live"||next==="panel"||next==="core"&&nikki))return
    setRoute({source,target:next})
  }
  // Only instantiate an existing destination after an explicit selection. The
  // native push/pop still owns stream suspension, filters and paused state.
  const navigationDestination={isPresented:target!=="live",onChanged:(shown:boolean)=>{if(!shown)select("live")},
    content:target==="panel"?<LogsPage/>:target==="core"&&nikki?<NikkiLogPage c={c} kind="core"/>:<Text/>}
  const toolbar={topBarTrailing:<HStack spacing={12}>
    <Button title={action} accessibilityLabel={action} action={()=>{if(owner.source===source){owner.paused=action==="暂停";owner.sync()}}}/>
    <Menu accessibilityLabel="实时日志选项" label={<Image systemName="ellipsis.circle"/>}>
      <Picker title="日志等级" pickerStyle="menu" value={level} onChanged={(value:string)=>updateFilter({level:value})}>
        {LEVELS.map(([key,title])=><Text key={key} tag={key}>{title}</Text>)}
      </Picker>
      <Button title="清空" accessibilityLabel="清空本地日志" systemImage="trash" action={()=>{if(owner.source===source)owner.clear()}}/>
    </Menu>
  </HStack>}
  const statusColor=status==="已连接"?{light:"#07875e",dark:"#47d9a8"}:failed?logRed:paused?logAmber:logBlue
  return <ScrollView preferredColorScheme={pageScheme} background={HOME_BG} navigationTitle="实时日志" navigationBarTitleDisplayMode="inline" navigationDestination={navigationDestination} toolbar={toolbar} onAppear={appear} onDisappear={disappear}>
    <VStack alignment="leading" spacing={12} padding={{horizontal:16,vertical:10}}>
      <Picker title="日志类型" labelsHidden pickerStyle="segmented" value={target} onChanged={select}>
        <Text tag="live">实时日志</Text><Text tag="panel">面板日志</Text>{nikki?<Text tag="core">核心日志</Text>:null}
      </Picker>
      {logSearch(query,value=>updateFilter({query:value}),level==="all"?count:`${LEVELS.find(([id])=>id===level)?.[1]} · ${count}`,true)}
      <VStack alignment="leading" spacing={5} padding={{horizontal:3}}>
        <HStack>
          <Text font={17} fontWeight="bold" foregroundStyle="label">实时日志</Text><Spacer/>
          <Text font={11.5} fontWeight="semibold" foregroundStyle={statusColor} padding={{horizontal:9,vertical:5}}
            background={<RoundedRectangle cornerRadius={13} fill={tintSurface(statusColor.light,0.10,0.22)}/>}>{status==="已连接"?"接收中":status}</Text>
        </HStack>
        {last!==undefined?<Text font={11.5} foregroundStyle="secondaryLabel" monospacedDigit>{`更新时间：${new Date(last).toLocaleString()}`}</Text>:null}
        {view.source===source&&view.skipped?<Text font={12} foregroundStyle={logAmber}>{`已跳过 ${view.skipped} 条无效或过长的日志`}</Text>:null}
      </VStack>
      {matches.length?<LazyVStack alignment="leading" spacing={0} padding={{horizontal:15}} background={logSurface()}>
        {matches.map((row,i)=><VStack key={row.id} alignment="leading" spacing={0}>
          {i>0?<Divider/>:null}
          <VStack alignment="leading" spacing={6} padding={{vertical:14}}>
            <HStack spacing={8}>
              <Text font={12} fontWeight="medium" foregroundStyle={row.type==="info"?logBlue:row.type==="warning"?logAmber:row.type==="error"?logRed:"secondaryLabel"}>{row.type.toUpperCase()}</Text>
              <Spacer minLength={0}/>
              <Text font={11} monospacedDigit foregroundStyle="secondaryLabel">{row.stamp}</Text>
            </HStack>
            {row.host?<Text font={13} fontWeight="bold" foregroundStyle="label" fixedSize={{horizontal:false,vertical:true}}>{row.host}</Text>:null}
            <Text font={12} fontWeight={row.host?"regular":"medium"} monospacedDigit foregroundStyle={row.host?"secondaryLabel":"label"} fixedSize={{horizontal:false,vertical:true}} frame={{maxWidth:"infinity",alignment:"leading"}}>{row.payload}</Text>
          </VStack>
        </VStack>)}
      </LazyVStack>:<Text font={13} foregroundStyle="secondaryLabel" modifiers={modifiers().frame({maxWidth:"infinity",minHeight:44}).padding(15).background(logSurface())}>{rows.length?"没有匹配的日志":failed?"无法读取实时日志，请重试":paused?"已暂停接收":"等待日志…"}</Text>}
    </VStack>
  </ScrollView>
}
