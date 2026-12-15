import { DrawingUtils, FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'

export type Gesture = 'none' | 'pinch' | 'fist' | 'palm' | 'other'
export type Action = 'idle' | 'rotate' | 'zoom' | 'move' | 'palm'

export interface HandCallbacks {
  /** dx, dy in screen-space fractions (already mirrored so it feels like a mirror) */
  onRotate: (dx: number, dy: number) => void
  onZoom: (factor: number) => void
  onMove: (dx: number, dy: number) => void
  /** fires once per palm hold at each threshold */
  onPalmHold: (stage: 'pause' | 'reset') => void
  onStatus: (s: { action: Action; hands: number; palmProgress: number }) => void
}

const BASE = import.meta.env.BASE_URL
const dist = (a: NormalizedLandmark, b: NormalizedLandmark) => Math.hypot(a.x - b.x, a.y - b.y)

export function classify(lm: NormalizedLandmark[]): Gesture {
  const wrist = lm[0]
  const size = dist(wrist, lm[9]) || 1e-3
  const ratio = (tip: number, mcp: number) => dist(lm[tip], wrist) / (dist(lm[mcp], wrist) || 1e-3)
  const fingers = [ratio(8, 5), ratio(12, 9), ratio(16, 13), ratio(20, 17)]
  const pinch = dist(lm[4], lm[8]) / size
  if (fingers.every((r) => r < 1.3)) return 'fist'
  if (pinch < 0.35) return 'pinch'
  if (fingers.every((r) => r > 1.55) && pinch > 0.5) return 'palm'
  return 'other'
}

const PALM_PAUSE_MS = 900
const PALM_RESET_MS = 2400

export class HandController {
  private landmarker: HandLandmarker | null = null
  private stream: MediaStream | null = null
  private raf = 0
  private lastVideoTime = -1
  private stable: Gesture[] = []
  private prevAction: Action = 'idle'
  private prevPoint: { x: number; y: number } | null = null
  private prevSpread = 0
  private palmStart = 0
  private palmFired = { pause: false, reset: false }
  private draw: DrawingUtils | null = null
  private stopped = false
  private video: HTMLVideoElement
  private canvas: HTMLCanvasElement
  private cb: HandCallbacks

  constructor(video: HTMLVideoElement, canvas: HTMLCanvasElement, cb: HandCallbacks) {
    this.video = video
    this.canvas = canvas
    this.cb = cb
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    })
    if (this.stopped) return this.release()
    this.video.srcObject = this.stream
    await this.video.play()
    const files = await FilesetResolver.forVisionTasks(`${BASE}mediapipe/wasm`)
    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: `${BASE}models/hand_landmarker.task`, delegate },
      runningMode: 'VIDEO' as const,
      numHands: 2,
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })
    try {
      this.landmarker = await HandLandmarker.createFromOptions(files, opts('GPU'))
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(files, opts('CPU'))
    }
    if (this.stopped) return this.release()
    const ctx = this.canvas.getContext('2d')!
    this.draw = new DrawingUtils(ctx)
    this.loop()
  }

  stop() {
    this.stopped = true
    this.release()
  }

  private release() {
    cancelAnimationFrame(this.raf)
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    this.video.srcObject = null
    this.landmarker?.close()
    this.landmarker = null
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const v = this.video
    if (!this.landmarker || v.readyState < 2 || v.currentTime === this.lastVideoTime) return
    this.lastVideoTime = v.currentTime
    const res = this.landmarker.detectForVideo(v, performance.now())
    const ctx = this.canvas.getContext('2d')!
    if (this.canvas.width !== v.videoWidth) {
      this.canvas.width = v.videoWidth
      this.canvas.height = v.videoHeight
    }
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    const hands = res.landmarks ?? []
    const gestures = hands.map(classify)
    hands.forEach((lm, i) => {
      const color = gestures[i] === 'pinch' ? '#22d3ee' : gestures[i] === 'fist' ? '#f472b6' : gestures[i] === 'palm' ? '#facc15' : '#a3e635'
      this.draw!.drawConnectors(lm, HandLandmarker.HAND_CONNECTIONS, { color, lineWidth: 3 })
      this.draw!.drawLandmarks(lm, { color: '#ffffff', fillColor: color, lineWidth: 1, radius: 3 })
    })
    this.handle(hands, gestures)
  }

  private handle(hands: NormalizedLandmark[][], gestures: Gesture[]) {
    // debounce: the combined gesture signature must hold for 3 frames
    const sig = gestures.slice().sort().join('+') as Gesture
    this.stable.push(sig)
    if (this.stable.length > 3) this.stable.shift()
    const steady = this.stable.every((s) => s === sig)

    let action: Action = this.prevAction
    if (steady) {
      if (hands.length === 2 && gestures.every((g) => g === 'pinch')) action = 'zoom'
      else if (gestures.includes('fist')) action = 'move'
      else if (gestures.includes('pinch')) action = 'rotate'
      else if (gestures.includes('palm')) action = 'palm'
      else action = 'idle'
    }
    if (hands.length === 0) action = 'idle'
    if (action !== this.prevAction) {
      this.prevPoint = null
      this.prevSpread = 0
      this.palmStart = 0
      this.palmFired = { pause: false, reset: false }
    }
    this.prevAction = action

    const pinchPoint = (lm: NormalizedLandmark[]) => ({ x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 })
    let palmProgress = 0
    if (action === 'zoom' && hands.length === 2) {
      const a = pinchPoint(hands[0]), b = pinchPoint(hands[1])
      const spread = Math.hypot(a.x - b.x, a.y - b.y)
      if (this.prevSpread > 0.02) this.cb.onZoom(spread / this.prevSpread)
      this.prevSpread = spread
    } else if (action === 'rotate' || action === 'move') {
      const i = gestures.indexOf(action === 'rotate' ? 'pinch' : 'fist')
      if (i >= 0) {
        const p = action === 'rotate' ? pinchPoint(hands[i]) : hands[i][9]
        if (this.prevPoint) {
          // camera preview is mirrored, so flip x to make motion feel natural
          const dx = -(p.x - this.prevPoint.x), dy = p.y - this.prevPoint.y
          if (action === 'rotate') this.cb.onRotate(dx, dy)
          else this.cb.onMove(dx, dy)
        }
        this.prevPoint = { x: p.x, y: p.y }
      }
    } else if (action === 'palm') {
      const now = performance.now()
      if (!this.palmStart) this.palmStart = now
      const held = now - this.palmStart
      if (held > PALM_PAUSE_MS && !this.palmFired.pause) {
        this.palmFired.pause = true
        this.cb.onPalmHold('pause')
      }
      if (held > PALM_RESET_MS && !this.palmFired.reset) {
        this.palmFired.reset = true
        this.cb.onPalmHold('reset')
      }
      palmProgress = Math.min(1, held / PALM_RESET_MS)
    }
    this.cb.onStatus({ action, hands: hands.length, palmProgress })
  }
}
