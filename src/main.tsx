import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StudioProvider } from './core/studio'
import { workspace } from './core/workspace'
import MainDashboard from './MainDashboard'
import './styles/base.css'
import './styles/upper.css'
import './styles/lower.css'
import './styles/comments.css'
import './styles/dialog.css'
import './styles/speech.css'
import './styles/orb-source.css'
import './styles/microphone.css'
import './styles/services.css'
import './styles/footer.css'
import './styles/responsive.css'

// 先取本机正式版本，避免短暂显示默认场景或让默认值抢先覆盖已有内容。
void workspace.sync().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <StudioProvider><MainDashboard /></StudioProvider>
    </StrictMode>
  )
})
