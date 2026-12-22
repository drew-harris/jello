export interface FileTreeNode {
  name: string
  path: string
  index?: number
  children: FileTreeNode[]
}

export function buildFileTree(files: { name: string; prevName?: string }[], query = ""): FileTreeNode[] {
  const root: FileTreeNode = { name: "", path: "", children: [] }
  // Large patches often put thousands of files in one directory. Looking up
  // a path once avoids scanning all preceding siblings for every file.
  const byPath = new Map<string, FileTreeNode>()
  const filter = query.toLowerCase()
  files.forEach((file, index) => {
    if (filter && !`${file.name} ${file.prevName ?? ""}`.toLowerCase().includes(filter)) return
    let parent = root
    const parts = file.name.split("/")
    parts.forEach((name, depth) => {
      const path = parts.slice(0, depth + 1).join("/")
      let node = byPath.get(path)
      if (!node) {
        node = { name, path, children: [] }
        byPath.set(path, node)
        parent.children.push(node)
      }
      if (depth === parts.length - 1) node.index = index
      parent = node
    })
  })
  const sort = (nodes: FileTreeNode[]) => {
    nodes.sort((a, b) => Number(b.index === undefined) - Number(a.index === undefined) || a.name.localeCompare(b.name))
    nodes.forEach((node) => sort(node.children))
  }
  sort(root.children)
  return root.children
}
