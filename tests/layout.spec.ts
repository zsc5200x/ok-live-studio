import { expect, test } from '@playwright/test'
import { openFromBrand, openFromControls, openRecordings, openScenes, openVoiceOrbSettings } from './helpers'

for (const [width,height] of [[1920,1080],[1816,1223],[1725,1223],[1600,900],[1440,900],[1366,768],[1628,1096],[1280,720],[1163,973],[1024,768],[865,682],[768,1024],[390,844],[320,700]]) {
  test('布局、中文与控件可达性 ' + width + '×' + height, async ({ page }) => {
    const urls: string[] = []
    page.on('request', request => { if (/^https?:/.test(request.url())) urls.push(request.url()) })
    await page.setViewportSize({width,height})
    await page.goto('/',{waitUntil:'networkidle'})
    await expect(page.locator('.voice-orb-canvas')).toHaveAttribute('data-state','ready')
    const issues = await page.evaluate(() => {
      const list: string[] = []
      const doc = document.documentElement
      if (doc.scrollWidth > innerWidth || (innerWidth >= 1001 && doc.scrollHeight > innerHeight + 1)) list.push('页面溢出')
      const copy = document.body.innerText.replace(/\b(?:ChatGPT|GPT|UU|Claude|Gemini|TTS)\b/g, '')
      if (copy.match(/[a-zA-Z]{2}/)) list.push('包含应用名称以外的英文文案')
      const appLabels = [...document.querySelectorAll<HTMLElement>('.app-options button > span')]
      if (appLabels.map(el => el.innerText).join('/') !== 'ChatGPT/UU远程/Claude/Gemini') list.push('应用名称或顺序异常')
      if (appLabels.some(el => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return range.getBoundingClientRect().width > el.getBoundingClientRect().width + .1
      })) list.push('应用名被裁切')
      const img = document.querySelector<HTMLImageElement>('.stage img')
      if (!img?.complete || !img.naturalWidth) list.push('主播未加载')
      const rectOf = (s: string) => document.querySelector(s)!.getBoundingClientRect()
      const preview = rectOf('.preview')
      const footer = rectOf('.footer-edit')
      if (footer.top < rectOf('.station').bottom - 1 || rectOf('.footer-copy').height > 42) list.push('底部艺术字位置或换行异常')
      if (document.querySelector('.info-actions, .save-info')) list.push('左栏仍有旧按钮')
      if (document.querySelectorAll('.service-content .service-line').length !== 4) list.push('未展示四条说明')
      if (Math.abs(rectOf('.service-content').bottom + 2 - rectOf('.stream-info').bottom) > 1) list.push('服务卡底部未对齐')
      if (Math.abs(preview.width / preview.height - 16/9) > .01) list.push('比例不正确')
      if (innerWidth > 1000) {
        if (Math.abs(preview.x/innerWidth - .223) > .01) list.push('预览位置偏移')
        if (Math.abs(preview.width/innerWidth - .5405) > .01) list.push('预览宽度偏移')
        if (rectOf('.stream-info').right > preview.left || rectOf('.voice-orb-panel').left < preview.right) list.push('三栏重叠')
        if (rectOf('.lower-workspace').top < preview.bottom) list.push('底部与预览重叠')
      }
      for (const el of document.querySelectorAll<HTMLElement>('button, select, input:not([type=file]), [role=slider]')) {
        const r = el.getBoundingClientRect()
        const label = el.getAttribute('aria-label') || el.textContent
        if (!el.getClientRects().length || el.closest('.preview-toolbar') || el.hidden || el.getAttribute('disabled') !== null) continue
        if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.width < 5 || r.height < 5) list.push('控件越界 ' + label)
        if (r.bottom > innerHeight) continue
        if (el.matches('[role=slider]')) continue
        const target = document.elementFromPoint(r.left + r.width/2,r.top + r.height/2)
        if (!el.contains(target)) list.push('控件被挡住 ' + label + ' ' + target?.className)
      }
      const orb = document.querySelector<HTMLCanvasElement>('.voice-orb-canvas')
      if (!orb || orb.dataset.state !== 'ready' || orb.width < 100 || orb.height < 100) list.push('语音球画布未就绪')
      if (document.querySelector('.pet-stage, .cat-pair, .sprite-dock, .sprite-sanctuary')) list.push('旧宠物控件仍在显示')
      if (document.querySelector('.voice-orb-panel')?.textContent?.trim()) list.push('语音球区域含有多余文字')
      if (document.querySelector('.info-heading, .sprite-heading, .sprite-speech, .mood-pill, .bond-pill')) list.push('多余的标题或对话')
      if (document.querySelector('.scenes, .scene-grid, .scene-tile, [aria-label="场景管理"]')) list.push('旧场景面板仍在显示')
      const audio = document.querySelector('.source-grid > .orb-source-tile:nth-child(2)')
      if (!audio || audio.getAttribute('aria-label') !== '声音来源' || document.querySelector('.source-tile.camera')) list.push('声音来源入口异常')
      if (audio && (Math.abs(audio.getBoundingClientRect().top - rectOf('.source-grid').top) > 1 ||
          Math.abs(audio.getBoundingClientRect().right - rectOf('.source-grid').right) > 1)) list.push('声音来源位置异常')
      const capture = document.querySelectorAll('button[aria-label="捕获窗口"]')
      if (capture.length !== 1 || !capture[0].matches('.sources .source-tile.desktop .source-line:first-child .source-name')) list.push('捕获窗口入口位置异常')
      if (document.querySelector('.preview .capture-actions, .sources .module-heading [aria-label*="捕获"]')) list.push('捕获窗口入口重复')
      const comments = rectOf('.lower-workspace > .comments:first-child')
      const history = rectOf('.comment-log')
      const compose = rectOf('.comment-compose')
      const sources = rectOf('.sources')
      if (history.height < 70 || history.top < comments.top || history.bottom > compose.top ||
        compose.bottom > comments.bottom + 1 || Math.abs(comments.left - rectOf('.lower-workspace').left) > 1) list.push('评论区布局异常')
      if (innerWidth > 690 && (comments.right > sources.left || Math.abs(compose.bottom - sources.bottom) > 1)) list.push('评论与素材区未对齐')
      if (innerWidth <= 690 && comments.bottom > sources.top) list.push('评论与素材区重叠')
      if (Math.abs(rectOf('.stream-info h1').top - rectOf('.stream-info').top) > 1) list.push('直播标题上方留有空行')
      if (Math.abs(rectOf('.voice-orb-panel').bottom - preview.bottom) > 2 && innerWidth > 1000) list.push('语音球底部未对齐')
      if (document.querySelector('.wave-card')?.textContent?.trim()) list.push('声波图内仍有文字')
      return list
    })
    expect(issues).toEqual([])
    await page.locator('.mixer-board').scrollIntoViewIfNeeded()
    const hits = await page.locator('.dial').evaluateAll(dials => {
      const invalid: string[] = []
      for (const dial of dials) {
        const r = dial.getBoundingClientRect()
        for (let angle = 135; angle <= 405; angle += 5) {
          const rad = angle * Math.PI / 180
          const x = r.left + r.width * (.5 + .45 * Math.cos(rad))
          const y = r.top + r.height * (.5 + .45 * Math.sin(rad))
          if (document.elementFromPoint(x,y)?.closest('.dial') !== dial) {
            invalid.push(dial.getAttribute('aria-label') + ' ' + angle)
          }
        }
      }
      return invalid
    })
    expect(hits).toEqual([])
    const origin = new URL(page.url()).origin
    expect(urls.every(url => new URL(url).origin === origin)).toBe(true)
  })
}

test('所有主要弹窗可关闭，不会留下遮罩', async ({page}) => {
  // 逐一打开、检查并关闭全部弹窗，覆盖嵌套菜单。
  test.setTimeout(120_000)
  await page.goto('/')
  for (const label of ['关于智能直播工作台','编辑顶部文字','打开素材库','批量编辑','本地录像','工作台设置','主播资料',
    '编辑直播标题','编辑直播副标题','编辑ChatGPT文案','编辑底部文字',
    '语音球设置','全部场景','添加场景','编辑主直播间','删除主直播间','添加素材来源','TTS 配置',
    '音频来源设置','场景切换设置','声波设置','更多直播控制','查看系统监测']) {
    if (['打开素材库','工作台设置','主播资料'].includes(label)) await openFromBrand(page,label)
    else if (label === '语音球设置') await openVoiceOrbSettings(page)
    else if (label === '批量编辑') await openFromControls(page,label)
    else if (label === '本地录像') await openRecordings(page)
    else if (['全部场景','添加场景','编辑主直播间','删除主直播间'].includes(label)) {
      await openScenes(page)
      if (label !== '全部场景') await page.getByRole('button', { name: label, exact: true }).click()
    }
    else await page.getByRole('button', { name: label, exact: true }).click()
    const modal = page.locator('dialog[open]').last()
    await expect(modal).toBeVisible()
    await expect(modal.getByRole('button',{name:'关闭',exact:true})).toBeInViewport()
    await modal.getByRole('button',{name:'关闭',exact:true}).click()
    if (['添加场景','编辑主直播间','删除主直播间'].includes(label)) await modal.getByRole('button',{name:'完成'}).click()
    await expect(page.locator('dialog[open]')).toHaveCount(0)
  }
})
