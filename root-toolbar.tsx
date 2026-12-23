import { Button } from "scripting"
import { updatePreference, usePageColorScheme } from "./settings-ui"

export function ThemeButton() {
  const dark=usePageColorScheme()==="dark"
  return <Button title="" accessibilityLabel={dark?"切换到浅色":"切换到深色"} systemImage={dark?"sun.max":"moon"} action={()=>updatePreference({theme:dark?"light":"dark"})}/>
}

export function rootToolbar(page: "home" | "proxies" | "rules" | "connections" | "more", onClose?: () => void, menu?: any) {
  return {
    topBarLeading: onClose ? <Button title="" systemImage="xmark" action={onClose} /> : undefined,
    topBarTrailing: page === "home" ? [<ThemeButton/>, menu] : menu,
  }
}
