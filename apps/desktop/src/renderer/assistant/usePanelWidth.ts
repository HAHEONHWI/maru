import { useState } from 'react'
import { clampWidth, loadPanelWidth, savePanelWidth, type PanelWidthConfig } from './panelWidths'

export function usePanelWidth(config: PanelWidthConfig) {
  const [width, setWidthState] = useState(() => loadPanelWidth(config))

  const setWidth = (value: number) => {
    const next = clampWidth(value, config.min, config.max)
    setWidthState(next)
    savePanelWidth(config, next)
  }

  const resetWidth = () => setWidth(config.default)

  return { width, setWidth, resetWidth, min: config.min, max: config.max }
}
