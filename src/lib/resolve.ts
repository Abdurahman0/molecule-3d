import molData from '../data/molecules.json'
import { elementByName, elementBySymbol, elementBySymbolCI, type Element } from './elements'
import { countsOf, hill, parseFormula, parseSdf, type Molecule } from './chem'

export const MOLECULES = molData as Molecule[]

export type Resolved =
  | { kind: 'element'; element: Element }
  | { kind: 'molecule'; molecule: Molecule }
  | { kind: 'notfound'; query: string; reason?: string }

const byAlias = new Map<string, Molecule>()
const byHill = new Map<string, Molecule>()
for (const m of MOLECULES) {
  for (const k of [m.id, m.id.replace(/-/g, ' '), m.name, m.formula, ...m.aliases]) byAlias.set(k.toLowerCase(), m)
  const h = hill(countsOf(m))
  if (!byHill.has(h)) byHill.set(h, m) // first curated isomer wins
}

const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', to: '2', too: '2', three: '3', four: '4', for: '4', five: '5', six: '6',
  seven: '7', eight: '8', nine: '9', ten: '10', twelve: '12',
}
const LETTER_WORDS: Record<string, string> = { aitch: 'h', oh: 'o', see: 'c', sea: 'c', en: 'n', es: 's', bee: 'b', eye: 'i', pea: 'p', pee: 'p' }

/** Turns spoken text like "h two o" / "N H 3" into "H2O" / "NH3" when it looks like a spelled formula. */
export function normalizeSpoken(text: string): string {
  const t = text.trim().replace(/[.?!,]/g, '').toLowerCase()
  const tokens = t.split(/\s+/)
  if (tokens.length < 2) return text.trim().replace(/[.?!,]/g, '')
  const mapped = tokens.map((w) => NUMBER_WORDS[w] ?? LETTER_WORDS[w] ?? w)
  const okToken = (w: string) => /^\d+$/.test(w) || (/^[a-z]{1,2}\d*$/.test(w) && !!elementBySymbolCI(w.replace(/\d+$/, '')))
  if (mapped.every(okToken)) {
    const f = mapped.map((w) => w.replace(/^[a-z]/, (c) => c.toUpperCase())).join('')
    if (parseFormula(f)) return f
  }
  return text.trim().replace(/[.?!,]/g, '')
}

/** Local (instant) resolution against 118 elements and the curated molecule set. */
export function resolveLocal(input: string): Resolved | null {
  const q = input.trim()
  if (!q) return null
  const lower = q.toLowerCase().replace(/\s+/g, ' ')
  const el = elementByName(lower)
  if (el) return { kind: 'element', element: el }
  if (elementBySymbol(q)) return { kind: 'element', element: elementBySymbol(q)! } // exact case: "Co", "Na"
  const m = byAlias.get(lower) ?? byAlias.get(lower.replace(/\s/g, ''))
  if (m) return { kind: 'molecule', molecule: m }
  const counts = parseFormula(q)
  if (counts) {
    if (counts.size === 1 && [...counts.values()][0] === 1) return { kind: 'element', element: elementBySymbol([...counts.keys()][0])! }
    const hm = byHill.get(hill(counts))
    if (hm) return { kind: 'molecule', molecule: hm }
  }
  const ci = elementBySymbolCI(q)
  if (ci) return { kind: 'element', element: ci }
  return null
}

const PUG = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug'

async function fetchText(url: string, signal?: AbortSignal): Promise<string | null> {
  const r = await fetch(url, { signal })
  if (!r.ok) return null
  return r.text()
}

/** Remote fallback: PubChem 3D conformer by name, or by formula (first match). */
export async function resolvePubChem(input: string, signal?: AbortSignal): Promise<Resolved> {
  const q = input.trim()
  try {
    let cid: number | null = null
    const byName = await fetchText(`${PUG}/compound/name/${encodeURIComponent(q)}/cids/TXT`, signal)
    if (byName) cid = parseInt(byName.trim().split(/\s+/)[0])
    if (!cid && parseFormula(q)) {
      const byF = await fetchText(`${PUG}/compound/fastformula/${encodeURIComponent(q)}/cids/TXT?MaxRecords=1`, signal)
      if (byF) cid = parseInt(byF.trim().split(/\s+/)[0])
    }
    if (!cid || !Number.isFinite(cid)) return { kind: 'notfound', query: q }
    const [sdf3, sdf2, title] = await Promise.all([
      fetchText(`${PUG}/compound/cid/${cid}/SDF?record_type=3d`, signal),
      fetchText(`${PUG}/compound/cid/${cid}/SDF?record_type=2d`, signal),
      fetchText(`${PUG}/compound/cid/${cid}/property/Title,MolecularFormula/JSON`, signal),
    ])
    if (!sdf3) return { kind: 'notfound', query: q, reason: 'PubChem has no 3D structure for this compound' }
    const m3 = parseSdf(sdf3)
    const m2 = sdf2 ? parseSdf(sdf2) : null
    if (!m3) return { kind: 'notfound', query: q }
    const props = title ? JSON.parse(title).PropertyTable?.Properties?.[0] : null
    const same = m2 && m2.atoms.length === m3.atoms.length && m2.atoms.every((a, i) => a.el === m3.atoms[i].el)
    const molecule: Molecule = {
      id: `cid-${cid}`,
      name: props?.Title ?? q,
      formula: props?.MolecularFormula ?? hill(m3.atoms.reduce((m, a) => m.set(a.el, (m.get(a.el) ?? 0) + 1), new Map<string, number>())),
      aliases: [],
      source: 'pubchem',
      cid,
      atoms: m3.atoms.map((a, i) => ({ ...a, x2: same ? m2!.atoms[i].x : a.x, y2: same ? m2!.atoms[i].y : a.y })),
      bonds: m3.bonds,
    }
    return { kind: 'molecule', molecule }
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    return { kind: 'notfound', query: q, reason: 'Could not reach PubChem (offline?)' }
  }
}
