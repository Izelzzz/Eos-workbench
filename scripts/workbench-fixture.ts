// 工作台截图和浏览器核对用的数据目录：几个停在不同位置的任务（agent 提问、等人验收、进行中）和一条待批的提案。
// 不调用模型：直接往存储里写事件，走的是真实的引擎。
// 用法：node --import tsx scripts/workbench-fixture.ts <数据目录> [--serve <端口>]
// --serve：建好后用这份数据起网页服务（web/dist，先 npm run build:web）。不用 eos web：它启动时会续跑没跑完的任务，
// 没有模型时任务会失败，截图就不是这里摆好的样子了。这里的 runner 永远不回复，任务停在摆好的位置。
// 时间是固定的（2026-11-28 中午前后），和 scripts/web-pixels.ts 固定的时钟对得上。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Credentials } from '../src/credentials/store.ts'
import { Supervisor } from '../src/runner/supervisor.ts'
import { signalsOf } from '../src/engine/evidence.ts'
import { Store } from '../src/store/store.ts'
import { createWebServer } from '../src/web/server.ts'
import { FakeExecutor } from '../tests/fake-executor.ts'
import { CHANGES, PASS, workflow } from '../tests/helpers.ts'

const MARKER = '.workbench-fixture'
const [arg, flag, portArg] = process.argv.slice(2)
if (arg === undefined) throw new Error('用法：workbench-fixture.ts <数据目录> [--serve <端口>]')
// 转成绝对路径：git worktree 在仓库目录里运行，相对路径会被当成相对于仓库，建错位置
const dir = resolve(arg)
// 只清空自己建的目录（有标记文件），或者空目录、不存在的目录：防止传错路径删掉真的数据目录
if (existsSync(dir) && readdirSync(dir).length > 0 && !existsSync(join(dir, MARKER))) throw new Error(`${dir} 不是空目录，也不是这个脚本建的，不动它`)
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, MARKER), '')
const store = new Store(join(dir, 'eos.db'))
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const NOON = Date.parse('2026-11-28T12:00:00Z')
const min = (m: number) => NOON - m * 60_000
// 真的 git 仓库和每个任务的 worktree：任务详情的「改动」要读 git
const repo = join(dir, 'mirrors', 'eos-workbench')
mkdirSync(repo, { recursive: true })
const git = (cwd: string, ...a: string[]) =>
  execFileSync('git', ['-c', 'user.name=eos', '-c', 'user.email=eos@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd, encoding: 'utf8' }).trim()
git(repo, 'init', '-q', '-b', 'main')
writeFileSync(join(repo, 'README.md'), '# eos-workbench\n')
git(repo, 'add', '.')
git(repo, 'commit', '-q', '-m', 'init')
const baseSha = git(repo, 'rev-parse', 'HEAD')
const metaOf = (id: string) => {
  const worktree = join(dir, 'worktrees', id)
  git(repo, 'worktree', 'add', '-q', '-b', `eos/${id}`, worktree)
  return { repo, worktree, branch: `eos/${id}`, baseSha }
}
const plain = workflow({ maxRounds: 2, escalate: false })
const gated = workflow({ maxRounds: 2, escalate: false, gate: 'human' })

/** 建一个任务，按顺序回复前几个调用 */
const task = (id: string, request: string, wf: typeof plain, replies: string[], at: number) => {
  store.create({ id, request, workflow: wf, workflowSource: 'y', meta: metaOf(id) }, at)
  replies.forEach((text, i) => {
    const r = store.dispatch(id, { kind: 'replied', call: `c${i + 1}` as never, sessionId: 's', text, usage: zero, ms: 1 }, at + (i + 1) * 60_000, 'executor')
    if (!r.accepted) throw new Error(`${id} 的第 ${i + 1} 个回复没被接受`)
  })
}

task('t-0147', '导出任务列表为 CSV\n任务列表加一个导出 CSV 的按钮。', plain, ['方案'], min(16))
store.dispatch(
  't-0147',
  { kind: 'asked', call: 'c2' as never, question: { id: 'q1', text: '导出时要不要包含已中止的任务？', options: ['包含，并加一列「状态」', '不包含', '导出时让人选'] } },
  min(12),
  'executor',
)
{
  // 等验收的任务在分支上有改动：卡片上显示「N 个文件，+a −d」
  const wt = join(dir, 'worktrees', 't-0142')
  store.create({ id: 't-0142', request: '任务列表支持按状态筛选', workflow: gated, workflowSource: 'y', meta: metaOf('t-0142') }, min(70))
  writeFileSync(join(wt, 'filter.js'), 'export const byStatus = (rows, s) => rows.filter(r => r.status === s)\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'eos: build produce (c2)')
  ;['方案', '实现了按状态筛选，筛选条件还没保存到地址里。', PASS].forEach((text, i) => {
    const r = store.dispatch('t-0142', { kind: 'replied', call: `c${i + 1}` as never, sessionId: 's', text, usage: zero, ms: 1 }, min(70) + (i + 1) * 60_000, 'executor')
    if (!r.accepted) throw new Error(`t-0142 的第 ${i + 1} 个回复没被接受`)
  })
}
task('t-0145', '统计页增加按仓库筛选', plain, ['方案', '实现'], min(30))
// 这个任务在分支上有一个提交，详情的「改动」里能看到
{
  const wt = join(dir, 'worktrees', 't-0145')
  writeFileSync(join(wt, 'insights.js'), 'export const byRepo = rows => Object.groupBy(rows, r => r.repo)\n')
  git(wt, 'add', '.')
  git(wt, 'commit', '-q', '-m', 'eos: build produce (c2)')
}
task('t-0146', '修复凭据页在窄屏下溢出', plain, ['方案'], min(20))
// agent 一次问了两个问题（一组）：一个直接写，一个有选项和选项的说明
store.dispatch(
  't-0146',
  {
    kind: 'asked',
    call: 'c2' as never,
    question: {
      id: 'q1',
      text: '1. 【表格】窄屏下表格要横向滚动，还是把列折成两行？\n2. 【按钮】每行的操作按钮放在哪？',
      items: [
        { header: '表格', text: '窄屏下表格要横向滚动，还是把列折成两行？' },
        {
          header: '按钮',
          text: '每行的操作按钮放在哪？',
          options: [
            { label: '行尾', description: '和宽屏一样' },
            { label: '收进菜单', description: '每行一个「更多」按钮' },
          ],
        },
      ],
    },
  },
  min(8),
  'executor',
)
task('t-0144', 'doctor 的输出支持 JSON', gated, ['方案', '实现'], min(40))
task('t-0148', '凭据页支持批量删除', plain, [], min(3))
// 评审轮数用完、要人指示（流程的提问，不是 agent 的）：回答后要有程序接着跑，工作台会自动让它继续
task('t-0149', '任务日志下载改成流式', workflow({ maxRounds: 1, escalate: false }), ['方案', '实现', CHANGES], min(200))
store.addProposal(
  {
    target: { kind: 'workflow', name: 'standard' },
    baseVersion: 12,
    content: 'name: standard',
    // 第一行故意写得很长（代理人写的理由常常是一整段）：它是这条提案的标题，工作台的下拉和菜单要放得下
    rationale:
      '开发阶段增加「改动要有对应测试」：最近四个任务在评审阶段才发现没有补测试，评审来回了两三轮才通过，建议在开发阶段的检查里加上测试文件和改动文件的对应关系，没有对应测试时直接打回给开发阶段补齐\n最近 4 个任务在评审时才发现没有补测试。',
    // 一条找不到的证据（任务不在了），一条真的证据：t-0149 评审没通过（带节点 review，改进详情里点它跳到任务详情的这个节点）
    evidence: ['t-0140:3', signalsOf(store.get('t-0149')!).find(s => s.kind === 'review_changes')!.id],
    scope: { workflow: 'standard', tasks: ['t-0140', 't-0149'] },
    actor: 'cli',
  } as never,
  min(60 * 20),
)
console.log(`数据目录：${dir}`)
if (flag === '--serve') {
  const credentials = new Credentials(join(dir, 'eos.db'), undefined)
  const supervisor = new Supervisor({ store, executor: new FakeExecutor(() => new Promise<string>(() => {})), dataDir: dir, pollMs: 1000 })
  const server = createWebServer({ store, supervisor, replay: { traceOf: async () => [] }, staticDir: join(import.meta.dirname, '..', 'web', 'dist'), credentials })
  server.listen(Number(portArg ?? 43940), '127.0.0.1', () => console.log(`http://127.0.0.1:${portArg ?? 43940}`))
} else store.close()
