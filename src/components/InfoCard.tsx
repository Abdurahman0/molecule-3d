import { useMemo } from 'react'
import { categoryColor, groupLabel, massNumber, type Element } from '../lib/elements'
import { centers, dipole, molarMass, moleculeShape, pretty, type Molecule } from '../lib/chem'
import { Lewis } from './Lewis'

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="row">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  )
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** "1s2 2s2 2p6" → 1s² 2s² 2p⁶ */
function sup(config: string) {
  const map = '⁰¹²³⁴⁵⁶⁷⁸⁹'
  return config.replace(/([spdf])(\d+)/g, (_, o, n: string) => o + n.split('').map((d) => map[+d]).join(''))
}

export function ElementCard({ element }: { element: Element }) {
  const A = massNumber(element)
  return (
    <div className="card">
      <div className="card-head">
        <div className="tile" style={{ borderColor: categoryColor(element.category), boxShadow: `0 0 24px ${categoryColor(element.category)}55` }}>
          <span className="tile-z">{element.z}</span>
          <span className="tile-sym">{element.symbol}</span>
          <span className="tile-mass">{element.mass.toFixed(3)}</span>
        </div>
        <div>
          <h2>{element.name}</h2>
          <span className="pill" style={{ background: categoryColor(element.category) + '26', color: categoryColor(element.category) }}>
            {cap(element.category)}
          </span>
        </div>
      </div>
      <Row k="Atomic number" v={element.z} />
      <Row k="Atomic mass" v={`${element.mass} u`} />
      <Row k="Group / Period" v={`${groupLabel(element)} / ${element.period}`} />
      <Row k="Block" v={`${element.block}-block`} />
      <Row k="Nucleus" v={<><b className="c-p">{element.z} p⁺</b> + <b className="c-n">{A - element.z} n⁰</b> <small>(≈ most common isotope)</small></>} />
      <Row k="Electrons per shell" v={element.shells.join(', ')} />
      <Row k="Configuration" v={<span className="mono">{sup(element.configShort)}</span>} />
      {element.configShort !== element.config && <Row k="Full" v={<span className="mono small">{sup(element.config)}</span>} />}
      {element.en != null && <Row k="Electronegativity" v={element.en} />}
      {element.phase && <Row k="Phase (STP)" v={element.phase} />}
    </div>
  )
}

export function MoleculeCard({ molecule }: { molecule: Molecule }) {
  const cs = useMemo(() => centers(molecule), [molecule])
  const dip = useMemo(() => dipole(molecule), [molecule])
  const shape = moleculeShape(molecule, cs)
  const mm = molarMass(molecule)
  // identical centres (e.g. the six carbons of benzene) are shown once with a count
  const groups = useMemo(() => {
    const m = new Map<string, { c: (typeof cs)[number]; n: number }>()
    for (const c of cs) {
      const key = `${c.el}|${c.axe}|${c.angles.map((a) => a.label + Math.round(a.deg / 2)).sort().join(',')}`
      const g = m.get(key)
      if (g) g.n++
      else m.set(key, { c, n: 1 })
    }
    return [...m.values()]
  }, [cs])
  const main = groups.slice(0, 4)
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>{molecule.name}</h2>
          <span className="formula">{pretty(molecule.formula)}</span>
        </div>
      </div>
      <Row k="Molar mass" v={`${mm.toFixed(2)} g/mol`} />
      <Row k="Shape (VSEPR)" v={<b className="accent">{shape}</b>} />
      {main.map(({ c, n }) => (
        <div className="center" key={c.idx}>
          <div className="center-head">
            <b>{c.el}</b> center{n > 1 && <span className="muted"> ×{n}</span>} · {c.axe} · {c.hybrid} · {c.shape}
          </div>
          <div className="angles">
            {c.angles.map((a, i) => (
              <span key={i} className="angle">
                {a.label} <b>{a.deg.toFixed(1)}°</b>
              </span>
            ))}
          </div>
        </div>
      ))}
      {groups.length > main.length && <div className="muted small">+ {groups.length - main.length} more kinds of centers</div>}
      <Row k="Polarity" v={dip.polar ? <b className="polar">Polar — dipole arrow shown</b> : <b className="nonpolar">Non-polar</b>} />
      {dip.note && <div className="muted small">{dip.note}</div>}
      <div className="lewis-wrap">
        <div className="label">Lewis structure</div>
        <Lewis molecule={molecule} />
      </div>
      <div className="muted small">
        {molecule.source === 'pubchem' ? (
          <>3D geometry: PubChem conformer{molecule.cid && <> (CID <a href={`https://pubchem.ncbi.nlm.nih.gov/compound/${molecule.cid}`} target="_blank" rel="noreferrer">{molecule.cid}</a>)</>}. Angles measured from the model.</>
        ) : (
          <>3D geometry: ideal VSEPR directions with experimental bond lengths.</>
        )}
      </div>
    </div>
  )
}
