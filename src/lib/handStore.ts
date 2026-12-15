/** Shared, mutable hand-tracking state (written by the MediaPipe loop, read every frame by the 3D scene). */

export interface P3 {
  x: number
  y: number
  z: number
}
export type Gesture = 'pinch' | 'fist' | 'palm' | 'other'

export interface TrackedHand {
  /** stable id ("Left"/"Right" from MediaPipe handedness) */
  id: string
  /** 21 smoothed landmarks, normalised image coords (x,y in 0..1, z relative depth), NOT mirrored */
  lm: P3[]
  /** thumb-tip ↔ index-tip distance divided by palm size (small = pinching) */
  pinch: number
  gesture: Gesture
  /**
   * Which hand model to draw. MediaPipe labels assume a mirrored (selfie) image; we feed the raw frame and
   * then mirror the drawing, so its label matches the chirality of the hand as it appears on screen.
   */
  side: 'left' | 'right'
}

/** `frozen`: test hook — when true the tracker stops overwriting `hands` (automated tests inject synthetic landmarks). */
export const handStore: { hands: TrackedHand[]; videoAspect: number; frozen?: boolean } = { hands: [], videoAspect: 4 / 3 }

/** MediaPipe hand skeleton (same as HandLandmarker.HAND_CONNECTIONS, hard-coded so the 3D scene doesn't pull in MediaPipe). */
export const HAND_BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]

const dist = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y)

export function pinchRatio(lm: P3[]) {
  return dist(lm[4], lm[8]) / (dist(lm[0], lm[9]) || 1e-3)
}

export function classify(lm: P3[]): Gesture {
  const wrist = lm[0]
  const ratio = (tip: number, mcp: number) => dist(lm[tip], wrist) / (dist(lm[mcp], wrist) || 1e-3)
  const fingers = [ratio(8, 5), ratio(12, 9), ratio(16, 13), ratio(20, 17)]
  const pinch = pinchRatio(lm)
  if (fingers.every((r) => r < 1.3)) return 'fist'
  if (pinch < 0.35) return 'pinch'
  if (fingers.every((r) => r > 1.55) && pinch > 0.5) return 'palm'
  return 'other'
}

/** One-euro filter (Casiez et al.): low jitter when still, low lag when moving fast. */
export class OneEuro {
  private x: number | null = null
  private dx = 0
  private minCutoff: number
  private beta: number
  private dCutoff: number
  constructor(minCutoff = 1.6, beta = 6, dCutoff = 1) {
    this.minCutoff = minCutoff
    this.beta = beta
    this.dCutoff = dCutoff
  }
  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff)
    return 1 / (1 + tau / dt)
  }
  filter(v: number, dt: number) {
    if (this.x === null || dt <= 0) {
      this.x = v
      return v
    }
    const d = (v - this.x) / dt
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (d - this.dx)
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx)
    this.x += OneEuro.alpha(cutoff, dt) * (v - this.x)
    return this.x
  }
}
