import { describe, expect, it } from 'vitest'
import {
  ACCOUNT_LABEL_REQUIRED,
  chooseAccountLabel,
  freeAccountLabel,
  labelFromEmail,
  type AccountLabelConnector,
} from './account-label'
import { isGoogleAccountUrl, isGoogleWorkspaceUrl } from './google-workspace'

const gmail: AccountLabelConnector = {
  id: 'gmail',
  auth: 'oauth',
  target: { transport: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1self' },
  connections: [],
}

describe('Google account labels', () => {
  it('turns the mailbox into a free slug and keeps a typed label', () => {
    expect(isGoogleWorkspaceUrl('https://calendarmcp.googleapis.com/mcp/v1self')).toBe(true)
    expect(isGoogleWorkspaceUrl('https://people.googleapis.com/mcp/v1')).toBe(true)
    expect(isGoogleWorkspaceUrl('https://gmailmcp.googleapis.com.example.com/mcp/v1')).toBe(false)
    expect(isGoogleWorkspaceUrl('https://google.maru.chaeyn.com/mcp/gmail')).toBe(false)
    expect(isGoogleAccountUrl('https://google.maru.chaeyn.com/mcp/gmail/')).toBe(true)
    expect(isGoogleAccountUrl('https://notes.example.com/mcp')).toBe(false)
    expect(labelFromEmail('home.school@example.com')).toBe('home-school')
    expect(labelFromEmail('school@example.com')).toBe('school')
    expect(freeAccountLabel('a'.repeat(32), new Set(['a'.repeat(32)]))).toBe(`${'a'.repeat(30)}-2`)
    expect(chooseAccountLabel(gmail, { label: '' }, 'school@example.com')).toEqual({
      id: 'gmail-school',
      label: 'school',
    })
    expect(
      chooseAccountLabel(
        { ...gmail, connections: [{ id: 'gmail-school', label: 'school' }] },
        { label: '' },
        'school@example.com',
      ),
    ).toEqual({ id: 'gmail-school-2', label: 'school-2' })
    expect(chooseAccountLabel(gmail, { label: 'work' }, 'school@example.com')).toEqual({
      id: 'gmail-work',
      label: 'work',
    })
    expect(
      chooseAccountLabel(
        { ...gmail, connections: [{ id: 'gmail-primary', label: 'primary' }] },
        { label: '', connection: 'gmail-primary' },
        'school@example.com',
      ),
    ).toEqual({ id: 'gmail-primary', label: 'primary' })
    expect(
      chooseAccountLabel(
        {
          id: 'notes',
          auth: 'oauth',
          target: { transport: 'http', url: 'https://notes.example.com/mcp' },
          connections: [],
        },
        { label: '' },
        'school@example.com',
      ),
    ).toEqual({ error: ACCOUNT_LABEL_REQUIRED })
    expect(chooseAccountLabel(gmail, { label: '' }, null)).toEqual({
      error: ACCOUNT_LABEL_REQUIRED,
    })
  })
})
