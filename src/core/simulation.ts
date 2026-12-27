import { useCallback, useEffect, useState } from 'react'

export const initialStats = { online: 1286, followers: 256, likes: 3506, views: 25402, gifts: 82 }
export type Statistics = typeof initialStats

const change = (n: number) => Math.floor(Math.random() * n)
const drift = (n: number, max: number) => Math.max(5, Math.min(93, n + change(2 * max + 1) - max))
const memStart = [23, 23, 28, 32, 31, 29, 27, 23, 23, 26, 33, 30, 30, 30, 20, 24, 26, 36, 32, 30, 28, 31, 35]
const sysStart = {
  gpu: 14, cpu: 31, ram: 23, latency: 26, memoryLine: memStart,
  gpuBars: [1,3,4,2,0,5,3,2,1,3,6,4,2,0,2,1],
  networkLine: [23, 22, 28, 24, 25, 28, 27, 27, 29, 29, 25, 26, 24, 28, 27, 24, 26],
}
export type SystemState = typeof sysStart

export function useSimulation(running: boolean, pause: boolean) {
  const [stats, setStats] = useState(initialStats)
  const [system, setSystem] = useState(sysStart)
  const cheer = useCallback((likes: number, gifts = 0) => {
    setStats(s => ({
      ...s,
      likes: s.likes + likes,
      gifts: s.gifts + gifts,
      online: s.online + (gifts > 0 ? 2 : 0),
    }))
  }, [])
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => {
      if (!pause) setStats(s => {
        const visits = change(14) + 2
        return { online: Math.max(1, s.online + visits - change(18)), views: s.views + visits,
          followers: s.followers + change(2), likes: s.likes + change(10), gifts: s.gifts + (change(6) === 1 ? 1 : 0) }
      })
      setSystem(s => {
        const ram = drift(s.ram, 3)
        const latency = Math.max(12, Math.min(65, s.latency + change(11) - 5))
        return {
          gpu: drift(s.gpu, 4), cpu: drift(s.cpu, 5), ram, latency,
          memoryLine: [...s.memoryLine.slice(1), ram],
          gpuBars: [...s.gpuBars.slice(1), change(7)],
          networkLine: [...s.networkLine.slice(1), latency],
        }
      })
    }, 2600)
    return () => clearInterval(timer)
  }, [running, pause])
  return { stats, system, cheer }
}
