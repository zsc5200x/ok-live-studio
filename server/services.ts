import { commentsMiddleware } from './comments'
import { speakerMiddleware } from './speaker'
import { speechFromEnv } from './speech'
import { microphoneMiddleware } from './microphone'
import type { StudioRuntime } from './runtime'

// 三种启动方式共用相同的路由和权限检查。注册路由时不打开设备、不连接直播间。
export function studioServices(root: string, env: Record<string, string | undefined>, runtime?: StudioRuntime) {
  return [commentsMiddleware(root), speakerMiddleware(root), speechFromEnv(env, runtime), microphoneMiddleware(root, runtime)]
}
