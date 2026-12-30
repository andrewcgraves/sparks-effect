// Reads what Playwright's `ariaSnapshot({ mode: 'ai' })` prints. Everything the
// explorer says about a page comes through here, so a control the script used
// and a control seen on the page are always named the same way.

interface AriaNode {
  role: string
  name: string
  flags: Set<string>
  text: string
  children: AriaNode[]
}

export interface PageSummary {
  h1: string
  focused: string
  // Text the page announces: every non-empty alert and status region.
  says: string[]
  dialog: string
}

const CONTROL_ROLES = new Set([
  'button', 'checkbox', 'combobox', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
  'radio', 'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'textbox',
])

const NODE = /^([\w-]+)(?: ("(?:[^"\\]|\\.)*"))?((?: \[[^\]]*\])*)(?::(?: (.*))?)?$/

function unquote(text: string): string {
  if (!text.startsWith('"')) return text
  try {
    return JSON.parse(text) as string
  } catch {
    return text.slice(1, -1)
  }
}

// A line YAML would misread is wrapped whole in single quotes, a quote inside doubled.
function unwrap(line: string): string {
  return line.replace(/^'((?:[^']|'')*)'/, (_, inner: string) => inner.replaceAll("''", "'"))
}

function parse(snapshot: string): AriaNode {
  const root: AriaNode = { role: 'root', name: '', flags: new Set(), text: '', children: [] }
  const open = [{ indent: -1, node: root }]
  for (const line of snapshot.split('\n')) {
    const [, spaces, body] = line.match(/^( *)- (.*)$/) ?? []
    // A property of the node above, such as `/url:`, is not a node.
    const match = body === undefined ? null : unwrap(body).match(NODE)
    if (!match) continue
    const [, role, name = '', flags, text = ''] = match
    const node: AriaNode = {
      role,
      name: unquote(name),
      flags: new Set([...flags.matchAll(/\[([^\]]*)\]/g)].map(([, flag]) => flag)),
      text: unquote(text),
      children: [],
    }
    while (open[open.length - 1].indent >= spaces.length) open.pop()
    open[open.length - 1].node.children.push(node)
    open.push({ indent: spaces.length, node })
  }
  return root
}

function* walk(node: AriaNode, skip: (node: AriaNode) => boolean = () => false): Generator<AriaNode> {
  if (skip(node)) return
  yield node
  for (const child of node.children) yield* walk(child, skip)
}

function textOf(node: AriaNode): string {
  return [node.text, ...node.children.map((child) => textOf(child) || child.name)].filter(Boolean).join(' ')
}

// A <summary> has no role of its own: it shows as a named generic the pointer
// can press. Its name runs on into the counts beside its heading, which change
// with the page's state, so the heading alone names it.
function describe(node: AriaNode): string {
  if (!node.name) return node.role
  if (node.role !== 'generic') return `${node.role} "${node.name}"`
  return `summary "${node.children.find((child) => child.role === 'heading')?.name ?? node.name}"`
}

// The label around a radio can be pressed too, but only the radio has a name.
function isControl(node: AriaNode): boolean {
  if (node.flags.has('disabled')) return false
  return CONTROL_ROLES.has(node.role) || (node.flags.has('cursor=pointer') && node.name !== '')
}

// The controls in a snapshot, in page order. The footer is on every page and
// belongs to none of the features, so it is left out.
export function controls(snapshot: string): string[] {
  const nodes = walk(parse(snapshot), (node) => node.role === 'contentinfo')
  return [...new Set([...nodes].filter(isControl).map(describe))]
}

// What an action's ref stands for, in the words the rest of the output uses.
export function nameOf(snapshot: string, ref: string): string | undefined {
  const node = [...walk(parse(snapshot))].find((node) => node.flags.has(`ref=${ref}`))
  return node && describe(node)
}

export function summarize(snapshot: string): PageSummary {
  const nodes = [...walk(parse(snapshot))]
  const focused = nodes.find((node) => node.flags.has('active'))
  const dialog = nodes.find((node) => node.role === 'dialog' || node.role === 'alertdialog')
  return {
    h1: nodes.find((node) => node.role === 'heading' && node.flags.has('level=1'))?.name ?? '',
    focused: focused ? describe(focused) : '',
    says: nodes
      .filter((node) => node.role === 'alert' || node.role === 'status')
      .map((node) => ({ role: node.role, text: textOf(node) }))
      .filter(({ text }) => text !== '')
      .map(({ role, text }) => `${role}: ${text}`),
    dialog: dialog ? [dialog.name, textOf(dialog)].filter(Boolean).join(': ') : '',
  }
}
