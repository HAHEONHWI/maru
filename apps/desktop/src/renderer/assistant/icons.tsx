import type { ReactNode } from 'react'

const ICONS = {
  sidebar: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2.5" />
      <path d="M8 4v12" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2.5" />
      <path d="M12 4v12" />
    </>
  ),
  search: (
    <>
      <circle cx="9" cy="9" r="5" />
      <path d="m13 13 3.5 3.5" />
    </>
  ),
  compose: (
    <>
      <path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16h9a1.5 1.5 0 0 0 1.5-1.5V10" />
      <path d="M14.3 3.7a1.5 1.5 0 0 1 2.1 2.1L10.5 11.7 8 12.3l.6-2.5z" />
    </>
  ),
  inbox: (
    <>
      <path d="M3.5 11.5 5.6 5h8.8l2.1 6.5V15a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" />
      <path d="M3.5 11.5H7l1 2h4l1-2h3.5" />
    </>
  ),
  chevronDown: <path d="m6 8 4 4 4-4" />,
  chevronRight: <path d="m8 6 4 4-4 4" />,
  chevronLeft: <path d="m12 6-4 4 4 4" />,
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  mic: (
    <>
      <rect x="7.5" y="3" width="5" height="9" rx="2.5" />
      <path d="M5 10a5 5 0 0 0 10 0M10 15v2" />
    </>
  ),
  arrowUp: <path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" />,
  arrowDown: <path d="M10 4.5v11M5.5 11 10 15.5 14.5 11" />,
  stop: <rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />,
  copy: (
    <>
      <rect x="7" y="7" width="9" height="9" rx="2" />
      <path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" />
    </>
  ),
  check: <path d="m4.5 10.5 3.5 3.5 7.5-8" />,
  reply: (
    <>
      <path d="M8 5 4 9l4 4" />
      <path d="M4.5 9H11a5 5 0 0 1 5 5v1" />
    </>
  ),
  edit: (
    <>
      <path d="M13.3 4.2a1.6 1.6 0 0 1 2.3 2.3L7.5 14.6 4.5 15.5l.9-3z" />
      <path d="m12 5.5 2.5 2.5" />
    </>
  ),
  retry: (
    <>
      <path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9" />
      <path d="M15.5 3.5v3.2h-3.2" />
    </>
  ),
  smile: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M7.3 11.8a3.4 3.4 0 0 0 5.4 0" />
      <path d="M7.8 8.2v.01M12.2 8.2v.01" />
    </>
  ),
  share: (
    <>
      <path d="M10 3.5v9M6.5 7 10 3.5 13.5 7" />
      <path d="M5 11v3.5A1.5 1.5 0 0 0 6.5 16h7a1.5 1.5 0 0 0 1.5-1.5V11" />
    </>
  ),
  settings: (
    <>
      <path d="M10 2.8 11.1 5a5.2 5.2 0 0 1 1.6.7l2.1-1 1.5 1.5-1 2.1a5.2 5.2 0 0 1 .7 1.6l2.2 1.1v2l-2.2 1.1a5.2 5.2 0 0 1-.7 1.6l1 2.1-1.5 1.5-2.1-1a5.2 5.2 0 0 1-1.6.7L10 17.2 8.9 15a5.2 5.2 0 0 1-1.6-.7l-2.1 1-1.5-1.5 1-2.1a5.2 5.2 0 0 1-.7-1.6L2.8 11V9l2.2-1.1a5.2 5.2 0 0 1 .7-1.6l-1-2.1 1.5-1.5 2.1 1A5.2 5.2 0 0 1 8.9 5z" />
      <circle cx="10" cy="10" r="2.15" />
    </>
  ),
  usage: <path d="M5 15.5v-5M10 15.5v-11M15 15.5v-8" />,
  close: <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />,
  more: (
    <>
      <circle cx="5" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="10" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  paperclip: (
    <path d="m15.5 9.5-5.3 5.3a3.4 3.4 0 0 1-4.8-4.8l5.8-5.8a2.2 2.2 0 0 1 3.2 3.2l-5.7 5.7a1.1 1.1 0 0 1-1.6-1.6l5.2-5.2" />
  ),
  file: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4" />
    </>
  ),
  filePdf: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4" />
      <path d="M7.2 14.2V10.8h1.1c.7 0 1.1.3 1.1.9s-.4.9-1.1.9H8M10.4 14.2v-3.4M12.2 14.2V10.8h1.5" />
    </>
  ),
  fileText: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4M7.5 10.5h5M7.5 13h3.5" />
    </>
  ),
  fileCode: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4M8 11.5 6.5 13 8 14.5M12 11.5l1.5 1.5L12 14.5" />
    </>
  ),
  fileArchive: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4M10 5.5v1M10 8v1M10 10.5v1M9 13.5h2" />
    </>
  ),
  fileAudio: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4M8.5 14.2v-2.4M11 14.2v-3.6M13.5 14.2v-1.6" />
    </>
  ),
  fileVideo: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4M7.5 11.2h3.2v3.2H7.5zM10.7 12.2l2.3-1.1v3.4l-2.3-1.1z" />
    </>
  ),
  fileSpreadsheet: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4M7.5 10h5v4.2h-5zM7.5 12.1h5M10 10v4.2" />
    </>
  ),
  fileDocument: (
    <>
      <path d="M6 3h5.5L15 6.5V16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M11 3v4h4M7.5 10.5h5M7.5 12.5h5M7.5 14.5h3" />
    </>
  ),
  folder: (
    <>
      <path d="M3.5 7.5V6A1.5 1.5 0 0 1 5 4.5h3l1.5 1.5H15A1.5 1.5 0 0 1 16.5 7.5v6A1.5 1.5 0 0 1 15 15H5A1.5 1.5 0 0 1 3.5 13.5z" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="13" height="11" rx="2" />
      <circle cx="8" cy="8.5" r="1.3" />
      <path d="m4 14 4-3.5 3 2.5 2-1.5 3.5 2.5" />
    </>
  ),
  download: (
    <>
      <path d="M10 3.5v9M6.5 9.5 10 13l3.5-3.5" />
      <path d="M4.5 16.5h11" />
    </>
  ),
  zoomIn: (
    <>
      <circle cx="9" cy="9" r="5" />
      <path d="M9 6.5v5M6.5 9h5M13 13l3.5 3.5" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="9" cy="9" r="5" />
      <path d="M6.5 9h5M13 13l3.5 3.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 6.5V10l2.5 1.5" />
    </>
  ),
  bolt: <path d="M11 3 5 11h4.5L9 17l6-8h-4.5z" />,
  shield: (
    <>
      <path d="M10 3 4.5 5v4.5c0 3.3 2.3 6 5.5 7.5 3.2-1.5 5.5-4.2 5.5-7.5V5z" />
      <path d="m7.5 10 1.8 1.8 3.2-3.6" />
    </>
  ),
  terminal: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2.5" />
      <path d="m6.5 8 2 2-2 2M10.5 12.5h3" />
    </>
  ),
  globe: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M3.5 10h13M10 3.5c1.8 1.8 2.6 4 2.6 6.5s-.8 4.7-2.6 6.5c-1.8-1.8-2.6-4-2.6-6.5s.8-4.7 2.6-6.5z" />
    </>
  ),
  tool: (
    <path d="M12.6 4.2a3.5 3.5 0 0 0-4.3 4.5l-4.1 4.1a1.4 1.4 0 0 0 2 2l4.1-4.1a3.5 3.5 0 0 0 4.5-4.3l-2 2-1.8-.4-.4-1.8z" />
  ),
  subagents: (
    <>
      <circle cx="7" cy="7.5" r="2.5" />
      <circle cx="13.5" cy="8.5" r="2" />
      <path d="M3 15.5c.5-2.3 2-3.5 4-3.5s3.5 1.2 4 3.5M12 12.2c.5-.2 1-.2 1.5-.2 1.7 0 2.9 1 3.3 3" />
    </>
  ),
  alert: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 6.5v4M10 13.5v.01" />
    </>
  ),
  grip: (
    <>
      <circle cx="7.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="7.5" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="7.5" cy="13.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="13.5" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  chevronUp: <path d="m6 12 4-4 4 4" />,
  chat: (
    <>
      <path d="M5 4.5h10A1.5 1.5 0 0 1 16.5 6v7A1.5 1.5 0 0 1 15 14.5H9l-3.5 2.5V14.5H5A1.5 1.5 0 0 1 3.5 13V6A1.5 1.5 0 0 1 5 4.5z" />
    </>
  ),
  maximize: (
    <>
      <rect x="4.5" y="4.5" width="11" height="11" rx="1.5" />
    </>
  ),
  restore: (
    <>
      <rect x="6.5" y="6.5" width="9" height="9" rx="1" />
      <path d="M4.5 13.5V5.5A1 1 0 0 1 5.5 4.5h8" />
    </>
  ),
  eye: (
    <>
      <path d="M3.5 10s2.5-4.5 6.5-4.5 6.5 4.5 6.5 4.5-2.5 4.5-6.5 4.5S3.5 10 3.5 10z" />
      <circle cx="10" cy="10" r="2" />
    </>
  ),
  computer: (
    <>
      <rect x="3" y="4" width="14" height="10" rx="2" />
      <path d="M7.5 16.5h5M10 14v2.5" />
    </>
  ),
  info: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 9.5v4M10 6.8v.01" />
    </>
  ),
  providerChatgpt: (
    <>
      <circle cx="10" cy="10" r="2.2" />
      <path d="M10 3.5a2.6 2.6 0 0 1 2.25 3.9M15.6 6.75a2.6 2.6 0 0 1-2.25 3.9M15.6 13.25a2.6 2.6 0 0 1-4.5 0M10 16.5a2.6 2.6 0 0 1-2.25-3.9M4.4 13.25a2.6 2.6 0 0 1 2.25-3.9M4.4 6.75a2.6 2.6 0 0 1 4.5 0" />
    </>
  ),
  providerClaude: (
    <>
      <path d="M10 3.5v13M3.5 10h13M5.4 5.4l9.2 9.2M14.6 5.4l-9.2 9.2" />
    </>
  ),
  providerApiKey: (
    <>
      <circle cx="7" cy="10" r="3" />
      <path d="M10 10h6.5M13.5 10v2.5M16 10v2" />
    </>
  ),
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  )
}
