import type { P3 } from './handStore'

/**
 * Grip detection from normalised landmarks (2D image distances, scaled by palm size so it works at any distance).
 * A hand "grips" when ANY two fingertips close together (thumb + any finger, or two neighbouring fingers like an
 * index+middle "scissor"), or when the whole hand closes (grasp / fist). Hysteresis: close below ON, open above OFF,
 * and a release needs a few consecutive open frames so tracking jitter never drops a held object.
 */

export const TIPS = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 } as const
export type Finger = keyof typeof TIPS
export const PAIRS: [Finger, Finger][] = [
  ['thumb', 'index'], ['thumb', 'middle'], ['thumb', 'ring'], ['thumb', 'pinky'],
  ['index', 'middle'], ['middle', 'ring'], ['ring', 'pinky'],
]
const PAIR_ON = 0.3
const PAIR_OFF = 0.46
/**
 * Neighbouring fingertips already touch when the fingers are simply held together, so a "scissor" grip is detected
 * by the tips CONVERGING: tip gap relative to the gap between the middle joints (PIPs) of the same two fingers.
 */
const SCISSOR_ON = 0.55
const SCISSOR_OFF = 0.75
const PIP: Record<string, number> = { index: 6, middle: 10, ring: 14, pinky: 18 }
const CURL_ON = 1.3
const CURL_OFF = 1.45
const RELEASE_FRAMES = 4

/** landmark x is a fraction of the image WIDTH, y of the HEIGHT: scale x by the video aspect for true distances */
let AX = 1
const d2 = (a: P3, b: P3) => Math.hypot((a.x - b.x) * AX, a.y - b.y)

export function palmSize(lm: P3[]) {
  return d2(lm[0], lm[9]) || 1e-3
}

/** tip distance to wrist relative to MCP distance (small = curled) */
export function curl(lm: P3[], tip: number, mcp: number) {
  return d2(lm[tip], lm[0]) / (d2(lm[mcp], lm[0]) || 1e-3)
}

export type GripKind = 'pair' | 'grasp' | null

export class GripState {
  /** currently closed pair (null if none) */
  pair: [Finger, Finger] | null = null
  grasp = false
  /** true while the grip is only kept by the release grace period (fingers already open) */
  pending = false
  private openFrames = 0
  private closedPairs = new Set<string>()
  private curled = false

  /** update from a new landmark frame; returns the active grip kind */
  update(lm: P3[], videoAspect = 1): GripKind {
    AX = videoAspect
    const palm = palmSize(lm)
    // per-pair hysteresis
    const score = new Map<string, number>()
    for (const [a, b] of PAIRS) {
      const key = `${a}-${b}`
      const scissor = a !== 'thumb'
      const r = scissor
        ? d2(lm[TIPS[a]], lm[TIPS[b]]) / (d2(lm[PIP[a]], lm[PIP[b]]) || 1e-3)
        : d2(lm[TIPS[a]], lm[TIPS[b]]) / palm
      const on = scissor ? SCISSOR_ON : PAIR_ON, off = scissor ? SCISSOR_OFF : PAIR_OFF
      score.set(key, r / on)
      if (this.closedPairs.has(key)) {
        if (r > off) this.closedPairs.delete(key)
      } else if (r < on && (!scissor || this.extended(lm, a, b))) this.closedPairs.add(key)
    }
    // whole-hand grasp: at least 3 of 4 fingers curled
    const curls = [curl(lm, 8, 5), curl(lm, 12, 9), curl(lm, 16, 13), curl(lm, 20, 17)]
    const nCurled = curls.filter((c) => c < (this.curled ? CURL_OFF : CURL_ON)).length
    // a pointing hand (index straight, others curled) is not a grasp
    this.curled = nCurled >= 3 && curls[0] < 1.55

    // the tightest closed pair wins (relative to its own threshold) — neighbouring tips are often close too
    let best: [Finger, Finger] | null = null, bestScore = Infinity
    for (const [a, b] of PAIRS) {
      const key = `${a}-${b}`
      if (this.closedPairs.has(key) && score.get(key)! < bestScore) { bestScore = score.get(key)!; best = [a, b] }
    }
    const closedNow = !!best || this.curled
    if (closedNow) this.openFrames = 0
    else this.openFrames++
    // keep the previous grip through brief open frames (jitter); `pending` = held only by this grace period
    this.pending = !closedNow && this.openFrames < RELEASE_FRAMES && (!!this.pair || this.grasp)
    if (this.pending) return this.kind()
    this.pair = this.curled ? null : best
    this.grasp = this.curled
    return this.kind()
  }

  /** scissor pairs only count when both fingers are (mostly) extended — otherwise it's just a relaxed hand */
  private extended(lm: P3[], a: Finger, b: Finger) {
    const mcp: Record<Finger, number> = { thumb: 2, index: 5, middle: 9, ring: 13, pinky: 17 }
    return curl(lm, TIPS[a], mcp[a]) > 1.5 && curl(lm, TIPS[b], mcp[b]) > 1.5
  }

  kind(): GripKind {
    return this.grasp ? 'grasp' : this.pair ? 'pair' : null
  }

  reset() {
    this.pair = null
    this.grasp = false
    this.openFrames = 0
    this.closedPairs.clear()
    this.curled = false
  }
}
