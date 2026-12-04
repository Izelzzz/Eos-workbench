// 凭据的主密钥：32 字节，平台用它加密保存凭据。两个来源：
// - 环境变量 EOS_MASTER_KEY（base64）：设置了就用它，不生成文件。读出来之后立刻从 process.env 里删掉，平台之后起的子进程都继承不到它。
//   想把钥匙和数据分开放的部署用这个。
// - 没有设置时：平台第一次启动时自己生成一把，存在数据目录的 secrets/master-key（目录 0700、文件 0600，只有平台用户能读），
//   以后每次启动都读它（key-file.ts）。
// 谁能读到它取决于部署方式：Docker 部署里 agent 和检查命令是别的用户，读不到；不用 Docker 时 agent 和平台同一个用户，能读到文件（ADR-005）。
import { createHash } from 'node:crypto'

export const MASTER_KEY_ENV = 'EOS_MASTER_KEY'

/** id：主密钥的指纹（sha256 的前 16 位十六进制），存在每条凭据上，用来认出"用别的主密钥加密的凭据"。 */
export type MasterKey = { readonly id: string; readonly key: Buffer }

/** 一段文字解析成主密钥的结果：空的算没有。 */
export type ParsedKey = { kind: 'ok'; key: MasterKey } | { kind: 'missing' } | { kind: 'invalid'; error: string }

/** 平台用的主密钥从哪来。file 时 path 是密钥文件；env 时 fileKeyId 是数据目录里那个自动生成的密钥的指纹（有的话），用来认出用它加密的凭据。 */
export type KeySource = { kind: 'env'; fileKeyId?: string } | { kind: 'file'; path: string; created: boolean }

/** 平台启动时得到的主密钥：可用（带来源），或者用不了（原因）。用不了时只能列出和删除凭据。 */
export type MasterKeyState = { kind: 'ok'; key: MasterKey; source: KeySource } | { kind: 'fail'; error: string }

/** 主密钥用不了时怎么办：eos doctor、Web 的凭据页和代码托管页、凭据存储的报错都用这一份。正常情况下平台自己生成，用户什么都不用做。 */
export const GENERATE_HINT = `平台用一把密钥加密保存凭据，没有设置 ${MASTER_KEY_ENV} 时自己生成、存在数据目录的 secrets/master-key 里。密钥用不了时，按 eos doctor「凭据主密钥」一项写的原因修好后重启平台：数据目录要能被平台写；密钥文件坏了又找不回原来的内容时，删掉 secrets 目录让平台重新生成，之前存的凭据要重新录入。设置了 ${MASTER_KEY_ENV} 时，它要是 32 字节、base64 编码的值：Docker 部署见 docs/deploy.md「把密钥和数据分开放」；直接运行时用 read -rs ${MASTER_KEY_ENV} 读入，只交给启动平台的那一条命令，不要写进文件或 shell 的启动配置`

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/** label：报错里怎么称呼这个值（环境变量名，或者密钥文件的路径）。 */
export const parseMasterKey = (raw: string | undefined, label = MASTER_KEY_ENV): ParsedKey => {
  const text = (raw ?? '').trim()
  if (text === '') return { kind: 'missing' }
  // 接受省略了末尾 = 的写法。
  const padded = text.padEnd(Math.ceil(text.length / 4) * 4, '=')
  if (!BASE64.test(padded) || text.length % 4 === 1) return { kind: 'invalid', error: `${label} 不是 base64 编码` }
  const key = Buffer.from(padded, 'base64')
  if (key.length !== 32) return { kind: 'invalid', error: `${label} 解码后是 ${key.length} 字节，需要 32 字节` }
  return { kind: 'ok', key: { id: createHash('sha256').update(key).digest('hex').slice(0, 16), key } }
}

/** 读出环境变量里的主密钥并从 env 里删掉（不论格式对不对）。平台进程启动时调用一次。 */
export const takeMasterKey = (env: NodeJS.ProcessEnv): ParsedKey => {
  const state = parseMasterKey(env[MASTER_KEY_ENV])
  delete env[MASTER_KEY_ENV]
  return state
}

/** 主密钥的来源，给人看的说法（eos doctor 用）。 */
export const describeSource = (s: KeySource): string =>
  s.kind === 'env' ? `来自环境变量 ${MASTER_KEY_ENV}` : `${s.created ? '这次启动时由平台自动生成' : '平台自动生成'}，存在 ${s.path}`

/**
 * 一条凭据保存时用的密钥（指纹 recordKeyId）和现在的不同：用普通人能看懂的话说为什么，以及怎么读回来。
 * 能认出是哪一把时（环境变量和自动生成的密钥来回换），直接说换回去的做法。
 */
export const explainOtherKey = (s: KeySource, recordKeyId: string): string => {
  const how =
    s.kind === 'env'
      ? recordKeyId === s.fileKeyId
        ? `保存它时平台用的是自己生成的密钥（数据目录里的 secrets/master-key），现在设置了 ${MASTER_KEY_ENV}，用的是另一把。去掉 ${MASTER_KEY_ENV} 后重启平台就能读回来`
        : `保存它时 ${MASTER_KEY_ENV} 是另一个值。把 ${MASTER_KEY_ENV} 改回原来的值后重启平台就能读回来`
      : `保存它时用的是另一把密钥：当时设置的 ${MASTER_KEY_ENV}，或者之前自动生成、后来被删掉的密钥文件。现在平台用的是自己生成的密钥。当时设置过 ${MASTER_KEY_ENV} 的，把原来的值设回去后重启平台就能读回来`
  return `${how}；找不回原来的密钥时，删掉这条凭据重新录入`
}
