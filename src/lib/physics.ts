import * as THREE from 'three'

/**
 * Lightweight custom physics for hand interaction (no engine needed for one rigid body + a few springs):
 *  - MolBody: free-flight of the whole model after a throw/flick/push (linear + angular inertia with damping),
 *    optional spring back to the centre ("float back" setting), soft walls at the edge of the view.
 *  - AtomSprings: per-atom visual displacement springs (poke → wobble, pull → bond stretch, coupled to neighbours).
 *  - VelocityTracker: smoothed velocity of a moving point (used to throw on release).
 * Chemistry data is never changed: springs only displace atoms visually and always return to equilibrium.
 */

const _q = new THREE.Quaternion()
const _v = new THREE.Vector3()

export interface ViewLike {
  quat: THREE.Quaternion
  pan: THREE.Vector3
  zoom: number
}

export class MolBody {
  vel = new THREE.Vector3()
  angVel = new THREE.Vector3()
  /** true while a hand holds the model (no free integration) */
  held = false
  floatBack = false
  /** linear / angular damping per second (exponential) */
  linDamp = 1.6
  angDamp = 1.2
  bound = 6.5

  stop() {
    this.vel.set(0, 0, 0)
    this.angVel.set(0, 0, 0)
  }

  /** integrate free motion; returns true while still moving */
  step(dt: number, view: ViewLike): boolean {
    if (this.held) return false
    if (this.floatBack) {
      // critically-damped-ish spring toward the centre
      this.vel.addScaledVector(view.pan, -6 * dt)
      this.vel.multiplyScalar(Math.exp(-3 * dt))
    }
    view.pan.addScaledVector(this.vel, dt)
    // soft walls: bounce back inside the visible area
    for (const k of ['x', 'y', 'z'] as const) {
      const lim = k === 'z' ? 3 : this.bound
      if (Math.abs(view.pan[k]) > lim) {
        view.pan[k] = Math.sign(view.pan[k]) * lim
        if (Math.sign(this.vel[k]) === Math.sign(view.pan[k])) this.vel[k] *= -0.45
      }
    }
    const w = this.angVel.length()
    if (w > 1e-4) {
      _q.setFromAxisAngle(_v.copy(this.angVel).divideScalar(w), w * dt)
      view.quat.premultiply(_q).normalize()
    }
    this.vel.multiplyScalar(Math.exp(-this.linDamp * dt))
    this.angVel.multiplyScalar(Math.exp(-this.angDamp * dt))
    if (this.vel.lengthSq() < 1e-5) this.vel.set(0, 0, 0)
    if (this.angVel.lengthSq() < 1e-5) this.angVel.set(0, 0, 0)
    return this.vel.lengthSq() > 0 || this.angVel.lengthSq() > 0
  }
}

/** Exponentially smoothed velocity of a point (world units / s). */
export class VelocityTracker {
  vel = new THREE.Vector3()
  private prev = new THREE.Vector3()
  private has = false
  private smoothing: number
  constructor(smoothing = 10) {
    this.smoothing = smoothing
  }
  reset(p?: THREE.Vector3) {
    this.vel.set(0, 0, 0)
    this.has = !!p
    if (p) this.prev.copy(p)
  }
  push(p: THREE.Vector3, dt: number) {
    if (this.has && dt > 0) {
      _v.subVectors(p, this.prev).divideScalar(dt)
      this.vel.lerp(_v, 1 - Math.exp(-this.smoothing * dt))
    }
    this.prev.copy(p)
    this.has = true
  }
}

/** Smoothed angular velocity from successive orientation deltas (rad/s, world axis). */
export class AngularTracker {
  angVel = new THREE.Vector3()
  push(delta: THREE.Quaternion, dt: number) {
    if (dt <= 0) return
    const q = delta.w < 0 ? _q.set(-delta.x, -delta.y, -delta.z, -delta.w) : _q.copy(delta)
    const angle = 2 * Math.acos(Math.min(1, q.w))
    const s = Math.sqrt(Math.max(0, 1 - q.w * q.w))
    const w = s < 1e-6 ? _v.set(0, 0, 0) : _v.set(q.x / s, q.y / s, q.z / s).multiplyScalar(angle / dt)
    this.angVel.lerp(w, 1 - Math.exp(-10 * dt))
  }
  reset() {
    this.angVel.set(0, 0, 0)
  }
}

/**
 * Per-atom springs in model-local space. Offsets are added to the atoms' rest positions when drawing.
 * x'' = -k x - c x' + coupling·(mean neighbour offset - x)   (+ a strong spring toward a pull target while held)
 */
export class AtomSprings {
  offsets: THREE.Vector3[]
  private vels: THREE.Vector3[]
  private pullIdx = -1
  private pullTarget = new THREE.Vector3()
  k = 60
  c = 7
  coupling = 25
  private neighbors: number[][]
  constructor(n: number, neighbors: number[][]) {
    this.neighbors = neighbors
    this.offsets = Array.from({ length: n }, () => new THREE.Vector3())
    this.vels = Array.from({ length: n }, () => new THREE.Vector3())
  }
  /** velocity kick (local units / s) */
  poke(i: number, impulse: THREE.Vector3) {
    if (this.vels[i]) this.vels[i].add(impulse)
  }
  /** hold atom i at a local offset (bond stretch); pass null to release (it springs back) */
  pull(i: number, offset: THREE.Vector3 | null) {
    if (offset) {
      this.pullIdx = i
      this.pullTarget.copy(offset)
    } else this.pullIdx = -1
  }
  get pulling() {
    return this.pullIdx
  }
  step(dt: number) {
    const n = this.offsets.length
    const h = Math.min(dt, 1 / 30)
    const acc = _v
    for (let i = 0; i < n; i++) {
      const x = this.offsets[i], v = this.vels[i]
      if (i === this.pullIdx) {
        x.lerp(this.pullTarget, 1 - Math.exp(-25 * h))
        v.set(0, 0, 0)
        continue
      }
      acc.copy(x).multiplyScalar(-this.k).addScaledVector(v, -this.c)
      const nb = this.neighbors[i]
      if (nb.length) {
        const m = new THREE.Vector3()
        for (const j of nb) m.add(this.offsets[j])
        m.divideScalar(nb.length).sub(x)
        acc.addScaledVector(m, this.coupling)
      }
      v.addScaledVector(acc, h)
      x.addScaledVector(v, h)
      if (x.lengthSq() < 1e-8 && v.lengthSq() < 1e-6) {
        x.set(0, 0, 0)
        v.set(0, 0, 0)
      }
    }
  }
  /** largest displacement (for tests / idle detection) */
  maxOffset() {
    return Math.max(0, ...this.offsets.map((o) => o.length()))
  }
}
