import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const output = '交付'
await mkdir(output, { recursive: true })
const html = await readFile('dist/index.html', 'utf8')
const source = html.match(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/)
const style = html.match(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/)
if (!source || !style) throw new Error('找不到生产包的入口，请先执行构建')
const [js, css] = await Promise.all([source[1], style[1]].map(file => readFile(join('dist', file), 'utf8')))
const images = {}
const media = (await readdir('public/media')).filter(name => name.endsWith('.webp'))
for (const file of ['brand.svg', ...media.map(name => 'media/' + name)]) {
  const mime = file.endsWith('svg') ? 'image/svg+xml' : 'image/webp'
  images[file] = 'data:' + mime + ';base64,' + (await readFile(join('dist', file))).toString('base64')
}
const bundledStyle = css.replace(/url\(["']?\.\.\/(media\/[^"')]+)["']?\)/g, (_, file) => {
  if (!images[file]) throw new Error('缺少图片 ' + file)
  return 'url(' + images[file] + ')'
})
const notices = await readFile('dist/THIRD-PARTY-NOTICES.txt','utf8')
const page = html
  .replace('</body>', () => '<!--\n' + notices.replaceAll('--', '—') + '\n-->\n  </body>')
  .replace('./brand.svg', images['brand.svg'])
  .replace(/\s*<link rel="preload"[^>]+>/, '')
  .replace(style[0], () => '<style>' + bundledStyle + '</style>')
  .replace(source[0], () => '<script type="application/json" id="studio-assets">' +
    JSON.stringify(images) + '</script><script type="module">' +
    js.replace(/<\/script/gi, '<\\/script') + '</script>')
const file = join(output, '智能直播工作台.html')
await writeFile(file, page)
console.log('离线单文件已生成', file, Math.round(Buffer.byteLength(page) / 1024) + ' 千字节')
