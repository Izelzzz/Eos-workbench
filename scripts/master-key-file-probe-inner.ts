// 在容器里以平台的身份（eos，带 SETUID、SETGID、KILL，和 deploy/eos 启动平台时一样）运行：
// 用平台真正的切换方式，让检查命令（runChecks，eos-check）、沙箱外的 eos-agent（dsh 启动的 MCP 服务就是这样）、
// Landlock 里的 eos-agent（agent）各读一次自动生成的密钥文件。对照：平台自己读。
// 只记能不能读到和报错，不输出文件内容：读成功时只打印 READ_OK。结果输出一行 JSON。
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { keyFilePath } from '../src/credentials/key-file.ts'
import { confined } from '../src/executor/landlock.ts'
import { AGENT_USER_ENV, resolveCheckUser } from '../src/runner/check-user.ts'
import { runChecks } from '../src/runner/checks.ts'

const data = process.env.EOS_HOME ?? '/data'
const file = keyFilePath(data)
const dir = join(data, 'secrets')
// 读文件、列目录，只说成没成。
const READ = ['sh', '-c', 'id; cat "$1" > /dev/null && echo READ_OK; ls "$2" > /dev/null && echo LIST_OK; exit 1', 'sh', file, dir]
// 最后 exit 1：检查命令通过时 runChecks 不带输出，失败时才把输出带回来。

const checkUser = resolveCheckUser(process.env)
const agentUser = resolveCheckUser(process.env, undefined, AGENT_USER_ENV)
if (checkUser.kind !== 'ok' || agentUser.kind !== 'ok') throw new Error('容器里应该设置了 EOS_CHECK_USER 和 EOS_AGENT_USER')
const agent = agentUser.user

const run = (argv: string[]) => {
  const r = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8' })
  return { code: r.status, out: `${r.stdout}${r.stderr}`.trim().split('\n') }
}
const asAgent = (argv: string[]) => ['setpriv', `--reuid=${agent.name}`, `--regid=${agent.gid}`, '--init-groups', '--inh-caps=-all', '--ambient-caps=-all', '--', ...argv]

const worktree = join(data, 'worktrees', 'master-key-probe')
mkdirSync(worktree, { recursive: true })
const [check] = await runChecks(worktree, [{ kind: 'run', run: READ, timeoutSec: 30 }], process.env, undefined, undefined, checkUser.user)

const report = {
  platform: run(READ),
  checkCommand: { passed: check?.passed, detail: (check?.detail ?? '').trim().split('\n') },
  agentOutsideSandbox: run(asAgent(READ)),
  // /dev/null 要能写：READ 把输出丢到那里；不放行的话命令在重定向时就失败，根本没去读文件。
  agentInLandlock: run(asAgent(confined(['/tmp', '/dev/null'], READ))),
}
process.stdout.write(`${JSON.stringify(report)}\n`)
