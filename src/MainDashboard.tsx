import { useStudio } from './core/studio'
import StudioHeader from './components/StudioHeader'
import StudioFooter from './components/StudioFooter'
import StreamInfoPanel from './components/StreamInfoPanel'
import LivePreview from './components/LivePreview'
import SpritePanel from './components/SpritePanel'
import SceneManager from './components/SceneManager'
import SourceManager from './components/SourceManager'
import AudioMixer from './components/AudioMixer'
import StreamControls, { SceneTransitions } from './components/StreamControls'
import AudioVisualizer from './components/AudioVisualizer'
import SystemMonitor from './components/SystemMonitor'

export default function MainDashboard() {
  const { prefs, toast, scene, full } = useStudio()
  return <div className="studio-desktop" data-motion={prefs.motion ? 'on' : 'off'}>
    <div className="station">
      <StudioHeader />
      <main id="top" tabIndex={-1}>
        <StreamInfoPanel />
        <LivePreview />
        <SpritePanel />
        <div className="lower-workspace">
          <SceneManager />
          <SourceManager key={scene.id} />
          <AudioMixer />
          <div className="module data-column">
            <SceneTransitions />
            <AudioVisualizer />
          </div>
          <div className="module control-column">
            <StreamControls />
            <SystemMonitor />
          </div>
        </div>
      </main>
    </div>
    <StudioFooter />
    <div className={'toast' + (!toast || full ? ' hidden' : '')} role="status">{toast}</div>
  </div>
}
