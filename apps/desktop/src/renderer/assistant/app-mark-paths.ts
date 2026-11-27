/** Line drawings for a connector that has no vendored logo. They are not a vendor logo. */
export const APP_MARK_PATHS: Record<string, readonly string[]> = {
  gmail: ['M3.2 6.2h13.6v8.4H3.2z', 'M3.2 6.2 10 11.4 16.8 6.2'],
  icloud: ['M6 14.8h8.4a3 3 0 0 0 .4-6 4.4 4.4 0 0 0-8.5-.9A3.5 3.5 0 0 0 6 14.8z'],
  'google-calendar': ['M5 4.8h10v11H5z', 'M5 4.8h10v2.8H5z', 'M8 3.2v3', 'M12 3.2v3'],
  'google-drive': ['M10 3.4 16.8 16.2H3.2z'],
  notion: ['M6.2 3.2h6.2L15 6v10.8H6.2z', 'M12.4 3.2V6H15'],
  slack: ['M4.2 6.2h8.2a2 2 0 0 1 2 2v4.2H7.2L4.2 15z'],
  figma: ['M4.2 4.2h7.2v7.2H4.2z', 'M8.6 8.6h7.2v7.2H8.6z'],
  github: [
    'M10 3.2a6.8 6.8 0 1 0 0 13.6 6.8 6.8 0 0 0 0-13.6z',
    'M10 7.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
  ],
  cloudflare: ['M6.2 14.2h8a2.8 2.8 0 0 0 .3-5.6 3.6 3.6 0 0 0-6.9-.8 2.6 2.6 0 0 0-1.4 6.4z'],
  notes: ['M4.6 3.4h10.8v13.2H4.6z', 'M7 7.2h6', 'M7 10h6', 'M7 12.8h4'],
  chat: ['M4 5.2h12v7.2H8.2L4 15.2z'],
  design: ['M10 3.2 16.2 10 10 16.8 3.8 10z'],
  code: ['M8 6.2 4.2 10 8 13.8', 'M12 6.2 15.8 10 12 13.8'],
  infra: ['M4 6h12', 'M4 10h12', 'M4 14h12'],
  reminders: ['M10 3.2a6.8 6.8 0 1 0 0 13.6 6.8 6.8 0 0 0 0-13.6z', 'M7 10.2 9.1 12.2 13.2 8'],
  workspace: ['M4 4h5v5H4z', 'M11 4h5v5h-5z', 'M4 11h5v5H4z', 'M11 11h5v5h-5z'],
}
