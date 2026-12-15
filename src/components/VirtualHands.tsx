import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { HAND_BONES, handStore } from '../lib/handStore'
import { clampZoom, modelInfo, view } from '../lib/view'
import { GripState, TIPS, curl, type GripKind } from '../lib/grip'
import { AngularTracker, VelocityTracker } from '../lib/physics'
import { sfx } from '../lib/sfx'
import { RealisticHands, type RealisticHandsApi } from './RealisticHands'

export type HandStyle = 'realistic' | 'hologram'

export type HandAction = 'none' | 'hover' | 'grab' | 'wheel' | 'zoom' | 'stretch' | 'spin' | 'push' | 'throw' | 'palm'
export interface HandSceneState {
  action: HandAction
  /** 0..1 progress of an open-palm hold (pause at ~0.37, reset at 1) */
  palm: number
  /** hands currently shown in the scene */
  hands: number
  /** atom info shown next to a pinched / pointed-at atom (screen px) */
  tooltip: { text: string; x: number; y: number } | null
}

interface Props {
  onTogglePause: () => void
  onReset: () => void
  onRebuild: () => void
  onState: (s: HandSceneState) => void
  style: HandStyle
}

const MAX_HANDS = 2
const PALM_PAUSE = 0.9
const PALM_RESET = 2.4
/** hands float in front of the model: their plane sits at this fraction of the camera→target distance */
const HAND_PLANE = 0.72
/** depth range of the hand plane (fraction of camera→target distance) and the palm size (image units) that maps to HAND_PLANE */
const DEPTH_MIN = 0.55
const DEPTH_MAX = 1.0
const PALM_REF = 0.16
/** fingertip speed (world units/s) above which a touch pokes / pushes / spins the model */
const POKE_SPEED = 1.2
/**
 * Render order: everything else, then a depth clear, then the hands → hands are always drawn on top.
 * The clear and all hand materials are `transparent` so they sort into three.js's transparent pass AFTER the
 * scene's own transparent objects (labels, glow), which therefore still depth-test against the atoms.
 */
const HAND_ORDER = 1000

const COLORS = {
  idle: new THREE.Color('#22d3ee'),
  touch: new THREE.Color('#facc15'),
  grab: new THREE.Color('#f472b6'),
}
const TIP_IDX: number[] = [TIPS.thumb, TIPS.index, TIPS.middle, TIPS.ring, TIPS.pinky]
const TIP_SET = new Set(TIP_IDX)

interface Slot {
  id: string | null
  joints: THREE.Vector3[]
  shown: boolean
  grip: GripState
  kind: GripKind
  /** holds the whole model */
  grabbing: boolean
  /** pulls a single atom (bond stretch); atom index or -1 */
  pullAtom: number
  prevPoint: THREE.Vector3
  prevQuat: THREE.Quaternion
  vel: VelocityTracker
  ang: AngularTracker
  tipPrev: THREE.Vector3[]
  tipVel: THREE.Vector3[]
  tipContact: number[] // collider index in contact per tip, -1 = none
  palmT: number
  palmStart: number
  depth: number
  lostAt: number
  palmFired: { pause: boolean; reset: boolean }
  color: THREE.Color
  side: 'left' | 'right'
  glow: number
  pointT: number
  /** last landmark array seen (new detections replace it) and time since it changed */
  lastLm: unknown
  sinceFrame: number
  angPrev: THREE.Quaternion
  gripKey: string
  raw: THREE.Vector3[]
}

const newSlot = (): Slot => ({
  id: null,
  joints: Array.from({ length: 21 }, () => new THREE.Vector3()),
  shown: false,
  grip: new GripState(),
  kind: null,
  grabbing: false,
  pullAtom: -1,
  prevPoint: new THREE.Vector3(),
  prevQuat: new THREE.Quaternion(),
  vel: new VelocityTracker(12),
  ang: new AngularTracker(),
  tipPrev: Array.from({ length: 5 }, () => new THREE.Vector3()),
  tipVel: Array.from({ length: 5 }, () => new THREE.Vector3()),
  tipContact: [-1, -1, -1, -1, -1],
  palmT: 0,
  palmStart: 0,
  depth: HAND_PLANE,
  lostAt: 0,
  palmFired: { pause: false, reset: false },
  color: COLORS.idle.clone(),
  side: 'right',
  glow: 0,
  pointT: 0,
  lastLm: null,
  sinceFrame: 0,
  angPrev: new THREE.Quaternion(),
  gripKey: '',
  raw: Array.from({ length: 21 }, () => new THREE.Vector3()),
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

export function VirtualHands({ onTogglePause, onReset, onRebuild, onState, style }: Props) {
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
  const floorRef = useRef<THREE.Group>(null)
  const floorMat = useRef<THREE.MeshBasicMaterial>(null)
  const g = useRef({
    // two-hand state
    wheel: false, zoomPinch: false, startDist: 1, startZoom: 1, prevAngle: 0, prevMid: new THREE.Vector3(),
    holders: 0, tapCool: 0, clapCool: 0, prevPalmDist: 0, floorFlash: 0, floorAlpha: 0, pokeAction: 0,
  })
  const lastState = useRef<HandSceneState>({ action: 'none', palm: 0, hands: 0, tooltip: null })
  const lastTip = useRef(0)
  useEffect(() => {
    const w = window as unknown as { __m3d?: Record<string, unknown> }
    if (w.__m3d) w.__m3d.slots = slots // test hook
  }, [slots])

  const tmp = useMemo(
    () => ({
      o: new THREE.Object3D(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(),
      target: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(),
      q: new THREE.Quaternion(), dq: new THREE.Quaternion(), yAxis: new THREE.Vector3(0, 1, 0),
    }),
    [],
  )
  const cb = useRef({ onTogglePause, onReset, onRebuild, onState })
  cb.current = { onTogglePause, onReset, onRebuild, onState }

  // depth clear between the scene and the hands (see HAND_ORDER)
  const depthClear = useMemo(() => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1e-4, 1e-4), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true }))
    m.renderOrder = HAND_ORDER - 1
    m.frustumCulled = false
    m.onBeforeRender = (renderer) => renderer.clearDepth()
    return m
  }, [])

  useFrame((state, rawDt) => {
    const dt = Math.min(rawDt, 0.1)
    const G = g.current
    const hands = handStore.hands.slice(0, MAX_HANDS)
    camera.updateMatrixWorld()
    depthClear.position.copy(camera.position).addScaledVector(camera.getWorldDirection(tmp.a), 1) // keep it in view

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
    const S1 = Math.min(2 * Dt * tanH, (2 * Dt * tanH * camera.aspect) / va)
    const toWorld = (p: { x: number; y: number; z: number }, frac: number, out: THREE.Vector3) => {
      const S = S1 * frac
      return out.copy(camera.position).addScaledVector(tmp.fwd, Dt * frac)
        .addScaledVector(tmp.right, (0.5 - p.x) * S * va) // mirror x
        .addScaledVector(tmp.up, (0.5 - p.y) * S)
        .addScaledVector(tmp.fwd, -p.z * S * va) // MediaPipe: negative z = closer to the webcam = deeper into the scene
    }
    const camDistModel = camera.position.distanceTo(modelInfo.center) || 1
    const ndc = (v: THREE.Vector3, out = tmp.b) => out.copy(v).project(camera)
    const sx = (n: THREE.Vector3) => n.x * camera.aspect // aspect-corrected screen x

    // ---- colliders in screen space (atoms or the whole atom) ----
    const root = modelInfo.root
    const springs = modelInfo.springs
    const cols = root
      ? modelInfo.colliders.map((c) => {
          const w = root.localToWorld(c.pos.clone().add(c.i >= 0 && springs ? springs.offsets[c.i] ?? new THREE.Vector3() : new THREE.Vector3()))
          const n = ndc(w, new THREE.Vector3())
          const dist = camera.position.distanceTo(w) || 1
          return { c, w, n, r: (c.r * modelInfo.scale) / (dist * tanH) }
        })
      : []
    const centerN = ndc(modelInfo.center, new THREE.Vector3())
    const projR = modelInfo.radius / (camDistModel * tanH)
    const inModel = (p: THREE.Vector3, k = 1.1) => {
      const n = ndc(p)
      return Math.hypot(sx(n) - sx(centerN), n.y - centerN.y) < projR * k
    }
    /** collider under a world point (screen space), or -1 */
    const hit = (p: THREE.Vector3, margin = 1.15) => {
      const n = ndc(p)
      let best = -1, bd = Infinity
      cols.forEach((c, k) => {
        const d = Math.hypot(sx(n) - sx(c.n), n.y - c.n.y) / (c.r || 1e-3)
        if (d < margin && d < bd) { bd = d; best = k }
      })
      return best
    }

    // ---- slot bookkeeping (dropouts keep the slot + grab for 150 ms) ----
    const nowMs = performance.now()
    for (const s of slots) {
      if (!s.id) continue
      if (hands.some((h) => h.id === s.id)) s.lostAt = 0
      else if (!s.lostAt) s.lostAt = nowMs
      else if (nowMs - s.lostAt > 150) {
        if (s.pullAtom >= 0) springs?.pull(s.pullAtom, null)
        Object.assign(s, { id: null, lostAt: 0, grabbing: false, kind: null, pullAtom: -1, palmT: 0, palmFired: { pause: false, reset: false } })
        s.grip.reset()
      }
    }
    for (const h of hands) if (!slots.some((s) => s.id === h.id)) { const free = slots.find((s) => !s.id); if (free) { free.id = h.id; free.shown = false } }

    let palm = 0
    let anyTouch = false
    let action: HandAction = 'none'
    let tooltip = null as HandSceneState['tooltip']
    const holdersBefore = slots.filter((s) => s.grabbing).length
    const toCam = tmp.c.copy(tmp.fwd).negate()

    slots.forEach((s, si) => {
      const h = hands.find((x) => x.id === s.id)
      const grp = groupRefs.current[si]
      if (!h || !grp) {
        if (grp && !s.id) grp.visible = false
        if (!s.id) realApi.current?.update(si, null, s.side, 0, s.color)
        return
      }
      // ---- pose the hand ----
      const k = s.shown ? 1 - Math.exp(-dt * 22) : 1
      const palmSize = Math.hypot((h.lm[9].x - h.lm[0].x) * va, h.lm[9].y - h.lm[0].y) || PALM_REF
      const wantDepth = THREE.MathUtils.clamp(HAND_PLANE + 1.4 * (palmSize - PALM_REF), DEPTH_MIN, DEPTH_MAX)
      s.depth = s.shown ? s.depth + (wantDepth - s.depth) * (1 - Math.exp(-dt * 6)) : wantDepth
      const shrink = THREE.MathUtils.clamp(Math.pow(PALM_REF / palmSize, 0.6), 0.6, 1.4)
      const wrist = toWorld(h.lm[0], s.depth, new THREE.Vector3())
      const Sh = S1 * s.depth * shrink
      // raw (unsmoothed) world joints drive the interaction; the smoothed `joints` are only for drawing
      const raw = h.lm.map((p) => toWorld(p, s.depth, new THREE.Vector3()).sub(wrist).multiplyScalar(shrink).add(wrist))
      raw.forEach((r, j) => s.joints[j].lerp(r, k))
      s.raw = raw
      const firstFrame = !s.shown
      s.shown = true
      s.side = h.side ?? 'right'
      if (!wantReal && styleRef.current === 'realistic') setWantReal(true)
      const holo = styleRef.current === 'hologram' || realFailed || !realReady.current
      grp.visible = holo

      // ---- fingertips: velocity + contact with atom colliders ----
      // landmarks arrive at ~30 Hz while we render at 60 Hz: differentiate only on a NEW detection, with its real dt
      s.sinceFrame += dt
      const newFrame = h.lm !== s.lastLm
      const frameDt = Math.max(s.sinceFrame, 1e-3)
      if (newFrame) {
        s.lastLm = h.lm
        s.sinceFrame = 0
        TIP_IDX.forEach((ti, f) => {
          const p = raw[ti]
          if (!firstFrame) s.tipVel[f].lerp(tmp.a.subVectors(p, s.tipPrev[f]).divideScalar(frameDt), 0.6)
          else s.tipVel[f].set(0, 0, 0)
          s.tipPrev[f].copy(p)
        })
      }
      ;(s as Slot & { newFrame?: boolean; frameDt?: number }).newFrame = newFrame
      ;(s as Slot & { newFrame?: boolean; frameDt?: number }).frameDt = frameDt
      const prevContact = s.tipContact.slice()
      s.tipContact = TIP_IDX.map((ti) => hit(raw[ti]))

      // ---- grip (any two fingers, or whole-hand grasp) ----
      const prevKind = s.kind
      s.kind = s.grip.update(h.lm, va)
      let point: THREE.Vector3
      if (s.kind === 'pair' && s.grip.pair) {
        point = raw[TIPS[s.grip.pair[0]]].clone().add(raw[TIPS[s.grip.pair[1]]]).multiplyScalar(0.5)
      } else {
        // whole hand: the middle of the palm (stable while the fingers close, unlike the fingertips)
        point = raw[9].clone().lerp(raw[0], 0.3)
      }
      // the grip changed while holding (thumb+index → thumb+middle, pinch ↔ whole hand): re-anchor, no jump/fling
      const gripKey = `${s.kind}:${s.grip.pair?.join('-') ?? ''}`
      if ((s.grabbing || s.pullAtom >= 0) && s.kind && prevKind && gripKey !== s.gripKey && !s.grip.pending) {
        s.prevPoint.copy(point)
        s.vel.reset(point)
        handQuat(raw, s.prevQuat)
        s.angPrev.copy(s.prevQuat)
      }
      if (s.kind) s.gripKey = gripKey
      // during the release grace period the fingers are already opening: hold the grip point still (no jump/fling)
      if (s.grip.pending && (s.grabbing || s.pullAtom >= 0)) point = s.prevPoint.clone()
      const pairTips = s.kind === 'pair' && s.grip.pair ? s.grip.pair.map((f) => TIP_IDX.indexOf(TIPS[f])) : [0, 1, 2, 3, 4]
      const contactCol = pairTips.map((f) => s.tipContact[f]).find((c) => c >= 0) ?? hit(point, 1.0)
      const touching = inModel(point) || s.tipContact.some((c) => c >= 0)
      if (touching) anyTouch = true

      if (s.kind && !prevKind && touching) {
        // a second hand pinching ONE atom while the other hand holds the molecule → pull that atom (bond stretch)
        const other = slots.find((o) => o !== s && o.grabbing)
        const atom = contactCol >= 0 ? cols[contactCol].c.i : -1
        if (other && s.kind === 'pair' && atom >= 0 && springs) {
          s.pullAtom = atom
        } else {
          s.grabbing = true
          modelInfo.squash = 1
          sfx.grab()
        }
        s.prevPoint.copy(point)
        handQuat(raw, s.prevQuat)
        s.vel.reset(point)
        s.ang.reset()
        s.angPrev.copy(s.prevQuat)
      }
      if (!s.kind) {
        if (s.grabbing) {
          s.grabbing = false
          // release: keep the hand's momentum (throw / flick) unless only another hand still holds it
          if (!slots.some((o) => o !== s && o.grabbing)) {
            const v = s.vel.vel
            const speed = v.length()
            if (speed > 1.2) {
              modelInfo.body.vel.copy(v).projectOnPlane(tmp.fwd).multiplyScalar(camDistModel / (Dt * s.depth))
              sfx.throw()
              G.pokeAction = 0.6
            } else sfx.release()
            modelInfo.body.angVel.copy(s.ang.angVel).clampLength(0, 8)
          } else sfx.release()
        }
        if (s.pullAtom >= 0) {
          springs?.pull(s.pullAtom, null) // it springs back and wobbles
          s.pullAtom = -1
        }
      }

      // ---- atom tooltip: pinching an atom, or pointing at one for a moment ----
      const pointing = curl(h.lm, 8, 5) > 1.55 && curl(h.lm, 12, 9) < 1.3 && curl(h.lm, 16, 13) < 1.3
      const pointCol = pointing ? s.tipContact[1] : -1
      s.pointT = pointCol >= 0 ? s.pointT + dt : 0
      const tipCol = s.kind === 'pair' && contactCol >= 0 ? contactCol : s.pointT > 0.35 ? pointCol : -1
      if (tipCol >= 0 && cols[tipCol]?.c.info) {
        const n = cols[tipCol].n
        tooltip = { text: cols[tipCol].c.info!, x: (n.x * 0.5 + 0.5) * state.size.width, y: (-n.y * 0.5 + 0.5) * state.size.height }
      }

      // ---- open hand: fingertips poke atoms, push the model, spin it with a swipe ----
      if (!s.kind && !modelInfo.body.held) {
        s.tipContact.forEach((c, f) => {
          if (c < 0) return
          const v = s.tipVel[f]
          const speed = v.length()
          if (speed < POKE_SPEED) return
          const col = cols[c]
          const entering = prevContact[f] !== c
          // spin: surface point moving with velocity u → ω = (toCam × u) / R
          const R = Math.max(0.5, modelInfo.radius)
          const w = new THREE.Vector3().crossVectors(toCam, v).divideScalar(R)
          modelInfo.body.angVel.lerp(w.multiplyScalar(1.2), 1 - Math.exp(-dt * 8))
          // push: the part of the motion toward the model's centre
          const inward = modelInfo.center.clone().sub(raw[TIP_IDX[f]]).projectOnPlane(tmp.fwd).normalize()
          const vin = v.dot(inward)
          if (vin > 0) modelInfo.body.vel.addScaledVector(inward, vin * 1.4 * dt * (camDistModel / (Dt * s.depth)))
          if (entering && col.c.i >= 0 && springs && root) {
            // poke: kick that atom (local space) → it wobbles on its bonds
            const local = root.worldToLocal(raw[TIP_IDX[f]].clone().add(v.clone().multiplyScalar(0.05))).sub(root.worldToLocal(raw[TIP_IDX[f]].clone()))
            springs.poke(col.c.i, local.normalize().multiplyScalar(Math.min(4, speed) * 0.9))
            sfx.poke()
          }
          G.pokeAction = 0.4
          action = 'spin'
        })
      }

      // ---- open palm hold → pause (short) / reset (long) ----
      if (h.gesture === 'palm' && !s.grabbing && s.pullAtom < 0) {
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

      // ---- visuals ----
      const contact = touching || s.tipContact.some((c) => c >= 0)
      const want = s.grabbing || s.pullAtom >= 0 ? COLORS.grab : contact ? COLORS.touch : COLORS.idle
      s.color.lerp(want, 1 - Math.exp(-dt * 12))
      s.glow += ((s.grabbing || s.pullAtom >= 0 ? 1 : contact ? 0.6 : 0) - s.glow) * (1 - Math.exp(-dt * 12))
      realApi.current?.update(si, holo ? null : s.joints, s.side, s.glow, s.grabbing || s.pullAtom >= 0 ? COLORS.grab : COLORS.touch)
      const jm = holo ? jointRefs.current[si] : null, bm = holo ? boneRefs.current[si] : null
      if (jm) {
        s.joints.forEach((p, j) => {
          tmp.o.position.copy(p)
          tmp.o.quaternion.identity()
          tmp.o.scale.setScalar((TIP_SET.has(j) ? 1.35 : 1) * (Sh / 10))
          tmp.o.updateMatrix()
          jm.setMatrixAt(j, tmp.o.matrix)
        })
        jm.instanceMatrix.needsUpdate = true
        ;(jm.material as THREE.MeshBasicMaterial).color.copy(s.color)
      }
      if (bm) {
        HAND_BONES.forEach(([a, b], i) => {
          const A = s.joints[a], B = s.joints[b]
          tmp.o.position.copy(A).add(B).multiplyScalar(0.5)
          tmp.o.quaternion.setFromUnitVectors(tmp.yAxis, tmp.a.copy(B).sub(A).normalize())
          tmp.o.scale.set(Sh / 10, A.distanceTo(B), Sh / 10)
          tmp.o.updateMatrix()
          bm.setMatrixAt(i, tmp.o.matrix)
        })
        bm.instanceMatrix.needsUpdate = true
        ;(bm.material as THREE.MeshBasicMaterial).color.copy(s.color).multiplyScalar(0.8)
      }
      const ring = ringRefs.current[si]
      if (ring) {
        ring.visible = holo && !!s.kind
        ring.position.copy(point)
        ring.quaternion.copy(camera.quaternion)
        ring.scale.setScalar((Sh / 10) * (s.grabbing ? 2.6 : 1.8))
        ;(ring.material as THREE.MeshBasicMaterial).color.copy(s.color)
      }
      ;(s as Slot & { point?: THREE.Vector3 }).point = point
    })

    // ---- apply grabs to the model ----
    const pointOf = (s: Slot) => (s as Slot & { point: THREE.Vector3 }).point
    const isNew = (s: Slot) => !!(s as Slot & { newFrame?: boolean }).newFrame
    const fdt = (s: Slot) => (s as Slot & { frameDt?: number }).frameDt ?? dt
    const panScreen = (from: THREE.Vector3, to: THREE.Vector3) => {
      const a = ndc(from, new THREE.Vector3()), b = ndc(to)
      view.pan.addScaledVector(tmp.right, (b.x - a.x) * camDistModel * tanH * camera.aspect)
      view.pan.addScaledVector(tmp.up, (b.y - a.y) * camDistModel * tanH)
      if (view.pan.length() > 7) view.pan.setLength(7)
    }
    const holders = slots.filter((s) => s.id && s.grabbing)
    modelInfo.body.held = holders.length > 0
    if (holders.length > 0) modelInfo.body.stop()
    if (holders.length !== holdersBefore || holders.length !== G.holders) {
      // hand-off / second hand joins / one lets go: re-anchor so nothing jumps
      for (const s of holders) { s.prevPoint.copy(pointOf(s)); handQuat(s.raw, s.prevQuat) }
      G.wheel = false
    }
    G.holders = holders.length

    if (holders.length === 2) {
      // steering wheel: rotate around the view axis with the angle between the hands, spread = scale, midpoint = move
      const [A, B] = holders.map(pointOf)
      const na = ndc(A, new THREE.Vector3()), nb = ndc(B, new THREE.Vector3())
      const ang = Math.atan2(nb.y - na.y, sx(nb) - sx(na))
      const dist = Math.hypot(sx(nb) - sx(na), nb.y - na.y)
      const mid = A.clone().add(B).multiplyScalar(0.5)
      if (!G.wheel) Object.assign(G, { wheel: true, startDist: Math.max(dist, 1e-3), startZoom: view.zoom, prevAngle: ang, prevMid: mid.clone() })
      else {
        let da = ang - G.prevAngle
        if (da > Math.PI) da -= 2 * Math.PI
        if (da < -Math.PI) da += 2 * Math.PI
        view.quat.premultiply(tmp.q.setFromAxisAngle(toCam, da)).normalize()
        view.zoom = clampZoom(G.startZoom * (dist / G.startDist))
        panScreen(G.prevMid, mid)
        G.prevAngle = ang
        G.prevMid.copy(mid)
      }
      for (const s of holders) { if (isNew(s)) s.vel.push(pointOf(s), fdt(s)); s.prevPoint.copy(pointOf(s)); handQuat(s.raw, s.prevQuat) }
      action = 'wheel'
    } else if (holders.length === 1) {
      const s = holders[0], p = pointOf(s)
      panScreen(s.prevPoint, p)
      const q = handQuat(s.raw, new THREE.Quaternion())
      tmp.dq.copy(q).multiply(s.prevQuat.clone().invert())
      if (s.grip.pending) tmp.dq.identity()
      if (Number.isFinite(tmp.dq.x + tmp.dq.y + tmp.dq.z + tmp.dq.w)) {
        view.quat.premultiply(tmp.dq).normalize()
        s.prevQuat.copy(q)
        if (isNew(s) && !s.grip.pending) {
          s.ang.push(tmp.q.copy(q).multiply(s.angPrev.clone().invert()), fdt(s))
          s.angPrev.copy(q)
        }
      }
      if (!s.grip.pending && isNew(s)) s.vel.push(p, fdt(s))
      s.prevPoint.copy(p)
      action = 'grab'
    }

    // two pinches in the air (not on the model) → zoom
    const airPinch = slots.filter((s) => s.id && s.kind === 'pair' && !s.grabbing && s.pullAtom < 0)
    if (!holders.length && airPinch.length === 2) {
      const [A, B] = airPinch.map(pointOf)
      const na = ndc(A, new THREE.Vector3()), nb = ndc(B, new THREE.Vector3())
      const dist = Math.hypot(sx(nb) - sx(na), nb.y - na.y)
      if (!G.zoomPinch) Object.assign(G, { zoomPinch: true, startDist: Math.max(dist, 1e-3), startZoom: view.zoom })
      else view.zoom = clampZoom(G.startZoom * (dist / G.startDist))
      action = 'zoom'
    } else G.zoomPinch = false

    // bond stretch: pull the pinched atom toward the hand (clamped), visual only
    for (const s of slots) {
      if (s.pullAtom < 0 || !springs || !root) continue
      const col = modelInfo.colliders.find((c) => c.i === s.pullAtom)
      if (!col) continue
      // keep the atom at the same depth, follow the hand on screen
      const atomWorld = root.localToWorld(col.pos.clone())
      const n = ndc(pointOf(s), new THREE.Vector3())
      const targetWorld = n.clone().setZ(ndc(atomWorld, new THREE.Vector3()).z).unproject(camera)
      const off = root.worldToLocal(targetWorld).sub(col.pos).clampLength(0, 1.4)
      springs.pull(s.pullAtom, off)
      action = 'stretch'
    }

    // ---- clap (both open palms meet) → rebuild ----
    const open = slots.filter((s) => s.id && s.shown && !s.kind)
    G.clapCool = Math.max(0, G.clapCool - dt)
    if (open.length === 2) {
      const a = ndc(open[0].raw[9], new THREE.Vector3()), b = ndc(open[1].raw[9], new THREE.Vector3())
      const d = Math.hypot(sx(a) - sx(b), a.y - b.y)
      const closing = (G.prevPalmDist - d) / Math.max(dt, 1e-3)
      if (d < 0.18 && closing > 0.6 && G.clapCool === 0) {
        G.clapCool = 2
        sfx.clap()
        cb.current.onRebuild()
      }
      G.prevPalmDist = d
    } else G.prevPalmDist = 0

    // ---- tap the floor → reset ----
    const floorY = -THREE.MathUtils.clamp(modelInfo.radius + 0.35, 1.6, 3.2)
    G.tapCool = Math.max(0, G.tapCool - dt)
    for (const s of slots) {
      if (!s.id || s.kind || G.tapCool > 0) continue
      TIP_IDX.forEach((ti, f) => {
        if (G.tapCool > 0) return
        if (s.raw[ti].y < floorY + 0.25 && s.tipVel[f].y < -3) {
          G.tapCool = 2
          G.floorFlash = 1
          sfx.tap()
          cb.current.onReset()
        }
      })
    }
    const anyHands = slots.some((s) => s.id)
    modelInfo.handsActive = anyHands
    // the floor only fades in as a hint when a fingertip comes down toward it
    const nearFloor = slots.some((s) => s.id && TIP_IDX.some((ti) => s.joints[ti].y < floorY + 1.2))
    G.floorAlpha += ((nearFloor ? 1 : 0) - G.floorAlpha) * (1 - Math.exp(-dt * 4))
    G.floorFlash *= Math.exp(-dt * 3)
    if (floorRef.current && floorMat.current) {
      floorRef.current.visible = G.floorAlpha > 0.02
      floorRef.current.position.set(modelInfo.center.x, floorY, modelInfo.center.z)
      floorMat.current.opacity = 0.07 * G.floorAlpha + 0.45 * G.floorFlash
      floorRef.current.visible = G.floorAlpha > 0.02 || G.floorFlash > 0.02
    }

    if (G.pokeAction > 0) {
      G.pokeAction -= dt
      if (action === 'none') action = modelInfo.body.vel.lengthSq() > 0.5 ? 'throw' : 'spin'
    }
    if (action === 'none' && palm > 0) action = 'palm'
    if (action === 'none' && anyTouch) action = 'hover'
    modelInfo.highlight = holders.length || slots.some((s) => s.pullAtom >= 0) ? 2 : anyTouch ? 1 : 0

    const st = lastState.current
    const shown = slots.filter((s) => s.id).length
    const tipChanged = (st.tooltip?.text ?? '') !== (tooltip?.text ?? '') || (tooltip && nowMs - lastTip.current > 100)
    if (st.action !== action || st.hands !== shown || Math.abs(st.palm - palm) > 0.05 || tipChanged) {
      if (tooltip) lastTip.current = nowMs
      lastState.current = { action, palm, hands: shown, tooltip }
      cb.current.onState(lastState.current)
    }
  })

  return (
    <group>
      <primitive object={depthClear} />
      {style === 'realistic' && (
        wantReal && !realFailed && (
          <ModelErrorBoundary onError={() => setRealFailed(true)}>
            <Suspense fallback={null}>
              <RealisticHands count={MAX_HANDS} apiRef={realApi} onReady={(ok) => (realReady.current = ok)} renderOrder={HAND_ORDER} />
            </Suspense>
          </ModelErrorBoundary>
        )
      )}
      {slots.map((_, i) => (
        <group key={i} ref={(gr) => void (groupRefs.current[i] = gr)} visible={false} renderOrder={HAND_ORDER}>
          <instancedMesh ref={(m) => void (jointRefs.current[i] = m)} args={[undefined, undefined, 21]} frustumCulled={false} renderOrder={HAND_ORDER}>
            <sphereGeometry args={[0.1, 16, 16]} />
            <meshBasicMaterial color="#22d3ee" toneMapped={false} transparent />
          </instancedMesh>
          <instancedMesh ref={(m) => void (boneRefs.current[i] = m)} args={[undefined, undefined, HAND_BONES.length]} frustumCulled={false} renderOrder={HAND_ORDER}>
            <cylinderGeometry args={[0.065, 0.065, 1, 10, 1, true]} />
            <meshBasicMaterial color="#22d3ee" toneMapped={false} transparent />
          </instancedMesh>
          <mesh ref={(m) => void (ringRefs.current[i] = m)} visible={false} renderOrder={HAND_ORDER + 1}>
            <ringGeometry args={[0.16, 0.2, 40]} />
            <meshBasicMaterial color="#f472b6" toneMapped={false} transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
        </group>
      ))}
      {/* holographic "table" under the model: tap it with a fingertip to reset */}
      <group ref={floorRef} visible={false}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.6, 3.2, 64]} />
          <meshBasicMaterial ref={floorMat} color="#38bdf8" transparent opacity={0} depthWrite={false} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
        <gridHelper args={[6.4, 10, '#1e3a5f', '#101c2e']} />
      </group>
    </group>
  )
}
