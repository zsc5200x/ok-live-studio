// 只保存单键代码，不保存按下状态。左右修饰键使用相同绑定。
const names: Record<string, string> = {
  Meta: '⌘ Command', Control: 'Control', Alt: 'Option', Shift: 'Shift', Space: '空格',
}
export function validTalkKey(code: unknown): code is string {
  return typeof code === 'string' && (Object.hasOwn(names, code) || /^(Key[A-Z]|Digit\d|F(?:[1-9]|1\d|2[0-4]))$/.test(code))
}
export function talkKeyName(code: string, compact = false) {
  if (compact && code === 'Meta') return '⌘'
  return names[code] ?? code.replace(/^(Key|Digit)/, '')
}
export function singleKey(e: KeyboardEvent) {
  const code = e.code.replace(/^(Meta|Control|Shift|Alt)(Left|Right)$/, '$1')
  if (e.isComposing || e.keyCode === 229 || !validTalkKey(code)) return
  if ((e.metaKey && code !== 'Meta') || (e.ctrlKey && code !== 'Control') ||
      (e.shiftKey && code !== 'Shift') || (e.altKey && code !== 'Alt')) return
  return code
}
