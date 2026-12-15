import raw from '../data/elements.json'

export interface Element {
  z: number
  symbol: string
  name: string
  mass: number
  period: number
  group: number
  category: string
  block: string
  shells: number[]
  config: string
  configShort: string
  en: number | null
  cpk: string | null
  covalentPm: number | null
  phase: string | null
}

export const ELEMENTS = raw as Element[]

const bySymbol = new Map(ELEMENTS.map((e) => [e.symbol, e]))
const bySymbolLower = new Map(ELEMENTS.map((e) => [e.symbol.toLowerCase(), e]))
const byName = new Map(ELEMENTS.map((e) => [e.name.toLowerCase(), e]))
// common alternative spellings
byName.set('aluminum', bySymbol.get('Al')!)
byName.set('sulphur', bySymbol.get('S')!)
byName.set('caesium', bySymbol.get('Cs')!)
byName.set('cesium', bySymbol.get('Cs')!)

export const elementBySymbol = (s: string) => bySymbol.get(s)
export const elementBySymbolCI = (s: string) => bySymbolLower.get(s.toLowerCase())
export const elementByName = (s: string) => byName.get(s.toLowerCase())

/** Valence electrons for main-group atoms (used for lone pairs); null for d/f-block. */
export function valenceElectrons(e: Element): number | null {
  if (e.symbol === 'He') return 2
  if (e.block === 's') return e.group
  if (e.block === 'p') return e.group - 10
  return null
}

export function groupLabel(e: Element): string {
  if (e.block === 'f') return 'f-block (no group)'
  return String(e.group)
}

/** Nucleon count of the most common isotope approximated by rounding the standard atomic mass. */
export const massNumber = (e: Element) => Math.max(e.z, Math.round(e.mass))

const CATEGORY_COLORS: Record<string, string> = {
  'alkali metal': '#ff6b6b',
  'alkaline earth metal': '#ffa94d',
  'transition metal': '#ffd43b',
  'post-transition metal': '#69db7c',
  metalloid: '#38d9a9',
  'polyatomic nonmetal': '#4dabf7',
  'diatomic nonmetal': '#74c0fc',
  'noble gas': '#b197fc',
  lanthanide: '#f783ac',
  actinide: '#e599f7',
}
export function categoryColor(cat: string): string {
  if (CATEGORY_COLORS[cat]) return CATEGORY_COLORS[cat]
  return '#adb5bd'
}

export function cpkColor(symbol: string): string {
  const e = bySymbol.get(symbol)
  if (symbol === 'C') return '#7d8590' // brighter than Jmol grey on a dark background
  return e?.cpk ? `#${e.cpk}` : '#ff7bd5'
}
