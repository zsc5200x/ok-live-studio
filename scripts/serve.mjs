import { createServer } from 'node:net'
import { once } from 'node:events'
import { control, root, port, host, release, url } from './project.mjs'

const label = () => '[' + new Date().toISOString() + ']'
const bundle = release()
if (!bundle) {
  console.error('尚未构建本机服务。请先运行 npm run build，或直接使用 npm start。')
  process.exit(1)
}

let server, local, closing = false
function shutdown() {
  if (closing) return
  closing = true
  local?.close()
  server?.close()
  // 关闭长连接会触发各路由的 close 清理，释放音频设备及评论订阅。
  server?.closeAllConnections()
  console.log(label(), '服务已停止', url)
  setTimeout(() => process.exit(process.exitCode ?? 0), 4000).unref()
}

try {
  const { createStudioServer } = await import('../.studio/server.mjs')
  server = createStudioServer(root, bundle, port)
  local = createServer(socket => {
    socket.setTimeout(1500, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.once('data', data => {
      const command = data.toString()
      if (command !== 'status' && command !== 'stop') return socket.destroy()
      socket.end(String(process.pid))
      if (command === 'stop') shutdown()
    })
  })
  local.listen(control(process.pid))
  await once(local, 'listening')
  server.listen(port, host)
  await once(server, 'listening')
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  console.log(label(), 'OK Live Studio', bundle.version, bundle.revision, url, 'PID', process.pid)
} catch (error) {
  process.exitCode = 1
  console.error(label(), error.code === 'EADDRINUSE' ? '端口或本机管理通道已占用。' :
    '服务启动失败，请检查依赖和构建产物。', error.code ?? '')
  shutdown()
}
