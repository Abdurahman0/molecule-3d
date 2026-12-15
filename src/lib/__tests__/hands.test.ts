import { describe, expect, it, vi } from 'vitest'
vi.mock('@mediapipe/tasks-vision', () => ({ DrawingUtils: class {}, FilesetResolver: {}, HandLandmarker: {} }))
import { classify } from '../hands'

type P = { x: number; y: number; z: number; visibility: number }
const p = (x: number, y: number): P => ({ x, y, z: 0, visibility: 1 })

/** Synthetic upright right hand. ext: per finger [index, middle, ring, pinky] extended? thumbTipAt: thumb tip position */
function hand(ext: boolean[], thumbTip: [number, number]) {
  const lm: P[] = new Array(21)
  lm[0] = p(0.5, 0.9) // wrist
  lm[1] = p(0.44, 0.84); lm[2] = p(0.4, 0.78); lm[3] = p(0.37, 0.72); lm[4] = p(...thumbTip)
  const xs = [0.44, 0.49, 0.54, 0.59]
  xs.forEach((x, f) => {
    const base = 5 + f * 4
    lm[base] = p(x, 0.7) // MCP
    if (ext[f]) {
      lm[base + 1] = p(x, 0.6); lm[base + 2] = p(x, 0.52); lm[base + 3] = p(x, 0.45)
    } else {
      lm[base + 1] = p(x, 0.64); lm[base + 2] = p(x, 0.7); lm[base + 3] = p(x, 0.76)
    }
  })
  return lm
}

describe('gesture classifier', () => {
  it('open palm', () => expect(classify(hand([true, true, true, true], [0.3, 0.7]))).toBe('palm'))
  it('fist', () => expect(classify(hand([false, false, false, false], [0.45, 0.74]))).toBe('fist'))
  it('pinch (thumb tip touches index tip)', () => expect(classify(hand([true, true, true, true], [0.44, 0.46]))).toBe('pinch'))
  it('pointing is neither', () => expect(classify(hand([true, false, false, false], [0.42, 0.7]))).toBe('other'))
})
