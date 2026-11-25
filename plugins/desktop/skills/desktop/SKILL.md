---
description: Operate a Linux desktop with the accessibility tree, and fall back to coordinates only when the tree is empty.
---

# Desktop

Start from desktop_snapshot. Act with desktop_act and a ref from that snapshot. Pass typed text, including Hangul, as the text argument.

Use desktop_screenshot, desktop_click, desktop_drag, desktop_type, desktop_key, and desktop_scroll only when the tree is missing or the snapshot times out. Chromium canvas, Electron native dialogs, and LibreOffice Draw or Impress canvas are the usual cases.

desktop_shell runs inside the container. desktop_file_put and desktop_file_get move files between the bot folder and /home/desktop.

On a Mac the same names drive agent-desktop on the host. Pass `app` on desktop_snapshot when the task names an app, such as Finder, and pass `url` when the task is a browser page. A browser task uses Aside only when that Mac's Computer use setting is on, and that path opens an incognito window. desktop_shell, desktop_file_put, and desktop_file_get stay on the Linux desktop.

Sending, paying, deleting, or posting outside waits for approval. While the person has taken over, actions pause until they hand control back.
