import { useEffect, useState } from 'react'
import { Check, Download, Film, Play, Trash2, Video } from 'lucide-react'
import { duration } from '../core/model'
import { useStudio } from '../core/studio'
import { builtins, type AccessibleMedia } from '../core/storage'
import { Confirm, IconButton, Modal, Thumb, Uploader } from './ui'

export default function MediaLibrary() {
  const { prefs, library, media, applyAsset, close, notify, record, status } = useStudio()
  const [removing, setRemove] = useState<AccessibleMedia>()
  const [busy, setBusy] = useState(false)
  const [selected, select] = useState<AccessibleMedia>()
  const assets = [...library.local.filter(m => m.type !== 'audio'), ...builtins]
  function ask(item: AccessibleMedia) {
    const scene = prefs.scenes.find(s => s.cover === item.id || s.sources.some(source => source.media === item.id))
    if (scene || prefs.musicId === item.id) {
      notify('该文件正在' + (scene ? '「' + scene.name + '」' : '混音器') + '中使用，请先更换素材')
      return
    }
    setRemove(item)
  }
  async function remove(asset: AccessibleMedia) {
    if (busy) return
    setBusy(true)
    if (await library.remove(asset)) notify('文件已从素材库删除')
    setBusy(false)
    setRemove(undefined)
  }
  function useMedia(asset: AccessibleMedia) {
    applyAsset(asset)
    close()
  }
  const [recordUrl, setUrl] = useState('')
  useEffect(() => {
    if (!record.fallback) return
    const url = URL.createObjectURL(record.fallback)
    setUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [record.fallback])
  const { dialog } = useStudio()
  const recordings = library.local.filter(item => item.recording)
  const audios = library.local.filter(item => item.type === 'audio')

  return <Modal wide title={dialog === 'recordings' ? '本地录像' : '素材库'} onClose={close}>
    {dialog === 'recordings' ? <>
      <p className="muted">本机保存的预览录像不含声音和弹幕。清除浏览器站点数据前，请先下载需要保留的文件。</p>
      {recordUrl && <a className="btn primary" download={record.fallback?.name} href={recordUrl}>下载未保存的录像</a>}
      {record.recording && <div className="settings-row">正在录制 {duration(record.recorded)}
        <button className="btn destructive" onClick={record.stop}>停止录制</button></div>}
      {!recordings.length && !record.recording && <div className="no-media"><Film />还没有本地录像
        <button className="btn subtle" onClick={() => { record.start(); close() }}>开始录制</button>
      </div>}
      {recordings.map(asset => <div key={asset.id} className="record-entry">
        <button type="button" onClick={() => select(asset)}><Play />{asset.name.replace(/\.(mp4|webm)$/i, '')}<small>{duration(asset.length ?? 0)}</small></button>
        <a className="icon-button" aria-label="下载录像" title="下载录像" href={asset.src} download={asset.name}><Download /></a>
        <IconButton label="删除录像" onClick={() => ask(asset)}><Trash2 /></IconButton>
      </div>)}
    </> : <>
      <p className="muted">选择一项，立即应用到当前场景。导入的文件仅保存在本机浏览器。</p>
      <div className="asset-grid">
        {assets.map(asset => <div className="library-card" key={asset.id}>
          <button className="asset-choice" aria-pressed={asset.id === media?.id} aria-label={'应用' + asset.name}
            onClick={() => useMedia(asset)} title={asset.name}>
            <Thumb media={asset} />
            {asset.id === media?.id && <span className="chosen"><Check /></span>}
            {asset.type === 'video' && <Video className="video-mark" />}
          </button>
          <span><span>{asset.name}</span>
            {!asset.thumb && <IconButton label={'删除' + asset.name} onClick={() => ask(asset)}><Trash2 /></IconButton>}</span>
        </div>)}
      </div>
      {audios.length > 0 && <div className="audio-list">
        <h3>本地音频</h3>
        {audios.map(item => <div className="settings-row" key={item.id}>{item.name}
          <IconButton label={'移除' + item.name} onClick={() => ask(item)}><Trash2 /></IconButton>
        </div>)}
      </div>}
      <div className="actions">
        <Uploader className="btn primary" onAsset={useMedia} />
        <button className="btn subtle" onClick={close}>关闭素材库</button>
      </div>
      {status !== 'offline' && <small>切换画面不会重置模拟直播时长。</small>}
    </>}
    {removing && <Confirm title="删除本地文件" label={busy ? '正在删除' : '确认删除'} text={'将从浏览器中永久删除「' + removing.name + '」。不会影响电脑中的原文件。'}
      cancel={() => setRemove(undefined)} onConfirm={() => remove(removing)} />}
    {selected && <Modal title="录像回放" wide onClose={() => select(undefined)}>
      <video className="playback" controls autoPlay playsInline muted src={selected.src} />
      <div className="actions"><a className="btn primary" href={selected.src} download={selected.name}><Download />下载录像</a></div>
    </Modal>}
  </Modal>
}
