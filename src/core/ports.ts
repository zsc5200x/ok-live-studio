import type { Channel, Info, Message, Scene, Status } from './model'

/** 外部集成只声明契约。原型运行时不建立网络连接。 */
export interface StudioBridge {
  connect(signal: AbortSignal): Promise<void>
  disconnect(): Promise<void>
  switchScene(scene: Scene, transitionMs: number): Promise<void>
  changeStream(status: Status): Promise<void>
  controlRecording(active: boolean): Promise<void>
  setAudio(channel: Channel, gain: number, muted: boolean): Promise<void>
}
export interface ChatProvider {
  subscribe(room: string, receive: (message: Message) => void, signal: AbortSignal): Promise<void>
  send(room: string, text: string, replyTo?: string): Promise<void>
}
export interface PresenterModel {
  reply(context: { info: Info; history?: Message[] }, signal: AbortSignal): AsyncIterable<string>
}
export interface SpeechProvider {
  synthesize(text: string, voice: string, signal: AbortSignal): Promise<Blob>
}
export interface Integrations {
  obs?: StudioBridge
  platform?: ChatProvider
  assistant?: PresenterModel
  speech?: SpeechProvider
}
export const integrations: Integrations = {}
