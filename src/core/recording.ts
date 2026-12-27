import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Library } from './storage'
import { ratios, type Ratio } from './model'

/** 仅采集本地预览的画面。使用固定输出尺寸，录制中切换场景不打断轨道。 */
function paint(canvas: HTMLCanvasElement, stage: HTMLElement | null) {
  // 采集流需要连续读取同一画布，使用便于稳定回读的二维缓冲。
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!ctx || !stage) return
  const width = canvas.width, height = canvas.height
  ctx.fillStyle = '#0b0b12'
  ctx.fillRect(0, 0, width, height)
  const box = stage.getBoundingClientRect()
  if (box.width <= 0) return
  const k = Math.min(width / box.width, height / box.height)
  const dx = (width - box.width * k) / 2, dy = (height - box.height * k) / 2
  for (const media of stage.querySelectorAll<HTMLImageElement | HTMLVideoElement>('[data-feed]')) {
    const w = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth
    const h = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight
    if (!w || !h || (media instanceof HTMLVideoElement && media.readyState < 2)) continue
    const style = getComputedStyle(media)
    const bounds = media.getBoundingClientRect()
    const ratio = (style.objectFit === 'contain' ? Math.min : Math.max)(bounds.width / w, bounds.height / h)
    ctx.save()
    ctx.beginPath()
    ctx.rect(dx, dy, box.width * k, box.height * k)
    ctx.clip()
    ctx.translate(dx + (bounds.left - box.left + bounds.width/2) * k, dy + (bounds.top - box.top + bounds.height/2) * k)
    ctx.globalAlpha = Number(style.opacity)
    if (media.dataset.mirror === 'true') ctx.scale(-1, 1)
    ctx.scale(ratio * k, ratio * k)
    ctx.drawImage(media, -w/2, -h/2, w, h)
    ctx.restore()
  }
}

type Session = { recorder: MediaRecorder; interval: number; start: number; stream: MediaStream }
export function useRecording(stage: RefObject<HTMLElement | null>, ratio: Ratio, save: Library['save'],
  notify: (text: string) => void, openList: () => void) {
  const current = useRef<Session | null>(null)
  const [recording, setRecording] = useState(false)
  const [saving, setSaving] = useState(false)
  const [recorded, setRecorded] = useState(0)
  const [fallback, setFallback] = useState<File>()
  const stop = useCallback(() => {
    const session = current.current
    if (!session || session.recorder.state === 'inactive') return
    window.clearInterval(session.interval)
    session.recorder.stop()
    current.current = null
    setRecording(false)
    setSaving(true)
  }, [])
  useEffect(() => {
    if (!recording && !saving) return
    const tick = window.setInterval(() => {
      if (current.current) setRecorded((performance.now() - current.current.start)/1000)
    }, 500)
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => { clearInterval(tick); window.removeEventListener('beforeunload', warn) }
  }, [recording, saving])
  useEffect(() => () => {
    const session = current.current
    if (session) {
      clearInterval(session.interval)
      session.stream.getTracks().forEach(t => t.stop())
    }
  }, [])

  function start() {
    if (saving || current.current) return
    if (!stage.current?.querySelector('[data-feed].active')) {
      notify('录制前请先选择可见的素材画面')
      return
    }
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      notify('当前浏览器无法录制，请使用支持本地录屏的浏览器')
      return
    }
    const canvas = document.createElement('canvas')
    const aspect = ratios[ratio]
    canvas.width = aspect >= 1 ? 1280 : 720
    canvas.height = Math.round(canvas.width / aspect)
    paint(canvas, stage.current)
    let stream: MediaStream
    try { stream = canvas.captureStream(24) }
    catch { notify('当前画面暂时无法录制，请更换素材后再试'); return }
    try {
      // 优先选择带时长信息的录像格式，方便保存后回看和定位。
      const mimeType = ['video/mp4;codecs=avc1.42E028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
        .find(type => MediaRecorder.isTypeSupported(type) && document.createElement('video').canPlayType(type))
      const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 })
      const chunks: Blob[] = []
      const start = performance.now()
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      let failed = false
      recorder.onerror = () => { failed = true; notify('录制中断，请检查浏览器支持情况') }
      recorder.onstop = async () => {
        if (current.current?.recorder === recorder) {
          clearInterval(current.current.interval)
          current.current = null
          setRecording(false)
        }
        stream.getTracks().forEach(track => track.stop())
        const seconds = Math.max(1, Math.round((performance.now() - start) / 1000))
        try {
          if (failed) return
          if (!chunks.length) { notify('录制时间太短，没有可保存的画面'); return }
          const type = (recorder.mimeType || chunks[0].type).split(';')[0]
          const suffix = type.includes('mp4') ? '.mp4' : '.webm'
          const time = new Date().toLocaleString('zh-CN', { hour12: false }).replace(/[/:]/g, '-')
          const file = new File(chunks, '直播录制 ' + time + suffix, { type })
          try {
            await save(file, ['video'], seconds)
            notify('无声录像已保存到本机')
          } catch {
            setFallback(file)
            notify('本地空间不足，请立即下载本次录像')
          }
          openList()
        } finally { setSaving(false) }
      }
      function draw() {
        paint(canvas, stage.current)
        // 静止画面也需持续提交帧，让录制时长与实际排练一致。
        track.requestFrame?.()
      }
      recorder.start(1000)
      draw()
      const interval = window.setInterval(draw, 1000 / 24)
      current.current = { recorder, interval, start, stream }
      setRecorded(0)
      setRecording(true)
      notify('正在本地录制预览画面，不含声音')
    } catch {
      stream.getTracks().forEach(t => t.stop())
      notify('无法启动录制，请检查浏览器的媒体支持')
    }
  }
  return { recording, recorded, saving, start, stop, fallback }
}
