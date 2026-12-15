// Regenerates src/data/molecules.json.
// Geometry comes from PubChem 3D conformers (+ 2D depiction coords for the Lewis view).
// A few hypervalent / VSEPR teaching molecules have no PubChem 3D conformer; those are
// built from ideal VSEPR directions + experimental bond lengths (see GEN below).
// Usage: node scripts/fetch-molecules.mjs
import { writeFileSync } from 'node:fs'

const CURATED = [
  // [id, display formula, display name, pubchem query, aliases]
  ['water', 'H2O', 'Water', 'water', ['h2o', 'dihydrogen monoxide']],
  ['carbon-dioxide', 'CO2', 'Carbon dioxide', 'carbon dioxide', ['co2']],
  ['methane', 'CH4', 'Methane', 'methane', ['ch4']],
  ['ammonia', 'NH3', 'Ammonia', 'ammonia', ['nh3']],
  ['oxygen', 'O2', 'Oxygen gas', 'oxygen', ['o2', 'dioxygen']],
  ['nitrogen', 'N2', 'Nitrogen gas', 'nitrogen', ['n2', 'dinitrogen']],
  ['chlorine', 'Cl2', 'Chlorine gas', 'chlorine', ['cl2']],
  ['hydrogen-chloride', 'HCl', 'Hydrogen chloride', 'hydrogen chloride', ['hcl', 'hydrochloric acid']],
  ['hydrogen-fluoride', 'HF', 'Hydrogen fluoride', 'hydrogen fluoride', ['hf', 'hydrofluoric acid']],
  ['carbon-monoxide', 'CO', 'Carbon monoxide', 'carbon monoxide', ['co']],
  ['hydrogen-cyanide', 'HCN', 'Hydrogen cyanide', 'hydrogen cyanide', ['hcn']],
  ['ethane', 'C2H6', 'Ethane', 'ethane', ['c2h6']],
  ['ethylene', 'C2H4', 'Ethylene', 'ethylene', ['ethene', 'c2h4']],
  ['acetylene', 'C2H2', 'Acetylene', 'acetylene', ['ethyne', 'c2h2']],
  ['propane', 'C3H8', 'Propane', 'propane', ['c3h8']],
  ['methanol', 'CH3OH', 'Methanol', 'methanol', ['ch3oh', 'methyl alcohol', 'ch4o']],
  ['ethanol', 'C2H5OH', 'Ethanol', 'ethanol', ['c2h5oh', 'ethyl alcohol', 'alcohol', 'c2h6o']],
  ['formaldehyde', 'CH2O', 'Formaldehyde', 'formaldehyde', ['ch2o', 'methanal']],
  ['acetic-acid', 'CH3COOH', 'Acetic acid', 'acetic acid', ['ch3cooh', 'vinegar', 'ethanoic acid', 'c2h4o2']],
  ['acetone', 'C3H6O', 'Acetone', 'acetone', ['propanone', 'c3h6o']],
  ['benzene', 'C6H6', 'Benzene', 'benzene', ['c6h6']],
  ['hydrogen-peroxide', 'H2O2', 'Hydrogen peroxide', 'hydrogen peroxide', ['h2o2']],
  ['hydrogen-sulfide', 'H2S', 'Hydrogen sulfide', 'hydrogen sulfide', ['h2s']],
  ['sulfur-dioxide', 'SO2', 'Sulfur dioxide', 'sulfur dioxide', ['so2']],
  ['sulfur-trioxide', 'SO3', 'Sulfur trioxide', 'sulfur trioxide', ['so3']],
  ['ozone', 'O3', 'Ozone', 'ozone', ['o3']],
  ['phosphorus-trichloride', 'PCl3', 'Phosphorus trichloride', 'phosphorus trichloride', ['pcl3']],
  ['carbon-tetrachloride', 'CCl4', 'Carbon tetrachloride', 'carbon tetrachloride', ['ccl4', 'tetrachloromethane']],
  ['chloroform', 'CHCl3', 'Chloroform', 'chloroform', ['chcl3', 'trichloromethane']],
  ['urea', 'CO(NH2)2', 'Urea', 'urea', ['ch4n2o']],
  ['glucose', 'C6H12O6', 'Glucose', 'glucose', ['c6h12o6', 'dextrose']],
  ['sulfuric-acid', 'H2SO4', 'Sulfuric acid', 'sulfuric acid', ['h2so4']],
  ['nitric-acid', 'HNO3', 'Nitric acid', 'nitric acid', ['hno3']],
  ['caffeine', 'C8H10N4O2', 'Caffeine', 'caffeine', ['c8h10n4o2']],
  ['aspirin', 'C9H8O4', 'Aspirin', 'aspirin', ['acetylsalicylic acid', 'c9h8o4']],
]

const d2r = (d) => (d * Math.PI) / 180
// VSEPR-generated: central atom + ligand directions (unit vectors) + bond length (Å)
const GEN = [
  { id: 'hydrogen', formula: 'H2', name: 'Hydrogen gas', aliases: ['h2', 'dihydrogen'], center: 'H', lig: 'H', len: 0.741, dirs: [[1, 0, 0]] },
  { id: 'boron-trifluoride', formula: 'BF3', name: 'Boron trifluoride', aliases: ['bf3'], center: 'B', lig: 'F', len: 1.307,
    dirs: [[1, 0, 0], [Math.cos(d2r(120)), Math.sin(d2r(120)), 0], [Math.cos(d2r(240)), Math.sin(d2r(240)), 0]] },
  { id: 'beryllium-chloride', formula: 'BeCl2', name: 'Beryllium chloride', aliases: ['becl2'], center: 'Be', lig: 'Cl', len: 1.8,
    dirs: [[1, 0, 0], [-1, 0, 0]] },
  { id: 'xenon-difluoride', formula: 'XeF2', name: 'Xenon difluoride', aliases: ['xef2'], center: 'Xe', lig: 'F', len: 1.98,
    dirs: [[0, 0, 1], [0, 0, -1]] },
  { id: 'phosphorus-pentachloride', formula: 'PCl5', name: 'Phosphorus pentachloride', aliases: ['pcl5'], center: 'P', lig: 'Cl',
    len: [2.14, 2.14, 2.02, 2.02, 2.02],
    dirs: [[0, 0, 1], [0, 0, -1], [1, 0, 0], [Math.cos(d2r(120)), Math.sin(d2r(120)), 0], [Math.cos(d2r(240)), Math.sin(d2r(240)), 0]] },
  { id: 'sulfur-hexafluoride', formula: 'SF6', name: 'Sulfur hexafluoride', aliases: ['sf6'], center: 'S', lig: 'F', len: 1.56,
    dirs: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] },
  { id: 'xenon-tetrafluoride', formula: 'XeF4', name: 'Xenon tetrafluoride', aliases: ['xef4'], center: 'Xe', lig: 'F', len: 1.95,
    dirs: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]] },
  // ClF3: T-shaped, F(ax)-Cl-F(eq) = 87.5°, Cl-F(ax) 1.70 Å, Cl-F(eq) 1.60 Å
  { id: 'chlorine-trifluoride', formula: 'ClF3', name: 'Chlorine trifluoride', aliases: ['clf3'], center: 'Cl', lig: 'F', len: [1.6, 1.7, 1.7],
    dirs: [[1, 0, 0], [Math.cos(d2r(87.5)), 0, Math.sin(d2r(87.5))], [Math.cos(d2r(87.5)), 0, -Math.sin(d2r(87.5))]] },
  // SF4: seesaw, F(eq)-S-F(eq) = 101.6°, F(ax)-S-F(ax) = 173.1°, S-F(eq) 1.545, S-F(ax) 1.646
  { id: 'sulfur-tetrafluoride', formula: 'SF4', name: 'Sulfur tetrafluoride', aliases: ['sf4'], center: 'S', lig: 'F', len: [1.545, 1.545, 1.646, 1.646],
    dirs: [[Math.cos(d2r(50.8)), Math.sin(d2r(50.8)), 0], [Math.cos(d2r(50.8)), -Math.sin(d2r(50.8)), 0],
      [Math.sin(d2r(3.45)), 0, Math.cos(d2r(3.45))], [Math.sin(d2r(3.45)), 0, -Math.cos(d2r(3.45))]] },
]

function parseSdf(text) {
  const lines = text.split(/\r?\n/)
  const counts = lines[3]
  const na = parseInt(counts.slice(0, 3)), nb = parseInt(counts.slice(3, 6))
  const atoms = [], bonds = []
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
  const cidLine = lines[0].trim()
  return { atoms, bonds, cid: /^\d+$/.test(cidLine) ? +cidLine : null }
}

async function get(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url)
    if (r.ok) return r.text()
    if (r.status === 404) return null
    await new Promise((res) => setTimeout(res, 1500))
  }
  return null
}

const out = []
for (const [id, formula, name, q, aliases] of CURATED) {
  const base = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(q)}/SDF`
  const t3 = await get(`${base}?record_type=3d`)
  const t2 = await get(`${base}?record_type=2d`)
  if (!t3 || !t2) { console.error('MISSING', id, !!t3, !!t2); continue }
  const m3 = parseSdf(t3), m2 = parseSdf(t2)
  if (m3.atoms.length !== m2.atoms.length || m3.atoms.some((a, i) => a.el !== m2.atoms[i].el)) {
    console.error('2D/3D atom mismatch', id); continue
  }
  out.push({ id, formula, name, aliases, source: 'pubchem', cid: m3.cid,
    atoms: m3.atoms.map((a, i) => ({ ...a, x2: m2.atoms[i].x, y2: m2.atoms[i].y })), bonds: m3.bonds })
  console.log('ok', id, m3.cid, m3.atoms.length)
  await new Promise((r) => setTimeout(r, 250)) // PubChem asks for <= 5 req/s
}

for (const g of GEN) {
  const atoms = [{ el: g.center, x: 0, y: 0, z: 0, charge: 0, x2: 0, y2: 0 }]
  const bonds = []
  g.dirs.forEach((d, i) => {
    const L = Array.isArray(g.len) ? g.len[i] : g.len
    const a2 = (2 * Math.PI * i) / g.dirs.length
    atoms.push({ el: g.lig, x: d[0] * L, y: d[1] * L, z: d[2] * L, charge: 0, x2: Math.cos(a2) * 1.4, y2: Math.sin(a2) * 1.4 })
    bonds.push([0, i + 1, 1])
  })
  const round = (v) => Math.round(v * 10000) / 10000
  for (const a of atoms) for (const k of ['x', 'y', 'z', 'x2', 'y2']) a[k] = round(a[k])
  out.push({ id: g.id, formula: g.formula, name: g.name, aliases: g.aliases, source: 'vsepr', cid: null, atoms, bonds })
}

writeFileSync(new URL('../src/data/molecules.json', import.meta.url), JSON.stringify(out))
console.log('wrote', out.length, 'molecules')
