// Static check for the client dictionary: every t('key') must exist, and every
// declared key should be used somewhere.
import fs from 'node:fs'

const file = process.argv[2] ?? new URL('../client.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const text = fs.readFileSync(file, 'utf8')

const dictStart = text.indexOf('const DICT = {')
const dictEnd = text.indexOf('const S = {')
if (dictStart < 0 || dictEnd < 0) {
  console.error('cannot locate DICT block')
  process.exit(2)
}
const dict = text.slice(dictStart, dictEnd)
const declared = new Set([...dict.matchAll(/'([a-zA-Z][\w.]*)':/g)].map((m) => m[1]))

const body = text.slice(0, dictStart) + text.slice(dictEnd)
const used = new Set([...body.matchAll(/\bt\('([a-zA-Z][\w.]*)'/g)].map((m) => m[1]))

const missing = [...used].filter((key) => !declared.has(key))
const unused = [...declared].filter((key) => !used.has(key))

console.log('declared:', declared.size, 'used:', used.size)
console.log('missing (used but not declared):', missing.length === 0 ? 'none' : missing.join(', '))
console.log('unused (declared but never used):', unused.length === 0 ? 'none' : unused.join(', '))
