// install.sh 删掉了只被 tar 7 用的 chownr、yallist、@isaacs/fs-minipass。这里核对 npm 和它带的所有包（包括嵌套的）
// 依赖这几个名字时，按 Node 的查找顺序（自己的 node_modules，再往上一层层找）都还能找到一份。用法：node check-deps.cjs <npm 目录>
'use strict'
const { readdirSync, existsSync, readFileSync } = require('node:fs')
const { join, dirname, basename } = require('node:path')
const npmDir = process.argv[2]
const removed = ['chownr', 'yallist', '@isaacs/fs-minipass']

/** dir 下 node_modules 里的每个包目录（含 @scope/name），以及它们各自嵌套的包，递归 */
function packages(dir) {
  const nm = join(dir, 'node_modules')
  if (!existsSync(nm)) return []
  const out = []
  for (const name of readdirSync(nm)) {
    if (name.startsWith('.')) continue
    const dirs = name.startsWith('@') ? readdirSync(join(nm, name)).map(s => join(nm, name, s)) : [join(nm, name)]
    for (const d of dirs) out.push(d, ...packages(d))
  }
  return out
}

/** 从 pkgDir 开始按 Node 的规则找 dep：pkgDir/node_modules/dep，再到上一层包所在的 node_modules，直到 npm 目录 */
function resolves(pkgDir, dep) {
  for (let d = pkgDir; ; d = dirname(d)) {
    if (basename(d) !== 'node_modules' && existsSync(join(d, 'node_modules', dep, 'package.json'))) return true
    if (d === npmDir || d === dirname(d)) return false
  }
}

const bad = []
for (const dir of [npmDir, ...packages(npmDir)]) {
  const pkg = join(dir, 'package.json')
  if (!existsSync(pkg)) continue
  const { dependencies = {}, optionalDependencies = {}, peerDependencies = {} } = JSON.parse(readFileSync(pkg, 'utf8'))
  for (const dep of removed) {
    if (!(dep in dependencies || dep in optionalDependencies || dep in peerDependencies)) continue
    if (!resolves(dir, dep)) bad.push(`${dir} 依赖 ${dep}`)
  }
}
if (bad.length > 0) {
  console.error(`删掉的包仍被依赖：\n${bad.join('\n')}`)
  process.exit(1)
}
