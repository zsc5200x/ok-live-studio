import { useId, useState, type CSSProperties } from 'react'
import { Check, Images, MonitorSmartphone, Pencil, PenLine } from 'lucide-react'
import { appNames, cardLimits, defaultServices, serviceApps, type ServiceApp, type ServiceCard } from '../core/services'
import { mergeEdits } from '../core/preferences'
import { useStudio } from '../core/studio'
import { Actions, Modal } from './ui'
import chatgpt from './app-icons/chatgpt.svg?inline'
import uu from './app-icons/uu.svg?inline'
import claude from './app-icons/claude.svg?inline'
import gemini from './app-icons/gemini.svg?inline'

const marks = { chatgpt, uu, claude, gemini }
const symbols = { chatgpt: PersonalIcon, uu: MonitorSmartphone, claude: PenLine, gemini: Images }
type EditField = 'name' | 'title' | number

function PersonalIcon() {
  return <svg viewBox="0 0 32 28" fill="currentColor" aria-hidden="true">
    <g opacity=".78">
      <circle cx="23" cy="9.5" r="4.5" />
      <path d="M16 22a7.5 7.5 0 0 1 15 0v.5a1.5 1.5 0 0 1-1.5 1.5H16Z" />
    </g>
    <g stroke="var(--sheet-tint)" strokeWidth="1.7">
      <circle cx="12" cy="8" r="7.2" />
      <path d="M1 24.6C1 18.9 5.9 15 12 15s11 3.9 11 9.6c0 1.5-.9 2.3-2.2 2.3H3.2C1.9 26.9 1 26.1 1 24.6Z" />
    </g>
  </svg>
}

function AppMark({ app }: { app: ServiceApp }) {
  const id = useId()
  // 保持应用标记的原始比例，沿外框绘制流光，避免覆盖图案。
  const size = { chatgpt: 49, uu: 55, claude: 43, gemini: 46 }[app]
  return <svg className="app-mark" viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2=".4" y2="1">
        <stop stopColor="#fff" /><stop offset="1" stopColor="#eef3fc" />
      </linearGradient>
    </defs>
    <rect className="app-outline" x="1" y="1" width="62" height="62" rx="17" pathLength="100" />
    <rect className="app-orbit" x="1" y="1" width="62" height="62" rx="17" pathLength="100" />
    <rect x="5" y="5" width="54" height="54" rx="13" fill={'url(#' + id + ')'} />
    <image className="app-symbol" href={marks[app]} x={(64-size)/2} y={(64-size)/2} width={size} height={size} />
  </svg>
}

function CardFace({ app, card, edit }: { app: ServiceApp; card: ServiceCard; edit?: (field: EditField) => void }) {
  const Symbol = symbols[app]
  const rows = card.lines.map((text, index) => ({ text, index })).filter(row => row.text.trim())
  const titleSize = 59 / Math.max(1, Array.from(card.title).length)
  const heading = <><Symbol aria-hidden="true" /><strong style={{ '--heading-fit': titleSize + 'cqw' } as CSSProperties}>
    {card.title}
  </strong>{edit && <Pencil />}</>
  return <div className="service-sheet" data-app={app}>
    {edit ? <button className="service-heading" type="button" title="编辑应用文案" aria-label={'编辑' + card.name + '文案'}
      onClick={() => edit('title')}>{heading}</button> : <div className="service-heading">{heading}</div>}
    <div className="service-lines">
      {rows.map(({ text, index }) => {
        const line = <><span className="service-tick"><Check aria-hidden="true" /></span><span>{text}</span></>
        return edit ? <button className="service-line" type="button" key={index} data-long={text.length > 12}
          title={text} aria-label={'编辑第' + (index + 1) + '条说明，' + text} onClick={() => edit(index)}>{line}</button>
          : <div className="service-line" key={index} data-long={text.length > 12}>{line}</div>
      })}
    </div>
  </div>
}

function ServiceEditor({ app, initial, field, close }: {
  app: ServiceApp; initial: ServiceCard; field: EditField; close: () => void
}) {
  const { prefs, patch, notify } = useStudio()
  const [original] = useState(initial)
  const [draft, setDraft] = useState(original)
  const valid = !!draft.name.trim() && !!draft.title.trim() && draft.lines.some(line => line.trim())
  function updateLine(index: number, text: string) {
    const lines: ServiceCard['lines'] = [...draft.lines]
    lines[index] = text
    setDraft({ ...draft, lines })
  }
  function submit() {
    if (!valid) return
    const [first, second, third, fourth] = draft.lines
    const card: ServiceCard = {
      name: draft.name.trim(), title: draft.title.trim(), lines: [first.trim(), second.trim(), third.trim(), fourth.trim()],
    }
    const services = prefs.services
    patch({ services: { ...services, cards: { ...services.cards,
      [app]: mergeEdits(original, card, services.cards[app]) } } })
    close()
    notify(card.name + ' 文案已更新')
  }
  return <Modal title={'编辑 ' + appNames[app] + ' 文案'} onClose={close}>
    <form className="form service-form" onSubmit={e => { e.preventDefault(); submit() }}>
      <div className="service-preview" aria-hidden="true">
        <CardFace app={app} card={draft} />
      </div>
      <div className="service-fields">
        <label className="field">应用名称
          <input data-initial={field === 'name' || undefined} value={draft.name} maxLength={cardLimits.name}
            onChange={e => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label className="field">卡片标题
          <input data-initial={field === 'title' || undefined} value={draft.title} maxLength={cardLimits.title}
            onChange={e => setDraft({ ...draft, title: e.target.value })} />
        </label>
      </div>
      <div className="field">
        <span>服务说明<small>空行会隐藏，至少保留一条</small></span>
        {draft.lines.map((line, i) => <label className="service-input" key={i}>
          <span>{i + 1}</span>
          <input data-initial={field === i || undefined} aria-label={'第' + (i + 1) + '条说明'}
            value={line} maxLength={cardLimits.line} placeholder="添加说明" onChange={e => updateLine(i, e.target.value)} />
        </label>)}
      </div>
      <Actions cancel={close} confirm="保存文案" disabled={!valid}>
        <button className="btn subtle" type="button" onClick={() => setDraft(defaultServices().cards[app])}>恢复示例</button>
      </Actions>
    </form>
  </Modal>
}

export default function ServiceCards() {
  const { prefs: { services }, patch } = useStudio()
  const { cards, selected } = services
  const [editor, setEditor] = useState<{ app: ServiceApp; field: EditField }>()
  const edit = (field: EditField) => setEditor({ app: selected, field })
  return <div className="service-cards">
    <div className="app-options" role="group" aria-label="选择应用">
      {serviceApps.map(app => {
        const active = app === selected
        const label = cards[app].name
        return <button key={app} type="button" aria-pressed={active} data-app={app}
          title={active ? '编辑 ' + label + ' 文案' : '显示 ' + label + ' 服务卡'}
          aria-label={label === appNames[app] ? label : label + ' · ' + appNames[app]}
          onClick={() => active ? edit('name') : patch({ services: { ...services, selected: app } })}>
          <AppMark app={app} />
          <span data-custom={label !== appNames[app] || undefined}>{label}</span>
        </button>
      })}
    </div>
    <div className="service-content" aria-live="polite" aria-atomic="true">
      <CardFace app={selected} key={selected} card={cards[selected]} edit={edit} />
    </div>
    {editor && <ServiceEditor app={editor.app} initial={cards[editor.app]} field={editor.field} close={() => setEditor(undefined)} />}
  </div>
}
