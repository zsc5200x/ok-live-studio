import type { SpeechProvider } from './ports'
import { voices } from './speechOptions'
import { shared } from './storage'

export type SpeechAvailability = {
  local: boolean
  cloud: 'none' | 'session' | 'server' | 'keychain'
  keychain?: boolean
  keyRevision?: string
}
const messages: Record<string, string> = {
  keys: '请检查 SecretId 和 SecretKey 是否填写完整',
  auth: '腾讯云鉴权失败，请检查密钥和语音合成权限',
  quota: '请检查腾讯云语音合成服务、可用额度和调用限制',
  unconfigured: '腾讯云密钥未配置或已过期，请重新配置',
  consent: '请先确认使用腾讯云合成语音',
  changed: '本机密钥状态已改变，请重新确认腾讯云设置',
  keychain: '无法访问 Mac 钥匙串，请确认已解锁并允许工作台访问后重试',
  busy: '朗读服务繁忙，请稍后重试',
  local: '本机合成失败，请检查 Mac 是否安装了所选音色',
  cloud: '腾讯云合成失败，请检查网络和服务状态',
  audio: '合成音频不可用，请换个音色试听',
  service: '无法连接本机朗读服务，请检查工作台是否正在运行',
}

export class SpeechError extends Error {
  constructor(readonly code: string) { super(messages[code] ?? messages.service) }
}

// 句柄仅在当前页面内存使用，密钥不进入偏好、URL 或浏览器存储。
let session: string | undefined
async function post(action: string, data: object, signal?: AbortSignal) {
  if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
    throw new SpeechError('service')
  }
  const response = await fetch('/api/tts/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    body: JSON.stringify({ ...data, session }), signal, keepalive: action === 'forget',
  })
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    throw new SpeechError(result?.error ?? 'service')
  }
  return response
}

export async function speechAvailability(signal: AbortSignal, cloud: boolean): Promise<SpeechAvailability> {
  const current = session
  const result: SpeechAvailability = await (await post('status', shared && cloud && !session ? { workspace: true } : {}, signal)).json()
  if (!signal.aborted && current === session && result.cloud !== 'session') session = undefined
  return result
}

export async function configureSpeech(secretId: string, secretKey: string, keyRevision?: string) {
  if (keyRevision) {
    const result = await (await post('credentials', { workspace: true, keyRevision, secretId, secretKey })).json()
    if (!result?.ok) throw new SpeechError('keychain')
    return
  }
  const result = await (await post('credentials', { secretId, secretKey })).json()
  if (!result?.session) throw new SpeechError('service')
  session = result.session
}

// 仅在用户确认“移除”时调用。离开页面和卸载组件时只释放本页的临时句柄。
export async function removeStoredSpeech(keyRevision: string) {
  await post('forget', { workspace: true, keyRevision, confirm: true })
}

export function forgetSpeech() {
  if (!session) return
  void post('forget', {}).catch(() => {})
  session = undefined
}

export const speechProvider: SpeechProvider = {
  async synthesize(text, voice, signal, consent = false, keyRevision) {
    const cloud = Object.hasOwn(voices.tencent, voice)
    if (cloud && !consent) throw new SpeechError('consent')
    const response = await post('synthesize', { text, voice, consent: cloud && consent,
      ...(cloud && keyRevision && { workspace: true, keyRevision }) }, signal)
    if (!response.headers.get('content-type')?.startsWith('audio/')) throw new SpeechError('service')
    return response.blob()
  },
}
