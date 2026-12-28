export type SoundDevice = { id: number; name: string; channels: number; rate: number }
export type SoundDevices = { inputs: SoundDevice[]; outputs: SoundDevice[]; safe: boolean }
export const readingStates = {
  off: '已关闭', waiting: '待连接', idle: '等评论', paused: '已暂停', loading: '合成中', playing: '朗读中',
}
export type ReadingState = keyof typeof readingStates
export type MixActivity = { mic: boolean; reading: ReadingState }
export function mixActivity(value: unknown): MixActivity | undefined {
  const v = value as MixActivity | undefined
  if (typeof v?.mic === 'boolean' && typeof v.reading === 'string' && Object.hasOwn(readingStates, v.reading)) {
    return { mic: v.mic, reading: v.reading }
  }
}

export type MixControl =
  | { action: 'beat'; activity?: MixActivity }
  | { action: 'stop' }
  | { action: 'gain'; seq: number; request: number; mic: number; speech: number; speed: number; priority: boolean }
  | { action: 'mic'; request: number; input: SoundDevice | null }
  | { action: 'cancel'; id: number }
  | { action: 'play'; id: number; wav: string }

export const micEndpoint = '/api/audio/microphone/'
export const micHeader = 'X-Studio-Mix-Session'
