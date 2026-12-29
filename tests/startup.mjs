import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { root } from '../scripts/project.mjs'

const run = promisify(execFile)
const host = '127.0.0.1'
async function listen(server) {
  server.listen(0, host)
  await once(server, 'listening')
  return server.address().port
}

function manage(port, action, project = root) {
  return run(process.execPath, [join(project, 'scripts/studio.mjs'), action], {
    cwd: tmpdir(), timeout: 120000,
    env: { ...process.env, STUDIO_PORT: String(port), TENCENTCLOUD_SECRET_ID: '',
      TENCENTCLOUD_SECRET_KEY: '', TENCENTCLOUD_TOKEN: '' },
  }).then(r => r.stdout)
}

test('正式服务独立运行，重复启动不会中断，重启、状态和停止只管理本项目', async t => {
  const reservation = createServer()
  const port = await listen(reservation)
  await new Promise(resolve => reservation.close(resolve))
  const url = 'http://' + host + ':' + port
  const get = path => fetch(url + path, { signal: AbortSignal.timeout(5000) })
  const health = async () => (await get('/api/health')).json()
  const cli = action => manage(port, action)
  t.after(() => cli('stop'))
  const launches = await Promise.all([cli('start'), cli('start')])
  const first = await health()
  assert.equal(first.status, 'ok')
  assert.equal(first.app, 'ok-live-studio')
  assert.equal(first.mode, 'production')
  assert.ok(first.pid > 1)
  for (const output of launches) assert.match(output, new RegExp('PID ' + first.pid + ' '))
  assert.match(await cli('status'), new RegExp(String(first.pid)))
  await Promise.all([cli('start'), cli('start')])
  assert.equal((await health()).pid, first.pid)

  await t.test('页面只提供已构建静态资源，所有本机接口都在同一个端口', async () => {
    const page = await get('/')
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('cache-control'), 'no-store')
    const html = await page.text()
    assert.match(html, /智能直播工作台/)
    assert.doesNotMatch(html, /@vite|src\/main.tsx|TENCENTCLOUD_SECRET/)
    const files = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)]
    assert.ok(files.length >= 2)
    for (const [, file] of files) {
      const asset = await get('/' + file)
      assert.equal(asset.status, 200)
      assert.match(asset.headers.get('cache-control'), /immutable/)
      assert.ok((await asset.arrayBuffer()).byteLength > 0)
    }
    assert.equal((await fetch(url + '/', { method: 'HEAD' })).status, 200)
    assert.equal((await fetch(url + '/api/health', { method: 'POST' })).status, 405)
    for (const path of ['/src/main.tsx', '/.env.local', '/.studio/server.mjs', '/package.json', '/api/unknown']) {
      assert.equal((await get(path)).status, 404, path)
    }
    for (const path of ['/api/tts/status', '/api/douyin/comments', '/api/audio/microphone/devices',
      '/api/audio/microphone/meter', '/api/audio/outputs', '/api/audio/speaker-levels']) {
      assert.equal((await get(path)).status, 405, path)
    }
    const status = await fetch(url + '/api/tts/status', {
      method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: '{}',
    })
    assert.deepEqual(await status.json(), { local: process.platform === 'darwin', cloud: 'none' })
  })

  await cli('restart')
  assert.notEqual((await health()).pid, first.pid)
  assert.match(await cli('stop'), /已停止/)
  assert.match(await cli('stop'), /未运行/)
  assert.match(await cli('status'), /未运行/)
  await assert.rejects(get('/api/health'))
})

test('端口被其他服务使用时不抢占，不换端口，不关闭对方', async t => {
  const other = createServer((_, res) => res.end('other service'))
  const port = await listen(other)
  t.after(() => { other.close(); other.closeAllConnections() })
  for (const action of ['start', 'restart', 'stop', 'status']) {
    await assert.rejects(manage(port, action), error => error.stderr.includes('已被其他程序'))
  }
  assert.equal(await (await fetch('http://' + host + ':' + port)).text(), 'other service')
})

test('端口配置错误时在启动前给出可读提示', async () => {
  await assert.rejects(manage('99999', 'start'), error => error.stderr.includes('STUDIO_PORT'))
})

test('其他工作副本无权停止此服务，重启构建失败时保留旧页面和进程', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'ok-live-test-'))
  const reservation = createServer()
  const port = await listen(reservation)
  await new Promise(resolve => reservation.close(resolve))
  const cli = action => manage(port, action, temp)
  t.after(async () => {
    try { await cli('stop') }
    finally { await rm(temp, { recursive: true, force: true }) }
  })
  // 只复制运行所需的源码和已验证的构建，不复制本机环境文件或运行日志。
  await mkdir(join(temp, '.studio'))
  for (const file of ['scripts', 'server', 'src', 'public', 'dist', 'index.html', 'package.json',
    'package-lock.json', 'tsconfig.json', 'vite.config.ts', '.studio/server.mjs', '.studio/release.json']) {
    await cp(join(root, file), join(temp, file), { recursive: true })
  }
  await symlink(join(root, 'node_modules'), join(temp, 'node_modules'), 'junction')
  await cli('start')
  const url = 'http://' + host + ':' + port + '/'
  const health = async () => (await fetch(url + 'api/health')).json()
  const first = await health()
  await assert.rejects(manage(port, 'stop'), error => error.stderr.includes('当前项目'))
  await writeFile(join(temp, 'tsconfig.json'), '{invalid')
  await assert.rejects(cli('restart'), error => error.stderr.includes('构建') || error.stderr.includes('build'))
  assert.equal((await health()).pid, first.pid)
  assert.match(await (await fetch(url)).text(), /智能直播工作台/)
})
