import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { build } from 'vite'
import { builtRevision, directory, exclusive, filesIn, manifest, revision } from './project.mjs'

await exclusive('build', async () => {
  const before = revision()
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  // 网页目录与服务端分开构建。只登记当前版本的资源，运行中可保留旧构建。
  const client = await build({ build: { emptyOutDir: false } })
  const files = [...new Set([
    ...[client].flat().flatMap(result => result.output.map(asset => asset.fileName)),
    ...filesIn('public').map(name => name.slice('public/'.length)),
  ])].sort()
  await build({
    configFile: false, publicDir: false,
    build: {
      ssr: 'server/production.ts', outDir: directory, emptyOutDir: false,
      rollupOptions: { output: { entryFileNames: 'server.mjs' } },
    },
  })
  await import('./standalone.mjs')
  if (before !== revision()) throw Error('构建期间源码发生变化，请重新构建。')
  const tmp = manifest + '.' + process.pid
  writeFileSync(tmp, JSON.stringify({ version, revision: before, files, built: builtRevision(files) }) + '\n')
  renameSync(tmp, manifest)
  console.log('本机服务构建完成', version, before)
})
