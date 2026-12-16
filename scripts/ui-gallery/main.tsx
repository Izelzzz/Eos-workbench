/// <reference types="vite/client" />
// 基础组件样张：只给 scripts/web-ui-gallery.ts 截图和操作用，不进网页构建。
// 引入和网页一样的样式（令牌、工具类、现有页面的 styles.css），确认组件在真实的层叠顺序下显示正确。
import { type ReactNode, StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../web/src/index.css'
import '../../web/src/styles.css'
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Commit,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DisclosureButton,
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  SecretInput,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  ChevronDownIcon,
  ChevronRightIcon,
  InfoList,
  InfoRow,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Note,
  Option,
  OptionGroup,
  OptionOther,
  Segmented,
  SegmentedItem,
  SegmentedList,
  SegmentedPanel,
  StageBar,
  Steps,
  TaskList,
  TaskRow,
} from '../../web/src/ui/index.ts'

// 样张本身的布局用内联样式（scripts/ 不在 Tailwind 的扫描范围里），取值引用令牌
const page = { display: 'flex', flexDirection: 'column', gap: 44, maxWidth: 700, margin: '0 auto', padding: '40px 16px' } as const
const row = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const
const stack = { display: 'flex', flexDirection: 'column', gap: 12 } as const
const meta = { display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-code)', color: 'var(--ink-3)' } as const

/** 区块标题：小号灰字，不抢内容 */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={stack}>
      <h3 style={{ margin: 0, fontSize: 'var(--text-sm)', fontWeight: 'var(--font-weight-medium)', color: 'var(--ink-2)' }}>{title}</h3>
      {children}
    </section>
  )
}

function Gallery() {
  const [confirmed, setConfirmed] = useState(0)
  return (
    <main style={page}>
      {/* 一屏只有一张浮起来的卡片：和设计稿里「等你处理」的当前卡片对照 */}
      <Card>
        <CardHeader>
          <div style={meta}>
            <span style={{ color: 'var(--accent)' }}>提问</span>
            <span>·</span>
            <span>eos-workbench</span>
            <span>·</span>
            <span>规格阶段</span>
            <span>·</span>
            <span>12 分钟前</span>
          </div>
          <CardTitle>导出任务列表为 CSV</CardTitle>
          <CardDescription>规格 agent 在写验收标准。你的需求里有两处没有说：导出的范围，和文件的编码。</CardDescription>
        </CardHeader>
        <CardContent style={stack}>
          <Steps
            steps={[
              { key: 'scope', label: '范围', state: 'current' },
              { key: 'enc', label: '编码', state: 'todo' },
              { key: 'sum', label: '汇总', state: 'todo' },
            ]}
          />
          <OptionGroup name="scope" legend="导出时要不要包含已中止的任务？" defaultValue={{ kind: 'option', value: 'all' }}>
            <Option value="all" title="包含，并加一列「状态」" badge={<Badge>推荐</Badge>} description="和列表页看到的一致；要排除时在表格里按状态筛掉" />
            <Option value="none" title="不包含" description="导出的行数会和列表页不一样" />
            <Option value="ask" title="导出时让人选" description="多一个选项，范围变大" />
            <OptionOther placeholder="其他…" />
          </OptionGroup>
        </CardContent>
        <CardFooter>
          <Button>
            继续
            <ChevronRightIcon width={14} height={14} />
          </Button>
        </CardFooter>
      </Card>

      <Section title="下拉、分段切换">
        <div style={row}>
          <Menu>
            <MenuTrigger render={<Button variant="ghost" size="sm" />}>
              1 / 3 导出任务列表为 CSV
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuContent>
              <MenuItem lead="1" current>
                导出任务列表为 CSV
              </MenuItem>
              <MenuItem lead="2" trail="评审通过">
                任务列表支持按状态筛选
              </MenuItem>
              <MenuItem lead="3">doctor 的输出支持 JSON</MenuItem>
              <MenuSeparator />
              <MenuItem>全部任务</MenuItem>
            </MenuContent>
          </Menu>
        </div>
        <Segmented defaultValue="log">
          <SegmentedList>
            <SegmentedItem value="log">过程</SegmentedItem>
            <SegmentedItem value="diff">改动</SegmentedItem>
          </SegmentedList>
          <SegmentedPanel value="log">
            <InfoList>
              <InfoRow label="改动">6 个文件，+142 −18</InfoRow>
              <InfoRow label="测试">通过，第 2 轮</InfoRow>
              <InfoRow label="评审">通过，提了 2 条建议，都已改</InfoRow>
            </InfoList>
          </SegmentedPanel>
          <SegmentedPanel value="diff">
            <Note>
              改了 <b>src/tasks/export.ts</b> 和它的测试。
            </Note>
          </SegmentedPanel>
        </Segmented>
      </Section>

      <Section title="展开的整行">
        <Disclosure />
      </Section>

      <Section title="阶段条">
        <StageBar
          stages={[
            { key: 'plan', label: '规格', state: 'done' },
            { key: 'build', label: '开发', state: 'done' },
            { key: 'test', label: '测试', state: 'current' },
            { key: 'review', label: '评审', state: 'todo' },
            { key: 'ship', label: '交付', state: 'todo' },
          ]}
        />
      </Section>

      <Section title="进行中的任务">
        <TaskList>
          <TaskRow name="导出任务列表为 CSV" total={5} done={0} waiting state="规格 · 等你回答" onSelect={() => {}} />
          <TaskRow name="任务列表支持按状态筛选" total={5} done={4} waiting state="评审通过 · 等你验收" />
          <TaskRow name="统计页增加按仓库筛选" total={5} done={2} state="测试 · 第 2 轮" onSelect={() => {}} />
          <TaskRow name="升级 vite 到最新的小版本" total={5} done={4} state="交付 · 正在推送" />
        </TaskList>
      </Section>

      <Section title="表单">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="g-name">App 名字</FieldLabel>
            <Input id="g-name" defaultValue="eos-team" spellCheck={false} />
            <FieldDescription>最多 34 个字符，不能和 GitHub 上已有的 App 重名。</FieldDescription>
          </Field>
          <Field data-invalid>
            <FieldLabel htmlFor="g-org">组织</FieldLabel>
            <Input id="g-org" aria-invalid defaultValue="no such org" />
            <FieldError>找不到这个组织，检查拼写或留空。</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="g-key">API key</FieldLabel>
            <SecretInput id="g-key" defaultValue="gallery-fake-value" />
          </Field>

          <Field>
            <FieldLabel htmlFor="g-flow">工作流</FieldLabel>
            <Select id="g-flow" defaultValue="feature">
              <option value="feature">feature</option>
              <option value="feature-pr">feature-pr</option>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="g-req">需求</FieldLabel>
            <Textarea id="g-req" rows={3} placeholder="例如：给 sum 加上参数校验…" />
          </Field>
        </FieldGroup>
        <div style={row}>
          <Button variant="outline">稍后</Button>
          <Button>保存</Button>
        </div>
      </Section>

      <Section title="按钮">
        <div style={row}>
          <Button>主操作</Button>
          <Button variant="outline">次要</Button>
          <Button variant="destructive">删除</Button>
          <Button variant="ghost" size="sm">
            文字按钮
          </Button>
          <Button variant="link">查看日志</Button>
          <Button disabled>正在保存…</Button>
        </div>
      </Section>

      <Section title="标签">
        <div style={row}>
          <Badge>推荐</Badge>
          <Badge variant="accent">等你处理</Badge>
          <Badge variant="outline">dsh</Badge>
          <Badge variant="running">进行中</Badge>
          <Badge variant="success">完成</Badge>
          <Badge variant="warning">等验收</Badge>
          <Badge variant="destructive">失败</Badge>
          <Badge variant="pending">未开始</Badge>
        </div>
      </Section>

      <Section title="提交">
        <div style={row}>
          <Commit sha="88638e990990c4d3f6a1b2e7f0a9c8d7e6b5a4f3" />
        </div>
      </Section>

      <Section title="提示">
        <Alert>
          <AlertDescription>导出的行数会和列表页不一样。</AlertDescription>
        </Alert>
        <Alert variant="success">
          <AlertTitle>已保存</AlertTitle>
        </Alert>
        <Alert variant="warning">
          <AlertTitle>加密凭据用的密钥用不了</AlertTitle>
          <AlertDescription>保存后存不了凭据。</AlertDescription>
        </Alert>
        <Alert variant="destructive">
          <AlertTitle>推送失败</AlertTitle>
          <AlertDescription>令牌没有这个仓库的写权限。</AlertDescription>
        </Alert>
      </Section>

      <Section title="表格">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>任务</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>需求</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>t261128065144in1</TableCell>
              <TableCell>
                <Badge variant="success">完成</Badge>
              </TableCell>
              <TableCell>给 sum 加上参数校验，非数字时抛 TypeError</TableCell>
            </TableRow>
            <TableRow>
              <TableCell>t261128070101ab2</TableCell>
              <TableCell>
                <Badge variant="running">进行中</Badge>
              </TableCell>
              <TableCell>README 补用法示例</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Section>

      <Section title="对话框">
        <div style={row}>
          <Dialog>
            <DialogTrigger render={<Button variant="destructive" />}>删除凭据</DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>删除 github.com 的令牌？</DialogTitle>
                <DialogDescription>删除后，用到它的任务推送会失败，直到重新保存。</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
                <DialogClose render={<Button variant="destructive" />} onClick={() => setConfirmed(n => n + 1)}>
                  删除
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <span id="confirmed">已确认 {confirmed} 次</span>
          <Button id="bare-ghost" variant="ghost" size="sm">
            在页面底色上的文字按钮
          </Button>
          <Button id="bare-link" variant="link">
            链接按钮
          </Button>
        </div>
      </Section>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
)

function Disclosure() {
  const [open, setOpen] = useState(true)
  return (
    <div>
      <DisclosureButton open={open} onClick={() => setOpen(!open)}>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">dsh</span>
          <span className="text-sm text-ink-3">DeepSeek · deepseek-flash</span>
        </span>
        <span className="text-sm text-ink-2">4 个角色在用</span>
      </DisclosureButton>
      <div className="collapsible" data-closed={open ? undefined : ''} inert={!open}>
        <div>
          <p className="m-0 pb-4 text-sm text-ink-2">展开后的内容</p>
        </div>
      </div>
    </div>
  )
}
