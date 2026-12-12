// Smoke test: evaluate the client bundle with stubbed React and a stubbed slot
// registry, then render the component with the panel open and a populated
// status, so every render branch (session, billing, balance, footer) executes.
import fs from 'node:fs'
import vm from 'node:vm'

const file = process.argv[2] ?? new URL('../client.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const source = fs.readFileSync(file, 'utf8')

const FAKE_STATUS = {
  ok: true,
  settings: {
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    refreshSeconds: 300,
    timezone: 'Asia/Shanghai',
    currency: 'CNY',
    holidays: [],
    balanceSource: 'account',
    accountPresent: true,
    dataYear: 2027,
    dataFresh: true,
  },
  billing: {
    peak: true,
    nextBoundaryAt: Date.now() + 3600_000,
    prices: [
      { id: 'flash', name: 'deepseek-flash', note: 'V4.1 Flash', hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
      { id: 'pro', name: 'deepseek-v4-pro', note: 'V4 Pro', hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] },
    ],
  },
  session: { provider: 'deepseek-account', model: 'deepseek-flash', label: 'DeepSeek 账号', billable: true, guessed: false },
  key: { configured: true, source: 'account', writable: false, storeAvailable: false },
  balance: { isAvailable: true, infos: [{ currency: 'CNY', totalBalance: '54.41', grantedBalance: '0', toppedUpBalance: '54.41' }], fetchedAt: Date.now(), stale: false },
  error: null,
  storeError: null,
}

let capturedFactory = null
const window = {
  __ModuleLoader__: {
    load(entry) {
      capturedFactory = entry.factory
    },
  },
}

let elementCount = 0
const React = {
  createElement(type, props, ...children) {
    elementCount += 1
    return { type, props: props ?? {}, children }
  },
  useState(initial) {
    stateIndex += 1
    if (stateIndex === 1) return [true, () => {}] // open
    if (stateIndex === 2) return [FAKE_STATUS, () => {}] // status
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect() {},
  useCallback(fn) {
    return fn
  },
  useRef(initial) {
    return { current: initial ?? null }
  },
  useMemo(fn) {
    return fn()
  },
}
let stateIndex = 0

const requireStub = (name) => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
}

const context = vm.createContext({ window, console, Date, Number, String, Array, Object, Math, JSON, Set, Map, encodeURIComponent })
context.globalThis = context
vm.runInContext(source, context, { filename: file })

if (capturedFactory === null) throw new Error('module loader was never called')
const mod = capturedFactory(requireStub)
if (typeof mod?.apply !== 'function') throw new Error('factory did not return an apply function')

let entryComponent = null
const ctx = {
  locale: undefined,
  slots: {
    inject(name, factory) {
      factory('session-test-1234')
    },
    register(definition, component) {
      entryComponent = component
      return () => {}
    },
  },
}

mod.apply(ctx)
if (entryComponent === null) throw new Error('component was not registered')

const tree = entryComponent({ sessionId: 'session-abcdef' })
if (tree === null || tree === undefined) throw new Error('render produced nothing')

// Walk the tree and collect every rendered text so the output is inspectable.
// Function components (the Monitor itself) are invoked here, which is what runs
// the hooks and the whole render body.
const texts = []
const walk = (node, depth = 0) => {
  if (node === null || node === undefined || node === false || node === true) return
  if (Array.isArray(node)) return node.forEach((child) => walk(child, depth))
  if (typeof node === 'string' || typeof node === 'number') return texts.push(String(node))
  if (typeof node !== 'object') return
  if (typeof node.type === 'function') return walk(node.type(node.props), depth + 1)
  if (node.children) node.children.forEach((child) => walk(child, depth))
}
walk(tree)

console.log('elements:', elementCount)
console.log('text:', texts.join(' | ').slice(0, 700))
