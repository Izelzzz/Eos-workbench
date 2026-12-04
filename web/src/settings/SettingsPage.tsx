// 设置页原型：模型服务、执行器、Git 令牌、代码托管四段，一页往下排。数据是假的，保存只改页面上的状态
import { useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  ChevronRightIcon,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  MoreIcon,
  PlusIcon,
  Select,
} from "../ui/index.ts";
import {
  EXECUTORS,
  FORGE,
  GIT_TOKENS,
  PROTOCOL,
  SERVICES,
  type ExecutorRow,
  type GitToken,
  type KeyState,
  type Protocol,
  type Service,
} from "./mock.ts";

/** 一段：小号灰色标题，右边可以放一个操作；下面是用细线分开的行 */
function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col">
      <div className="flex h-8 items-center justify-between pb-2">
        <h2 className="m-0 text-sm font-medium text-ink-2">{title}</h2>
        {action}
      </div>
      <div className="flex flex-col border-b border-line">{children}</div>
    </section>
  );
}

function Row({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-3.5",
        className,
      )}
      {...props}
    />
  );
}

/** 一行的左边：名字和一行灰色的补充 */
function Lead({
  name,
  sub,
  badge,
}: {
  name: string;
  sub?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-48 flex-col">
      <span className="flex items-center gap-2 font-medium text-ink">
        {name}
        {badge}
      </span>
      {sub !== undefined && (
        <span className="truncate text-sm text-ink-3">{sub}</span>
      )}
    </div>
  );
}

const keyText = (k: KeyState): ReactNode =>
  k.kind === "saved" ? (
    <span className="text-sm text-ink-2">已保存 · {k.when}</span>
  ) : k.kind === "env" ? (
    <span className="text-sm text-ink-2">
      来自环境变量 <span className="font-mono text-xs">{k.name}</span>
    </span>
  ) : (
    <span className="text-sm text-ink-3">没有 key</span>
  );

function AddButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      <PlusIcon />
      {children}
    </Button>
  );
}

/** 填写或更换一个密钥的对话框：值只写不读 */
function SecretDialog({
  title,
  label,
  note,
  open,
  onClose,
  onSave,
}: {
  title: string;
  label: string;
  note?: string;
  open: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  const [value, setValue] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setValue("");
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            保存后不再显示，只能更换或删除。
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="secret">{label}</FieldLabel>
          <Input
            id="secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          {note !== undefined && <FieldDescription>{note}</FieldDescription>}
        </Field>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            disabled={value.trim() === ""}
            onClick={() => {
              setValue("");
              onSave();
            }}
          >
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Services({
  services,
  setServices,
}: {
  services: Service[];
  setServices: (s: Service[]) => void;
}) {
  const [editing, setEditing] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [tested, setTested] = useState<string>();
  const [draft, setDraft] = useState({
    name: "",
    host: "",
    protocol: "openai" as Protocol,
    key: "",
  });
  const current = services.find((s) => s.id === editing);
  const patch = (id: string, key: KeyState) =>
    setServices(services.map((s) => (s.id === id ? { ...s, key } : s)));
  return (
    <Section
      title="模型服务"
      action={<AddButton onClick={() => setAdding(true)}>添加</AddButton>}
    >
      {services.map((s) => (
        <Row key={s.id}>
          <Lead name={s.name} sub={`${s.host} · ${PROTOCOL[s.protocol]}`} />
          {tested === s.id ? (
            <span className="text-sm text-ink-2">连接正常</span>
          ) : (
            keyText(s.key)
          )}
          {s.key.kind === "none" ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing(s.id)}
            >
              填写 key
            </Button>
          ) : (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${s.name} 的操作`}
                  />
                }
              >
                <MoreIcon />
              </MenuTrigger>
              <MenuContent className="min-w-40">
                <MenuItem onClick={() => setEditing(s.id)}>
                  {s.key.kind === "env" ? "在平台保存 key" : "更换 key"}
                </MenuItem>
                <MenuItem onClick={() => setTested(s.id)}>测试连接</MenuItem>
                {s.key.kind === "saved" && (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      className="text-destructive"
                      onClick={() => patch(s.id, { kind: "none" })}
                    >
                      删除 key
                    </MenuItem>
                  </>
                )}
              </MenuContent>
            </Menu>
          )}
        </Row>
      ))}
      <SecretDialog
        title={`${current?.name ?? ""} 的 API key`}
        label="API key"
        {...(current?.key.kind === "env"
          ? { note: "保存后用这里的 key，不再用环境变量里的。" }
          : {})}
        open={current !== undefined}
        onClose={() => setEditing(undefined)}
        onSave={() => {
          if (current !== undefined)
            patch(current.id, { kind: "saved", when: "刚刚" });
          setEditing(undefined);
        }}
      />
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>添加模型服务</DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="svc-name">名字</FieldLabel>
              <Input
                id="svc-name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="svc-protocol">接口类型</FieldLabel>
              <Select
                id="svc-protocol"
                value={draft.protocol}
                onChange={(e) =>
                  setDraft({ ...draft, protocol: e.target.value as Protocol })
                }
              >
                <option value="openai">{PROTOCOL.openai}</option>
                <option value="anthropic">{PROTOCOL.anthropic}</option>
              </Select>
              <FieldDescription>决定哪些执行器能用它。</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="svc-host">接口地址</FieldLabel>
              <Input
                id="svc-host"
                placeholder="https://"
                spellCheck={false}
                value={draft.host}
                onChange={(e) => setDraft({ ...draft, host: e.target.value })}
              />
              <FieldDescription>
                模型请求和 key 都会发到这个地址。
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="svc-key">API key</FieldLabel>
              <Input
                id="svc-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={draft.key}
                onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              取消
            </DialogClose>
            <Button
              disabled={draft.name.trim() === "" || draft.host.trim() === ""}
              onClick={() => {
                const host = draft.host
                  .replace(/^https?:\/\//, "")
                  .replace(/\/.*$/, "");
                setServices([
                  ...services,
                  {
                    id: `custom-${services.length}`,
                    name: draft.name.trim(),
                    host,
                    protocol: draft.protocol,
                    key:
                      draft.key === ""
                        ? { kind: "none" }
                        : { kind: "saved", when: "刚刚" },
                    models: [],
                    builtin: false,
                  },
                ]);
                setDraft({ name: "", host: "", protocol: "openai", key: "" });
                setAdding(false);
              }}
            >
              添加
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

/** 一个执行器：收起时一行说清楚用哪家的哪个模型、几个角色在用；展开后改模型、看谁在用和自检 */
function Executor({
  ex,
  isDefault,
  services,
  onChange,
  onDefault,
}: {
  ex: ExecutorRow;
  isDefault: boolean;
  services: Service[];
  onChange: (e: ExecutorRow) => void;
  onDefault: () => void;
}) {
  const [open, setOpen] = useState(false);
  const usable = services.filter((s) => ex.speaks.includes(s.protocol));
  const service = services.find((s) => s.id === ex.service);
  const noKey = service === undefined || service.key.kind === "none";
  return (
    <div className="border-t border-line">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 border-0 bg-transparent px-0 py-3.5 text-left font-sans text-base leading-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
      >
        <Lead
          name={ex.name}
          badge={isDefault ? <Badge>默认</Badge> : undefined}
          sub={`${service?.name ?? "没有选模型服务"} · ${ex.model}`}
        />
        {noKey ? (
          <span className="text-sm text-destructive">
            不能用：{service?.name ?? "模型服务"} 没有 key
          </span>
        ) : (
          <span className="text-sm text-ink-2">
            {ex.roles.length} 个角色在用
          </span>
        )}
        <ChevronRightIcon
          className={cn(
            "flex-none text-ink-3 transition-transform duration-200 motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </button>
      <div
        className="collapsible"
        data-closed={open ? undefined : ""}
        inert={!open}
      >
        <div>
          <div className="flex flex-col gap-6 pt-1 pb-6">
            <div className="flex flex-col gap-4 sm:flex-row">
              <Field>
                <FieldLabel htmlFor={`${ex.id}-service`}>模型服务</FieldLabel>
                <Select
                  id={`${ex.id}-service`}
                  value={ex.service}
                  onChange={(e) => {
                    const next = services.find((s) => s.id === e.target.value);
                    onChange({
                      ...ex,
                      service: e.target.value,
                      model: next?.models[0] ?? "",
                    });
                  }}
                >
                  {usable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
                <FieldDescription>
                  只能用 {ex.speaks.map((p) => PROTOCOL[p]).join("、")}
                  的模型服务。
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${ex.id}-model`}>默认模型</FieldLabel>
                <Select
                  id={`${ex.id}-model`}
                  value={ex.model}
                  onChange={(e) => onChange({ ...ex, model: e.target.value })}
                >
                  {(service?.models ?? []).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
                <FieldDescription>角色没有另选模型时用它。</FieldDescription>
              </Field>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-ink">在用的角色</span>
                <a
                  href="#/conventions"
                  onClick={(e) => e.preventDefault()}
                  className="text-sm text-ink-2 underline decoration-ink-3 underline-offset-4 hover:text-ink"
                >
                  到团队约定里改
                </a>
              </div>
              <ul className="m-0 flex list-none flex-col p-0">
                {ex.roles.map((r) => (
                  <li
                    key={r.role}
                    className="flex flex-wrap items-baseline gap-x-4 py-1.5 text-sm"
                  >
                    <span className="w-24 flex-none text-ink">{r.role}</span>
                    <span className="min-w-0 flex-1 text-ink-3">
                      {r.workflows.length === 0
                        ? "不在工作流里"
                        : r.workflows.join("、")}
                    </span>
                    <span className="font-mono text-xs text-ink-2">
                      {r.model ?? "默认模型"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-ink">自检</span>
              <ul className="m-0 flex list-none flex-col p-0">
                {[
                  ...ex.checks,
                  {
                    name: "模型 key",
                    detail: noKey ? "没有" : `用 ${service.name} 的`,
                  },
                ].map((c) => (
                  <li
                    key={c.name}
                    className="flex items-baseline gap-x-4 py-1.5 text-sm"
                  >
                    <span className="w-24 flex-none text-ink-3">{c.name}</span>
                    <span
                      className={
                        noKey && c.name === "模型 key"
                          ? "text-destructive"
                          : "text-ink-2"
                      }
                    >
                      {c.detail}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {!isDefault && (
              <div>
                <Button variant="outline" size="sm" onClick={onDefault}>
                  设为默认执行器
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function GitTokens() {
  const [tokens, setTokens] = useState<GitToken[]>(GIT_TOKENS);
  const [editing, setEditing] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [host, setHost] = useState("");
  const [value, setValue] = useState("");
  return (
    <Section
      title="Git 令牌"
      action={<AddButton onClick={() => setAdding(true)}>添加</AddButton>}
    >
      {tokens.length === 0 && (
        <Row className="text-sm text-ink-3">还没有令牌</Row>
      )}
      {tokens.map((t) => (
        <Row key={t.host}>
          <Lead name={t.host} />
          <span className="text-sm text-ink-2">已保存 · {t.when}</span>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${t.host} 令牌的操作`}
                />
              }
            >
              <MoreIcon />
            </MenuTrigger>
            <MenuContent className="min-w-40">
              <MenuItem onClick={() => setEditing(t.host)}>更换令牌</MenuItem>
              <MenuSeparator />
              <MenuItem
                className="text-destructive"
                onClick={() =>
                  setTokens(tokens.filter((x) => x.host !== t.host))
                }
              >
                删除令牌
              </MenuItem>
            </MenuContent>
          </Menu>
        </Row>
      ))}
      <SecretDialog
        title={`${editing ?? ""} 的令牌`}
        label="令牌"
        open={editing !== undefined}
        onClose={() => setEditing(undefined)}
        onSave={() => {
          setTokens(
            tokens.map((t) =>
              t.host === editing ? { ...t, when: "刚刚" } : t,
            ),
          );
          setEditing(undefined);
        }}
      />
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>添加 Git 令牌</DialogTitle>
            <DialogDescription>
              保存后不再显示，只能更换或删除。
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="git-host">主机</FieldLabel>
              <Input
                id="git-host"
                placeholder="例如 gitlab.example.com"
                spellCheck={false}
                value={host}
                onChange={(e) => setHost(e.target.value.trim())}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="git-token">令牌</FieldLabel>
              <Input
                id="git-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              <FieldDescription>要有推送分支和开 PR 的权限。</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>
              取消
            </DialogClose>
            <Button
              disabled={host === "" || value.trim() === ""}
              onClick={() => {
                setTokens([
                  ...tokens.filter((t) => t.host !== host),
                  { host, when: "刚刚" },
                ]);
                setHost("");
                setValue("");
                setAdding(false);
              }}
            >
              添加
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function Forge() {
  const [authorized, setAuthorized] = useState(true);
  return (
    <Section title="代码托管">
      <Row>
        <Lead name="GitHub App" sub={`${FORGE.host} · ${FORGE.app}`} />
        <span className="text-sm text-ink-2">已注册 · {FORGE.appWhen}</span>
        <Button variant="outline" size="sm">
          安装到仓库
        </Button>
      </Row>
      <Row>
        <Lead
          name="账号授权"
          sub={
            authorized
              ? `@${FORGE.login} · PR 的作者是这个人`
              : "没人授权时，PR 的作者是 App"
          }
        />
        {authorized ? (
          <>
            <span className="text-sm text-ink-2">
              已授权 · {FORGE.loginWhen}
            </span>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="账号授权的操作"
                  />
                }
              >
                <MoreIcon />
              </MenuTrigger>
              <MenuContent className="min-w-40">
                <MenuItem>换一个人授权</MenuItem>
                <MenuSeparator />
                <MenuItem
                  className="text-destructive"
                  onClick={() => setAuthorized(false)}
                >
                  撤销授权
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAuthorized(true)}
          >
            用 {FORGE.host} 账号授权
          </Button>
        )}
      </Row>
      <p className="m-0 border-t border-line py-3 text-sm text-ink-3">
        推送和开 PR 时依次用：账号授权、App、Git 令牌。
      </p>
    </Section>
  );
}

export function SettingsPage() {
  const [services, setServices] = useState(SERVICES);
  const [executors, setExecutors] = useState(EXECUTORS);
  const [def, setDef] = useState(EXECUTORS[0]!.id);
  return (
    <div className="mx-auto flex max-w-180 flex-col gap-10 pb-16">
      <h1 className="m-0 text-sm font-medium text-ink-2">设置</h1>
      <Services services={services} setServices={setServices} />
      <Section title="执行器">
        {executors.map((ex) => (
          <Executor
            key={ex.id}
            ex={ex}
            isDefault={ex.id === def}
            services={services}
            onChange={(n) =>
              setExecutors(executors.map((e) => (e.id === n.id ? n : e)))
            }
            onDefault={() => setDef(ex.id)}
          />
        ))}
      </Section>
      <GitTokens />
      <Forge />
    </div>
  );
}
