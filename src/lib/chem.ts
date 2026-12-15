import { elementBySymbol, valenceElectrons } from './elements'

export interface Atom {
  el: string
  x: number
  y: number
  z: number
  charge: number
  /** 2D depiction coordinates (Lewis view) */
  x2: number
  y2: number
}
export type Bond = [number, number, number] // a, b, order

export interface Molecule {
  id: string
  name: string
  formula: string
  aliases: string[]
  source: 'pubchem' | 'vsepr'
  cid: number | null
  atoms: Atom[]
  bonds: Bond[]
}

// ---------- formulas ----------

/** Parses "H2O", "Ca(OH)2", "CH3COOH" → element counts. Returns null if not a valid formula. */
export function parseFormula(input: string): Map<string, number> | null {
  const s = input.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9()]+$/.test(s) || !/^[A-Z(]/.test(s)) return null
  let i = 0
  const parseGroup = (): Map<string, number> | null => {
    const counts = new Map<string, number>()
    while (i < s.length && s[i] !== ')') {
      let part: Map<string, number> | null
      if (s[i] === '(') {
        i++
        part = parseGroup()
        if (!part || s[i] !== ')') return null
        i++
      } else {
        const m = /^[A-Z][a-z]?/.exec(s.slice(i))
        if (!m || !elementBySymbol(m[0])) return null
        i += m[0].length
        part = new Map([[m[0], 1]])
      }
      const n = /^\d+/.exec(s.slice(i))
      const mult = n ? parseInt(n[0]) : 1
      if (n) i += n[0].length
      for (const [k, v] of part) counts.set(k, (counts.get(k) ?? 0) + v * mult)
    }
    return counts
  }
  const res = parseGroup()
  if (!res || i !== s.length || res.size === 0) return null
  return res
}

/** Hill-system formula string (used as a canonical key). */
export function hill(counts: Map<string, number>): string {
  const keys = [...counts.keys()]
  const hasC = counts.has('C')
  keys.sort((a, b) => {
    if (hasC) {
      const rank = (k: string) => (k === 'C' ? 0 : k === 'H' ? 1 : 2)
      if (rank(a) !== rank(b)) return rank(a) - rank(b)
    }
    return a.localeCompare(b)
  })
  return keys.map((k) => k + (counts.get(k)! > 1 ? counts.get(k) : '')).join('')
}

export function countsOf(mol: Molecule): Map<string, number> {
  const m = new Map<string, number>()
  for (const a of mol.atoms) m.set(a.el, (m.get(a.el) ?? 0) + 1)
  return m
}

export function molarMass(mol: Molecule): number {
  return mol.atoms.reduce((s, a) => s + (elementBySymbol(a.el)?.mass ?? 0), 0)
}

// ---------- structure analysis ----------

export function neighbors(mol: Molecule): { idx: number; order: number }[][] {
  const nb = mol.atoms.map(() => [] as { idx: number; order: number }[])
  for (const [a, b, o] of mol.bonds) {
    nb[a].push({ idx: b, order: o })
    nb[b].push({ idx: a, order: o })
  }
  return nb
}

export function lonePairs(mol: Molecule): number[] {
  const nb = neighbors(mol)
  return mol.atoms.map((a, i) => {
    const e = elementBySymbol(a.el)
    const v = e ? valenceElectrons(e) : null
    if (v == null || a.el === 'H') return 0
    const used = nb[i].reduce((s, n) => s + n.order, 0)
    return Math.max(0, Math.floor((v - a.charge - used) / 2))
  })
}

const SHAPES: Record<string, string> = {
  '2,0': 'Linear',
  '3,0': 'Trigonal planar',
  '2,1': 'Bent',
  '4,0': 'Tetrahedral',
  '3,1': 'Trigonal pyramidal',
  '2,2': 'Bent',
  '5,0': 'Trigonal bipyramidal',
  '4,1': 'Seesaw',
  '3,2': 'T-shaped',
  '2,3': 'Linear',
  '6,0': 'Octahedral',
  '5,1': 'Square pyramidal',
  '4,2': 'Square planar',
}
const HYBRID: Record<number, string> = { 2: 'sp', 3: 'sp²', 4: 'sp³', 5: 'sp³d', 6: 'sp³d²' }

export interface CenterInfo {
  idx: number
  el: string
  bonded: number
  lonePairs: number
  shape: string
  axe: string
  hybrid: string
  angles: { label: string; deg: number }[]
}

function vec(a: Atom, b: Atom) {
  return [b.x - a.x, b.y - a.y, b.z - a.z]
}
function angleDeg(u: number[], v: number[]) {
  const d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  const n = Math.hypot(u[0], u[1], u[2]) * Math.hypot(v[0], v[1], v[2])
  return (Math.acos(Math.max(-1, Math.min(1, d / n))) * 180) / Math.PI
}

/** VSEPR description for every non-terminal atom (≥2 neighbours), sorted most-connected first. */
export function centers(mol: Molecule): CenterInfo[] {
  const nb = neighbors(mol)
  const lp = lonePairs(mol)
  const out: CenterInfo[] = []
  mol.atoms.forEach((a, i) => {
    if (nb[i].length < 2) return
    const bonded = nb[i].length
    const L = lp[i]
    const shape = SHAPES[`${bonded},${L}`] ?? `${bonded} bonds`
    // unique angles, grouped by neighbour element pair
    const groups = new Map<string, number[]>()
    for (let p = 0; p < bonded; p++)
      for (let q = p + 1; q < bonded; q++) {
        const A = mol.atoms[nb[i][p].idx], B = mol.atoms[nb[i][q].idx]
        const label = [A.el, B.el].sort().join(`–${a.el}–`)
        const deg = angleDeg(vec(a, A), vec(a, B))
        const arr = groups.get(label) ?? []
        arr.push(deg)
        groups.set(label, arr)
      }
    const angles: { label: string; deg: number }[] = []
    for (const [label, arr] of groups) {
      // cluster values within 4° (e.g. 90° and 180° in octahedral stay separate)
      const sorted = [...arr].sort((x, y) => x - y)
      const clusters: number[][] = []
      for (const d of sorted) {
        const c = clusters[clusters.length - 1]
        if (c && d - c[c.length - 1] < 4) c.push(d)
        else clusters.push([d])
      }
      for (const c of clusters) angles.push({ label, deg: c.reduce((s, x) => s + x, 0) / c.length })
    }
    out.push({
      idx: i, el: a.el, bonded, lonePairs: L, shape,
      axe: `AX${bonded > 1 ? bonded : ''}${L ? 'E' + (L > 1 ? L : '') : ''}`,
      hybrid: HYBRID[bonded + L] ?? '—', angles,
    })
  })
  out.sort((x, y) => y.bonded + y.lonePairs - (x.bonded + x.lonePairs) || (y.el === 'C' ? 1 : 0) - (x.el === 'C' ? 1 : 0) || x.idx - y.idx)
  return out
}

/** Overall molecular shape label. */
export function moleculeShape(mol: Molecule, cs: CenterInfo[]): string {
  if (mol.atoms.length === 1) return 'Single atom'
  if (mol.atoms.length === 2) return 'Linear (diatomic)'
  if (cs.length === 1) return cs[0].shape
  return 'Multi-center (see atoms)'
}

export interface Dipole {
  polar: boolean
  /** chemistry convention: arrow points toward the partial-negative end */
  dir: [number, number, number]
  magnitude: number
  note?: string
}

/**
 * Estimates the molecular dipole as the vector sum of bond dipoles, each sized by the
 * Pauling electronegativity difference and pointing toward the more electronegative atom.
 */
export function dipole(mol: Molecule): Dipole {
  let v = [0, 0, 0]
  for (const [ia, ib] of mol.bonds) {
    const A = mol.atoms[ia], B = mol.atoms[ib]
    const ea = elementBySymbol(A.el)?.en, eb = elementBySymbol(B.el)?.en
    if (ea == null || eb == null) continue
    const d = vec(A, B)
    const n = Math.hypot(d[0], d[1], d[2]) || 1
    const k = (eb - ea) / n
    v = [v[0] + d[0] * k, v[1] + d[1] * k, v[2] + d[2] * k]
  }
  let mag = Math.hypot(v[0], v[1], v[2])
  // Homonuclear bent molecules (O3): bond-EN model gives 0, but the lone pair on the central
  // atom makes it polar; the negative end is toward the terminal atoms.
  if (mag < 0.05 && mol.atoms.length >= 3) {
    const cs = centers(mol)
    const c = cs.length === 1 ? cs[0] : null
    if (c && c.lonePairs > 0 && (c.shape === 'Bent' || c.shape === 'Trigonal pyramidal')) {
      const C = mol.atoms[c.idx]
      const others = mol.atoms.filter((_, i) => i !== c.idx)
      const m = others.reduce((s, a) => [s[0] + a.x, s[1] + a.y, s[2] + a.z], [0, 0, 0]).map((x) => x / others.length)
      const d = [m[0] - C.x, m[1] - C.y, m[2] - C.z]
      const n = Math.hypot(d[0], d[1], d[2]) || 1
      return { polar: true, dir: [d[0] / n, d[1] / n, d[2] / n], magnitude: 0.4,
        note: 'Polar because of the lone pair on the central atom' }
    }
  }
  const polar = mag > 0.2
  if (mag === 0) mag = 1
  return { polar, dir: [v[0] / mag, v[1] / mag, v[2] / mag], magnitude: polar ? mag : 0 }
}

/** Symmetric 3x3 eigen-decomposition (Jacobi). Returns eigenvectors as columns sorted by eigenvalue desc. */
function eigen3(m: number[][]): number[][] {
  const a = m.map((r) => [...r])
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  for (let sweep = 0; sweep < 30; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-12) continue
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q])
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1))
      const c = 1 / Math.sqrt(t * t + 1), s = t * c
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q]
        a[k][p] = c * akp - s * akq
        a[k][q] = s * akp + c * akq
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k]
        a[p][k] = c * apk - s * aqk
        a[q][k] = s * apk + c * aqk
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q]
        v[k][p] = c * vkp - s * vkq
        v[k][q] = s * vkp + c * vkq
      }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i])
  return idx.map((i) => [v[0][i], v[1][i], v[2][i]])
}

/**
 * Centres coordinates on the centroid and rotates the molecule onto its principal axes
 * (longest extent → x, then y, flattest → z) so planar molecules face the camera.
 * A rigid rotation: bond lengths/angles are unchanged.
 */
export function centered(mol: Molecule): { atoms: Atom[]; radius: number } {
  const n = mol.atoms.length
  const c = mol.atoms.reduce((s, a) => [s[0] + a.x, s[1] + a.y, s[2] + a.z], [0, 0, 0]).map((x) => x / n)
  const pts = mol.atoms.map((a) => [a.x - c[0], a.y - c[1], a.z - c[2]])
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (const p of pts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += p[i] * p[j]
  let axes = eigen3(cov)
  // keep a right-handed frame
  const [e0, e1] = axes
  const e2 = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]]
  axes = [e0, e1, e2]
  const dot = (u: number[], w: number[]) => u[0] * w[0] + u[1] * w[1] + u[2] * w[2]
  const atoms = mol.atoms.map((a, i) => ({ ...a, x: dot(pts[i], axes[0]), y: dot(pts[i], axes[1]), z: dot(pts[i], axes[2]) }))
  const radius = Math.max(0.5, ...atoms.map((a) => Math.hypot(a.x, a.y, a.z)))
  return { atoms, radius }
}

/** Build order: breadth-first from the most connected heavy atom. */
export function buildOrder(mol: Molecule): number[] {
  const nb = neighbors(mol)
  let start = 0
  mol.atoms.forEach((_, i) => {
    const score = (x: number) => nb[x].length * 10 + (mol.atoms[x].el === 'H' ? 0 : 5)
    if (score(i) > score(start)) start = i
  })
  const seen = new Set([start])
  const order = [start]
  for (let k = 0; k < order.length; k++)
    for (const n of nb[order[k]].sort((x, y) => (mol.atoms[x.idx].el === 'H' ? 1 : 0) - (mol.atoms[y.idx].el === 'H' ? 1 : 0)))
      if (!seen.has(n.idx)) {
        seen.add(n.idx)
        order.push(n.idx)
      }
  mol.atoms.forEach((_, i) => !seen.has(i) && order.push(i))
  return order
}

// ---------- SDF (PubChem) ----------

export function parseSdf(text: string): { atoms: Omit<Atom, 'x2' | 'y2'>[]; bonds: Bond[] } | null {
  const lines = text.split(/\r?\n/)
  if (lines.length < 5) return null
  const na = parseInt(lines[3].slice(0, 3)), nb = parseInt(lines[3].slice(3, 6))
  if (!Number.isFinite(na) || !Number.isFinite(nb) || na === 0) return null
  const atoms: Omit<Atom, 'x2' | 'y2'>[] = []
  const bonds: Bond[] = []
  for (let i = 0; i < na; i++) {
    const l = lines[4 + i]
    atoms.push({ el: l.slice(31, 34).trim(), x: +l.slice(0, 10), y: +l.slice(10, 20), z: +l.slice(20, 30), charge: 0 })
  }
  for (let i = 0; i < nb; i++) {
    const l = lines[4 + na + i]
    bonds.push([parseInt(l.slice(0, 3)) - 1, parseInt(l.slice(3, 6)) - 1, parseInt(l.slice(6, 9))])
  }
  for (const l of lines.slice(4 + na + nb)) {
    if (l.startsWith('M  CHG')) {
      const p = l.slice(6).trim().split(/\s+/).map(Number)
      for (let k = 1; k < p.length; k += 2) atoms[p[k] - 1].charge = p[k + 1]
    }
    if (l.startsWith('M  END')) break
  }
  return { atoms, bonds }
}

/** Subscript digits for display: H2O → H₂O */
export function pretty(formula: string): string {
  return formula.replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[+d])
}
