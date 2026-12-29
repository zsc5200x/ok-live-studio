import { picture } from './assets'
import { defaultServices, type Services } from './services'
import { speechPreferences, type SpeechPrefs } from './speechOptions'
import type { OutputSelection } from './outputDevices'

export type Status = 'offline' | 'live' | 'paused'
export type Medium = 'image' | 'video' | 'audio'
export interface Media {
  id: string
  type: Medium
  name: string
  thumb?: string
}
export const images = {
  anchor: '主直播间',
  booth: '主播远景',
  studio: '虚拟主播',
  product: '产品展示',
  racing: '游戏画面',
  standby: '备用场景',
  dusk: '紫雾山景',
  horizon: '晨间山雾',
}
export const presets: Media[] = Object.entries(images).map(([id, name]) => ({
  id, name, type: 'image', thumb: picture(id, true),
}))

export const kinds = {
  video: '视频播放', camera: '摄像头', image: '图片素材',
  desktop: '桌面捕获', browser: '浏览器画面', background: '背景素材',
}
export type Kind = keyof typeof kinds
export interface Source {
  id: string
  kind: Kind
  name: string
  enabled: boolean
  visible: boolean
  locked: boolean
  media: string
}
export interface Scene {
  id: string
  name: string
  cover?: string
  sources: Source[]
  layers: string[]
}
export interface Info {
  title: string
  subtitle: string
  category: string
  audience: string
  announcement: string
  tags: string[]
}
export const ratios = { '16:9': 16/9, '4:3': 4/3, '1:1': 1, '9:16': 9/16 }
export const effects = { fade: '淡入淡出', slide: '向左推入', zoom: '缩放', cut: '直接切换' }
export type Ratio = keyof typeof ratios
export type Channel = 'master' | 'mic' | 'music'
export type AudioTrack = { volume: number; muted: boolean; device: string }
export const channelNames: Record<Channel, string> = { master: '主输出', mic: '麦克风', music: '背景音乐' }
export const devices: Record<Channel, string[]> = {
  master: ['混合输出', '仅视频原声', '仅背景音乐'],
  mic: ['主播麦克风', '嘉宾麦克风', '环境收音'],
  music: ['本地音乐', '视频原声'],
}
export type VoiceOrbMode = 'breath' | 'standby'
export interface VoiceOrbPrefs {
  mode: VoiceOrbMode
  react: boolean
  speaker: boolean
  output?: OutputSelection
  sensitivity: number
  droplet: boolean
}
export type WaveStyle = 'bars' | 'mirror' | 'ribbon'
export interface WavePrefs {
  style: WaveStyle
  gain: number
}
export interface Preferences {
  header: { title: string; subtitle: string }
  footer: { text: string; note: string }
  info: Info
  services: Services
  scenes: Scene[]
  current: string
  channels: Record<Channel, AudioTrack>
  musicId?: string
  ratio: Ratio
  fit: 'cover' | 'contain'
  transition: keyof typeof effects
  duration: number
  voiceOrb: VoiceOrbPrefs
  speech: SpeechPrefs
  talk: { key: string; mode: 'local' | 'mix' | 'manual' }
  wave: WavePrefs
  profile: { name: string; avatar: number }
  motion: boolean
  running: boolean
  mirror: boolean
}
/** 平台接入使用的消息格式。 */
export type Message = {
  id: string
  name: string
  avatar: number
  text: string
  kind: 'normal' | 'gift' | 'join' | 'like' | 'own'
  time: number
}
export type DialogId = 'about' | 'account' | 'settings' | 'library' | 'recordings' | 'voiceOrb'
  | 'header' | 'footer' | 'comments' | 'speech' | 'orbSource'
  | 'mixer' | 'microphone' | 'visualizer' | 'monitor' | 'transitions' | 'scenes' | 'controls'
  | 'title' | 'subtitle' | 'announcement' | 'tags' | 'info' | 'category' | 'audience' | null

export const uid = () => crypto.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2)

const defaultMedia = { video: 'studio', camera: 'anchor', image: 'product', desktop: 'racing', browser: 'standby', background: 'dusk' }
export function newSource(kind: Kind, media?: string): Source {
  return { id: uid(), kind, name: kinds[kind], enabled: true, visible: true,
    locked: false, media: media ?? defaultMedia[kind] }
}

export function newScene(name: string, media = 'anchor', kind: Kind = 'camera', cover?: string): Scene {
  const sources = (Object.keys(kinds) as Kind[]).map(type => {
    const source = newSource(type, type === kind ? media : undefined)
    source.enabled = type === kind || type === 'background' || type === 'video'
    source.visible = type === kind || type === 'background'
    return source
  })
  const top = sources.find(s => s.kind === kind)!
  return { id: uid(), name, cover, sources, layers: [top.id, ...sources.filter(s => s !== top).map(s => s.id)] }
}
export function copyScene(scene: Scene): Scene {
  const next = scene.sources.map(s => ({ ...s, id: uid() }))
  return {
    ...scene, id: uid(), name: scene.name.slice(0, 14) + ' 副本', sources: next,
    layers: scene.layers.map(id => next[scene.sources.findIndex(s => s.id === id)].id),
  }
}
export function visibleSource(scene: Scene) {
  const visible = scene.sources.filter(s => s.enabled && s.visible)
  return scene.layers.map(id => visible.find(s => s.id === id)).find(Boolean)
}
export function updateSource(scene: Scene, source: Source, raise = false): Scene {
  const exists = scene.sources.some(s => s.id === source.id)
  return {
    ...scene,
    sources: exists ? scene.sources.map(s => s.id === source.id ? source : s) : [...scene.sources, source],
    layers: !exists || raise ? [source.id, ...scene.layers.filter(id => id !== source.id)] : scene.layers,
  }
}
export function defaults(): Preferences {
  const scenes = [
    newScene('游戏画面', 'racing', 'desktop'),
    newScene('虚拟主播', 'studio', 'camera', 'avatar:0'),
    newScene('产品展示', 'product', 'image'),
    newScene('备用场景', 'standby', 'background'),
    newScene('主直播间', 'anchor'),
  ]
  return {
    header: { title: '智能直播工作台', subtitle: '让精彩直播从这里开始' },
    footer: { text: '安装完全由本人自愿，不送礼也可正常排队', note: '可插队' },
    services: defaultServices(),
    info: { title: '热点新闻', subtitle: '第 3 期 · 每日科技简报', category: '科技资讯',
      audience: '所有人', announcement: '每天带你看懂科技新鲜事', tags: ['每日热点', '科技', '人工智能'] },
    scenes, current: scenes[4].id,
    channels: {
      master: { volume: 34, muted: false, device: devices.master[0] },
      mic: { volume: 23, muted: false, device: devices.mic[0] },
      music: { volume: 46, muted: false, device: devices.music[0] },
    },
    ratio: '16:9', fit: 'cover', transition: 'fade', duration: 300,
    voiceOrb: { mode: 'breath', react: true, speaker: false, sensitivity: 145, droplet: true },
    speech: speechPreferences(),
    talk: { key: 'Meta', mode: 'local' },
    wave: { style: 'bars', gain: 170 },
    profile: { name: '主播', avatar: 1 },
    motion: true, running: true, mirror: false,
  }
}
export const statusLabel = { offline: '未开播', live: '直播中', paused: '已暂停' }
export const fmt = (n: number) => n.toLocaleString('zh-CN')
const pad = (n: number) => String(n).padStart(2, '0')
export function duration(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(pad).join(':')
}
export function hourMinute(time: number) {
  const d = new Date(time)
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}
