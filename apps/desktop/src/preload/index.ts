import { contextBridge } from 'electron'
import type { MaruBridge } from '../shared/bridge'

const bridge: MaruBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
}

contextBridge.exposeInMainWorld('maru', bridge)
