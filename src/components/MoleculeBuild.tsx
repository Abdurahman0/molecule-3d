import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Billboard, Text } from '@react-three/drei'
import * as THREE from 'three'
import { buildOrder, centered, dipole, lonePairs, neighbors, type Molecule } from '../lib/chem'
import { cpkColor, elementBySymbol } from '../lib/elements'
import { modelInfo } from '../lib/view'
import { AtomSprings } from '../lib/physics'
import type { Clock } from './Scene'

export const FONT = `${import.meta.env.BASE_URL}fonts/NotoSans-Bold.ttf`

const clamp01 = (t: number) => Math.max(0, Math.min(1, t))
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
const easeOutBack = (t: number) => {
  const c = 1.70158
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2)
}

export const atomRadius3D = (el: string) => {
  const cov = elementBySymbol(el)?.covalentPm ?? 120
  return 0.14 + cov / 520
}

export function moleculeTimeline(mol: Molecule) {
  const n = mol.atoms.length
  const step = Math.max(0.09, Math.min(0.45, 3 / n))
  const flight = 0.7
  return { step, flight, bondGrow: 0.35, end: (n - 1) * step + flight + 0.5 }
}

interface Props {
  molecule: Molecule
  clock: Clock
  showLabels: boolean
  showDipole: boolean
}

export function MoleculeBuild({ molecule, clock, showLabels, showDipole }: Props) {
  const { atoms } = useMemo(() => centered(molecule), [molecule])
  const tl = useMemo(() => moleculeTimeline(molecule), [molecule])
  const order = useMemo(() => buildOrder(molecule), [molecule])
  const arrival = useMemo(() => {
    const t = new Array(atoms.length).fill(0)
    order.forEach((idx, k) => (t[idx] = k * tl.step))
    return t
  }, [order, atoms, tl])
  const from = useMemo(
    () =>
      atoms.map((a, i) => {
        const dir = new THREE.Vector3(a.x, a.y, a.z)
        if (dir.lengthSq() < 1e-4) dir.set(Math.sin(i * 2.4), Math.cos(i * 1.7), 0.5)
        return dir.normalize().multiplyScalar(10).add(new THREE.Vector3(0, 3, 0))
      }),
    [atoms],
  )
  const nb = useMemo(() => neighbors(molecule), [molecule])
  // dipole computed in the same (centred + principal-axes) frame as the rendered atoms
  const dip = useMemo(() => dipole({ ...molecule, atoms }), [molecule, atoms])
  const radius = useMemo(() => Math.max(0.6, ...atoms.map((a) => Math.hypot(a.x, a.y, a.z) + atomRadius3D(a.el))), [atoms])

  // bond cylinders (split in two halves for CPK colouring; double/triple bonds offset)
  const bonds = useMemo(() => {
    const list: { a: number; b: number; offset: THREE.Vector3; r: number }[] = []
    for (const [a, b, order] of molecule.bonds) {
      const A = new THREE.Vector3(atoms[a].x, atoms[a].y, atoms[a].z)
      const B = new THREE.Vector3(atoms[b].x, atoms[b].y, atoms[b].z)
      const axis = B.clone().sub(A).normalize()
      // offset direction: in the plane of a neighbouring atom when possible (keeps π bonds planar)
      let ref: THREE.Vector3 | null = null
      const other = [...nb[a].filter((n) => n.idx !== b).map((n) => n.idx), ...nb[b].filter((n) => n.idx !== a).map((n) => n.idx)]
      if (other.length) {
        const o = atoms[other[0]]
        ref = new THREE.Vector3(o.x, o.y, o.z).sub(A)
      }
      if (!ref || ref.clone().cross(axis).lengthSq() < 1e-4) ref = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
      const perp = ref.sub(axis.clone().multiplyScalar(ref.dot(axis))).normalize()
      const gap = 0.13
      const offs = order >= 3 ? [-gap * 1.2, 0, gap * 1.2] : order === 2 ? [-gap, gap] : [0]
      const r = order >= 2 ? 0.045 : 0.075
      for (const o of offs) list.push({ a, b, offset: perp.clone().multiplyScalar(o), r })
    }
    return list
  }, [molecule, atoms, nb])

  // hand interaction: one collider per atom + per-atom springs (visual wobble / bond stretch only)
  const springs = useMemo(() => new AtomSprings(atoms.length, nb.map((l) => l.map((n) => n.idx))), [atoms, nb])
  useEffect(() => {
    const lp = lonePairs(molecule)
    modelInfo.colliders = atoms.map((a, i) => {
      const e = elementBySymbol(a.el)
      const nbs = nb[i].length
      return {
        pos: new THREE.Vector3(a.x, a.y, a.z), r: atomRadius3D(a.el) * 1.15, i, el: a.el,
        info: `${e?.name ?? a.el} (${a.el}) · ${nbs} bond${nbs === 1 ? '' : 's'}${lp[i] ? ` · ${lp[i]} lone pair${lp[i] > 1 ? 's' : ''}` : ''}${a.charge ? ` · charge ${a.charge > 0 ? '+' : ''}${a.charge}` : ''}`,
      }
    })
    modelInfo.springs = springs
    return () => {
      if (modelInfo.springs === springs) {
        modelInfo.springs = null
        modelInfo.colliders = []
      }
    }
  }, [atoms, nb, molecule, springs])

  const atomRefs = useRef<(THREE.Group | null)[]>([])
  const bondRefs = useRef<(THREE.Group | null)[]>([])
  const dipoleRef = useRef<THREE.Group>(null)
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), [])

  const _A = useMemo(() => new THREE.Vector3(), [])
  const _B = useMemo(() => new THREE.Vector3(), [])
  useFrame((_, dt) => {
    const t = clock.t
    springs.step(Math.min(dt, 0.05))
    const off = springs.offsets
    atoms.forEach((a, i) => {
      const g = atomRefs.current[i]
      if (!g) return
      const k = clamp01((t - arrival[i]) / tl.flight)
      g.visible = k > 0
      g.position.copy(from[i]).lerp(_A.set(a.x, a.y, a.z), easeOut(k))
      if (k >= 1) g.position.add(off[i])
      g.scale.setScalar(0.3 + 0.7 * easeOutBack(k))
    })
    bonds.forEach((bd, i) => {
      const g = bondRefs.current[i]
      if (!g) return
      const tb = Math.max(arrival[bd.a], arrival[bd.b]) + tl.flight * 0.85
      const k = easeOut(clamp01((t - tb) / tl.bondGrow))
      g.visible = k > 0
      const A = _A.set(atoms[bd.a].x, atoms[bd.a].y, atoms[bd.a].z).add(bd.offset).add(off[bd.a])
      const B = _B.set(atoms[bd.b].x, atoms[bd.b].y, atoms[bd.b].z).add(bd.offset).add(off[bd.b])
      const dir = B.clone().sub(A)
      const len = dir.length()
      g.position.copy(A)
      g.quaternion.setFromUnitVectors(up, dir.normalize())
      g.scale.set(1, len * k, 1)
    })
    if (dipoleRef.current) {
      const k = easeOut(clamp01((t - tl.end + 0.2) / 0.6))
      dipoleRef.current.visible = k > 0
      dipoleRef.current.scale.setScalar(k)
    }
  })

  const dipLen = Math.max(0.9, radius * (0.8 + 0.5 * Math.min(1, dip.magnitude / 2)))
  const dipQuat = useMemo(() => new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(...dip.dir)), [dip, up])
  const dipOffset = useMemo(() => {
    // place the arrow beside the molecule, perpendicular to its direction
    const d = new THREE.Vector3(...dip.dir)
    const side = new THREE.Vector3(0, 0, 1).cross(d)
    if (side.lengthSq() < 1e-3) side.set(1, 0, 0)
    return side.normalize().multiplyScalar(radius + 0.45).sub(d.clone().multiplyScalar(dipLen / 2))
  }, [dip, radius, dipLen])

  return (
    <group>
      {atoms.map((a, i) => {
        const r = atomRadius3D(a.el)
        const col = cpkColor(a.el)
        return (
          <group key={`${molecule.id}-a${i}`} ref={(el) => void (atomRefs.current[i] = el)} visible={false}>
            <mesh castShadow receiveShadow>
              <sphereGeometry args={[r, 40, 40]} />
              <meshPhysicalMaterial color={col} roughness={0.25} metalness={0.05} clearcoat={0.8} clearcoatRoughness={0.2}
                emissive={col} emissiveIntensity={0.12} />
            </mesh>
            {showLabels && (
              <Billboard position={[0, 0, 0]}>
                <Text font={FONT} position={[0, 0, r + 0.02]} fontSize={Math.max(0.16, r * 0.62)} color={a.el === 'H' || a.el === 'F' ? '#0b1020' : '#ffffff'}
                  outlineWidth={a.el === 'H' || a.el === 'F' ? 0 : 0.012} outlineColor="#000000" anchorX="center" anchorY="middle">
                  {a.el}
                </Text>
              </Billboard>
            )}
          </group>
        )
      })}
      {bonds.map((bd, i) => (
        <group key={`${molecule.id}-b${i}`} ref={(el) => void (bondRefs.current[i] = el)} visible={false}>
          <mesh position={[0, 0.25, 0]}>
            <cylinderGeometry args={[bd.r, bd.r, 0.5, 14]} />
            <meshStandardMaterial color={cpkColor(atoms[bd.a].el)} roughness={0.4} />
          </mesh>
          <mesh position={[0, 0.75, 0]}>
            <cylinderGeometry args={[bd.r, bd.r, 0.5, 14]} />
            <meshStandardMaterial color={cpkColor(atoms[bd.b].el)} roughness={0.4} />
          </mesh>
        </group>
      ))}
      {showDipole && dip.polar && (
        <group ref={dipoleRef} position={dipOffset} visible={false}>
          <group quaternion={dipQuat}>
            <mesh position={[0, dipLen / 2 - 0.12, 0]}>
              <cylinderGeometry args={[0.035, 0.035, dipLen - 0.24, 12]} />
              <meshBasicMaterial color="#facc15" toneMapped={false} />
            </mesh>
            <mesh position={[0, dipLen - 0.12, 0]}>
              <coneGeometry args={[0.11, 0.26, 20]} />
              <meshBasicMaterial color="#facc15" toneMapped={false} />
            </mesh>
            {/* the "+" cross at the tail (δ+ end) */}
            <mesh position={[0, 0.12, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.03, 0.03, 0.26, 10]} />
              <meshBasicMaterial color="#facc15" toneMapped={false} />
            </mesh>
            <Billboard position={[0, dipLen + 0.25, 0]}>
              <Text font={FONT} fontSize={0.22} color="#facc15" anchorX="center">δ−</Text>
            </Billboard>
            <Billboard position={[0, -0.22, 0]}>
              <Text font={FONT} fontSize={0.22} color="#facc15" anchorX="center">δ+</Text>
            </Billboard>
          </group>
        </group>
      )}
    </group>
  )
}

export function moleculeRadius(mol: Molecule) {
  const { atoms } = centered(mol)
  return Math.max(0.6, ...atoms.map((a) => Math.hypot(a.x, a.y, a.z) + atomRadius3D(a.el)))
}
