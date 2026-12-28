import type { Message } from './model'
import { speechLimit, speechText } from './speechOptions'

const says = '说，'
const reservedBodyLength = 100

// 先单独检查正文，避免表情或指令被拼成只有“某某说”的语音。
export function commentNarration(message: Pick<Message, 'name' | 'text'>) {
  const text = speechText(message.text)
  if (!text) return ''
  const name = speechText(message.name)
  if (!name) return text

  const line = name + says + text
  if (Array.from(line).length <= speechLimit) return line

  // 超长时给正文留足空间，按 Unicode 码点截取，避免截断后只剩标点。
  const content = Array.from(text)
  const nameLimit = speechLimit - says.length - Math.min(content.length, reservedBodyLength)
  const speaker = speechText(Array.from(name).slice(0, nameLimit).join(''))
  const remaining = speechLimit - Array.from(speaker + says).length
  const body = speechText(content.slice(0, remaining).join(''))
  return speaker && body ? speaker + says + body : text
}
