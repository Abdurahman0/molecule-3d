import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { classify, handStore, OneEuro, pinchRatio, type P3, type TrackedHand } from './handStore'

const BASE = import.meta.env.BASE_URL

function softwareGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    const r = ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return /swiftshader|llvmpipe|software/i.test(r)
  } catch {
    return false
  }
}

/**
 * Runs MediaPipe HandLandmarker on the webcam and publishes smoothed landmarks to `handStore`.
 * The video element is never shown: it lives off-screen (1px, transparent) only to feed the tracker.
 */
export class HandController {
  private landmarker: HandLandmarker | null = null
  private stream: MediaStream | null = null
  private video: HTMLVideoElement
  private raf = 0
  private lastVideoTime = -1
  private lastT = 0
  private stopped = false
  private filters = new Map<string, OneEuro[]>()
  private onCount: (n: number) => void
  private lastCount = -1
  private prevWrist = new Map<string, { x: number; y: number }>()
  private nextId = 0
  /** sticky left/right per hand id: switches only after 8 consecutive disagreeing frames */
  private sides = new Map<string, { side: 'left' | 'right'; against: number }>()

  constructor(onCount: (n: number) => void) {
    this.onCount = onCount
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.setAttribute('aria-hidden', 'true')
    Object.assign(v.style, { position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' })
    this.video = v
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    })
    if (this.stopped) return this.release()
    document.body.appendChild(this.video)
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
      // software WebGL (SwiftShader/llvmpipe) can't share the GPU with the 3D scene: use the CPU delegate there
      if (softwareGL()) throw new Error('software GL')
      this.landmarker = await HandLandmarker.createFromOptions(files, opts('GPU'))
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(files, opts('CPU'))
    }
    if (this.stopped) return this.release()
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
    this.video.remove()
    this.landmarker?.close()
    this.landmarker = null
    handStore.hands = []
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const v = this.video
    if (!this.landmarker || v.readyState < 2 || v.currentTime === this.lastVideoTime) return
    this.lastVideoTime = v.currentTime
    const now = performance.now()
    const dt = this.lastT ? Math.min(0.2, (now - this.lastT) / 1000) : 1 / 30
    this.lastT = now
    const res = this.landmarker.detectForVideo(v, now)
    if (v.videoWidth) handStore.videoAspect = v.videoWidth / v.videoHeight

    const raw = res.landmarks ?? []
    // stable ids: match each detection to the nearest wrist of the previous frame (labels can flicker)
    const seen = new Set<string>()
    const ids = raw.map((lmRaw) => {
      let best: string | null = null, bestD = 0.25
      for (const [id, w] of this.prevWrist) {
        if (seen.has(id)) continue
        const d = Math.hypot(w.x - lmRaw[0].x, w.y - lmRaw[0].y)
        if (d < bestD) { bestD = d; best = id }
      }
      const id = best ?? `hand${this.nextId++}`
      seen.add(id)
      return id
    })
    this.prevWrist = new Map(raw.map((lmRaw, i) => [ids[i], { x: lmRaw[0].x, y: lmRaw[0].y }]))
    const hands: TrackedHand[] = raw.map((lmRaw, i) => {
      const id = ids[i]
      let f = this.filters.get(id)
      if (!f) {
        f = Array.from({ length: 63 }, () => new OneEuro())
        this.filters.set(id, f)
      }
      const lm: P3[] = lmRaw.map((p, j) => ({
        x: f![j * 3].filter(p.x, dt),
        y: f![j * 3 + 1].filter(p.y, dt),
        z: f![j * 3 + 2].filter(p.z, dt),
      }))
      // MediaPipe labels assume a mirrored selfie image; we feed the raw frame, so its "Left" is the user's right hand
      const label = res.handedness?.[i]?.[0]?.categoryName === 'Left' ? 'right' : 'left'
      let sd = this.sides.get(id)
      if (!sd) this.sides.set(id, (sd = { side: label, against: 0 }))
      else if (label !== sd.side) {
        if (++sd.against >= 8) Object.assign(sd, { side: label, against: 0 })
      } else sd.against = 0
      return { id, lm, pinch: pinchRatio(lm), gesture: classify(lm), side: sd.side }
    })
    for (const k of [...this.filters.keys()]) if (!seen.has(k)) { this.filters.delete(k); this.sides.delete(k) } // reset when a hand leaves
    if (!handStore.frozen) handStore.hands = hands
    if (hands.length !== this.lastCount) {
      this.lastCount = hands.length
      this.onCount(hands.length)
    }
  }
}
