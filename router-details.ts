// Router-details snapshots are process-local only (may include private config).
// Two concurrent resource chains max; no mutations are ever scheduled here.
import * as api from './api'
import { SceneVisibility } from './dashboard-model'
import { AppEvents, useEffect, useState } from 'scripting'
type Controller = api.Controller
export const detailReads = {
  interfaces: (c:Controller) => api.loadWrtInterfaces(c), leases: (c:Controller) => api.loadWrtLeases(c),
  docker: (c:Controller) => api.loadDockerOverview(c), containers: (c:Controller) => api.loadDockerContainers(c),
  images: (c:Controller) => api.loadDockerImages(c), dockerSettings: (c:Controller) => api.loadDockerSettings(c),
  frp: (c:Controller) => api.loadFrp(c), installed: (c:Controller) => api.loadInstalledPkgs(c),
  available: (c:Controller) => api.loadAvailablePkgs(c,true), disk: (c:Controller) => api.loadDiskUsage(c),
}
export type DetailKey = keyof typeof detailReads | "luciMenu" | `log:${api.NikkiLogKind}` | `panel:${api.WrtPanel}` | `container:${string}`
type Entry = { updated?: number; value?: any; pending?: Promise<any>; epoch:number; readers?: Set<()=>boolean>; requestPhase?:number }
const snapshots = new Map<string, Map<string,Entry>>()
const sourceByControllerId = new Map<string, Set<string>>()
api.onControllerRemoved(id => {
  for (const src of sourceByControllerId.get(id) ?? []) snapshots.delete(src)
  sourceByControllerId.delete(id)
})
const invalidations=new Set<(source:string,key:string)=>void>()
let foreground = true, selectedSource = '', phaseEpoch = 0, working = 0, owners = 0
const queue: Array<{pending:Promise<any>;run:()=>Promise<void>;cancel:()=>void;valid:()=>boolean}> = []
function entry(c:Controller,key:string):Entry {
  const source=api.overviewSource(c)
  let tracked=sourceByControllerId.get(c.id);if(!tracked){tracked=new Set();sourceByControllerId.set(c.id,tracked)}tracked.add(source)
  let resources=snapshots.get(source)
  if(!resources){if(snapshots.size>=8)snapshots.delete(snapshots.keys().next().value!);resources=new Map();snapshots.set(source,resources)}
  let e=resources.get(key)
  if(!e){e={epoch:0};resources.set(key,e)}
  return e
}
export function selectDetailsSource(c:Controller|null){
  const source=c?api.overviewSource(c):''
  if(selectedSource!==source){selectedSource=source;phaseEpoch++;pump()}
  return source
}
function pump(prune=true){
  if(prune)for(let i=queue.length-1;i>=0;i--)if(!queue[i].valid()){queue.splice(i,1)[0].cancel()}
  while(foreground&&working<2&&queue.length){
    const job=queue.shift()!;working++
    void job.run().finally(()=>{working--;pump(false)})
  }
}
const stale=()=>new Error('路由器详情来源或读取代次已改变')
export function peekDetail<T>(c:Controller,key:DetailKey):T|undefined{return entry(c,key).value}
export function invalidateDetails(c:Controller,group:'docker'|'frp'|'software'|'debugLog',source=api.overviewSource(c)){
  const resources=snapshots.get(source);if(!resources)return
  const keys=group==='debugLog'?['log:debug']:group==='docker'?['docker','containers','images','dockerSettings']:group==='frp'?['frp']:['installed','available','disk']
  for(const [key,e]of resources)if(keys.includes(key)||(group==='docker'&&key.startsWith('container:'))){e.epoch++;e.value=undefined;e.pending=undefined;for(const notify of invalidations)notify(source,key)}
  pump()
}
export function readDetail<T>(c:Controller,key:DetailKey,read:(current:()=>boolean)=>Promise<T>,validOwner:()=>boolean=()=>true,prefetch=false):Promise<T>{
  const source=api.overviewSource(c),e=entry(c,key)
  if(e.pending){
    // A destination can adopt a still-running settings prefetch when the
    // settings owner unmounts. Paused/old-generation work must settle first.
    e.readers?.add(validOwner)
    if(!prefetch){
      const i=queue.findIndex(job=>job.pending===e.pending)
      if(i>0)queue.unshift(queue.splice(i,1)[0])
    }
    if(e.requestPhase!==phaseEpoch){
      return e.pending.catch(error=>{
        if(foreground&&selectedSource===source&&validOwner())return readDetail(c,key,read,validOwner,prefetch)
        throw error
      })
    }
    return e.pending
  }
  const epoch=e.epoch,phase=phaseEpoch,readers=new Set([validOwner]);e.readers=readers;e.requestPhase=phase
  const queued=()=>foreground&&selectedSource===source&&phaseEpoch===phase&&e.epoch===epoch&&[...readers].some(alive=>alive())
  const valid=()=>queued()&&api.overviewSource(c)===source
  let resolve!:(v:T)=>void,reject!:(e:any)=>void
  const pending=new Promise<T>((yes,no)=>{resolve=yes;reject=no});e.pending=pending
  const finish=()=>{if(e.pending===pending){e.pending=undefined;e.readers=undefined}}
  const job={pending,valid:queued,cancel:()=>{finish();reject(stale())},run:async()=>{
    try{if(!valid())throw stale();const value=await read(valid);if(!valid())throw stale();e.value=value;e.updated=Date.now();resolve(value)}catch(error){reject(error)}finally{finish()}
  }}
  if(prefetch)queue.push(job);else queue.unshift(job)
  pump(!foreground||!queued());return pending
}
// Only the latest destination can be restored. Reuse Root's phase observer:
// covered pages must not retain their own scene subscriptions or read owners.
let detailPhase: ((active:boolean)=>void) | undefined
function scene(phase:'active'|'inactive'|'background'){
  const next=phase==='active'
  if(foreground!==next){foreground=next;phaseEpoch++;pump();detailPhase?.(next)}
}
// Root observes phase without starting any prefetch. This keeps background
// state accurate even while settings and all detail destinations are unmounted.
export function observeDetailsPhase(){
  if(owners++===0)AppEvents.scenePhase.addListener(scene)
  return ()=>{if(--owners===0)AppEvents.scenePhase.removeListener(scene)}
}
function own(c:Controller){selectDetailsSource(c);return observeDetailsPhase()}

export function prefetchWrtPanels(c:Controller,panels:Set<api.WrtPanel>,current:()=>boolean){
  if(c.kind!=='openwrt'||!foreground||selectedSource!==api.overviewSource(c)||!current())return
  for(const panel of panels){
    const key:DetailKey=`panel:${panel}`,resource=entry(c,key)
    const age=Date.now()-(resource.updated??-Infinity)
    if(resource.value!==undefined&&age>=0&&age<30000)continue
    void readDetail(c,key,()=>api.loadWrtPanel(c,panel),current,true).catch(()=>{})
  }
}

export function prefetchRouterDetails(c:Controller){
  if(c.kind!=='openwrt')return ()=>{}
  const release=own(c),source=api.overviewSource(c);let alive=true
  const valid=()=>alive
  const schedule=(resume=false)=>{
    if(!alive||!foreground||selectedSource!==source||api.overviewSource(c)!==source)return
    const recent=(key:DetailKey)=>{
      const e=snapshots.get(source)?.get(key)
      const age=Date.now()-(e?.updated??-Infinity)
      return resume&&age>=0&&age<30000 ? e?.value : undefined
    }
    const inspect=(list:api.DockerContainer[])=>{
      if(!alive||!foreground||selectedSource!==source||api.overviewSource(c)!==source)return
      for(const container of list){
        const key:DetailKey=`container:${container.id}`
        if(recent(key)===undefined)void readDetail(c,key,()=>api.loadContainerDetail(c,container.id),valid,true).catch(()=>{})
      }
    }
    for(const key of Object.keys(detailReads) as (keyof typeof detailReads)[]){
      const cached=recent(key)
      if(cached!==undefined){if(key==='containers')inspect(cached);continue}
      const read=()=>detailReads[key](c) as Promise<any>
      void readDetail(c,key,read,valid,true).then(value=>{if(key==='containers')inspect(value)}).catch(()=>{})
    }
  }
  const changed=(phase:'active'|'inactive'|'background')=>{if(phase==='active')schedule(true)}
  AppEvents.scenePhase.addListener(changed)
  schedule()
  return ()=>{alive=false;AppEvents.scenePhase.removeListener(changed);release();pump()}
}
// Native navigation can retain a mounted destination while it is covered or
// being popped. Visibility, not eventual component disposal, owns page reads.
export function useDetailPage(){
  const [{page,phase}]=useState(()=>{
    const listeners=new Set<(visible:boolean)=>void>()
    const state={visible:true,alive:true,visit:0,listeners,onAppear:()=>{},onDisappear:()=>{}}
    const change=(visible:boolean)=>{if(!state.alive||state.visible===visible)return;state.visible=visible;state.visit++;for(const fn of listeners)fn(visible)}
    const visibility=new SceneVisibility()
    let hiddenSource=''
    const phase=(active:boolean)=>{
      if(visibility.scene(active,Date.now()) && selectedSource===hiddenSource)change(true)
    }
    state.onAppear=()=>{
      if(!state.alive)return
      detailPhase=phase
      visibility.appear();visibility.scene(foreground,Date.now())
      change(true)
    }
    state.onDisappear=()=>{
      if(!state.visible||!state.alive)return
      hiddenSource=selectedSource
      visibility.disappear(Date.now())
      change(false) // revoke this visit immediately, even when the scene event comes later
    }
    return {page:state,phase}
  })
  useEffect(()=>{
    if(page.visible)page.onAppear()
    return()=>{
      if(detailPhase===phase)detailPhase=undefined
      page.onDisappear();page.alive=false;page.listeners.clear()
    }
  },[page,phase])
  return page
}
type DetailPage=ReturnType<typeof useDetailPage>
// Cached first frame is immediate. Hidden pages retain that frame but detach
// timers/subscriptions/readers synchronously, before native transitions finish.
export function useRouterDetail<T>(c:Controller,key:DetailKey,read:()=>Promise<T>,revision=0,ms=0,page?:DetailPage){
  const source=api.overviewSource(c)
  const [state,setState]=useState(()=>({source,key,value:peekDetail<T>(c,key),error:''}))
  useEffect(()=>{
    let stop=()=>{}
    const start=()=>{
      stop()
      const release=own(c),resource=entry(c,key);let alive=true,busy=false
      const valid=()=>alive
      setState({source,key,value:peekDetail<T>(c,key),error:''})
      const current=()=>alive&&foreground&&selectedSource===source&&api.overviewSource(c)===source
      const refresh=async()=>{
        if(busy||!current())return
        busy=true
        // The promise can settle immediately before a write or a phase change.
        // Check the generation again at UI publication, including error paths.
        const began=phaseEpoch,version=resource.epoch
        const changed=()=>began!==phaseEpoch||version!==resource.epoch
        try{const value=await readDetail(c,key,read,valid);if(current()&&!changed())setState({source,key,value,error:''})}
        catch(error){if(current()&&!changed())setState(s=>({...s,error:api.sanitizeErrorText(error)}))}
        finally{busy=false;if(changed()&&current())void refresh()}
      }
      const changed=(phase:'active'|'inactive'|'background')=>{if(phase==='active')void refresh()}
      const invalidated=(changedSource:string,changedKey:string)=>{
        if(changedSource===source&&changedKey===key){setState({source,key,value:undefined,error:''});void refresh()}
      }
      AppEvents.scenePhase.addListener(changed);invalidations.add(invalidated)
      void refresh();const timer=ms?setInterval(refresh,ms):undefined
      stop=()=>{
        if(!alive)return
        alive=false;resource.readers?.delete(valid)
        invalidations.delete(invalidated);if(timer!==undefined)clearInterval(timer)
        AppEvents.scenePhase.removeListener(changed);release();pump()
      }
    }
    const visible=(shown:boolean)=>{if(shown)start();else stop()}
    page?.listeners.add(visible)
    if(!page||page.visible)start()
    return()=>{page?.listeners.delete(visible);stop()}
  },[source,key,revision,page])
  return state.source===source&&state.key===key?state:{source,key,value:peekDetail<T>(c,key),error:''}
}
// Invalidating after the existing confirmed write completes (even a partially
// failed mutation) leaves its
// confirmation/cancellation/error behavior unchanged and rejects older readers.
export async function detailWrite<T>(c:Controller,group:'docker'|'frp'|'software',write:()=>Promise<T>):Promise<T>{
  const source=api.overviewSource(c)
  try{return await write()}finally{invalidateDetails(c,group,source)}
}
