import { useCallback, useEffect, useRef, useState } from 'react'

// Minimal typing for the (prefixed) Web Speech API
interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  continuous: boolean
  start(): void
  stop(): void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}
type Ctor = new () => SpeechRecognitionLike

function getCtor(): Ctor | null {
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const speechSupported = () => typeof window !== 'undefined' && !!getCtor()

/** English speech-to-text. onFinal receives the final transcript. */
export function useSpeech(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<SpeechRecognitionLike | null>(null)

  const start = useCallback(() => {
    const C = getCtor()
    if (!C) {
      setError('Voice input is not supported in this browser (try Chrome or Edge).')
      return
    }
    rec.current?.stop()
    const r = new C()
    r.lang = 'en-US'
    r.interimResults = true
    r.maxAlternatives = 1
    r.continuous = false
    r.onresult = (e) => {
      const res = e.results[e.results.length - 1]
      const text = res[0].transcript
      if (res.isFinal) {
        setInterim('')
        onFinal(text)
      } else setInterim(text)
    }
    r.onerror = (e) => {
      setError(e.error === 'not-allowed' ? 'Microphone permission denied.' : e.error === 'no-speech' ? 'No speech heard — try again.' : `Voice error: ${e.error}`)
    }
    r.onend = () => {
      if (rec.current === r) setListening(false)
    }
    rec.current = r
    setError(null)
    setInterim('')
    setListening(true)
    r.start()
  }, [onFinal])

  const stop = useCallback(() => rec.current?.stop(), [])
  useEffect(() => () => rec.current?.stop(), [])
  return { listening, interim, error, start, stop }
}
