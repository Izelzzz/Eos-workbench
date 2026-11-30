// dsh 原生 agent 执行器。唯一引用 dsh 的模块。
// - 每个工作目录（任务的 worktree）和模型路由（model + effort）一个 dsh 进程。dsh 在创建会话时把进程的 cwd
//   记成会话的工作区，workspace-write 只允许写这个工作区，之后设工作目录也不会改变它；所以必须按 worktree 分进程，
//   否则可写范围是平台自己的启动目录。任务的 runner 结束时 release 关掉这个 worktree 的进程。
// - dsh 进程自己的工作目录（processCwd）是平台数据目录里的一个空目录，不是 worktree：dsh 启动时会读进程目录下的 .env，
//   worktree 里的 .env（仓库自带的，或开发 agent 写的）不能影响 agent 进程。
// - 续接会话前核对会话头里记录的工作区：不是这个任务的 worktree（例如修复写入范围之前创建的会话）就拒绝续接。
// - 会话 id 由 key 确定性地算出，进程崩溃后总能找回同一个会话。
// - 新会话先设工作目录和权限档位（只读 / 只写工作区），再发第一条消息。
import { spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { chmodSync, chownSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { probe as probeLandlock } from '@deepseek-ai/node-addon-system/landlock-run'
import { stringify as stringifyYaml } from 'yaml'
import type { Usage } from '../engine/types.ts'
import { zeroUsage } from '../engine/types.ts'
import type { DeepSeekHarness as Harness, HarnessSession } from '../../vendor/dsh-sdk-client/index.ts'
import { DeepSeekHarness } from '../../vendor/dsh-sdk-client/index.ts'
import type { DeepSeekHarnessOptions } from '../../vendor/dsh-sdk-client/types.ts'
import { MASTER_KEY_ENV } from '../credentials/key.ts'
import type { ModelKey } from '../credentials/model-key.ts'
import { AGENT_USER_ENV, asUser, type CheckUser } from '../runner/check-user.ts'
import type { TraceEvent } from '../trace/types.ts'
import type { ToolGroup } from '../workflow/types.ts'
import type {
  AgentMcp,
  AgentProfile,
  AgentQuestion,
  AgentSpec,
  AskHandler,
  Capabilities,
  Executor,
  ExecutorContext,
  ExecutorKind,
  FailureHint,
  Health,
  HealthItem,
  ModelKeySpec,
  Reply,
} from './types.ts'
import { isHttpMcp } from './types.ts'

export const PROVIDER = 'deepseek-official'

/** 角色没写 model 时用的模型。 */
export const DEFAULT_MODEL = 'deepseek-flash'

/** dsh 要的模型 key：凭据存储里叫 deepseek，或者平台启动时的 DEEPSEEK_API_KEY；交给 dsh 进程的也是这个环境变量（见 agentEnv）。 */
export const MODEL_KEY: ModelKeySpec = { credential: 'deepseek', env: 'DEEPSEEK_API_KEY', label: 'DeepSeek API key' }
const MODEL_KEY_CREDENTIAL = MODEL_KEY.credential
const MODEL_KEY_ENV = MODEL_KEY.env

/**
 * dsh 能做到的能力面：每个工具组都能按插件行整组关掉（GROUP_ROWS），能关掉全部自带工具（BUILTIN_TOOL_ROWS）
 * 和后台作业，接得了 HTTP 和 stdio 的 MCP，支持技能（patchRows）。
 */
export const CAPABILITIES: Capabilities = {
  toolGroups: { web: 'removable', subagent: 'removable', bash: 'removable', schedule: 'removable', todo: 'removable', goal: 'removable' },
  noBuiltinTools: true,
  noBackground: true,
  httpMcp: true,
  stdioMcp: true,
  skills: true,
}

/**
 * 装在 root/node_modules 里的 dsh：启动文件和版本。没装好（启动文件或 package.json 缺失、读不出版本）时返回 undefined。
 * 启动检查和命令行都从这里拿 dsh 的位置，别的模块不自己拼 dsh 的路径。
 */
export const dshInstall = (root: string): { bin: string; version: string } | undefined => {
  const dir = join(root, 'node_modules', '@deepseek-ai', 'dsh')
  const bin = join(dir, 'lib', 'bin.js')
  try {
    const version: unknown = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: unknown }).version
    return existsSync(bin) && typeof version === 'string' ? { bin, version } : undefined
  } catch {
    return undefined
  }
}
/**
 * 这台机器上 dsh 实际会用的沙箱。dsh 在 Linux 上按 bwrap → Landlock 的顺序选第一个能用的，都不能用时拒绝执行命令。
 * 这里按同样的顺序、用同样的方式探测：bwrap 用 dsh 的只读档位参数真正起一次（装了 bwrap 不等于能用，
 * 例如 Docker 默认的 seccomp 不让建 user namespace）；Landlock 用 dsh 自带的探测（真正施加一次规则）。
 * macOS（Seatbelt）、Windows（受限令牌）由 dsh 自己选，这里不探测。tests/executor.test.ts 对照 dsh 自己的选择（chainVerdict），dsh 升级后两边不一致时测试会失败。
 */
export type DshSandbox = { backend: 'bwrap' } | { backend: 'landlock'; enforcement: 'full' | 'partial' } | { backend: 'none' } | { backend: 'platform'; platform: string }

/** 本进程带着 ambient 能力：部署镜像里平台进程带着切换用户用的 SETUID、SETGID（deploy/eos）。 */
const hasAmbientCaps = (): boolean => {
  try {
    return !/^CapAmb:\s*0+$/m.test(readFileSync('/proc/self/status', 'utf8'))
  } catch {
    return false
  }
}

/**
 * 部署镜像里 dsh 是清掉全部能力启动的（deploy/dsh-launch.mjs），探测要在同样的条件下做：
 * bwrap 发现自己带着能力、又不是 setuid 时直接退出，带着平台的能力探测会误判成用不了。
 */
const likeDsh = (argv: string[]): string[] => (hasAmbientCaps() ? ['setpriv', '--inh-caps=-all', '--ambient-caps=-all', '--', ...argv] : argv)

/** dsh 的入口：部署镜像里设置 EOS_DSH_LAUNCHER（经包装启动，先清掉平台的能力），否则是装好的 dsh。 */
export const dshEntry = (env: NodeJS.ProcessEnv, root: string): string | undefined => {
  const launcher = env.EOS_DSH_LAUNCHER
  if (launcher === undefined || launcher === '') return dshInstall(root)?.bin
  if (!existsSync(launcher)) throw new Error(`EOS_DSH_LAUNCHER=${launcher}，但这个文件不存在`)
  return launcher
}

export const dshSandbox = (platform: string = process.platform): DshSandbox => {
  // macOS、Windows：dsh 只有一个候选（Seatbelt、受限令牌），不探测就选它。别的平台 dsh 没有可用的沙箱，会拒绝执行命令。
  if (platform === 'darwin' || platform === 'win32') return { backend: 'platform', platform }
  if (platform !== 'linux') return { backend: 'none' }
  const [cmd, ...args] = likeDsh(['bwrap', '--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent', '--', 'true'])
  const bwrap = spawnSync(cmd!, args, { stdio: 'ignore', timeout: 5000 })
  if (bwrap.status === 0) return { backend: 'bwrap' }
  const landlock = probeLandlock(undefined, { timeoutMs: 5000 }) // 和 dsh 自己探测的超时一致（probeTimeoutMs 默认 5000），机器忙时不会误判成不可用
  return landlock === 'unusable' ? { backend: 'none' } : { backend: 'landlock', enforcement: landlock }
}

const isLink = (p: string): boolean => {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

/** 会话日志放在 <sessions>/<按工作目录命名的目录>/<会话 id>/ 下。 */
export const SESSION_LOG_FILE = 'session.v4.jsonl.zstd'

/** 在 $1 下找 $2 这个会话的日志，找到就原样输出（以 agent 的用户运行：dsh 以它运行，会话目录是 0700，只有它能读）。 */
const CAT_SESSION_LOG = 'for f in "$1"/*/"$2"/"$3"; do if [ -f "$f" ]; then exec cat "$f"; fi; done; exit 3'

/**
 * 以 user 读一个 dsh 会话的日志：找到时返回原始字节，没有这个会话时 undefined，读不出来（切换失败、超时、太大）时抛错。
 * 和直接读文件（readSessionLogFile）找的是同一个位置。同步：读日志的地方本来就是同步的。
 */
export const readSessionLogAs =
  (user: CheckUser, file: string) =>
  (sessionsRoot: string, sessionId: string): Buffer | undefined => {
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return undefined
    const [cmd, ...args] = asUser(user, ['sh', '-c', CAT_SESSION_LOG, 'sh', sessionsRoot, sessionId, file])
    const r = spawnSync(cmd!, args, { cwd: '/', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 * 1024, timeout: 30_000 })
    if (r.status === 0) return r.stdout
    if (r.status === 3) return undefined
    throw new Error(`以 ${user.name} 读会话日志 ${sessionId} 失败：${r.error?.message ?? (r.stderr?.toString().trim() || `退出码 ${r.status ?? '（被信号终止）'}`)}`)
  }

const readSessionLogFile = (root: string, sessionId: string): Buffer | undefined => {
  if (!existsSync(root)) return undefined
  for (const dir of readdirSync(root)) {
    const file = join(root, dir, sessionId, SESSION_LOG_FILE)
    // 和以别的用户读的实现（readSessionLogAs，用 [ -f ]）一致：只认普通文件。
    if (existsSync(file) && statSync(file).isFile()) return readFileSync(file)
  }
  return undefined
}

const parseLogSafe = (raw: Buffer): LogEvent[] | undefined => {
  try {
    return parseSessionLog(raw)
  } catch {
    return undefined
  }
}

/** 会话日志第一行是会话头，里面的 cwd 就是这个会话的工作区（写入边界）。 */
const workspaceIn = (events: LogEvent[] | undefined): string | undefined => {
  const head = events?.[0] as { type?: string; cwd?: unknown } | undefined
  return head?.type === 'session' && typeof head.cwd === 'string' ? head.cwd : undefined
}

const PRESET: Record<AgentSpec['write'], string> = { none: 'read-only', worktree: 'workspace-write' }

/**
 * 工具组 → dsh 的插件行 id。dsh 只能整行关掉插件，一个能力常常分散在好几行里
 * （子 agent 的派发、fork、控制、团队任务和 workflow 各占一行），所以平台按组限制，不按单个工具名。
 * 每组的映射都由 scripts/template-probe.ts 用真实的 dsh 核对：关掉这些行之后 dsh 还能启动，
 * 这一组的工具从请求头的工具表里消失，别的组的工具还在。工具名见 dsh 的 docs/tool-catalog.md。
 */
export const GROUP_ROWS: Record<ToolGroup, string[]> = {
  web: ['tool-web'],
  subagent: ['tool-subagent', 'tool-subagent-fork', 'tool-subagent-control', 'tool-agent-team', 'tool-workflow'],
  bash: ['tool-bash', 'tool-pwsh', 'tool-jobs'],
  schedule: ['tool-schedule'],
  todo: ['tool-todo'],
  goal: ['tool-goal'],
}

/**
 * 每组的那些行提供的工具名。只用来核对映射（探针按它检查工具表），运行时的限制靠 GROUP_ROWS。
 * 这里列的是 tool-catalog 里这些行能提供的全部工具；当前的 dsh 配置不一定都开着
 * （例如 pwsh 只在 Windows 上，interrupt_agent 和 team_task_* 要另外的配置），
 * 探针会把"基线里本来就没有"的工具单独记下来，它们等于没验过。
 */
export const GROUP_TOOLS: Record<ToolGroup, string[]> = {
  web: ['web_fetch', 'web_search'],
  subagent: [
    'subagent',
    'subagent_fork',
    'list_subagent_models',
    'list_agents',
    'send_message',
    'wait_agent',
    'interrupt_agent',
    'team_task_create',
    'team_task_get',
    'team_task_list',
    'team_task_update',
    'workflow',
  ],
  bash: ['bash', 'pwsh', 'job_kill', 'job_list', 'job_output'],
  schedule: ['schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view'],
  todo: ['todo_write'],
  goal: ['create_goal', 'get_goal', 'update_goal'],
}

/**
 * 不管角色怎么配都关掉的行：
 * tool-plugin-manager——agent 不能自己装插件，否则它能把平台去掉的工具再装回来；
 * skill-office——sdk profile 自带的 Office 技能，开着的话 agent 会看到模板之外的技能。
 */
export const ALWAYS_DISABLED = ['tool-plugin-manager', 'skill-office']

/**
 * builtinTools 为 'none' 时再关掉的行：sdk profile 里所有给模型提供工具的行（文件读写和搜索、命令行、技能、子 agent、
 * 提问、计划模式、交付物、Office、MCP 资源……），以及会把本机文件内容带进会话的行（消息里的 @文件引用、工作区的 AGENTS.md）。
 * 剩下的工具只有平台经 mcp 交给它的。scripts/chat-e2e.ts 用真实的 dsh 核对：请求头的工具表里只有 mcp__ 开头的工具。
 */
export const BUILTIN_TOOL_ROWS = [
  'tool-working-directory',
  'tool-bash',
  'tool-pwsh',
  'tool-jobs',
  'tool-fs',
  'tool-fs-search',
  'tool-skill',
  'plan-mode',
  'tool-agent-team',
  'tool-subagent-control',
  'tool-subagent',
  'tool-subagent-fork',
  'tool-workflow',
  'tool-todo',
  'tool-goal',
  'tool-web',
  'tool-schedule',
  'tool-ask-user',
  'tool-office',
  'mcp-resources',
  'present',
  'file-reference-local',
  'deliverable-file-references',
  'agent-instructions',
]

/**
 * 能力面的指纹。dsh 把工具、技能和 MCP 都按进程配置（profile 补丁），不能按会话配，
 * 所以指纹进进程的路由键：能力面相同的角色共用一个 dsh 进程，不同的各起一个。
 * 技能按名字排序（技能目录是个集合，先后无意义）；MCP 保持模板里的顺序。
 */
export const profileHash = (p: AgentProfile): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        // 只有 'none' 进指纹：任务角色（'standard'）的指纹和配置目录和加这个字段之前一样。
        ...(p.builtinTools === 'none' ? ['no-builtin-tools'] : []),
        [...p.denyTools].sort(),
        [...p.skills].map(s => [s.name, s.content] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        p.mcp.map(m => (isHttpMcp(m) ? [m.name, m.url, Object.entries(m.headers).sort()] : [m.name, m.command, m.args, Object.entries(m.env).sort()])),
        p.background,
      ]),
    )
    .digest('hex')
    .slice(0, 16)

/**
 * 这个能力面的 profile 补丁（cordis.patch.yml 的内容）。值都是数据，由 yaml 包序列化，不做字符串拼接。
 * skill-filesystem 总是只指向本能力面的技能目录（哪怕一个技能都没有）：includeDefaultRoots 关掉之后，
 * agent 看不到仓库和用户目录里的技能，只看得到模板给它的。
 */
export const patchRows = (p: AgentProfile, skillsDir: string, mcpCwd: string): unknown[] => {
  // 不能起后台作业时：去掉 job_* 工具（tool-jobs）和自带后台运行的 workflow 工具（tool-workflow），bash 不接受 run_in_background；
  // 这时前台命令到了超时直接被杀，不会转成后台作业（dsh 的 promoteOnTimeout 只在能起后台作业时生效）。
  const none = p.builtinTools === 'none'
  const disabled = [...new Set([...ALWAYS_DISABLED, ...(none ? BUILTIN_TOOL_ROWS : []), ...p.denyTools.flatMap(g => GROUP_ROWS[g]), ...(p.background ? [] : ['tool-jobs', 'tool-workflow'])])]
  return [
    ...disabled.map(id => ({ id, disabled: true })),
    ...(none || p.background || p.denyTools.includes('bash') ? [] : [{ id: 'tool-bash', config: { enableRunInBackground: false, promoteOnTimeout: false } }]),
    { id: 'skill-filesystem', config: { includeDefaultRoots: false, customSkillDirs: [skillsDir] } },
    ...(p.mcp.length === 0
      ? []
      : [
          {
            insert: p.mcp.map((m, i) => ({
              id: `eos-mcp-${i}`,
              name: '@deepseek-ai/dsh-mcp-client',
              config: isHttpMcp(m)
                ? httpMcpConfig(m)
                : {
                    transport: 'stdio',
                    serverName: m.name,
                    command: m.command,
                    args: m.args,
                    env: m.env,
                    // MCP 服务的子进程跑在平台自己的目录里，不是任务的 worktree：它不受 agent 沙箱约束，
                    // 用的是平台进程的权限（能读写 worktree 以外的文件、能联网）。模板里加 MCP 服务等于给平台级信任。
                    cwd: mcpCwd,
                    toolCallTimeoutMs: 60_000,
                    closeTimeoutMs: 5_000,
                    // 配置里的值原样用，不做 ${...} 展开：模板里的值不能变成读环境变量的手段。
                    expandTemplates: false,
                    // 服务起不来就让会话失败，而不是让 agent 少一个工具照常干活。
                    failOnStartupError: true,
                  },
            })),
          },
        ]),
  ]
}

/** 平台的 HTTP MCP 端点：dsh 进程自己去连，agent 的工具子进程不经手；连不上就让会话失败；端点只活一次调用，断了不重连。 */
const httpMcpConfig = (m: Extract<AgentMcp, { url: string }>) => ({
  transport: 'streamable-http',
  serverName: m.name,
  url: m.url,
  headers: m.headers,
  toolCallTimeoutMs: 60_000,
  closeTimeoutMs: 5_000,
  expandTemplates: false,
  failOnStartupError: true,
  reconnect: { enabled: false },
})

export type LogEvent = { type: string; time: number; data?: Record<string, any> }

/** 带令牌的配置目录多久没改过就算崩溃留下的（一次对话调用远短于这个时间）。 */
export const EPHEMERAL_STALE_MS = 60 * 60 * 1000

const ZSTD_MAGIC = 0xfd2fb528

/**
 * 一个 zstd 帧在 buf 里从 at 开始有多长；帧不完整（文件写到一半）或不是 zstd 帧时返回 undefined。
 * 按帧头和块头算长度（RFC 8878），不靠搜索魔数：压缩数据里也可能碰巧出现魔数。
 */
const frameLength = (buf: Buffer, at: number): number | undefined => {
  if (at + 5 > buf.length) return undefined
  const magic = buf.readUInt32LE(at)
  // 可跳过帧：魔数 0x184D2A50–0x184D2A5F，后面 4 字节是内容长度。
  if ((magic & 0xfffffff0) === 0x184d2a50) return at + 8 <= buf.length && at + 8 + buf.readUInt32LE(at + 4) <= buf.length ? 8 + buf.readUInt32LE(at + 4) : undefined
  if (magic !== ZSTD_MAGIC) return undefined
  const fhd = buf[at + 4]!
  const single = (fhd >> 5) & 1
  const fcsFlag = fhd >> 6
  let pos = at + 5 + (single ? 0 : 1) + [0, 1, 2, 4][fhd & 3]! + (fcsFlag === 0 ? single : [0, 2, 4, 8][fcsFlag]!)
  for (;;) {
    if (pos + 3 > buf.length) return undefined
    const h = buf[pos]! | (buf[pos + 1]! << 8) | (buf[pos + 2]! << 16)
    const type = (h >> 1) & 3
    if (type === 3) return undefined
    pos += 3 + (type === 1 ? 1 : h >>> 3)
    if (pos > buf.length) return undefined
    if (h & 1) break
  }
  pos += (fhd >> 2) & 1 ? 4 : 0
  return pos <= buf.length ? pos - at : undefined
}

/**
 * 解析 dsh 的会话日志（session.v4.jsonl.zstd）。dsh 每次追加写一个新的 zstd 帧；Node 的 zstdDecompressSync
 * 只解第一帧，所以逐帧解压再拼起来。
 * - 某一帧不完整或解不出（进程写到一半被杀，之后 dsh 可能接着在后面追加）：跳过它，往后找下一个帧头重新对齐；
 * - 某一行不是完整的 JSON（被跳过的帧把一行截成了两半）：跳过这一行。
 * 一帧都解不出时返回 undefined。丢掉的部分如果含有回复，调用方会按"没有回复"处理，重发这一轮。
 */
export const parseSessionLog = (buf: Buffer): LogEvent[] | undefined => {
  const parts: Buffer[] = []
  const magic = Buffer.alloc(4)
  magic.writeUInt32LE(ZSTD_MAGIC)
  for (let at = 0; at >= 0 && at < buf.length;) {
    const n = frameLength(buf, at)
    let ok = n !== undefined
    if (n !== undefined && buf.readUInt32LE(at) === ZSTD_MAGIC) {
      try {
        parts.push(zstdDecompressSync(buf.subarray(at, at + n)))
      } catch {
        ok = false
      }
    }
    at = ok ? at + n! : buf.indexOf(magic, at + 1)
  }
  if (parts.length === 0) return undefined
  return Buffer.concat(parts)
    .toString('utf8')
    .split('\n')
    .flatMap(l => {
      if (l.trim() === '') return []
      try {
        const e = JSON.parse(l) as unknown
        return typeof e === 'object' && e !== null && typeof (e as LogEvent).type === 'string' ? [e as LogEvent] : []
      } catch {
        return []
      }
    })
}

const marker = (nonce: string) => `<!-- eos:${nonce} -->`

/**
 * 交给 dsh 进程的环境变量：只有白名单里的，加上模型 key。平台进程环境里别的变量（其他服务的令牌、
 * 宿主机注入的 GIT_CONFIG_*、部署方加的各种配置）都不交给 dsh，也就到不了 agent 的工具子进程。
 * 代理和证书变量要留着：服务器经代理访问模型时，没有它们 dsh 连不上模型。LC_*（只是区域设置）也留着。
 * dsh 自己的配置按名字放行，不按 DSH_ 前缀：DSH_AGENTS_HOME、DSH_SNAPSHOT* 之类残留在部署环境里会改掉 dsh 读的目录，
 * DSH_SPEECH_TOKEN 是令牌。DSH_HOME 由 SDK 按平台的 dshHome 覆盖，不用放行。
 */
export const AGENT_ENV_KEEP: readonly string[] = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'LANG',
  'LANGUAGE',
  'TMPDIR',
  'TZ',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'all_proxy',
  'NODE_USE_ENV_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'DSH_TELEMETRY_DISABLED', // 部署方关掉 dsh 的遥测
  'EOS_AGENT_USER', // 部署镜像里 dsh 的入口（deploy/dsh-launch.mjs）按它切换到 agent 的用户
  // 缓存的位置和开关，部署镜像设定（见 Dockerfile、ADR-006）。agent 在沙箱里能写 /tmp、写不了家目录：
  'NARB_NATIVE_CACHE_DIR', // dsh 的 native 模块缓存放到 agent 写不了的目录，不然在 /tmp 里能被 agent 换掉
  'NODE_DISABLE_COMPILE_CACHE', // 关掉 dsh 打开的 Node 字节码缓存：默认在 /tmp，没有完整性校验
  'npm_config_cache', // npm 缓存放到 agent 能写的位置，不然 agent 的 npm install 去写不可写的家目录而失败（只放行这一项，不放行别的 npm_config_*，其中可能有 registry 认证）
  'PIP_CACHE_DIR', // 同上，pip
  'COREPACK_HOME', // 同上，corepack 下载的 pnpm、yarn
]

export const agentEnvAllowed = (name: string): boolean => AGENT_ENV_KEEP.includes(name) || name.startsWith('LC_')

/**
 * 模型接口地址：平台自己的配置 EOS_MODEL_BASE_URL，校验后作为 DEEPSEEK_BASE_URL 交给 dsh（dsh 把模型 key 发到这个地址）。
 * 不直接放行 DEEPSEEK_BASE_URL：这个常见的变量名可能是服务器上为别的程序设的，原样放行会把 key 发到平台没批准过的地址。
 * 只接受 https，或者发往本机的 http（CI 的确定性 E2E 用它连本机的假模型，见 scripts/fake-model/）。
 */
export const modelBaseUrl = (env: NodeJS.ProcessEnv): string | undefined => {
  const raw = env.EOS_MODEL_BASE_URL
  if (raw === undefined || raw === '') return undefined
  // 报错里不带原始地址：地址里可能写了用户名和密码
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('EOS_MODEL_BASE_URL 不是合法的地址')
  }
  if (url.username !== '' || url.password !== '') throw new Error('EOS_MODEL_BASE_URL 里不能带用户名和密码')
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) return url.href
  throw new Error(`EOS_MODEL_BASE_URL 只能是 https 地址，或者本机的 http 地址（现在是 ${url.protocol}//${url.host}）`)
}

export const agentEnv = (env: NodeJS.ProcessEnv, modelKey: string): NodeJS.ProcessEnv => {
  const base = modelBaseUrl(env)
  return {
    ...Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && agentEnvAllowed(k))),
    ...(base === undefined ? {} : { DEEPSEEK_BASE_URL: base }),
    [MODEL_KEY_ENV]: modelKey,
  }
}

export const sessionIdFor = (key: string): string => `session-${createHash('sha256').update(key).digest('hex').slice(0, 32)}`

const usageOf = (events: LogEvent[]): Usage =>
  events
    .filter(e => e.type === 'assistant/message')
    .reduce((u, e) => {
      const x = e.data?.usage ?? e.data?.message?.usage
      if (x === undefined) return u
      return {
        input: u.input + (x.inputTokens ?? 0),
        output: u.output + (x.outputTokens ?? 0),
        cacheRead: u.cacheRead + (x.cacheReadTokens ?? 0),
        cacheWrite: u.cacheWrite + (x.cacheWriteTokens ?? 0),
      }
    }, zeroUsage())

const textOf = (e: LogEvent): string => {
  const content = (e.data?.message?.content ?? e.data?.content ?? []) as { type: string; text?: string }[]
  return content
    .filter(c => c.type === 'text')
    .map(c => c.text ?? '')
    .join('')
}

const contentOf = (e: LogEvent) => (e.data?.message?.content ?? e.data?.content ?? []) as { type: string; text?: string; id?: string; name?: string; arguments?: string }[]

/** dsh 事件 → 平台的 TraceEvent。实时推送的事件和磁盘日志里的事件结构相同，都走这里；不关心的类型返回 undefined。 */
export const normalize = (e: LogEvent): TraceEvent | undefined => {
  const step = Number(e.data?.step ?? 0)
  switch (e.type) {
    case 'step/start':
      return { kind: 'step_start', t: e.time, step }
    case 'step/end':
      return { kind: 'step_end', t: e.time, step }
    case 'assistant/message': {
      const c = contentOf(e)
      const model = e.data?.message?.source?.model
      return {
        kind: 'model',
        t: e.time,
        step,
        usage: usageOf([e]),
        ...(model === undefined ? {} : { model }),
        reasoning: c
          .filter(x => x.type === 'reasoning')
          .map(x => x.text ?? '')
          .join(''),
        text: c
          .filter(x => x.type === 'text')
          .map(x => x.text ?? '')
          .join(''),
        toolCalls: c.filter(x => x.type === 'tool-call').map(x => ({ id: String(x.id), name: String(x.name), args: String(x.arguments ?? '') })),
      }
    }
    case 'tool/call':
      return { kind: 'tool_start', t: e.time, step, id: String(e.data?.callId), name: String(e.data?.name), args: String(e.data?.arguments ?? '') }
    case 'tool/result':
      return {
        kind: 'tool_end',
        t: e.time,
        id: String(e.data?.message?.toolCallId),
        output: contentOf(e)
          .map(x => x.text ?? '')
          .join(''),
        isError: e.data?.message?.isError === true,
      }
    default:
      return undefined
  }
}

const modelOf = (events: LogEvent[]): string | undefined =>
  events
    .filter(e => e.type === 'assistant/message')
    .map(e => e.data?.message?.source?.model)
    .filter(Boolean)
    .at(-1)

const MARKED = /<!-- eos:[^ ]+ -->/

/**
 * 带 nonce 的那条用户消息之后的回复。一次调用可能跨多个 turn（agent 等后台命令时，命令结束会再起一个 turn），
 * 所以一直看到下一条带 nonce 的消息（或日志末尾）为止，并要求最后一个 turn 已经结束；否则说明那次调用没做完。
 */
/** 带 nonce 的那条消息到下一条带 nonce 的消息之间的事件（不含两端）。 */
const rangeOf = (events: LogEvent[], nonce: string): { start: number; range: LogEvent[] } | undefined => {
  const start = events.findLastIndex(e => e.type === 'user/message' && textOf(e).includes(marker(nonce)))
  if (start < 0) return undefined
  const rest = events.slice(start + 1)
  const next = rest.findIndex(e => e.type === 'user/message' && MARKED.test(textOf(e)))
  return { start, range: next < 0 ? rest : rest.slice(0, next) }
}

/** 一次调用在会话日志里的 trace（给运行时没有记录事件流的调用回放用）。 */
export const traceAfter = (events: LogEvent[], nonce: string): TraceEvent[] => {
  const found = rangeOf(events, nonce)
  if (found === undefined) return []
  // dsh 先开始一轮和第一步，再把这条消息插进去：从这一轮的 turn/start 起算，补上排在消息前面的第一个 step/start。
  const turn = events.slice(0, found.start).findLastIndex(e => e.type === 'turn/start' || e.type === 'turn/end')
  const head = turn >= 0 && events[turn]!.type === 'turn/start' ? events.slice(turn, found.start) : []
  const t = head[0]?.time ?? events[found.start]!.time
  const lead = head.filter(e => e.type === 'step/start')
  return [{ kind: 'call_start', t }, ...[...lead, ...found.range].map(normalize).filter((x): x is TraceEvent => x !== undefined)]
}

/**
 * 一轮结束的原因里，只有 completed 算这次调用完成。
 * max-tokens 不算：dsh 在某一步达到输出上限时直接结束这一轮，那一步要调用的工具不会执行（例如写文件），
 * 回复是截断的。dsh 的 sdk profile 会把它报告为成功（maxTokensAsSuccess），但交给下游的不能是半成品。
 */
const DONE = new Set(['completed'])

const REASON: Record<string, string> = {
  interrupted: '被打断',
  error: '出错',
  aborted: '被中止',
  blocked: '被拦下',
  'max-tokens': '输出达到上限被截断，这一步的工具调用没有执行',
}

export const describeEnd = (kind: string | null | undefined): string => REASON[kind ?? ''] ?? `结束原因为 ${kind ?? '未知'}`

export type TurnOutcome = { ok: true } | { ok: false; error: string }

/** 实时调用（send）和从日志认领（replyAfter）共用的判断。 */
export const turnOutcome = (kind: string | null | undefined, finalText = ''): TurnOutcome =>
  DONE.has(kind ?? '') ? { ok: true } : { ok: false, error: `这一轮没有正常完成（${describeEnd(kind)}）${finalText ? `：${finalText.slice(0, 200)}` : ''}` }

/**
 * 认领一次已完成的调用：最后一轮必须正常完成（见 turnOutcome）。
 * 被打断或出错的那一轮里可能有一句中间文本（例如"我先看一下目录"），不能把它当成这次调用的回复。
 */
export const replyAfter = (events: LogEvent[], nonce: string, sessionId: string): Reply | undefined => {
  const found = rangeOf(events, nonce)
  if (found === undefined) return undefined
  const { start, range } = found
  const end = range.findLastIndex(e => e.type === 'turn/end')
  if (end < 0 || range.slice(end + 1).some(e => e.type === 'turn/start')) return undefined
  if (!turnOutcome(range[end]!.data?.reason?.kind).ok) return undefined
  const turn = range.slice(0, end + 1)
  const final = turn
    .filter(e => e.type === 'assistant/message')
    .map(textOf)
    .filter(t => t.trim() !== '')
    .at(-1)
  if (final === undefined) return undefined
  const model = modelOf(turn)
  return { sessionId, text: final, usage: usageOf(turn), ms: turn.at(-1)!.time - events[start]!.time, ...(model === undefined ? {} : { model }) }
}

export type RunLike = { finishReason: string | null; finalResponse: string; events: LogEvent[] }

/**
 * 一次实时调用的结果 → Reply；没有正常完成就抛出带原因的错误。
 * 结束原因以事件里最后一个 turn/end 为准：sdk profile 可能把 max-tokens 报告成成功，SDK 给的 finishReason 不可靠。
 */
export const replyFromRun = (r: RunLike, sessionId: string, ms: number): Reply => {
  const lastEnd = r.events.findLast(e => e.type === 'turn/end')?.data?.reason?.kind as string | undefined
  const outcome = turnOutcome(lastEnd ?? r.finishReason, r.finalResponse)
  if (!outcome.ok) throw new Error(outcome.error)
  const model = modelOf(r.events)
  return { sessionId, text: r.finalResponse, usage: usageOf(r.events), ms, ...(model === undefined ? {} : { model }) }
}

export class DshExecutor implements Executor {
  /** 按「工作目录 + 模型路由」区分的 dsh 进程。 */
  private readonly harnesses = new Map<string, { cwd: string; h: Harness; keyId: string; ephemeral?: string }>()
  /** 本进程里已经打开（新建或续接）的会话，以及它在哪个工作目录的进程里。 */
  private readonly open = new Map<string, { cwd: string; s: HarnessSession }>()
  private readonly asks = new Map<string, AskHandler>()
  /** 正在关闭的进程，按工作目录：同一个 worktree 的新进程要等旧进程退出（否则会话锁还被它占着）。 */
  private readonly closing = new Map<string, Promise<unknown>>()
  /** 每个工作目录正在跑的调用数：换 key 时只关掉没有调用在跑的旧进程，不打断进行中的调用。 */
  private readonly running = new Map<string, number>()
  /** key 的指纹用 HMAC 加本进程的随机盐：不在内存里留一个能拿来比对猜测的、稳定的 key 哈希。 */
  private readonly keySalt = randomBytes(32)

  constructor(
    private readonly opts: {
      dshHome: string
      dshBin: string
      /** 模型 API key：每次调用前取一次；和这个工作目录的 dsh 进程启动时用的不一样（在 Web 上换了或删了），就关掉旧进程用新 key 重起。只交给 dsh 进程，dsh 不会把它传给 agent 的工具子进程。 */
      modelKey: () => string
      /** 从中按白名单挑出交给 dsh 的变量；默认是平台进程的环境。 */
      env?: NodeJS.ProcessEnv
      /** 测试用：替换真正启动 dsh 进程的构造。 */
      createHarness?: (options: DeepSeekHarnessOptions) => Harness
      /**
       * 读一个会话的日志（压缩的原始字节）：没有这个会话时 undefined，有但读不出来时抛错。默认直接读文件。
       * 部署镜像里 dsh 以别的用户运行，会话目录只有它能读（0700），由平台换成以那个用户读的实现（src/cli.ts）。
       */
      readSessionLog?: (sessionsRoot: string, sessionId: string) => Buffer | undefined
    },
  ) {}

  private harness(spec: AgentSpec, modelKey: string, keyId: string): Harness {
    const route = `${spec.cwd}|${spec.model ?? DEFAULT_MODEL}|${spec.effort ?? ''}|${profileHash(spec.profile)}`
    let h = this.harnesses.get(route)?.h
    if (h === undefined) {
      const patch = this.materialize(spec.profile)
      const ephemeral = spec.profile.mcp.some(isHttpMcp) ? this.profileDir(spec.profile) : undefined
      const create =
        this.opts.createHarness ??
        (o => {
          this.platformDir(o.processCwd!)
          return new DeepSeekHarness(o)
        })
      try {
        h = create({
          // cwd：会话的工作区（workspace-write 的可写范围）；processCwd：dsh 进程自己的工作目录，平台的空目录。
          cwd: spec.cwd,
          processCwd: this.processCwd,
          patches: [patch],
          profile: 'sdk',
          dshHome: this.opts.dshHome,
          dshBin: this.opts.dshBin,
          provider: PROVIDER,
          model: spec.model ?? DEFAULT_MODEL,
          ...(spec.effort === undefined ? {} : { reasoningEffort: spec.effort as never }),
          env: agentEnv(this.opts.env ?? process.env, modelKey),
          initializeTimeoutMs: 60_000,
          onUserQuestion: async (req, { signal }) => this.answer(req.sessionId, req.questions, signal),
        })
      } catch (e) {
        // 进程没起来：带令牌的配置马上删掉，不等清理。
        this.forget(ephemeral)
        throw e
      }
      // 带 HTTP MCP 的能力面（配置里有这次调用的令牌）：进程关掉时把配置目录一起删掉，令牌不留在磁盘上。
      this.harnesses.set(route, { cwd: spec.cwd, h, keyId, ...(ephemeral === undefined ? {} : { ephemeral }) })
    }
    return h
  }

  /** dsh 进程的工作目录：在 dsh home 里，agent 写不到，里面没有 .env。 */
  get processCwd(): string {
    return join(this.opts.dshHome, 'eos-process-cwd')
  }

  /**
   * MCP 服务子进程的工作目录：不是任务的 worktree（见 patchRows 里的说明）。MCP 服务要能在里面写缓存、日志；
   * 平台只把它当 cwd 交给 dsh、不往里写，所以部署镜像里它属于 dsh 的用户（deploy/eos 建），平台只在它不存在时建一个。
   */
  get mcpCwd(): string {
    return join(this.opts.dshHome, 'mcp-cwd')
  }

  /**
   * 一个能力面在磁盘上的目录，按指纹命名：内容由指纹决定，所以重复写出来的东西完全一样。
   * 带 HTTP MCP 的能力面（配置里有一次调用的令牌）放在 ephemeral/ 下：进程关掉时删掉，崩溃留下的由 sweepEphemeral 清理。
   */
  profileDir(profile: AgentProfile): string {
    return profile.mcp.some(isHttpMcp) ? join(this.ephemeralRoot, profileHash(profile)) : join(this.opts.dshHome, 'eos-profiles', profileHash(profile))
  }

  get ephemeralRoot(): string {
    return join(this.opts.dshHome, 'eos-profiles', 'ephemeral')
  }

  private swept = false

  /**
   * 清掉崩溃留下的、带令牌的配置目录（本进程第一次写配置时做一次）。只删超过 EPHEMERAL_STALE_MS 没改过的：
   * 同一个数据目录可能有别的平台进程（网页和命令行）正在用自己的那份。令牌只在那次调用的端点上有效，端点早已关掉，删它是为了不在磁盘上留令牌。
   */
  private sweepEphemeral(now = Date.now()): void {
    if (this.swept) return
    this.swept = true
    if (!existsSync(this.ephemeralRoot) || isLink(this.ephemeralRoot)) return
    for (const name of readdirSync(this.ephemeralRoot)) {
      const dir = join(this.ephemeralRoot, name)
      try {
        if (now - lstatSync(dir).mtimeMs > EPHEMERAL_STALE_MS) rmSync(dir, { recursive: true, force: true })
      } catch (e) {
        // 别的平台进程刚好删掉了它（调用结束）：不算错。
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      }
    }
  }

  /**
   * 平台自己在 dsh home 里的目录（eos-*）：建出来（组内不可写），并核对它是平台自己的真目录、不是符号链接。
   * dsh home 对 dsh 的用户（部署镜像里是 eos-agent）组内可写：它能在里面建同名的链接，让平台顺着写到别处。
   * 部署镜像里 deploy/eos 在启动时先建好这几个目录，dsh home 带 sticky 位，eos-agent 改不了名、删不掉它们。
   */
  private platformDir(dir: string): void {
    const top = join(this.opts.dshHome, relative(this.opts.dshHome, dir).split(sep)[0]!)
    // 先核对顶层目录，再往里建：顺着链接建出来就已经写到别处了。
    mkdirSync(this.opts.dshHome, { recursive: true })
    if (!existsSync(top) && !isLink(top)) mkdirSync(top, { mode: 0o755 })
    const st = lstatSync(top)
    if (st.isSymbolicLink() || !st.isDirectory() || (process.getuid !== undefined && st.uid !== process.getuid())) {
      throw new Error(`${top} 不是平台自己的目录（可能被换成了链接，或者被别的用户先建了）：为了安全不往里写。删掉它后重试`)
    }
    mkdirSync(dir, { recursive: true, mode: 0o755 })
  }

  /** 写出这个能力面的 profile 补丁和技能目录，返回补丁文件路径。文件和目录组内不可写：dsh 只读它们。 */
  private materialize(profile: AgentProfile): string {
    this.sweepEphemeral()
    const dir = this.profileDir(profile)
    const skillsDir = join(dir, 'skills')
    this.platformDir(skillsDir)
    // 带令牌的配置：其他用户不可读。部署镜像里 dsh 的用户靠组 eos-dsh 读：eos-profiles 带 setgid，新目录继承组；
    // chmod 时保留 setgid 位，文件再显式改成目录的组（不依赖平台进程的主组）。
    const secret = profile.mcp.some(isHttpMcp)
    if (secret) chmodSync(dir, (statSync(dir).mode & 0o2000) | 0o750)
    if (!existsSync(this.mcpCwd)) mkdirSync(this.mcpCwd, { recursive: true })
    // 没有自带工具的能力面不写技能（技能要靠自带的技能工具加载）。
    for (const s of profile.builtinTools === 'none' ? [] : profile.skills) {
      // 技能名在边界上已经校验过（只有小写字母、数字和连字符），可以直接当目录名。
      mkdirSync(join(skillsDir, s.name), { recursive: true, mode: 0o755 })
      writeFileSync(join(skillsDir, s.name, 'SKILL.md'), s.content, { mode: 0o644 })
    }
    const file = join(dir, 'cordis.patch.yml')
    writeFileSync(file, stringifyYaml(patchRows(profile, skillsDir, this.mcpCwd)), { mode: secret ? 0o640 : 0o644 })
    if (secret) {
      chmodSync(file, 0o640)
      const gid = statSync(dir).gid
      if (statSync(file).gid !== gid) chownSync(file, -1, gid)
    }
    return file
  }

  /**
   * 这个会话实际拿到的工具名（从会话日志里最后一个请求头读）。
   * 核对工具组限制用：以发给模型的工具表为准，不看 agent 自己说它有什么。
   */
  toolsOffered(key: string): string[] {
    const header = this.readLog(sessionIdFor(key))?.findLast(e => e.type === 'request/header')?.data?.header as { tools?: { name?: unknown }[] } | undefined
    return (header?.tools ?? []).map(t => String(t.name)).sort()
  }

  /**
   * 这个会话实际看到的技能名（dsh 把技能目录作为一段 available_skills 注入会话）。
   * 核对技能隔离用：模板给了哪些就只有哪些，没有仓库、用户目录和 dsh 自带的技能。
   */
  skillsOffered(key: string): string[] {
    const texts = (this.readLog(sessionIdFor(key)) ?? []).filter(e => e.type === 'user/message').map(textOf)
    const block = texts.map(t => /<available_skills>([\s\S]*?)<\/available_skills>/.exec(t)?.[1]).findLast(b => b !== undefined)
    return [...(block ?? '').matchAll(/^\s*-\s*`([^`]+)`/gm)].map(m => m[1]!).sort()
  }

  /** dsh 的 ask_user_question 一次可以问几个问题：整组交给平台，回答按问题 id 交回 */
  private async answer(sessionId: string, questions: { id: string; question: string; detail?: string; header?: string; options?: { label: string; description?: string }[] }[], signal: AbortSignal) {
    const ask = this.asks.get(sessionId)
    if (ask === undefined) return { cancelled: true as const }
    const items = questions.map(q => ({
      text: q.detail === undefined || q.detail.trim() === '' ? q.question : `${q.question}\n${q.detail}`,
      ...(q.header === undefined || q.header.trim() === '' ? {} : { header: q.header }),
      ...(q.options === undefined ? {} : { options: q.options.map(o => ({ label: o.label, ...(o.description === undefined ? {} : { description: o.description }) })) }),
    }))
    // 没有问题：不交给平台，否则任务会停在一个没有内容的提问上
    if (items.length === 0) return { answers: [] }
    const texts = await ask({ id: questions.map(q => q.id).join('+'), items } satisfies AgentQuestion, signal)
    return {
      answers: questions.map((q, i) => {
        const text = (texts[i] ?? '').trim()
        const picked = q.options?.find(o => o.label === text)?.label
        return picked === undefined ? { id: q.id, selected: [], custom: text } : { id: q.id, selected: [picked] }
      }),
    }
  }

  private rawLog(sessionId: string): Buffer | undefined {
    return (this.opts.readSessionLog ?? readSessionLogFile)(join(this.opts.dshHome, 'sessions'), sessionId)
  }

  private readLog(sessionId: string): LogEvent[] | undefined {
    try {
      const raw = this.rawLog(sessionId)
      return raw === undefined ? undefined : parseSessionLog(raw)
    } catch {
      // 读不了（例如文件大到超出字符串上限）：按"没有回复"处理，重发这一轮。
      return undefined
    }
  }

  private async session(key: string, spec: AgentSpec): Promise<HarnessSession> {
    const id = sessionIdFor(key)
    let modelKey: string
    try {
      modelKey = this.opts.modelKey()
    } catch (e) {
      // key 被删了（或读不出来）：没有调用在跑的进程都关掉，不让它们继续拿着旧 key，再报错。
      await this.releaseIdle(() => true, spec.cwd)
      throw e
    }
    const keyId = createHmac('sha256', this.keySalt).update(modelKey).digest('hex')
    // 换了 key：没有调用在跑的旧 key 进程都关掉（包括别的工作目录的），之后的调用用新 key 重起，会话从日志续接。
    // 有调用在跑的进程（例如 agent 在等用户回答）等它的调用结束后，下一次调用时再换；在那之前，同一个工作目录里并发进来的调用也还用这个旧 key 进程（不打断在跑的调用）。
    if ([...this.harnesses.values()].some(v => v.keyId !== keyId)) await this.releaseIdle(v => v.keyId !== keyId, spec.cwd)
    const known = this.open.get(id)
    if (known !== undefined) return known.s
    await this.closing.get(spec.cwd)
    const h = this.harness(spec, modelKey, keyId)
    let s: HarnessSession
    // 读日志失败（不是没有日志）时这里抛错：不能当成新会话，否则会跳过续接和下面的工作区核对。
    const raw = this.rawLog(id)
    if (raw !== undefined) {
      const workspace = workspaceIn(parseLogSafe(raw))
      if (workspace === undefined || resolve(workspace) !== resolve(spec.cwd)) {
        throw new Error(`这个 agent 会话的可写范围是 ${workspace ?? '（读不到）'}，不是任务的 worktree ${spec.cwd}（会话创建于写入范围修复之前）。为了安全不再续接：请中止这个任务后重新发起。`)
      }
      s = await h.resumeSession(id)
    } else {
      s = h.session(id)
      await s.setWorkingDirectory(spec.cwd)
    }
    // 新建和续接都要设：会话在设工作目录时就已落盘（默认可写），进程若死在切换档位之前，
    // 续接回来的只读角色会带着写权限。重复选择当前档位在 dsh 里不产生变化。
    const set = await s.run(`/permission ${PRESET[spec.write]}`)
    if (set.finishReason === 'error') throw new Error(`设置权限档位失败：${set.finalResponse}`)
    // 打开会话的过程中这个 worktree 的进程被 release 了：不要把已关闭进程的会话存下来。
    if (![...this.harnesses.values()].some(v => v.h === h)) throw new Error('agent 进程在打开会话时被关闭，请重试')
    this.open.set(id, { cwd: spec.cwd, s })
    return s
  }

  async send(p: { key: string; spec: AgentSpec; prompt: string; nonce: string; ask: AskHandler; onEvent?: (e: TraceEvent) => void }): Promise<Reply> {
    const cwd = p.spec.cwd
    this.running.set(cwd, (this.running.get(cwd) ?? 0) + 1)
    try {
      return await this.sendIn(p)
    } finally {
      const n = (this.running.get(cwd) ?? 1) - 1
      if (n === 0) this.running.delete(cwd)
      else this.running.set(cwd, n)
    }
  }

  /** 关掉满足条件、而且所在工作目录没有调用在跑的进程（调用自己的工作目录计数里不算它自己）。 */
  private async releaseIdle(match: (v: { cwd: string; keyId: string }) => boolean, self?: string): Promise<void> {
    const cwds = new Set([...this.harnesses.values()].filter(v => match(v) && (this.running.get(v.cwd) ?? 0) <= (v.cwd === self ? 1 : 0)).map(v => v.cwd))
    // release 同步地把进程从 harnesses 里拿掉、登记到 closing：别的工作目录不用等它们关完，那些目录之后的调用会先等 closing。
    const releases = [...cwds].map(cwd => [cwd, this.release(cwd)] as const)
    await Promise.all(releases.filter(([cwd]) => cwd === self).map(([, r]) => r))
  }

  private async sendIn(p: { key: string; spec: AgentSpec; prompt: string; nonce: string; ask: AskHandler; onEvent?: (e: TraceEvent) => void }): Promise<Reply> {
    const s = await this.session(p.key, p.spec)
    this.asks.set(s.id, p.ask)
    const started = Date.now()
    try {
      const r = await s.run(`${p.prompt}\n\n${marker(p.nonce)}`, {
        onNotification: n => {
          if (n.method !== 'session.event' || n.params.sessionId !== s.id || p.onEvent === undefined) return
          const e = normalize(n.params.event as LogEvent)
          if (e !== undefined) p.onEvent(e)
        },
      })
      return replyFromRun(r as unknown as RunLike, s.id, Date.now() - started)
    } finally {
      this.asks.delete(s.id)
    }
  }

  async findReply(key: string, nonce: string): Promise<Reply | undefined> {
    const id = sessionIdFor(key)
    const events = this.readLog(id)
    return events === undefined ? undefined : replyAfter(events, nonce, id)
  }

  async traceOf(key: string, nonce: string): Promise<TraceEvent[]> {
    const events = this.readLog(sessionIdFor(key))
    return events === undefined ? [] : traceAfter(events, nonce)
  }

  /** 关掉这个工作目录的 dsh 进程（任务的 runner 结束时调用）。之后再有调用会重新启动，会话从日志续接。 */
  async release(cwd: string): Promise<void> {
    const routes = [...this.harnesses].filter(([, v]) => v.cwd === cwd)
    for (const [route] of routes) this.harnesses.delete(route)
    for (const [id, v] of this.open) if (v.cwd === cwd) this.open.delete(id)
    const closed = Promise.allSettled([this.closing.get(cwd), ...routes.map(([, v]) => v.h.close().finally(() => this.forget(v.ephemeral)))])
    this.closing.set(cwd, closed)
    await closed
    if (this.closing.get(cwd) === closed) this.closing.delete(cwd)
  }

  private forget(dir: string | undefined): void {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }

  async close(): Promise<void> {
    await Promise.allSettled<unknown>([...[...this.harnesses.values()].map(v => v.h.close().finally(() => this.forget(v.ephemeral))), ...this.closing.values()])
    this.closing.clear()
    this.harnesses.clear()
    this.open.clear()
  }
}

// ---- 自检（eos doctor 里 dsh 的几项）和在注册表里的登记 ----

/** 自检看的事实：dshHealth 只看它，不做 IO，可单测。 */
export type DshFacts = {
  /** dsh 的版本；没装好时 missing，入口（EOS_DSH_LAUNCHER）配置错了时是原因。 */
  install: { version: string } | { missing: true } | { error: string }
  /** dsh 实际会用的沙箱（探测得出，不是只看装没装）。 */
  sandbox: DshSandbox
  /** 模型 API key 的来源：只有来源，没有 key 本身。 */
  modelKey: { source: 'credentials' | 'env' | 'missing' } | { source: 'error'; error: string }
  /** 凭据存储能不能存取凭据（设置了主密钥）。 */
  credentialsUsable: boolean
  /** EOS_MODEL_BASE_URL：没设置时没有这一项；设了时是解析后的主机、路径和是否本机，或者校验失败的原因（不含原始地址）。 */
  modelBaseUrl?: { kind: 'ok'; host: string; path: string; loopback: boolean } | { kind: 'invalid'; error: string }
  /** 设置了 agent 的用户时：dsh 的入口（EOS_DSH_LAUNCHER）设没设。切换用户由入口做，没有入口时 dsh 还是平台的用户。 */
  agentUser?: { name: string; launcher: boolean }
}

/**
 * dsh 会用哪个沙箱。都不能用时 dsh 拒绝执行命令，任务一定失败，所以是 ✗。
 * Landlock 和 bwrap 都限制 agent 只能写自己的 worktree，也都挡住 agent 读别的进程的环境（/proc/<pid>/environ）；
 * Landlock 不隔离进程号空间和 /tmp（agent 看得到进程列表，各任务共用 /tmp）。
 */
const sandboxItem = (f: DshFacts): HealthItem => {
  const name = '沙箱'
  switch (f.sandbox.backend) {
    case 'bwrap':
      return { name, status: 'ok', detail: 'bwrap：agent 只能写自己的 worktree，在单独的进程号空间里；能写的 agent 有私有的 /tmp，只读的 agent 看到的是共用的 /tmp' }
    case 'landlock':
      return f.sandbox.enforcement === 'full'
        ? {
            name,
            status: 'ok',
            detail: 'Landlock（bwrap 用不了）：能写的 agent 只能写自己的 worktree 和 /tmp，只读的 agent 什么都写不了；agent 读不到别的进程的环境，但看得到进程列表，各任务共用 /tmp',
          }
        : {
            name,
            status: 'warn',
            detail: 'Landlock，但内核的 Landlock 版本较旧，只能限制一部分写操作（bwrap 用不了）',
            fix: '换用较新的内核，或让 bwrap 可用（在容器里需要放开 user namespace，见 docs/adr/006-docker-deployment.md）',
          }
    case 'none':
      return {
        name,
        status: 'fail',
        detail: 'bwrap 和 Landlock 都用不了：dsh 会拒绝执行命令，任务跑不起来',
        fix: '安装 bubblewrap 并允许非特权 user namespace，或使用启用了 Landlock 的内核（Linux 5.13 以上，LSM 列表里有 landlock）',
      }
    case 'platform':
      return { name, status: 'ok', detail: `${f.sandbox.platform}：由 dsh 选用系统自带的沙箱（macOS Seatbelt；Windows 受限令牌，只能部分限制），这里没有探测` }
  }
}

const MODEL_KEY_FIX = `在 Web 的「凭据」页添加名为 ${MODEL_KEY_CREDENTIAL}、类型为「模型 API key」的凭据（需要先设置主密钥 ${MASTER_KEY_ENV}）；或在启动平台的环境里设置 ${MODEL_KEY_ENV}=<你的 key>`

/** 凭据存储优先；里面没有才用环境变量。只检查有没有，不检查是否有效。 */
const modelKeyItem = (f: DshFacts): HealthItem => {
  const name = MODEL_KEY.label
  switch (f.modelKey.source) {
    case 'credentials':
      return { name, status: 'ok', detail: `来自凭据存储（凭据 ${MODEL_KEY_CREDENTIAL}）` }
    case 'env':
      return { name, status: 'ok', detail: `来自环境变量 ${MODEL_KEY_ENV}（凭据存储里没有 ${MODEL_KEY_CREDENTIAL}）` }
    case 'missing':
      return {
        name,
        status: 'fail',
        // 主密钥没设置或无效时凭据存储存不进凭据：说清楚为什么里面没有，免得以为是存了没读到
        detail: f.credentialsUsable
          ? `凭据存储里没有 ${MODEL_KEY_CREDENTIAL}，也没有设置环境变量 ${MODEL_KEY_ENV}`
          : `凭据存储里没有 ${MODEL_KEY_CREDENTIAL}：主密钥 ${MASTER_KEY_ENV} 没有设置或无效（见「凭据主密钥」一项），凭据存储存不进凭据；也没有设置环境变量 ${MODEL_KEY_ENV}`,
        fix: MODEL_KEY_FIX,
      }
    case 'error':
      return { name, status: 'fail', detail: `凭据存储里的 ${MODEL_KEY_CREDENTIAL} 读不出来：${f.modelKey.error}`, fix: `修好或删掉这条凭据后重新录入；删掉后会改用环境变量 ${MODEL_KEY_ENV}` }
  }
}

/** 官方的模型接口主机：EOS_MODEL_BASE_URL 指向它时不用提示 */
const OFFICIAL_MODEL_HOST = 'api.deepseek.com'

/** 模型接口地址：设成别的主机时，模型请求和模型 key 都会发到那里，部署时误设或被人改了要能马上看到。 */
const modelBaseUrlItem = (f: DshFacts): HealthItem[] => {
  const name = '模型接口地址'
  if (f.modelBaseUrl === undefined) return []
  if (f.modelBaseUrl.kind === 'invalid') {
    return [{ name, status: 'fail', detail: f.modelBaseUrl.error, fix: '改正环境变量 EOS_MODEL_BASE_URL（https 地址，或本机的 http 地址，不带用户名和密码）；用官方接口时删掉它' }]
  }
  const u = f.modelBaseUrl
  if (u.host === OFFICIAL_MODEL_HOST) return [{ name, status: 'ok', detail: `EOS_MODEL_BASE_URL 指向官方接口 ${u.host}${u.path}` }]
  // 本机地址（例如 CI 的假模型、本机的网关）：key 不出这台机器，只在 eos doctor 里提示，免得每次启动都打印、让人习惯忽略提示
  return u.loopback
    ? [
        {
          name,
          status: 'warn',
          detail: `EOS_MODEL_BASE_URL 指向本机的 ${u.host}${u.path}：模型请求和模型 key 会发给本机上的这个服务`,
          fix: '确认它是你在本机运行的模型网关或测试服务',
          doctorOnly: true,
        },
      ]
    : [
        {
          name,
          status: 'warn',
          detail: `EOS_MODEL_BASE_URL 指向 ${u.host}，不是官方接口：模型请求和模型 key 都会发到这台主机`,
          fix: '确认这是你信任的模型网关；不需要时删掉 EOS_MODEL_BASE_URL，改用官方接口',
        },
      ]
}

const installItem = (f: DshFacts): HealthItem =>
  'version' in f.install
    ? { name: 'dsh', status: 'ok', detail: f.install.version }
    : 'missing' in f.install
      ? { name: 'dsh', status: 'fail', detail: '没有安装，或安装不完整', fix: '在仓库目录运行 npm install' }
      : { name: 'dsh', status: 'fail', detail: f.install.error, fix: '改正 EOS_DSH_LAUNCHER，或去掉它直接用装好的 dsh' }

export const dshHealth = (f: DshFacts): Health => ({
  items: [modelKeyItem(f), sandboxItem(f), ...modelBaseUrlItem(f), installItem(f)],
  sandboxed: f.sandbox.backend !== 'none',
  ...(f.agentUser === undefined || f.agentUser.launcher ? {} : { agentUser: `设置了 ${AGENT_USER_ENV}，但没有设置 EOS_DSH_LAUNCHER：dsh 不会切换到 ${f.agentUser.name}，还是平台的用户` }),
})

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]']

const modelBaseUrlFact = (env: NodeJS.ProcessEnv): Pick<DshFacts, 'modelBaseUrl'> => {
  try {
    const url = modelBaseUrl(env)
    if (url === undefined) return {}
    const u = new URL(url)
    return { modelBaseUrl: { kind: 'ok', host: u.host, path: u.pathname, loopback: LOOPBACK.includes(u.hostname) } }
  } catch (e) {
    return { modelBaseUrl: { kind: 'invalid', error: (e as Error).message } }
  }
}

const installFact = (ctx: ExecutorContext): DshFacts['install'] => {
  const version = dshInstall(ctx.root)?.version
  if (version === undefined) return { missing: true }
  try {
    dshEntry(ctx.env, ctx.root)
    return { version }
  } catch (e) {
    return { error: (e as Error).message }
  }
}

export const dshFacts = (ctx: ExecutorContext): DshFacts => {
  const k: ModelKey = ctx.modelKey()
  return {
    install: installFact(ctx),
    sandbox: dshSandbox(),
    modelKey: k.source === 'credentials' || k.source === 'env' ? { source: k.source } : k,
    credentialsUsable: ctx.credentialsUsable,
    ...modelBaseUrlFact(ctx.env),
    ...(ctx.agentUser === undefined ? {} : { agentUser: { name: ctx.agentUser.name, launcher: (ctx.env.EOS_DSH_LAUNCHER ?? '') !== '' } }),
  }
}

/** 每起一个 dsh 进程时重新取模型 key：在 Web 上添加、替换或删除 deepseek 凭据后，之后起的进程就用新的。 */
const currentKey = (ctx: ExecutorContext): string => {
  const k = ctx.modelKey()
  if (k.source === 'credentials' || k.source === 'env') return k.value
  throw new Error(k.source === 'error' ? `模型 API key 读不出来：${k.error}` : `没有可用的模型 API key：凭据存储里没有 ${MODEL_KEY_CREDENTIAL}，也没有设置 ${MODEL_KEY_ENV}`)
}

/** dsh 的错误怎么修：key 在哪设置、模型接口是哪个主机。 */
export const FAILURE_HINTS: FailureHint[] = [
  {
    test: /\b401\b|unauthori[sz]ed|invalid[ _-]?api[ _-]?key|authentication/i,
    fix: `DeepSeek API key 无效或过期：在 Web 的「凭据」页更新 ${MODEL_KEY_CREDENTIAL}，或改启动平台的环境变量 ${MODEL_KEY_ENV} 后重启平台`,
  },
  { test: /\b402\b|insufficient[ _]balance|余额/i, fix: 'DeepSeek 账户余额不足：充值后重试' },
  {
    test: /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up|network|(connection|socket|other side) closed/i,
    fix: `连不上模型服务：检查平台所在机器的网络和代理设置（能否访问 ${OFFICIAL_MODEL_HOST}，或 EOS_MODEL_BASE_URL 指向的地址）`,
  },
  { test: /runtime exited|process (exited|terminated)|exited with code|SIGKILL|SIGTERM|进程(退出|崩溃)|进程.*被关闭/i, fix: 'agent 进程意外退出：直接重试；反复出现时看日志里 dsh 的报错' },
]

export const dsh: ExecutorKind = {
  name: 'dsh',
  capabilities: CAPABILITIES,
  modelKey: MODEL_KEY,
  failureHints: FAILURE_HINTS,
  create: ctx => {
    const bin = dshEntry(ctx.env, ctx.root)
    if (bin === undefined) throw new Error('找不到 dsh，先在仓库目录运行 npm install')
    return new DshExecutor({
      dshHome: join(ctx.dataDir, 'dsh'),
      dshBin: bin,
      modelKey: () => currentKey(ctx),
      env: ctx.env,
      // dsh 以 agent 的用户运行时，会话目录只有它能读。
      ...(ctx.agentUser === undefined ? {} : { readSessionLog: readSessionLogAs(ctx.agentUser, SESSION_LOG_FILE) }),
    })
  },
  health: ctx => dshHealth(dshFacts(ctx)),
}
