import type { Channel, Info, Message, Scene, Status } from './model'
import { douyinProvider } from './douyin'
import { speechProvider } from './speechService'

/** 只有主动连接直播间才会订阅外部评论。 */
export interface StudioBridge {
  connect(signal: AbortSignal): Promise<void>
  disconnect(): Promise<void>
  switchScene(scene: Scene, transitionMs: number): Promise<void>
  changeStream(status: Status): Promise<void>
  controlRecording(active: boolean): Promise<void>
  setAudio(channel: Channel, gain: number, muted: boolean): Promise<void>
}
export type ChatStatus = 'preparing' | 'connecting' | 'online' | 'offline' | 'ended' | 'reconnecting'
  | 'disconnected' | 'restricted' | 'unknown' | 'not_found' | 'timeout' | 'interrupted' | 'short_link'
  | 'unavailable' | 'busy'
export type ChatConnection = { room: string; status: ChatStatus; anchor?: string }
export interface ChatProvider {
  subscribe(room: string, receive: (message: Message) => void, signal: AbortSignal,
    report?: (connection: ChatConnection) => void): Promise<void>
  send(room: string, text: string, replyTo?: string): Promise<void>
}
export interface PresenterModel {
  reply(context: { info: Info; history?: Message[] }, signal: AbortSignal): AsyncIterable<string>
}
export interface SpeechProvider {
  synthesize(text: string, voice: string, signal: AbortSignal, cloudConsent?: boolean, keyRevision?: string): Promise<Blob>
}
export interface Integrations {
  obs?: StudioBridge
  platform?: ChatProvider
  assistant?: PresenterModel
  speech?: SpeechProvider
}
export const integrations: Integrations = { platform: douyinProvider, speech: speechProvider }
