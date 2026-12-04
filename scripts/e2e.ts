// M1 端到端验证：用真实模型（执行器的默认模型）跑 feature 模板，验证 M1 的完成标准。
// 1. 在 .eos/e2e/repo 建一个示例仓库，通过 CLI 发起任务；
// 2. agent 提问时用 `eos answer`（另一个进程）回答；
// 3. 开发第一次完成后 SIGKILL 掉 runner，再用 `eos resume` 续跑；
// 4. 跑完后从存储里逐条检查，结果写到 .eos/e2e/report.json，完整输出在 .eos/e2e/run.log。
// 设置 EOS_E2E_REPO=https://github.com/<owner>/<repo> 时不建本地示例仓库，在这个远程仓库上跑（它要有同样的 package.json 和 src/math.js）：
// 先把 EOS_E2E_GIT_TOKEN 存进凭据存储（名字是主机名，需要 EOS_MASTER_KEY）。工作流用 feature-pr：feature 加一个交付节点，平台推送任务分支并开 PR。
// 卡点（路线图第 5 项）：feature 后面加两个卡点。sign-off 由评审角色的 agent 验收；accept 由人验收：
// 第一次停在卡点时 SIGKILL runner，续跑后确认不重复发起验收，再用 `eos send-back` 打回一次、改完回到卡点后 `eos accept` 通过。
// 跑完多核对任务记下了远程仓库、数据目录里找不到令牌、远程的任务分支和本地一致、开了 PR 且再开一次会复用同一个。
// EOS_E2E_EXECUTOR=claude-code 时三个角色都用 Claude Code 执行器（默认 dsh）；模型 key 换成那个执行器的（Anthropic API key）。
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { claudeCode, parseLog, sessionIdFor as claudeCodeSession } from '../src/executor/claude-code.ts'
import { dsh, parseSessionLog, sessionIdFor } from '../src/executor/dsh.ts'
import { BUILTIN_SERVICES } from '../src/models/services.ts'
import { filesByCall } from '../src/runner/git.ts'
import { describePosition } from '../src/engine/machine.ts'
import { keyOf } from '../src/runner/runner.ts'
import { parseMasterKey, takeMasterKey } from '../src/credentials/key.ts'
import { Credentials } from '../src/credentials/store.ts'
import { LOCAL_OWNER } from '../src/credentials/types.ts'
import { defaultForges, parseRemote } from '../src/forge/forges.ts'
import { Conventions } from '../src/conventions/conventions.ts'
import { Store } from '../src/store/store.ts'

const ROOT = join(import.meta.dirname, '..')
const E2E = join(ROOT, '.eos', 'e2e')
const REPO = join(E2E, 'repo')
const DATA = join(E2E, 'data')
const LOG = join(E2E, 'run.log')

const REQUEST = [
  '在 src/math.js 里实现并导出一个求和函数，接收一个数字数组，返回总和；空数组返回 0；数组里有非数字时抛出 TypeError。',
  '为它写 node:test 测试（放在 test/ 目录），`npm test` 必须通过。',
  '函数名还没定：规划阶段先用提问工具问我用 sum 还是 total。',
  '（E2E 验证要求：评审第一轮必须至少提出一条 major 意见，例如补充边界情况的测试，以验证对话循环。）',
].join('\n')

const EXECUTOR = process.env.EOS_E2E_EXECUTOR ?? 'dsh'
if (EXECUTOR !== 'dsh' && EXECUTOR !== 'claude-code') throw new Error(`EOS_E2E_EXECUTOR 只能是 dsh 或 claude-code（现在是 ${EXECUTOR}）`)
/** 执行器默认用的那家模型服务的 key：凭据名和环境变量名。 */
const serviceKey = (service: string): { credential: string; env: string } => {
  const s = BUILTIN_SERVICES.find(x => x.id === service)
  if (s === undefined) throw new Error(`没有模型服务 ${service}`)
  if (s.keyEnv === undefined) throw new Error(`模型服务 ${service} 没有声明 key 的环境变量`)
  return { credential: s.credential, env: s.keyEnv }
}
const DSH_KEY = serviceKey(dsh.defaultService)
const MODEL_KEY = serviceKey((EXECUTOR === 'dsh' ? dsh : claudeCode).defaultService)
// 设置了 EOS_E2E_STORE_KEY 时，模型 key 只放进凭据存储（用 EOS_MASTER_KEY 加密），平台进程的环境里没有那个执行器的 key 变量。
// 没有设置 key 时用占位值：这个环境里模型接口的 key 由代理注入。
const storeKey = process.env.EOS_E2E_STORE_KEY
// 平台启动前检查要默认执行器（dsh）的 key，即使所有角色都用别的执行器：也给它一个（这个环境里由代理注入）。
const env: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_USE_ENV_PROXY: '1',
  [DSH_KEY.env]: process.env[DSH_KEY.env] ?? 'proxy-injected',
  [MODEL_KEY.env]: process.env[MODEL_KEY.env] ?? 'proxy-injected',
}
delete env.EOS_E2E_EXECUTOR
delete env.EOS_E2E_STORE_KEY
if (storeKey !== undefined) delete env[MODEL_KEY.env]
const REMOTE = process.env.EOS_E2E_REPO
const GIT_TOKEN = process.env.EOS_E2E_GIT_TOKEN
const MASTER_KEY = process.env.EOS_MASTER_KEY
const record = (s: string) => {
  process.stdout.write(s)
  appendFileSync(LOG, s)
}

const setupRepo = () => {
  rmSync(E2E, { recursive: true, force: true })
  mkdirSync(join(REPO, 'src'), { recursive: true })
  writeFileSync(join(REPO, 'package.json'), JSON.stringify({ name: 'e2e-sample', type: 'module', scripts: { test: 'node --test' } }, null, 2))
  writeFileSync(join(REPO, 'src', 'math.js'), '// 数学工具函数\n')
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('-c', 'user.name=e2e', '-c', 'user.email=e2e@localhost', 'commit', '-q', '-m', 'init')
  if (storeKey !== undefined) {
    const master = parseMasterKey(process.env.EOS_MASTER_KEY)
    if (master.kind !== 'ok') throw new Error('EOS_E2E_STORE_KEY 需要同时设置有效的 EOS_MASTER_KEY')
    mkdirSync(DATA, { recursive: true })
    const c = new Credentials(join(DATA, 'eos.db'), master.key)
    const put = c.put(LOCAL_OWNER, MODEL_KEY.credential, 'api-key', storeKey)
    c.close()
    if (!put.ok) throw new Error(put.error)
  }
}

const cli = (args: string[]) => spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), ...args, '--data', DATA], { cwd: ROOT, env })

const cliSync = (...args: string[]) => execFileSync(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), ...args, '--data', DATA], { cwd: ROOT, env, encoding: 'utf8' })
const answer = (id: string, ...texts: string[]) => cliSync('answer', id, ...texts)

/** agent 一次问了几个问题时，eos status 列出的每个问题的选项（没有选项的是 undefined）；只有一个问题时返回 undefined */
const groupOptions = (id: string): (string[] | undefined)[] | undefined => {
  const out = cliSync('status', id)
  if (!/一共 \d+ 个问题/.test(out)) return undefined
  const items: (string[] | undefined)[] = []
  for (const line of out.split('\n')) {
    if (/^\d+\. /.test(line)) items.push(undefined)
    const opts = /^\s+选项：(.+)$/.exec(line)?.[1]
    if (opts !== undefined && items.length > 0) items[items.length - 1] = opts.split(' / ')
  }
  return items
}

/** 任务完成后提交的修正（路线图 5c）：交给开发，在原来的会话和 worktree 里补一段 README。 */
const CORRECTION = '补充：在仓库根目录的 README.md 里写一段 sum 函数的用法示例（中文说明，带代码块）。'

/** 人在卡点 accept 上的意见：第一次打回，之后通过。 */
const SEND_BACK = '请在 src/math.js 的 sum 上方补一段 JSDoc 注释，写明参数、返回值和会抛出的错误。'
/** 人验收的卡点上发生过什么：第几次停下、怎么处理的（杀进程、打回、通过）。 */
const gateLog: string[] = []

/**
 * 运行一个 CLI 进程，遇到提问就回答；killAfter 匹配到某一行时 SIGKILL。返回任务 id 与是否被杀。
 * 停在人验收的卡点上时：killAtGate 就 SIGKILL（验证重启后不重复发起），否则第一次打回、之后通过。
 */
const drive = (args: string[], opts: { killAfter?: RegExp; killAtGate?: boolean } = {}) =>
  new Promise<{ id: string; killed: boolean }>((resolve, reject) => {
    const child = cli(args)
    let id = args[0] === 'resume' ? args[1]! : ''
    let buffer = ''
    let killed = false
    const onLine = (line: string) => {
      const created = /^任务 (t\w+)：工作流/.exec(line)
      if (created) id = created[1]!
      if (line.startsWith('？ agent 提问')) {
        // 有选项就选第一个（原文照抄，执行器才会按"选中选项"回传），没有选项才回答 sum。
        // 一次问了几个问题时（eos status 列出一组）：每个问题一个回答，按顺序
        const group = groupOptions(id)
        const replies = group === undefined ? [/（选项：(.+)）$/.exec(line)?.[1]?.split(' / ')?.[0] ?? 'sum'] : group.map(o => o?.[0] ?? 'sum')
        const out = answer(id, ...replies)
        record(`[e2e] 用户回答${replies.map(r => `「${r}」`).join('')}：${out}`)
      }
      if (line.startsWith('待回答')) {
        const out = answer(id, '按评审意见改，保留 sum 这个名字')
        record(`[e2e] 用户回答对话尽头的问题：${out}`)
      }
      const gate = /^⏸ 等待验收（(\S+) 第 (\d+) 次）/.exec(line)
      if (gate !== null) {
        if (opts.killAtGate && !killed) {
          killed = true
          gateLog.push(`${gate[1]}#${gate[2]} SIGKILL`)
          record(`\n[e2e] 停在卡点 ${gate[1]} 第 ${gate[2]} 次，SIGKILL runner（pid ${child.pid}）\n\n`)
          child.kill('SIGKILL')
          return
        }
        const pass = gateLog.some(g => g.endsWith('send-back'))
        const out = pass ? cliSync('accept', id, '可以了') : cliSync('send-back', id, SEND_BACK)
        gateLog.push(`${gate[1]}#${gate[2]} ${pass ? 'accept' : 'send-back'}`)
        record(`[e2e] 卡点 ${gate[1]} 第 ${gate[2]} 次：${pass ? '通过' : '打回'}：${out}`)
      }
      if (!killed && opts.killAfter?.test(line)) {
        killed = true
        record(`\n[e2e] 匹配到「${line}」，SIGKILL runner（pid ${child.pid}）\n\n`)
        child.kill('SIGKILL')
      }
    }
    const take = (chunk: Buffer) => {
      record(chunk.toString())
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      lines.forEach(onLine)
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.on('error', reject)
    child.on('exit', () => resolve({ id, killed }))
  })

const remote = REMOTE === undefined ? undefined : parseRemote(defaultForges(), REMOTE)
if (REMOTE !== undefined && remote === undefined) throw new Error(`认不出 EOS_E2E_REPO：${REMOTE}`)
if (remote === undefined) setupRepo()
else {
  rmSync(E2E, { recursive: true, force: true })
  mkdirSync(DATA, { recursive: true })
  if (GIT_TOKEN !== undefined) {
    const key = takeMasterKey({ EOS_MASTER_KEY: MASTER_KEY })
    if (key.kind !== 'ok') throw new Error('EOS_E2E_GIT_TOKEN 需要有效的 EOS_MASTER_KEY')
    const c = new Credentials(join(DATA, 'eos.db'), key.key)
    const put = c.put(LOCAL_OWNER, remote.forge.credentialName(remote.repo), 'token', GIT_TOKEN)
    c.close()
    if (!put.ok) throw new Error(put.error)
  }
}
/** feature 加两个卡点（agent 签字、人验收）；远程仓库再加一个交付节点：平台推送任务分支并开 PR。 */
const WORKFLOW = remote === undefined ? 'feature-gate' : 'feature-pr'
{
  const feature = readFileSync(join(ROOT, 'src', 'workflow', 'templates', 'feature.yaml'), 'utf8')
  const gates = [
    '  - id: sign-off',
    '    kind: gate',
    '    with: build',
    '    by: agent',
    '    role: reviewer',
    '    maxRounds: 2',
    '    inputs: [plan]',
    '    task: 最后签字：确认实现满足方案的验收标准、测试覆盖了边界情况。',
    '  - id: accept',
    '    kind: gate',
    '    with: build',
    '    by: human',
    '    task: 人验收开发的改动。',
  ].join('\n')
  const deliver = '  - id: deliver\n    kind: dialog\n    with: build\n    task: 平台推送任务分支并开 PR。\n    maxRounds: 1\n    checks:\n      - { platform: pull-request }\n'
  // 不用默认执行器时，每个角色都写上 executor
  const roles = EXECUTOR === 'dsh' ? feature : feature.replace(/^ {2}(planner|developer|reviewer):\n/gm, `$&    executor: ${EXECUTOR}\n`)
  const content = `${roles.replace(/^name: feature$/m, `name: ${WORKFLOW}`).trimEnd()}\n${gates}\n${remote === undefined ? '' : deliver}`
  mkdirSync(DATA, { recursive: true })
  const seedStore = new Store(join(DATA, 'eos.db'))
  const conventions = new Conventions(seedStore)
  conventions.seed(Date.now())
  const saved = conventions.save({ kind: 'workflow', name: WORKFLOW, content, actor: 'e2e' }, Date.now())
  seedStore.close()
  if (!saved.ok) throw new Error(`保存 ${WORKFLOW} 失败：${JSON.stringify(saved)}`)
}
/**
 * 跑的是哪份代码：Eos 仓库的提交，以及没提交的改动（pr-checklist 用它们核对证据对得上 PR 的最终代码）。
 * 在开头记：git 出错（不是检出、所有者不同被 git 拒绝）时记成没有提交，不让整次 E2E（花了钱的模型调用）白跑。
 */
function codeState(): { commit?: string; uncommitted?: string[] } {
  try {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const uncommitted = git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all')
      .split('\0')
      .filter(Boolean)
      .map(l => l.slice(3))
    return { commit: git('rev-parse', 'HEAD').trim(), uncommitted }
  } catch {
    return {}
  }
}
const atStart = codeState()
writeFileSync(LOG, `# M1 E2E ${new Date().toISOString()}\n# 需求：\n${REQUEST}\n\n`)
const first = await drive(['run', '--repo', REMOTE ?? REPO, '--workflow', WORKFLOW, REQUEST], { killAfter: /^✓ \[build\] dev|^✓ \[build\] developer/ })
if (!first.killed) record('\n[e2e] 警告：没有在开发完成后杀掉进程\n')
const second = await drive(['resume', first.id], { killAtGate: true })
/** 停在人验收的卡点上、runner 被杀之后，存储里的任务（重启后读回的就是它）。 */
const atGate = (() => {
  const s = new Store(join(DATA, 'eos.db'))
  const t = s.get(first.id)!
  s.close()
  return { status: t.status, gate: t.gate, pending: t.pending?.purpose, calls: t.log.filter(e => e.type === 'call').length }
})()
record(`\n[e2e] 卡点上被杀后存储里的任务：${JSON.stringify(atGate)}\n`)
/** 命令行列出等验收的任务（runner 已被杀，任务停在卡点上）。 */
const gatesOut = cliSync('gates')
record(`[e2e] eos gates：\n${gatesOut}\n`)
if (!second.killed) record('\n[e2e] 警告：没有在卡点上杀掉进程\n')
await drive(['resume', first.id])
// 修正：任务完成后提交一条补充，交给开发；eos correct 在本进程里接着跑完。
const worktreeBefore = (() => {
  const s = new Store(join(DATA, 'eos.db'))
  const m = s.meta(first.id)
  const t = s.get(first.id)!
  s.close()
  return { worktree: m.worktree, branch: m.branch, session: t.sessions.build, status: t.status }
})()
record(`\n[e2e] 提交修正前：${JSON.stringify(worktreeBefore)}\n`)
await drive(['correct', first.id, '--node', 'build', CORRECTION])

const store = new Store(join(DATA, 'eos.db'))
const task = store.get(first.id)!
const calls = task.log.filter(e => e.type === 'call')
const ids = calls.map(c => c.call)
const meta = store.meta(first.id)
const testRun = (() => {
  try {
    return { ok: true, out: execFileSync('npm', ['test'], { cwd: meta.worktree, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).slice(-400) }
  } catch (e) {
    return { ok: false, out: String((e as { stdout?: string }).stdout ?? e).slice(-400) }
  }
})()
/** 远程仓库：任务记下了远程仓库，worktree 建在镜像上；数据目录里的任何文件都找不到令牌。 */
function remoteChecks(): Record<string, boolean> {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(join(d, e.name)) : e.isFile() ? [join(d, e.name)] : []))
  // 原始令牌，和它在认证头里的 base64 形式。
  const forms = GIT_TOKEN === undefined ? [] : [GIT_TOKEN, Buffer.from(`x-access-token:${GIT_TOKEN}`).toString('base64')]
  const leaked = files(DATA).filter(f => {
    const b = readFileSync(f)
    return forms.some(x => b.includes(x))
  })
  const localHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: meta.worktree, encoding: 'utf8' }).trim()
  const remoteHead = execFileSync('git', ['ls-remote', remote!.repo.cloneUrl, `refs/heads/${meta.branch}`], { encoding: 'utf8' })
    .split('\t')[0]!
    .trim()
  const pushResult = task.log
    .flatMap(e => (e.type === 'check' ? e.results : []))
    .filter(r => r.check.kind === 'platform')
    .at(-1)
  record(`\n[e2e] 本地任务分支 ${localHead}，远程 ${remoteHead}；推送检查：${pushResult?.detail ?? '（没有）'}\n`)
  const prLink = (pushResult?.links ?? []).find(l => l.kind === 'pull-request')
  // 再开一次（模拟重跑交付）和查这个分支打开的 PR：在走代理的子进程里调平台的同一个函数和 GitHub 的接口。
  const probe = `import { defaultForges, parseRemote } from ${JSON.stringify(join(ROOT, 'src', 'forge', 'forges.ts'))}
const { repo, forge } = parseRemote(defaultForges(), ${JSON.stringify(REMOTE)})
const again = await forge.openPullRequest(repo, process.env.EOS_PROBE_TOKEN || undefined, { head: ${JSON.stringify(meta.branch)}, base: ${JSON.stringify(meta.baseBranch ?? 'main')}, sha: ${JSON.stringify(localHead)}, title: 'e2e 重开', body: 'e2e' })
const list = await (await fetch(\`https://api.github.com/repos/\${repo.owner}/\${repo.name}/pulls?state=open&head=\${repo.owner}:${meta.branch}\`, { headers: { authorization: \`Bearer \${process.env.EOS_PROBE_TOKEN ?? ''}\`, 'user-agent': 'eos-e2e' } })).json()
process.stdout.write(JSON.stringify({ again, openCount: Array.isArray(list) ? list.length : -1 }))`
  let again: { reused: boolean; url: string } | undefined
  let openCount = -1
  try {
    const out = JSON.parse(
      execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', probe], {
        cwd: ROOT,
        env: { ...process.env, NODE_USE_ENV_PROXY: '1', EOS_PROBE_TOKEN: GIT_TOKEN ?? '' },
        encoding: 'utf8',
      }),
    ) as { again: { reused: boolean; url: string }; openCount: number }
    again = out.again
    openCount = out.openCount
  } catch (e) {
    // 报错里有子进程的命令行（探测代码本身），不带令牌；保险起见再抹一次。
    record(`\n[e2e] 再开一次 PR 失败：${GIT_TOKEN === undefined || GIT_TOKEN === '' ? (e as Error).message : (e as Error).message.split(GIT_TOKEN).join('***')}\n`)
  }
  record(`[e2e] PR：${prLink?.url ?? '（没有）'}；再开一次：${JSON.stringify(again)}；这个分支打开的 PR：${openCount} 个\n`)
  if (leaked.length > 0) record(`\n[e2e] 令牌出现在：${leaked.join('、')}\n`)
  return {
    任务记下了远程仓库: JSON.stringify(meta.remote) === JSON.stringify(remote!.repo),
    'worktree 建在平台数据目录里的镜像上': meta.repo.startsWith(join(DATA, 'repos')),
    '数据目录里找不到令牌和认证头（数据库、镜像、worktree、dsh 会话、日志）': GIT_TOKEN !== undefined && leaked.length === 0,
    远程的任务分支和本地任务分支是同一个提交: remoteHead === localHead && localHead !== '',
    推送检查通过并带着分支链接: pushResult?.passed === true && (pushResult.links ?? []).some(l => l.url === remote!.forge.branchUrl(remote!.repo, meta.branch)),
    '开了 PR，检查结果带着 PR 链接': prLink !== undefined && /\/pull\/\d+$/.test(prLink.url),
    '同一个分支再开一次：复用同一个 PR，GitHub 上这个分支打开的 PR 只有一个': again?.reused === true && again.url === prLink?.url && openCount === 1,
  }
}

/** 执行器的会话日志里，每个会话收到过哪些调用（按消息里的 nonce）、它的权限档位变化、主动提问了几次。 */
const sessionLog = (session: string) => (EXECUTOR === 'dsh' ? dshSessionLog(session) : claudeCodeSessionLog(session))
/** Claude Code：权限模式 default 是只读的角色（没有写文件的工具，Landlock 下写不了 worktree），acceptEdits 是可写的。 */
const claudeCodeSessionLog = (session: string) => {
  const sid = claudeCodeSession(keyOf(first.id, session))
  const projects = join(DATA, 'claude-code', 'sessions', sid, '.claude', 'projects')
  const dir = readdirSync(projects).find(d => existsSync(join(projects, d, `${sid}.jsonl`)))!
  const entries = parseLog(readFileSync(join(projects, dir, `${sid}.jsonl`), 'utf8'))
  const calls = entries
    .filter(e => e.type === 'user')
    .map(e => /eos:[^/]+\/(c\d+) -->/.exec(JSON.stringify(e.message?.content))?.[1])
    .filter(Boolean)
  const mode: Record<string, string> = { default: 'read-only', acceptEdits: 'workspace-write' }
  const presets = entries.flatMap(e => {
    const m = (e as { permissionMode?: string }).permissionMode
    return e.type === 'user' && m !== undefined ? [mode[m] ?? m] : []
  })
  const asks = entries.filter(e => e.type === 'assistant' && Array.isArray(e.message?.content) && e.message.content.some(b => b.type === 'tool_use' && b.name === 'AskUserQuestion')).length
  return { sid, calls, presets, asks }
}
const dshSessionLog = (session: string) => {
  const sid = sessionIdFor(keyOf(first.id, session))
  const root = join(DATA, 'dsh', 'sessions')
  const dir = readdirSync(root).find(d => existsSync(join(root, d, sid)))!
  const events = parseSessionLog(readFileSync(join(root, dir, sid, 'session.v4.jsonl.zstd'))) ?? []
  const calls = events
    .filter(e => e.type === 'user/message')
    .map(e => /eos:[^/]+\/(c\d+) -->/.exec(JSON.stringify(e.data))?.[1])
    .filter(Boolean)
  const presets = events.filter(e => e.type === 'permission/preset').map(e => e.data?.preset ?? e.data?.name)
  const asks = events.filter(e => e.type === 'tool/call' && e.data?.name === 'ask_user_question').length
  return { sid, calls, presets, asks }
}
const sessions = Object.fromEntries(['plan', 'build', 'review', 'sign-off'].map(s => [s, sessionLog(s)]))
const decisions = task.log.flatMap(e => (e.type === 'decision' ? [e] : []))
const gateNotes = task.log.flatMap(e => (e.type === 'note' && e.node === 'accept' && e.text.includes('次验收：等') ? [e.text] : []))
const firstDecision = task.log.findIndex(e => e.type === 'decision')
const correctionAt = task.log.findIndex(e => e.type === 'correction')
const correctCalls = calls.filter(c => c.purpose === 'correct')
const correctedFiles = (() => {
  try {
    const byCall = filesByCall(meta)
    return [...new Set(correctCalls.flatMap(c => byCall[c.call] ?? []))]
  } catch {
    return []
  }
})()
const devCalls = calls.filter(c => c.role === 'developer').map(c => c.call)
const checks = {
  任务完成: task.status === 'done',
  '评审至少打回一次，开发回应': calls.some(c => c.purpose === 'respond'),
  开发的每次调用都在同一个执行器会话里: devCalls.length >= 2 && devCalls.every(c => sessions.build!.calls.includes(c)),
  '规划和评审是只读档位，开发是 workspace-write':
    sessions.plan!.presets.at(-1) === 'read-only' && sessions.review!.presets.at(-1) === 'read-only' && sessions.build!.presets.at(-1) === 'workspace-write',
  'agent 主动提问并收到回答': task.log.some(e => e.type === 'question' && e.question.source === 'agent') && task.log.some(e => e.type === 'answer'),
  // 假模型一次问两个问题（真实模型通常只问一个，这一项对它不检查什么）：每个问题都有自己的回答
  '一组提问（如果有）按问题逐个回答': task.log.every(
    e => e.type !== 'question' || (e.question.items?.length ?? 0) < 2 || task.log.some(a => a.type === 'answer' && a.questionId === e.question.id && a.answers?.length === e.question.items!.length),
  ),
  '杀进程后续跑：没有重复记录同一个调用': new Set(ids).size === ids.length,
  // 任务详情页显示「由 <执行器> · <模型> 运行」。执行器包括杀进程后从会话日志找回的那次；模型取决于会话日志里有没有记，只要求每个角色至少有一次
  每次调用都记下执行器和模型: calls.every(c => c.executor === EXECUTOR) && [...new Set(calls.map(c => c.role))].every(r => calls.some(c => c.role === r && c.model !== undefined)),
  '耗时和 token 都有记录': calls.every(c => c.ms > 0 && c.usage.input + c.usage.cacheRead > 0),
  'worktree 里 npm test 通过': testRun.ok,
  'agent 验收（sign-off）：结论按评审格式解析，最后一次通过，会话是只读档位':
    decisions.some(d => d.node === 'sign-off' && d.by === 'reviewer' && d.pass) && sessions['sign-off']!.presets.at(-1) === 'read-only',
  '停在人验收的卡点上：状态是等待验收，不挂任何工作': atGate.status === 'waiting_accept' && atGate.gate?.node === 'accept' && atGate.pending === undefined,
  '卡点上杀进程后续跑：同一次验收只发起一次（第 1、2 次各一条）': JSON.stringify(gateNotes.map(n => /第 (\d+) 次/.exec(n)?.[1])) === '["1","2"]',
  命令行列出等验收的任务: gatesOut.includes(first.id) && gatesOut.includes('等待验收'),
  '人打回一次（带意见）、改完回到卡点后通过': JSON.stringify(decisions.filter(d => d.node === 'accept').map(d => [d.round, d.pass, d.comment === SEND_BACK])) === '[[1,false,true],[2,true,false]]',
  打回后交回开发原来的会话修改: calls.some(c => c.purpose === 'amend' && c.node === 'accept' && c.role === 'developer' && sessions.build!.calls.includes(c.call)),
  '修正：交给开发原来的会话（同一个执行器会话），在同一个 worktree 和分支上':
    correctCalls.length >= 1 &&
    correctCalls.every(c => c.node === 'build' && sessions.build!.calls.includes(c.call)) &&
    task.sessions.build === worktreeBefore.session &&
    meta.worktree === worktreeBefore.worktree &&
    meta.branch === worktreeBefore.branch,
  '修正之后只重跑程序检查：没有再请评审或验收，没有重跑别的节点': correctionAt >= 0 && !task.log.slice(correctionAt).some(e => (e.type === 'call' && e.purpose !== 'correct') || e.type === 'decision'),
  '修正完成，任务回到完成；能看出是第几次修正、改了哪些文件':
    worktreeBefore.status === 'done' &&
    task.log.some(e => e.type === 'note' && e.text === '第 1 次修正完成') &&
    describePosition(task) === '已完成（修正过 1 次）' &&
    correctedFiles.includes('README.md'),
  '卡点打回之后没有再请评审 agent': !task.log.slice(firstDecision).some(e => e.type === 'call' && e.purpose === 'critique'),
  ...(remote === undefined ? {} : remoteChecks()),
}
const resent = store.events(first.id).filter(e => e.event.kind === 'replied' && !e.accepted).length
const atEnd = codeState()
const result = {
  // 跑的是哪份代码（开头记下的）；结束时提交变了（跑的过程中有人提交）时另记 commitAtEnd，pr-checklist 会当成对不上
  ...atStart,
  ...(atEnd.commit !== atStart.commit ? { commitAtEnd: atEnd.commit } : {}),
  executor: EXECUTOR,
  task: first.id,
  killed: first.killed,
  killedAtGate: second.killed,
  gateLog,
  atGate,
  correction: { before: worktreeBefore, calls: correctCalls.map(c => c.call), files: correctedFiles },
  checks,
  sessions,
  rejectedReplies: resent,
  calls: calls.map(c => `${c.call} ${c.purpose}@${c.node}${c.round ? `#${c.round}` : ''} ${c.ms}ms`),
  commits: execFileSync('git', ['log', '--oneline', `${meta.baseSha}..HEAD`], { cwd: meta.worktree, encoding: 'utf8' }),
  npmTest: testRun.out,
}
writeFileSync(join(E2E, 'report.json'), JSON.stringify(result, null, 2))
record(`\n[e2e] 结果：\n${JSON.stringify(result, null, 2)}\n`)
process.exit(Object.values(checks).every(Boolean) ? 0 : 1)
