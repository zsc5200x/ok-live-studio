export type WaveIssue = { title: string; detail: string; offerMac?: boolean }

const noMic: WaveIssue = {
  title: '未找到实体麦克风', detail: '请检查麦克风连接，再选择输入设备。BlackHole 等虚拟设备不能驱动粒子。',
}

export function browserRestriction(): WaveIssue | undefined {
  if (!window.isSecureContext) return {
    title: '此页面无法申请麦克风权限', detail: '请通过 HTTPS 或本机工作台地址打开，再开启收音。',
  }
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature(name: string): boolean }
    featurePolicy?: { allowsFeature(name: string): boolean }
  }
  const policy = doc.permissionsPolicy ?? doc.featurePolicy
  if (policy?.allowsFeature('microphone') === false) return {
    title: '此页面的麦克风权限受限', detail: '请在独立浏览器窗口打开工作台，并允许该网站使用麦克风。', offerMac: true,
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') return {
    title: '当前浏览器不支持麦克风收音', detail: '请使用支持麦克风的浏览器打开工作台。', offerMac: true,
  }
}

export async function browserPermission() {
  try {
    return await navigator.permissions?.query({ name: 'microphone' as PermissionName })
  } catch { return undefined } // 部分浏览器支持收音，但不支持预查权限。
}

export const blockedMic: WaveIssue = {
  title: '浏览器的麦克风权限已被阻止',
  detail: '请在地址栏的网站设置中允许麦克风，并检查系统对当前浏览器的麦克风授权。', offerMac: true,
}

export function webIssue(error: unknown, permission?: PermissionState): WaveIssue {
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    const system = permission === 'granted' || (error instanceof Error && /denied by system|system permission/i.test(error.message))
    if (!system && permission === 'denied') return blockedMic
    return {
      title: system ? '系统未放行浏览器的麦克风权限' : '浏览器未获得麦克风权限',
      detail: system ? '请在系统的麦克风隐私设置中允许当前浏览器，再重试。'
        : '请重试并在提示中选择允许。若内置窗口没有弹出提示，可在独立浏览器中打开工作台。',
      offerMac: true,
    }
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return noMic
  if (name === 'NotReadableError' || name === 'AbortError') return {
    title: '麦克风暂时无法读取', detail: '请检查设备是否被其他应用独占，重新插拔后再试。', offerMac: true,
  }
  return { title: '无法接入麦克风', detail: '请检查设备连接与浏览器的麦克风权限。', offerMac: true }
}

export function macIssue(error: unknown): WaveIssue {
  switch ((error as Error)?.message) {
    case 'permission': return {
      title: 'Mac 未允许本机程序使用麦克风', detail: '请在「系统设置 → 隐私与安全性 → 麦克风」中允许启动工作台的应用，然后重试。',
    }
    case 'busy': return {
      title: '另一页正在用 Mac 收音', detail: '请在原工作台页面停止收音，再试一次。评论转发无需关闭。',
    }
    case 'input': return noMic
    case 'unavailable': return {
      title: 'Mac 无法打开这支麦克风', detail: '请检查设备连接或是否被其他应用独占，然后重试。',
    }
    case 'interrupted': return {
      title: '本机麦克风连接已中断', detail: '收音已停止，请检查输入设备后重新开启。',
    }
    default: return {
      title: '无法连接 Mac 本机收音服务', detail: '请检查工作台本机服务和 Xcode 命令行工具，或切回浏览器收音。',
    }
  }
}
