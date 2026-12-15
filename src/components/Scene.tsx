import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, Sparkles } from '@react-three/drei'
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing'
import * as THREE from 'three'
import { AtomBuild, atomRadius, atomTimeline } from './AtomBuild'
import { MoleculeBuild, moleculeRadius, moleculeTimeline } from './MoleculeBuild'
import type { Element } from '../lib/elements'
import type { Molecule } from '../lib/chem'
import { view } from '../lib/view'

/** Shared animation clock (seconds since build start). Mutated every frame. */
export interface Clock {
  t: number
}

export type Subject = { kind: 'element'; element: Element } | { kind: 'molecule'; molecule: Molecule }

interface Props {
  subject: Subject | null
  buildKey: number
  paused: boolean
  autoSpin: boolean
  showLabels: boolean
  showDipole: boolean
  onBuildProgress?: (p: number) => void
}

function Model({ subject, buildKey, paused, autoSpin, showLabels, showDipole, onBuildProgress }: Props) {
  const clock = useMemo<Clock>(() => ({ t: 0 }), [])
  const outer = useRef<THREE.Group>(null)
  const spin = useRef<THREE.Group>(null)
  const lastProgress = useRef(-1)

  useEffect(() => {
    clock.t = 0
    lastProgress.current = -1
    if (spin.current) spin.current.rotation.set(0, 0, 0)
  }, [subject, buildKey, clock])

  // portrait screens are width-limited: shrink the target size with the aspect ratio
  const aspect = useThree((s) => s.size.width / s.size.height)
  const { fit, end } = useMemo(() => {
    const room = Math.min(1, aspect * 1.15)
    if (!subject) return { fit: 1, end: 1 }
    if (subject.kind === 'element')
      return { fit: Math.min(1.5, (3.0 * room) / atomRadius(subject.element)), end: atomTimeline(subject.element).end }
    return { fit: Math.min(2.0, (2.6 * room) / moleculeRadius(subject.molecule)), end: moleculeTimeline(subject.molecule).end }
  }, [subject, aspect])

  useFrame((_, dt) => {
    const d = Math.min(dt, 0.25) // keep real time on slow devices, avoid huge jumps after tab switch
    if (!paused) {
      clock.t += d
      if (autoSpin && spin.current && clock.t > end * 0.6) spin.current.rotation.y += d * 0.25
    }
    const p = Math.min(1, clock.t / end)
    if (onBuildProgress && Math.abs(p - lastProgress.current) > 0.01) {
      lastProgress.current = p
      onBuildProgress(p)
    }
    const g = outer.current
    if (g) {
      const k = 1 - Math.pow(0.0015, d) // frame-rate independent smoothing
      g.rotation.x += (view.rotX - g.rotation.x) * k
      g.rotation.y += (view.rotY - g.rotation.y) * k
      g.position.x += (view.panX - g.position.x) * k
      g.position.y += (view.panY - g.position.y) * k
      const s = fit * view.zoom
      g.scale.setScalar(g.scale.x + (s - g.scale.x) * k)
    }
  })

  return (
    <group ref={outer} scale={fit}>
      <group ref={spin}>
        {subject?.kind === 'element' && <AtomBuild key={`${subject.element.z}-${buildKey}`} element={subject.element} clock={clock} />}
        {subject?.kind === 'molecule' && (
          <MoleculeBuild key={`${subject.molecule.id}-${buildKey}`} molecule={subject.molecule} clock={clock}
            showLabels={showLabels} showDipole={showDipole} />
        )}
      </group>
    </group>
  )
}

export function Scene(props: Props) {
  const lowPower = typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches
  return (
    <Canvas
      dpr={[1, lowPower ? 1.5 : 2]}
      camera={{ position: [0, 0, 11], fov: 45, near: 0.1, far: 200 }}
      gl={{ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.setClearColor('#05070f')
      }}
    >
      <fog attach="fog" args={['#05070f', 18, 40]} />
      <ambientLight intensity={0.35} />
      <hemisphereLight args={['#9ecbff', '#1a1030', 0.6]} />
      <directionalLight position={[5, 8, 6]} intensity={2.2} />
      <directionalLight position={[-6, -3, -4]} intensity={0.8} color="#7c9cff" />
      <pointLight position={[0, 0, 6]} intensity={8} distance={20} color="#a5f3fc" />
      <Sparkles count={lowPower ? 60 : 140} scale={[26, 16, 16]} size={1.6} speed={0.25} opacity={0.35} color="#7dd3fc" />
      <Model {...props} />
      <OrbitControls makeDefault enablePan enableDamping dampingFactor={0.08} minDistance={3} maxDistance={40} />
      <EffectComposer multisampling={lowPower ? 0 : 4}>
        <Bloom intensity={0.9} luminanceThreshold={0.55} luminanceSmoothing={0.25} mipmapBlur />
        <Vignette eskil={false} offset={0.25} darkness={0.65} />
      </EffectComposer>
    </Canvas>
  )
}
