import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { resolveEnvironment } from '../assistant/environment'
import { appearanceStore } from '../assistant/settings'
import { App } from './App'
import './styles.css'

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
  // Read by `npm run bench:desktop` (scripts/bench-desktop.mjs).
  performance.mark('maru:app-render')
})
