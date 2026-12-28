export const voices = {
  local: { Tingting: '婷婷 · 普通话', Meijia: '美佳 · 台湾普通话', Sinji: '善怡 · 粤语' },
  tencent: {
    '101001': '智瑜 · 亲和女声', '101004': '智云 · 通用男声', '101019': '智彤 · 粤语女声',
    '101026': '智希 · 通用女声', '101030': '智韵 · 通用男声',
  },
}

export type SpeechEngine = keyof typeof voices
export type SpeechPrefs = {
  engine: SpeechEngine
  local: string
  tencent: string
  speed: number
  volume: number
}

// 仅还原展示与声音参数。凭证、云端授权和自动朗读开关都不随偏好持久化。
export function speechPreferences(value?: Partial<SpeechPrefs>): SpeechPrefs {
  return {
    engine: value?.engine === 'tencent' ? 'tencent' : 'local',
    local: typeof value?.local === 'string' && Object.hasOwn(voices.local, value.local) ? value.local : 'Tingting',
    tencent: typeof value?.tencent === 'string' && Object.hasOwn(voices.tencent, value.tencent) ? value.tencent : '101001',
    speed: typeof value?.speed === 'number' && value.speed >= .8 && value.speed <= 1.5 ? value.speed : 1,
    volume: typeof value?.volume === 'number' && value.volume >= 0 && value.volume <= 100 ? value.volume : 85,
  }
}

export const previewText = '欢迎来到直播间，现在可以听到评论了。'
export const speechLimit = 150

// 只允许纯文本，避免观众写入云端 SSML 或 macOS 的双括号语音指令。
export function speechText(value: string) {
  const plain = value.replace(/<[^<>]*>|\[\[[^\]]*\]\]/g, ' ')
    .replace(/[<>\[\]\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()
  const text = Array.from(plain).slice(0, speechLimit).join('').trimEnd()
  return /[\p{L}\p{N}]/u.test(text) ? text : ''
}
