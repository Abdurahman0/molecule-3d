import { describe, expect, it } from 'vitest'
import { centered, centers, dipole, molarMass, moleculeShape, parseFormula, hill, lonePairs } from '../chem'
import { MOLECULES, resolveLocal, normalizeSpoken } from '../resolve'
import { ELEMENTS } from '../elements'

const mol = (id: string) => MOLECULES.find((m) => m.id === id)!
const shape = (id: string) => moleculeShape(mol(id), centers(mol(id)))

describe('elements', () => {
  it('has 118 elements whose shells sum to Z', () => {
    expect(ELEMENTS).toHaveLength(118)
    for (const e of ELEMENTS) expect(e.shells.reduce((a, b) => a + b, 0)).toBe(e.z)
  })
})

describe('formula parsing', () => {
  it('parses formulas with groups', () => {
    expect(hill(parseFormula('CO(NH2)2')!)).toBe('CH4N2O')
    expect(hill(parseFormula('C2H5OH')!)).toBe('C2H6O')
    expect(parseFormula('Xx2')).toBeNull()
    expect(parseFormula('h2o')).toBeNull()
  })
})

describe('resolution', () => {
  it.each([
    ['carbon', 'element', 'C'], ['Na', 'element', 'Na'], ['na', 'element', 'Na'], ['Co', 'element', 'Co'],
    ['CO', 'molecule', 'carbon-monoxide'], ['water', 'molecule', 'water'], ['H2O', 'molecule', 'water'],
    ['nh3', 'molecule', 'ammonia'], ['CH3CH2OH', 'molecule', 'ethanol'], ['Benzene', 'molecule', 'benzene'],
    ['hydrogen', 'element', 'H'], ['H2', 'molecule', 'hydrogen'], ['methane', 'molecule', 'methane'],
  ])('%s → %s', (q, kind, id) => {
    const r = resolveLocal(q)!
    expect(r.kind).toBe(kind)
    if (r.kind === 'element') expect(r.element.symbol).toBe(id)
    if (r.kind === 'molecule') expect(r.molecule.id).toBe(id)
  })
  it('normalizes spoken formulas', () => {
    expect(normalizeSpoken('H two O')).toBe('H2O')
    expect(normalizeSpoken('n h 3')).toBe('NH3')
    expect(normalizeSpoken('C O 2.')).toBe('CO2')
    expect(normalizeSpoken('Methane')).toBe('Methane')
  })
})

describe('VSEPR geometry', () => {
  it.each([
    ['water', 'Bent'], ['carbon-dioxide', 'Linear'], ['methane', 'Tetrahedral'], ['ammonia', 'Trigonal pyramidal'],
    ['boron-trifluoride', 'Trigonal planar'], ['formaldehyde', 'Trigonal planar'], ['sulfur-dioxide', 'Bent'],
    ['ozone', 'Bent'], ['phosphorus-pentachloride', 'Trigonal bipyramidal'], ['sulfur-hexafluoride', 'Octahedral'],
    ['xenon-tetrafluoride', 'Square planar'], ['chlorine-trifluoride', 'T-shaped'], ['sulfur-tetrafluoride', 'Seesaw'],
    ['xenon-difluoride', 'Linear'], ['beryllium-chloride', 'Linear'], ['hydrogen-cyanide', 'Linear'],
    ['phosphorus-trichloride', 'Trigonal pyramidal'], ['sulfur-trioxide', 'Trigonal planar'], ['carbon-tetrachloride', 'Tetrahedral'],
  ])('%s is %s', (id, s) => expect(shape(id)).toBe(s))

  it('water angle ≈ 104.5°, methane ≈ 109.5°', () => {
    const w = centers(mol('water'))[0].angles[0].deg
    expect(Math.abs(w - 104.5)).toBeLessThan(3)
    expect(Math.abs(centers(mol('methane'))[0].angles[0].deg - 109.5)).toBeLessThan(0.5)
  })

  it('lone pairs follow Lewis rules', () => {
    const w = mol('water'), lp = lonePairs(w)
    expect(lp[w.atoms.findIndex((a) => a.el === 'O')]).toBe(2)
    const x = mol('xenon-tetrafluoride')
    expect(lonePairs(x)[0]).toBe(2)
  })
})

describe('polarity', () => {
  it.each([
    ['water', true], ['ammonia', true], ['carbon-dioxide', false], ['methane', false], ['benzene', false],
    ['boron-trifluoride', false], ['carbon-tetrachloride', false], ['chloroform', true], ['ozone', true],
    ['sulfur-hexafluoride', false], ['xenon-tetrafluoride', false], ['hydrogen-chloride', true], ['ethanol', true],
  ])('%s polar=%s', (id, p) => expect(dipole(mol(id)).polar).toBe(p))
})

it('molar mass of water ≈ 18.015', () => {
  expect(molarMass(mol('water'))).toBeCloseTo(18.015, 2)
})

it('principal-axes alignment is rigid and puts planar molecules in the xy plane', () => {
  for (const id of ['water', 'benzene', 'ammonia', 'caffeine']) {
    const m = mol(id)
    const r = { ...m, atoms: centered(m).atoms }
    expect(centers(r)[0].angles[0].deg).toBeCloseTo(centers(m)[0].angles[0].deg, 6)
  }
  const b = centered(mol('benzene')).atoms
  for (const a of b) expect(Math.abs(a.z)).toBeLessThan(0.01)
})
