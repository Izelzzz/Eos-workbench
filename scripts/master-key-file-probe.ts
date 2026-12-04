// 自动生成的主密钥在 Docker 部署下的探针。不调用模型，不设置 EOS_MASTER_KEY，模型 key 是假值。
// 1. 旧镜像（还不会生成密钥）先在数据卷里跑一次，再换成新镜像：升级后第一次启动生成密钥；
// 2. 记下 /data、/data/secrets、密钥文件的属主和权限；doctor；平台进程的环境里没有主密钥；数据卷、/tmp、/app 里只有密钥文件本身含有它；
// 3. 谁读得到：docker compose exec 以 eos-check、eos-agent、root 读；容器里以平台的身份用真正的切换方式读（master-key-file-probe-inner.ts）；
// 4. 存一条凭据；手工放宽权限后重启，权限被收回；
// 5. 换镜像标签重建容器（升级）；按 docs/deploy.md 备份、删卷、恢复到新卷：权限、指纹不变，凭据读得出来；
// 6. 设上 EOS_MASTER_KEY（和自动生成的不同）：doctor 指出哪条凭据要重新录入、怎么换回去；去掉后恢复。
// 7. 按 docs/deploy.md「把密钥和数据分开放」把自动生成的密钥移到 EOS_MASTER_KEY，删掉文件：凭据照样读得出来，不再生成文件。
// 报告里只有指纹，没有密钥本身。结果写到 .eos/master-key-file-probe/report.json。
// 用法：node --import tsx scripts/master-key-file-probe.ts
// 环境变量：EOS_PROBE_OLD_IMAGE 旧镜像（默认 eos-workbench:main-probe，先用 main 构建）；EOS_PROBE_COMPOSE_FILES 用冒号分隔的额外 compose 文件。
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const OUT = join(ROOT, '.eos', 'master-key-file-probe')
const PROJECT = 'eos-master-key-probe'
const NEW = 'eos-workbench:master-key-probe'
const NEW2 = 'eos-workbench:master-key-probe-upgraded'
const OLD = process.env.EOS_PROBE_OLD_IMAGE ?? 'eos-workbench:main-probe'
const files = ['compose.yaml', ...(process.env.EOS_PROBE_COMPOSE_FILES ?? '').split(':').filter(Boolean)].flatMap(f => ['-f', f])
const baseEnv: NodeJS.ProcessEnv = { ...process.env, DEEPSEEK_API_KEY: 'sk-probe-not-a-real-key' }
delete baseEnv.EOS_MASTER_KEY
mkdirSync(OUT, { recursive: true })

const sh = (cmd: string, args: string[], env: NodeJS.ProcessEnv = baseEnv): { code: number; out: string } => {
  try {
    return { code: 0, out: execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }) }
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string }
    return { code: err.status ?? -1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}
const compose = (image: string, args: string[], extra: NodeJS.ProcessEnv = {}) => sh('docker', ['compose', '-p', PROJECT, ...files, ...args], { ...baseEnv, EOS_IMAGE: image, ...extra })
const must = (r: { code: number; out: string }, what: string) => {
  if (r.code !== 0) throw new Error(`${what} 失败：\n${r.out}`)
  return r.out
}
const exec = (image: string, args: string[], extra: NodeJS.ProcessEnv = {}) => compose(image, ['exec', '-T', ...args], extra)
const lines = (s: string) =>
  s
    .trim()
    .split('\n')
    .filter(l => l !== '')
const waitUp = (image: string, extra: NodeJS.ProcessEnv = {}) => {
  for (let i = 0; i < 60; i++) {
    if (exec(image, ['-u', 'eos', 'eos', 'node', '-e', "fetch('http://127.0.0.1:4317/api/tasks').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"], extra).code === 0) return
    execFileSync('sleep', ['2'])
  }
  throw new Error(`${image} 没有起来：\n${compose(image, ['logs', '--no-color', 'eos']).out}`)
}
const STAT = 'stat -c "%a %U:%G %F %n" /data /data/secrets /data/secrets/master-key'
const layout = (image: string) => lines(must(exec(image, ['-u', 'eos', 'eos', 'sh', '-c', STAT]), 'stat'))
const fingerprintOf = (doctor: string) => /凭据主密钥：.*（指纹 ([0-9a-f]{16})）/.exec(doctor)?.[1]
const doctor = (image: string, extra: NodeJS.ProcessEnv = {}) => {
  const r = exec(image, ['eos', 'eos', 'doctor'], extra)
  return { code: r.code, out: lines(r.out) }
}
/** 以 user 的身份读密钥文件、列目录：只说成没成，不输出内容。 */
const readAs = (image: string, user: string) => {
  const r = exec(image, [
    ...(user === 'root' ? [] : ['-u', user]),
    'eos',
    'sh',
    '-c',
    'exec 2>&1; id; cat /data/secrets/master-key > /dev/null && echo READ_OK; ls /data/secrets > /dev/null && echo LIST_OK; true',
  ])
  return lines(r.out)
}
const containerId = (image: string) => must(compose(image, ['ps', '-aq', 'eos']), 'ps').trim()

const report: Record<string, unknown> = {
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
  uncommitted: lines(execFileSync('git', ['status', '--porcelain', '--', 'Dockerfile', 'compose.yaml', 'deploy', 'src', 'scripts'], { cwd: ROOT, encoding: 'utf8' })),
  oldImage: OLD,
}
const checks: Record<string, boolean> = {}

must(compose(NEW, ['build']), 'build')
compose(NEW, ['down', '-v'])
const backupDir = mkdtempSync(join(ROOT, '.eos', 'master-key-backup-'))
try {
  // 1. 旧镜像：不会生成密钥。
  must(compose(OLD, ['up', '-d']), 'up old')
  waitUp(OLD)
  report.beforeUpgrade = lines(exec(OLD, ['-u', 'eos', 'eos', 'sh', '-c', 'ls -A /data; test -e /data/secrets && echo has-secrets || echo no-secrets']).out)
  must(compose(OLD, ['down']), 'down old')

  // 2. 新镜像、同一个数据卷：第一次启动生成密钥。
  must(compose(NEW, ['up', '-d']), 'up new')
  waitUp(NEW)
  const first = doctor(NEW)
  const fp = fingerprintOf(first.out.join('\n'))
  report.afterUpgrade = { layout: layout(NEW), doctor: first }
  checks['升级后第一次启动生成了密钥，doctor 显示来源和指纹'] = fp !== undefined && first.out.some(l => /✓ 凭据主密钥：平台自动生成，存在 \/data\/secrets\/master-key/.test(l))
  checks['目录 0700、文件 0600，属于 eos'] = JSON.stringify(layout(NEW).slice(1)) === JSON.stringify(['700 eos:eos directory /data/secrets', '600 eos:eos regular file /data/secrets/master-key'])

  // 密钥只在文件里：平台进程的环境里没有它；数据卷、/tmp、/app 里除了它自己没有别的文件含有它（以 root 起一个带默认能力的容器去搜）。
  const scan = must(
    sh('docker', [
      'run',
      '--rm',
      '--volumes-from',
      containerId(NEW),
      '--pid',
      `container:${containerId(NEW)}`,
      'ubuntu:24.04',
      'sh',
      '-c',
      'k=$(tr -d "\\n" < /data/secrets/master-key); echo "in-files: $(grep -rlF -- "$k" /data /tmp /app 2>/dev/null | tr "\\n" " " | sed "s/ $//")"; ' +
        'for p in /proc/[0-9]*; do grep -qaF -- "$k" $p/environ 2>/dev/null && echo "in-environ: $(cat $p/comm)"; tr "\\0" "\\n" < $p/environ 2>/dev/null | grep -q "^EOS_MASTER_KEY=." && echo "env-var-set-in: $(cat $p/comm)"; done; echo scanned',
    ]),
    'scan',
  )
  report.keyOccurrences = lines(scan)
  checks['数据卷、/tmp、/app 里只有密钥文件含有密钥；没有进程的环境里有它'] = JSON.stringify(lines(scan)) === JSON.stringify(['in-files: /data/secrets/master-key', 'scanned'])

  // 3. 谁读得到。
  const direct = { 'eos-check': readAs(NEW, 'eos-check'), 'eos-agent': readAs(NEW, 'eos-agent'), root: readAs(NEW, 'root'), eos: readAs(NEW, 'eos') }
  report.execAs = direct
  const inner = exec(NEW, [
    '-e',
    'HOME=/home/eos',
    'eos',
    'setpriv',
    '--reuid=eos',
    '--regid=eos',
    '--init-groups',
    '--inh-caps=+setuid,+setgid,+kill',
    '--ambient-caps=+setuid,+setgid,+kill',
    '--',
    'sh',
    '-c',
    'umask 002 && cd /app && node --import tsx scripts/master-key-file-probe-inner.ts',
  ])
  const platformView = inner.code === 0 ? JSON.parse(lines(inner.out).at(-1)!) : { code: inner.code, out: inner.out }
  report.viaPlatform = platformView
  // 要看到 cat 和 ls 自己报的 Permission denied：别处的失败（例如重定向不成）不算读不到。
  const denied = (out: string[]) =>
    !out.includes('READ_OK') &&
    !out.includes('LIST_OK') &&
    out.includes('cat: /data/secrets/master-key: Permission denied') &&
    out.includes("ls: cannot open directory '/data/secrets': Permission denied")
  checks['docker compose exec 以 eos-check、eos-agent、root 都读不到，也列不出目录；eos 能读（对照）'] =
    denied(direct['eos-check']) && denied(direct['eos-agent']) && denied(direct.root) && direct.eos.includes('READ_OK')
  checks['平台切换出去的检查命令、沙箱外和 Landlock 里的 eos-agent 都读不到；平台自己能读（对照）'] =
    inner.code === 0 &&
    denied(platformView.checkCommand.detail) &&
    platformView.checkCommand.detail.some((l: string) => l.includes('eos-check')) &&
    denied(platformView.agentOutsideSandbox.out) &&
    denied(platformView.agentInLandlock.out) &&
    platformView.agentInLandlock.out.some((l: string) => l.includes('eos-agent')) &&
    platformView.platform.out.includes('READ_OK')

  // 4. 存一条凭据（名字 deepseek：doctor 会读它，读得出来才是 ✓）。
  const saved = exec(NEW, [
    '-u',
    'eos',
    'eos',
    'node',
    '-e',
    "fetch('http://127.0.0.1:4317/api/credentials',{method:'POST',headers:{'content-type':'application/json',origin:'http://127.0.0.1:4317'},body:JSON.stringify({name:'deepseek',kind:'api-key',value:'sk-probe-stored-value-0000'})}).then(async r=>{console.log(r.status, await r.text())})",
  ])
  report.saveCredential = lines(saved.out)
  checks['页面接口直接存得进凭据（用户什么都不用做）'] = /^200 /.test(saved.out)

  must(exec(NEW, ['-u', 'eos', 'eos', 'sh', '-c', 'chmod 755 /data/secrets && chmod 644 /data/secrets/master-key']), 'widen')
  const widened = layout(NEW)
  must(compose(NEW, ['restart']), 'restart')
  waitUp(NEW)
  report.widenThenRestart = { widened, afterRestart: layout(NEW) }
  checks['手工放宽权限后重启，权限收回到 0700、0600'] =
    widened[1]!.startsWith('755') && JSON.stringify(layout(NEW).slice(1)) === JSON.stringify(['700 eos:eos directory /data/secrets', '600 eos:eos regular file /data/secrets/master-key'])

  // 5. 换镜像（升级）：同一个数据卷，重建容器。
  must(sh('docker', ['tag', NEW, NEW2]), 'tag')
  must(compose(NEW2, ['up', '-d', '--no-build', '--force-recreate']), 'up upgraded')
  waitUp(NEW2)
  const upgraded = doctor(NEW2)
  report.imageUpgrade = { layout: layout(NEW2), doctor: upgraded }
  checks['换镜像重建容器后：权限不变、指纹不变、凭据读得出来'] =
    JSON.stringify(layout(NEW2).slice(1)) === JSON.stringify(['700 eos:eos directory /data/secrets', '600 eos:eos regular file /data/secrets/master-key']) &&
    fingerprintOf(upgraded.out.join('\n')) === fp &&
    upgraded.out.some(l => l.startsWith('✓ DeepSeek API key：来自凭据存储'))

  // 备份（docs/deploy.md 的命令）、删卷、恢复到新卷。
  must(compose(NEW2, ['stop']), 'stop')
  const id = containerId(NEW2)
  const backup = must(
    sh('docker', ['run', '--rm', '--volumes-from', id, '-v', `${backupDir}:/backup`, 'ubuntu:24.04', 'sh', '-c', 'umask 077 && tar czf /backup/eos-data-probe.tgz -C /data .']),
    'backup',
  )
  must(compose(NEW2, ['start']), 'start')
  const tgz = join(backupDir, 'eos-data-probe.tgz')
  const listing = lines(must(sh('tar', ['tzvf', tgz]), 'tar list')).filter(l => l.includes('secrets'))
  report.backup = { out: backup, file: `${(statSync(tgz).mode & 0o777).toString(8)} ${readdirSync(backupDir).join(',')}`, secretsEntries: listing }
  checks['备份文件只有属主能读（0600）；备份里密钥目录 0700、文件 0600，属主 eos（uid 10001）'] =
    (statSync(tgz).mode & 0o777) === 0o600 && listing.some(l => l.startsWith('drwx------ 10001/10001')) && listing.some(l => l.startsWith('-rw------- 10001/10001'))
  must(compose(NEW2, ['down', '-v']), 'down -v')
  must(compose(NEW2, ['create']), 'create')
  must(sh('docker', ['run', '--rm', '--volumes-from', containerId(NEW2), '-v', `${backupDir}:/backup`, 'ubuntu:24.04', 'tar', 'xzf', '/backup/eos-data-probe.tgz', '-C', '/data']), 'restore')
  must(compose(NEW2, ['start']), 'start restored')
  waitUp(NEW2)
  const restored = doctor(NEW2)
  report.restore = { layout: layout(NEW2), doctor: restored }
  checks['恢复到新卷后：权限不变、指纹不变、凭据读得出来'] =
    JSON.stringify(layout(NEW2).slice(1)) === JSON.stringify(['700 eos:eos directory /data/secrets', '600 eos:eos regular file /data/secrets/master-key']) &&
    fingerprintOf(restored.out.join('\n')) === fp &&
    restored.out.some(l => l.startsWith('✓ DeepSeek API key：来自凭据存储'))

  // 6. 后来又设了 EOS_MASTER_KEY：用它，不改文件；doctor 指出 deepseek 要重新录入、怎么换回去。
  const withEnv = { EOS_MASTER_KEY: randomBytes(32).toString('base64') }
  // deepseek 读不出来时平台不启动（容器会不断重启），所以用 run 起一个一次性的容器跑 doctor。
  const run = (args: string[], user: string[] = []) => compose(NEW2, ['run', '--rm', '--no-deps', ...user, 'eos', ...args], withEnv)
  const switchedRun = run(['eos', 'doctor'])
  const switched = { code: switchedRun.code, out: lines(switchedRun.out).filter(l => !l.startsWith(' Container')) }
  const switchedLayout = lines(run(['sh', '-c', STAT], ['-u', 'eos']).out).filter(l => !l.startsWith(' Container'))
  report.switchToEnv = { doctor: switched, layout: switchedLayout }
  checks['设了 EOS_MASTER_KEY 后：doctor 列出 deepseek 要重新录入，说去掉 EOS_MASTER_KEY 就能读回来；密钥文件还在'] =
    switched.out.some(l => /^⚠ 凭据：有 1 条凭据是用另一把密钥保存的/.test(l)) &&
    switched.out.some(l => /deepseek：保存它时平台用的是自己生成的密钥.*去掉 EOS_MASTER_KEY 后重启平台就能读回来/.test(l)) &&
    switchedLayout.slice(-2).join('|') === '700 eos:eos directory /data/secrets|600 eos:eos regular file /data/secrets/master-key'
  must(compose(NEW2, ['up', '-d', '--no-build', '--force-recreate']), 'up without env')
  waitUp(NEW2)
  const back = doctor(NEW2)
  report.switchBack = { doctor: back }
  checks['去掉 EOS_MASTER_KEY 后又能读出凭据'] = fingerprintOf(back.out.join('\n')) === fp && back.out.some(l => l.startsWith('✓ DeepSeek API key：来自凭据存储'))

  // 7. docs/deploy.md「把密钥和数据分开放」：把自动生成的密钥移到 EOS_MASTER_KEY（用同样的管道写进一个临时的 env 文件，值不经过终端），删掉文件。
  const envFile = join(backupDir, 'moved.env')
  must(
    sh('sh', ['-c', `docker compose -p ${PROJECT} ${files.join(' ')} exec -T -u eos eos cat /data/secrets/master-key | sed 's/^/EOS_MASTER_KEY=/' >> "$1"`, 'sh', envFile], {
      ...baseEnv,
      EOS_IMAGE: NEW2,
    }),
    'move key',
  )
  const moved = { EOS_MASTER_KEY: /^EOS_MASTER_KEY=(.*)$/m.exec(readFileSync(envFile, 'utf8'))?.[1] ?? '' }
  must(compose(NEW2, ['up', '-d', '--no-build', '--force-recreate'], moved), 'up moved')
  waitUp(NEW2, moved)
  const movedDoctor = doctor(NEW2, moved)
  must(exec(NEW2, ['-u', 'eos', 'eos', 'rm', '-r', '/data/secrets'], moved), 'rm secrets')
  must(compose(NEW2, ['up', '-d', '--no-build', '--force-recreate'], moved), 'up moved again')
  waitUp(NEW2, moved)
  const afterRemove = doctor(NEW2, moved)
  const secretsGone = lines(exec(NEW2, ['-u', 'eos', 'eos', 'sh', '-c', 'test -e /data/secrets && echo still-there || echo gone'], moved).out)
  report.moveToEnv = { doctor: movedDoctor, afterRemovingFile: afterRemove, secrets: secretsGone }
  const fromEnvSame = (d: { out: string[] }) =>
    d.out.some(l => l.startsWith('✓ 凭据主密钥：来自环境变量 EOS_MASTER_KEY')) &&
    fingerprintOf(d.out.join('\n')) === fp &&
    d.out.some(l => l.startsWith('✓ DeepSeek API key：来自凭据存储')) &&
    !d.out.some(l => l.startsWith('⚠ 凭据：'))
  checks['按部署文档把密钥移到 EOS_MASTER_KEY、删掉文件后：指纹不变、凭据读得出来、不再生成文件'] = fromEnvSame(movedDoctor) && fromEnvSame(afterRemove) && secretsGone.join() === 'gone'

  report.checks = checks
  report.allPassed = Object.values(checks).every(Boolean)
  writeFileSync(join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(checks, null, 2)}\nallPassed: ${String(report.allPassed)}\n`)
} finally {
  compose(NEW2, ['down', '-v'])
  rmSync(backupDir, { recursive: true, force: true })
}
