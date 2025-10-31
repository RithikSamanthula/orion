import { useEffect, useRef, useState } from 'react'

function App() {
  const [listening, setListening] = useState(false)
  const [transcript, setTranscript] = useState<string>('')
  const [intentJson, setIntentJson] = useState<string>('')
  const [hasKey, setHasKey] = useState<boolean>(false)
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false)
  const [openaiApiKey, setOpenaiApiKey] = useState<string>('')
  const [heyOrionEnabled, setHeyOrionEnabled] = useState<boolean>(false)
  const [displays, setDisplays] = useState<Array<{ id: number; scaleFactor: number; bounds: any; workArea: any }>>([])
  const [chosenDisplayId, setChosenDisplayId] = useState<number | undefined>(undefined)
  const [busy, setBusy] = useState<boolean>(false)
  const [error, setError] = useState<string>('')
  const [lang, setLang] = useState<'auto' | 'en' | 'hi' | 'es' | 'te'>('auto')
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const wakeRecorderRef = useRef<MediaRecorder | null>(null)
  const wakeStreamRef = useRef<MediaStream | null>(null)
  const [showSplash, setShowSplash] = useState(true)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    window.ipcRenderer
      .invoke('settings:get')
      .then((res: { hasKey: boolean; settings?: any }) => {
        setHasKey(res.hasKey)
        if (res.settings) {
          setHeyOrionEnabled(Boolean(res.settings.heyOrionEnabled))
          if (typeof res.settings.chosenDisplayId === 'number') setChosenDisplayId(res.settings.chosenDisplayId)
        }
      })
      .catch(() => setHasKey(false))
    window.ipcRenderer.invoke('displays:list').then((arr: any[]) => setDisplays(arr || [])).catch(() => setDisplays([]))
    const t = setTimeout(() => setShowSplash(false), 1200)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    function isEditableTarget(target: EventTarget | null): boolean {
      if (!(target instanceof HTMLElement)) return false
      const tag = target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return true
      if (target.isContentEditable) return true
      return false
    }

    function onKeyDown(e: KeyboardEvent) {
      if (!e.metaKey) return
      if (isEditableTarget(e.target)) return
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return

      const doc = document.documentElement
      const maxY = Math.max(0, doc.scrollHeight - window.innerHeight)
      const padding = 12
      let y = window.scrollY
      if (e.key === 'ArrowUp') {
        y = Math.min(maxY, padding)
      } else if (e.key === 'ArrowDown') {
        y = Math.max(0, maxY - padding)
      }
      e.preventDefault()
      window.scrollTo({ top: y, behavior: 'smooth' })
    }

    window.addEventListener('keydown', onKeyDown, { passive: false })
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const h = Math.ceil(el.scrollHeight)
      window.ipcRenderer.invoke('win:resize', 960, h)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [showSplash, settingsOpen, intentJson, error])

  useEffect(() => {
    const el = rootRef.current
    if (!el) return

    const onReqHide = async () => {
      try {
        el.classList.remove('overlay-show')
        el.classList.add('overlay-hide')
        await new Promise((r) => setTimeout(r, 220))
      } finally {
        try { await window.ipcRenderer.invoke('overlay:hide-done') } catch {}
        el.classList.remove('overlay-hide')
      }
    }

    const onShow = () => {
      el.classList.remove('overlay-hide')
      el.classList.add('overlay-show')
      setTimeout(() => el.classList.remove('overlay-show'), 260)
    }

    window.ipcRenderer.on('overlay:req-hide', onReqHide as any)
    window.ipcRenderer.on('overlay:show', onShow as any)
    return () => {
      window.ipcRenderer.off('overlay:req-hide', onReqHide as any)
      window.ipcRenderer.off('overlay:show', onShow as any)
    }
  }, [])

  async function saveKey() {
    setBusy(true)
    setError('')
    try {
      const payload: any = { heyOrionEnabled, chosenDisplayId }
      if (openaiApiKey && openaiApiKey.trim()) payload.openaiApiKey = openaiApiKey
      await window.ipcRenderer.invoke('settings:save', payload)
      setHasKey(true)
      setSettingsOpen(false)
    } catch (e: any) {
      setError(e?.message || 'Failed to save key')
    } finally {
      setBusy(false)
    }
  }

  async function parseIntent(): Promise<any | null> {
    setBusy(true)
    setError('')
    try {
      const res = await window.ipcRenderer.invoke('orion:parse', transcript, lang)
      setIntentJson(JSON.stringify(res, null, 2))
      return res
    } catch (e: any) {
      setError(e?.message || 'Parse error')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function executeIntent(payload?: any) {
    setBusy(true)
    setError('')
    try {
      const parsed = payload ?? (intentJson ? JSON.parse(intentJson) : null)
      if (!parsed) throw new Error('No intent to execute')
      const res = await window.ipcRenderer.invoke('orion:execute', parsed.intent || parsed)
      setIntentJson(JSON.stringify({ executed: true, result: res }, null, 2))
    } catch (e: any) {
      setError(e?.message || 'Execute error')
    } finally {
      try { await window.ipcRenderer.invoke('win:refocus') } catch {}
      setBusy(false)
    }
  }

  async function handleSend() {
    if (!transcript.trim()) return
    const parsed = await parseIntent()
    if (!parsed) return
    await executeIntent(parsed)
    setTranscript('')
  }

  async function startMic() {
    try {
      setError('')
      await window.ipcRenderer.invoke('stt:start')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      const mr = new MediaRecorder(stream, { mimeType: 'audio/webm' })
      mediaRecorderRef.current = mr
      mr.ondataavailable = async (e) => {
        if (e.data && e.data.size > 0) {
          const buf = await e.data.arrayBuffer()
          window.ipcRenderer.send('stt:chunk', buf)
        }
      }
      mr.onstop = async () => {
        try {
          const res = await window.ipcRenderer.invoke('stt:finalize')
          if (res?.text) setTranscript(res.text)
        } catch (e: any) {
          setError(e?.message || 'STT error')
        } finally {
          mediaStreamRef.current?.getTracks().forEach((t) => t.stop())
          mediaStreamRef.current = null
        }
      }
      mr.start(250) // small chunks
      setListening(true)
    } catch (e: any) {
      setError(e?.message || 'Mic permission error')
    }
  }

  function stopMic() {
    try {
      mediaRecorderRef.current?.stop()
    } catch {}
    setListening(false)
  }

  useEffect(() => {
    if (!heyOrionEnabled || !hasKey) {
      try { wakeRecorderRef.current?.stop() } catch {}
      try { wakeStreamRef.current?.getTracks().forEach((t) => t.stop()) } catch {}
      wakeRecorderRef.current = null
      wakeStreamRef.current = null
      return
    }
    if (listening) return

    let cancelled = false
    let audioCtx: AudioContext | null = null
    let analyser: AnalyserNode | null = null
    let dataArray: Uint8Array | null = null
    let lastLoudTs = 0
    let sampleIv: any = null
    const startWake = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }
        wakeStreamRef.current = stream
        // Let Chromium choose best codec/container
        const mr = new MediaRecorder(stream)
        wakeRecorderRef.current = mr
        // Simple energy gate using WebAudio Analyser
        try {
          audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)()
          const source = audioCtx.createMediaStreamSource(stream)
          analyser = audioCtx.createAnalyser()
          analyser.fftSize = 1024
          source.connect(analyser)
          dataArray = new Uint8Array(analyser.fftSize)
          sampleIv = setInterval(() => {
            if (!analyser || !dataArray) return
            analyser.getByteTimeDomainData(dataArray)
            // Compute simple RMS around 128 bias
            let sum = 0
            for (let i = 0; i < dataArray.length; i++) {
              const v = (dataArray[i] - 128) / 128
              sum += v * v
            }
            const rms = Math.sqrt(sum / dataArray.length)
            if (rms > 0.04) { // threshold ~ -28 dBFS
              lastLoudTs = Date.now()
            }
          }, 200)
        } catch {}
        mr.ondataavailable = async (e) => {
          if (!e.data || e.data.size === 0) return
          try {
            // Only send if there was recent energy
            const recentlyLoud = Date.now() - lastLoudTs < 700
            if (!recentlyLoud) {
              console.log('[wake] skip silent chunk')
              return
            }
            const buf = await e.data.arrayBuffer()
            const res = await window.ipcRenderer.invoke('wake:detect', buf)
            console.log('[wake] detect result', res)
            if (res?.ok && res.detected && !listening) {
              try { mr.stop() } catch {}
              try { stream.getTracks().forEach((t) => t.stop()) } catch {}
              wakeRecorderRef.current = null
              wakeStreamRef.current = null
              // Cleanup audio context
              try { clearInterval(sampleIv) } catch {}
              if (audioCtx) { try { audioCtx.close() } catch {} }
              analyser = null; dataArray = null; audioCtx = null
              startMic()
            }
          } catch (err) {
            console.log('[wake] detect error', err)
          }
        }
        mr.start(1500)
      } catch (e: any) {
        // ignore mic permission errors here; user can still use manual mic
      }
    }
    startWake()
    return () => {
      cancelled = true
      try { wakeRecorderRef.current?.stop() } catch {}
      try { wakeStreamRef.current?.getTracks().forEach((t) => t.stop()) } catch {}
      try { clearInterval(sampleIv) } catch {}
      if (audioCtx) { try { audioCtx.close() } catch {} }
      analyser = null; dataArray = null; audioCtx = null
      wakeRecorderRef.current = null
      wakeStreamRef.current = null
    }
  }, [heyOrionEnabled, listening, hasKey])

  return (
    <div ref={rootRef} className="w-full p-4">
      {showSplash ? (
        <div className="app-drag mx-auto flex h-16 max-w-5xl items-center justify-center gap-3 rounded-full border border-white/10 bg-neutral-900/70 px-4 shadow-2xl backdrop-blur splash-enter splash-pulse">
          <span className="text-2xl leading-none">⎈</span>
          <div className="text-lg font-semibold tracking-wide">OrionAgent</div>
        </div>
      ) : (
      <div className="app-drag mx-auto flex h-16 max-w-5xl items-center gap-3 rounded-full border border-white/10 bg-neutral-900/60 px-4 shadow-2xl backdrop-blur bar-enter">
        <div className="flex items-center gap-2 pr-2">
          <span className="text-base leading-none">⎈</span>
          <div className="text-xs text-neutral-300 leading-4">
            <div className="font-semibold">Orion</div>
            <div className="opacity-70">{hasKey ? 'Ready' : 'No API key'}</div>
          </div>
        </div>

        <button
          className={`app-no-drag h-9 w-9 shrink-0 rounded-full ${listening ? 'bg-red-600' : 'bg-white/10 hover:bg-white/20'}`}
          title={listening ? 'Stop recording' : 'Start recording'}
          onClick={() => (listening ? stopMic() : startMic())}
        >
          {listening ? '■' : '▢'}
        </button>

        <div className="flex-1">
          <textarea
            className="app-no-drag h-10 w-full resize-none rounded-full border border-white/10 bg-neutral-800/40 px-4 py-2 text-sm outline-none focus:border-white/20"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="Type your command or speak... (Enter = newline, Shift+Enter = send)"
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && e.shiftKey) {
                e.preventDefault()
                try { await window.ipcRenderer.invoke('win:defocus') } catch {}
                handleSend()
              }
            }}
          />
        </div>

        <button
          className="app-no-drag h-9 rounded-md bg-blue-600 px-4 text-sm font-medium hover:bg-blue-500 disabled:opacity-50"
          onClick={async () => { try { await window.ipcRenderer.invoke('win:defocus') } catch {} handleSend() }}
          disabled={busy || !hasKey || !transcript.trim()}
          title="Send (Shift+Enter)"
        >
          ↑
        </button>

        <select
          className="app-no-drag h-9 rounded-md border border-white/10 bg-neutral-800/60 px-2 text-xs"
          value={lang}
          onChange={(e) => setLang(e.target.value as any)}
          title="Language hint"
        >
          <option value="auto">AUTO</option>
          <option value="en">EN</option>
          <option value="hi">HI</option>
          <option value="es">ES</option>
          <option value="te">TE</option>
        </select>

        <button
          className={`app-no-drag h-9 rounded-md px-3 text-xs ${hasKey ? 'bg-white/10 hover:bg-white/20' : 'bg-amber-600 hover:bg-amber-500'}`}
          onClick={() => setSettingsOpen((v) => !v)}
          title={hasKey ? 'Settings' : 'Add API Key'}
        >
          ⚙
        </button>

        <button
          className="app-no-drag h-9 w-9 shrink-0 rounded-full bg-red-700/40 hover:bg-red-700/60 text-red-200 border border-red-500/30"
          onClick={async () => { try { await window.ipcRenderer.invoke('app:quit') } catch {} }}
          title="Quit Orion"
        >
          ⏻
        </button>
      </div>
      )}

      {/* Inline expanding settings panel */}
      <div className={`app-no-drag mx-auto w-full max-w-5xl rounded-xl border border-white/10 bg-neutral-900/70 p-4 mt-2 settings-panel ${settingsOpen ? 'open' : ''}`}>
        <div className="mb-3 text-base font-semibold">OpenAI API Key</div>
        <input
          type="password"
          className="w-full rounded-md border border-neutral-700 bg-neutral-900 p-2 text-sm outline-none focus:border-neutral-500"
          value={openaiApiKey}
          onChange={(e) => setOpenaiApiKey(e.target.value)}
          placeholder="sk-..."
        />
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" className="accent-blue-600" checked={heyOrionEnabled} onChange={(e) => setHeyOrionEnabled(e.target.checked)} />
            <span>Enable "Hey Orion" (wake word)</span>
          </label>
          <div className="text-xs">
            <div className="mb-1">Display</div>
            <select
              className="w-full rounded-md border border-white/10 bg-neutral-800/60 px-2 py-1.5 text-xs"
              value={typeof chosenDisplayId === 'number' ? String(chosenDisplayId) : ''}
              onChange={async (e) => {
                const id = e.target.value ? Number(e.target.value) : undefined
                setChosenDisplayId(id)
                if (id != null) {
                  try { await window.ipcRenderer.invoke('win:moveToDisplay', id) } catch {}
                }
              }}
            >
              <option value="">System default</option>
              {displays.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  Display {d.id} ({d.workArea.width}×{d.workArea.height})
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            className="rounded-md px-3 py-1.5 text-xs font-medium hover:bg-neutral-700"
            onClick={() => setSettingsOpen(false)}
          >
            Close
          </button>
          <button
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium hover:bg-emerald-500 disabled:opacity-50"
            onClick={saveKey}
            disabled={busy}
          >
            Save
          </button>
        </div>
      </div>

      {!!intentJson && !showSplash && (
        <div className="mx-auto mt-3 w-full max-w-5xl overflow-hidden rounded-xl border border-white/10 bg-neutral-900/60 p-3 text-xs">
          <div className="mb-1 text-neutral-400">Intent</div>
          <pre className="max-h-48 overflow-auto">{intentJson}</pre>
        </div>
      )}
      {!!error && !showSplash && (
        <div className="mx-auto mt-2 max-w-5xl text-xs text-red-400">{error}</div>
      )}
    </div>
  )

}

export default App
