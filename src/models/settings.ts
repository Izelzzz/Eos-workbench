// 设置页上的模型选择：默认执行器、每个执行器用哪家模型服务和默认模型、添加的模型服务。
// 存在平台的数据库（eos.db）里一张单独的表，单独的连接；读出时在这里解析，内部只用解析过的类型。
// 选择怎么生效（每次调用时按当时的设置取）见 choice.ts；执行器的名字只作为数据出现，这里不认识任何一个执行器。
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { checkBaseUrl, MODEL_APIS, type ModelApi } from './services.ts'

/** 添加的模型服务：key 存在凭据存储里，凭据名由 id 定（customCredential），没有环境变量。 */
export type CustomService = { id: string; name: string; api: ModelApi; baseUrl: string }
/** 一个执行器的选择：用哪家模型服务、默认模型。不写的用执行器自己声明的默认值。 */
export type ExecutorChoice = { service?: string; model?: string }
export type ModelSettings = { defaultExecutor?: string; executors: Record<string, ExecutorChoice>; services: CustomService[] }

export const EMPTY: ModelSettings = { executors: {}, services: [] }

/** 最多添加几家模型服务。 */
export const MAX_SERVICES = 50

/** 添加的服务的 id：custom- 加 8 位十六进制。 */
export const CUSTOM_ID = /^custom-[0-9a-f]{8}$/
export const newServiceId = (): string => `custom-${randomBytes(4).toString('hex')}`
/** 添加的服务的 key 在凭据存储里的名字。 */
export const customCredential = (id: string): string => `model-service.${id}`

/** 模型名：模型服务的接口认的标识（例如 deepseek-flash、claude-sonnet-5-5），不含空白和控制字符。 */
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/

const schema = z.object({
  defaultExecutor: z.string().min(1).max(64).optional(),
  executors: z.record(z.string().min(1).max(64), z.object({ service: z.string().min(1).max(64).optional(), model: z.string().regex(MODEL_NAME).optional() }).strict()),
  services: z
    .array(
      z
        .object({
          id: z.string().regex(CUSTOM_ID),
          name: z.string().min(1).max(40),
          api: z.enum(MODEL_APIS as [ModelApi, ...ModelApi[]]),
          baseUrl: z
            .string()
            .min(1)
            .max(2048)
            // 读出时再核对一次地址：手改或旧版本写的 http 地址不能让 key 明文发出去
            .refine(u => {
              try {
                return checkBaseUrl(u, '接口地址') === u
              } catch {
                return false
              }
            }, '添加的模型服务的接口地址不合规'),
        })
        .strict(),
    )
    .max(MAX_SERVICES),
})

/** 解析存着的设置。格式不对时（例如别的版本写的）返回原因，调用方当作没有设置并报出来。 */
export const parseSettings = (raw: string): { ok: true; settings: ModelSettings } | { ok: false; error: string } => {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return { ok: false, error: '模型设置不是合法的 JSON' }
  }
  const r = schema.safeParse(value)
  if (!r.success) return { ok: false, error: `模型设置的格式不对：${r.error.issues[0]?.message ?? ''}` }
  const s = r.data
  return {
    ok: true,
    settings: {
      ...(s.defaultExecutor === undefined ? {} : { defaultExecutor: s.defaultExecutor }),
      executors: Object.fromEntries(
        Object.entries(s.executors).map(([k, v]) => [k, { ...(v.service === undefined ? {} : { service: v.service }), ...(v.model === undefined ? {} : { model: v.model }) }]),
      ),
      services: s.services,
    },
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS model_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);`

/** 读写模型设置。每次读都从数据库取：Web 上改了之后，下一次调用就用新的。 */
export class ModelSettingsStore {
  private readonly db: DatabaseSync

  constructor(
    path: string,
    private readonly now: () => number = Date.now,
  ) {
    this.db = new DatabaseSync(path, { timeout: 10_000 })
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec(SCHEMA)
  }

  close(): void {
    this.db.close()
  }

  /** 现在的设置。没有存过时是空的；存的格式不对时也当作空的，error 给出原因。 */
  read(): { settings: ModelSettings; error?: string } {
    const row = this.db.prepare('SELECT value FROM model_settings WHERE id = 1').get() as { value?: unknown } | undefined
    if (row === undefined) return { settings: EMPTY }
    const r = parseSettings(String(row.value))
    return r.ok ? { settings: r.settings } : { settings: EMPTY, error: r.error }
  }

  /**
   * 在一个事务里读、改、写：change 返回新的设置或者不能改的原因。
   * 存的格式不对时从空的设置改起（和读的时候一样当作没有设置），改完覆盖掉坏的那一行。
   */
  update(change: (s: ModelSettings) => { ok: true; settings: ModelSettings } | { ok: false; error: string }): { ok: true; settings: ModelSettings } | { ok: false; error: string } {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const r = change(this.read().settings)
      if (!r.ok) {
        this.db.exec('ROLLBACK')
        return r
      }
      // 写进去的必须读得回来：读不回来时下一次读会当作没有设置，等于悄悄清掉全部选择
      const back = parseSettings(JSON.stringify(r.settings))
      if (!back.ok) {
        this.db.exec('ROLLBACK')
        return { ok: false, error: back.error }
      }
      this.db
        .prepare('INSERT INTO model_settings (id, value, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
        .run(JSON.stringify(r.settings), this.now())
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
}
