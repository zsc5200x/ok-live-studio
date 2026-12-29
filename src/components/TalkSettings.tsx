import { useEffect } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { useStudio } from '../core/studio'
import { singleKey, talkKeyName } from '../core/talkKey'
import type { Preferences } from '../core/model'

export default function TalkSettings() {
  const { prefs: { talk }, patch, bindingKey, setBindingKey, notify } = useStudio()
  const { mode, key } = talk
  useEffect(() => {
    if (!bindingKey) return
    const cancel = () => setBindingKey(false)
    const record = (e: KeyboardEvent) => {
      if (e.key === 'Tab') return cancel()
      e.preventDefault()
      e.stopPropagation()
      if (!e.isTrusted || e.repeat) return
      if (e.key === 'Escape') return cancel()
      const next = singleKey(e)
      if (!next) return notify('请选择字母、数字、空格、功能键或单个修饰键')
      patch({ talk: { mode, key: next } })
      cancel()
    }
    window.addEventListener('keydown', record, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', record, true)
      window.removeEventListener('blur', cancel)
    }
  }, [bindingKey, mode, notify, patch, setBindingKey])

  return <section className="talk-settings" aria-label="按住说话">
    <div className="talk-row">
      <strong>真人麦克风</strong>
      <span className="select">
        <select aria-label="开麦方式" value={mode} onChange={e => {
          patch({ talk: { key, mode: e.target.value as Preferences['talk']['mode'] } })
          e.target.blur()
        }}>
          <option value="local">按住说话 · 仅本机</option>
          {location.protocol !== 'file:' && <option value="mix">按住说话 · BlackHole</option>}
          <option value="manual">手动开关</option>
        </select><ChevronDown />
      </span>
    </div>
    {mode !== 'manual' && <div className="talk-row">
      <span>开麦键</span>
      <button type="button" className="talk-key" aria-label="修改开麦键" aria-pressed={bindingKey}
        onBlur={() => setBindingKey(false)} onClick={e => {
          e.currentTarget.focus()
          setBindingKey(!bindingKey)
        }}>
        {bindingKey ? '请按新键…' : <><kbd>{talkKeyName(key)}</kbd>改键</>}
      </button>
      <button type="button" className="icon-button" title="恢复默认按键" aria-label="恢复默认按键"
        disabled={key === 'Meta'} onClick={() => patch({ talk: { mode, key: 'Meta' } })}><RotateCcw /></button>
    </div>}
    <small>{bindingKey ? '按单个键完成设置，Esc 取消。' : mode === 'manual' ? '手动开启后会持续收音，需再次点击关麦。'
      : '在本页按住说话，松开或切走即关麦。' + (mode === 'mix' ? '人声送至 BlackHole 2ch，使用它的应用都能听到。' : '仅驱动粒子，不转发。')}</small>
  </section>
}
