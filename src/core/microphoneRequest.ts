import { micEndpoint, micHeader } from './microphoneTypes'

export async function postMicrophone(path: string, data: object, signal?: AbortSignal, session?: string, keepalive = false) {
  if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) throw Error('service')
  const response = await fetch(micEndpoint + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(session && { [micHeader]: session }) },
    credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store', keepalive,
    body: JSON.stringify(data), signal,
  })
  if (!response.ok) throw Error((await response.json().catch(() => null))?.error ?? 'service')
  return response
}
