import * as THREE from 'three'

/**
 * Drives a WebXR "generic-hand" skinned model (25 joints, flat bone list, MIT — webxr-input-profiles)
 * from the 21 MediaPipe landmarks.
 *
 * Each joint gets a position (from landmarks) and an orientation built from a geometric frame:
 *   z = −(direction to the next joint along the finger),  y = palm normal (orthogonalised),  x = y × z.
 * The same frame is computed once from the model's own rest pose; the constant offset
 * O = F_rest⁻¹ · Q_rest then maps any measured frame to the bone's quaternion (Q = F_now · O).
 * This handles the thumb's different axes and left/right conventions without hand-tuned rules.
 */

export const XR_JOINTS = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
] as const

const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const
const MCP = { index: 5, middle: 9, ring: 13, pinky: 17 } as const

/** XR joint index → [landmark index] or metacarpal marker; and the joint the bone points to. */
interface JointSpec {
  lm: number | null // null = metacarpal (interpolated between wrist and MCP)
  finger?: (typeof FINGERS)[number]
  next: number // XR joint index the -Z axis points to (or from, for tips: see `tip`)
  tip?: boolean
}
const SPECS: JointSpec[] = (() => {
  const s: JointSpec[] = []
  s[0] = { lm: 0, next: 11 } // wrist → middle proximal
  ;[1, 2, 3, 4].forEach((lm, k) => (s[1 + k] = { lm, next: k < 3 ? 2 + k : 3, tip: k === 3 }))
  FINGERS.forEach((f, fi) => {
    const b = 5 + fi * 5
    const m = MCP[f]
    s[b] = { lm: null, finger: f, next: b + 1 }
    s[b + 1] = { lm: m, next: b + 2 }
    s[b + 2] = { lm: m + 1, next: b + 3 }
    s[b + 3] = { lm: m + 2, next: b + 4 }
    s[b + 4] = { lm: m + 3, next: b + 3, tip: true }
  })
  return s
})()

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3()
const _m = new THREE.Matrix4()
const _a = new THREE.Vector3(), _b = new THREE.Vector3()

type Ref = 'normal' | 'across'

/**
 * Bone frame: z = −(bone direction). The second axis comes from a palm reference:
 *  'across' (index→pinky knuckles, the finger flexion axis) → x;  'normal' (palm normal) → y.
 * A curled finger points along the palm normal, so fingers use 'across'; the thumb/wrist use 'normal'.
 * Returns false when the reference is (nearly) parallel to the bone.
 */
function frame(p: THREE.Vector3[], j: number, refs: { normal: THREE.Vector3; across: THREE.Vector3 }, kind: Ref, out: THREE.Quaternion) {
  const sp = SPECS[j]
  if (sp.tip) _z.subVectors(p[j], p[sp.next]) // tip: continue the direction of the last phalanx
  else _z.subVectors(p[sp.next], p[j])
  if (_z.lengthSq() < 1e-12) return false
  _z.normalize().negate() // -Z points along the bone
  if (kind === 'normal') {
    const up = refs.normal
    _y.copy(up).addScaledVector(_z, -up.dot(_z))
    if (_y.lengthSq() < 0.09) return false
    _y.normalize()
    _x.crossVectors(_y, _z)
  } else {
    const ac = refs.across
    _x.copy(ac).addScaledVector(_z, -ac.dot(_z))
    if (_x.lengthSq() < 0.09) return false
    _x.normalize()
    _y.crossVectors(_z, _x)
  }
  out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z))
  return true
}

function palmRefs(p: THREE.Vector3[], out: { normal: THREE.Vector3; across: THREE.Vector3 }) {
  _a.subVectors(p[6], p[0]) // index proximal - wrist
  _b.subVectors(p[21], p[0]) // pinky proximal - wrist
  out.normal.crossVectors(_a, _b).normalize()
  out.across.subVectors(p[21], p[6]).normalize()
  return out
}

/** fingers bend about the knuckle line; thumb and wrist use the palm normal */
const primary = (j: number): Ref => (j >= 5 ? 'across' : 'normal')

export class HandRig {
  readonly root: THREE.Object3D
  private bones: THREE.Bone[]
  private offsets: Record<Ref, THREE.Quaternion>[]
  private metaT: Record<string, number> = {}
  private restSize: number
  private pts = Array.from({ length: 25 }, () => new THREE.Vector3())
  private refs = { normal: new THREE.Vector3(), across: new THREE.Vector3() }
  private q = new THREE.Quaternion()

  /** `scene` must be an unshared clone (SkeletonUtils.clone) of the loaded glTF scene. */
  constructor(scene: THREE.Object3D, material: THREE.Material) {
    this.root = scene
    scene.updateMatrixWorld(true)
    const byName = new Map<string, THREE.Bone>()
    scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) byName.set(o.name, o as THREE.Bone)
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
        const m = o as THREE.SkinnedMesh
        m.material = material
        m.frustumCulled = false // bones move far outside the bind-pose bounds
        m.castShadow = true
      }
    })
    this.bones = XR_JOINTS.map((n) => {
      const b = byName.get(n)
      if (!b) throw new Error(`hand model is missing joint ${n}`)
      return b
    })
    // rest pose in root space (bones are flat children of an identity "Armature")
    const rest = this.bones.map((b) => b.position.clone())
    const restQ = this.bones.map((b) => b.quaternion.clone())
    FINGERS.forEach((f, fi) => {
      const b = 5 + fi * 5
      const v = _a.subVectors(rest[b + 1], rest[0])
      this.metaT[f] = _b.subVectors(rest[b], rest[0]).dot(v) / v.lengthSq()
    })
    const refs = palmRefs(rest, { normal: new THREE.Vector3(), across: new THREE.Vector3() })
    this.offsets = rest.map((_, j) => {
      const o = {} as Record<Ref, THREE.Quaternion>
      for (const k of ['normal', 'across'] as Ref[]) {
        const f = new THREE.Quaternion()
        o[k] = frame(rest, j, refs, k, f) ? f.invert().multiply(restQ[j]) : restQ[j].clone()
      }
      return o
    })
    this.restSize = rest[11].distanceTo(rest[0])
  }

  /** world-space landmark positions (21, already mirrored); poses the hand in world space. */
  update(lm: THREE.Vector3[]) {
    const p = this.pts
    for (let j = 0; j < 25; j++) {
      const sp = SPECS[j]
      if (sp.lm !== null) p[j].copy(lm[sp.lm])
      else p[j].copy(lm[0]).lerp(lm[MCP[sp.finger!]], this.metaT[sp.finger!])
    }
    // uniform scale so the model's palm length matches the tracked hand
    const s = Math.max(1e-4, lm[9].distanceTo(lm[0]) / this.restSize)
    this.root.scale.setScalar(s)
    this.root.position.set(0, 0, 0)
    this.root.quaternion.identity()
    palmRefs(p, this.refs)
    if (!Number.isFinite(this.refs.normal.x) || !Number.isFinite(this.refs.across.x)) return
    for (let j = 0; j < 25; j++) {
      const b = this.bones[j]
      b.position.copy(p[j]).divideScalar(s)
      // primary reference, falling back to the other one when it is parallel to the bone
      let k = primary(j)
      if (!frame(p, j, this.refs, k, this.q)) {
        k = k === 'normal' ? 'across' : 'normal'
        if (!frame(p, j, this.refs, k, this.q)) continue // degenerate: keep last orientation
      }
      b.quaternion.copy(this.q).multiply(this.offsets[j][k])
    }
  }
}
