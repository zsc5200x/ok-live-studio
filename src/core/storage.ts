import { useCallback, useEffect, useState } from 'react'
import { picture } from './assets'
import { readServices } from './services'
import { speechPreferences } from './speechOptions'
import { defaults, devices, effects, kinds, presets, ratios, uid, type Channel, type Media, type Medium, type Preferences, type Scene } from './model'

const KEY = 'ok-live-studio.preferences.v1'
const string = (value: unknown): value is string => typeof value === 'string'
function validScene(scene: Scene) {
  if (!scene || !string(scene.id) || !string(scene.name) || (scene.cover !== undefined && !string(scene.cover))) return false
  if (!Array.isArray(scene.sources) || !Array.isArray(scene.layers)) return false
  const ids = new Set(scene.layers)
  return ids.size === scene.layers.length && ids.size === scene.sources.length &&
    scene.sources.every(src => src && string(src.id) && ids.delete(src.id) && Object.hasOwn(kinds, src.kind) &&
      string(src.name) && string(src.media) && [src.enabled, src.visible, src.locked].every(v => typeof v === 'boolean'))
}

/** 按模块恢复，某一处旧配置缺失时仍保留其余可用设置。 */
export function readPreferences(): Preferences {
  const result = defaults()
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return result
    const saved = JSON.parse(raw) as Preferences
    if (!saved || typeof saved !== 'object') return result
    const { header, footer, info, profile, voiceOrb, wave, scenes, channels } = saved
    result.services = readServices(saved.services)
    result.speech = speechPreferences(saved.speech)
    if (header && string(header.title) && string(header.subtitle) && header.title.trim() && header.title.length <= 28 && header.subtitle.length <= 36) result.header = header
    if (footer && string(footer.text) && string(footer.note) && footer.text.trim() &&
        footer.text.length <= 40 && footer.note.length <= 12) result.footer = footer
    if (info && [info.title, info.subtitle, info.category, info.announcement, info.audience].every(string) &&
        Array.isArray(info.tags) && info.tags.every(string)) result.info = info
    if (profile && string(profile.name) && Number.isInteger(profile.avatar) && profile.avatar >= 0 && profile.avatar < 9) result.profile = profile
    if (voiceOrb && ['breath', 'standby'].includes(voiceOrb.mode) &&
        typeof voiceOrb.react === 'boolean' && typeof voiceOrb.droplet === 'boolean' &&
        Number.isInteger(voiceOrb.sensitivity) && voiceOrb.sensitivity >= 50 && voiceOrb.sensitivity <= 260) {
      result.voiceOrb = { ...voiceOrb, speaker: voiceOrb.speaker === true }
    }
    if (wave && ['bars', 'mirror', 'ribbon'].includes(wave.style) &&
        Number.isInteger(wave.gain) && wave.gain >= 50 && wave.gain <= 300) result.wave = wave
    if (Array.isArray(scenes)) {
      const valid = scenes.filter(validScene)
      if (valid.length && new Set(valid.map(s => s.id)).size === valid.length) {
        result.scenes = valid
        result.current = valid.some(s => s.id === saved.current) ? saved.current : valid[0].id
      }
    }
    for (const id of Object.keys(devices) as Channel[]) {
      const track = channels?.[id]
      if (track && Number.isFinite(track.volume) && track.volume >= 0 && track.volume <= 100 &&
          typeof track.muted === 'boolean' && devices[id].includes(track.device)) result.channels[id] = track
    }
    if (string(saved.musicId)) result.musicId = saved.musicId
    if (Object.hasOwn(ratios, saved.ratio)) result.ratio = saved.ratio
    if (Object.hasOwn(effects, saved.transition)) result.transition = saved.transition
    if (['cover','contain'].includes(saved.fit)) result.fit = saved.fit
    if ([150,300,500,800,1000].includes(saved.duration)) result.duration = saved.duration
    for (const key of ['motion','running','mirror'] as const) {
      if (typeof saved[key] === 'boolean') result[key] = saved[key]
    }
  } catch { /* 站点存储受限时仍可在内存中排练 */ }
  return result
}

export function savePreferences(data: Preferences) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data))
    return true
  } catch { return false }
}

interface SavedMedia extends Media { blob: Blob; created: number; recording?: boolean; length?: number }
export type AccessibleMedia = Media & { src: string; recording?: boolean; length?: number; created?: number }
let database: Promise<IDBDatabase> | undefined
function open() {
  return database ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('ok-live-studio', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('assets', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function transaction<T>(mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('assets', mode)
    const req = action(tx.objectStore('assets'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = tx.onerror = () => reject(tx.error)
  })
}
function hydrate({ blob, ...media }: SavedMedia) {
  return { ...media, src: URL.createObjectURL(blob) }
}
export const builtins = presets.map<AccessibleMedia>(p => ({ ...p, src: picture(p.id) }))
export function mediumOf(file: File): Medium {
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  if (file.type.startsWith('image/')) return 'image'
  throw new Error('请选择图片、视频或音频文件')
}
async function verifyFile(file: File, type: Medium) {
  const url = URL.createObjectURL(file)
  const elem = type === 'image' ? new Image() : document.createElement(type)
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('载入超时，请换用其他文件')), 18000)
      const valid = () => { clearTimeout(timer); resolve() }
      elem.onerror = () => {
        clearTimeout(timer)
        reject(new Error('浏览器无法读取文件，请检查格式或编码'))
      }
      if (elem instanceof HTMLImageElement) elem.onload = valid
      else {
        elem.preload = 'metadata'
        elem.onloadedmetadata = valid
      }
      elem.src = url
    })
  } finally {
    elem.onerror = null
    elem.removeAttribute('src')
    if (elem instanceof HTMLMediaElement) elem.load()
    URL.revokeObjectURL(url)
  }
}

export function useLibrary(notify: (message: string) => void) {
  const [local, setLocal] = useState<AccessibleMedia[]>([])
  const [ready, setReady] = useState(false)
  const [urls] = useState(() => new Set<string>())
  useEffect(() => {
    let cancelled = false
    transaction<SavedMedia[]>('readonly', s => s.getAll()).then(items => {
      if (cancelled) return
      const assets = items.sort((a,b) => b.created - a.created).map(hydrate)
      assets.forEach(item => urls.add(item.src))
      setLocal(prev => [...prev, ...assets.filter(a => !prev.some(b => a.id === b.id))])
    }).catch(() => {
      if (!cancelled) notify('无法打开本地素材库，请检查浏览器的存储权限')
    }).finally(() => { if (!cancelled) setReady(true) })
    return () => {
      cancelled = true
      urls.forEach(url => URL.revokeObjectURL(url))
      urls.clear()
    }
  }, [notify, urls])

  const save = useCallback(async (file: File, allowed: Medium[], seconds?: number) => {
    const type = mediumOf(file)
    if (!allowed.includes(type)) throw new Error('不支持这种文件，请检查所选素材类型')
    if (seconds === undefined) await verifyFile(file, type)
    const item: SavedMedia = {
      id: uid(), type, name: file.name, blob: file, created: Date.now(),
      recording: seconds !== undefined, length: seconds,
    }
    try {
      await transaction('readwrite', s => s.add(item))
    } catch {
      throw new Error('本地空间不足或存储受限，未能保存文件')
    }
    const asset = hydrate(item)
    urls.add(asset.src)
    setLocal(prev => [asset, ...prev])
    return asset
  }, [urls])

  const remove = useCallback(async (asset: AccessibleMedia) => {
    try {
      await transaction('readwrite', s => s.delete(asset.id))
      setLocal(prev => prev.filter(a => a.id !== asset.id))
      URL.revokeObjectURL(asset.src)
      urls.delete(asset.src)
      return true
    } catch {
      notify('未能删除素材，请检查本地存储')
      return false
    }
  }, [notify, urls])

  const find = (id?: string) => builtins.find(m => m.id === id) ?? local.find(m => m.id === id)
  return { ready, local, save, remove, find }
}
export type Library = ReturnType<typeof useLibrary>
