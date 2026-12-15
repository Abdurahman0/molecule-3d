import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { massNumber, type Element } from '../lib/elements'
import { modelInfo } from '../lib/view'
import type { Clock } from './Scene'

const NUCLEON_R = 0.16
const ELECTRON_R = 0.11

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
}
const easeOutBack = (t: number) => {
  const c = 1.70158
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2)
}
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
const clamp01 = (t: number) => Math.max(0, Math.min(1, t))

/** Timeline for building an atom (seconds). */
export function atomTimeline(el: Element) {
  const A = massNumber(el)
  const nucleonStep = Math.min(0.12, 1.6 / A)
  const nucleusEnd = A * nucleonStep + 0.4
  const eStep = Math.max(0.05, Math.min(0.32, 4.5 / el.z))
  const flight = 0.6
  return { A, nucleonStep, nucleusEnd, eStep, flight, end: nucleusEnd + el.z * eStep + flight }
}

export function AtomBuild({ element, clock }: { element: Element; clock: Clock }) {
  const tl = useMemo(() => atomTimeline(element), [element])
  const protonsRef = useRef<THREE.InstancedMesh>(null)
  const neutronsRef = useRef<THREE.InstancedMesh>(null)
  const electronsRef = useRef<THREE.InstancedMesh>(null)
  const shellGroup = useRef<THREE.Group>(null)

  // nucleus packing: golden-spiral points inside a ball, protons/neutrons shuffled
  const nucleons = useMemo(() => {
    const A = tl.A
    const R = NUCLEON_R * 1.25 * Math.cbrt(A)
    const rand = rng(element.z * 7919)
    const kinds: string[] = Array.from({ length: A }, (_, i) => (i < element.z ? 'p' : 'n'))
    for (let i = A - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[kinds[i], kinds[j]] = [kinds[j], kinds[i]]
    }
    const golden = Math.PI * (3 - Math.sqrt(5))
    return kinds.map((kind, i) => {
      const r = A === 1 ? 0 : R * Math.cbrt((i + 0.5) / A)
      const y = 1 - (2 * (i + 0.5)) / A
      const rr = Math.sqrt(1 - y * y)
      const th = golden * i
      const pos = new THREE.Vector3(Math.cos(th) * rr, y, Math.sin(th) * rr).multiplyScalar(r)
      const from = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(9)
      return { kind, pos, from, t0: i * tl.nucleonStep }
    })
  }, [element, tl])

  const nucleusR = NUCLEON_R * 1.25 * Math.cbrt(tl.A) + NUCLEON_R
  const shells = useMemo(() => {
    const rand = rng(element.z * 31)
    return element.shells.map((count, s) => ({
      count,
      radius: nucleusR + 0.75 + s * 0.62,
      tilt: new THREE.Euler(1.1 + (rand() - 0.5) * 0.8, (rand() - 0.5) * 0.8, (rand() - 0.5) * 0.6),
      speed: 1.25 / (1 + s * 0.45),
    }))
  }, [element, nucleusR])

  const electrons = useMemo(() => {
    const rand = rng(element.z * 101)
    const list: { shell: number; slot: number; t0: number; from: THREE.Vector3 }[] = []
    let k = 0
    shells.forEach((sh, s) => {
      for (let i = 0; i < sh.count; i++)
        list.push({
          shell: s, slot: i, t0: tl.nucleusEnd + k++ * tl.eStep,
          from: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(14),
        })
    })
    return list
  }, [shells, tl, element])

  // hand interaction: the whole atom is one round collider
  useEffect(() => {
    const r = atomRadius(element)
    modelInfo.colliders = [{ pos: new THREE.Vector3(), r, i: -1, el: element.symbol,
      info: `${element.name} (${element.symbol}) · Z = ${element.z} · ${element.shells.join('-')} electrons` }]
    modelInfo.springs = null
    return () => {
      modelInfo.colliders = []
    }
  }, [element])

  const pCount = nucleons.filter((n) => n.kind === 'p').length
  const nCount = nucleons.length - pCount
  const tmp = useMemo(() => new THREE.Object3D(), [])
  const v = useMemo(() => new THREE.Vector3(), [])
  const q = useMemo(() => new THREE.Quaternion(), [])

  useFrame(() => {
    const t = clock.t
    let pi = 0, ni = 0
    for (const n of nucleons) {
      const k = clamp01((t - n.t0) / 0.45)
      v.copy(n.from).lerp(n.pos, easeOut(k))
      tmp.position.copy(v)
      tmp.scale.setScalar(k <= 0 ? 0 : 0.4 + 0.6 * easeOutBack(k))
      tmp.updateMatrix()
      if (n.kind === 'p') protonsRef.current?.setMatrixAt(pi++, tmp.matrix)
      else neutronsRef.current?.setMatrixAt(ni++, tmp.matrix)
    }
    if (protonsRef.current) protonsRef.current.instanceMatrix.needsUpdate = true
    if (neutronsRef.current) neutronsRef.current.instanceMatrix.needsUpdate = true

    electrons.forEach((e, i) => {
      const sh = shells[e.shell]
      const ang = (e.slot / sh.count) * Math.PI * 2 + t * sh.speed
      q.setFromEuler(sh.tilt)
      // torus geometry lies in the XY plane, so orbits do too
      const orbit = new THREE.Vector3(Math.cos(ang) * sh.radius, Math.sin(ang) * sh.radius, 0).applyQuaternion(q)
      const k = clamp01((t - e.t0) / tl.flight)
      v.copy(e.from).lerp(orbit, easeOut(k))
      tmp.position.copy(v)
      tmp.scale.setScalar(k <= 0 ? 0 : 1)
      tmp.updateMatrix()
      electronsRef.current?.setMatrixAt(i, tmp.matrix)
    })
    if (electronsRef.current) electronsRef.current.instanceMatrix.needsUpdate = true

    // shells fade in as their first electron arrives
    shellGroup.current?.children.forEach((ring, s) => {
      const first = electrons.find((e) => e.shell === s)
      const k = first ? clamp01((t - first.t0) / 0.5) : 0
      const m = (ring as THREE.Mesh).material as THREE.MeshBasicMaterial
      m.opacity = 0.35 * k
      ring.visible = k > 0
    })
  })

  return (
    <group>
      <instancedMesh key={`p${element.z}`} frustumCulled={false} ref={protonsRef} args={[undefined, undefined, Math.max(1, pCount)]}>
        <sphereGeometry args={[NUCLEON_R, 20, 20]} />
        <meshStandardMaterial color="#ff4d5e" emissive="#ff2040" emissiveIntensity={0.35} roughness={0.35} metalness={0.1} />
      </instancedMesh>
      <instancedMesh key={`n${element.z}`} frustumCulled={false} ref={neutronsRef} args={[undefined, undefined, Math.max(1, nCount)]} visible={nCount > 0}>
        <sphereGeometry args={[NUCLEON_R, 20, 20]} />
        <meshStandardMaterial color="#9aa6b8" emissive="#3b4a66" emissiveIntensity={0.25} roughness={0.4} metalness={0.15} />
      </instancedMesh>
      <group ref={shellGroup}>
        {shells.map((sh, s) => (
          <mesh key={s} rotation={sh.tilt}>
            <torusGeometry args={[sh.radius, 0.012, 8, 160]} />
            <meshBasicMaterial color="#5eead4" transparent opacity={0} toneMapped={false} />
          </mesh>
        ))}
      </group>
      <instancedMesh key={`e${element.z}`} frustumCulled={false} ref={electronsRef} args={[undefined, undefined, Math.max(1, electrons.length)]}>
        <sphereGeometry args={[ELECTRON_R, 16, 16]} />
        <meshStandardMaterial color="#7dd3fc" emissive="#38bdf8" emissiveIntensity={2.2} toneMapped={false} />
      </instancedMesh>
      <pointLight intensity={4} distance={3} color="#ff6b81" />
    </group>
  )
}

/** Overall radius of the built atom (for camera framing). */
export function atomRadius(el: Element) {
  const A = massNumber(el)
  const nucleusR = NUCLEON_R * 1.25 * Math.cbrt(A) + NUCLEON_R
  return nucleusR + 0.75 + (el.shells.length - 1) * 0.62
}
