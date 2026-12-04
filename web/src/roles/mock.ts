// 角色（Agent 模板）页原型的假数据。执行器、模型、版本号都是示意
export type ExecutorOption = { id: string; name: string; defaultModel: string; models: string[]; /** 做不到的事：角色用到时不能选它 */ noSkills?: boolean }

/** 第一个是平台的默认执行器。最后一个是假想的，只为演示「执行器做不到」时的提示 */
export const EXECUTORS: ExecutorOption[] = [
  { id: 'dsh', name: 'DeepSeek Harness', defaultModel: 'deepseek-flash', models: ['deepseek-flash', 'deepseek-reasoner'] },
  { id: 'claude-code', name: 'Claude Code', defaultModel: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'] },
  { id: 'demo', name: '示意：不支持技能的执行器', defaultModel: 'demo-model', models: ['demo-model'], noSkills: true },
]

export type Role = { name: string; label: string; version: number; updated: string; usedIn: string[]; yaml: string }

export const ROLES: Role[] = [
  {
    name: 'spec-writer',
    label: '规格',
    version: 3,
    updated: '5 天前',
    usedIn: ['标准流程 · 规格'],
    yaml: `name: spec-writer
description: 规格作者：把需求整理成可执行、可验证的规格，只写 docs/ 下的规格文件。
executor: claude-code
write: worktree
writePaths: [docs/**]
tools:
  deny: [subagent, schedule]
prompt: |
  你是资深技术负责人，负责把需求整理成可执行、可验证的规格。
  - 先阅读仓库里相关的代码，弄清现状，再写规格。只写 docs/ 下的规格文件，不要修改代码。
  - 需求有歧义、而且会影响做法时，用提问工具问用户，不要自己猜。
`,
  },
  {
    name: 'developer',
    label: '开发',
    version: 4,
    updated: '2 天前',
    usedIn: ['标准流程 · 开发', '标准流程 · 测试'],
    yaml: `name: developer
description: 开发：按规格实现并补测试，只改代码、测试和改动说明。
write: worktree
writePaths: [src/**, test/**, tests/**, docs/changes.md, package.json, package-lock.json]
tools:
  deny: [subagent, schedule]
skills: [write-changes]
prompt: |
  你是严谨的软件工程师，在当前目录（一个独立的 git worktree）里按规格实现需求。
  - 只在当前目录内修改文件，不做规格之外的改动；为改动补充或更新测试。
  - 收到测试失败、检查失败或评审意见时逐条处理：要么修改，要么带着理由说明为什么不改。
  - 每次回复最后简要说明：改了什么、为什么、怎么验证的。
`,
  },
  {
    name: 'reviewer',
    label: '评审',
    version: 2,
    updated: '3 周前',
    usedIn: ['标准流程 · 评审'],
    yaml: `name: reviewer
description: 评审：独立核对改动是否满足规格，只读。
model: deepseek-reasoner
effort: high
write: none
tools:
  deny: [subagent, schedule, web]
prompt: |
  你是独立的代码评审者，没有参与开发，只根据规格和代码改动做判断。不要修改任何文件。
  - 在当前目录用 git diff 和 git log 查看改动，必要时阅读源文件、运行测试。
  - 逐条核对规格里的验收标准；检查正确性、边界情况、错误处理和测试覆盖。
  - 只报告真实存在的问题，风格偏好不算问题。开发反驳时认真判断，理由成立就接受。
`,
  },
  {
    name: 'assistant',
    label: '对话代理人',
    version: 6,
    updated: '昨天',
    usedIn: ['对话'],
    yaml: `name: assistant
description: 对话：和用户多轮对话，回答关于平台上的工作流、约定、模板、技能和任务的问题。
executor: claude-code
write: none
tools:
  deny: [web, subagent, bash, schedule, todo, goal]
prompt: |
  你是 Eos 平台里的对话助手。用户是使用这个平台的研发团队成员。
  - 需要平台上的信息时，用平台提供的只读工具去读，不要凭印象回答。读不到的就直说读不到。
`,
  },
  {
    name: 'improver',
    label: '改进',
    version: 1,
    updated: '1 个月前',
    usedIn: ['改进提案'],
    yaml: `name: improver
description: 改进：从任务里程序归纳的证据出发，提出团队约定的修改提案，只读、不用工具。
effort: high
write: none
tools:
  deny: [web, subagent, bash, schedule, todo, goal]
prompt: |
  你负责改进团队的研发约定。
  - 只根据给出的证据提出修改；证据不足以支持的修改不要提。没有值得改的就返回空列表。
`,
  },
]

/** 读 YAML 顶层的一行 key: value；没有这一行时 undefined */
export const field = (yaml: string, key: string): string | undefined => new RegExp(`^${key}:[ \\t]*(\\S.*?)[ \\t]*$`, 'm').exec(yaml)?.[1]

/** 改 YAML 顶层的一行：value 是 undefined 时删掉这一行；原来没有时加在 description 那一行后面 */
export const setField = (yaml: string, key: string, value: string | undefined): string => {
  const line = new RegExp(`^${key}:.*\\n`, 'm')
  if (value === undefined) return yaml.replace(line, '')
  if (line.test(yaml)) return yaml.replace(line, `${key}: ${value}\n`)
  if (key !== 'executor' && /^executor:.*\n/m.test(yaml)) return yaml.replace(/^(executor:.*\n)/m, `$1${key}: ${value}\n`)
  return /^description:.*\n/m.test(yaml) ? yaml.replace(/^(description:.*\n)/m, `$1${key}: ${value}\n`) : `${key}: ${value}\n${yaml}`
}
