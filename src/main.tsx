import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StudioProvider } from './core/studio'
import MainDashboard from './MainDashboard'
import './styles/base.css'
import './styles/upper.css'
import './styles/lower.css'
import './styles/comments.css'
import './styles/dialog.css'
import './styles/speech.css'
import './styles/microphone.css'
import './styles/services.css'
import './styles/footer.css'
import './styles/responsive.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StudioProvider><MainDashboard /></StudioProvider>
  </StrictMode>
)
