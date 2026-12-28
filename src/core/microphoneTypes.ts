export type SoundDevice = { id: number; name: string; channels: number; rate: number }
export type SoundDevices = { inputs: SoundDevice[]; outputs: SoundDevice[]; safe: boolean }
export type MixControl =
  | { action: 'beat' | 'stop' }
  | { action: 'gain'; seq: number; request: number; mic: number; speech: number; speed: number; priority: boolean }
  | { action: 'mic'; request: number; input: SoundDevice | null }
  | { action: 'cancel'; id: number }
  | { action: 'play'; id: number; wav: string }

export const micEndpoint = '/api/audio/microphone/'
export const micHeader = 'X-Studio-Mix-Session'
