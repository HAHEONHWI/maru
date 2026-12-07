import { describe, expect, it } from 'vitest'
import { visibleApps } from './connect-apps'
import { connectStoreEmpty } from './connect-apps-empty'
import type { ServerCatalogPlugin } from '../../shared/server-connectors'

function plugin(id: string, category: ServerCatalogPlugin['category']): ServerCatalogPlugin {
  return {
    id,
    title: id,
    summary: id,
    version: '1.0.0',
    installed: false,
    icon: id,
    image: null,
    category,
    developer: 'Maru',
    website: '',
    description: id,
    recommended: true,
    parts: [],
    skills: [],
    connectors: [],
  }
}

describe('connect apps empty category', () => {
  it('is empty when This Mac has no local apps', () => {
    const store = visibleApps([plugin('gmail', 'communication')], [], 'this-mac', '')
    expect(store.heading).toBe('This Mac')
    expect(connectStoreEmpty(store)).toBe(true)
  })

  it('is not empty when a category lists an app', () => {
    const store = visibleApps([plugin('gmail', 'communication')], [], 'communication', '')
    expect(connectStoreEmpty(store)).toBe(false)
  })
})
