export const appNames = {
  chatgpt: 'ChatGPT', uu: 'UU远程', claude: 'Claude', gemini: 'Gemini',
}
export type ServiceApp = keyof typeof appNames
export const serviceApps = Object.keys(appNames) as ServiceApp[]
export const cardLimits = { name: 10, title: 14, line: 24 }

export interface ServiceCard {
  name: string
  title: string
  lines: [string, string, string, string]
}
export interface Services {
  selected: ServiceApp
  cards: Record<ServiceApp, ServiceCard>
}

export function defaultServices(): Services {
  return {
    selected: 'chatgpt',
    cards: {
      chatgpt: { name: appNames.chatgpt, title: '个人安装', lines: ['免费安装部署', '排查频繁重连问题', '手把手教你用 GPT', '教你上传文件和图片'] },
      uu: { name: appNames.uu, title: '远程协助', lines: ['安装 UU 远程', '用手机连接电脑', '排查黑屏和卡顿', '调整画质和帧率'] },
      claude: { name: appNames.claude, title: '写作入门', lines: ['安装 Claude 桌面版', '从文档提炼大纲', '逐段修改文章', '调整语气和风格'] },
      gemini: { name: appNames.gemini, title: '图文助手', lines: ['安装 Gemini 应用', '上传图片提问', '整理长文和表格', '对比多张图片'] },
    },
  }
}

type StoredCard = Omit<ServiceCard, 'lines'> & { lines: string[] }
// 兼容没有服务卡的旧版设置。单张卡片损坏时保留其余应用的文案。
export function readServices(saved?: { selected: ServiceApp; cards?: Partial<Record<ServiceApp, StoredCard>> }): Services {
  const result = defaultServices()
  if (!saved) return result
  if (serviceApps.includes(saved.selected)) result.selected = saved.selected
  for (const app of serviceApps) {
    const card = saved.cards?.[app]
    if (card && typeof card.name === 'string' && card.name.trim() && card.name.length <= cardLimits.name &&
        typeof card.title === 'string' && card.title.trim() && card.title.length <= cardLimits.title &&
        Array.isArray(card.lines) && [3, 4].includes(card.lines.length) &&
        card.lines.every(line => typeof line === 'string' && line.length <= cardLimits.line) &&
        card.lines.some(line => line.trim())) {
      // 旧版的默认示例补齐第四条。自定义文案只追加空白输入框。
      const example = result.cards[app].lines
      const [first, second, third, fourth] = card.lines
      const extra = fourth ?? (card.lines.every((line, i) => line === example[i]) ? example[3] : '')
      result.cards[app] = { name: card.name, title: card.title, lines: [first, second, third, extra] }
    }
  }
  return result
}
