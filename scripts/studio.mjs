import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { control, directory, exclusive, log, port, release, revision, root, url } from './project.mjs'

function command(pid, action) {
  return new Promise((resolve, reject) => {
    const socket = connect(control(pid))
    const fail = () => {
      socket.destroy()
      reject(Error('未能确认此服务属于当前项目。没有操作其他进程。'))
    }
    socket.setTimeout(1500, fail)
    socket.once('error', fail)
    socket.once('connect', () => socket.write(action))
    let answer = ''
    socket.on('data', chunk => { answer += chunk })
    socket.once('end', () => answer === String(pid) ? resolve() : fail())
  })
}

async function probe() {
  let response
  try {
    response = await fetch(url + 'api/health', { redirect: 'manual', signal: AbortSignal.timeout(2000) })
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return
    throw Error('无法确认端口 ' + port + ' 的状态，未尝试关闭其他服务。')
  }
  const health = response.ok && response.headers.get('content-type')?.includes('application/json')
    ? await response.json().catch(() => null) : null
  if (health?.app !== 'ok-live-studio' || health.status !== 'ok' || health.mode !== 'production' ||
      !Number.isSafeInteger(health.pid) || health.pid <= 0) {
    throw Error('端口 ' + port + ' 已被其他程序或开发服务占用。请先关闭占用它的服务，或指定 STUDIO_PORT。')
  }
  await command(health.pid, 'status')
  return health
}

function npm(args) {
  const cli = process.env.npm_execpath
  try {
    execFileSync(cli ? process.execPath : 'npm', cli ? [cli, ...args] : args,
      { cwd: root, stdio: 'inherit', shell: !cli && process.platform === 'win32' })
  } catch {
    throw Error('执行 npm ' + args.join(' ') + ' 未成功，请检查上方提示。')
  }
}

async function prepare() {
  if (!existsSync('node_modules')) npm(['ci', '--include=dev', '--no-audit', '--no-fund'])
  if (!existsSync('node_modules/tencentcloud-sdk-nodejs-tts/package.json')) {
    throw Error('项目依赖不完整。请在项目目录运行 npm ci 后重试。')
  }
  if (release()?.revision !== revision()) npm(['run', 'build'])
  const bundle = release()
  if (!bundle || bundle.revision !== revision()) throw Error('构建不完整，请检查源码后再次运行 npm run build。')
  // 在停止旧服务前验证新入口、配置与静态文件。此步骤不监听端口或访问设备。
  try {
    const { createStudioServer } = await import('../.studio/server.mjs')
    createStudioServer(root, bundle, port)
  } catch {
    throw Error('工作台预检失败，请检查本机配置并执行 npm ci 和 npm run build。')
  }
}

async function start() {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const fd = openSync(log, 'a', 0o600)
  const child = spawn(process.execPath, ['scripts/serve.mjs'], {
    cwd: root, detached: true, stdio: ['ignore', fd, fd], windowsHide: true,
  })
  closeSync(fd)
  let failed = false
  child.once('error', () => { failed = true })
  child.unref()
  for (let count = 0; count < 100; count++) {
    await delay(120)
    const result = await probe()
    if (result) return result
    if (failed || child.exitCode !== null || child.signalCode) break
  }
  throw Error('工作台未能就绪。请用 npm run logs 查看本机启动日志。')
}

async function stop(health) {
  await command(health.pid, 'stop')
  for (let count = 0; count < 50; count++) {
    await delay(100)
    if (!await probe()) {
      console.log('工作台已停止', url)
      return
    }
  }
  throw Error('工作台尚未停止，请运行 npm run status 复核。')
}

async function main(action) {
  if (action === 'logs') {
    console.log(existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n').slice(-40).join('\n') : '尚无本机服务日志。')
    return
  }
  if (!['start', 'open', 'stop', 'status', 'restart'].includes(action)) throw Error('不支持的工作台操作。')
  let running = await probe()
  if (action === 'stop' || action === 'status' && !running) {
    if (running) await stop(running)
    else console.log('工作台未运行', url)
    return
  }
  if (!running || action === 'restart') {
    // 在旧服务仍可用时先完成编译，编译失败就保留旧服务。
    await prepare()
    if (running) await stop(running)
    running = await start()
  }
  console.log('工作台运行中', url, '版本', running.version, 'PID', running.pid, '已运行', running.uptime, '秒')
  if (running.revision !== revision()) console.log('源码已更新。执行 npm restart 切换到新版本。')
  if (action === 'open') {
    try {
      if (process.platform === 'darwin') execFileSync('/usr/bin/open', [url])
      else if (process.platform === 'win32') execFileSync('explorer.exe', [url])
      else execFileSync('xdg-open', [url])
    } catch { console.log('请在浏览器打开', url) }
  }
}

const action = process.argv[2]
const run = () => main(action)
const task = ['status', 'logs'].includes(action) ? run() : exclusive('manager', run)
task.catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
