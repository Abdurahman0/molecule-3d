import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { HAND_BONES, handStore } from '../lib/handStore'
import { clampZoom, modelInfo, view } from '../lib/view'
import { RealisticHands, type RealisticHandsApi } from './RealisticHands'

export type HandStyle = 'realistic' | 'hologram'

export type HandAction = 'none' | 'hover' | 'grab' | 'zoom' | 'palm'
export interface HandSceneState {
  action: HandAction
  /** 0..1 progress of an open-palm hold (pause at ~0.37, reset at 1) */
  palm: number
  /** hands currently shown in the scene */
  hands: number
}

interface Props {
  onTogglePause: () => void
  onReset: () => void
  onState: (s: HandSceneState) => void
  style: HandStyle
}

const MAX_HANDS = 2
const PINCH_ON = 0.32
const PINCH_OFF = 0.48
const PALM_PAUSE = 0.9
const PALM_RESET = 2.4
/** hands float in front of the model: their plane sits at this fraction of the camera→target distance */
const HAND_PLANE = 0.72
/** depth range of the hand plane (fraction of camera→target distance) and the palm size (image units) that maps to HAND_PLANE */
const DEPTH_MIN = 0.55
const DEPTH_MAX = 1.0
const PALM_REF = 0.16

const COLORS = {
  idle: new THREE.Color('#22d3ee'),
  touch: new THREE.Color('#facc15'),
  grab: new THREE.Color('#f472b6'),
}
const TIPS = new Set([4, 8, 12, 16, 20])

interface Slot {
  id: string | null
  joints: THREE.Vector3[]
  shown: boolean
  pinching: boolean
  closed: boolean
  grabbing: boolean
  prevPoint: THREE.Vector3
  prevQuat: THREE.Quaternion
  palmT: number
  palmStart: number
  /** smoothed hand-plane depth (fraction of camera→target distance) */
  depth: number
  lostAt: number
  src: 'pinch' | 'palm'
  palmFired: { pause: boolean; reset: boolean }
  color: THREE.Color
  side: 'left' | 'right'
  glow: number
}

const newSlot = (): Slot => ({
  id: null,
  joints: Array.from({ length: 21 }, () => new THREE.Vector3()),
  shown: false,
  pinching: false,
  closed: false,
  grabbing: false,
  prevPoint: new THREE.Vector3(),
  prevQuat: new THREE.Quaternion(),
  palmT: 0,
  palmStart: 0,
  depth: HAND_PLANE,
  lostAt: 0,
  src: 'palm',
  palmFired: { pause: false, reset: false },
  color: COLORS.idle.clone(),
  side: 'right',
  glow: 0,
})

/** Orientation of the hand from wrist / index MCP / pinky MCP / middle MCP joints. */
function handQuat(j: THREE.Vector3[], out: THREE.Quaternion) {
  const up = j[9].clone().sub(j[0]).normalize()
  const across = j[5].clone().sub(j[17]).normalize()
  const normal = new THREE.Vector3().crossVectors(across, up).normalize()
  across.crossVectors(up, normal).normalize()
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, up, normal))
}

/** Keeps the scene alive if the hand model fails to load (offline, 404, bad file). */
class ModelErrorBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(e: unknown) {
    console.warn('Realistic hand model failed, using hologram hands', e)
    this.props.onError()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

export function VirtualHands({ onTogglePause, onReset, onState, style }: Props) {
  const realApi = useRef<RealisticHandsApi | null>(null)
  // realistic hands are loaded lazily (first time a hand shows up) and fall back to the hologram look
  // while loading or if the model fails to load
  const [wantReal, setWantReal] = useState(false)
  const [realFailed, setRealFailed] = useState(false)
  const realReady = useRef(false)
  const styleRef = useRef(style)
  useEffect(() => {
    styleRef.current = style
  }, [style])
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3 } | null
  const [slots] = useState(() => Array.from({ length: MAX_HANDS }, newSlot))
  const groupRefs = useRef<(THREE.Group | null)[]>([])
  const jointRefs = useRef<(THREE.InstancedMesh | null)[]>([])
  const boneRefs = useRef<(THREE.InstancedMesh | null)[]>([])
  const ringRefs = useRef<(THREE.Mesh | null)[]>([])
  const twoHand = useRef<{ active: boolean; startDist: number; startZoom: number; prevMid: THREE.Vector3; moving: boolean }>({
    active: false, startDist: 1, startZoom: 1, prevMid: new THREE.Vector3(), moving: false,
  })
  const lastState = useRef<HandSceneState>({ action: 'none', palm: 0, hands: 0 })

  const tmp = useMemo(
    () => ({
      o: new THREE.Object3D(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(),
      origin: new THREE.Vector3(), target: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(),
      q: new THREE.Quaternion(), dq: new THREE.Quaternion(), yAxis: new THREE.Vector3(0, 1, 0),
    }),
    [],
  )
  const cb = useRef({ onTogglePause, onReset, onState })
  cb.current = { onTogglePause, onReset, onState }

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    const hands = handStore.hands.slice(0, MAX_HANDS)
    camera.updateMatrixWorld()

    // ---- FIRST-PERSON hands on a camera-facing plane ----
    // The webcam sees the user's palm. Flipping x (mirror) AND depth = a 180° turn about the vertical axis, so the
    // on-screen hand is the user's own hand seen from behind (back of the hand toward the viewer, palm into the scene),
    // with the right hand on the right. Pushing the hand toward the webcam makes it bigger in the image → deeper here.
    const target = controls?.target ?? tmp.target.set(0, 0, 0)
    const Dt = camera.position.distanceTo(target)
    camera.getWorldDirection(tmp.fwd)
    tmp.right.setFromMatrixColumn(camera.matrixWorld, 0)
    tmp.up.setFromMatrixColumn(camera.matrixWorld, 1)
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const va = handStore.videoAspect
    // frame size at unit depth fraction ("contain" the camera frame in the view)
    const S1 = Math.min(2 * Dt * tanH, (2 * Dt * tanH * camera.aspect) / va)
    const toWorld = (p: { x: number; y: number; z: number }, frac: number, out: THREE.Vector3) => {
      const S = S1 * frac
      return out.copy(camera.position).addScaledVector(tmp.fwd, Dt * frac)
        .addScaledVector(tmp.right, (0.5 - p.x) * S * va) // mirror x
        .addScaledVector(tmp.up, (0.5 - p.y) * S)
        .addScaledVector(tmp.fwd, -p.z * S * va) // MediaPipe: negative z = closer to the webcam = deeper into the scene
    }
    // screen-space movement → world movement at the model's depth (independent of the hand's own depth)
    const camDistModel = camera.position.distanceTo(modelInfo.center) || 1
    const ndc = (v: THREE.Vector3) => tmp.b.copy(v).project(camera)

    // assign tracked hands to slots by id (keeps per-hand state stable)
    // a hand missing for a moment (detection dropout) keeps its slot and grab for 150 ms
    const nowMs = performance.now()
    for (const s of slots) {
      if (!s.id) continue
      if (hands.some((h) => h.id === s.id)) s.lostAt = 0
      else if (!s.lostAt) s.lostAt = nowMs
      else if (nowMs - s.lostAt > 150)
        Object.assign(s, { id: null, lostAt: 0, grabbing: false, pinching: false, closed: false, palmT: 0, palmFired: { pause: false, reset: false } })
    }
    for (const h of hands) if (!slots.some((s) => s.id === h.id)) { const free = slots.find((s) => !s.id); if (free) { free.id = h.id; free.shown = false } }

    // screen-space "touch" test against the model's bounding sphere
    const camDist = camera.position.distanceTo(modelInfo.center) || 1
    const projR = modelInfo.radius / (camDist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
    const centerNdc = tmp.b.copy(modelInfo.center).project(camera).clone()
    const touches = (p: THREE.Vector3) => {
      const n = tmp.a.copy(p).project(camera)
      return Math.hypot((n.x - centerNdc.x) * camera.aspect, n.y - centerNdc.y) < projR * 1.15
    }

    let action: HandAction = 'none'
    let palm = 0
    let anyTouch = false
    const active: { slot: Slot; point: THREE.Vector3; quat: THREE.Quaternion }[] = []

    slots.forEach((s, si) => {
      const h = hands.find((x) => x.id === s.id)
      const g = groupRefs.current[si]
      if (!h || !g) {
        if (g && !s.id) g.visible = false
        if (!s.id) realApi.current?.update(si, null, s.side, 0, s.color)
        if (s.grabbing) active.push({ slot: s, point: s.prevPoint.clone(), quat: s.prevQuat.clone() }) // hold still during dropout
        return
      }
      // target joint positions, then extra render-side smoothing (interpolates between 30 fps detections)
      const k = s.shown ? 1 - Math.exp(-dt * 22) : 1
      const palmSize = Math.hypot((h.lm[9].x - h.lm[0].x) * va, h.lm[9].y - h.lm[0].y) || PALM_REF
      const wantDepth = THREE.MathUtils.clamp(HAND_PLANE + 1.4 * (palmSize - PALM_REF), DEPTH_MIN, DEPTH_MAX)
      s.depth = s.shown ? s.depth + (wantDepth - s.depth) * (1 - Math.exp(-dt * 6)) : wantDepth
      // keep the on-screen hand size roughly steady while it moves in depth (it reaches in, rather than ballooning)
      const shrink = THREE.MathUtils.clamp(Math.pow(PALM_REF / palmSize, 0.6), 0.6, 1.4)
      const wrist = toWorld(h.lm[0], s.depth, tmp.c)
      const Sh = S1 * s.depth * shrink // world size of the camera frame for this hand (hologram joint sizes)
      h.lm.forEach((p, j) => s.joints[j].lerp(toWorld(p, s.depth, tmp.a).sub(wrist).multiplyScalar(shrink).add(wrist), k))
      s.shown = true
      s.side = h.side ?? 'right'
      if (!wantReal && styleRef.current === 'realistic') setWantReal(true)
      const holo = styleRef.current === 'hologram' || realFailed || !realReady.current
      g.visible = holo

      // gesture state with hysteresis
      if (!s.pinching && h.pinch < PINCH_ON) s.pinching = true
      else if (s.pinching && h.pinch > PINCH_OFF) s.pinching = false
      const wasClosed = s.closed
      s.closed = s.pinching || h.gesture === 'fist'
      const point = s.pinching ? s.joints[4].clone().add(s.joints[8]).multiplyScalar(0.5) : s.joints[9].clone()
      const src = s.pinching ? 'pinch' : 'palm'
      if (src !== s.src) {
        // grab point switched (pinch ↔ fist): re-anchor so the model doesn't jump
        s.src = src
        s.prevPoint.copy(point)
        handQuat(s.joints, s.prevQuat)
      }
      const touching = touches(point)
      if (touching) anyTouch = true
      // grab only when the hand closes while touching; open hand (palm) releases
      if (s.closed && !wasClosed && touching) {
        s.grabbing = true
        s.prevPoint.copy(point)
        handQuat(s.joints, s.prevQuat)
      }
      if (!s.closed || h.gesture === 'palm') s.grabbing = false
      if (s.pinching || s.grabbing) active.push({ slot: s, point, quat: handQuat(s.joints, new THREE.Quaternion()) })

      // open palm hold → pause (short) / reset (long)
      if (h.gesture === 'palm' && !s.grabbing) {
        // wall-clock time, so slow frame rates don't stretch the hold
        const now = performance.now() / 1000
        if (!s.palmT) s.palmStart = now
        s.palmT = Math.max(1e-3, now - s.palmStart)
        if (s.palmT > PALM_PAUSE && !s.palmFired.pause) { s.palmFired.pause = true; cb.current.onTogglePause() }
        if (s.palmT > PALM_RESET && !s.palmFired.reset) { s.palmFired.reset = true; cb.current.onReset() }
        palm = Math.max(palm, Math.min(1, s.palmT / PALM_RESET))
      } else {
        s.palmT = 0
        s.palmFired = { pause: false, reset: false }
      }

      // visuals: colour by state
      const want = s.grabbing ? COLORS.grab : touching ? COLORS.touch : COLORS.idle
      s.color.lerp(want, 1 - Math.exp(-dt * 12))
      // realistic hand: glow only as touch / grab feedback
      s.glow += ((s.grabbing ? 1 : touching ? 0.6 : 0) - s.glow) * (1 - Math.exp(-dt * 12))
      realApi.current?.update(si, holo ? null : s.joints, s.side, s.glow, s.grabbing ? COLORS.grab : COLORS.touch)
      const jm = holo ? jointRefs.current[si] : null, bm = holo ? boneRefs.current[si] : null
      if (jm) {
        s.joints.forEach((p, j) => {
          tmp.o.position.copy(p)
          tmp.o.quaternion.identity()
          tmp.o.scale.setScalar((TIPS.has(j) ? 1.35 : 1) * (Sh / 10))
          tmp.o.updateMatrix()
          jm.setMatrixAt(j, tmp.o.matrix)
        })
        jm.instanceMatrix.needsUpdate = true
        ;(jm.material as THREE.MeshBasicMaterial).color.copy(s.color)
      }
      if (bm) {
        HAND_BONES.forEach(([a, b], i) => {
          const A = s.joints[a], B = s.joints[b]
          const len = A.distanceTo(B)
          tmp.o.position.copy(A).add(B).multiplyScalar(0.5)
          tmp.o.quaternion.setFromUnitVectors(tmp.yAxis, tmp.a.copy(B).sub(A).normalize())
          tmp.o.scale.set(Sh / 10, len, Sh / 10)
          tmp.o.updateMatrix()
          bm.setMatrixAt(i, tmp.o.matrix)
        })
        bm.instanceMatrix.needsUpdate = true
        ;(bm.material as THREE.MeshBasicMaterial).color.copy(s.color).multiplyScalar(0.8)
      }
      const ring = ringRefs.current[si]
      if (ring) {
        ring.visible = holo && (s.pinching || s.grabbing)
        ring.position.copy(point)
        ring.quaternion.copy(camera.quaternion)
        ring.scale.setScalar((Sh / 10) * (s.grabbing ? 2.6 : 1.8))
        ;(ring.material as THREE.MeshBasicMaterial).color.copy(s.color)
      }
    })

    // ---- apply interactions to the model ----
    // move only in the screen plane (MediaPipe depth is noisy); the model is farther than the hand plane, so scale up
    const panBy = (from: THREE.Vector3, to: THREE.Vector3) => {
      const a = ndc(from).clone(), b = ndc(to)
      view.pan.addScaledVector(tmp.right, (b.x - a.x) * camDistModel * tanH * camera.aspect)
      view.pan.addScaledVector(tmp.up, (b.y - a.y) * camDistModel * tanH)
      if (view.pan.length() > 7) view.pan.setLength(7)
    }
    /** aspect-corrected screen distance between two world points */
    const screenDist = (u: THREE.Vector3, w: THREE.Vector3) => {
      const a = ndc(u).clone(), b = ndc(w)
      return Math.hypot((a.x - b.x) * camera.aspect, a.y - b.y)
    }
    const tw = twoHand.current
    const pinchers = active.filter((a) => a.slot.pinching)
    if (pinchers.length === 2) {
      // two-hand pinch: spread / close = zoom; if either hand grabbed the model, it also follows the midpoint
      const d = screenDist(pinchers[0].point, pinchers[1].point)
      const mid = pinchers[0].point.clone().add(pinchers[1].point).multiplyScalar(0.5)
      if (!tw.active) Object.assign(tw, { active: true, startDist: Math.max(d, 1e-3), startZoom: view.zoom, moving: active.some((a) => a.slot.grabbing) })
      else {
        view.zoom = clampZoom(tw.startZoom * (d / tw.startDist))
        if (tw.moving) panBy(tw.prevMid, mid)
      }
      tw.prevMid.copy(mid)
      action = 'zoom'
      for (const a of active) { a.slot.prevPoint.copy(a.point); a.slot.prevQuat.copy(a.quat) }
    } else {
      tw.active = false
      const grabber = active.find((a) => a.slot.grabbing)
      if (grabber) {
        const s = grabber.slot
        // move with the hand (scaled because the model is farther away than the hand plane)
        panBy(s.prevPoint, grabber.point)
        // rotate with the hand: apply this frame's change in hand orientation
        tmp.dq.copy(grabber.quat).multiply(s.prevQuat.clone().invert())
        if (Number.isFinite(tmp.dq.x + tmp.dq.y + tmp.dq.z + tmp.dq.w)) {
          view.quat.premultiply(tmp.dq).normalize()
          s.prevQuat.copy(grabber.quat)
        }
        s.prevPoint.copy(grabber.point)
        action = 'grab'
      }
    }
    if (action === 'none' && palm > 0) action = 'palm'
    if (action === 'none' && anyTouch) action = 'hover'
    modelInfo.highlight = action === 'grab' || action === 'zoom' ? 2 : anyTouch ? 1 : 0

    const st = lastState.current
    const shown = slots.filter((s) => s.id).length
    if (st.action !== action || st.hands !== shown || Math.abs(st.palm - palm) > 0.05) {
      lastState.current = { action, palm, hands: shown }
      cb.current.onState(lastState.current)
    }
  })

  return (
    <group>
      {style === 'realistic' && (
        wantReal && !realFailed && (
          <ModelErrorBoundary onError={() => setRealFailed(true)}>
            <Suspense fallback={null}>
              <RealisticHands count={MAX_HANDS} apiRef={realApi} onReady={(ok) => (realReady.current = ok)} />
            </Suspense>
          </ModelErrorBoundary>
        )
      )}
      {slots.map((_, i) => (
        <group key={i} ref={(g) => void (groupRefs.current[i] = g)} visible={false} renderOrder={10}>
          <instancedMesh ref={(m) => void (jointRefs.current[i] = m)} args={[undefined, undefined, 21]} frustumCulled={false}>
            <sphereGeometry args={[0.1, 16, 16]} />
            <meshBasicMaterial color="#22d3ee" toneMapped={false} transparent opacity={0.95} />
          </instancedMesh>
          <instancedMesh ref={(m) => void (boneRefs.current[i] = m)} args={[undefined, undefined, HAND_BONES.length]} frustumCulled={false}>
            <cylinderGeometry args={[0.065, 0.065, 1, 10, 1, true]} />
            <meshBasicMaterial color="#22d3ee" toneMapped={false} transparent opacity={0.45} blending={THREE.AdditiveBlending} depthWrite={false} />
          </instancedMesh>
          <mesh ref={(m) => void (ringRefs.current[i] = m)} visible={false}>
            <ringGeometry args={[0.16, 0.2, 40]} />
            <meshBasicMaterial color="#f472b6" toneMapped={false} transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
        </group>
      ))}
    </group>
  )
}
