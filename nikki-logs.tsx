import { AppEvents, Button, Form, HStack, Image, Section, Text, ScrollView, RoundedRectangle, VStack, useEffect, useState } from "scripting"
import { Controller, NikkiLogKind, readNikkiLog, overviewSource } from "./api"
import { useDetailPage } from "./router-details"
import { HOME_BG, CARD_BG, IconBadge, StatusPill, tintSurface, usePageColorScheme } from "./home-ui"

export const nikkiLogTitles:Record<NikkiLogKind,string>={app:"插件日志",core:"核心日志",debug:"调试日志"}
const LOG_META:Record<NikkiLogKind,[string,string]>={app:["app.badge","systemBlue"],core:["cpu","systemOrange"],debug:["ladybug","systemPurple"]}
export function NikkiLogPage({c,kind}:{c:Controller;kind:NikkiLogKind}){
  const page=useDetailPage(),source=`${overviewSource(c)}:${kind}`
  const [view,setView]=useState({source,text:"",status:"尚未读取",loaded:false,busy:false,mtime:null as number|null})
  const [owner]=useState({source,refresh:()=>{}})
  owner.source=source
  const supported=c.kind==="openwrt"&&c.plugin==="nikki"
  useEffect(()=>{
    let alive=true,foreground=true,busy=false,epoch=0,pending=false
    const valid=(at:number)=>alive&&page.alive&&page.visible&&foreground&&owner.source===source&&at===epoch
    const refresh=async()=>{
      if(!alive||!page.alive||!page.visible||!foreground||!supported)return
      if(busy){pending=true;return}
      busy=true;pending=false;const at=epoch
      setView(v=>({...v,source,busy:true,status:""}))
      try{
        const result=await readNikkiLog(c,kind,()=>valid(at))
        if(valid(at))setView({source,text:result.text,loaded:true,busy:false,status:result.text?"":"日志文件为空",mtime:result.mtime})
      }catch{
        if(valid(at))setView(v=>({...v,source,busy:false,status:"暂无日志"}))
      }finally{
        busy=false
        if(alive&&owner.source===source&&page.visible&&foreground&&(pending||at!==epoch))void refresh()
      }
    }
    const visibility=(shown:boolean)=>{epoch++;if(shown)void refresh();else pending=false}
    const phase=(p:string)=>{foreground=p==="active";epoch++;if(foreground)void refresh();else pending=false}
    owner.refresh=()=>{void refresh()}
    setView({source,text:"",status:supported?"尚未读取":"仅支持 OpenWrt Nikki，当前来源不支持",loaded:false,busy:false,mtime:null})
    page.listeners.add(visibility);AppEvents.scenePhase.addListener(phase);void refresh()
    return()=>{alive=false;epoch++;page.listeners.delete(visibility);AppEvents.scenePhase.removeListener(phase)}
  },[source,page,supported])
  const shown=view.source===source?view:null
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
        <Button accessibilityLabel="刷新" buttonStyle="plain" disabled={!supported||!!shown?.busy} action={()=>owner.refresh()}>
          <HStack spacing={4} padding={{horizontal:10,vertical:6}} background={<RoundedRectangle cornerRadius={10} fill={tintSurface("systemBlue",0.12,0.22)}/>}>
            <Image systemName="arrow.clockwise" font={12} fontWeight="semibold" foregroundStyle="systemBlue"/>
            <Text font={12.5} fontWeight="medium" foregroundStyle="systemBlue">刷新</Text>
          </HStack>
        </Button>
      </HStack>
    </Section>
    <Section listRowBackground={<RoundedRectangle cornerRadius={0} fill={CARD_BG}/>}>{shown?.loaded&&shown.text?<ScrollView><Text font={12} foregroundStyle="label" padding={{vertical:4}}>{shown.text}</Text></ScrollView>:<Text font={12} foregroundStyle="secondaryLabel" frame={{maxWidth:"infinity",minHeight:32,alignment:"leading"}}>{shown?.loaded?"（空日志）":"尚无可显示的日志"}</Text>}</Section>
  </Form>
}
