import { pageBars, scrollSurface, HOME_BG, CARD_BG, CARD_RADIUS, CARD_STROKE, IconBadge, StatusPill, MiniPill, tintSurface, usePageColorScheme } from "./home-ui"
export { usePageColorScheme }
import { useDetailPage } from "./router-details"
import { ScrollView, Button, Circle, GeometryReader, ZStack, RoundedRectangle, Form, HStack, Image, Menu, Picker, Section, Spacer, Text, TextField, Toggle, VStack, useEffect, useState } from "scripting"
import { Controller, ControllerRejectedError, ClashConfig, LOG_LEVELS, TUN_STACKS, tunStackLabel, loadConfig, cachedKernelConfig, forgetKernelConfig, patchConfig, validateConfigPatch, controllerAuthTag } from "./api"
import { Preferences, AppLog, LogLevel, getPreferences, savePreferences, subscribePreferences, getLogs, clearLogs, exportLogs, logTime, HeaderChannel, headerProfile, legacyHeaders, subscribeHeaders, saveHeaders, recordEvent, clearImageCache } from "./preferences"

const prefChanged = (a: unknown, b: unknown) => a !== b && (typeof a !== "object" || typeof b !== "object" || a === null || b === null || JSON.stringify(a) !== JSON.stringify(b))

export function usePreferences(keys?: (keyof Preferences)[], enabled = true) {
  const [p, setP] = useState(() => getPreferences())
  const [track] = useState({ value: p })
  const signature = keys?.join(",") ?? "*"
  useEffect(() => {
    if (!enabled) return
    const refresh = () => {
      const next = getPreferences()
      const watched = keys ?? Object.keys(next) as (keyof Preferences)[]
      if (!watched.some(k => prefChanged(track.value[k], next[k]))) return
      setP(next)
      track.value = next
    }
    refresh()
    const unsubscribe = subscribePreferences(refresh)
    return () => { unsubscribe() }
  }, [signature, enabled])
  return p
}
function update(patch: Partial<Preferences>) { try { savePreferences(patch); return true } catch { void Dialog.alert({ message: "本地设置保存失败，请重试" }); return false } }
export { update as updatePreference, Choice }
function Choice({ title, value, values, onChanged, disabled = false }: { title: string; value: string; values: string[][]; onChanged: (v: string) => void; disabled?: boolean }) {
  return <Picker title={title} pickerStyle="menu" value={value} onChanged={onChanged} disabled={disabled} frame={{ height: 34 }}>{values.map(([v, l]) => <Text key={v} tag={v}>{l}</Text>)}</Picker>
}
export function Range({ title, value, min, max, step = 1, suffix = "", divider = false, onChanged }: { title: string; value: number; min: number; max: number; step?: number; suffix?: string; divider?: boolean; onChanged: (n: number) => boolean | void }) {
  const [draft, setDraft] = useState(value)
  const snap = (n: number) => Math.max(min, Math.min(max, min + Math.round((n - min) / step) * step))
  const [drag] = useState(() => {
    type Event = { translation: { width: number; height: number } }
    const state = { width: 1, active: false, base: value, latest: value, lastPaint: -Infinity, value, onChanged,
      gesture: {} as { minDistance: number; onChanged: (e: Event) => void; onEnded: (e: Event) => void } }
    function move(e: Event, final = false) {
      if (!state.active) { state.active = true; state.base = state.latest = state.value }
      state.latest = snap(state.base + e.translation.width / state.width * (max - min))
      const now = Date.now()
      if (final || now - state.lastPaint >= 32) { state.lastPaint = now; setDraft(state.latest) }
    }
    state.gesture = { minDistance: 2, onChanged: e => move(e), onEnded: e => {
      move(e, true)
      const next = state.latest
      state.active = false; state.lastPaint = -Infinity
      if (next !== state.value && state.onChanged(next) === false) setDraft(state.value)
    } }
    return state
  })
  drag.value = value; drag.onChanged = onChanged
  useEffect(() => { if (!drag.active) setDraft(snap(value)) }, [value])
  const shown = snap(draft)
  return <VStack alignment="leading" spacing={10} padding={{ vertical: 4 }}>
    <HStack spacing={8}>
      <Text font={14.5} fontWeight="medium" foregroundStyle="label">{title}</Text>
      <Spacer />
      <Text font={12.5} fontWeight="semibold" foregroundStyle="systemBlue" monospacedDigit padding={{ horizontal: 9, vertical: 3.5 }} background={<RoundedRectangle cornerRadius={8} fill={tintSurface("systemBlue", 0.12, 0.20)} />}>{`${shown}${suffix}`}</Text>
    </HStack>
    {divider ? <RoundedRectangle cornerRadius={0} fill={{ light: "#C6C6C8", dark: "#38383A" }} frame={{ maxWidth: "infinity", height: 0.5 }} /> : null}
    <HStack spacing={10}>
      <Text font={11.5} foregroundStyle="tertiaryLabel" monospacedDigit>{String(min)}</Text>
      <GeometryReader frame={{ height: 28 }}>{(proxy: { size: { width: number } }) => {
        const width = Math.max(1, proxy.size.width - 28)
        drag.width = width
        const x = 14 + (shown - min) / (max - min) * width
        return <ZStack alignment="leading" frame={{ width: proxy.size.width, height: 28 }} background="clear" onDragGesture={drag.gesture}>
          <RoundedRectangle cornerRadius={3} fill="tertiarySystemFill" frame={{ width, height: 6 }} offset={{ x: 14, y: 0 }} />
          <RoundedRectangle cornerRadius={3} fill="systemBlue" frame={{ width: Math.max(0, x - 14), height: 6 }} offset={{ x: 14, y: 0 }} />
          <Circle fill="white" stroke={{ shapeStyle: { light: "rgba(0,122,255,0.28)", dark: "rgba(10,132,255,0.45)" }, strokeStyle: { lineWidth: 1.5 } }} frame={{ width: 24, height: 24 }} offset={{ x: x - 12, y: 0 }} />
        </ZStack>
      }}</GeometryReader>
      <Text font={11.5} foregroundStyle="tertiaryLabel" monospacedDigit>{String(max)}</Text>
    </HStack>
  </VStack>
}

export function thresholdPair(green: number, red: number, handle: "green" | "red", value: number) {
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)))
  const g = clamp(green, 0, 499), r = clamp(red, g + 1, 500)
  return handle === "green" ? { delayGreen: clamp(value, 0, r - 1), delayRed: r }
    : { delayGreen: g, delayRed: clamp(value, g + 1, 500) }
}
function parseStrictInt(raw: string): number | null {
  const s = raw.trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return Number.isSafeInteger(n) ? n : null
}
export function TestTimeoutField() {
  const p = usePreferences(["testTimeout"])
  const [text, setText] = useState(() => String(p.testTimeout)), [error, setError] = useState("")
  const [draft] = useState({ value: String(p.testTimeout), editing: false })
  useEffect(() => { if (!draft.editing) { const s = String(p.testTimeout); draft.value = s; setText(s) } }, [p.testTimeout])
  function save() {
    const n = parseStrictInt(draft.value)
    if (n === null || n < 1000 || n > 10000) { setError("请输入 1000–10000 之间的整数（ms）"); return }
    const normalized = String(n)
    if (n === getPreferences().testTimeout) { draft.value = normalized; setText(normalized); setError(""); return }
    try { savePreferences({ testTimeout: n }); draft.value = normalized; setText(normalized); setError("") }
    catch { setError("本地设置保存失败，请重试") }
  }
  return <VStack alignment="leading" spacing={6} padding={{ vertical: 2 }}>
    <HStack spacing={8}>
      <IconBadge icon="timer" color="systemIndigo" size={26} />
      <VStack alignment="leading" spacing={1}>
        <Text font={14.5} fontWeight="semibold" foregroundStyle="label">超时时间</Text>
        <Text font={11} foregroundStyle="secondaryLabel" monospacedDigit>1000–10000 ms</Text>
      </VStack>
      <Spacer />
      <HStack spacing={6} padding={{ horizontal: 10, vertical: 7 }} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemFill" stroke={CARD_STROKE} />}>
        <TextField title="超时时间" value={text} onFocus={() => { draft.editing = true }} onChanged={(v: string) => { draft.value = v; setText(v); setError("") }} onBlur={() => { draft.editing = false; save() }} onSubmit={save} submitLabel="done" keyboardType="numberPad" multilineTextAlignment="trailing" autocorrectionDisabled textInputAutocapitalization="never" frame={{ width: 64 }} />
        <Text font={12} fontWeight="medium" foregroundStyle="secondaryLabel">ms</Text>
      </HStack>
    </HStack>
    {error ? <Text font={12} foregroundStyle="systemRed">{error}</Text> : null}
  </VStack>
}
export function ThresholdRange() {
  const p = usePreferences(["delayGreen", "delayRed"])
  const [greenText, setGreenText] = useState(() => String(p.delayGreen))
  const [redText, setRedText] = useState(() => String(p.delayRed))
  const [error, setError] = useState("")
  const [draft] = useState({ green: String(p.delayGreen), red: String(p.delayRed), editing: false })
  useEffect(() => {
    if (!draft.editing) {
      draft.green = String(p.delayGreen); draft.red = String(p.delayRed)
      setGreenText(draft.green); setRedText(draft.red)
    }
  }, [p.delayGreen, p.delayRed])
  function save() {
    const g = parseStrictInt(draft.green), r = parseStrictInt(draft.red)
    if (g === null || g < 0 || g > 9999) { setError("流畅上限请输入 0–9999 之间的整数"); return }
    if (r === null || r < 1 || r > 10000) { setError("较慢下限请输入 1–10000 之间的整数"); return }
    if (g >= r) { setError("流畅上限必须小于较慢下限"); return }
    const cur = getPreferences()
    const gStr = String(g), rStr = String(r)
    if (g === cur.delayGreen && r === cur.delayRed) {
      draft.green = gStr; draft.red = rStr; setGreenText(gStr); setRedText(rStr); setError(""); return
    }
    try {
      savePreferences({ delayGreen: g, delayRed: r })
      draft.green = gStr; draft.red = rStr; setGreenText(gStr); setRedText(rStr); setError("")
    } catch {
      draft.green = String(cur.delayGreen); draft.red = String(cur.delayRed)
      setGreenText(draft.green); setRedText(draft.red)
      setError("本地设置保存失败，请重试")
    }
  }
  const pg = parseStrictInt(greenText), pr = parseStrictInt(redText)
  const validPreview = pg !== null && pr !== null && pg >= 0 && pg <= 9999 && pr >= 1 && pr <= 10000 && pg < pr
  const shownGreen = validPreview ? pg : p.delayGreen
  const shownRed = validPreview ? pr : p.delayRed
  return <VStack alignment="leading" spacing={12} padding={{ vertical: 4 }} listRowSeparator="hidden">
    <HStack spacing={8}>
      <IconBadge icon="speedometer" color="systemOrange" size={26} />
      <Text font={14.5} fontWeight="semibold" foregroundStyle="label">延迟阈值范围</Text>
      <Spacer />
      <Text font={12} fontWeight="semibold" foregroundStyle="secondaryLabel" monospacedDigit padding={{ horizontal: 9, vertical: 3.5 }} background={<RoundedRectangle cornerRadius={8} fill="tertiarySystemFill" />}>{`${shownGreen}–${shownRed} ms`}</Text>
    </HStack>
    <HStack spacing={10}>
      <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack spacing={5}><Circle fill="systemGreen" frame={{ width: 6, height: 6 }} /><Text font={11.5} fontWeight="medium" foregroundStyle="secondaryLabel">流畅上限</Text></HStack>
        <HStack spacing={6} padding={{ horizontal: 10, vertical: 8 }} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemFill" stroke={tintSurface("systemGreen", 0.30, 0.42)} />}>
          <TextField title="流畅上限" value={greenText} onFocus={() => { draft.editing = true }} onChanged={(v: string) => { draft.green = v; setGreenText(v); setError("") }} onBlur={() => { draft.editing = false; save() }} onSubmit={save} submitLabel="done" keyboardType="numberPad" multilineTextAlignment="trailing" autocorrectionDisabled textInputAutocapitalization="never" />
          <Text font={12} fontWeight="medium" foregroundStyle="secondaryLabel">ms</Text>
        </HStack>
      </VStack>
      <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack spacing={5}><Circle fill="systemRed" frame={{ width: 6, height: 6 }} /><Text font={11.5} fontWeight="medium" foregroundStyle="secondaryLabel">较慢下限</Text></HStack>
        <HStack spacing={6} padding={{ horizontal: 10, vertical: 8 }} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemFill" stroke={tintSurface("systemRed", 0.30, 0.42)} />}>
          <TextField title="较慢下限" value={redText} onFocus={() => { draft.editing = true }} onChanged={(v: string) => { draft.red = v; setRedText(v); setError("") }} onBlur={() => { draft.editing = false; save() }} onSubmit={save} submitLabel="done" keyboardType="numberPad" multilineTextAlignment="trailing" autocorrectionDisabled textInputAutocapitalization="never" />
          <Text font={12} fontWeight="medium" foregroundStyle="secondaryLabel">ms</Text>
        </HStack>
      </VStack>
    </HStack>
    {error ? <Text font={12} foregroundStyle="systemRed">{error}</Text> : null}
    <HStack spacing={8}>
      {([
        ["流畅", shownGreen > 0 ? `< ${shownGreen} ms` : "—", "systemGreen"],
        ["一般", `${shownGreen}–${shownRed} ms`, "systemOrange"],
        ["较慢", `> ${shownRed} ms`, "systemRed"],
      ] as const).map(([label, range, color]) => <VStack key={label} alignment="leading" spacing={3} padding={{ horizontal: 10, vertical: 7 }} frame={{ maxWidth: "infinity", alignment: "leading" }} background={<RoundedRectangle cornerRadius={10} fill={tintSurface(color, 0.10, 0.16)} />}>
        <HStack spacing={4}><Circle fill={color} frame={{ width: 6, height: 6 }} /><Text font={11} fontWeight="medium" foregroundStyle="secondaryLabel">{label}</Text></HStack>
        <Text font={11.5} fontWeight="semibold" foregroundStyle={color} monospacedDigit lineLimit={1} minimumScaleFactor={0.78}>{range}</Text>
      </VStack>)}
    </HStack>
  </VStack>
}

function HeaderFields({ icon, c, channel }: { icon:any; c:Controller; channel:HeaderChannel }) {
  const fields=(headers:Record<string,string>)=>{
    const values=Object.entries(headers).map(([key,value])=>({key,value}))
    return values.length?values:[{key:"",value:""}]
  }
  const [draft]=useState(()=>{
    const profile=headerProfile(c,channel)
    return {enabled:profile.enabled,rows:fields(profile.headers),legacy:legacyHeaders(),dirty:false}
  })
  const [,paint]=useState(0),[error,setError]=useState("")
  const rows=draft.rows, title=channel==="kernel"?"自定义请求头":"LuCI 请求头"
  function updateRows(next:typeof rows) {
    draft.rows=next;draft.dirty=true;setError("");paint(n=>n+1)
  }
  function edit(i:number,field:"key"|"value",value:string) {
    updateRows(draft.rows.map((r,j)=>i===j?{...r,[field]:value}:r))
  }
  function apply() {
    const obj: Record<string,string>=Object.create(null)
    for(const row of draft.rows){
      const key=row.key.trim()
      if(!key&&row.value){setError("请输入 Key");return}
      if(!key)continue
      if(Object.keys(obj).some(name=>name.toLowerCase()===key.toLowerCase())){setError("Key 不能重复");return}
      obj[key]=row.value
    }
    try {
      saveHeaders(c,channel,JSON.stringify(obj),draft.enabled)
      draft.rows=fields(obj);draft.dirty=false;setError("");paint(n=>n+1)
    } catch (e:any) { setError(String(e.message)) }
  }
  return <VStack spacing={0} frame={{maxWidth:"infinity",alignment:"leading"}}>
    <HStack spacing={12} padding={{vertical:12}}>{icon}<Toggle title={title} value={draft.enabled} onChanged={(v:boolean)=>{draft.enabled=v;updateRows(draft.rows)}} frame={{height:31}}/></HStack>
    {draft.enabled?rows.flatMap((r,i)=>[
      <HStack key={`header-key-${i}`} spacing={12} padding={{bottom:8}}><Text frame={{width:54,alignment:"leading"}}>Key</Text><TextField title="例如 X-Is-Me" value={r.key} onChanged={(v:string)=>edit(i,"key",v)} autocorrectionDisabled textInputAutocapitalization="never"/><Button accessibilityLabel="移除此请求头" buttonStyle="plain" action={()=>updateRows(draft.rows.length===1?fields({}):draft.rows.filter((_,j)=>j!==i))}><Image systemName="minus.circle"/></Button></HStack>,
      <HStack key={`header-value-${i}`} spacing={12} padding={{bottom:12}}><Text frame={{width:54,alignment:"leading"}}>Value</Text><TextField title="例如 YES" value={r.value} onChanged={(v:string)=>edit(i,"value",v)} autocorrectionDisabled textInputAutocapitalization="never"/></HStack>,
    ]):null}
    {draft.enabled?<Button title="添加请求头" action={()=>updateRows([...draft.rows,{key:"",value:""}])}/>:null}
    {Object.keys(draft.legacy).length>0&&!draft.rows.some(r=>r.key||r.value)?<Button title="导入旧版请求头到草稿" action={()=>{draft.enabled=true;updateRows(fields(draft.legacy))}}/>:null}
    {draft.enabled||draft.dirty?<Text font={12} foregroundStyle="secondaryLabel" padding={{vertical:6}}>{`仅用于此设备的${channel==="kernel"?"代理内核":" LuCI"}。修改后请点应用。`}</Text>:null}
    {draft.dirty?<Button title="应用请求头" action={apply}/>:null}
    {error?<Text font={12} foregroundStyle="systemRed" padding={{bottom:10}}>{error}</Text>:null}
  </VStack>
}
function NestedDelayRow({ icon }: { icon: any }) {
  const p = usePreferences(["nestedDelay"])
  return <HStack spacing={12} padding={{ vertical: 12 }}>{icon}<Toggle title="套嵌代理组延迟" value={p.nestedDelay} onChanged={(v: boolean) => update({ nestedDelay: v })} frame={{ height: 31 }} /></HStack>
}

const finishingConfigWrites = new Map<string, Promise<void>>()
const configWarnings = new Map<string, string>()
function useKernelConfigSession(c: Controller) {
  // One source-scoped session owns drafts and a serial, latest-value queue.
  // Native callbacks may outlive their render; never read their captured state.
  type Edit = { value: any; revision: number }
  type Session = { inFlight?: Map<string,Edit>; work?: Promise<void>; uncertain: Set<string>; refreshId: number; source: string; controller: Controller; active: boolean; cfg: ClashConfig | null; dirty: Record<string, any>; revisions: Record<string, number>; pending: Map<string, Edit>; errors: Record<string, string>; loading: boolean; saving: boolean; tunSaving?: boolean }
  const [holder] = useState<{ current: Session | null }>({ current: null })
  const [, redraw] = useState(0)
  const source = JSON.stringify(c) + controllerAuthTag(c)
  if (holder.current?.source !== source) holder.current = { refreshId: 0, uncertain: new Set(), source, controller: { ...c }, active: true, cfg: cachedKernelConfig(c), dirty: {}, revisions: {}, pending: new Map(), errors: {}, loading: true, saving: false }
  const session = holder.current!
  const sameSource = () => holder.current === session && session.source === JSON.stringify(session.controller) + controllerAuthTag(session.controller)
  const current = () => session.active && sameSource()
  const paint = () => { if (current()) redraw(n => n + 1) }
  useEffect(()=>subscribeHeaders(()=>{
    if(session.active&&!sameSource()){
      if(session.pending.size||session.saving||Object.keys(session.dirty).length)void Dialog.alert({message:"请求头已改变，未发送的旧设置已取消。请核对内核实际配置。"})
      session.pending.clear();redraw(n=>n+1)
    }
  }),[session])
  useEffect(() => {
    const previous = finishingConfigWrites.get(source)
    session.work = (async () => {
      if (previous) await previous
      if (!sameSource() || (!session.active && !session.pending.size)) return
      const warning = configWarnings.get(source)
      if (warning && session.active) {
        session.errors.previous = warning
        configWarnings.delete(source)
      }
      // A same-source cached copy is only a first frame; the fresh result replaces it but never the user's drafts.
      try { const result = await loadConfig(session.controller); if (sameSource()) session.cfg = result }
      catch {
        if (sameSource()) {
          session.errors.load = "读取内核配置失败，请检查控制器连接与权限后重新进入此页"
          session.cfg = null; session.pending.clear(); forgetKernelConfig(session.controller)
        }
      }
      finally { if (sameSource()) { session.loading = false; paint(); if (session.pending.size) await drain() } }
    })()
    return () => {
      session.active = false
      // Only committed edits survive navigation. A reopened page must read after these writes.
      const work = session.work
      if (!work || !sameSource() || (!session.saving && !session.pending.size)) return
      const final = work.then(async () => {
        if (!sameSource() || (!session.uncertain.size && !session.errors.load)) return
        const message = "上次离开时未能确认设置已保存，请核对内核实际配置。"
        if (configWarnings.size >= 16) configWarnings.delete(configWarnings.keys().next().value!)
        configWarnings.set(source, message)
        void Dialog.alert({title: `${session.controller.name} · 保存未确认`, message}).catch(() => {})
        try { await loadConfig(session.controller) } catch { forgetKernelConfig(session.controller) }
      })
      finishingConfigWrites.set(source, final)
      void final.finally(() => { if (finishingConfigWrites.get(source) === final) finishingConfigWrites.delete(source) })
    }
  }, [session])
  const provided = (key: string) => key === "log-level" ? LOG_LEVELS.includes(session.cfg?.["log-level"] ?? "") : key === "tun" ? typeof session.cfg?.tun?.enable === "boolean" : key === "tun.stack" ? typeof (session.cfg as any)?.tun?.stack === "string" : (session.cfg as any)?.[key] !== undefined
  async function drain() {
    if (!sameSource() || session.loading || session.saving) return
    session.refreshId++
    session.saving = true; session.tunSaving = false; paint()
    try {
      while (sameSource() && session.pending.size) {
        const batch = new Map(session.pending); session.pending.clear(); session.inFlight=batch
        const patch: any = {}
        for (const [key, edit] of batch) {
          if (!provided(key)) {
            batch.delete(key); delete session.dirty[key]
            session.errors[key] = "当前内核未提供此配置，未写入"
            continue
          }
          const previous = key === "tun" ? session.cfg?.tun?.enable : key === "tun.stack" ? (session.cfg as any)?.tun?.stack : (session.cfg as any)?.[key]
          const next = key === "tun" ? edit.value.enable : edit.value
          if (next !== previous || session.uncertain.has(key)) patch[key] = edit.value
        }
        try {
          // The TUN rows confirm inline and never surface the page-level
          // "saving" hint; other fields keep it, failure notices unchanged.
          session.tunSaving = Object.keys(patch).every(k => k === "tun" || k === "tun.stack") && Object.keys(patch).length > 0
          const expectedTun = Object.keys(patch).length ? await patchConfig(session.controller, patch) : undefined
          if (!sameSource()) return
          for (const key of batch.keys()) session.uncertain.delete(key)
          // TUN writes change kernel-side defaults (stack etc.) beyond the patch
          // body; a silent re-read keeps tun fields reflecting the real kernel.
          if (patch.tun || "tun.stack" in patch) {
            const fresh = await loadConfig(session.controller)
            if (!sameSource()) return
            session.cfg = fresh
            const switchMismatch = fresh.tun?.enable !== expectedTun
            const stackMismatch = "tun.stack" in patch && tunStackLabel(fresh.tun?.stack) !== patch["tun.stack"]
            recordEvent("config",!switchMismatch&&!stackMismatch)
            for (const [key, edit] of batch) {
              if (session.revisions[key] !== edit.revision) continue
              delete session.dirty[key]; delete session.errors[key]
              if ((key === "tun" || key === "tun.stack") && switchMismatch) {
                session.errors[key] = "TUN 开关未按预期生效或无法确认，请核对内核状态"
                session.uncertain.add(key)
              } else if (key === "tun.stack" && tunStackLabel(fresh.tun?.stack) !== edit.value) {
                session.errors[key] = "堆栈未按预期生效，已显示内核返回的值"
                session.uncertain.add(key)
              }
            }
            session.inFlight=undefined;paint(); continue
          }
          session.cfg = { ...session.cfg, ...patch }
          for (const [key, edit] of batch) {
            if (session.revisions[key] === edit.revision) { delete session.dirty[key]; delete session.errors[key] }
          }
        } catch (error) {
          if (!sameSource()) return
          const uncertainText=Object.keys(patch).filter(k=>k.endsWith("port")||k==="bind-address")
          let fresh:ClashConfig|undefined
          if (uncertainText.length && !(error instanceof ControllerRejectedError)) {
            try{fresh=await loadConfig(session.controller)}catch{forgetKernelConfig(session.controller)}
            if(!sameSource())return
            if(fresh)session.cfg=fresh
          }
          for (const [key,edit] of batch) {
            if (uncertainText.includes(key)&&fresh&&(fresh as any)[key]===patch[key]) {
              session.uncertain.delete(key)
              if(session.revisions[key]===edit.revision){delete session.errors[key];delete session.dirty[key]}
              continue
            }
            session.uncertain.add(key)
            if(session.revisions[key]===edit.revision)session.errors[key] = "保存失败或结果未确认；请核对后重新编辑或提交"
          }
        }
        session.inFlight=undefined;session.tunSaving = false;paint()
      }
    } finally { if (sameSource()) { session.saving = false; paint() } }
  }
  function commit(key: string, fromBlur=false) {
    if (!current() || !session.cfg || !provided(key) || !(key in session.dirty)) return
    if(session.inFlight?.get(key)?.revision===session.revisions[key] || (fromBlur&&session.uncertain.has(key)&&session.errors[key]))return
    let value = session.dirty[key]
    if (key.endsWith("port")) {
      if (!/^\d+$/.test(String(value)) || Number(value) > 65535) { session.errors[key] = "端口必须为 0–65535 的整数；空值不会写回"; paint(); return }
      value = Number(value)
    }
    try { validateConfigPatch({ [key]: value }) }
    catch (e: any) { session.errors[key] = String(e.message); paint(); return }
    delete session.errors[key]
    session.pending.set(key, { value, revision: session.revisions[key] })
    if (!session.loading && !session.saving) session.work = drain()
    paint()
  }
  function change(key: string, value: any, immediate = true) {
    if (!current() || !session.cfg || !provided(key)) return
    session.dirty[key] = value
    session.revisions[key] = (session.revisions[key] ?? 0) + 1
    // A newly edited input supersedes an older queued commit, but stays local
    // until blur/submit. An already in-flight request cannot be cancelled.
    session.pending.delete(key)
    delete session.errors[key]; paint()
    if (immediate) commit(key)
  }
  // TUN fields may change on other surfaces (another panel or device write).
  // Each re-show refreshes silently; drafts and errors are never overwritten,
  // and an in-flight or failing load keeps the previous visible values.
  const silentRefresh = () => {
    if (!current() || session.loading || session.saving || session.pending.size) return
    const request = ++session.refreshId
    void (async () => {
      try {
        const result = await loadConfig(session.controller)
        if (current() && session.refreshId === request) {
          session.cfg = result; delete session.errors.load; paint()
        }
      } catch { /* Keep the last confirmed settings on a failed background read. */ }
    })()
  }
  const cfg = session.cfg, dirty = session.dirty, busy = session.loading && !session.cfg
  const err = Object.values(session.errors).join("\n")
  return { session, cfg, dirty, busy, err, provided, commit, change, silentRefresh }
}

export function KernelLogLevel({ c }: { c: Controller }) {
  const { session, cfg, dirty, err, change, silentRefresh } = useKernelConfigSession(c)
  const logLevelMap: Record<string, string> = { silent: "静默", error: "错误", warning: "警告", info: "信息", debug: "调试" }
  const level = dirty["log-level"] ?? cfg?.["log-level"]
  const supported = typeof cfg?.["log-level"] === "string" && LOG_LEVELS.includes(cfg["log-level"])
  const label = session.loading && !cfg ? "读取中…" : supported ? logLevelMap[level] : "未提供"
  return <VStack alignment="leading" spacing={5} onAppear={silentRefresh}>
    <HStack spacing={12} padding={{vertical:4}}>
      <IconBadge icon="doc.text" color="systemGray" size={30}/>
      <Text font={15} foregroundStyle="label">日志级别</Text><Spacer/>
      <Menu disabled={!supported} label={<HStack spacing={6}><Text foregroundStyle="secondaryLabel">{label}</Text><Image systemName="chevron.up.chevron.down" font={12} foregroundStyle="secondaryLabel"/></HStack>}>
        {LOG_LEVELS.map(value => <Button key={value} title={logLevelMap[value]} action={() => { if (supported) change("log-level",value) }}/>) }
      </Menu>
    </HStack>
    {session.saving ? <Text font={12} foregroundStyle="secondaryLabel">保存中…</Text> : null}
    {err ? <Text font={12} foregroundStyle="systemOrange">{err}</Text> : null}
  </VStack>
}

export function KernelConfigPage({ c }: { c: Controller }) {
  const { session, cfg, dirty, busy, err, provided, commit, change, silentRefresh } = useKernelConfigSession(c)
  const icon = (name: string, color: string) => <IconBadge icon={name} color={color} size={26} />
  const separator = () => <RoundedRectangle cornerRadius={0} fill={{ light: "rgba(60,60,67,0.10)", dark: "rgba(255,255,255,0.10)" }} frame={{ maxWidth: "infinity", height: 0.5 }} />
  const card = (children: any) => <VStack spacing={0} padding={{ horizontal: 15 }} frame={{maxWidth:"infinity",alignment:"leading"}} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE} />}>{children}</VStack>
  const heading = (title: string) => <Text font={13} fontWeight="semibold" foregroundStyle="secondaryLabel" padding={{ leading: 6, top: 4 }}>{title}</Text>
  const field = (key: string, title: string, port = true) => <TextField key={key} title={title} value={String(dirty[key] ?? (cfg as any)?.[key] ?? "")} prompt={busy ? "" : "未提供"} onChanged={(v: string) => change(key, v, false)} onBlur={() => commit(key,true)} onSubmit={() => commit(key)} submitLabel="done" disabled={busy || !provided(key)} keyboardType={port ? "numberPad" : "default"} autocorrectionDisabled textInputAutocapitalization="never" multilineTextAlignment="trailing" frame={{ width: 100, height: 22 }} padding={{ horizontal: 10, vertical: 8 }} background={{ style: "tertiarySystemFill", shape: { type: "rect", cornerRadius: 8 } }} />
  const toggle = (key: string, title: string) => provided(key)
    ? <Toggle title={title} value={key === "tun" ? (dirty.tun?.enable ?? cfg?.tun?.enable) : (dirty[key] ?? (cfg as any)?.[key])} onChanged={(v: boolean) => change(key, key === "tun" ? { enable: v } : v)} disabled={busy} frame={{height:31}} />
    : <HStack frame={{minHeight:31,maxHeight:31,maxWidth:"infinity"}}><Text>{title}</Text><Spacer /><Text font={14} foregroundStyle="secondaryLabel">{busy ? "" : "未提供"}</Text></HStack>

  const pageScheme = usePageColorScheme()
  const tunOn = dirty.tun?.enable ?? cfg?.tun?.enable
  const lanOn = dirty["allow-lan"] ?? cfg?.["allow-lan"]
  const ipv6On = dirty.ipv6 ?? cfg?.ipv6

  const portItems: [string, string, string, string][] = [
    ["mixed-port", "混合端口", "shuffle", "systemBlue"],
    ["port", "HTTP 端口", "globe", "systemIndigo"],
    ["socks-port", "SOCKS5 端口", "arrow.left.arrow.right", "systemTeal"],
    ["redir-port", "透明代理端口", "arrow.triangle.turn.up.right.diamond", "systemOrange"],
    ["tproxy-port", "TProxy 端口", "bolt.shield", "systemPurple"],
  ]
  return <ScrollView {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={silentRefresh} navigationTitle="代理配置" navigationBarTitleDisplayMode="inline" background={HOME_BG}>
    <VStack alignment="leading" spacing={10} modifiers={scrollSurface(14)}>
      <VStack alignment="leading" spacing={10} padding={14} frame={{ maxWidth: "infinity", alignment: "leading" }} background={<RoundedRectangle cornerRadius={CARD_RADIUS} fill={CARD_BG} stroke={CARD_STROKE} />}>
        <HStack spacing={8}>
          <IconBadge icon="slider.horizontal.3" color="systemOrange" size={26} />
          <Text font={15} fontWeight="semibold" foregroundStyle="label">实时配置摘要</Text>
          <Spacer />
        </HStack>
        <HStack spacing={6} frame={{ minHeight: 22 }}>
          {typeof tunOn === "boolean" ? <StatusPill text={tunOn ? "TUN 开启" : "TUN 关闭"} color={tunOn ? "systemGreen" : "systemGray"} /> : null}
          {typeof lanOn === "boolean" ? <StatusPill text={lanOn ? "局域网允许" : "仅本机"} color={lanOn ? "systemBlue" : "systemGray"} /> : null}
          {typeof ipv6On === "boolean" ? <StatusPill text={ipv6On ? "IPv6 开启" : "IPv6 关闭"} color={ipv6On ? "systemPurple" : "systemGray"} /> : null}
          <Spacer />
        </HStack>
      </VStack>
      {heading("端口配置")}
      {card(portItems.map(([key, title, sym, color], i) => <VStack key={key} spacing={0}>
        {i ? separator() : null}<HStack spacing={12} padding={{ vertical: 10 }}>{icon(sym, color)}<Text font={15}>{title}</Text><Spacer />{field(key, title)}</HStack>
      </VStack>))}
      {heading("网络设置")}
      {card(<>
        <HStack spacing={12} padding={{ vertical: 12 }}>{icon("wifi", "systemBlue")}{toggle("allow-lan", "允许局域网连接")}</HStack>
        {separator()}
        <HStack spacing={12} padding={{ vertical: 12 }}>{icon("number", "systemPurple")}{toggle("ipv6", "IPv6")}</HStack>
        {separator()}
        <HeaderFields icon={icon("list.bullet.rectangle", "systemOrange")} c={c} channel="kernel" key={"kernel:"+JSON.stringify(c)} />
        {c.kind==="openwrt"?<>{separator()}<HeaderFields icon={icon("network", "systemBlue")} c={c} channel="luci" key={"luci:"+JSON.stringify(c)} /></>:null}
        {separator()}
        <NestedDelayRow icon={icon("arrow.triangle.branch", "systemTeal")} />
        {separator()}
        <HStack spacing={12} padding={{ vertical: 12 }}>{icon("link", "systemGreen")}<Text>绑定地址</Text><Spacer />{field("bind-address", "绑定地址", false)}</HStack>
      </>)}
      {heading("TUN 模式")}
      {card(<>
        <HStack spacing={12} padding={{ vertical: 12 }}>{icon("shield", "systemPurple")}{toggle("tun", "TUN 模式")}</HStack>
        {separator()}
        <HStack spacing={12} padding={{ vertical: 12 }}>{icon("rhombus", "systemIndigo")}<Text>TUN 堆栈</Text><Spacer />
          <Menu disabled={busy || !provided("tun.stack")} label={<HStack spacing={6} frame={{ height: 31 }}><Text foregroundStyle="secondaryLabel">{tunStackLabel(dirty["tun.stack"] ?? (cfg as any)?.tun?.stack) ? TUN_STACKS.find(([v]) => v === tunStackLabel(dirty["tun.stack"] ?? (cfg as any)?.tun?.stack))![1] : (busy ? "" : "未知")}</Text><Image systemName="chevron.up.chevron.down" font={12} foregroundStyle="secondaryLabel" /></HStack>}>
            {TUN_STACKS.map(([value, label]) => <Button key={value} title={label + (tunStackLabel(dirty["tun.stack"] ?? (cfg as any)?.tun?.stack) === value ? " ✓" : "")} action={() => change("tun.stack", value)} />)}
          </Menu>
        </HStack>
      </>)}
      <VStack alignment="leading" spacing={4} frame={{minHeight:20,maxWidth:"infinity",alignment:"leading"}}>
        {busy ? <Text font={13} foregroundStyle="secondaryLabel">读取中…</Text> : null}
        {session.saving && !session.tunSaving ? <Text font={13} foregroundStyle="secondaryLabel">保存中…</Text> : null}
        {err ? <Text font={13} foregroundStyle="secondaryLabel">{err}</Text> : null}
      </VStack>
    </VStack>
  </ScrollView>
}

const TEST_URL_PRESETS: ReadonlyArray<[string, string]> = [
  ["Google 204", "https://www.gstatic.com/generate_204"],
  ["Cloudflare", "https://cp.cloudflare.com/generate_204"],
  ["Apple", "http://captive.apple.com/hotspot-detect.html"],
]
export function TestURLField() {
  const p = usePreferences(["testURL"])
  const [url, setURL] = useState(() => p.testURL), [error, setError] = useState("")
  const [draft] = useState({ value: p.testURL, editing: false })
  useEffect(() => { if (!draft.editing) { draft.value = p.testURL; setURL(p.testURL) } }, [p.testURL])
  function save(candidate?: string) {
    const value = (candidate ?? draft.value).trim()
    if (value === getPreferences().testURL) { draft.value = value; setURL(value); setError(""); return }
    if (!/^https?:\/\/[^\s]+$/i.test(value) || /https?:\/\/[^/]*@/i.test(value)) { setError("请输入不含账号密码的 HTTP(S) 测速链接"); return }
    try { savePreferences({ testURL: value }); draft.value = value; setURL(value); setError("") }
    catch { setError("本地设置保存失败，请重试") }
  }
  return <VStack alignment="leading" spacing={8}>
    <HStack spacing={8}>
      <IconBadge icon="network" color="systemBlue" size={26} />
      <VStack alignment="leading" spacing={1}>
        <Text font={14.5} fontWeight="semibold" foregroundStyle="label">测速链接</Text>
        <Text font={11} foregroundStyle="secondaryLabel">节点与策略组测速统一使用</Text>
      </VStack>
      <Spacer />
      <Menu label={<HStack spacing={3} padding={{ horizontal: 8, vertical: 4 }} background={<RoundedRectangle cornerRadius={8} fill={tintSurface("systemBlue", 0.11, 0.20)} />}><Text font={11.5} fontWeight="medium" foregroundStyle="systemBlue">常用</Text><Image systemName="chevron.up.chevron.down" font={9.5} foregroundStyle="systemBlue" /></HStack>}>
        {TEST_URL_PRESETS.map(([name, preset]) => <Button key={name} title={url.trim() === preset ? `${name}（当前）` : name} action={() => { draft.editing = false; save(preset) }} />)}
      </Menu>
    </HStack>
    <HStack spacing={8} padding={{ horizontal: 11, vertical: 8 }} background={<RoundedRectangle cornerRadius={10} fill="tertiarySystemFill" stroke={CARD_STROKE} />}>
      <TextField title="https://www.gstatic.com/generate_204" value={url} onFocus={() => { draft.editing = true }} onChanged={(value: string) => { draft.value = value; setURL(value); setError("") }} onBlur={() => { draft.editing = false; save() }} onSubmit={() => save()} submitLabel="done" autocorrectionDisabled textInputAutocapitalization="never" />
    </HStack>
    {error ? <Text font={12} foregroundStyle="systemRed">{error}</Text> : null}
  </VStack>
}
export function panelRowBackground() { return <RoundedRectangle cornerRadius={0} fill={CARD_BG} /> }
export function PanelSettingsSections() {
  async function clear() {
    if (!await Dialog.confirm({ title: "清除缓存", message: "仅删除本脚本缓存的代理组图片；不会删除账号、密码、密钥、设置或日志。", confirmLabel: "清除" })) return
    let n: number
    try { n = clearImageCache() }
    catch { await Dialog.alert({ message: "图片缓存未能全部清除，请重试" }); return }
    await Dialog.alert({ message: `已清除 ${n} 项脚本图片缓存；已显示图片在重新进入代理页后重载。` })
  }
  return <>
    <Section listRowBackground={panelRowBackground()} header={<Text>缓存管理</Text>}>
      <Button buttonStyle="plain" accessibilityLabel="清除缓存" action={clear}>
        <HStack spacing={12} padding={{ vertical: 2 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <IconBadge icon="trash" color="systemRed" size={30} />
          <VStack alignment="leading" spacing={2}>
            <Text font={15} fontWeight="medium" foregroundStyle="label">清除缓存</Text>
            <Text font={11.5} foregroundStyle="secondaryLabel">清理代理组图标缓存，不影响账号与设置</Text>
          </VStack>
          <Spacer />
        </HStack>
      </Button>
    </Section>
  </>
}
const LEVELS: [LogLevel, string, string][] = [["info", "信息", "systemBlue"], ["success", "成功", "systemGreen"], ["warning", "警告", "systemOrange"], ["error", "错误", "systemRed"]]
export function LogsPage() {
  const page=useDetailPage()
  const p = usePreferences(["logLimit", "detailedAPI"])
  const [logs, setLogs] = useState<AppLog[]>(getLogs()), [query, setQuery] = useState(""), [search, setSearch] = useState(false), [levels, setLevels] = useState<LogLevel[]>(LEVELS.map(x => x[0]))
  useEffect(()=>{
    let timer:ReturnType<typeof setInterval>|undefined
    const visible=(shown:boolean)=>{if(timer!==undefined)clearInterval(timer);timer=shown?setInterval(()=>{if(page.visible&&page.alive)setLogs(getLogs())},2000):undefined}
    page.listeners.add(visible);visible(page.visible)
    return()=>{page.listeners.delete(visible);visible(false)}
  },[page])
  const shown = logs.filter(l => levels.includes(l.level) && (!query || (l.title + l.detail + l.category).toLowerCase().includes(query.toLowerCase()))).slice().reverse()
  async function clear() {
    if (!await Dialog.confirm({ title: "清空面板日志", message: "仅删除本机的面板日志，无法撤销。不会清空路由器日志。", confirmLabel: "清空" })) return
    try { clearLogs(); setLogs([]) }
    catch { await Dialog.alert({ message: "面板日志清空失败，请重试" }) }
  }

  const pageScheme = usePageColorScheme(page)
  return <Form {...pageBars(pageScheme)} preferredColorScheme={pageScheme} onAppear={page.onAppear} onDisappear={page.onDisappear} background="systemGroupedBackground" scrollContentBackground="hidden" navigationTitle="面板日志" navigationBarTitleDisplayMode="inline" toolbar={{ topBarTrailing: <Menu label={<Image systemName="ellipsis" />}>
    <Button title={search ? "隐藏搜索" : "搜索日志"} systemImage="magnifyingglass" action={() => { if (search) setQuery(""); setSearch(!search) }} />
    {LEVELS.map(([v, title]) => <Button key={v} title={`${levels.includes(v) ? "✓ " : ""}${title}`} action={() => setLevels(s => s.includes(v) ? s.filter(x => x !== v) : [...s, v])} />)}
    <Button title="刷新" systemImage="arrow.clockwise" action={() => setLogs(getLogs())} />
    <Button title="复制全部" systemImage="doc.on.doc" action={async () => { try { await Pasteboard.setString(exportLogs()); await Dialog.alert({ message: "已复制全部日志（不受筛选影响）" }) } catch { await Dialog.alert({ message: "复制失败" }) } }} />
    <Button title="清空日志" systemImage="trash" action={clear} />
  </Menu> }}>
    <Section listRowBackground={panelRowBackground()} header={<Text>面板日志设置</Text>}>
      <Range title="最大记录条数" min={100} max={2000} step={100} value={p.logLimit} onChanged={n => update({ logLimit: n })} />
      <HStack spacing={10}><IconBadge icon="antenna.radiowaves.left.and.right" color="systemBlue" size={26} /><Toggle title="记录详细 API 请求" value={p.detailedAPI} onChanged={(v: boolean) => update({ detailedAPI: v })} /></HStack>
      <HStack spacing={6} padding={{ vertical: 2 }}>
        {LEVELS.map(([v, title, color]) => {
          const on = levels.includes(v)
          return <Button key={v} buttonStyle="plain" frame={{ maxWidth: "infinity" }} action={() => setLevels(s => s.includes(v) ? s.filter(x => x !== v) : [...s, v])}>
            <HStack spacing={4} padding={{ vertical: 6 }} frame={{ maxWidth: "infinity", alignment: "center" }} background={<RoundedRectangle cornerRadius={9} fill={on ? tintSurface(color, 0.12, 0.24) : "tertiarySystemFill"} />}>
              <Circle fill={on ? (color as any) : "tertiaryLabel"} frame={{ width: 6, height: 6 }} />
              <Text font={12} fontWeight={on ? "semibold" : "regular"} foregroundStyle={on ? (color as any) : "secondaryLabel"}>{title}</Text>
            </HStack>
          </Button>
        })}
      </HStack>
    </Section>
    <Section listRowBackground={panelRowBackground()} header={<HStack><Text>日志记录</Text><Spacer /><MiniPill text={`${shown.length} 条`} color="systemBlue" /></HStack>}>
      {search ? <HStack spacing={8}><Image systemName="magnifyingglass" font={14} foregroundStyle="secondaryLabel" /><TextField title="搜索日志" value={query} onChanged={setQuery} /></HStack> : null}
      {shown.map(l => {
        const meta = LEVELS.find(x => x[0] === l.level) ?? LEVELS[0]
        return <VStack key={l.id} alignment="leading" spacing={5} padding={{ vertical: 3 }}>
          <HStack spacing={6}>
            <StatusPill text={meta[1]} color={meta[2]} />
            <MiniPill text={l.category} />
            <Spacer />
            <Text font={11.5} foregroundStyle="secondaryLabel">{logTime(l.at)}</Text>
          </HStack>
          <HStack spacing={6}>
            <Text font={14.5} fontWeight="medium" foregroundStyle="label">{l.title}</Text>
            {l.count > 1 ? <MiniPill text={`×${l.count}`} color="systemOrange" /> : null}
          </HStack>
          {l.detail ? <Text font={12} foregroundStyle="secondaryLabel">{l.detail}</Text> : null}
        </VStack>
      })}
      {!shown.length ? <Text font={13.5} foregroundStyle="secondaryLabel">暂无符合条件的应用日志</Text> : null}
    </Section>
  </Form>
}
