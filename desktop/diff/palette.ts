// OpenCode palette.rs::diff_ink and Rune's tokens/legible.rs (MIT, see
// src/features/jj/diff/patch.ts). Chrome uses the live desktop tokens.
import { inks, type Ink } from "../../src/features/jj/diff/syntax"
import { sonokai } from "../../src/gui/themes/sonokai"
import { wordBox } from "./layout"
import themes from "./themes.json"

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const hex = (rgb: number[]) => ("#" + rgb.map(x =>
  Math.round(Math.max(0, Math.min(x, 255))).toString(16).padStart(2, "0")).join("")) as HexColor
const linear = (hex: string) => channels(hex).map(v => v <= 10 ? v / 3294.6 : ((v / 255 + .055) / 1.055) ** 2.4)
const srgb = (rgb: number[]) => hex(rgb.map(x => 255 * (x <= .0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - .055)))
const luminance = ([r, g, b]: number[]) => .2126 * r + .7152 * g + .0722 * b
const contrast = (a: number, b: number) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05)

// Row tints use 8-bit premultiplied sRGB; Rune composites word fills in
// linear light on top of the actual (possibly selected) row.
function over(base: string, tint: string, alpha: number) {
  const top = channels(tint)
  return hex(channels(base).map((v, i) => v * (1 - alpha) + Math.round(top[i] * alpha)))
}

function word(base: string, tint: string, alpha: number) {
  const top = linear(tint)
  return srgb(linear(base).map((v, i) => v + (top[i] - v) * alpha))
}

// CIE Lab interpolation toward black/white for separators and empty cells.
function shade(base: string, light: boolean, t: number) {
  const [r, g, b] = linear(base)
  const mix = (v: number, ref: number) => {
    const f = v / ref > .008856 ? Math.cbrt(v / ref) : 7.787 * v / ref + 16 / 116
    const m = f + ((light ? 1 : 16 / 116) - f) * t
    return ref * (m ** 3 > .008856 ? m ** 3 : (m - 16 / 116) / 7.787)
  }
  const x = mix(.4124 * r + .3576 * g + .1805 * b, .9505)
  const y = mix(luminance([r, g, b]), 1)
  const z = mix(.0193 * r + .1192 * g + .9505 * b, 1.089)
  return srgb([3.2406 * x - 1.5372 * y - .4986 * z, -.9689 * x + 1.8758 * y + .0415 * z, .0557 * x - .204 * y + 1.057 * z])
}

// Move ink in OKLab toward the nearest pole that can reach 4.5:1. With
// an achromatic endpoint we can interpolate the cube roots of LMS directly.
function legible(fg: HexColor, bg: HexColor) {
  const rgb = linear(fg), [r, g, b] = rgb
  const fill = luminance(linear(bg)), ink = luminance(rgb)
  if (contrast(ink, fill) >= 4.5) return fg
  const dark = ink <= fill ? contrast(0, fill) >= 4.5 : contrast(1, fill) < 4.5
  const goal = Math.min(4.545, contrast(dark ? 0 : 1, fill))
  const l = Math.cbrt(.41222147 * r + .53633254 * g + .05144599 * b)
  const m = Math.cbrt(.2119035 * r + .68069955 * g + .10739696 * b)
  const s = Math.cbrt(.08830246 * r + .28171884 * g + .6299787 * b)
  function at(t: number) {
    const f = (x: number) => (x * (1 - t) + (dark ? 0 : t)) ** 3
    const a = f(l), b = f(m), c = f(s)
    return [4.07674166 * a - 3.30771159 * b + .23096993 * c,
      -1.268438 * a + 2.6097574 * b - .3413194 * c, -.00419609 * a - .70341861 * b + 1.7076147 * c]
  }
  let low = 0, high = 1
  for (let i = 0; i < 16; i++) {
    const t = (low + high) / 2
    if (contrast(luminance(at(t)), fill) >= goal) high = t
    else low = t
  }
  return srgb(at(high))
}

function resolve(theme: ThemeService, id: string, dark: boolean, key: string, metrics: ReturnType<typeof wordBox>) {
  const table: Record<string, string[]> = themes
  const builtin = table[id]
  const [code, selection, ...colors] = (builtin ?? themes["oc-2"])[dark ? 1 : 0].split(" ") as HexColor[]
  const ink = Object.fromEntries(inks.map((name, i) => [name, colors[i]])) as Record<Ink, HexColor>
  let bg = code, highlight = selection
  if (!builtin) {
    const local = id.endsWith(":sonokai") || id === "sonokai"
    const custom = (local ? sonokai[dark ? "dark" : "light"].overrides : {}) as Record<string, HexColor>
    bg = custom["background-stronger"] ?? theme.Resolve(local ? "bg-weak" : "bg-base") as HexColor
    ink.plain = theme.Resolve("text-base") as HexColor
    // Desktop computes separate syntax and status colors for plugin themes.
    // These are its resolved dark Sonokai syntax tokens in 2.6.7.
    ink["diff-add"] = local && dark ? "#b0e87a" : theme.Resolve("status-success") as HexColor
    ink["diff-delete"] = local && dark ? "#fbc3c8" : theme.Resolve("status-danger") as HexColor
    if (local) highlight = dark ? "#80cddc" : "#00315b"
    for (const k of inks) ink[k] = custom["syntax-" + k] ?? ink[k]
  }
  const standard = id === "oc-2"
  const green = standard ? "#49c970" : ink["diff-add"]
  const red = standard ? "#f1484f" : ink["diff-delete"]
  const add = over(bg, standard && dark ? "#198b43" : green, dark ? .1 : .05)
  const del = over(bg, red, dark ? .1 : .05)
  const themeInk = new Map<string, HexColor>()
  function paint(kind: Ink, fill: HexColor) {
    const fg = ink[kind], key = fg + fill
    let v = themeInk.get(key)
    if (!v) { v = legible(fg, fill); themeInk.set(key, v) }
    return v
  }
  return {
    key, bg, paint, ink, add, del, metrics,
    added: standard ? dark ? "#96e3a6" : "#1d783c" : green,
    removed: standard ? dark ? "#f17471" : "#b82d35" : red,
    gap: shade(bg, dark, dark ? .05 : .02), hover: shade(bg, dark, dark ? .09 : .03),
    empty: shade(bg, dark, dark ? .03375 : .0135),
    selected: over(bg, theme.Resolve("accent"), .2),
    selection: (highlight + (dark ? "40" : "1a")) as HexColor,
    word: (add: boolean, base: string) => word(base, add ? green : red, dark ? .4 : .2),
  } as const
}

export type Palette = ReturnType<typeof resolve>
let previous: Palette | undefined
export function palette(theme: ThemeService, windows: WindowsService) {
  const { id } = theme.Current(), dark = theme.IsDark()
  const scale = windows.ParentBounds()?.scale ?? windows.Displays()[0]?.scale ?? 1
  const family = theme.Font("mono")
  const key = `${id}:${dark}:${family}:${scale}`
  if (previous?.key !== key) previous = resolve(theme, id, dark, key, wordBox(scale, family))
  return previous
}
