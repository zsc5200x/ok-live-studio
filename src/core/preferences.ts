import { validTalkKey } from './talkKey'
import { readServices } from './services'
import { speechPreferences } from './speechOptions'
import { readOutput } from './outputDevices'
import { defaults, devices, effects, kinds, ratios, type Channel, type Preferences, type Scene } from './model'

const string = (value: unknown): value is string => typeof value === 'string'
function validScene(scene: Scene) {
  if (!scene || !string(scene.id) || !string(scene.name) || (scene.cover !== undefined && !string(scene.cover))) return false
  if (!Array.isArray(scene.sources) || !Array.isArray(scene.layers)) return false
  const ids = new Set(scene.layers)
  return ids.size === scene.layers.length && ids.size === scene.sources.length &&
    scene.sources.every(src => src && string(src.id) && ids.delete(src.id) && string(src.kind) && Object.hasOwn(kinds, src.kind) &&
      string(src.name) && string(src.media) && [src.enabled, src.visible, src.locked].every(v => typeof v === 'boolean'))
}

/** 按模块恢复，某一处旧配置缺失时仍保留其余可用设置。 */
export function restorePreferences(input: unknown): Preferences {
  const result = defaults()
  try {
    const saved = input as Preferences
    if (!saved || typeof saved !== 'object') return result
    const { header, footer, info, profile, voiceOrb, wave, scenes, channels } = saved
    if (validTalkKey(saved.talk?.key) && ['local', 'mix', 'manual'].includes(saved.talk.mode)) {
      result.talk = { key: saved.talk.key, mode: saved.talk.mode }
    }
    result.services = readServices(saved.services)
    result.speech = speechPreferences(saved.speech)
    if (header && string(header.title) && string(header.subtitle) && header.title.trim() && header.title.length <= 28 && header.subtitle.length <= 36) result.header = { title: header.title, subtitle: header.subtitle }
    if (footer && string(footer.text) && string(footer.note) && footer.text.trim() &&
        footer.text.length <= 40 && footer.note.length <= 12) result.footer = { text: footer.text, note: footer.note }
    if (info && [info.title, info.subtitle, info.category, info.announcement, info.audience].every(string) &&
        Array.isArray(info.tags) && info.tags.every(string)) result.info = {
      title: info.title, subtitle: info.subtitle, category: info.category,
      announcement: info.announcement, audience: info.audience, tags: info.tags,
    }
    if (profile && string(profile.name) && Number.isInteger(profile.avatar) && profile.avatar >= 0 && profile.avatar < 9) result.profile = { name: profile.name, avatar: profile.avatar }
    if (voiceOrb && ['breath', 'standby'].includes(voiceOrb.mode) &&
        typeof voiceOrb.react === 'boolean' && typeof voiceOrb.droplet === 'boolean' &&
        Number.isInteger(voiceOrb.sensitivity) && voiceOrb.sensitivity >= 50 && voiceOrb.sensitivity <= 260) {
      const output = readOutput(voiceOrb.output)
      result.voiceOrb = { mode: voiceOrb.mode, react: voiceOrb.react, sensitivity: voiceOrb.sensitivity,
        droplet: voiceOrb.droplet, speaker: voiceOrb.speaker === true && (voiceOrb.output === undefined || !!output),
        ...(output && voiceOrb.speaker === true ? { output } : {}) }
    }
    if (wave && ['bars', 'mirror', 'ribbon'].includes(wave.style) &&
        Number.isInteger(wave.gain) && wave.gain >= 50 && wave.gain <= 300) result.wave = { style: wave.style, gain: wave.gain }
    if (Array.isArray(scenes)) {
      const valid = scenes.filter(validScene)
      if (valid.length && new Set(valid.map(s => s.id)).size === valid.length) {
        result.scenes = valid.map(({ id, name, cover, layers, sources }) => ({
          id, name, ...(cover === undefined ? {} : { cover }), layers,
          sources: sources.map(({ id, kind, name, media, enabled, visible, locked }) =>
            ({ id, kind, name, media, enabled, visible, locked })),
        }))
        result.current = valid.some(s => s.id === saved.current) ? saved.current : valid[0].id
      }
    }
    for (const id of Object.keys(devices) as Channel[]) {
      const track = channels?.[id]
      if (track && Number.isFinite(track.volume) && track.volume >= 0 && track.volume <= 100 &&
          typeof track.muted === 'boolean' && devices[id].includes(track.device)) result.channels[id] = {
        volume: track.volume, muted: track.muted, device: track.device,
      }
    }
    if (string(saved.musicId)) result.musicId = saved.musicId
    if (string(saved.ratio) && Object.hasOwn(ratios, saved.ratio)) result.ratio = saved.ratio
    if (string(saved.transition) && Object.hasOwn(effects, saved.transition)) result.transition = saved.transition
    if (['cover','contain'].includes(saved.fit)) result.fit = saved.fit
    if ([150,300,500,800,1000].includes(saved.duration)) result.duration = saved.duration
    for (const key of ['motion','running','mirror'] as const) {
      if (typeof saved[key] === 'boolean') result[key] = saved[key]
    }
  } catch { /* 损坏的模块保留默认值 */ }
  return result
}

// 只同步音色、语速等白名单字段。密钥、计费同意、设备连接和自动朗读会话不进入工作台快照。
export function displayPreferences(prefs: Preferences) {
  const { header, footer, info, services, scenes, current, channels, ratio, fit, transition,
    duration, wave, profile, motion, running, mirror } = prefs
  const { mode, react, sensitivity, droplet } = prefs.voiceOrb
  return { header, footer, info, services, scenes, current, channels, ratio, fit, transition,
    duration, wave, profile, motion, running, mirror, voiceOrb: { mode, react, sensitivity, droplet },
    speech: speechPreferences(prefs.speech) }
}

export type DisplayPreferences = ReturnType<typeof displayPreferences>
export type WorkspaceSnapshot = { revision: string; prefs: DisplayPreferences }

export function withDisplay(local: Preferences, display: DisplayPreferences): Preferences {
  // 只合并语音球外观。旧快照即使带有设备字段，也不能替另一个浏览器开启检测。
  const { mode, react, sensitivity, droplet } = display.voiceOrb
  return { ...local, ...display, talk: local.talk, voiceOrb: { ...local.voiceOrb, mode, react, sensitivity, droplet } }
}

export const equal = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function mergeScenes(base: Scene[], local: Scene[], remote: Scene[]) {
  const previous = new Map(base.map(scene => [scene.id, scene]))
  const latest = new Map(remote.map(scene => [scene.id, scene]))
  const edited = new Map(local.map(scene => [scene.id, scene]))
  const sameOrder = base.length === local.length && base.every((s, i) => s.id === local[i].id)
  // 同时新增时保留双方的场景。移除的旧场景不能被过期的列表重新带回来。
  const order = sameOrder ? remote
    : [...local, ...remote.filter(s => !previous.has(s.id) && !edited.has(s.id))]
  const scenes = order.filter(s => !previous.has(s.id) || latest.has(s.id)).map(scene => {
    const old = previous.get(scene.id)
    const mine = edited.get(scene.id)
    return old && mine && !equal(old, mine) ? mine : latest.get(scene.id) ?? scene
  })
  return scenes.length ? scenes : remote
}

// 仅提交相对编辑起点实际修改的字段。弹窗打开期间其他页面保存的文字也应保留。
export function mergeEdits<T>(base: T, local: T, remote: T, field?: string): T {
  if (equal(base, remote) || equal(local, remote)) return local
  if (equal(base, local)) return remote
  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) {
    // 卡片固定四行，按行合并。场景仅按相同的 ID 对齐，图层和来源保持成组。
    if (field === 'lines') {
      const lines = local.map((line, i) => line === base[i] ? remote[i] : line)
      return lines.some(line => line.trim()) ? lines as T : local
    }
    if (field === 'scenes') return mergeScenes(base, local, remote) as T
    return local
  }
  if (!object(base) || !object(local) || !object(remote)) return local
  const result = { ...remote }
  for (const key of Object.keys(local) as (keyof T)[]) {
    result[key] = mergeEdits(base[key], local[key], remote[key], String(key))
  }
  return result
}
