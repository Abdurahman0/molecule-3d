import { useEffect, useRef } from 'react'
import { HandController } from '../lib/hands'

export type TrackingStatus = { state: 'loading' | 'on' | 'error'; hands: number; error?: string }

/** Invisible: runs the webcam + MediaPipe tracker while mounted. No video is rendered anywhere. */
export function HandTracker({ onStatus }: { onStatus: (s: TrackingStatus) => void }) {
  const cb = useRef(onStatus)
  cb.current = onStatus
  useEffect(() => {
    let cancelled = false
    cb.current({ state: 'loading', hands: 0 })
    const ctl = new HandController((n) => !cancelled && cb.current({ state: 'on', hands: n }))
    ctl
      .start()
      .then(() => !cancelled && cb.current({ state: 'on', hands: 0 }))
      .catch((e: Error) => {
        if (cancelled) return
        const msg = e.name === 'NotAllowedError' ? 'Camera permission denied' : e.name === 'NotFoundError' ? 'No camera found' : e.message
        cb.current({ state: 'error', hands: 0, error: msg })
      })
    return () => {
      cancelled = true
      ctl.stop()
    }
  }, [])
  return null
}
