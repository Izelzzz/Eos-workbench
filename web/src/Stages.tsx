// 时长构成的横条：一个阶段的时长分成 agent、检查、等用户等几部分，按最长的阶段等比例画。统计页（Insights）用。
import type { TaskDetail } from './api.ts'
import { duration } from './format.ts'

type Metrics = TaskDetail['metrics']
type Stage = Metrics['stages'][number]

/** 时长的组成部分：顺序就是横条从左到右的顺序。 */
export const PARTS = [
  { key: 'agentMs', label: 'agent', cls: 'p-agent' },
  { key: 'runningMs', label: '运行中', cls: 'p-running' },
  { key: 'checkMs', label: '检查', cls: 'p-check' },
  { key: 'waitUserMs', label: '等用户', cls: 'p-wait' },
  { key: 'blockedMs', label: '阻塞', cls: 'p-blocked' },
  { key: 'overheadMs', label: '平台开销', cls: 'p-overhead' },
] as const

/** 时长构成横条：宽度按 max 等比例。 */
export const Bar = (props: { stage: Pick<Stage, (typeof PARTS)[number]['key'] | 'wallMs'>; max: number }) => (
  <div className="stage-bar" style={{ width: `${props.max === 0 ? 0 : (props.stage.wallMs / props.max) * 100}%` }}>
    {PARTS.map(p => props.stage[p.key] > 0 && <span key={p.key} className={p.cls} style={{ flexGrow: props.stage[p.key] }} title={`${p.label} ${duration(props.stage[p.key])}`} />)}
  </div>
)
