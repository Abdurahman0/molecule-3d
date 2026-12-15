import { useEffect, useRef, useState } from 'react'
import { HandController, type Action } from '../lib/hands'
import { panBy, resetView, rotateBy, zoomBy } from '../lib/view'

const ACTION_LABEL: Record<Action, string> = {
  idle: 'Show your hand',
  rotate: '🤏 Rotating',
  zoom: '🤏🤏 Zooming',
  move: '✊ Moving',
  palm: '🖐 Hold to pause…',
}

interface Props {
  enabled: boolean
  onClose: () => void
  onTogglePause: () => void
  onResumeAndReset: () => void
}

export function HandPanel({ enabled, onClose, onTogglePause, onResumeAndReset }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [err, setErr] = useState('')
  const [status, setStatus] = useState<{ action: Action; hands: number; palmProgress: number }>({ action: 'idle', hands: 0, palmProgress: 0 })
  const cbs = useRef({ onTogglePause, onResumeAndReset })
  cbs.current = { onTogglePause, onResumeAndReset }

  useEffect(() => {
    if (!enabled || !video.current || !canvas.current) return
    let cancelled = false
    setState('loading')
    const ctl = new HandController(video.current, canvas.current, {
      onRotate: rotateBy,
      onZoom: zoomBy,
      onMove: panBy,
      onPalmHold: (stage) => {
        if (stage === 'pause') cbs.current.onTogglePause()
        else {
          resetView()
          cbs.current.onResumeAndReset()
        }
      },
      onStatus: (s) => setStatus((p) => (p.action === s.action && p.hands === s.hands && Math.abs(p.palmProgress - s.palmProgress) < 0.05 ? p : s)),
    })
    ctl
      .start()
      .then(() => !cancelled && setState('ready'))
      .catch((e: Error) => {
        if (cancelled) return
        setState('error')
        setErr(e.name === 'NotAllowedError' ? 'Camera permission was denied.' : e.name === 'NotFoundError' ? 'No camera found.' : e.message)
      })
    ;(window as unknown as { __hands?: HandController }).__hands = ctl
    return () => {
      cancelled = true
      ctl.stop()
    }
  }, [enabled])

  if (!enabled) return null
  return (
    <div className="hand-panel">
      <div className="cam">
        <video ref={video} playsInline muted />
        <canvas ref={canvas} />
        {state !== 'ready' && <div className="cam-overlay">{state === 'loading' ? 'Loading hand tracking…' : err}</div>}
        {status.action === 'palm' && (
          <div className="palm-ring" style={{ ['--p' as string]: status.palmProgress }} />
        )}
      </div>
      <div className="cam-bar">
        <span className={`dot ${state === 'ready' ? 'on' : ''}`} data-testid="hand-status">
          {state === 'ready' ? `${ACTION_LABEL[status.action]} · ${status.hands} hand${status.hands === 1 ? '' : 's'}` : state}
        </span>
        <button className="icon-btn small" onClick={onClose} aria-label="Turn camera off">✕</button>
      </div>
    </div>
  )
}
