import { useId, useState, type CSSProperties } from 'react'
import type { Preferences } from '../core/model'
import { mergeEdits } from '../core/preferences'
import { useStudio } from '../core/studio'
import { Actions, Modal } from './ui'

function PixelGlasses() {
  const paint = useId()
  return <svg className="footer-glasses" viewBox="0 0 50 22" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={paint} x2="0" y2="1">
        <stop stopColor="#5843a2" /><stop offset="1" stopColor="#141537" />
      </linearGradient>
    </defs>
    <g transform="rotate(-9 25 11)">
      <path d="M2 4H48V12H46V15H43V18H32V16H29V13H27V9H23V13H21V16H18V18H7V15H4V12H2Z"
        fill={'url(#' + paint + ')'} stroke="#c4a6ff" strokeWidth="1.5" />
      <path d="M3 5H47M10 17H17M33 17H40" stroke="#765bff" strokeWidth="1.8" />
      <path d="M11 7H14V10H11V13H8V10H11ZM35 7H38V10H35V13H32V10H35Z" fill="#86dbff" />
      <path d="M17 7H19V9H17V11H15V9H17ZM41 7H43V9H41V11H39V9H41Z" fill="#fff" />
    </g>
  </svg>
}

function FooterArtwork({ text, note }: Preferences['footer']) {
  // 桌面单行按字数缩放，手机允许分行，短句清空时同步收起分隔线和图案。
  const width = 14 + Array.from(text).length + (note ? 5 + Array.from(note).length : 0)
  return <span className="footer-artwork" style={{ '--footer-fit': 96 / width + 'cqw' } as CSSProperties}>
    <span className="footer-rule" aria-hidden="true" />
    <span className="footer-copy">{text}</span>
    {note && <span className="footer-note"><PixelGlasses />{note}</span>}
    <span className="footer-rule" aria-hidden="true" />
  </span>
}

function FooterEditor() {
  const { prefs, patch, close, notify } = useStudio()
  const [original] = useState(prefs.footer)
  const [text, setText] = useState(original.text)
  const [note, setNote] = useState(original.note)
  return <Modal title="编辑底部文字" onClose={close}>
    <form className="form" onSubmit={event => {
      event.preventDefault()
      if (!text.trim()) return
      patch({ footer: mergeEdits(original, { text: text.trim(), note: note.trim() }, prefs.footer) })
      close()
      notify('底部文字已更新')
    }}>
      <div className="footer-preview" aria-hidden="true">
        <FooterArtwork text={text.trim()} note={note.trim()} />
      </div>
      <label className="field">底部主文案
        <input data-initial maxLength={40} value={text} onChange={e => setText(e.target.value)} />
      </label>
      <label className="field">右侧短句
        <input maxLength={12} placeholder="留空可隐藏眼镜和短句" value={note} onChange={e => setNote(e.target.value)} />
      </label>
      <Actions cancel={close} confirm="保存文字" disabled={!text.trim()} />
    </form>
  </Modal>
}

export default function StudioFooter() {
  const { prefs, dialog, open } = useStudio()
  return <footer className="studio-footer">
    <button type="button" className="footer-edit" title="编辑底部文字" aria-label="编辑底部文字" onClick={() => open('footer')}>
      <FooterArtwork {...prefs.footer} />
    </button>
    {dialog === 'footer' && <FooterEditor />}
  </footer>
}
