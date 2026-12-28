import { useCallback, useEffect, useState } from 'react'
import { picture } from './assets'
import { displayPreferences, restorePreferences, type DisplayPreferences } from './preferences'
import { presets, uid, type Media, type Medium, type Preferences } from './model'

const originalKey = 'ok-live-studio.preferences.v1'
// 迁移后保留每个浏览器的原始设置。正式服务使用另一个键缓存最近一次同步的内容。
export const shared = typeof document !== 'undefined' && !!document.querySelector('meta[name="studio-workspace"]')
const key = shared ? 'ok-live-studio.workspace.v1' : originalKey

export function readPreferences(): Preferences {
  try {
    const raw = localStorage.getItem(key) ?? localStorage.getItem(originalKey)
    return restorePreferences(raw && JSON.parse(raw))
  } catch { return restorePreferences(null) }
}

export function savePreferences(data: Preferences) {
  try {
    localStorage.setItem(key, JSON.stringify(data))
    return true
  } catch { return false }
}

// 标签页在提交后立即刷新，或恰好遇到重启时，仍能按原来的编辑起点合并未确认的修改。
const pendingKey = 'ok-live-studio.pending.v1'
export function readPending(speech: Preferences['speech']) {
  if (!shared) return
  try {
    const raw = sessionStorage.getItem(pendingKey)
    if (!raw) return
    const { base, next } = JSON.parse(raw)
    if (base?.scenes?.length && next?.scenes?.length) return {
      base: displayPreferences(restorePreferences({ ...base, speech: base.speech ?? speech })),
      next: displayPreferences(restorePreferences({ ...next, speech: next.speech ?? speech })),
    }
  } catch { /* 站点存储受限时仍可直接同步到本机服务 */ }
}

export function savePending(change?: { base: DisplayPreferences; next: DisplayPreferences }) {
  try {
    if (change) sessionStorage.setItem(pendingKey, JSON.stringify(change))
    else sessionStorage.removeItem(pendingKey)
  } catch { /* 服务器保存仍可继续 */ }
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
