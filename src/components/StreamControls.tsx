import { useState } from 'react'
import { ChevronDown, CirclePlay, Ellipsis, Grip, Pause, Radio, Square, StepForward } from 'lucide-react'
import { picture } from '../core/assets'
import { duration, effects, type Preferences } from '../core/model'
import { useStudio } from '../core/studio'
import SceneManager from './SceneManager'
import { Heading, IconButton, Modal, Select, StatusTag } from './ui'

type Effect = Preferences['transition']
function TransitionPicker() {
  const { prefs, patch } = useStudio()
  return <div className="transition-picker">
    <div className="transition-type">
      <i className={'transition-icon ' + prefs.transition} />
      <select aria-label="切换效果" value={prefs.transition} onChange={e => patch({ transition: e.target.value as Effect })}>
        {Object.entries(effects).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
      <ChevronDown />
    </div>
    <Select label="切换时长" value={prefs.duration + ' 毫秒'} choices={['150 毫秒','300 毫秒','500 毫秒','800 毫秒','1000 毫秒']}
      disabled={prefs.transition === 'cut'} onChange={value => patch({ duration: parseInt(value) })} />
  </div>
}
export function SceneTransitions() {
  const { dialog, open, close, prefs, nextScene, scene, chooseScene } = useStudio()
  const [demo, setDemo] = useState(0)
  return <section className="transitions">
    <Heading title="场景切换" />
    <div className="transition-row">
      <TransitionPicker />
      <IconButton label="场景切换设置" onClick={() => open('transitions')}><Grip /></IconButton>
    </div>
    {dialog === 'scenes' && <SceneManager />}
    {dialog === 'transitions' && <Modal title="场景切换" onClose={close}>
      <div className={'transition-demo effect-' + prefs.transition}>
        <img src={picture('dusk', true)} alt="" />
        <img key={demo} className="feed active" alt="转场预览" style={{ animationDuration: (prefs.transition === 'cut' ? 0 : prefs.duration) + 'ms' }}
          src={picture(demo%2 ? 'racing' : 'standby', true)} />
      </div>
      <TransitionPicker />
      <div className="settings-row scene-choice">当前场景
        <span className="select"><select aria-label="当前场景" value={scene.id} onChange={e => chooseScene(e.target.value)}>
          {prefs.scenes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select><ChevronDown /></span>
        <button className="btn subtle" onClick={() => open('scenes')}>全部场景</button>
      </div>
      <div className="actions">
        <button className="btn subtle" onClick={() => setDemo(old => old+1)}>预览效果</button>
        <button className="btn primary" onClick={() => { nextScene(); close() }}>切换到下一场景</button>
      </div>
    </Modal>}
  </section>
}

function ControlButtons({ details = false }: { details?: boolean }) {
  const { status, changeStatus, record, nextScene, close } = useStudio()
  const active = status !== 'offline'
  const live = status === 'live'
  const firstLabel = !active ? '开始直播' : live ? '暂停直播' : '继续直播'
  const recLabel = record.saving ? '保存录像中' : record.recording ? '停止录制' : '开始录制'
  function run(action: () => void) {
    if (details) close()
    action()
  }
  return <div className={'control-buttons' + (details ? ' detailed' : '')}>
    <button className={'round-control broadcast ' + status} aria-label={firstLabel} title={firstLabel}
      onClick={() => run(() => changeStatus(live ? 'paused' : 'live'))}>
      <span>{live ? <Pause /> : <Radio />}</span>{details && firstLabel}
    </button>
    {active && <button className="round-control end-stream" aria-label="结束直播" title="结束直播" onClick={() => run(() => changeStatus('offline'))}>
      <span><Square /></span>{details && '结束直播'}
    </button>}
    <button className={'round-control record' + (record.recording ? ' recording' : '')} disabled={record.saving}
      aria-label={recLabel} title={recLabel + ' · 本地无声录像'} onClick={() => run(record.recording ? record.stop : record.start)}>
      <span><i /></span>{details && recLabel}
    </button>
    <button className="round-control next-scene" aria-label="切换场景" title="切换场景" onClick={() => run(nextScene)}>
      <span>{active ? <StepForward /> : <CirclePlay />}</span>{details && '切换场景'}
    </button>
  </div>
}
export default function StreamControls() {
  const { status, elapsed, dialog, open, close, record } = useStudio()
  return <section className="controls" aria-label="直播控制">
    <Heading title="直播控制">
      <IconButton label="更多直播控制" onClick={() => open('controls')}><Ellipsis /></IconButton>
    </Heading>
    <ControlButtons />
    {dialog === 'controls' && <Modal title="直播控制" onClose={close}>
      <div className="settings-row"><StatusTag status={status} />{duration(elapsed)}</div>
      <p className="muted">本地演示不会推流。录制只保存预览画面，不包含声音。结束直播会停止窗口捕获和收音。</p>
      <ControlButtons details />
      <div className="settings-row">
        直播资料
        <button className="btn subtle" onClick={() => open('info')}>批量编辑</button>
      </div>
      <div className="settings-row">
        {record.recording ? '录制中 ' + duration(record.recorded) : '本地录像'}
        <button className="btn subtle" onClick={() => open('recordings')}>查看录像</button>
      </div>
    </Modal>}
  </section>
}
