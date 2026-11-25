import type {
  LayoutNode,
  PaneNode,
  PoppedOutWindowV1,
  WorkspaceLayoutDocument,
  WorkspaceLayoutPatch,
} from './workspace-layout'

type SavedLayout = {
  readonly tree: LayoutNode
  readonly focusedPaneId: string | null
  readonly maximizedPaneId: string | null
  readonly poppedOut: readonly PoppedOutWindowV1[]
  readonly paneZooms: Readonly<Record<string, number>>
}

function listChats(node: LayoutNode): PaneNode[] {
  if (node.type === 'pane') return node.kind === 'chat' ? [node] : []
  if (node.type === 'tabs') return node.tabs.filter((tab) => tab.kind === 'chat')
  return node.children.flatMap(listChats)
}

function containsId(node: LayoutNode, id: string): boolean {
  if (node.id === id) return true
  if (node.type === 'pane') return false
  if (node.type === 'tabs') return node.tabs.some((tab) => tab.id === id)
  return node.children.some((child) => containsId(child, id))
}

function usedIds(node: LayoutNode): Set<string> {
  const ids = new Set<string>()
  const walk = (current: LayoutNode): void => {
    ids.add(current.id)
    if (current.type === 'tabs') {
      for (const tab of current.tabs) ids.add(tab.id)
      return
    }
    if (current.type === 'split') {
      for (const child of current.children) walk(child)
    }
  }
  walk(node)
  return ids
}

function freshId(used: Set<string>, base: string): string {
  if (!used.has(base)) return base
  let index = 2
  while (used.has(`${base}-${index}`)) index += 1
  return `${base}-${index}`
}

function normalizeSizes(sizes: readonly number[]): number[] {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  if (total <= 1e-6) {
    const even = 1 / Math.max(1, sizes.length)
    return sizes.map(() => even)
  }
  return sizes.map((size) => size / total)
}

function removePane(root: LayoutNode, id: string): LayoutNode | null {
  if (root.type === 'pane') return root.id === id ? null : root
  if (root.type === 'tabs') {
    if (!root.tabs.some((tab) => tab.id === id)) return root
    const index = root.tabs.findIndex((tab) => tab.id === id)
    const tabs = root.tabs.filter((tab) => tab.id !== id)
    if (tabs.length === 0) return null
    const fallback = tabs[index] ?? tabs[index - 1] ?? tabs[0]
    return {
      ...root,
      tabs,
      activeId: root.activeId === id ? (fallback?.id ?? root.activeId) : root.activeId,
    }
  }

  let changed = false
  const children: LayoutNode[] = []
  const sizes: number[] = []
  for (let index = 0; index < root.children.length; index += 1) {
    const child = root.children[index]
    if (!child) continue
    const next = removePane(child, id)
    if (next === child) {
      children.push(child)
      sizes.push(root.sizes[index] ?? 0)
      continue
    }
    changed = true
    if (!next) continue
    const collapsed = next.type === 'split' && next.children.length === 1 ? next.children[0] : next
    if (!collapsed) continue
    children.push(collapsed)
    sizes.push(root.sizes[index] ?? 0)
  }
  if (!changed) return root
  if (children.length === 0) return null
  if (children.length === 1) return children[0] ?? null
  return { ...root, children, sizes: normalizeSizes(sizes) }
}

/** The chat is already the whole layout, or the left column of the root row. */
export function fixedChatPane(tree: LayoutNode): PaneNode | null {
  const chats = listChats(tree)
  if (chats.length !== 1) return null
  const chat = chats[0]
  if (!chat) return null
  if (tree.type === 'pane') return tree.kind === 'chat' ? tree : null
  if (tree.type !== 'split' || tree.direction !== 'row') return null
  const first = tree.children[0]
  if (!first || first.type !== 'pane' || first.id !== chat.id) return null
  return chat
}

function rowShare(tree: LayoutNode, chatId: string): number {
  if (tree.type !== 'split' || tree.direction !== 'row') return 0.5
  const index = tree.children.findIndex((child) => child.type === 'pane' && child.id === chatId)
  const size = tree.sizes[index]
  if (index < 0 || typeof size !== 'number' || !(size > 0) || !(size < 1)) return 0.5
  return size
}

function withChatRef(tree: LayoutNode, id: string, ref: string): LayoutNode {
  if (tree.type === 'pane') return tree.id === id ? { ...tree, ref } : tree
  if (tree.type === 'tabs') {
    if (!tree.tabs.some((tab) => tab.id === id)) return tree
    return {
      ...tree,
      tabs: tree.tabs.map((tab) => (tab.id === id ? { ...tab, ref } : tab)),
    }
  }
  let changed = false
  const children = tree.children.map((child) => {
    const next = withChatRef(child, id, ref)
    if (next !== child) changed = true
    return next
  })
  return changed ? { ...tree, children } : tree
}

function placeChat(
  tree: LayoutNode,
  primary: PaneNode,
  share: number,
): { readonly tree: LayoutNode; readonly chatId: string } {
  let rest: LayoutNode | null = tree
  let chat = primary
  for (const existing of listChats(tree)) {
    if (!rest) break
    rest = removePane(rest, existing.id)
  }
  if (!rest) return { tree: chat, chatId: chat.id }
  if (containsId(rest, chat.id)) {
    const used = usedIds(rest)
    chat = { ...chat, id: freshId(used, 'chat-1') }
  }
  const used = usedIds(rest)
  used.add(chat.id)
  return {
    chatId: chat.id,
    tree: {
      type: 'split',
      id: freshId(used, 'split-fixed-chat'),
      direction: 'row',
      children: [chat, rest],
      sizes: [share, 1 - share],
    },
  }
}

/**
 * A saved layout kept the chat as a normal pane. Open it with that chat fixed
 * on the left and every other pane beside it. A popped-out chat docks back.
 */
export function fixSavedLayout<T extends SavedLayout>(doc: T): T {
  const poppedChats = doc.poppedOut.filter((entry) => entry.pane.kind === 'chat')
  const poppedRest = doc.poppedOut.filter((entry) => entry.pane.kind !== 'chat')
  const chats = listChats(doc.tree)
  const already = fixedChatPane(doc.tree)
  const maximizedIsChat =
    (doc.maximizedPaneId !== null && chats.some((chat) => chat.id === doc.maximizedPaneId)) ||
    poppedChats.some((entry) => entry.pane.id === doc.maximizedPaneId)

  if (already && poppedChats.length === 0 && !maximizedIsChat) return doc

  if (already && poppedChats.length === 0) {
    return { ...doc, maximizedPaneId: null }
  }

  const donor = poppedChats.find((entry) => entry.pane.ref)?.pane ?? null
  if (already) {
    const tree =
      !already.ref && donor?.ref ? withChatRef(doc.tree, already.id, donor.ref) : doc.tree
    return {
      ...doc,
      tree,
      poppedOut: poppedRest,
      maximizedPaneId: maximizedIsChat ? null : doc.maximizedPaneId,
    }
  }

  const preferred =
    chats.find((chat) => chat.id === doc.focusedPaneId) ??
    chats.find((chat) => chat.ref) ??
    chats[0] ??
    null
  let primary: PaneNode = preferred ??
    donor ?? { type: 'pane', id: 'chat-1', kind: 'chat', ref: null }
  if (!primary.ref && donor?.ref && donor.id !== primary.id)
    primary = { ...primary, ref: donor.ref }
  if (!containsId(doc.tree, primary.id) && chats.length === 0) {
    const used = usedIds(doc.tree)
    if (used.has(primary.id)) primary = { ...primary, id: freshId(used, 'chat-1') }
  }

  const share = rowShare(doc.tree, primary.id)
  const placed = placeChat(doc.tree, primary, share)
  const tree = placed.tree
  const focused =
    doc.focusedPaneId && containsId(tree, doc.focusedPaneId) ? doc.focusedPaneId : placed.chatId
  const maximized =
    doc.maximizedPaneId &&
    containsId(tree, doc.maximizedPaneId) &&
    doc.maximizedPaneId !== placed.chatId
      ? doc.maximizedPaneId
      : null
  const dropped = new Set(chats.filter((chat) => chat.id !== placed.chatId).map((chat) => chat.id))
  for (const entry of poppedChats) {
    if (entry.pane.id !== placed.chatId) dropped.add(entry.pane.id)
  }
  const paneZooms: Record<string, number> = {}
  for (const [id, zoom] of Object.entries(doc.paneZooms)) {
    if (!dropped.has(id)) paneZooms[id] = zoom
  }
  return {
    ...doc,
    tree,
    focusedPaneId: focused,
    maximizedPaneId: maximized,
    poppedOut: poppedRest,
    paneZooms,
  }
}

export function fixSavedDocument(doc: WorkspaceLayoutDocument): WorkspaceLayoutDocument {
  return fixSavedLayout(doc)
}

export function fixSavedPatch(patch: WorkspaceLayoutPatch): WorkspaceLayoutPatch {
  const fixed = fixSavedLayout(patch)
  if (
    fixed.tree === patch.tree &&
    fixed.poppedOut === patch.poppedOut &&
    fixed.focusedPaneId === patch.focusedPaneId &&
    fixed.maximizedPaneId === patch.maximizedPaneId &&
    fixed.paneZooms === patch.paneZooms
  ) {
    return patch
  }
  return {
    tree: fixed.tree,
    focusedPaneId: fixed.focusedPaneId,
    maximizedPaneId: fixed.maximizedPaneId,
    poppedOut: fixed.poppedOut,
    paneZooms: fixed.paneZooms,
  }
}
