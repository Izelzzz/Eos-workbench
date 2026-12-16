// Web 接口返回的数据类型（纯类型，前端也引用）。
import type { CredentialInfo, CredentialKind } from '../credentials/types.ts'
import type { RemoteRepo } from '../forge/types.ts'
import type { TaskMetrics } from '../engine/metrics.ts'
import type { Report } from '../engine/report.ts'
import type { CheckLink, GatePhase, Question, TaskStatus } from '../engine/types.ts'
import type { ConventionKind, ConventionRow, ConventionsUsed, ConventionSummary, ProposalRow } from '../store/types.ts'
import type { Span } from '../trace/types.ts'
import type { Comparison } from '../engine/compare.ts'
import type { Signal } from '../engine/evidence.ts'
import type { Usage } from '../engine/types.ts'
import type { Refused } from '../improve/parse.ts'
import type { ChatDetail, ChatMetrics, ChatSummary, ProposalView, TaskProposalView } from '../chat/types.ts'
import type { FlowGraph, WorkflowChanges } from '../workflow/changes.ts'

/** 卡点上的一次验收结论。by：human 是人，否则是验收的角色。 */
export type GateDecision = { round: number; by: string; pass: boolean; comment: string; at: number }

/** 任务停在卡点上时，任务页要显示的内容。 */
export type GateInfo = {
  node: string
  /** 被验收的节点。 */
  with: string
  /** 验收人：human 是能访问平台的任何人，agent 是 role 角色的 agent。 */
  by: { kind: 'human' } | { kind: 'agent'; role: string }
  /** 验收人的说明（「任何能访问平台的人」「角色「rev」的 agent」）。 */
  approver: string
  /** 验收说明（模板里卡点的 task）。 */
  task: string
  round: number
  phase: GatePhase
  /** 正在等人验收：页面上可以通过或打回。 */
  waiting: boolean
  /** 被验收节点最新的产出。 */
  output?: string
  /** 这个卡点上已有的结论，按先后。 */
  decisions: GateDecision[]
}

/** 已完成的任务上的一次修正：第几次、交给哪个节点、内容、进行到哪、节点的回复和这次修正的提交改了哪些文件。 */
export type CorrectionInfo = {
  round: number
  node: string
  text: string
  at: number
  /** running：进行中；done：完成；failed：任务失败了，重试后接着做；aborted：任务中止，没做完。 */
  state: 'running' | 'done' | 'failed' | 'aborted'
  /** 这次修正里节点的每次回复（第一次是按修正修改，之后是检查没过时的修复），按先后。 */
  replies: string[]
  /** 这次修正的提交改到的文件。 */
  files: string[]
}

export type TaskDetail = {
  id: string
  status: TaskStatus
  workflow: string
  request: string
  position: string
  question?: Question
  /** 停在卡点上时才有。 */
  gate?: GateInfo
  /** 修正记录，按先后。 */
  corrections: CorrectionInfo[]
  /** 任务完成后可以提交修正的节点（agent 节点）；任务没完成时为空。 */
  correctable: string[]
  failure?: string
  /** 这个任务的日志文件（平台所在机器上的路径，只用来显示；内容用 /api/tasks/:id/log 看）。 */
  logPath: string
  /** 仓库、分支、worktree 都是平台所在机器上的路径，只用来显示。 */
  repo: string
  /** 任务来自托管平台上的仓库时：是哪个仓库（repo 是平台里的镜像）。 */
  remote?: RemoteRepo
  /** 检查产出的链接（推上去的分支、开出的 PR 等）：同一个地址只保留一条，按最后一次出现的先后排列。 */
  links: CheckLink[]
  branch: string
  worktree: string
  baseSha: string
  report: Report
  /** 按阶段的 token 和时长构成，进行中的部分算到服务端处理请求的时刻。 */
  metrics: TaskMetrics
  trace: Span
  /** 任务创建时的工作流快照画成的流程图（阶段画板用） */
  graph: FlowGraph
  /** 产出：工作流要求各阶段交出的文件（file 检查），按阶段的顺序 */
  outputs: { node: string; path: string; sections: string[] }[]
  /** 有 runner 进程正在跑这个任务（看锁文件）。为 false 时回答对话尽头的问题后需要 resume。 */
  runnerAlive: boolean
  /** 创建任务时用的团队约定版本（第 1 块之前创建的任务没有）。 */
  conventions?: ConventionsUsed
}

export type { FileChange, FileDiff, TaskChanges } from '../runner/changes.ts'

/** 回答：只有一个问题时给 text；agent 一次问了几个问题时给 answers（每个问题一个，按顺序） */
export type AnswerRequest = { questionId: string; text?: string; answers?: string[] }
export type AnswerResponse = { ok: true; resumeNeeded: boolean } | { ok: false; error: string }

/** 人在卡点上的结论：gate、round 指明验收的是哪一次（页面上看到的那一次），过期的被拒绝；打回时 comment 不能为空。 */
export type GateRequest = { gate: string; round: number; pass: boolean; comment: string }
/** resumeNeeded：结论记下了，但没有 runner 接着做（起不来），要点「继续」。 */
export type GateResponse = { ok: true; resumeNeeded: boolean } | { ok: false; error: string }

/** 已完成的任务上提交一条改正或补充，交给 node（agent 节点）。 */
export type CorrectRequest = { node: string; text: string }
export type CorrectResponse = { ok: true; resumeNeeded: boolean } | { ok: false; error: string }

export type CreateResponse = { ok: true; id: string } | { ok: false; error: string }
export type ActionResponse = { ok: true } | { ok: false; error: string }
export type WorkflowInfo = { name: string; version: number; description?: string; nodes: string[] }

/** 带位置的错误，例如 { path: 'nodes[2].with', message: '…' }。 */
export type FieldError = { path: string; message: string }

export type TemplateInfo = ConventionSummary & { description?: string; write?: 'none' | 'worktree' }
export type SkillInfo = ConventionSummary & { description?: string }
export type ConventionsResponse = { workflows: WorkflowInfo[]; docs: ConventionSummary[]; templates: TemplateInfo[]; skills: SkillInfo[] }
export type ConventionDetail = { kind: ConventionKind; name: string; versions: ConventionRow[] }
export type SaveConventionRequest = { content: string; note?: string; validateOnly?: boolean }
export type SaveConventionResponse = { ok: true; version?: number } | { ok: false; errors: FieldError[] } | { ok: false; error: string }

/** 提案列表的一行：latestVersion 是目标约定现在的最新版本（不等于 baseVersion 时批准会过期）。 */
export type ProposalInfo = ProposalRow & { latestVersion?: number }
/** 提案详情：带上提案基于的那一版内容（页面做新旧对比）和引用的证据原文（任务被删了的证据不在里面）。 */
export type ProposalDetail = ProposalInfo & { base?: ConventionRow; signals: Signal[]; comparison?: Comparison }
/** 一条已批准的提案和它生成的版本的前后对比。 */
export type ImprovementComparison = { proposal: { id: number; target: ProposalRow['target']; rationale: string; approvedAt: number }; comparison: Comparison }
export type GenerateRequest = { workflow: string; tasks?: string[] }
/** 生成的结果：created 入库的提案，refused 没入库的和原因，skipped 没有证据、没调用模型。 */
export type GenerateResponse =
  | { ok: true; created: ProposalRow[]; refused: Refused[]; skipped?: string; call?: { model?: string; usage: Usage; ms: number } }
  /** call：调用过模型之后才失败（调用了工具、回复无法解析）时带上用量和回复的开头。 */
  | { ok: false; error: string; call?: { model?: string; usage: Usage; ms: number; replyHead: string } }
export type DecideRequest = { note?: string } | { reason: string }
export type DecideResponse = { ok: true; proposal: ProposalRow } | { ok: false; error: string }

/**
 * 设置页的「Git 令牌」页签：usable 为 false 时加密凭据用的密钥用不了，只能列出和删除；hint 写明原因和怎么办。
 * stale：保存时用的是另一把密钥、现在读不出来的凭据，和怎么读回来。列表里没有凭据的值。
 */
export type CredentialsResponse = { usable: boolean; keyId?: string; hint?: string; stale: { name: string; explain: string }[]; items: CredentialInfo[] }
export type SaveCredentialRequest = { name: string; kind: CredentialKind; value: string }
export type SaveCredentialResponse = { ok: true } | { ok: false; error: string }
export type DeleteCredentialResponse = { ok: true } | { ok: false; error: string }

/** 托管平台 App（例如 GitHub App）的注册情况。name 是它在凭据存储里的名字；registered 是已经存了凭据。 */
export type ForgeAppInfo = {
  name: string
  host: string
  appNameMax: number
  /** error：凭据存着但读不出来（例如换过主密钥）时的原因 */
  registered?: { createdAt: number; updatedAt: number; installUrl?: string; error?: string }
  /**
   * 用户授权（OAuth）：托管平台支持时才有。authorized 是已经授权的人（error 是授权读不出来时的原因）；
   * unavailable 是现在不能发起授权的原因（例如 App 是早先注册的、没有 client id）。
   */
  user?: { authorized?: { login: string; createdAt: number; updatedAt: number } | { error: string }; unavailable?: string }
}
/** callbackUrl：注册完托管平台跳回的地址，就是浏览器现在访问平台用的地址加上回调路径。 */
export type ForgeAppsResponse = { usable: boolean; hint?: string; callbackUrl: string; apps: ForgeAppInfo[] }
export type RegisterAppRequest = { name: string; appName: string; org?: string }
/** 浏览器把 fields 作为表单字段 POST 到 action（托管平台的页面）。 */
export type AuthorizeUserResponse = { ok: true; url: string } | { ok: false; error: string }
/** warning：平台这边已经删掉了授权，但没能在托管平台上撤销（要用户自己去撤销）。 */
export type RevokeUserResponse = { ok: true; warning?: string } | { ok: false; error: string }
export type RegisterAppResponse = { ok: true; action: string; fields: Record<string, string> } | { ok: false; error: string }

/**
 * 对话页：对话记录、约定的提议（状态和权限按现在的平台状态算，见 src/chat/save.ts 的 viewProposal）、任务提议（可以创建时带确认码，
 * 见 src/chat/create.ts 的 viewTaskProposal）、任务用过的仓库（卡片上改仓库时选）和用量。
 */
/**
 * 提议改了什么（对话页的卡片用）：工作流是按阶段的改动（stages）和新版本的流程图（graph，画板用）；Agent 模板是按字段的改动（fields）。
 * 按现在的平台状态解析提议内容，解析不了时都没有。
 */
export type ProposalChanges = { stages?: WorkflowChanges; graph?: FlowGraph; fields?: string[] }

export type ChatView = ChatDetail & { proposals: (ProposalView & ProposalChanges)[]; taskProposals: TaskProposalView[]; repos: string[]; metrics: ChatMetrics }

/** 对话列表的一项：outcome 是办成了什么（建了哪些任务、保存了哪些约定、还有什么没处理），什么都没有时是空数组。 */
export type ChatListItem = ChatSummary & { outcome: string[] }

export type ArchiveChatResponse = { ok: true } | { ok: false; error: string }

/**
 * 发话接口按行推送（application/x-ndjson），一行一个：
 * - read：agent 开始读一次数据（工具名、参数）；read_failed：那次读取出错；
 * - text：agent 某一步写出的文字（最后一步就是回复）；
 * - done：这一轮结束。ok 时 chat 是对话 id；失败时 error 是原因（对话已经建了时也带 chat）。
 */
export type ChatStreamLine =
  | { type: 'read'; id: string; tool: string; args: string }
  | { type: 'read_failed'; id: string }
  | { type: 'text'; text: string }
  /** 两步之间没有进度时每 15 秒一行，免得反向代理把空闲的连接断开；页面忽略它。 */
  | { type: 'ping' }
  | { type: 'done'; ok: true; chat: string }
  | { type: 'done'; ok: false; error: string; chat?: string }

/** 保存一条提议。confirm：涉及权限改动时页面上显示的确认码（等于命令行的 --allow-permissions）。 */
export type SaveChatProposalRequest = { confirm?: string; note?: string }
export type SaveChatProposalResponse = { ok: true; version: number; permissions: string[] } | { ok: false; error: string; permissions?: string[]; code?: string }

/**
 * 按一条任务提议创建任务（建好就开始运行）。confirm：页面上的确认码；repo、workflow、request：人在卡片上改过的项，不给的用提议里的。
 * 接口：POST /api/chats/tasks/<任务提议号>/create。
 */
export type CreateChatTaskRequest = { confirm: string; repo?: string; workflow?: string; request?: string }
/** warning：任务建好了但没能开始运行（原因），页面带着 task 去任务页续跑。 */
export type CreateChatTaskResponse = { ok: true; task: string; warning?: string } | { ok: false; error: string }

/** 放弃一条提议（「不保存」）或任务提议（「不创建」）：POST /api/chats/proposals/<提议号>/drop、/api/chats/tasks/<任务提议号>/drop，请求体 {}。 */
export type DropChatProposalResponse = { ok: true } | { ok: false; error: string }

/** 发话的请求体（POST /api/chats）：不给 chat 是新建对话；给 revises（提议号）是请 agent 按这句话重提那条提议，这时不能给 chat（对话由提议决定）。 */
export type ChatSendRequest = { text: string; chat?: string; revises?: number }

// ---- 设置页：模型服务和执行器 ----

/** 一家模型服务的 key 状态：不含 key 的值。 */
export type KeyStatus = { kind: 'saved'; createdAt?: number; updatedAt?: number } | { kind: 'env'; name: string } | { kind: 'none' } | { kind: 'error'; error: string }

export type ServiceInfo = {
  id: string
  name: string
  api: string
  apiLabel: string
  /** 现在用的接口地址（环境变量改过时是改过的）。 */
  baseUrl: string
  /** 地址来自哪个环境变量（没改过时没有）。 */
  baseUrlEnv?: string
  /** 改地址的环境变量不合法时的原因：这家服务用不了。 */
  addressError?: string
  builtin: boolean
  key: KeyStatus
  /** 现在用这家的执行器。 */
  usedBy: string[]
}

/** 一个 Agent 模板用哪个执行器：inherited 表示模板没写执行器、跟着平台的默认值。 */
export type ExecutorUse = { template: string; executor: string; inherited?: true; model?: string; workflows: string[] }

export type HealthInfo = { name: string; status: 'ok' | 'warn' | 'fail'; detail: string; fix?: string }

export type ExecutorInfoResponse = {
  name: string
  api: string
  /** 用哪家模型服务；选的服务不在了时没有，serviceError 给出原因。 */
  service?: string
  serviceError?: string
  /** 现在的默认模型（设置里选的，否则执行器自己的）。 */
  model: string
  /** 执行器自己的默认模型。 */
  ownModel: string
  isDefault: boolean
  /** 模型服务有 key、地址可用。 */
  usable: boolean
  health: HealthInfo[]
  roles: ExecutorUse[]
}

export type SettingsResponse = {
  /** 存的设置读不出来时的原因（这时按没有设置显示）。 */
  error?: string
  apis: { api: string; label: string }[]
  services: ServiceInfo[]
  defaultExecutor: string
  executors: ExecutorInfoResponse[]
}

export type SettingsActionResponse = { ok: true; id?: string } | { ok: false; error: string }

/** 列模型（也是测试连接）：connected 表示连上了、key 也被接受，只是列不出模型。 */
export type ModelListResponse = { ok: true; models: string[] } | { ok: false; error: string; connected?: true }
