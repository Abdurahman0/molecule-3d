import { useMemo } from 'react'
import { lonePairs, neighbors, type Molecule } from '../lib/chem'
import { cpkColor } from '../lib/elements'

/** 2D Lewis structure: bonds as lines, lone pairs as dot pairs, formal charges as superscripts. */
export function Lewis({ molecule }: { molecule: Molecule }) {
  const svg = useMemo(() => {
    const atoms = molecule.atoms
    const nb = neighbors(molecule)
    const lp = lonePairs(molecule)
    // scale so the median bond is ~46px
    const lens = molecule.bonds.map(([a, b]) => Math.hypot(atoms[a].x2 - atoms[b].x2, atoms[a].y2 - atoms[b].y2)).sort((x, y) => x - y)
    const med = lens.length ? lens[Math.floor(lens.length / 2)] || 1 : 1
    const S = 46 / med
    const pts = atoms.map((a) => ({ x: a.x2 * S, y: -a.y2 * S }))
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y)
    const pad = 34
    const minX = Math.min(...xs) - pad, minY = Math.min(...ys) - pad
    const w = Math.max(...xs) - minX + pad, h = Math.max(...ys) - minY + pad

    const bondEls: { x1: number; y1: number; x2: number; y2: number }[] = []
    const shrink = 10
    for (const [a, b, order] of molecule.bonds) {
      const A = pts[a], B = pts[b]
      const dx = B.x - A.x, dy = B.y - A.y
      const L = Math.hypot(dx, dy) || 1
      const ux = dx / L, uy = dy / L
      const px = -uy, py = ux
      const offs = order >= 3 ? [-4.5, 0, 4.5] : order === 2 ? [-3, 3] : [0]
      for (const o of offs)
        bondEls.push({
          x1: A.x + ux * shrink + px * o, y1: A.y + uy * shrink + py * o,
          x2: B.x - ux * shrink + px * o, y2: B.y - uy * shrink + py * o,
        })
    }

    // lone pairs: put each pair in the biggest angular gap around the atom
    const dots: { x: number; y: number }[] = []
    atoms.forEach((_, i) => {
      if (!lp[i]) return
      const angles = nb[i].map((n) => Math.atan2(pts[n.idx].y - pts[i].y, pts[n.idx].x - pts[i].x))
      for (let k = 0; k < lp[i]; k++) {
        let best = 0
        if (angles.length === 0) best = (k * Math.PI) / 2
        else {
          const s = [...angles].sort((x, y) => x - y)
          let gap = -1
          for (let j = 0; j < s.length; j++) {
            const a1 = s[j], a2 = j + 1 < s.length ? s[j + 1] : s[0] + Math.PI * 2
            if (a2 - a1 > gap + 1e-6) {
              gap = a2 - a1
              best = a1 + gap / 2
            }
          }
        }
        angles.push(best)
        const r = 15, spread = 4
        const cx = pts[i].x + Math.cos(best) * r, cy = pts[i].y + Math.sin(best) * r
        dots.push({ x: cx - Math.sin(best) * spread, y: cy + Math.cos(best) * spread })
        dots.push({ x: cx + Math.sin(best) * spread, y: cy - Math.cos(best) * spread })
      }
    })
    return { pts, bondEls, dots, vb: `${minX} ${minY} ${w} ${h}`, w, h }
  }, [molecule])

  return (
    <svg className="lewis" viewBox={svg.vb} role="img" aria-label={`Lewis structure of ${molecule.name}`}
      style={{ maxHeight: Math.min(220, Math.max(110, svg.h)) }}>
      {svg.bondEls.map((b, i) => (
        <line key={i} {...b} stroke="#cbd5e1" strokeWidth={1.8} strokeLinecap="round" />
      ))}
      {svg.dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={2.1} fill="#facc15" />
      ))}
      {molecule.atoms.map((a, i) => (
        <g key={i}>
          <text x={svg.pts[i].x} y={svg.pts[i].y} textAnchor="middle" dominantBaseline="central"
            fontSize={a.el.length > 1 ? 15 : 17} fontWeight={700} fill={a.el === 'C' ? '#e2e8f0' : cpkColor(a.el)}>
            {a.el}
          </text>
          {a.charge !== 0 && (
            <text x={svg.pts[i].x + 11} y={svg.pts[i].y - 11} fontSize={11} fontWeight={700} fill="#f472b6" textAnchor="middle">
              {a.charge > 0 ? (a.charge > 1 ? `${a.charge}+` : '+') : a.charge < -1 ? `${-a.charge}−` : '−'}
            </text>
          )}
        </g>
      ))}
    </svg>
  )
}
