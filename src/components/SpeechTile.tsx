import { useEffect, useRef, useState } from 'react'
import { AudioLines, Check, ChevronDown, Cloud, Headphones, Laptop, Settings, Square, Volume2, VolumeX } from 'lucide-react'
import { useStudio } from '../core/studio'
import { useCommentForwarding } from '../core/commentForwarding'
import { voices, type SpeechPrefs } from '../core/speechOptions'
import { configureSpeech, forgetSpeech, removeStoredSpeech, speechAvailability, SpeechError, type SpeechAvailability } from '../core/speechService'
import { readingStates } from '../core/microphoneTypes'
import { workspace } from '../core/workspace'
import { Confirm, Modal, Toggle } from './ui'

export default function SpeechTile() {
  const { prefs, speech: { state }, microphone, dialog, open, close, remoteMix } = useStudio()
  const forwarding = useCommentForwarding()
  const { pending, change, lastOutput } = forwarding
  const remoteReading = remoteMix && remoteMix.reading !== 'off'
  const outputHint = remoteMix ? remoteReading ? '另一页已开启评论朗读，输出至 BlackHole 2ch' : '另一页正在使用 BlackHole 2ch'
    : '评论仅送到 BlackHole 2ch' + (lastOutput ? ' · 最近转发 ' + lastOutput : '')
  const settings = () => open('speech')
  const busy = state.phase !== 'idle'
  const status = remoteReading ? readingStates[remoteMix.reading]
    : pending ? '连接中' : state.error ? '请检查' : busy ? state.preview ? '试听中' : state.phase === 'loading' ? '合成中' : '朗读中'
    : !state.enabled ? '已关闭' : state.frozen || state.blocked ? '已暂停' : state.connected ? '等评论' : '待连接'
  const on = !!remoteReading || state.enabled || busy || pending
  const toggle = () => {
    if (remoteMix) return settings()
    if (on) change(false)
    else if ((prefs.speech.engine === 'tencent' && !state.consent) || location.protocol === 'file:' || state.error || state.blocked) settings()
    else change(true)
  }
  return <div className="source-tile speech-tile" data-enabled={on} data-error={!!state.error}>
    <button type="button" className="source-line speech-title" aria-label="TTS 配置" aria-haspopup="dialog" onClick={settings}>
      <span>TTS 配置</span><Settings />
    </button>
    <div className="source-line">
      <button className="speech-state" type="button" onClick={settings} title={remoteMix ? outputHint : state.error || state.blocked || outputHint}>
        <AudioLines />{status}
      </button>
      <button type="button" className="speech-toggle" aria-pressed={on} onClick={toggle} disabled={!on && microphone.state.pending === 'mic'}
        aria-label={remoteMix ? '查看其他页面的转发状态' : on ? '关闭评论朗读' : '开启评论朗读'}
        title={remoteMix ? outputHint : on ? '关闭评论朗读' : '开启评论朗读，仅送到 BlackHole 2ch'}>
        <span className="switch" aria-hidden="true" />
      </button>
    </div>
    {dialog === 'speech' && <Modal title="TTS 配置" onClose={close}>
      {location.protocol === 'file:' ? <>
        <p className="muted">朗读直播评论需要本机工作台服务。请打开服务版，连接抖音直播间后使用。</p>
        <div className="actions">
          <button type="button" className="btn subtle" onClick={close}>关闭设置</button>
          <a className="btn primary" href="http://127.0.0.1:5173/" target="_blank" rel="noreferrer">打开本机工作台</a>
        </div>
      </> : <SpeechSettings forwarding={forwarding} />}
    </Modal>}
  </div>
}

function SpeechSettings({ forwarding }: { forwarding: ReturnType<typeof useCommentForwarding> }) {
  const { pending, change: toggle, problem: deviceProblem, lastOutput } = forwarding
  const { prefs, speech: { reader, state }, close, patch, open, microphone, remoteMix, sync, keyRevision } = useStudio()
  const options = prefs.speech
  const { engine, speed, volume } = options
  const cloud = engine === 'tencent'
  const change = (partial: Partial<SpeechPrefs>) => patch({ speech: { ...options, ...partial } })
  const [checked, setChecked] = useState<{ cloud: boolean; status: SpeechAvailability }>()
  // 切换引擎或另一页刚保存时，不用上一次查询的结果显示空表单或允许旧版授权。
  const availability = checked?.cloud === cloud && (!checked.status.keyRevision || checked.status.keyRevision === keyRevision)
    ? checked.status : undefined
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  const [revision, refresh] = useState(0)
  const id = useRef<HTMLInputElement>(null)
  const key = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    setProblem('')
    setChecked(undefined)
    setConfirmRemoval(false)
    void speechAvailability(controller.signal, cloud).then(data => {
      if (controller.signal.aborted) return
      setChecked({ cloud, status: data })
      if (data.keyRevision && data.keyRevision !== keyRevision) void workspace.sync()
    }).catch(error => {
      if (!controller.signal.aborted) setProblem(error instanceof SpeechError ? error.message : '无法连接朗读服务，请检查本机工作台')
    })
    return () => controller.abort()
  }, [revision, state.error, cloud, keyRevision])
  async function updateCredentials(remove = false) {
    if (saving || !availability || !cloud) return
    setSaving(true)
    setConfirmRemoval(false)
    setProblem('')
    try {
      if (remove) {
        if (availability.cloud !== 'keychain' || !availability.keyRevision) return
        await removeStoredSpeech(availability.keyRevision)
      } else {
        if (!id.current || !key.current || availability.cloud !== 'none') return
        const secretId = id.current.value.trim(), secretKey = key.current.value.trim()
        key.current.value = id.current.value = ''
        await configureSpeech(secretId, secretKey, availability.keychain ? availability.keyRevision : undefined)
      }
      reader.reset()
      if (availability.keychain) await workspace.sync()
      refresh(n => n + 1)
    } catch (error) {
      if (error instanceof SpeechError && error.code === 'changed') refresh(n => n + 1)
      else setProblem(error instanceof SpeechError ? error.message : '密钥设置失败，请检查本机服务')
    } finally { setSaving(false) }
  }
  const configured = availability && availability.cloud !== 'none'
  const ready = cloud ? configured && state.consent : availability?.local
  const busy = state.phase !== 'idle'
  const remoteReading = !!remoteMix && remoteMix.reading !== 'off'
  const noPreview = !!remoteMix || pending || !!microphone.state.pending || microphone.state.mic || state.enabled
  const hint = remoteMix ? (remoteReading ? '另一页已开启朗读（' + readingStates[remoteMix.reading] + '）。' : '另一页正在使用虚拟麦克风。') +
    '请先在原页停止全部转发，再用本页控制。'
    : pending ? '正在连接虚拟麦克风，再点一次可取消。' : state.blocked || (state.frozen ? '评论显示已暂停，恢复后只读新评论。'
    : !state.connected ? '连接抖音后朗读昵称和评论，跳过模拟消息。'
    : state.queued ? '还有 ' + state.queued + ' 条评论待播' : lastOutput ? '最近转发 ' + lastOutput
    : state.enabled ? '等待新评论，按“昵称说，评论内容”朗读。' : '按“昵称说，评论内容”朗读，跳过历史消息。')

  return <div className="speech-settings">
    {sync !== 'local' && <div className="speech-sync" data-sync={sync} role="status">
      <span>{sync === 'ready' ? '朗读参数已在本机同步' : sync === 'saving' ? '正在保存朗读参数…' : '本机同步中断，稍后自动重试'}</span>
      {(remoteMix || microphone.state.mic || state.enabled) && <span>{remoteMix ? '另一页控制转发' : '本页控制转发'}</span>}
    </div>}
    <div className="speech-engines" role="group" aria-label="朗读方式">
      <button type="button" aria-pressed={!cloud} disabled={saving || pending || remoteReading} onClick={() => change({ engine: 'local' })}>
        <Laptop />本机合成</button>
      <button type="button" aria-pressed={cloud} disabled={saving || pending || remoteReading} onClick={() => change({ engine: 'tencent' })}>
        <Cloud />腾讯云</button>
    </div>
    {cloud && !availability && !problem && <p className="speech-loading">正在检查本机密钥…</p>}
    {cloud && availability && <div className="speech-cloud">
      {configured ? <div className="speech-keys-ready">
        <Check />{availability.cloud === 'keychain' ? '密钥已存入本机钥匙串' :
          availability.cloud === 'server' ? '本机服务已配置密钥' : '已加载本页密钥'}
        {availability.cloud === 'keychain' && <button type="button" disabled={saving || pending}
          onClick={() => setConfirmRemoval(true)}>移除密钥</button>}
        {availability.cloud === 'session' && <button type="button" onClick={() => {
          reader.reset()
          forgetSpeech()
          setChecked(undefined)
          refresh(n => n + 1)
        }}>清除密钥</button>}
      </div> : <form className="speech-keys" autoComplete="off" onSubmit={e => { e.preventDefault(); void updateCredentials() }}>
        <input ref={id} type="password" aria-label="SecretId" placeholder="SecretId" autoComplete="off"
          spellCheck={false} required minLength={8} maxLength={128} />
        <input ref={key} type="password" aria-label="SecretKey" placeholder="SecretKey" autoComplete="new-password"
          spellCheck={false} required minLength={8} maxLength={256} />
        <div>
          <small>{availability.keychain ? '保存一次，本机各浏览器共用，重启后仍可使用。' : '密钥仅存本机内存，刷新或空闲一小时后失效。'}</small>
          <button className="btn subtle" disabled={saving} type="submit">{saving ? '配置中…' : availability.keychain ? '保存到钥匙串' : '应用密钥'}</button>
        </div>
      </form>}
      <label className="speech-consent">
        <input type="checkbox" checked={state.consent} disabled={!configured || saving}
          onChange={e => reader.consent(e.target.checked, availability.keyRevision)} />
        <span>同意本页将示例或新评论（含昵称）交给腾讯云合成，可能产生费用。</span>
      </label>
    </div>}
    {!cloud && availability && !availability.local && <p className="error-text">本机合成需要 macOS，可以切换到腾讯云。</p>}
    {problem && <p className="error-text" role="alert">{problem}
      {!availability && <button type="button" onClick={() => refresh(n => n + 1)}>重试</button>}</p>}
    <div className="speech-controls">
      <label className="settings-row">朗读音色
        <span className="select">
          <select aria-label="朗读音色" value={options[engine]} onChange={e => change({ [engine]: e.target.value })}>
            {Object.entries(voices[engine]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select><ChevronDown />
        </span>
      </label>
      <label className="settings-row">语速
        <input type="range" min=".8" max="1.5" step=".1" value={speed} aria-label="朗读语速"
          onChange={e => change({ speed: e.target.valueAsNumber })} /><span>{speed.toFixed(1)}×</span>
      </label>
      <label className="settings-row">音量
        <input type="range" min="0" max="100" value={volume} aria-label="朗读音量"
          onChange={e => change({ volume: e.target.valueAsNumber })} /><span>{volume}%</span>
      </label>
    </div>
    <Toggle label="自动朗读新评论" checked={remoteReading || state.enabled || pending} onChange={toggle} hint={hint}
      disabled={!!remoteMix || (!state.enabled && !pending && (!ready || saving || !!state.blocked || !!microphone.state.pending))} />
    <button type="button" className="mix-speech-link" onClick={() => open('microphone')} disabled={saving || pending}>
      <span className="mix-only"><VolumeX />
        <span>仅输出至 <span className="mix-target">{microphone.state.output?.name ?? 'BlackHole 2ch'}</span></span>
      </span>
      <span>麦克风配置<ChevronDown /></span>
    </button>
    {!remoteMix && (state.error || (!state.enabled && deviceProblem)) &&
      <p className="error-text" role="alert">{state.error || deviceProblem}</p>}
    <div className="actions">
      {busy ? <button type="button" className="btn subtle" onClick={reader.stop}>
        <Square />{state.preview ? '停止试听' : '停止当前朗读'}</button>
        : <button type="button" className="btn subtle" disabled={!ready || !!state.blocked || noPreview}
          title={noPreview ? '转发期间不外放示例语音' : '只在电脑上播放示例句'} onClick={reader.preview}>
          {cloud ? <Headphones /> : <Volume2 />}本机试听</button>}
      <button type="button" className="btn primary" disabled={saving} onClick={close}>完成</button>
    </div>
    {confirmRemoval && <Confirm title="从本机钥匙串移除密钥？" label="确认移除"
      text="本工作台所有浏览器的腾讯云朗读都会停止。再次使用时需要重新填写密钥。"
      cancel={() => setConfirmRemoval(false)} onConfirm={() => void updateCredentials(true)} />}
  </div>
}
