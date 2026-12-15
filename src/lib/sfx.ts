/** Tiny synthesized sound effects (Web Audio, no files). Toggle with setSoundEnabled; off until a user gesture. */
let ctx: AudioContext | null = null
let enabled = typeof localStorage !== 'undefined' ? localStorage.getItem('m3d-sound') !== 'off' : true

export const soundEnabled = () => enabled
export function setSoundEnabled(on: boolean) {
  enabled = on
  localStorage.setItem('m3d-sound', on ? 'on' : 'off')
  if (on) unlockAudio()
}
/** call from a click handler (browsers only allow audio after a user gesture) */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
  } catch {
    ctx = null
  }
}

function tone(f0: number, f1: number, dur: number, gain = 0.08, type: OscillatorType = 'sine') {
  if (!enabled || !ctx || ctx.state !== 'running') return
  const t = ctx.currentTime
  const o = ctx.createOscillator(), g = ctx.createGain()
  o.type = type
  o.frequency.setValueAtTime(f0, t)
  o.frequency.exponentialRampToValueAtTime(f1, t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(ctx.destination)
  o.start(t)
  o.stop(t + dur + 0.02)
}

let last = 0
const throttle = (ms: number) => {
  const now = performance.now()
  if (now - last < ms) return false
  last = now
  return true
}

export const sfx = {
  grab: () => tone(220, 440, 0.09, 0.09, 'triangle'),
  release: () => tone(420, 200, 0.1, 0.07, 'triangle'),
  poke: () => throttle(60) && tone(900, 600, 0.05, 0.04, 'sine'),
  throw: () => tone(300, 900, 0.18, 0.05, 'sawtooth'),
  clap: () => tone(160, 80, 0.15, 0.12, 'square'),
  tap: () => tone(520, 260, 0.12, 0.08, 'triangle'),
}
