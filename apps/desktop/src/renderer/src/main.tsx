import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { resolveEnvironment } from '../assistant/environment'
import { appearanceStore } from '../assistant/settings'
import { preloadGhosttyModule } from '../runs/terminal/ghosttyModule'
import { App } from './App'
import './styles.css'

preloadGhosttyModule()

appearanceStore.start()

const localeLang = (navigator.language || 'en').split('-')[0]?.toLowerCase()
document.documentElement.lang = localeLang || 'en'

const root = document.getElementById('root')
if (!root) throw new Error('missing #root element')

void resolveEnvironment().then((environment) => {
  createRoot(root).render(
    <StrictMode>
      <App environment={environment} />
    </StrictMode>,
  )
  performance.mark('maru:app-render')
})
