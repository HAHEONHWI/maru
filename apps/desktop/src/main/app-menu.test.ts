import { describe, expect, it } from 'vitest'
import {
  buildAppMenuTemplate,
  closeTabAccelerator,
  newTabAccelerator,
  reopenClosedTabAccelerator,
  settingsAccelerator,
} from './app-menu'

describe('app menu accelerators', () => {
  it('uses CmdOrCtrl+T for New Tab on every platform', () => {
    expect(newTabAccelerator('darwin')).toBe('CmdOrCtrl+T')
    expect(newTabAccelerator('linux')).toBe('CmdOrCtrl+T')
    expect(newTabAccelerator('win32')).toBe('CmdOrCtrl+T')
  })

  it('lists Close Tab as Cmd+W on macOS and Ctrl+Shift+W elsewhere', () => {
    expect(closeTabAccelerator('darwin')).toBe('Cmd+W')
    expect(closeTabAccelerator('linux')).toBe('Ctrl+Shift+W')
    expect(closeTabAccelerator('win32')).toBe('Ctrl+Shift+W')
  })

  it('uses CmdOrCtrl+Shift+T for Reopen Closed Tab', () => {
    expect(reopenClosedTabAccelerator()).toBe('CmdOrCtrl+Shift+T')
  })

  it('uses CmdOrCtrl+, for Settings', () => {
    expect(settingsAccelerator()).toBe('CmdOrCtrl+,')
  })
})

describe('buildAppMenuTemplate', () => {
  it('puts New Tab and Close Tab in the File menu with accelerators', () => {
    const template = buildAppMenuTemplate({
      platform: 'linux',
      getMainWindow: () => null,
    })
    const file = template.find((item) => item.label === 'File')
    expect(file).toBeDefined()
    const submenu = Array.isArray(file?.submenu) ? file.submenu : []
    const labels = submenu.map((item) => ('label' in item ? item.label : null))
    expect(labels).toEqual(['New Tab', 'Close Tab', 'Reopen Closed Tab', null, 'Settings…'])
    const newTab = submenu.find((item) => 'label' in item && item.label === 'New Tab')
    const closeTab = submenu.find((item) => 'label' in item && item.label === 'Close Tab')
    expect(newTab && 'accelerator' in newTab ? newTab.accelerator : null).toBe('CmdOrCtrl+T')
    expect(closeTab && 'accelerator' in closeTab ? closeTab.accelerator : null).toBe('Ctrl+Shift+W')
    const reopen = submenu.find((item) => 'label' in item && item.label === 'Reopen Closed Tab')
    expect(reopen && 'accelerator' in reopen ? reopen.accelerator : null).toBe('CmdOrCtrl+Shift+T')
  })

  it('includes the macOS app menu before File', () => {
    const template = buildAppMenuTemplate({
      platform: 'darwin',
      getMainWindow: () => null,
    })
    expect(template[0]?.label).toBe('Maru')
    const appMenu = Array.isArray(template[0]?.submenu) ? template[0].submenu : []
    const settings = appMenu.find((item) => 'label' in item && item.label === 'Settings…')
    expect(settings && 'accelerator' in settings ? settings.accelerator : null).toBe('CmdOrCtrl+,')
    expect(template.some((item) => item.label === 'File')).toBe(true)
  })

  it('puts Show Next Tab and Show Previous Tab in the Window menu', () => {
    for (const [platform, next, previous] of [
      ['darwin', 'Cmd+Shift+]', 'Cmd+Shift+['],
      ['linux', 'Ctrl+Tab', 'Ctrl+Shift+Tab'],
    ] as const) {
      const template = buildAppMenuTemplate({ platform, getMainWindow: () => null })
      const window = template.find((item) => item.label === 'Window')
      const submenu = Array.isArray(window?.submenu) ? window.submenu : []
      const find = (label: string) =>
        submenu.find((item) => 'label' in item && item.label === label)
      const nextItem = find('Show Next Tab')
      const previousItem = find('Show Previous Tab')
      expect(nextItem && 'accelerator' in nextItem ? nextItem.accelerator : null).toBe(next)
      expect(previousItem && 'accelerator' in previousItem ? previousItem.accelerator : null).toBe(
        previous,
      )
    }
  })
})
