import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'

export type Credentials = { secretId: string; secretKey: string }
export interface SpeechKeychain {
  has(): Promise<boolean>
  add(keys: Credentials): Promise<boolean>
  read(): Promise<Credentials | undefined>
  remove(): Promise<void>
}

export function validCredentials(id: unknown, key: unknown): Credentials | undefined {
  if (typeof id === 'string' && typeof key === 'string' &&
    /^[\x21-\x7e]{8,128}$/.test(id) && /^[\x21-\x7e]{8,256}$/.test(key)) return { secretId: id, secretKey: key }
}

async function build(root: string) {
  const dir = resolve(root, '.studio')
  const file = resolve(dir, 'tts-keychain')
  const source = resolve(root, 'server/tts-keychain.m')
  const built = await stat(file).catch(() => undefined)
  if (built && built.mtimeMs >= (await stat(source)).mtimeMs) return file
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temp = file + '.' + randomUUID()
  await promisify(execFile)('/usr/bin/xcrun', [
    'clang', '-O2', '-fobjc-arc', '-mmacosx-version-min=12.0', '-framework', 'Foundation',
    '-framework', 'Security', source, '-o', temp,
  ], { cwd: root, timeout: 60000 })
  await rename(temp, file)
  return file
}

// 各工作台目录（含端口）独立。密钥只经过本机私有管道，绝不写入命令行、环境、构建和工作台文件。
export function macKeychain(root: string, directory: string): SpeechKeychain {
  const account = createHash('sha256').update(resolve(directory)).digest('hex')
  let binary: Promise<string> | undefined
  async function run(operation: 'has' | 'read' | 'add' | 'remove', keys?: Credentials) {
    binary ??= build(root).catch(error => { binary = undefined; throw error })
    const file = await binary
    return new Promise<string>((resolve, reject) => {
      const fail = () => reject(Error('keychain'))
      const child = execFile(file, [], { timeout: 45000, maxBuffer: 4096, env: {} }, (error, output) => {
        if (error || !output) fail()
        else resolve(output.trim())
      })
      child.stdin?.on('error', fail)
      child.stdin?.end(JSON.stringify({ operation, account, keys }))
    })
  }
  return {
    async has() { return await run('has') === 'ok' },
    async add(keys) { return await run('add', keys) === 'ok' },
    async read() {
      const value = await run('read')
      if (value === 'missing') return
      const data = JSON.parse(value)
      const keys = validCredentials(data?.secretId, data?.secretKey)
      if (!keys) throw Error('keychain')
      return keys
    },
    async remove() { await run('remove') },
  }
}
