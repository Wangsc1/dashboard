import { AppEvents, Device, TimelineCanvas, VStack, useRef, useState, useEffect, useColorScheme } from 'scripting'
import { createNativePlot, updateNativePlot, advanceNativePlot, restoreNativePlot, drawNativePlot } from './native-plot'
import { getPreferences, subscribePreferences } from './preferences'
export interface CanvasPlotProps {samples:number[];tone:string;plotHeight?:number;area?:boolean;running?:boolean;percent?:boolean;plotWidth?:number;elevated?:boolean}
export function InlineCanvasPlot(props:CanvasPlotProps) {
  const height=props.plotHeight??96
  return <VStack spacing={0} frame={props.plotWidth?{width:props.plotWidth,height}:{height}}><MountedCanvasPlot {...props}/></VStack>
}
export function effectiveTheme(system:string|undefined):"light"|"dark" {
  const pref=getPreferences().theme
  return pref==="light"||pref==="dark"?pref:(system==="dark"?"dark":"light")
}
export function plotBackground(theme:string|undefined,elevated=false){return theme==='dark'?(elevated?'#2c2c2e':'#1c1c1e'):'#ffffff'}
// One process-local completion queue, NOT a frame driver. Native TimelineView owns frames.
// Final draw queues a deferred boundary update; never call React setters inside draw.
const completions=new Map<object,()=>void>()
let completionTimer:ReturnType<typeof setTimeout>|undefined
function cancelCompletion(owner:object){completions.delete(owner);if(!completions.size&&completionTimer!==undefined){clearTimeout(completionTimer);completionTimer=undefined}}
function afterFinalDraw(owner:object,finish:()=>void){
  completions.set(owner,finish)
  if(completionTimer!==undefined)return
  completionTimer=setTimeout(()=>{completionTimer=undefined;const pending=[...completions.values()];completions.clear();for(const done of pending)done()},0)
}
// Explicitly approved cadence: reduce native bridge load without changing sample timing.
const PLOT_SCHEDULE={minimumInterval:1/30}
const kickListeners=new Set<()=>void>()
export function requestPlotKick(_reason:'selected'|'appear'){for(const fn of [...kickListeners])fn()}
export function MountedCanvasPlot({samples,tone,plotHeight=96,plotWidth,area=false,running=true,percent=false,elevated=false}:CanvasPlotProps){
  const systemTheme=useColorScheme()
  const scheme=effectiveTheme(systemTheme)
  const ref=useRef<ReturnType<typeof makeHost>|null>(null)
  function makeHost(){return {model:createNativePlot(),alive:true,foreground:true,running,elevated,systemTheme,scheme,lastSamples:null as number[]|null,sampleAt:0,revision:0,ticking:true,background:plotBackground(scheme,elevated)}}
  if(!ref.current)ref.current=makeHost()
  const host=ref.current
  host.systemTheme=systemTheme;host.elevated=elevated
  const [paused,setPaused]=useState(false)
  const park=()=>{cancelCompletion(host);const ticking=host.ticking;host.ticking=false;if(host.alive&&ticking)setPaused(true)}
  const wake=()=>{cancelCompletion(host);host.revision++;if(host.alive&&host.foreground&&!host.ticking){host.ticking=true;setPaused(false)}}
  useEffect(()=>{
    host.alive=true
    const changed=(phase:'active'|'inactive'|'background')=>{
      if(!host.alive||(phase==='active'&&host.foreground))return
      host.foreground=phase==='active'
      if(host.foreground){host.systemTheme=Device?.colorScheme==='dark'?'dark':'light';host.scheme=effectiveTheme(host.systemTheme);host.background=plotBackground(host.scheme,host.elevated)}
      restoreNativePlot(host.model);host.model.active=host.running&&host.foreground
      if(host.foreground&&host.running){wake()}else{park()}
    }
    const onPref=()=>{
      const next=effectiveTheme(host.systemTheme)
      if(!host.alive||next===host.scheme)return
      host.scheme=next;host.background=plotBackground(next,host.elevated);wake()
    }
    const kick=()=>{if(!host.alive||!host.foreground||!host.running||host.ticking)return;wake()}
    AppEvents.scenePhase.addListener(changed);kickListeners.add(kick)
    const unsubscribe=subscribePreferences(onPref)
    return()=>{host.alive=false;host.ticking=false;cancelCompletion(host);unsubscribe();AppEvents.scenePhase.removeListener(changed);kickListeners.delete(kick)}
  },[host])
  useEffect(()=>{
    if(host.lastSamples!==samples){host.lastSamples=samples;host.sampleAt=Date.now()}
    host.running=running;host.scheme=scheme;host.background=plotBackground(scheme,elevated)
    updateNativePlot(host.model,{samples,tone,area,percent,running:running&&host.foreground,sampleAt:host.sampleAt},Date.now())
    // Includes paused data/style changes: one native draw, then park after its final commands.
    wake()
  },[samples,tone,area,percent,running,scheme,elevated,host])
  // A layout change is not a sample: redraw retained geometry without a synthetic x-shift.
  useEffect(()=>{wake()},[plotHeight,plotWidth,host])
  return <TimelineCanvas schedule={PLOT_SCHEDULE} paused={paused} opaque={false}
    frame={{minHeight:plotHeight,maxHeight:plotHeight,minWidth:0,maxWidth:'infinity'}}
    // Native appear/disappear are not visibility gates: TimelineCanvas pauses itself offscreen, and
    // business visibility is running/scene/unmount.
    draw={(ctx:any,size:{width:number;height:number})=>{
      if(!host.alive)return
      advanceNativePlot(host.model,Date.now())
      drawNativePlot(ctx,size,host.model,host.background)
      if(!host.model.animating&&host.ticking&&((size.width>0&&size.height>0)||!host.model.history.length)){
        const revision=host.revision
        afterFinalDraw(host,()=>{if(host.alive&&host.revision===revision&&!host.model.animating){host.ticking=false;setPaused(true)}})
      }
    }}/>
}
