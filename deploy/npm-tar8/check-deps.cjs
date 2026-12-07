// install.sh 删掉了只被 tar 7 用的 chownr、yallist、@isaacs/fs-minipass。这里核对 npm 里剩下的包都不再依赖它们
// （包自己的 node_modules 下带了一份的不算）。用法：node check-deps.cjs <npm 目录>
'use strict'
const { readdirSync, existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const npmDir = process.argv[2]
const removed = ['chownr', 'yallist', '@isaacs/fs-minipass']
const top = join(npmDir, 'node_modules')
const dirs = [npmDir]
for (const name of readdirSync(top)) {
  if (name.startsWith('.')) continue
  if (name.startsWith('@')) for (const sub of readdirSync(join(top, name))) dirs.push(join(top, name, sub))
  else dirs.push(join(top, name))
}
const bad = []
for (const dir of dirs) {
  const pkg = join(dir, 'package.json')
  if (!existsSync(pkg)) continue
  const { dependencies = {}, optionalDependencies = {}, peerDependencies = {} } = JSON.parse(readFileSync(pkg, 'utf8'))
  for (const dep of removed) {
    if (!(dep in dependencies || dep in optionalDependencies || dep in peerDependencies)) continue
    if (existsSync(join(dir, 'node_modules', dep, 'package.json'))) continue
    if (existsSync(join(top, dep, 'package.json'))) continue
    bad.push(`${dir} 依赖 ${dep}`)
  }
}
if (bad.length > 0) {
  console.error(`删掉的包仍被依赖：\n${bad.join('\n')}`)
  process.exit(1)
}
