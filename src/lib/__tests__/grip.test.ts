import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { GripState, PAIRS, TIPS, type Finger } from '../grip'
import { AtomSprings, MolBody } from '../physics'
import type { P3 } from '../handStore'

/** Image-space hand (palm to camera, fingers up). flex = curl per finger; `touch` = [fingerA, fingerB] tips brought together. */
function hand(flex: number[], touch?: [Finger, Finger]): P3[] {
  const V = (x: number, y: number, z = 0) => ({ x, y, z })
  const lm: P3[] = new Array(21)
  lm[0] = V(0.5, 0.8)
  const mcp = [[-0.06, -0.19], [-0.014, -0.2], [0.028, -0.19], [0.066, -0.17]]
  const L = [[0.09, 0.054, 0.044], [0.1, 0.06, 0.048], [0.092, 0.056, 0.044], [0.072, 0.042, 0.038]]
  for (let f = 0; f < 4; f++) {
    let x = 0.5 + mcp[f][0], y = 0.8 + mcp[f][1], th = 0
    lm[5 + f * 4] = V(x, y)
    for (let k = 0; k < 3; k++) {
      th += flex[f]
      y -= Math.cos(th) * L[f][k]
      lm[6 + f * 4 + k] = V(x, y, -Math.sin(th) * 0.05)
    }
  }
  lm[1] = V(0.46, 0.76); lm[2] = V(0.41, 0.71); lm[3] = V(0.38, 0.66); lm[4] = V(0.35, 0.62)
  if (touch) {
    const [a, b] = touch
    const pb = lm[TIPS[b]]
    if (a === 'thumb') {
      lm[4] = V(pb.x - 0.005, pb.y + 0.005)
      lm[3] = V((lm[2].x + lm[4].x) / 2, (lm[2].y + lm[4].y) / 2)
    } else {
      // scissor: squeeze two extended fingertips together
      const pa = lm[TIPS[a]]
      const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2
      lm[TIPS[a]] = V(mx - 0.004, my)
      lm[TIPS[b]] = V(mx + 0.004, my)
    }
  }
  return lm
}
const OPEN = [0.03, 0.03, 0.03, 0.03]
const RELAXED = [0.35, 0.35, 0.35, 0.35]
const FIST = [1.5, 1.5, 1.5, 1.5]

describe('GripState', () => {
  it('open hand does not grip', () => {
    const g = new GripState()
    expect(g.update(hand(OPEN))).toBe(null)
  })
  for (const [a, b] of PAIRS.filter(([a]) => a === 'thumb'))
    it(`pinch thumb + ${b}`, () => {
      const g = new GripState()
      expect(g.update(hand(RELAXED, [a, b]))).toBe('pair')
      expect(g.pair).toEqual([a, b])
    })
  it('scissor index + middle (both extended)', () => {
    const g = new GripState()
    expect(g.update(hand(OPEN, ['index', 'middle']))).toBe('pair')
    expect(g.pair).toEqual(['index', 'middle'])
  })
  it('fingers simply held together (flat hand) is NOT a scissor grip', () => {
    const g = new GripState()
    expect(g.update(hand(OPEN))).toBe(null)
  })
  it('whole-hand grasp / fist', () => {
    const g = new GripState()
    expect(g.update(hand(FIST))).toBe('grasp')
  })
  it('jitter: a single open frame does not drop the grip; a sustained open releases', () => {
    const g = new GripState()
    g.update(hand(RELAXED, ['thumb', 'index']))
    expect(g.update(hand(OPEN))).toBe('pair')
    expect(g.update(hand(RELAXED, ['thumb', 'index']))).toBe('pair')
    let k: string | null = 'pair'
    for (let i = 0; i < 5; i++) k = g.update(hand(OPEN))
    expect(k).toBe(null)
  })
})

describe('physics', () => {
  const view = () => ({ quat: new THREE.Quaternion(), pan: new THREE.Vector3(), zoom: 1 })
  it('thrown model keeps momentum, then settles', () => {
    const b = new MolBody(), v = view()
    b.vel.set(3, 0, 0)
    for (let i = 0; i < 10; i++) b.step(1 / 60, v)
    expect(v.pan.x).toBeGreaterThan(0.3)
    for (let i = 0; i < 600; i++) b.step(1 / 60, v)
    expect(b.vel.length()).toBe(0)
    expect(Math.abs(v.pan.x)).toBeLessThanOrEqual(6.5)
  })
  it('spin with inertia', () => {
    const b = new MolBody(), v = view()
    b.angVel.set(0, 4, 0)
    for (let i = 0; i < 30; i++) b.step(1 / 60, v)
    expect(new THREE.Quaternion().angleTo(v.quat)).toBeGreaterThan(0.5)
  })
  it('float back returns to centre', () => {
    const b = new MolBody(), v = view()
    b.floatBack = true
    v.pan.set(4, 2, 0)
    for (let i = 0; i < 600; i++) b.step(1 / 60, v)
    expect(v.pan.length()).toBeLessThan(0.05)
  })
  it('held model does not drift', () => {
    const b = new MolBody(), v = view()
    b.vel.set(5, 0, 0)
    b.held = true
    b.step(1 / 60, v)
    expect(v.pan.x).toBe(0)
  })
  it('poked atom wobbles and returns to equilibrium; pulled atom springs back', () => {
    const s = new AtomSprings(3, [[1], [0, 2], [1]])
    s.poke(0, new THREE.Vector3(3, 0, 0))
    let peak = 0
    for (let i = 0; i < 20; i++) { s.step(1 / 60); peak = Math.max(peak, s.maxOffset()) }
    expect(peak).toBeGreaterThan(0.05)
    for (let i = 0; i < 400; i++) s.step(1 / 60)
    expect(s.maxOffset()).toBeLessThan(1e-3)
    s.pull(2, new THREE.Vector3(0, 0.8, 0))
    for (let i = 0; i < 60; i++) s.step(1 / 60)
    expect(s.offsets[2].y).toBeGreaterThan(0.7)
    expect(s.offsets[1].length()).toBeGreaterThan(0.05) // neighbour follows a little
    s.pull(2, null)
    for (let i = 0; i < 400; i++) s.step(1 / 60)
    expect(s.maxOffset()).toBeLessThan(1e-3)
  })
})
