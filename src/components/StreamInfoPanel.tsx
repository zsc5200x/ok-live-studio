import { useState, type CSSProperties } from 'react'
import { Check, Pencil, Plus, X } from 'lucide-react'
import { useStudio } from '../core/studio'
import type { Info } from '../core/model'
import { mergeEdits } from '../core/preferences'
import { Actions, IconButton, Modal, Select } from './ui'
import ServiceCards from './ServiceCards'

const categories = ['科技资讯', '生活分享', '虚拟直播', '游戏竞技', '音乐现场', '数码评测', '知识课堂', '户外旅行']
const audiences = ['所有人', '仅粉丝', '仅自己']
const fields = { title: '直播标题', subtitle: '直播副标题', category: '直播分类',
  audience: '观众范围', announcement: '直播公告', tags: '直播标签', info: '直播信息' }
type Field = keyof typeof fields
const firstFields = ['title', 'subtitle', 'announcement'] as const

function headline(text: string) {
  const chars = Array.from(text.trim())
  const n = chars.length
  const lines = n > 2 ? [chars.slice(0, Math.ceil(n/2)).join(''), chars.slice(Math.ceil(n/2)).join('')] : [text]
  return <span className="headline-words" data-long={n > 7} style={{ '--title-size': Math.min(22, 84 / Math.ceil(n / 2)) + 'cqw' } as CSSProperties}>
    {lines.map((line, i) => <span key={i}>{line}</span>)}
  </span>
}
export default function StreamInfoPanel() {
  const { prefs, open, dialog } = useStudio()
  const [draft, setDraft] = useState<Info>()
  const editing = dialog !== null && Object.hasOwn(fields, dialog)
  const info = editing && draft ? draft : prefs.info
  return <section className="stream-info" aria-label="直播信息">
    <h1>
      <button title="编辑直播标题" aria-label="编辑直播标题" className="text-edit headline" onClick={() => open('title')}>
        {headline(info.title || '直播标题')}<Pencil />
      </button>
    </h1>
    <button className="text-edit subtitle" title="编辑直播副标题" aria-label="编辑直播副标题" onClick={() => open('subtitle')}>
      <span>{info.subtitle || '添加副标题'}</span><Pencil />
    </button>
    <ServiceCards />
    {editing && <InfoDialog field={dialog as Field} live={setDraft} reset={() => setDraft(undefined)} />}
  </section>
}

function InfoDialog({ field, live, reset }: {
  field: Field; live: (draft: Info) => void; reset: () => void
}) {
  const { prefs, close, patch, notify } = useStudio()
  const [original] = useState(prefs.info)
  const [draft, setDraft] = useState(original)
  const [index, setIndex] = useState<number>()
  const [tag, setTag] = useState('')
  const [error, errorText] = useState('')
  const all = field === 'info'
  function update(changes: Partial<Info>) {
    const next = { ...draft, ...changes }
    setDraft(next); live(next); errorText('')
  }
  function cancel() { reset(); close() }
  function acceptTag(): string[] | undefined {
    const value = tag.trim()
    if (!value) return draft.tags
    const list = [...draft.tags]
    if (list.some((v,i) => i !== index && v === value)) { errorText('已有同名标签'); return }
    if (index === undefined && list.length >= 5) { errorText('最多可以设置 5 个标签'); return }
    list[index ?? list.length] = value
    update({ tags: list }); setTag(''); setIndex(undefined)
    return list
  }
  function save() {
    if (!draft.title.trim()) return errorText('请输入直播标题')
    if (!draft.category.trim()) return errorText('请选择或填写直播分类')
    const tags = acceptTag()
    if (!tags) return
    patch({ info: mergeEdits(original, { ...draft, tags, title: draft.title.trim(), category: draft.category.trim() }, prefs.info) })
    cancel(); notify(fields[field] + '已更新')
  }
  return <Modal wide={all} title={'编辑' + fields[field]} onClose={cancel}>
    <form className={all ? 'form info-form' : 'form'} onSubmit={e => { e.preventDefault(); save() }}>
      {firstFields.filter(key => all || field === key).map(key => {
        const max = key === 'title' ? 24 : key === 'subtitle' ? 36 : 120
        return <label className={'field field-' + key} key={key}>
          <span>{fields[key]}<small>{draft[key].length} / {max}</small></span>
          {key === 'announcement'
            ? <textarea data-initial rows={3} maxLength={max} value={draft[key]} onChange={e => update({ [key]: e.target.value })} />
            : <input data-initial maxLength={max} value={draft[key]} onChange={e => update({ [key]: e.target.value })} />}
        </label>
      })}
      {(all || field === 'category') && <div className="field field-category">
        <label htmlFor="category">直播分类</label>
        <input id="category" data-initial placeholder="输入或选择分类" maxLength={12} value={draft.category} onChange={e => update({ category: e.target.value })} />
        <div className="chips">{categories.map(item =>
          <button key={item} type="button" aria-pressed={draft.category === item} onClick={() => update({ category: item })}>{item}</button>)}</div>
      </div>}
      {(all || field === 'audience') && <label className="field">观众范围
        <Select label="观众范围" value={draft.audience} choices={audiences} onChange={audience => update({ audience })} />
      </label>}
      {(all || field === 'tags') && <div className="field field-tags">
        <label htmlFor="new-tag">直播标签 · 最多 5 个</label>
        <div className="chips tag-chips">{draft.tags.map((v, i) =>
          <span key={i}>
            <button type="button" aria-pressed={i === index} onClick={() => { setTag(v); setIndex(i) }}>{v}</button>
            <IconButton label={'移除标签' + v} onClick={() => {
              update({ tags: draft.tags.filter((_, ix) => ix !== i) }); setIndex(undefined); setTag('')
            }}><X /></IconButton>
          </span>)}</div>
        <div className="inline-field">
          <input id="new-tag" data-initial value={tag} placeholder={index === undefined ? '输入新标签' : '编辑标签'} maxLength={8}
            onChange={e => setTag(e.target.value)} />
          <button type="button" className="btn subtle" disabled={!tag.trim()} onClick={acceptTag}>
            {index === undefined ? <Plus /> : <Check />}{index === undefined ? '添加' : '更新'}
          </button>
        </div>
      </div>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <Actions cancel={cancel} confirm="保存修改" />
    </form>
  </Modal>
}
