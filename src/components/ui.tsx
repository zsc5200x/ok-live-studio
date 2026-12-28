import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, FileVideo, LoaderCircle, Music2, Upload, X } from 'lucide-react'
import { useStudio } from '../core/studio'
import { builtins, type AccessibleMedia } from '../core/storage'
import { type Medium, type Status, statusLabel } from '../core/model'

export function IconButton({ label, className = '', children, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={'icon-button ' + className} title={label} aria-label={label} {...props}>
    {children}
  </button>
}
export function Avatar({ id }: { id: number }) {
  return <span aria-hidden="true" className="avatar" style={{
    backgroundPosition: ((id % 3) * 50) + '% ' + (Math.floor(id / 3) * 50) + '%',
  }} />
}
export function StatusTag({ status }: { status: Status }) {
  return <span className={'status ' + status}><i />{statusLabel[status]}</span>
}
export function Heading({ title, children, accent }: { title: string; children?: ReactNode; accent?: boolean }) {
  return <div className={'module-heading' + (accent ? ' accent' : '')}><h2>{title}</h2>{children}</div>
}
export function Modal({ title, children, onClose, wide, compact }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean; compact?: boolean
}) {
  const { prefs, toast } = useStudio()
  const ref = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  const id = useId()
  useEffect(() => {
    const node = ref.current!
    node.showModal()
    const input = node.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-initial]')
    input?.focus()
    input?.select()
    return () => node.close()
  }, [])
  return createPortal(<dialog ref={ref} aria-labelledby={id} data-motion={prefs.motion ? 'on' : 'off'} className={wide ? 'wide' : compact ? 'compact' : ''}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); onClose() }}
    onPointerDown={e => { backdrop.current = e.target === ref.current }}
    onClick={e => { if (e.target === ref.current && backdrop.current) onClose() }}>
    <div className="modal-layout">
      <div className="modal-header">
        <h2 id={id}>{title}</h2>
        <IconButton label="关闭" onClick={onClose}><X /></IconButton>
      </div>
      <div className="modal-body">{children}</div>
      {toast && <div className="modal-toast" role="status"><span>{toast}</span></div>}
    </div>
  </dialog>, document.body)
}
export function Actions({ cancel, confirm = '确定', disabled, danger, onConfirm, children }: {
  cancel: () => void; confirm?: string; disabled?: boolean; danger?: boolean; onConfirm?: () => void; children?: ReactNode
}) {
  return <div className="actions">
    {children}
    <button type="button" className="btn subtle" onClick={cancel}>取消</button>
    <button type={onConfirm ? 'button' : 'submit'} disabled={disabled} className={'btn ' + (danger ? 'danger' : 'primary')}
      onClick={onConfirm}>{confirm}</button>
  </div>
}
export function Confirm({ title, text, label, cancel, onConfirm }: {
  title: string; text: string; label: string; cancel: () => void; onConfirm: () => void
}) {
  return <Modal title={title} onClose={cancel} compact>
    <p className="confirm-message">{text}</p>
    <Actions cancel={cancel} confirm={label} danger onConfirm={onConfirm} />
  </Modal>
}
export function Toggle({ label, checked, onChange, hint, disabled }: {
  label: string; checked: boolean; onChange: (value: boolean) => void; hint?: string; disabled?: boolean
}) {
  return <button type="button" className="toggle-row" role="switch" aria-label={label} aria-checked={checked} disabled={disabled}
    onClick={() => onChange(!checked)}>
    <span>{label}{hint && <small>{hint}</small>}</span><span className="switch" aria-hidden="true" />
  </button>
}
export function Select({ label, value, choices, onChange, disabled }: {
  label: string; value: string; choices: string[]; onChange: (value: string) => void; disabled?: boolean
}) {
  return <span className="select">
    <select value={value} onChange={e => onChange(e.target.value)} aria-label={label} disabled={disabled}>
      {choices.map(v => <option key={v}>{v}</option>)}
    </select><ChevronDown />
  </span>
}
export function Thumb({ media, name = '' }: { media?: AccessibleMedia; name?: string }) {
  if (!media) return <span className="thumb-empty"><FileVideo /></span>
  if (media.type === 'video') return <video src={media.src + '#t=0.1'} muted playsInline preload="metadata" aria-label={name} />
  if (media.type === 'audio') return <Music2 />
  return <img src={media.thumb ?? media.src} alt={name} draggable={false} />
}

export function Uploader({ onAsset, types = ['image', 'video'], label = '上传图片或视频', children, className = 'btn subtle' }: {
  onAsset: (asset: AccessibleMedia) => void; types?: Medium[]; label?: string; children?: ReactNode; className?: string
}) {
  const { library } = useStudio()
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function read(file?: File) {
    if (!file) return
    setBusy(true)
    setError('')
    try { onAsset(await library.save(file, types)) }
    catch (err) { setError(err instanceof Error ? err.message : '文件读取失败') }
    finally { setBusy(false) }
  }
  return <div className="uploader">
    <input hidden ref={fileInput} type="file" aria-label={label + '文件'} accept={types.map(t => t + '/*').join(',')}
      onChange={e => { void read(e.target.files?.[0]); e.target.value = '' }} />
    <button type="button" title={label} aria-label={label} className={className} disabled={busy} onClick={() => fileInput.current?.click()}>
      {busy ? <LoaderCircle className="spin" /> : (children || <><Upload />{label}</>)}
    </button>
    {error && <p role="alert" className="error-text">{error}</p>}
  </div>
}
export function MediaPicker({ value, onChange, imageOnly = false }: {
  value: string; onChange: (id: string) => void; imageOnly?: boolean
}) {
  const { library } = useStudio()
  const types: Medium[] = imageOnly ? ['image'] : ['image', 'video']
  const assets = [...library.local.filter(m => types.includes(m.type)), ...builtins]
  return <>
    <div className="asset-grid small">
      {assets.map(item => <button key={item.id} type="button" aria-label={item.name} title={item.name}
        aria-pressed={value === item.id} className="asset-choice" onClick={() => onChange(item.id)}>
        <Thumb media={item} />
        {value === item.id && <span className="chosen"><Check /></span>}
      </button>)}
    </div>
    <Uploader types={types} label={imageOnly ? '上传场景封面' : '上传图片或视频'} onAsset={m => onChange(m.id)} />
  </>
}
