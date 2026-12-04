// 设置页原型的假数据。模型名、主机、角色的分配都是示意
export type KeyState =
  | { kind: "saved"; when: string }
  | { kind: "env"; name: string }
  | { kind: "none" };
export type Protocol = "openai" | "anthropic";
export type Service = {
  id: string;
  name: string;
  host: string;
  protocol: Protocol;
  key: KeyState;
  models: string[];
  builtin: boolean;
};
export type RoleUse = { role: string; workflows: string[]; model?: string };
export type Check = { name: string; detail: string };
export type ExecutorRow = {
  id: string;
  name: string;
  about: string;
  speaks: Protocol[];
  service: string;
  model: string;
  roles: RoleUse[];
  checks: Check[];
};

export const PROTOCOL: Record<Protocol, string> = {
  openai: "OpenAI 兼容",
  anthropic: "Anthropic 兼容",
};

export const SERVICES: Service[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    host: "api.deepseek.com",
    protocol: "openai",
    key: { kind: "saved", when: "3 天前" },
    models: ["deepseek-flash", "deepseek-reasoner"],
    builtin: true,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    host: "api.anthropic.com",
    protocol: "anthropic",
    key: { kind: "env", name: "ANTHROPIC_API_KEY" },
    models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
    builtin: true,
  },
  {
    id: "xai",
    name: "xAI",
    host: "api.x.ai",
    protocol: "openai",
    key: { kind: "none" },
    models: ["grok-4", "grok-4-fast"],
    builtin: false,
  },
];

export const EXECUTORS: ExecutorRow[] = [
  {
    id: "dsh",
    name: "DeepSeek Harness",
    about: "dsh 0.9.2",
    speaks: ["openai"],
    service: "deepseek",
    model: "deepseek-flash",
    roles: [
      { role: "开发", workflows: ["标准流程", "功能开发"] },
      {
        role: "评审",
        workflows: ["标准流程", "功能开发"],
        model: "deepseek-reasoner",
      },
      { role: "改进", workflows: [] },
    ],
    checks: [
      { name: "安装", detail: "dsh 0.9.2" },
      { name: "沙箱", detail: "bwrap 可用" },
    ],
  },
  {
    id: "claude-code",
    name: "Claude Code",
    about: "Claude Agent SDK 0.3.1",
    speaks: ["anthropic"],
    service: "anthropic",
    model: "claude-sonnet-5-5",
    roles: [
      { role: "规格", workflows: ["功能开发"] },
      { role: "对话代理人", workflows: [] },
    ],
    checks: [
      { name: "安装", detail: "Claude Agent SDK 0.3.1" },
      { name: "沙箱", detail: "Landlock 可用" },
    ],
  },
];

export type GitToken = { host: string; when: string };
export const GIT_TOKENS: GitToken[] = [{ host: "github.com", when: "2 周前" }];

export const FORGE = {
  host: "github.com",
  app: "eos-team-7f3a",
  appWhen: "1 个月前",
  login: "lin-dev",
  loginWhen: "5 小时前",
};
