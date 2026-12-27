/** 服务器版使用相对路径，单文件版从构建时嵌入的素材表读取。 */
const bundle = typeof document === 'undefined' ? null : document.getElementById('studio-assets')
const embedded: Record<string, string> | null = bundle ? JSON.parse(bundle.textContent || '{}') : null

export function assetUrl(file: string) {
  return embedded?.[file] ?? './' + file
}

export function picture(id: string, thumb = false) {
  return assetUrl('media/' + id + (thumb ? '-sm' : '') + '.webp')
}
