import { useId } from 'react'
import { useStudio } from '../core/studio'
import { Modal, Toggle } from './ui'

function Line({ data, alt = false }: { data: number[]; alt?: boolean }) {
  const id = useId().replace(/:/g, '')
  const lo = Math.min(...data), hi = Math.max(...data)
  const path = data.map((value, i) => (i ? 'L' : 'M') + i * 120/(data.length-1) + ' ' +
    (31 - (value - lo) * 26 / Math.max(hi-lo, 11))).join(' ')
  return <svg className="spark" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={alt ? '#74edcb' : '#ff897b'} />
        <stop offset=".47" stopColor={alt ? '#61cae6' : '#ef9295'} />
        <stop offset=".57" stopColor={alt ? '#61cae6' : '#7198fc'} />
        <stop offset="1" stopColor={alt ? '#5f9bfa' : '#454ac8'} />
      </linearGradient>
    </defs>
    <path d={path} stroke={'url(#' + id + ')'} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" fill="none" />
  </svg>
}
function Blocks({ levels }: { levels: number[] }) {
  return <div className="gpu-chart" aria-hidden="true">
    {levels.map((value,i) => <span key={i}>{Array.from({ length: value }, (_, j) => <i key={j} />)}</span>)}
  </div>
}
function Meter({ value }: { value: number }) {
  return <div className="cpu-chart" aria-hidden="true">
    {Array.from({ length: 20 }, (_, i) => <i key={i} style={{
      height: (23 + 52 * Math.sin(i * .11) + 18 * Math.sin(i * 1.46)) + '%',
      opacity: i < Math.ceil(value / 5) ? 1 : .12,
      backgroundColor: i < 5 ? '#ebd985' : i < 9 ? '#ed9265' : '#ec5b80',
    }} />)}
  </div>
}
export default function SystemMonitor() {
  const { system, dialog, prefs, patch, open, close } = useStudio()
  const cards = [
    { label: '显卡', value: system.gpu + '%', chart: <Blocks levels={system.gpuBars} /> },
    { label: '内存', value: system.ram + '%', chart: <Line data={system.memoryLine} /> },
    { label: '处理器', value: system.cpu + '%', chart: <Meter value={system.cpu} /> },
    { label: '网络', value: system.latency + ' 毫秒', chart: <Line data={system.networkLine} alt /> },
  ]
  return <section className="system" aria-label="系统监测">
    <div className="data-heading"><h2>系统监测</h2></div>
    <button className="monitor-grid" aria-label="查看系统监测" onClick={() => open('monitor')}>
      {cards.map(c => <span className="monitor" key={c.label}>
        <span><b>{c.label}</b><small>{c.value}</small></span>
        {c.chart}
      </span>)}
    </button>
    {dialog === 'monitor' && <Modal title="系统监测" onClose={close}>
      <p className="muted">数据在本地模拟生成，不读取设备性能和网络信息。</p>
      {cards.map((c,i) => <div className="settings-row" key={i}>{['显卡使用率','内存占用','处理器使用率','网络延迟'][i]}<b>{c.value}</b></div>)}
      <Toggle label="自动更新模拟数据" hint="同步控制系统监测、混音器电平与模拟互动数据" checked={prefs.running} onChange={running => patch({ running })} />
      <div className="actions"><button className="btn primary" onClick={close}>完成</button></div>
    </Modal>}
  </section>
}
