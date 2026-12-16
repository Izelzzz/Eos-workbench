// 压力数据：专门用来把排版挤坏的数据目录，所有页面的浏览器核对共用。不调用模型：直接往存储里写事件，走的是真实的引擎。
// 内容：
// - 超长的中文标题、需求、理由、提问（几百字，夹着不能断行的长英文路径）；
// - 很多条：36 个任务（提问、等验收、进行中）、16 条待批的改进提案、36 个对话；
// - 一个带很多卡片的长对话（clong：20 轮、8 条约定提议、4 条任务提议）；
// - 另一份空的数据目录（空状态）。
// 用法：
//   import { serveStress } from './stress-fixture.ts'；const { base, close } = await serveStress(dir, { empty: false })
//   node --import tsx scripts/stress-fixture.ts <数据目录> [--empty] [--serve <端口>]（先 npm run build:web）
// 时间固定在 2026-11-28 中午前后，和别的核对脚本固定的时钟对得上。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ChatStore } from '../src/chat/store.ts'
import { parseMasterKey, type MasterKey } from '../src/credentials/key.ts'
import { Credentials } from '../src/credentials/store.ts'
import { LOCAL_OWNER } from '../src/credentials/types.ts'
import { EXECUTORS } from '../src/executor/registry.ts'
import { addService, chooseFor } from '../src/models/choice.ts'
import { customCredential, ModelSettingsStore } from '../src/models/settings.ts'
import { settingsApi } from '../src/web/settings.ts'
import { Supervisor } from '../src/runner/supervisor.ts'
import { Store } from '../src/store/store.ts'
import { WebChats } from '../src/web/chat.ts'
import { createWebServer } from '../src/web/server.ts'
import { FakeExecutor } from '../tests/fake-executor.ts'
import { PASS, workflow } from '../tests/helpers.ts'

export const NOON = Date.parse('2026-11-28T12:00:00Z')
const MARKER = '.stress-fixture'
const min = (m: number) => NOON - m * 60_000
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

/** 不能断行的长英文路径：中文可以在任意字之间断，这种路径不行，最容易把容器撑破 */
export const PATH = '/data/mirrors/very-long-organization-name/an-extremely-long-repository-name-for-stress-testing/src/components/ExtremelyLongComponentNameWithoutAnyBreaks.tsx'
const SENTENCE = '最近几个任务在评审阶段才发现没有补测试，评审来回了两三轮才通过，建议在开发阶段的检查里加上测试文件和改动文件的对应关系'
/** 第 n 条的超长标题（第一行）：一百多字，带长路径 */
export const longTitle = (n: number) => `第 ${n} 条：${SENTENCE}，涉及 ${PATH}，没有对应测试时直接打回给开发阶段补齐（${n}）`
/** 几百字的正文：标题、几段说明、长路径 */
const longBody = (n: number) => `${longTitle(n)}\n${SENTENCE}。${SENTENCE}。\n相关文件：${PATH}\n${SENTENCE}，${SENTENCE}。`

/** 建一份压力数据（empty：空的数据目录，只有平台自带的约定） */
export const buildStress = (dir: string, { empty = false }: { empty?: boolean } = {}) => {
  // 只清空自己建的目录（有标记文件），或者空目录、不存在的目录：防止传错路径删掉真的数据目录
  if (existsSync(dir) && readdirSync(dir).length > 0 && !existsSync(join(dir, MARKER))) throw new Error(`${dir} 不是空目录，也不是这个脚本建的，不动它`)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, MARKER), '')
  const store = new Store(join(dir, 'eos.db'))
  const chats = new ChatStore(store.db)
  // 建 Supervisor 时写入平台自带的约定（工作流 standard 等）；runner 永远不回复，任务停在摆好的位置
  const executor = new FakeExecutor(() => new Promise<string>(() => {}))
  const supervisor = new Supervisor({ store, executor, dataDir: dir, pollMs: 1000 })
  if (empty) return { store, chats, supervisor, executor }

  const repo = join(dir, 'mirrors', 'an-extremely-long-repository-name-for-stress-testing')
  mkdirSync(repo, { recursive: true })
  const git = (cwd: string, ...a: string[]) =>
    execFileSync('git', ['-c', 'user.name=eos', '-c', 'user.email=eos@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, encoding: 'utf8' }).trim()
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'README.md'), '# stress\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  const baseSha = git(repo, 'rev-parse', 'HEAD')
  const metaOf = (id: string) => {
    const worktree = join(dir, 'worktrees', id)
    git(repo, 'worktree', 'add', '-q', '-b', `eos/${id}`, worktree)
    return { repo, worktree, branch: `eos/${id}`, baseSha }
  }
  // 工作流的名字用合法的最长长度（32 个字符，src/workflow/agent.ts）：任务列表的「工作流」一列不能把需求挤掉
  const LONG_WORKFLOW = 'release-and-security-scanning-v2'
  const plain = { ...workflow({ maxRounds: 2, escalate: false }), name: LONG_WORKFLOW }
  const gated = { ...workflow({ maxRounds: 2, escalate: false, gate: 'human' }), name: LONG_WORKFLOW }
  const reply = (id: string, i: number, text: string, at: number) => {
    const r = store.dispatch(id, { kind: 'replied', call: `c${i}` as never, sessionId: 's', text, usage: zero, ms: 1 }, at, 'executor')
    if (!r.accepted) throw new Error(`${id} 的第 ${i} 个回复没被接受`)
  }

  // 36 个任务：每三个一组，分别停在 agent 提问、等人验收、进行中
  for (let n = 1; n <= 36; n++) {
    // 和真的任务号一样长：t 加 12 位时间、3 位随机（src/runner/supervisor.ts 的 newId）
    const id = `t2611281200${String(n).padStart(2, '0')}s${String(n).padStart(2, '0')}`
    const at = min(n * 37)
    const kind = n % 3
    store.create({ id, request: longBody(n), workflow: kind === 2 ? gated : plain, workflowSource: 'y', meta: metaOf(id) }, at)
    if (kind === 1) {
      reply(id, 1, `方案：${SENTENCE}`, at + 60_000)
      store.dispatch(
        id,
        { kind: 'asked', call: 'c2' as never, question: { id: 'q1', text: `${longTitle(n)}？\n${SENTENCE}`, options: [`${SENTENCE}（选项一）`, `改 ${PATH}`, '不改'] } },
        at + 120_000,
        'executor',
      )
    } else if (kind === 2) {
      const wt = join(dir, 'worktrees', id)
      writeFileSync(join(wt, 'ExtremelyLongComponentNameWithoutAnyBreaks.tsx'), `export const x = ${n}\n`)
      git(wt, 'add', '.')
      git(wt, 'commit', '-q', '-m', 'eos: build produce (c2)')
      ;[`方案：${SENTENCE}`, `实现了：${SENTENCE}，改了 ${PATH}`, PASS].forEach((text, i) => reply(id, i + 1, text, at + (i + 1) * 60_000))
    } else reply(id, 1, `方案：${SENTENCE}`, at + 60_000)
  }

  // 16 条待批的改进提案：理由几百字；双数的提案要改的约定名字很长（列表里「要改的约定」一列不能挤掉理由）
  for (let n = 1; n <= 16; n++)
    store.addProposal(
      {
        target: { kind: 'workflow', name: n % 2 === 0 ? 'an-extremely-long-workflow-name-for-release-and-security-scanning' : 'standard' },
        baseVersion: 1,
        content: 'name: standard',
        rationale: longBody(n),
        evidence: [`t2611281200${String(n).padStart(2, '0')}s${String(n).padStart(2, '0')}:1`],
        scope: { workflow: 'standard', tasks: [`t2611281200${String(n).padStart(2, '0')}s${String(n).padStart(2, '0')}`] },
        actor: 'cli',
      } as never,
      min(60 * 20 + n),
    )

  // 36 个对话：标题很长
  const say = (id: string, user: string, reply: string, at: number) => {
    const seq = chats.append(id, { at, role: 'user', text: user, actor: 'web' })
    chats.append(id, { at: at + 30_000, role: 'assistant', text: reply, call: { usage: zero, ms: 1200, reads: [{ tool: 'list_repos', args: '{}', isError: false }] } })
    return `chat/${id}/${seq}`
  }
  for (let n = 1; n <= 36; n++) {
    const id = `cs${String(n).padStart(2, '0')}`
    chats.create({ id, firstMessage: longTitle(n), actor: 'web' }, min(n * 53))
    say(id, longTitle(n), `${SENTENCE}。${PATH}`, min(n * 53))
  }
  // 带很多卡片的长对话：20 轮，后面 8 条约定提议、4 条任务提议
  // 对话的 id 要是 c 开头的小写字母和数字（网页的地址只认这种）
  const LONG = 'clong'
  chats.create({ id: LONG, firstMessage: longTitle(0), actor: 'web' }, min(3))
  for (let k = 20; k > 0; k--) say(LONG, `${longTitle(k)}？`, longBody(k), min(3) - k * 20_000)
  const call = say(LONG, longTitle(99), `下面是 12 处提议。${SENTENCE}`, min(3))
  const standard = store.convention('workflow', 'standard')!
  for (let n = 1; n <= 8; n++)
    chats.addProposal(
      {
        chatId: LONG,
        call,
        kind: 'workflow',
        name: 'standard',
        baseVersion: standard.version,
        content: standard.content.replaceAll('timeoutSec: 600', `timeoutSec: ${60 + n}`).replace('task: 为下面的需求写规格', `task: ${SENTENCE}，先读 ${PATH}，再为下面的需求写规格`),
        rationale: longBody(n),
        permissions: [],
      },
      min(3) + 10_000 + n,
    )
  for (let n = 1; n <= 4; n++) chats.addTaskProposal({ chatId: LONG, call, title: longTitle(n), input: { repo, workflow: 'standard', request: longBody(n) } }, min(3) + 20_000 + n)
  return { store, chats, supervisor, executor }
}

/** 建好数据并起网页服务（web/dist，先 npm run build:web）：runner 永远不回复，任务停在摆好的位置 */
export const serveStress = async (dir: string, options: { empty?: boolean; port?: number } = {}) => {
  const { store, supervisor, executor } = buildStress(dir, options)
  // 压力数据用一把固定的主密钥：设置页要显示「已保存」的 key
  const credentials = new Credentials(join(dir, 'eos.db'), (parseMasterKey(Buffer.alloc(32, 3).toString('base64')) as { key: MasterKey }).key)
  const settings = new ModelSettingsStore(join(dir, 'eos.db'))
  const executors = EXECUTORS.map(k => ({ name: k.name, api: k.api, defaultService: k.defaultService, defaultModel: k.defaultModel }))
  if (!options.empty) {
    // 设置页的压力数据：十几家名字和地址都很长的模型服务，一个执行器选了其中一家、默认模型名很长
    credentials.put(LOCAL_OWNER, 'deepseek', 'api-key', 'sk-stress-0000000000000000')
    for (let i = 0; i < 14; i++) {
      const id = `custom-${String(i).padStart(8, '0')}`
      settings.update(s =>
        addService(s, {
          id,
          name: `团队网关${i}号（上海机房备用线路很长的名字）`.slice(0, 40),
          api: i % 2 === 0 ? 'deepseek' : 'anthropic',
          baseUrl: `https://gateway-${i}.models.internal.example.com/very/long/path/segment/anthropic`,
        }),
      )
      if (i % 3 === 0) credentials.put(LOCAL_OWNER, customCredential(id), 'api-key', `sk-stress-custom-${i}-000000000000`)
    }
    // Git 令牌：十几个主机名很长的令牌
    for (let i = 0; i < 12; i++) credentials.put(LOCAL_OWNER, `git-${i}.very-long-internal-hostname-for-stress.example.com:8443`.slice(0, 64), 'token', `ghp_stress_${i}_00000000000000`)
    // 代码托管：注册过 App（名字很长）、有人授权（登录名很长）
    credentials.put(
      LOCAL_OWNER,
      'github-app.github.com',
      'github-app',
      JSON.stringify({
        appId: 1,
        privateKey: '-----BEGIN RSA PRIVATE KEY-----\nstress\n-----END RSA PRIVATE KEY-----',
        slug: 'eos-team-stress-app-with-a-very-long-name',
        clientId: 'Iv1.stress',
        clientSecret: 'stress-secret',
        // 指定了端口（本地起来给人看）时登记成实际打开的地址，「代码托管」能正常授权；
        // 没指定（布局扫描用随机端口）时地址对不上，页面会显示不能授权的长提示，顺便测换行
        userCallbackUrl: options.port === undefined ? 'http://127.0.0.1/api/forge-apps/user-callback' : `http://127.0.0.1:${options.port}/api/forge-apps/user-callback`,
      }),
    )
    credentials.put(LOCAL_OWNER, 'github-user.github.com', 'github-user', JSON.stringify({ login: 'a-very-long-github-login-name-stress', accessToken: 'stress-token', clientId: 'Iv1.stress' }))
    const anthropicExec = executors.find(e => e.api === 'anthropic')
    if (anthropicExec !== undefined)
      settings.update(s => chooseFor(s, anthropicExec.name, { service: 'custom-00000001', model: 'a-very-long-model-name-for-stress-testing-2026-12-01-preview' }, executors))
  }
  // 执行器的自检：和真实的检查项同样的写法（程序和版本、沙箱）。沙箱一项照真实的文字写，本来就长，顺便测换行；
  // 空数据时沙箱用不了，带上怎么修
  const install = (name: string) => (name === 'dsh' ? { name: 'dsh', detail: '0.2.2-rc.5' } : { name: 'Claude Code', detail: 'Claude Agent SDK 0.3.331' })
  const sandbox = (name: string) =>
    options.empty
      ? {
          name: '沙箱',
          status: 'warn' as const,
          detail: 'bwrap 和 Landlock 都用不了：dsh 会拒绝执行命令，任务跑不起来',
          fix: '安装 bubblewrap 并允许非特权 user namespace，或使用启用了 Landlock 的内核（Linux 5.13 以上，LSM 列表里有 landlock）',
        }
      : {
          name: '沙箱',
          status: 'ok' as const,
          detail:
            name === 'dsh'
              ? 'bwrap：agent 只能写自己的 worktree，在单独的进程号空间里；能写的 agent 有私有的 /tmp，只读的 agent 看到的是共用的 /tmp'
              : 'Landlock：Claude Code 只能写自己的会话目录和 /tmp，可写的角色还能写自己的 worktree',
        }
  const settingsHandle = settingsApi({
    credentials,
    settings,
    executors,
    health: () =>
      executors.map(e => ({
        name: e.name,
        health: {
          items: [{ ...install(e.name), status: 'ok' as const }, sandbox(e.name)],
          sandboxed: true,
        },
      })),
    envKeys: new Map(),
    env: {},
    conventions: supervisor.conventions,
    fetch: (async () => Response.json({ data: [] })) as never,
  })
  const chat = new WebChats({
    store,
    conventions: supervisor.conventions,
    executor,
    dataDir: dir,
    redact: s => s,
    changes: () => ({ base: 'b', head: 'h', files: [], omitted: 0 }),
    now: () => NOON,
    createTask: input => supervisor.create(input),
    startTask: () => ({ ok: false, error: '不运行' }),
  })
  const server = createWebServer({ store, supervisor, replay: { traceOf: async () => [] }, staticDir: join(import.meta.dirname, '..', 'web', 'dist'), credentials, chat, settings: settingsHandle })
  await new Promise<void>(r => server.listen(options.port ?? 0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    base,
    close: () => {
      server.close()
      credentials.close()
      settings.close()
    },
  }
}

// 直接运行这个文件时（不是被别的脚本 import）
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [arg, ...rest] = process.argv.slice(2)
  if (arg === undefined) throw new Error('用法：stress-fixture.ts <数据目录> [--empty] [--serve <端口>]')
  // 转成绝对路径：worktree 里的文件按这个路径写，相对路径会对不上
  const dir = resolve(arg)
  const empty = rest.includes('--empty')
  const at = rest.indexOf('--serve')
  if (at >= 0) {
    const { base } = await serveStress(dir, { empty, port: Number(rest[at + 1] ?? 43950) })
    console.log(base)
  } else {
    buildStress(dir, { empty }).store.close()
    console.log(`数据目录：${dir}`)
  }
}
