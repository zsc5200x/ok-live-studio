// 房间号全程使用字符串。分享文案、跟踪参数和片段不会传给采集进程。
export const roomIdPattern = /^[A-Za-z0-9_-]{1,128}$/
export const shortLinkPattern = /^https:\/\/v\.douyin\.com\/[A-Za-z0-9_-]{1,128}\/$/

export function parseDouyinRoom(input: string): string | null {
  const value = input.trim()
  if (/^\d{1,20}$/.test(value)) return value
  const candidate = value.match(/https?:\/\/[^\s<>"'【】（）。，、！；)\]]+/i)?.[0]
    ?? (/^(?:live|www|v)\.douyin\.com\//i.test(value) ? 'https://' + value : '')
  if (!candidate || /[\\\u0000-\u001f]/.test(candidate)) return null
  // 先检查原始主机和路径，避免 URL 构造器替我们消解端口、相对路径或用户信息。
  const parts = /^https?:\/\/(live|www|v)\.douyin\.com(\/[^?#]*)?(?:[?#].*)?$/i.exec(candidate)
  if (!parts) return null
  const host = parts[1].toLowerCase()
  const path = parts[2] ?? '/'
  if (host === 'v') {
    const code = path.match(/^\/([A-Za-z0-9_-]{1,128})\/?$/)?.[1]
    return code ? 'https://v.douyin.com/' + code + '/' : null
  }
  const id = host === 'live' ? path.match(/^\/([^/]+)\/?$/)?.[1]
    : path.match(/^\/(?:root\/)?live\/([^/]+)\/?$/)?.[1]
  if (id && roomIdPattern.test(id)) return id
  if (path === '/' || path === '/live' || path.startsWith('/reflow/')) {
    const webId = new URL(candidate).searchParams.get('web_rid')
    if (webId && roomIdPattern.test(webId)) return webId
  }
  return null
}
