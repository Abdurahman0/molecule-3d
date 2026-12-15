import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, Sparkles } from '@react-three/drei'
import { Bloom, EffectComposer, SMAA, Vignette } from '@react-three/postprocessing'
import * as THREE from 'three'
import { AtomBuild, atomRadius, atomTimeline } from './AtomBuild'
import { MoleculeBuild, moleculeRadius, moleculeTimeline } from './MoleculeBuild'
import type { Element } from '../lib/elements'
import type { Molecule } from '../lib/chem'
import { modelInfo, view } from '../lib/view'
import { VirtualHands, type HandSceneState, type HandStyle } from './VirtualHands'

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
  onTogglePause: () => void
  onResetView: () => void
  onRebuild: () => void
  onHandState: (s: HandSceneState) => void
  handStyle: HandStyle
}

/** Fresnel rim glow shell used to highlight the model when a virtual hand touches / grabs it. */
function rimMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color('#facc15') }, strength: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 color; uniform float strength; varying vec3 vN; varying vec3 vV;
      void main() { float f = pow(1.0 - abs(dot(vN, vV)), 3.2); gl_FragColor = vec4(color * 1.3, f * strength * 0.85); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  })
}

function Model({ subject, buildKey, paused, autoSpin, showLabels, showDipole, onBuildProgress }: Props) {
  const clock = useMemo<Clock>(() => ({ t: 0 }), [])
  const outer = useRef<THREE.Group>(null)
  const spin = useRef<THREE.Group>(null)
  const lastProgress = useRef(-1)
  const baseScale = useRef(1)

  useEffect(() => {
    clock.t = 0
    lastProgress.current = -1
    if (spin.current) spin.current.rotation.set(0, 0, 0)
  }, [subject, buildKey, clock])

  // portrait screens are width-limited: shrink the target size with the aspect ratio
  const aspect = useThree((s) => s.size.width / s.size.height)
  const { fit, end, radius } = useMemo(() => {
    const room = Math.min(1, aspect * 1.15)
    if (!subject) return { fit: 1, end: 1, radius: 1 }
    if (subject.kind === 'element') {
      const r = atomRadius(subject.element)
      return { fit: Math.min(1.5, (3.0 * room) / r), end: atomTimeline(subject.element).end, radius: r }
    }
    const r = moleculeRadius(subject.molecule)
    return { fit: Math.min(2.0, (2.6 * room) / r), end: moleculeTimeline(subject.molecule).end, radius: r }
  }, [subject, aspect])
  const glow = useRef<THREE.Mesh>(null)
  const [glowMat] = useState(() => rimMaterial())
  useEffect(() => () => glowMat.dispose(), [glowMat])

  useFrame((_, dt) => {
    const d = Math.min(dt, 0.25) // keep real time on slow devices, avoid huge jumps after tab switch
    if (!paused) {
      clock.t += d
      if (autoSpin && !modelInfo.handsActive && spin.current && clock.t > end * 0.6) spin.current.rotation.y += d * 0.25
    }
    const p = Math.min(1, clock.t / end)
    if (onBuildProgress && Math.abs(p - lastProgress.current) > 0.01) {
      lastProgress.current = p
      onBuildProgress(p)
    }
    // free flight after a throw / flick / push (inertia, damping, optional float-back)
    modelInfo.body.step(d, view)
    const g = outer.current
    if (g) {
      const k = 1 - Math.pow(0.0015, d) // frame-rate independent smoothing
      const kk = 1 - Math.pow(0.0005, d) // hands need a snappier follow than buttons
      g.quaternion.slerp(view.quat, kk)
      g.position.lerp(view.pan, kk)
      baseScale.current += (fit * view.zoom - baseScale.current) * k
      // grab "squash": a quick springy flatten that settles back (haptic-like feedback)
      modelInfo.squash *= Math.exp(-9 * d)
      const sq = Math.sin(Math.min(1, modelInfo.squash) * Math.PI * 0.5) * 0.12
      g.scale.set(baseScale.current * (1 + sq), baseScale.current * (1 - sq), baseScale.current * (1 + sq))
      modelInfo.center.copy(g.position)
      modelInfo.scale = baseScale.current
      modelInfo.radius = radius * baseScale.current
      modelInfo.root = spin.current
    }
    // hand touch / grab highlight
    const u = glowMat.uniforms
    const want = modelInfo.highlight === 2 ? 1 : modelInfo.highlight === 1 ? 0.55 : 0
    u.strength.value += (want - u.strength.value) * (1 - Math.pow(0.001, d))
    u.color.value.set(modelInfo.highlight === 2 ? '#f472b6' : '#facc15')
    if (glow.current) glow.current.visible = u.strength.value > 0.01
  })

  return (
    <group ref={outer} scale={fit}>
      <mesh ref={glow} material={glowMat} visible={false} scale={radius * 1.12}>
        <sphereGeometry args={[1, 48, 48]} />
      </mesh>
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

/** `?nofx` disables post-processing (debugging / very weak GPUs) */
const NO_FX = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nofx')

export const Scene = memo(function Scene(props: Props) {
  const lowPower = typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches
  return (
    <Canvas
      shadows="soft"
      dpr={[1, lowPower ? 1.5 : 2]}
      camera={{ position: [0, 0, 11], fov: 45, near: 0.1, far: 200 }}
      gl={{ antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }}
      onCreated={({ gl, scene, camera }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.setClearColor('#05070f')
        const w = window as unknown as { __m3d?: Record<string, unknown> }
        if (w.__m3d) Object.assign(w.__m3d, { scene, camera, gl, THREE }) // test hook
      }}
    >
      <fog attach="fog" args={['#05070f', 18, 40]} />
      <ambientLight intensity={0.35} />
      <hemisphereLight args={['#9ecbff', '#1a1030', 0.6]} />
      <directionalLight position={[5, 8, 6]} intensity={2.2} castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004}
        shadow-normalBias={0.02} shadow-radius={6} shadow-camera-left={-9} shadow-camera-right={9} shadow-camera-top={9}
        shadow-camera-bottom={-9} shadow-camera-near={1} shadow-camera-far={30} />
      <directionalLight position={[-6, -3, -4]} intensity={0.8} color="#7c9cff" />
      <pointLight position={[0, 0, 6]} intensity={8} distance={20} color="#a5f3fc" />
      <Sparkles count={lowPower ? 60 : 140} scale={[26, 16, 16]} size={1.6} speed={0.25} opacity={0.35} color="#7dd3fc" />
      <Model {...props} />
      <VirtualHands onTogglePause={props.onTogglePause} onReset={props.onResetView} onRebuild={props.onRebuild} onState={props.onHandState} style={props.handStyle} />
      <OrbitControls makeDefault enablePan enableDamping dampingFactor={0.08} minDistance={3} maxDistance={40} />
      {/* no composer MSAA: MSAA render targets intermittently blacked out the frame (seen on Mesa + SwiftShader); SMAA instead */}
      {!NO_FX && <EffectComposer multisampling={0}>
        <Bloom intensity={0.9} luminanceThreshold={0.55} luminanceSmoothing={0.25} mipmapBlur />
        <Vignette eskil={false} offset={0.25} darkness={0.65} />
        {!lowPower ? <SMAA /> : <></>}
      </EffectComposer>}
    </Canvas>
  )
})
