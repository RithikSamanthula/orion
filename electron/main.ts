ipcMain.handle('displays:list', async () => {
  try {
    const arr = screen.getAllDisplays().map((d) => ({ id: d.id, scaleFactor: d.scaleFactor, bounds: d.bounds, workArea: d.workArea }))
    return arr
  } catch (e) {
    return []
  }
})

ipcMain.handle('wake:detect', async (_e, chunk: ArrayBuffer) => {
  const client = getOpenAIClient()
  const tmp = path.join(os.tmpdir(), `orion-wake-${Date.now()}-${Math.random().toString(36).slice(2)}.webm`)
  try {
    const buf = Buffer.from(chunk)
    fs.writeFileSync(tmp, buf)
    const fileStream = fs.createReadStream(tmp)
    const res = await client.audio.transcriptions.create({ file: fileStream as any, model: 'whisper-1', response_format: 'json' })
    const text = ((res as any).text || '').trim().toLowerCase()
    // Allow small punctuation between words, e.g., "hey, orion"
    const detected = /\bhey[\s,.;:!\-]*orion\b/.test(text)
    if (process.env.VITE_DEV_SERVER_URL) {
      try { console.log('[wake] transcript:', text, 'detected:', detected) } catch {}
    }
    return { ok: true, detected, text }
  } catch (e) {
    return { ok: false, error: String(e) }
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
})

ipcMain.handle('win:moveToDisplay', (_e, displayId: number) => {
  try {
    centerOnDisplay(displayId)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
})

function centerOnDisplay(displayId: number) {
  if (!win) return
  const d = screen.getAllDisplays().find((x) => x.id === displayId) || screen.getPrimaryDisplay()
  const [w] = win.getSize()
  const x = Math.round((d.workArea.x || 0) + (d.workArea.width - w) / 2)
  const y = Math.round((d.workArea.y || 0) + Math.max(0, 12))
  win.setPosition(x, y)
}
import { app, BrowserWindow, ipcMain, shell, globalShortcut, screen, clipboard } from 'electron'
import 'dotenv/config'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { exec } from 'node:child_process'
import OpenAI from 'openai'
import { OrionResponse, OrionIntent as OrionIntentSchema } from '../shared/schema'
import type { OrionIntent } from '../shared/schema'
// nut-js is optional; we lazy-load it when available

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.mjs
// │
process.env.APP_ROOT = path.join(__dirname, '..')

// 🚧 Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

let win: BrowserWindow | null

function createWindow() {
  win = new BrowserWindow({
    width: 960,
    height: 84,
    resizable: true,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    movable: true,
    show: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    icon: path.join(process.env.VITE_PUBLIC, 'electron-vite.svg'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
    },
  })

// Renderer confirms scale-out finished; hide and show toast
ipcMain.handle('overlay:hide-done', async () => {
  try { win?.hide() } catch {}
  try { await showHideToast(4200) } catch {}
  return { ok: true }
})

async function showHideToast(durationMs = 4000) {
  const d = screen.getPrimaryDisplay()
  const pad = 16
  const width = 320
  const height = 80
  const x = Math.round((d.workArea.x || 0) + d.workArea.width - width - pad)
  const y = Math.round((d.workArea.y || 0) + pad)
  const toast = new BrowserWindow({
    width,
    height,
    x,
    y,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
  })
  const html = `<!DOCTYPE html>
  <html>
    <head>
      <meta charset='utf-8' />
      <style>
        :root { --bg: rgba(24,24,27,0.9); --fg: #e5e7eb; --accent: #3b82f6; --muted: #9ca3af; }
        html,body { margin:0; padding:0; }
        body { background: transparent; font-family: -apple-system, system-ui, Segoe UI, Roboto, sans-serif; }
        .card {
          backdrop-filter: saturate(1.2) blur(8px);
          background: var(--bg);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 12px;
          padding: 12px 14px;
          color: var(--fg);
          box-shadow: 0 10px 30px rgba(0,0,0,0.35);
          transform-origin: top right;
          animation: toastIn 180ms cubic-bezier(0.22,1,0.36,1) both;
        }
        .title { font-size: 13px; font-weight: 600; letter-spacing: .2px; }
        .desc { font-size: 12px; opacity: 0.8; margin-top: 4px; color: var(--muted); }
        .bar { height: 4px; background: rgba(255,255,255,0.12); border-radius: 999px; overflow: hidden; margin-top: 10px; }
        .fill { height: 100%; background: linear-gradient(90deg, #60a5fa, #3b82f6); width: 100%; transform-origin: left; animation: countdown var(--dur) linear forwards; }
        @keyframes countdown { from { width: 100% } to { width: 0% } }
        @keyframes toastIn { from { opacity: 0; transform: translateY(-6px) scale(0.98) } to { opacity: 1; transform: translateY(0) scale(1) } }
        @keyframes toastOut { to { opacity: 0; transform: translateY(-6px) scale(0.98) } }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="title">Overlay hidden</div>
        <div class="desc">Press Cmd+Shift+O to unhide</div>
        <div class="bar"><div class="fill"></div></div>
      </div>
      <script>
        const dur = ${Math.max(1000, durationMs)};
        document.documentElement.style.setProperty('--dur', dur + 'ms');
        setTimeout(() => { window.close() }, dur + 120);
      </script>
    </body>
  </html>`
  await toast.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent(html))
  toast.setOpacity(0)
  toast.showInactive()
  let o = 0
  const step = 0.16
  const iv = setInterval(() => {
    if (toast.isDestroyed()) { clearInterval(iv); return }
    o = Math.min(1, o + step)
    toast.setOpacity(o)
    if (o >= 1) clearInterval(iv)
  }, 16)
  setTimeout(() => { try { if (!toast.isDestroyed()) toast.close() } catch {} }, durationMs + 500)
}
  win.setFocusable(true)
  try {
    const s = readSettings()
    if (s?.chosenDisplayId != null) {
      centerOnDisplay(s.chosenDisplayId)
    } else {
      win.center()
    }
  } catch {
    win.center()
  }

  // Test active push message to Renderer-process.
  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('main-process-message', (new Date).toLocaleString())
    if (!win) return
    win.setOpacity(0)
    win.show()
    // Smooth fade-in
    let o = 0
    const step = 0.08
    const iv = setInterval(() => {
      if (!win) { clearInterval(iv); return }
      o = Math.min(1, o + step)
      win.setOpacity(o)
      if (o >= 1) clearInterval(iv)
    }, 16)
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    // win.loadFile('dist/index.html')
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }

}

  // Quit when all windows are closed, except on macOS. There, it's common
  // for applications and their menu bar to stay active until the user quits
  // explicitly with Cmd + Q.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
      win = null
    }
  })

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

app.whenReady().then(() => {
  createWindow()

  // Toggle overlay visibility
  globalShortcut.register('CommandOrControl+Shift+O', () => {
    if (!win) return
    if (win.isVisible()) {
      // Request renderer to animate scale-out before hiding
      try { win.webContents.send('overlay:req-hide') } catch {}
      // Fallback: force hide after 400ms if renderer does not respond
      setTimeout(() => { try { win?.hide() } catch {} }, 400)
    } else {
      // Show and trigger scale-in animation
      win.show()
      win.focus()
      try { win.webContents.send('overlay:show') } catch {}
    }
  })

  // Smooth move helper
  function animateMove(dx: number, dy: number) {
    if (!win) return
    const steps = 6
    const [startX, startY] = win.getPosition()
    let n = 0
    const interval = setInterval(() => {
      if (!win) { clearInterval(interval); return }
      n += 1
      const x = Math.round(startX + (dx * n) / steps)
      const y = Math.round(startY + (dy * n) / steps)
      win.setPosition(x, y)
      if (n >= steps) clearInterval(interval)
    }, 12)
  }

  const step = 24
  globalShortcut.register('CommandOrControl+Left', () => animateMove(-step, 0))
  globalShortcut.register('CommandOrControl+Right', () => animateMove(step, 0))
  globalShortcut.register('CommandOrControl+Up', () => animateMove(0, -step))
  globalShortcut.register('CommandOrControl+Down', () => animateMove(0, step))

  globalShortcut.register('CommandOrControl+Shift+T', async () => {
    try {
      await typeTextAction('Hello from Orion')
    } catch (e) {
      console.error(e)
    }
  })

  globalShortcut.register('CommandOrControl+Shift+S', async () => {
    try {
      const nut = await getNut()
      if (nut) {
        await nut.mouse.scrollDown(300)
      } else if (await hasCliClick()) {
        await cliclickScroll(0, 300)
      }
    } catch (e) {
      console.error(e)
    }
  })

  // One-time auto-trigger to prompt macOS Accessibility on first run
  setTimeout(async () => {
    try {
      await typeTextAction('Hello from Orion')
      const nut = await getNut()
      if (nut) {
        await nut.mouse.scrollDown(300)
      } else if (await hasCliClick()) {
        await cliclickScroll(0, 300)
      }
    } catch (e) {
      console.error(e)
    }
  }, 1200)
})

// Allow renderer to request window resize (expand/collapse overlay)
ipcMain.handle('win:resize', (_e, width: number, height: number) => {
  if (!win) return { ok: false }
  try {
    const w = Math.max(320, Math.round(width || 0))
    const h = Math.max(60, Math.round(height || 0))
    win.setSize(w, h, true)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
})

ipcMain.handle('win:defocus', async () => {
  if (!win) return { ok: false }
  try {
    try { win.blur() } catch {}
    try { win.hide() } catch {}
    // After hiding, click center of primary display to focus underlying app
    try {
      const d = screen.getPrimaryDisplay()
      const bx = d.bounds.x || 0
      const by = d.bounds.y || 0
      const cx = Math.round(bx + d.bounds.width / 2)
      const cy = Math.round(by + d.bounds.height / 2)
      const nut = await getNut()
      if (nut) {
        await nut.mouse.setPosition({ x: cx, y: cy })
        await nut.mouse.click(nut.Button.LEFT)
      } else if (await hasCliClick()) {
        await cliclickMove(cx, cy)
        await cliclickClick('left')
      }
    } catch {}
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
})

ipcMain.handle('win:refocus', async () => {
  if (!win) return { ok: false }
  try {
    await refocusOverlay()
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
})

// Allow renderer to quit the application
ipcMain.handle('app:quit', async () => {
  try {
    app.quit()
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
})

// ---------------- Orion Settings & IPC ----------------

type OrionSettings = {
  openaiApiKey?: string
  heyOrionEnabled?: boolean
  chosenDisplayId?: number
}

function getSettingsPath() {
  const dir = app.getPath('userData')
  return path.join(dir, 'settings.json')
}

function readSettings(): OrionSettings {
  try {
    const p = getSettingsPath()
    if (!fs.existsSync(p)) return {}
    const raw = fs.readFileSync(p, 'utf-8')
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

function writeSettings(s: OrionSettings) {
  const p = getSettingsPath()
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, JSON.stringify(s, null, 2))
  } catch (e) {
    console.error('Failed to write settings', e)
  }
}

ipcMain.handle('settings:get', async () => {
  const envKey = process.env.OPENAI_API_KEY
  const s = readSettings()
  return { hasKey: Boolean(envKey || s.openaiApiKey), settings: s }
})

ipcMain.handle('settings:save', async (_e, payload: OrionSettings) => {
  const current = readSettings()
  const next = { ...current, ...payload }
  writeSettings(next)
  try {
    if (typeof next.chosenDisplayId === 'number') centerOnDisplay(next.chosenDisplayId)
  } catch {}
  return { ok: true }
})

// ---------------- History ----------------

type OrionHistoryItem = {
  ts: string
  transcript?: string
  intent?: unknown
  result?: unknown
}

function getHistoryPath() {
  const dir = app.getPath('userData')
  return path.join(dir, 'history.json')
}

function appendHistory(item: OrionHistoryItem) {
  const p = getHistoryPath()
  let arr: OrionHistoryItem[] = []
  try {
    if (fs.existsSync(p)) arr = JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch {}
  arr.unshift(item)
  arr = arr.slice(0, 100)
  try {
    fs.writeFileSync(p, JSON.stringify(arr, null, 2))
  } catch {}
}

ipcMain.handle('history:list', async () => {
  try {
    const p = getHistoryPath()
    if (!fs.existsSync(p)) return []
    return JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch {
    return []
  }
})

function getOpenAIClient() {
  const envKey = process.env.OPENAI_API_KEY
  const s = readSettings()
  const key = envKey || s.openaiApiKey
  if (!key) throw new Error('Missing OPENAI_API_KEY')
  return new OpenAI({ apiKey: key })
}

const PROMPT_SYSTEM = `You convert user instructions in any language (English, Hindi, Spanish) into a single valid JSON object.

Return an object that matches this TypeScript type exactly:

type OrionIntent =
  | { type: "open_app"; appName: string }
  | { type: "open_url"; url: string }
  | { type: "create_file"; filename: string; directory?: string }
  | { type: "create_folder"; folderName: string; directory?: string }
  | { type: "open_path"; path: string }
  | { type: "type_text"; text: string }
  | { type: "key_combo"; keys: string[] }
  | { type: "mouse_move"; x: number; y: number }
  | { type: "mouse_click"; button: "left" | "right" | "middle"; double?: boolean }
  | { type: "mouse_scroll"; x?: number; y?: number }

type OrionResponse = {
  intent: OrionIntent;
  confidence: number; // 0..1
  reason?: string;
  needsConfirmation?: boolean;
}

Rules:
- Only use whitelisted types above.
- Prefer standard macOS directories if unspecified (Desktop/Documents/Downloads).
- If unsure, set needsConfirmation=true with a short reason.
- Output ONLY valid JSON (no markdown, no comments, no extra keys).`

ipcMain.handle('orion:parse', async (_e, transcript: string, langHint?: string) => {
  const tnorm = (transcript || '').trim().toLowerCase()
  const quickMap: Record<string, string[]> = {
    copy: ['cmd', 'c'],
    paste: ['cmd', 'v'],
    cut: ['cmd', 'x'],
  }
  if (quickMap[tnorm]) {
    const quick = { intent: { type: 'key_combo', keys: quickMap[tnorm] }, confidence: 1 }
    const check = OrionResponse.safeParse(quick)
    if (check.success) {
      appendHistory({ ts: new Date().toISOString(), transcript, intent: check.data })
      return check.data
    }
  }

  // Generative fast-path: message / mensaje
  const msgMatch = (transcript || '').match(
    /^(?:\s)*(?:generate|write|type|escribe|redacta|genera|crea)\s+(?:a\s+|un\s+)?(?:message|mensaje)\s*(?:(?:to|para|a)\s+([^]+?))?(?:\s+(?:about|sobre|acerca\s+de)\s+([^]+))?$/i
  )
  if (msgMatch) {
    const recipientRaw = (msgMatch[1] || '').trim()
    const topicRaw = (msgMatch[2] || '').trim()
    const recipient = recipientRaw || 'friend'
    const topic = topicRaw || 'your recent request'
    const client = getOpenAIClient()
    const sys = 'You are an assistant that writes clear, complete, and polite messages in the SAME LANGUAGE as the instruction. Aim for 180-280 words with full sentences and complete thoughts.'
    const user = `Recipient: ${recipient}\nTopic: ${topic}\nWrite a complete, courteous message body addressed to the recipient.`
    const res2 = await client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.5 })
    const body2 = res2.choices[0]?.message?.content?.trim() || ''
    const quick = { intent: { type: 'type_text', text: body2 }, confidence: 0.95, reason: `Generated message to ${recipient} about ${topic}` }
    const check = OrionResponse.safeParse(quick)
    if (check.success) {
      appendHistory({ ts: new Date().toISOString(), transcript, intent: check.data })
      return check.data
    }
  }

  // Generative fast-path: "type/write a story about ..."
  const storyMatch = (transcript || '').match(
    /^(?:\s)*(?:(?:type|write)|(?:escribe|redacta|genera|crea))(?:\s+(?:a\s+|una\s+)?)?(?:story|historia|cuento)\s+(?:about|sobre|acerca\s+de)\s+(.+)$/i
  )
  if (storyMatch && storyMatch[1]) {
    const topic = storyMatch[1].trim()
    const client = getOpenAIClient()
    const sys = 'You are a creative writer. Write a vivid, engaging short story between 150 and 250 words. No preface, no title, just the story.'
    const user = `Write a short story about: ${topic}`
    const res = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature: 0.9,
    })
    const story = res.choices[0]?.message?.content?.trim() || ''
    const quick = { intent: { type: 'type_text', text: story }, confidence: 0.95, reason: `Generated story about ${topic}` }
    const check = OrionResponse.safeParse(quick)
    if (check.success) {
      appendHistory({ ts: new Date().toISOString(), transcript, intent: check.data })
      return check.data
    }
  }

  // Generative fast-path: poem / poema
  const poemMatch = (transcript || '').match(
    /^(?:\s)*(?:generate|write|type|escribe|redacta|genera|crea)(?:\s+(?:a\s+|un\s+)?)?(?:poem|poema)(?:\s+(?:about|sobre|acerca\s+de)\s+(.+))?$/i
  )
  if (poemMatch) {
    const topic = (poemMatch[1] || 'the requested theme').trim()
    const client = getOpenAIClient()
    const sys = 'You are a poet. Write a vivid, engaging poem of 8-14 lines. No preface or title.'
    const user = `Poem about: ${topic}`
    const res = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature: 0.9,
    })
    const poem = res.choices[0]?.message?.content?.trim() || ''
    const quick = { intent: { type: 'type_text', text: poem }, confidence: 0.95, reason: `Generated poem about ${topic}` }
    const check = OrionResponse.safeParse(quick)
    if (check.success) {
      appendHistory({ ts: new Date().toISOString(), transcript, intent: check.data })
      return check.data
    }
  }

  const client = getOpenAIClient()
  const hint = langHint && langHint !== 'auto' ? `Language hint: ${langHint}` : 'Language hint: auto'
  const user = `${hint}\nUser text: "${transcript}"\nRespond with JSON that matches OrionResponse.`
  const res = await client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: PROMPT_SYSTEM },
      { role: 'user', content: user },
    ],
    temperature: 0.2,
    response_format: { type: 'json_object' },
  })
  const content = res.choices[0]?.message?.content || ''
  let json
  try {
    json = JSON.parse(content)
  } catch (e) {
    throw new Error('Model did not return valid JSON')
  }
  // Helper to normalize intent fields from common model variants
  const normalizeIntent = (obj: any): any => {
    if (!obj || typeof obj !== 'object') throw new Error('Invalid intent')
    const t = String(obj.type || '').trim()
    switch (t) {
      case 'open_url': {
        let url = String(obj.url || '')
        if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url
        return { type: 'open_url', url }
      }
      case 'open_app':
        return { type: 'open_app', appName: String(obj.appName || obj.name || '') }
      case 'create_file':
        return { type: 'create_file', filename: String(obj.filename || obj.name || ''), directory: obj.directory ? String(obj.directory) : undefined }
      case 'create_folder':
        return { type: 'create_folder', folderName: String(obj.folderName || obj.name || ''), directory: obj.directory ? String(obj.directory) : undefined }
      case 'open_path':
        return { type: 'open_path', path: String(obj.path || '') }
      case 'type_text':
        return { type: 'type_text', text: String(obj.text || '') }
      case 'key_combo': {
        let keys = obj.keys
        if (typeof keys === 'string') keys = keys.split(/[+,\s-]+/).filter(Boolean)
        if (!Array.isArray(keys)) keys = []
        keys = keys.map((k: any) => String(k)).filter(Boolean)
        return { type: 'key_combo', keys }
      }
      case 'mouse_move':
        return { type: 'mouse_move', x: Math.round(Number(obj.x ?? 0)), y: Math.round(Number(obj.y ?? 0)) }
      case 'mouse_click': {
        const btn = (obj.button || '').toString().toLowerCase()
        const button = btn === 'right' ? 'right' : btn === 'middle' ? 'middle' : 'left'
        const double = obj.double != null ? Boolean(obj.double) : undefined
        return { type: 'mouse_click', button, double }
      }
      case 'mouse_scroll': {
        const x = obj.x != null ? Math.round(Number(obj.x)) : undefined
        const y = obj.y != null ? Math.round(Number(obj.y)) : undefined
        return { type: 'mouse_scroll', x, y }
      }
      default:
        throw new Error('Unknown type')
    }
  }

  const normalizeToResponse = (obj: any): any | null => {
    try {
      if (obj && typeof obj === 'object' && 'intent' in obj) {
        const intent = normalizeIntent((obj as any).intent)
        let confidence = Number((obj as any).confidence)
        if (!Number.isFinite(confidence)) confidence = 0.8
        confidence = Math.max(0, Math.min(1, confidence))
        const out = { intent, confidence } as any
        if (typeof (obj as any).reason === 'string') out.reason = (obj as any).reason
        if (typeof (obj as any).needsConfirmation === 'boolean') out.needsConfirmation = (obj as any).needsConfirmation
        const check = OrionResponse.safeParse(out)
        return check.success ? check.data : null
      } else {
        const intent = normalizeIntent(obj)
        const out = { intent, confidence: 0.8 }
        const check = OrionResponse.safeParse(out)
        return check.success ? check.data : null
      }
    } catch {
      return null
    }
  }

  // Try normalization first
  const normalized = normalizeToResponse(json)
  if (normalized) {
    // Generative echo check applies if intent is type_text
    const maybeText = (normalized.intent as any)?.text
    const said = (transcript || '').trim().toLowerCase()
    const isEcho = typeof maybeText === 'string' && maybeText.trim().toLowerCase() === said
    const isGenerative =
      /\b(poem|story|email|message|poema|historia|cuento|correo|mensaje)\b/.test(said) &&
      /\b(type|write|generate|escribe|redacta|genera|crea)\b/.test(said)
    if (isEcho && isGenerative) {
      const s = (transcript || '')
      // Story
      const sm = s.match(/^(?:\s)*(?:(?:type|write)|(?:escribe|redacta|genera|crea))(?:\s+(?:a\s+|una\s+)?)?(?:story|historia|cuento)\s+(?:about|sobre|acerca\s+de)\s+(.+)$/i)
      if (sm && sm[1]) {
        const topic = sm[1].trim()
        const client = getOpenAIClient()
        const sys = 'You are a creative writer. Write a vivid, engaging short story between 150 and 250 words. No preface, no title, just the story.'
        const user = `Write a short story about: ${topic}`
        const res2 = await client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.9 })
        const story2 = res2.choices[0]?.message?.content?.trim() || ''
        const fixed = { intent: { type: 'type_text', text: story2 }, confidence: 0.95 }
        appendHistory({ ts: new Date().toISOString(), transcript, intent: fixed })
        return fixed
      }
      // Poem
      const pm = s.match(/^(?:\s)*(?:generate|write|type|escribe|redacta|genera|crea)(?:\s+(?:a\s+|un\s+)?)?(?:poem|poema)(?:\s+(?:about|sobre|acerca\s+de)\s+(.+))?$/i)
      if (pm) {
        const topic = (pm[1] || 'the requested theme').trim()
        const client = getOpenAIClient()
        const sys = 'You are a poet. Write a vivid, engaging poem of 8-14 lines. No preface or title.'
        const user = `Poem about: ${topic}`
        const res2 = await client.chat.completions.create({
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: user },
          ],
          temperature: 0.9,
        })
        const poem2 = res2.choices[0]?.message?.content?.trim() || ''
        const fixed = { intent: { type: 'type_text', text: poem2 }, confidence: 0.95 }
        appendHistory({ ts: new Date().toISOString(), transcript, intent: fixed })
        return fixed
      }
      // Message
      const mm = s.match(/^(?:\s)*(?:generate|write|type|escribe|redacta|genera|crea)\s+(?:a\s+|un\s+)?(?:message|mensaje)\s*(?:(?:to|para|a)\s+([^]+?))?(?:\s+(?:about|sobre|acerca\s+de)\s+([^]+))?$/i)
      if (mm) {
        const recipientRaw = (mm[1] || '').trim()
        const topicRaw = (mm[2] || '').trim()
        const recipient = recipientRaw || 'friend'
        const topic = topicRaw || 'your recent request'
        const client = getOpenAIClient()
        const sys = 'You are an assistant that writes clear, complete, and polite messages in the SAME LANGUAGE as the instruction. Aim for 180-280 words with full sentences and complete thoughts.'
        const user = `Recipient: ${recipient}\nTopic: ${topic}\nWrite a complete, courteous message body addressed to the recipient.`
        const res2 = await client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.5 })
        const body2 = res2.choices[0]?.message?.content?.trim() || ''
        const fixed = { intent: { type: 'type_text', text: body2 }, confidence: 0.95 }
        appendHistory({ ts: new Date().toISOString(), transcript, intent: fixed })
        return fixed
      }
      // If no fast-path matched, proceed to other parsing
    } else {
      appendHistory({ ts: new Date().toISOString(), transcript, intent: normalized })
      return normalized
    }
  }

  // First try full OrionResponse
  const parsed = OrionResponse.safeParse(json)
  if (parsed.success) {
    // If model echoed the prompt as type_text for a generative command, generate content instead
    const maybeText = (parsed.data?.intent as any)?.text
    const said = (transcript || '').trim().toLowerCase()
    const isEcho = typeof maybeText === 'string' && maybeText.trim().toLowerCase() === said
    const isGenerative =
      /\b(poem|story|email|message|poema|historia|cuento|correo|mensaje)\b/.test(said) &&
      /\b(type|write|generate|escribe|redacta|genera|crea)\b/.test(said)
    if (isEcho && isGenerative) {
      // Re-run through our fast-paths to produce content
      const s = (transcript || '')
      const sm = s.match(/^(?:\s)*(?:(?:type|write)|(?:escribe|redacta|genera|crea))(?:\s+(?:a\s+|una\s+)?)?(?:story|historia|cuento)\s+(?:about|sobre|acerca\s+de)\s+(.+)$/i)
      if (sm && sm[1]) {
        const topic = sm[1].trim()
        const client = getOpenAIClient()
        const sys = 'You are a creative writer. Write a vivid, engaging short story between 150 and 250 words. No preface, no title, just the story.'
        const user = `Write a short story about: ${topic}`
        const res2 = await client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.9 })
        const story2 = res2.choices[0]?.message?.content?.trim() || ''
        const fixed = { intent: { type: 'type_text', text: story2 }, confidence: 0.95 }
        appendHistory({ ts: new Date().toISOString(), transcript, intent: fixed })
        return fixed
      }
      const pm = s.match(/^(?:\s)*(?:generate|write|type|escribe|redacta|genera|crea)(?:\s+(?:a\s+|un\s+)?)?(?:poem|poema)(?:\s+(?:about|sobre|acerca\s+de)\s+(.+))?$/i)
      if (pm) {
        const topic = (pm[1] || 'the requested theme').trim()
        const client = getOpenAIClient()
        const sys = 'You are a poet. Write a vivid, engaging poem of 8-14 lines. No preface or title.'
        const user = `Poem about: ${topic}`
        const res2 = await client.chat.completions.create({
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: user },
          ],
          temperature: 0.9,
        })
        const poem2 = res2.choices[0]?.message?.content?.trim() || ''
        const fixed = { intent: { type: 'type_text', text: poem2 }, confidence: 0.95 }
        appendHistory({ ts: new Date().toISOString(), transcript, intent: fixed })
        return fixed
      }
      const mm = s.match(/^(?:\s)*(?:generate|write|type|escribe|redacta|genera|crea)\s+(?:a\s+|un\s+)?(?:message|mensaje)\s*(?:(?:to|para|a)\s+([^]+?))?(?:\s+(?:about|sobre|acerca\s+de)\s+([^]+))?$/i)
      if (mm) {
        const recipientRaw = (mm[1] || '').trim()
        const topicRaw = (mm[2] || '').trim()
        const recipient = recipientRaw || 'friend'
        const topic = topicRaw || 'your recent request'
        const client = getOpenAIClient()
        const sys = 'You are an assistant that writes clear, complete, and polite messages in the SAME LANGUAGE as the instruction. Aim for 180-280 words with full sentences and complete thoughts.'
        const user = `Recipient: ${recipient}\nTopic: ${topic}\nWrite a complete, courteous message body addressed to the recipient.`
        const res2 = await client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.5 })
        const body2 = res2.choices[0]?.message?.content?.trim() || ''
        const fixed = { intent: { type: 'type_text', text: body2 }, confidence: 0.95 }
        appendHistory({ ts: new Date().toISOString(), transcript, intent: fixed })
        return fixed
      }
    }
  }
  // Fallback: model may have returned only an OrionIntent
  const intentOnly = OrionIntentSchema.safeParse(json)
  if (intentOnly.success) {
    const wrapped = { intent: intentOnly.data, confidence: 0.8 }
    const wrappedCheck = OrionResponse.safeParse(wrapped)
    if (wrappedCheck.success) {
      appendHistory({ ts: new Date().toISOString(), transcript, intent: wrappedCheck.data })
      return wrappedCheck.data
    }
  }

  if (process.env.VITE_DEV_SERVER_URL) {
    try { console.error('[orion:parse] validation failed. content=', content) } catch {}
  }
  throw new Error('Response failed validation')
})

// ---------- Safe Executor ----------

function resolveDirectory(dir?: string) {
  const home = os.homedir()
  const map: Record<string, string> = {
    Desktop: path.join(home, 'Desktop'),
    Documents: path.join(home, 'Documents'),
    Downloads: path.join(home, 'Downloads'),
  }
  if (!dir) return map.Desktop
  if (map[dir]) return map[dir]
  const candidate = path.isAbsolute(dir) ? dir : path.join(home, dir)
  return candidate
}

function isPathSafe(p: string) {
  const home = os.homedir()
  const normalized = path.normalize(p)
  return normalized.startsWith(path.normalize(home + path.sep))
}

async function refocusOverlay() {
  if (!win) return
  const attempt = async () => {
    try { win?.show() } catch {}
    try { win?.focus() } catch {}
  }
  await attempt()
  await new Promise((r) => setTimeout(r, 80))
  await attempt()
}

async function withOverlayDefocused<T>(fn: () => Promise<T>): Promise<T> {
  const wasVisible = Boolean(win?.isVisible())
  if (win) {
    try { win.blur() } catch {}
    try { win.hide() } catch {}
  }
  try {
    return await fn()
  } finally {
    if (win && wasVisible) {
      await refocusOverlay()
    }
  }
}

type Nut = any

function mapKey(k: string): any /* Key */ | undefined {
  const s = k.toLowerCase()
  const map: Record<string, any> = {
    cmd: 'LeftSuper',
    command: 'LeftSuper',
    meta: 'LeftSuper',
    ctrl: 'LeftControl',
    control: 'LeftControl',
    alt: 'LeftAlt',
    option: 'LeftAlt',
    shift: 'LeftShift',
    enter: 'Enter',
    return: 'Enter',
    tab: 'Tab',
    esc: 'Escape',
    escape: 'Escape',
    space: 'Space',
    up: 'Up',
    down: 'Down',
    left: 'Left',
    right: 'Right',
    backspace: 'Backspace',
    delete: 'Delete',
  }
  if (s.length === 1) {
    const ch = s
    if (ch >= 'a' && ch <= 'z') {
      return ch.toUpperCase()
    }
    if (ch >= '0' && ch <= '9') {
      return 'Num' + ch
    }
  }
  return map[s]
}

async function getNut(): Promise<Nut | null> {
  try {
    // dynamic import to avoid hard dependency
    const mod = await import('@nut-tree-fork/nut-js')
    return mod
  } catch {
    try {
      const mod = await import('@nut-tree/nut-js')
      return mod
    } catch {
      return null
    }
  }
}

async function typeTextAction(text: string) {
  return await withOverlayDefocused(async () => {
    // On macOS, AppleScript keystroke is fast and avoids clipboard side-effects
    if (process.platform === 'darwin') {
      await new Promise<void>((resolve, reject) => {
        const script = `tell application "System Events" to keystroke ${JSON.stringify(text)}`
        exec(`osascript -e ${JSON.stringify(script)}`, (err) => (err ? reject(err) : resolve()))
      })
      return
    }

    // Non-mac: try nut-js paste with brief delay before restoring clipboard
    const nut = await getNut()
    if (nut) {
      try {
        if (nut.keyboard?.config) {
          try { nut.keyboard.config.autoDelayMs = 0 } catch {}
        }
        const prev = clipboard.readText()
        clipboard.writeText(text)
        const ctrl = (nut.Key as any).LeftControl || (nut.Key as any).Control
        const vKey = (nut.Key as any).V
        if (ctrl && vKey) {
          await nut.keyboard.pressKey(ctrl, vKey)
          await nut.keyboard.releaseKey(ctrl, vKey)
        } else {
          await nut.keyboard.type(text)
        }
        // Small delay to ensure paste completed before restoring clipboard
        await new Promise((r) => setTimeout(r, 120))
        try { clipboard.writeText(prev) } catch {}
        return
      } catch {}
    }

    // Last resort: type char-by-char (may be slower)
    if (nut) {
      await nut.keyboard.type(text)
      return
    }
  })
}

async function keyComboAction(keys: string[]) {
  return await withOverlayDefocused(async () => {
    const nut = await getNut()
    if (nut) {
      const k = keys.map(mapKey).filter(Boolean).map((name) => (nut.Key as any)[name])
      if (!k.length) throw new Error('No valid keys')
      await nut.keyboard.pressKey(...(k as any))
      await nut.keyboard.releaseKey(...(k as any))
      return
    }
    // AppleScript fallback for modifiers + one key
    const mods: string[] = []
    let keyChar = ''
    for (const s of keys) {
      const t = s.toLowerCase()
      if (['cmd', 'command', 'meta'].includes(t)) mods.push('command down')
      else if (['ctrl', 'control'].includes(t)) mods.push('control down')
      else if (['alt', 'option'].includes(t)) mods.push('option down')
      else if (t === 'shift') mods.push('shift down')
      else keyChar = s
    }
    if (!keyChar) throw new Error('No non-modifier key for AppleScript fallback')
    const using = mods.length ? ` using {${mods.join(', ')}}` : ''
    const script = `tell application "System Events" to keystroke ${JSON.stringify(keyChar)}${using}`
    await new Promise<void>((resolve, reject) => {
      exec(`osascript -e ${JSON.stringify(script)}`, (err) => (err ? reject(err) : resolve()))
    })
  })
}

async function hasCliClick(): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    exec('command -v cliclick', (err, stdout) => {
      resolve(!err && Boolean(stdout.trim()))
    })
  })
}

async function cliclickMove(x: number, y: number) {
  await new Promise<void>((resolve, reject) => {
    exec(`cliclick m:${Math.round(x)},${Math.round(y)}`, (err) => (err ? reject(err) : resolve()))
  })
}

async function cliclickClick(button: 'left' | 'right' | 'middle', double?: boolean) {
  const map: Record<string, string> = { left: 'c:.', right: 'rc:.', middle: 'mc:.' }
  const single = map[button]
  const cmd = double ? `d${single}` : single
  await new Promise<void>((resolve, reject) => {
    exec(`cliclick ${cmd}`, (err) => (err ? reject(err) : resolve()))
  })
}

async function cliclickScroll(dx: number, dy: number) {
  // cliclick supports horizontal (whl/whr) and vertical (whu/whd) scroll
  const ops: string[] = []
  if (dy !== 0) ops.push(dy > 0 ? `whd:${Math.abs(dy)}` : `whu:${Math.abs(dy)}`)
  if (dx !== 0) ops.push(dx > 0 ? `whr:${Math.abs(dx)}` : `whl:${Math.abs(dx)}`)
  if (ops.length === 0) return
  await new Promise<void>((resolve, reject) => {
    exec(`cliclick ${ops.join(' ')}`, (err) => (err ? reject(err) : resolve()))
  })
}



async function executeIntent(i: OrionIntent) {

  switch (i.type) {
    case 'open_app': {
      await new Promise<void>((resolve, reject) => {
        exec(`open -a ${JSON.stringify(i.appName)}`, (err) => (err ? reject(err) : resolve()))
      })
      return { ok: true }
    }
    case 'open_url': {
      await shell.openExternal(i.url)
      return { ok: true }
    }
    case 'create_file': {
      const dir = resolveDirectory(i.directory)
      const full = path.join(dir, i.filename)
      if (!isPathSafe(full)) throw new Error('Unsafe path')
      fs.mkdirSync(path.dirname(full), { recursive: true })
      if (!fs.existsSync(full)) fs.writeFileSync(full, '')
      return { ok: true, path: full }
    }
    case 'create_folder': {
      const dir = resolveDirectory(i.directory)
      const full = path.join(dir, i.folderName)
      if (!isPathSafe(full)) throw new Error('Unsafe path')
      fs.mkdirSync(full, { recursive: true })
      return { ok: true, path: full }
    }
    case 'open_path': {
      const p = i.path
      if (!isPathSafe(p)) throw new Error('Unsafe path')
      await shell.openPath(p)
      return { ok: true }
    }
    case 'type_text': {
      await typeTextAction(i.text)
      return { ok: true }
    }
    case 'key_combo': {
      await keyComboAction(i.keys)
      return { ok: true }
    }
    case 'mouse_move': {
      await withOverlayDefocused(async () => {
        const nut = await getNut()
        if (nut) {
          await nut.mouse.setPosition({ x: i.x, y: i.y })
          return
        }
        if (await hasCliClick()) {
          await cliclickMove(i.x, i.y)
          return
        }
        throw new Error('Mouse move requires nut-js or cliclick (brew install cliclick)')
      })
      return { ok: true }
    }
    case 'mouse_click': {
      await withOverlayDefocused(async () => {
        const nut = await getNut()
        if (nut) {
          const btn = i.button === 'left' ? nut.Button.LEFT : i.button === 'right' ? nut.Button.RIGHT : nut.Button.MIDDLE
          if (i.double) {
            await nut.mouse.doubleClick(btn)
          } else {
            await nut.mouse.click(btn)
          }
          return
        }
        if (await hasCliClick()) {
          await cliclickClick(i.button, i.double)
          return
        }
        throw new Error('Mouse click requires nut-js or cliclick (brew install cliclick)')
      })
      return { ok: true }
    }
    case 'mouse_scroll': {
      const dx = i.x || 0
      const dy = i.y || 0
      await withOverlayDefocused(async () => {
        const nut = await getNut()
        if (nut) {
          if (dy !== 0) {
            if (dy > 0) await nut.mouse.scrollDown(Math.abs(dy))
            else await nut.mouse.scrollUp(Math.abs(dy))
          }
          if (dx !== 0) {
            if (dx > 0) await nut.mouse.scrollRight(Math.abs(dx))
            else await nut.mouse.scrollLeft(Math.abs(dx))
          }
          return
        }
        if (await hasCliClick()) {
          await cliclickScroll(dx, dy)
          return
        }
        throw new Error('Mouse scroll requires nut-js or cliclick (brew install cliclick)')
      })
      return { ok: true }
    }
  }
}

ipcMain.handle('orion:execute', async (_e, payload: unknown) => {
  // Accept either full OrionResponse or just OrionIntent from renderer
  let candidate: unknown = payload
  if (payload && typeof payload === 'object' && 'intent' in (payload as Record<string, unknown>)) {
    candidate = (payload as Record<string, unknown>).intent
  }
  const check = OrionIntentSchema.safeParse(candidate)
  if (!check.success) {
    throw new Error('Invalid intent: ' + check.error.message)
  }
  const result = await executeIntent(check.data)
  appendHistory({ ts: new Date().toISOString(), intent: check.data, result })
  try { await refocusOverlay() } catch {}
  return result
})

// ---------------- STT (Whisper) ----------------

let sttTempPath: string | null = null
let sttWriteStream: fs.WriteStream | null = null

ipcMain.handle('stt:start', async () => {
  const p = path.join(os.tmpdir(), `orion-stt-${Date.now()}.webm`)
  sttTempPath = p
  sttWriteStream = fs.createWriteStream(p)
  return { ok: true }
})

ipcMain.on('stt:chunk', (_e, chunk: ArrayBuffer) => {
  if (sttWriteStream) {
    const buf = Buffer.from(chunk)
    sttWriteStream.write(buf)
  }
})

ipcMain.handle('stt:finalize', async () => {
  if (!sttTempPath || !sttWriteStream) return { ok: false }
  await new Promise<void>((resolve) => sttWriteStream?.end(() => resolve()))
  const client = getOpenAIClient()
  try {
    const fileStream = fs.createReadStream(sttTempPath)
    const res = await client.audio.transcriptions.create({
      file: fileStream as any,
      model: 'whisper-1',
      response_format: 'json',
    })
    const text = (res as any).text || ''
    appendHistory({ ts: new Date().toISOString(), transcript: text })
    try { fs.unlinkSync(sttTempPath) } catch {}
    sttTempPath = null
    sttWriteStream = null
    return { ok: true, text }
  } catch (e) {
    try { if (sttTempPath) fs.unlinkSync(sttTempPath) } catch {}
    sttTempPath = null
    sttWriteStream = null
    throw e
  }
})
