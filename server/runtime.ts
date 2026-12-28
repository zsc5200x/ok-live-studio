import { randomUUID } from 'node:crypto'
import type { MixActivity } from '../src/core/microphoneTypes'
import type { SpeechKeychain } from './keychain'

// 仅在本次服务进程中存在。版本号只用来检测变更，不是访问凭证。
export class StudioRuntime {
  keyRevision = randomUUID()
  output?: { page?: string; activity: MixActivity }
  constructor(readonly keychain?: SpeechKeychain) {}
}
