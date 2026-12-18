// 业务检查桩，不是完整 Scripting UI 类型；新增签名按官方文档核对。
declare module "scripting" {
  const x: any
  // Official views/charts and view_modifiers/chart_mark_props.
  export const Chart:any, LineChart:any, AreaChart:any;
  export function WebView(props:{controller:WebViewController;frame?:{maxWidth:string;height:number}}):any;
  export const Map:any, MapCircle:any, MapCompass:any, MapScaleView:any, Marker:any;
  export const Device: {networkInterfaces():Record<string,{isInternal:boolean;address:string;family:string}[]>;screen:{width:number;height:number;scale:number};colorScheme:"light"|"dark"};
  export const GeometryReader: any, gradient: any, Divider:any;
  export function Editor(props:{controller:EditorController;scriptName?:string;showAccessoryView?:boolean;disabled?:boolean;frame?:{maxWidth?:string|number;maxHeight?:string|number}}):any;
  export const AppEvents: { scenePhase: { addListener(fn: (phase: "active" | "inactive" | "background") => void): void; removeListener(fn: (phase: "active" | "inactive" | "background") => void): void } }, LazyVStack: any, TabView: any, Tab: any, Slider: any, Transition: any, Circle: any, Animation: any, withAnimation: any, GlassEffectContainer: any, ProgressView: any, RoundedRectangle: any, ScrollView: any, SVG: any, ZStack: any, TimelineCanvas: any, modifiers: any, Image: any, Menu: any, Button: any, ForEach: any, Form: any, HStack: any, Label: any, Navigation: any, NavigationLink: any, NavigationStack: any, NavigationDestination: any, Picker: any, Script: any, Section: any, SecureField: any, Spacer: any, Text: any, TextField: any, Toggle: any, VStack: any
  export function useObservable<T>(v: T | (() => T)): { value: T; setValue(v: T): void; subscribe(fn: (v: T, old: T) => void): void; unsubscribe(fn: (v: T, old: T) => void): void }
  export function useColorScheme(): "light"|"dark";
  export function useRef<T>(v: T): { current: T }
  export function useMemo<T>(fn: () => T, deps: any[]): T
  export function useEffect(f: any, d?: any): void
  export function useState<T>(v: T | (() => T)): [T, (v: T | ((p: T) => T)) => void]
}
declare var Storage: { keys(): string[]; get<T = any>(k: string): T | null; set(k: string, v: any): boolean; remove(k: string): void; getData(k: string): any; setData(k: string, v: any): void };
declare function setTimeout(f: any, ms?: number): any; declare function setInterval(f: any, ms?: number): any; declare function clearInterval(t: any): void; declare var Keychain: any; declare var Dialog: any
declare function fetch(u: string, o?: any): Promise<any>
declare class WebSocket { constructor(u: string); addEventListener(e: string, f: any): void; close(c?: number): void }
declare namespace JSX { interface IntrinsicElements { [k: string]: any } interface ElementChildrenAttribute { children: {} } interface IntrinsicAttributes { key?: any } }
declare function clearTimeout(t: any): void;
declare class AbortController { signal: any; abort(): void }
// Official data/zh.md: strict UTF-8 decoding of bounded streamed bytes.
declare var Data: { fromUint8Array(bytes:Uint8Array): {toRawString(encoding?:string):string|null}|null };
declare class TextDecoder { decode(b: any, o?: any): string }

declare var HapticFeedback: { selection(): void };
declare var Pasteboard: { setString(s: string): Promise<void> };
declare var UIImage: { fromData(d: any): any; fromBase64String(s: string): any };
declare var FileManager: { isiCloudEnabled: boolean; iCloudDocumentsDirectory: string; downloadFileFromiCloud(p: string): Promise<boolean>; readAsString(p: string): Promise<string>; writeAsString(p: string, text: string): Promise<void> };

declare var console: { log(...args: any[]): void }

// Official views/editor docs plus device-confirmed YAML mode (IMG5355). No flush/ready API.
interface EditorTextRange {start:number;end:number;line:number}
declare class EditorController {
  constructor(options?:{content?:string;ext?:"tsx"|"ts"|"js"|"jsx"|"txt"|"md"|"css"|"html"|"json"|"yaml";readOnly?:boolean});
  readonly ext:string;
  content:string;
  onContentChanged?:()=>void;
  searchText(query:string,options?:{caseSensitive?:boolean;regexp?:boolean;wholeWord?:boolean}):Promise<EditorTextRange[]>;
  scrollToLine(line:number):void;
  setSelection(start:number,end:number):void;
  replaceSelection(text:string):void;
  undo():void;redo():void;dispose():void;
}

// Official views/toolbars/index.tsx uses Keyboard as a global (not a module export).
declare var Keyboard: {readonly visible:boolean;hide():void};
declare var UIGlass: {regular():any;clear():any;identity():any};

declare const MapCameraPosition: {region(o:{center:{latitude:number;longitude:number};span:{latitudeDelta:number;longitudeDelta:number}}):unknown}
declare const Safari: { openURL(url:string):Promise<boolean>; present(url:string,fullscreen?:boolean):Promise<void> }

declare class WebViewController {
  constructor(options?:{ephemeral?:boolean});
  loadURL(url:string):Promise<boolean>;
  loadHTML(html:string,baseURL?:string):Promise<boolean>;
  evaluateJavaScript<T>(javascript:string):Promise<T>;
  dispose():void;
}
