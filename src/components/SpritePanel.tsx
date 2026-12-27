import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { Fish, Heart, RotateCcw, Settings, Sparkles, WandSparkles } from 'lucide-react'
import { assetUrl } from '../core/assets'
import { fmt, type SpritePrefs } from '../core/model'
import { useStudio } from '../core/studio'
import { Confirm, IconButton, Modal, Toggle } from './ui'
import { names, type Action, type CatId } from '../sprites/motions'
import { type Choice, type Request } from '../sprites/behavior'
import { Stage } from '../sprites/stage'
import type { Point } from '../sprites/math'

const stardustSeeds = [
  { left: '11%', top: '18%', delay: '0s', size: '3px' },
  { left: '24%', top: '34%', delay: '1.1s', size: '2px' },
  { left: '41%', top: '15%', delay: '2.3s', size: '3.5px' },
  { left: '58%', top: '24%', delay: '.6s', size: '2.5px' },
  { left: '76%', top: '16%', delay: '1.8s', size: '3px' },
  { left: '88%', top: '32%', delay: '2.9s', size: '2px' },
  { left: '16%', top: '56%', delay: '1.5s', size: '2.5px' },
  { left: '84%', top: '54%', delay: '.4s', size: '3px' },
]

function tierName(bond: number) {
  if (bond >= 180) return '星契守护'
  if (bond >= 120) return '心有灵犀'
  if (bond >= 80) return '默契灵宠'
  return '星伴初识'
}

const rewards = {
  touch: [2,3], combo: [4,8], pet: [2,4], feed: [3,6], play: [3,7], resonate: [5,15],
} as const

export default function SpritePanel() {
  const { prefs, patch, open, dialog, status, scene, record, audioPlaying, soundGroove, cheer, notify, full } = useStudio()
  const { sprites } = prefs
  const [activeCat, setActiveCat] = useState<CatId>('mage')
  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<Stage | null>(null)
  const stroke = useRef<{id:number; cat:CatId; x:number; y:number; started:boolean} | null>(null)
  const suppressClick = useRef(0)
  const wandDrag = useRef<{id:number; started:boolean} | null>(null)
  const swallowWandClick = useRef(0)
  const combo = useRef({ who: 'mage' as CatId, count: 0, at: 0 })
  const auto = sprites.auto && prefs.running && status !== 'paused'
  const music = sprites.react && (audioPlaying || soundGroove)
  const initial = useRef({ auto, music, suspended: full, motion: prefs.motion, particles: sprites.particles, gaze: sprites.gaze })

  useEffect(() => {
    const stage = new Stage(canvas.current!, initial.current)
    engine.current = stage
    return () => {
      stage.dispose()
      engine.current = null
    }
  }, [])
  useEffect(() => {
    engine.current?.update({auto,music,suspended:full,motion:prefs.motion,particles:sprites.particles,gaze:sprites.gaze})
  }, [auto,music,full,prefs.motion,sprites.particles,sprites.gaze])

  function act(intent: Choice, who: Request['who'], pos?: Point) {
    const stage = engine.current
    if (!stage) return
    const request = stage.director.choose(intent,who)
    stage.perform(request,pos)
    if (who !== 'both') setActiveCat(who)
    const [delta,likes] = rewards[intent]
    patch({sprites:{...sprites,bond:Math.min(99999,sprites.bond+delta)}})
    cheer(likes,intent==='resonate' ? 1 : 0)
  }

  function touchCat(id: CatId, event: MouseEvent<HTMLButtonElement>) {
    const stage = engine.current
    if (!stage || (event.detail && performance.now()<suppressClick.current)) return
    const pos = event.detail ? stage.position(event.clientX,event.clientY) : undefined
    const who = pos ? stage.hit(pos,id) : id
    const now = performance.now(), prev = combo.current
    const count = prev.who===who && now-prev.at<2000 ? prev.count+1 : 1
    combo.current = {who,count,at:now}
    act(count>=3 ? 'combo' : 'touch',who,pos)
  }

  function beginStroke(id: CatId, event: PointerEvent<HTMLButtonElement>) {
    const stage = engine.current
    if (!stage || !event.isPrimary || event.button !== 0) return
    suppressClick.current = 0
    const position = stage.position(event.clientX,event.clientY)
    stroke.current = {id:event.pointerId,cat:stage.hit(position,id),x:event.clientX,y:event.clientY,started:false}
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function finishStroke(event: PointerEvent<HTMLDivElement>) {
    const current = stroke.current
    if (!current || event.pointerId !== current.id) return
    if (current.started) suppressClick.current = performance.now()+470
    stroke.current = null
    const stage = engine.current
    if (!stage) return
    for (const cat of stage.director.cats) cat.stroking = false
    if (event.pointerType!=='mouse') clearAim(event)
  }

  function holdWand(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button!==0) return
    swallowWandClick.current=0
    wandDrag.current={id:event.pointerId,started:false}
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function dragWand(event: PointerEvent<HTMLButtonElement>) {
    const hand=wandDrag.current, stage=engine.current, screen=canvas.current
    if (!hand || hand.id!==event.pointerId || !stage || !screen) return
    if (!hand.started) {
      if (event.clientY>=screen.getBoundingClientRect().bottom) return
      hand.started=true
      act('play','both')
    }
    stage.director.guideToy(stage.position(event.clientX,event.clientY))
  }

  function releaseWand(event: PointerEvent<HTMLButtonElement>) {
    const hand=wandDrag.current
    if (!hand || hand.id!==event.pointerId) return
    if (hand.started) {
      swallowWandClick.current=performance.now()+470
      engine.current?.director.guideToy()
    }
    wandDrag.current=null
  }

  function aim(event: PointerEvent<HTMLDivElement>) {
    const stage = engine.current
    if (!stage || !event.isPrimary) return
    const pointer = stage.position(event.clientX,event.clientY)
    const current = stroke.current
    if (current?.id===event.pointerId && !current.started && Math.hypot(event.clientX-current.x,event.clientY-current.y)>10) {
      // 触屏在浏览器接管竖向滚动前就会收到一次较大的移动，不能算作顺毛。
      if (event.pointerType==='touch' && Math.abs(event.clientY-current.y)>Math.abs(event.clientX-current.x)) return
      current.started = true
      act('pet',current.cat,pointer)
      for (const cat of stage.director.cats) cat.stroking = cat.id===current.cat
    }
    if (!sprites.gaze) return
    stage.director.pointer = pointer
    event.currentTarget.style.setProperty('--gx',String((pointer.x-810)/810))
    event.currentTarget.style.setProperty('--gy',String((pointer.y-385)/832))
  }
  function clearAim(event: PointerEvent<HTMLDivElement>) {
    if (engine.current) engine.current.director.pointer = undefined
    event.currentTarget.style.removeProperty('--gx')
    event.currentTarget.style.removeProperty('--gy')
  }

  const respond = useCallback((who: Request['who'], action: Action) => {
    engine.current?.perform({ action, who, intent:'broadcast', variant:Math.random() })
  }, [])
  const previous = useRef({status,scene:scene.id,recording:record.recording})
  useEffect(() => {
    const prev = previous.current
    previous.current = {status,scene:scene.id,recording:record.recording}
    if (!sprites.react) return
    if (status!==prev.status) {
      if (status==='live') respond('both','cheer')
      else if (status==='paused') respond('fairy','rest')
      else respond('mage','stretch')
    } else if (scene.id!==prev.scene) {
      respond('mage','wave')
    } else if (record.recording && !prev.recording) {
      respond('fairy','wink')
    }
  },[status,scene.id,record.recording,sprites.react,respond])

  return <section className="sprite-panel" aria-label="双猫精灵互动">
    <div className="sprite-sanctuary" data-live={status === 'live'} data-music={music}>
      <IconButton label="精灵设置" className="sprite-settings" onClick={() => open('sprites')}><Settings /></IconButton>
      <div className="sprite-stage" onPointerMove={aim} onPointerLeave={clearAim}
        onPointerUp={finishStroke} onPointerCancel={finishStroke} onLostPointerCapture={finishStroke}>
        <div className="stage-aurora" aria-hidden="true" />
        {sprites.particles && <div className="stardust-layer" aria-hidden="true">
          {stardustSeeds.map((s, idx) => <i key={idx} style={{
            left: s.left, top: s.top, width: s.size, height: s.size, animationDelay: s.delay,
          }} />)}
        </div>}

        {music && <div className="music-notes" aria-hidden="true">
          <span>♪</span><span>♫</span><span>♪</span>
        </div>}

        <div className="astral-pedestal" aria-hidden="true">
          <div className="astral-ring" />
          <div className="astral-core" />
        </div>

        <canvas className="pet-stage" aria-hidden="true" ref={canvas} />
        <div className="cat-pair">
          {(['mage','fairy'] as const).map(id =>
            <button key={id} type="button" className={'cat-actor '+id+(activeCat===id ? ' focused' : '')}
              aria-label={'与'+names[id]+'互动'} aria-pressed={activeCat===id} onPointerDown={event=>beginStroke(id,event)} onClick={event=>touchCat(id,event)}>
              <span className="cat-figure" aria-hidden="true">
                <img src={assetUrl('media/cat-'+id+'.webp')} alt="" draggable={false} />
              </span>
              <span className="cat-tag"><i>{id==='mage' ? '✦' : '💗'}</i>{names[id]}</span>
            </button>
          )}
        </div>
      </div>
    </div>

    <div className="sprite-dock" role="group" aria-label="精灵互动操作">
      <button type="button" className="dock-btn" aria-label="抚摸精灵" onClick={()=>act('pet',activeCat)}>
        <Heart /><span>抚摸</span>
      </button>
      <button type="button" className="dock-btn" aria-label="投喂星糖" onClick={()=>act('feed','both')}>
        <Fish /><span>投喂</span>
      </button>
      <button type="button" className="dock-btn toy-wand" aria-label="魔法逗猫" title="点击逗猫，或按住向上拖动星星"
        onPointerDown={holdWand} onPointerMove={dragWand} onPointerUp={releaseWand}
        onPointerCancel={releaseWand} onLostPointerCapture={releaseWand}
        onClick={event=>{ if (!event.detail || performance.now()>=swallowWandClick.current) act('play','both') }}>
        <WandSparkles /><span>逗猫</span>
      </button>
      <button type="button" className="dock-btn primary-dock" aria-label="双猫共鸣" onClick={()=>act('resonate','both')}>
        <Sparkles /><span>共鸣</span>
      </button>
    </div>

    {dialog === 'sprites' && <SpriteSettings onReset={() => {
      combo.current.count = 0
      notify('已重置精灵默契值')
    }} />}
  </section>
}

export function SpriteSettings({ onReset }: { onReset: () => void }) {
  const { prefs, patch, close } = useStudio()
  const [confirm, setConfirm] = useState(false)
  const update = (change: Partial<SpritePrefs>) => patch({ sprites: { ...prefs.sprites, ...change } })
  return <Modal title="精灵设置" onClose={close}>
    <p className="muted">当前默契等级：{tierName(prefs.sprites.bond)}（默契值 {fmt(prefs.sprites.bond)}）。点选生菜🥬或白菜后按「抚摸」，也可以直接按住猫咪左右顺毛。连点三次有惊喜。按住「逗猫」向上拖，可以带着星星和它们玩。</p>
    <Toggle label="自动卖萌互动" hint="空闲时自主玩耍、蹭头、击掌、追逐和依偎" checked={prefs.sprites.auto} onChange={auto => update({ auto })} />
    <Toggle label="跟随光标视线" hint="在星台上移动光标，猫咪会先转眼，再轻轻侧头" checked={prefs.sprites.gaze} onChange={gaze => update({ gaze })} />
    <Toggle label="联动直播状态" hint="开播、切景、录制和播放音乐时同步欢呼律动" checked={prefs.sprites.react} onChange={react => update({ react })} />
    <Toggle label="星光粒子特效" hint="显示悬浮星尘以及互动时的爱心与星光粒子" checked={prefs.sprites.particles} onChange={particles => update({ particles })} />
    <div className="actions">
      <button className="btn destructive" onClick={() => setConfirm(true)}><RotateCcw />重置默契值</button>
      <button className="btn primary" onClick={close}>完成</button>
    </div>
    {confirm && <Confirm
      title="重置默契值"
      label="确认重置"
      text="将把双猫精灵的默契值恢复到初始状态，开关偏好会继续保留。"
      cancel={() => setConfirm(false)}
      onConfirm={() => { update({ bond: 68 }); close(); onReset() }}
    />}
  </Modal>
}
