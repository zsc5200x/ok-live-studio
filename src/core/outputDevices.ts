export type OutputSelection = { id: string; name: string }
export type OutputDevice = OutputSelection & {
  kind: 'speaker' | 'virtual' | 'display' | 'external'
  isDefault: boolean
}

export function outputId(id: unknown): id is string {
  return typeof id === 'string' && (id === 'built-in' || /^[a-f0-9]{32}$/.test(id))
}

export function readOutput(data: unknown): OutputSelection | undefined {
  const value = data as OutputSelection
  if (outputId(value?.id) && typeof value.name === 'string' && value.name.trim() && value.name.length <= 256) {
    return { id: value.id, name: value.name }
  }
}

export function readOutputs(data: unknown): OutputDevice[] {
  if (!Array.isArray(data)) throw Error('devices')
  const seen = new Set<string>()
  return data.map(value => {
    const selection = readOutput(value)
    if (!selection || seen.has(selection.id) || !['speaker', 'virtual', 'display', 'external'].includes(value.kind) ||
        typeof value.isDefault !== 'boolean') throw Error('device')
    seen.add(selection.id)
    return { ...selection, kind: value.kind, isDefault: value.isDefault }
  })
}
