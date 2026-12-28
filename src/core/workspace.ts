import { displayPreferences, equal, mergeEdits, withDisplay, type WorkspaceSnapshot } from './preferences'
import { readPending, readPreferences, savePending, shared } from './storage'
import type { Preferences } from './model'

const endpoint = '/api/studio/workspace'
type SyncState = 'local' | 'ready' | 'saving' | 'offline'
type ResponseData = WorkspaceSnapshot | { revision: null }

type MixListener = (before: Preferences['channels'], after: Preferences['channels']) => void

async function exchange(body: object) {
  const json = JSON.stringify(body)
  const result = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json, cache: 'no-store',
    mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(3500),
    keepalive: new Blob([json]).size <= 60000,
  })
  if (result.status === 204) return
  if (!result.ok && result.status !== 409) throw Error('sync')
  const data: ResponseData = await result.json()
  return { data, conflict: result.status === 409 }
}

class Workspace {
  private state = { prefs: readPreferences(), sync: (shared ? 'offline' : 'local') as SyncState }
  private baseline = displayPreferences(this.state.prefs)
  private revision?: string
  private listeners = new Set<() => void>()
  private mixListeners = new Set<MixListener>()
  private busy = false
  private queued = false
  private timer?: number

  constructor() {
    const pending = readPending()
    if (pending) {
      this.baseline = pending.base
      this.state.prefs = withDisplay(this.state.prefs, pending.next)
    }
  }

  snapshot = () => this.state

  private publish(prefs: Preferences, sync: SyncState) {
    if (prefs === this.state.prefs && sync === this.state.sync) return
    this.state = { prefs, sync }
    this.listeners.forEach(listener => listener())
  }

  update = (change: (previous: Preferences) => Preferences) => {
    const prefs = change(this.state.prefs)
    if (!shared || equal(displayPreferences(prefs), displayPreferences(this.state.prefs))) {
      this.publish(prefs, this.state.sync)
      return
    }
    savePending({ base: this.baseline, next: displayPreferences(prefs) })
    this.publish(prefs, 'saving')
    this.scheduleSave()
  }

  private scheduleSave() {
    if (this.timer !== undefined) return
    this.timer = window.setTimeout(() => {
      this.timer = undefined
      void this.sync()
    }, 100)
  }

  sync = async () => {
    if (!shared) return
    if (this.busy) { this.queued = true; return }
    this.busy = true
    try {
      const sent = displayPreferences(this.state.prefs)
      const writing = !!this.revision && !equal(this.baseline, sent)
      let response = await exchange(writing ? { action: 'save', revision: this.revision, prefs: sent }
        : { action: 'read', revision: this.revision })
      if (response?.data.revision === null) {
        // 仅没有共享配置时执行首次迁移，两个窗口同时初始化时由服务端裁决。
        response = await exchange({ action: 'save', revision: null, prefs: sent })
      }
      let prefs = this.state.prefs
      if (response) {
        const { data, conflict } = response
        if (data.revision === null) throw Error('sync')
        const base = writing && !conflict ? sent : this.baseline
        const local = displayPreferences(prefs)
        const next = mergeEdits(base, local, data.prefs)
        if (!next.scenes.some(s => s.id === next.current)) {
          next.current = next.scenes.some(s => s.id === data.prefs.current) ? data.prefs.current : next.scenes[0].id
        }
        this.revision = data.revision
        this.baseline = data.prefs
        if (!equal(local.channels, next.channels)) {
          this.mixListeners.forEach(listener => listener(local.channels, next.channels))
        }
        if (!equal(local, next)) prefs = withDisplay(prefs, next)
      }
      const next = displayPreferences(prefs)
      const pending = !equal(this.baseline, next)
      if (response || this.state.sync !== 'ready') savePending(pending ? { base: this.baseline, next } : undefined)
      this.publish(prefs, pending ? 'saving' : 'ready')
      if (pending) this.scheduleSave()
    } catch {
      this.publish(this.state.prefs, 'offline')
    } finally {
      this.busy = false
      if (this.queued) { this.queued = false; this.scheduleSave() }
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  beforeRemoteMix = (listener: MixListener) => {
    this.mixListeners.add(listener)
    return () => { this.mixListeners.delete(listener) }
  }

  watch = () => {
    if (!shared) return
    const refresh = () => { if (!document.hidden || this.state.sync === 'saving') void this.sync() }
    const flush = () => { if (this.state.sync === 'saving') void this.sync() }
    const timer = window.setInterval(refresh, 1500)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pagehide', flush)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pagehide', flush)
    }
  }
}

export const workspace = new Workspace()
