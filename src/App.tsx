import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Scene, type Subject } from './components/Scene'
import { ElementCard, MoleculeCard } from './components/InfoCard'
import { HelpOverlay } from './components/HelpOverlay'
import { normalizeSpoken, resolveLocal, resolvePubChem } from './lib/resolve'
import { speechSupported, useSpeech } from './lib/speech'
import { modelInfo, resetView, view } from './lib/view'
import { setSoundEnabled, soundEnabled, unlockAudio } from './lib/sfx'
import type { TrackingStatus } from './components/HandTracker'
import type { HandSceneState, HandStyle } from './components/VirtualHands'
import { handStore } from './lib/handStore'
import { ELEMENTS } from './lib/elements'
import { pretty } from './lib/chem'
import './App.css'

// MediaPipe is heavy: load it only when the user turns hand control on
const HandTracker = lazy(() => import('./components/HandTracker').then((m) => ({ default: m.HandTracker })))

const CHIPS = ['Carbon', 'Na', 'Gold', 'H2O', 'CH4', 'CO2', 'NH3', 'Benzene', 'SF6', 'Ethanol', 'Caffeine']

const ACTION_TEXT: Record<HandSceneState['action'], string> = {
  none: '', hover: ' · touching', grab: ' · holding', wheel: ' · two-hand turn', zoom: ' · zooming', stretch: ' · stretching a bond',
  spin: ' · spinning', push: ' · pushing', throw: ' · thrown!', palm: ' · hold palm…',
}

// test hook: lets automated browser tests feed synthetic landmarks into the 3D hands
;(window as unknown as { __m3d?: object }).__m3d = { hands: handStore, view, modelInfo }

const isPhone = () => window.matchMedia('(max-width: 760px)').matches

function initialQuery() {
  const p = new URLSearchParams(location.hash.slice(1))
  return p.get('q') ?? 'water'
}

export default function App() {
  const [input, setInput] = useState('')
  const [subject, setSubject] = useState<Subject | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [buildKey, setBuildKey] = useState(0)
  const [paused, setPaused] = useState(false)
  const [autoSpin, setAutoSpin] = useState(true)
  const [labels, setLabels] = useState(true)
  const [dipoleOn, setDipoleOn] = useState(true)
  const [camOn, setCamOn] = useState(false)
  const [tracking, setTracking] = useState<TrackingStatus>({ state: 'loading', hands: 0 })
  const [handStyle, setHandStyle] = useState<HandStyle>(() => (localStorage.getItem('m3d-hand-style') === 'hologram' ? 'hologram' : 'realistic'))
  // stable callbacks so frequent hand-state updates don't re-render the 3D scene
  const togglePause = useCallback(() => setPaused((p) => !p), [])
  const resetAndResume = useCallback(() => { resetView(); setPaused(false) }, [])
  const rebuild = useCallback(() => { setBuildKey((k) => k + 1); setPaused(false) }, [])
  const [sound, setSound] = useState(soundEnabled)
  const [floatBack, setFloatBack] = useState(() => localStorage.getItem('m3d-float') === 'on')
  useEffect(() => {
    modelInfo.body.floatBack = floatBack
    localStorage.setItem('m3d-float', floatBack ? 'on' : 'off')
  }, [floatBack])
  const chooseStyle = (s: HandStyle) => {
    setHandStyle(s)
    localStorage.setItem('m3d-hand-style', s)
  }
  const [handState, setHandState] = useState<HandSceneState>({ action: 'none', palm: 0, hands: 0, tooltip: null })
  const [help, setHelp] = useState(() => !localStorage.getItem('m3d-help-seen'))
  const [cardOpen, setCardOpen] = useState(() => !isPhone())
  const [progress, setProgress] = useState(0)
  const abort = useRef<AbortController | null>(null)

  const show = useCallback(async (raw: string) => {
    const q = raw.trim()
    if (!q) return
    abort.current?.abort()
    setMessage(null)
    const local = resolveLocal(q)
    let res = local
    if (!res) {
      const ac = new AbortController()
      abort.current = ac
      setLoading(true)
      try {
        res = await resolvePubChem(q, ac.signal)
      } catch {
        return // aborted by a newer search
      } finally {
        if (abort.current === ac) setLoading(false)
      }
    }
    if (res.kind === 'notfound') {
      setMessage(`🤔 Couldn't find “${q}”. ${res.reason ?? 'Try an element (e.g. “Fe”, “oxygen”) or a compound (e.g. “H2O”, “methane”).'}`)
      return
    }
    setSubject(res.kind === 'element' ? { kind: 'element', element: res.element } : { kind: 'molecule', molecule: res.molecule })
    setBuildKey((k) => k + 1)
    setPaused(false)
    if (!isPhone()) setCardOpen(true)
    resetView()
    const label = res.kind === 'element' ? res.element.name : res.molecule.name
    history.replaceState(null, '', `#q=${encodeURIComponent(q)}`)
    document.title = `${label} · Molecule 3D`
  }, [])

  useEffect(() => {
    show(initialQuery())
  }, [show])

  const onVoice = useCallback(
    (text: string) => {
      const q = normalizeSpoken(text)
      setInput(q)
      show(q)
    },
    [show],
  )
  const speech = useSpeech(onVoice)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    show(input)
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  const random = () => {
    const el = ELEMENTS[Math.floor(Math.random() * ELEMENTS.length)]
    setInput(el.name)
    show(el.name)
  }

  const title =
    subject?.kind === 'element' ? `${subject.element.name} (${subject.element.symbol})` : subject?.kind === 'molecule' ? `${subject.molecule.name} · ${pretty(subject.molecule.formula)}` : ''

  return (
    <div className="app">
      <div className="canvas-wrap">
        <Scene subject={subject} buildKey={buildKey} paused={paused} autoSpin={autoSpin} showLabels={labels} showDipole={dipoleOn}
          onBuildProgress={setProgress} onTogglePause={togglePause}
          onResetView={resetAndResume} onRebuild={rebuild} onHandState={setHandState} handStyle={handStyle} />
      </div>

      <header className="topbar">
        <div className="brand">
          <span className="logo">⚛</span>
          <div>
            <h1>Molecule 3D</h1>
            <p>Build atoms &amp; molecules · voice · hand control</p>
          </div>
        </div>
        <div className="top-actions">
          {camOn && (
            <div className="hand-box">
              <span className={`hand-status ${tracking.state}`} data-testid="hand-status">
                <i />
                {tracking.state === 'loading' ? 'Starting hand tracking…' : tracking.state === 'error' ? tracking.error
                  : `Hand tracking: on · ${handState.hands} hand${handState.hands === 1 ? '' : 's'}${ACTION_TEXT[handState.action]}`}
              </span>
              <div className="seg" role="radiogroup" aria-label="Hand style" data-testid="hand-style">
                {(['realistic', 'hologram'] as const).map((s) => (
                  <button key={s} role="radio" aria-checked={handStyle === s} className={handStyle === s ? 'on' : ''} onClick={() => chooseStyle(s)}>
                    {s === 'realistic' ? '✋ Realistic' : '✨ Hologram'}
                  </button>
                ))}
              </div>
              <div className="seg" aria-label="Hand physics options">
                <button className={sound ? 'on' : ''} aria-pressed={sound} title="Sound on grab / release" data-testid="sound-toggle"
                  onClick={() => { setSoundEnabled(!sound); setSound(!sound) }}>{sound ? '🔊' : '🔇'}</button>
                <button className={floatBack ? 'on' : ''} aria-pressed={floatBack} title="After release the model floats back to the centre"
                  data-testid="float-toggle" onClick={() => setFloatBack((v) => !v)}>⤺ Float back</button>
              </div>
            </div>
          )}
          <button className={`btn ${camOn ? 'active' : ''}`} onClick={() => { unlockAudio(); setCamOn((v) => !v) }} data-testid="cam-toggle"
            aria-pressed={camOn}>
            ✋ {camOn ? <>Hand control: ON</> : <><span className="hide-sm">Enable hand control</span><span className="show-sm">Hands</span></>}
          </button>
          <button className="icon-btn" onClick={() => setHelp(true)} aria-label="How to use">?</button>
        </div>
      </header>

      {subject && (
        <div className="subject-title">
          <span>{title}</span>
          <div className="progress"><div style={{ width: `${progress * 100}%` }} /></div>
        </div>
      )}

      <aside className={`side ${cardOpen ? 'open' : ''}`}>
        <button className="sheet-handle" onClick={() => setCardOpen((v) => !v)} aria-label="Toggle info">
          {cardOpen ? 'Hide info ▾' : 'Show info ▴'}
        </button>
        <div className="side-scroll">
          {subject?.kind === 'element' && <ElementCard element={subject.element} />}
          {subject?.kind === 'molecule' && <MoleculeCard molecule={subject.molecule} />}
        </div>
      </aside>

      <div className="controls">
        <button className="icon-btn" title={paused ? 'Resume' : 'Pause'} onClick={() => setPaused((p) => !p)}>{paused ? '▶' : '❚❚'}</button>
        <button className="icon-btn" title="Replay build" onClick={() => { setBuildKey((k) => k + 1); setPaused(false) }}>↻</button>
        <button className="icon-btn" title="Reset view" onClick={resetView}>⌖</button>
        <button className={`icon-btn ${autoSpin ? 'on' : ''}`} title="Auto-rotate" onClick={() => setAutoSpin((v) => !v)}>⟳</button>
        {subject?.kind === 'molecule' && (
          <>
            <button className={`icon-btn ${labels ? 'on' : ''}`} title="Atom labels" onClick={() => setLabels((v) => !v)}>Aa</button>
            <button className={`icon-btn ${dipoleOn ? 'on' : ''}`} title="Dipole arrow" onClick={() => setDipoleOn((v) => !v)}>μ</button>
          </>
        )}
      </div>

      <div className="bottom">
        {message && <div className="toast" role="status">{message}</div>}
        {speech.error && <div className="toast warn">{speech.error}</div>}
        <form className="search" onSubmit={submit}>
          <input
            value={speech.listening ? speech.interim || 'Listening…' : input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type an element or compound: carbon, Na, H2O, methane…"
            aria-label="Element or compound"
            data-testid="search"
            enterKeyHint="go"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button type="button" className={`mic ${speech.listening ? 'rec' : ''}`} onClick={speech.listening ? speech.stop : speech.start}
            title={speechSupported() ? 'Speak (English)' : 'Voice input not supported in this browser'} aria-label="Voice input" data-testid="mic">
            🎙
          </button>
          <button type="submit" className="go" disabled={loading}>{loading ? '…' : 'Build'}</button>
        </form>
        <div className="chips">
          {CHIPS.map((c) => (
            <button key={c} className="chip" onClick={() => { setInput(c); show(c) }}>{pretty(c)}</button>
          ))}
          <button className="chip" onClick={random}>🎲 Random element</button>
        </div>
      </div>

      {paused && <div className="paused-badge">Paused</div>}
      {camOn && (
        <Suspense fallback={null}>
          <HandTracker onStatus={setTracking} />
        </Suspense>
      )}
      {handState.tooltip && (
        <div className="atom-tip" style={{ left: handState.tooltip.x, top: handState.tooltip.y }} data-testid="atom-tip">{handState.tooltip.text}</div>
      )}
      {handState.action === 'palm' && <div className="palm-ring" style={{ ['--p' as string]: handState.palm }}>🖐</div>}
      {help && <HelpOverlay onClose={() => { setHelp(false); localStorage.setItem('m3d-help-seen', '1') }} />}
    </div>
  )
}
