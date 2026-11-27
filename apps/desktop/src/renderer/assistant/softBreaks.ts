type MdNode = {
  type: string
  value?: string
  children?: MdNode[]
}

const LINE_END = /[ \t]*\r?\n[ \t]*/

function splitText(node: MdNode): MdNode[] {
  const parts = (node.value ?? '').split(LINE_END)
  if (parts.length === 1) return [node]
  const out: MdNode[] = []
  parts.forEach((part, index) => {
    if (index > 0) out.push({ type: 'break' })
    if (part.length > 0) out.push({ type: 'text', value: part })
  })
  return out
}

function visit(node: MdNode): void {
  if (!node.children) return
  const next: MdNode[] = []
  for (const child of node.children) {
    if (child.type === 'text') next.push(...splitText(child))
    else {
      visit(child)
      next.push(child)
    }
  }
  node.children = next
}

export function remarkSoftBreaks() {
  return (tree: MdNode) => {
    visit(tree)
  }
}
