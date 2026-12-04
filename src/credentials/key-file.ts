// 自动生成的主密钥：没有设置 EOS_MASTER_KEY 时，平台第一次启动在数据目录的 secrets/master-key 生成一把，以后每次启动都读它。
// - 目录 0700、文件 0600，属于平台用户。Docker 部署里 agent（eos-agent）和检查命令（eos-check）是别的用户，读不到（ADR-005、ADR-006）。
// - 每次启动都核对：不是符号链接、属于平台用户；权限被放宽了（例如恢复备份时没保留权限）就收回去。属主不对、是链接、内容坏了时不启动，
//   也不重新生成：重新生成会让存过的凭据全都解不开。
// - 生成是原子的：先写临时文件，再用 link 放到最终的名字（名字已被占用时失败）。两个进程同时启动也只会有一把，不会读到写了一半的文件。
import { randomBytes } from 'node:crypto'
import { chmodSync, closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync, type Stats } from 'node:fs'
import { join } from 'node:path'
import { parseMasterKey, takeMasterKey, type MasterKey, type MasterKeyState } from './key.ts'

export const KEY_DIR = 'secrets'
export const KEY_FILE = 'master-key'

export const keyFilePath = (dataDir: string): string => join(dataDir, KEY_DIR, KEY_FILE)

type FileKey = { kind: 'ok'; key: MasterKey; path: string; created: boolean } | { kind: 'absent' } | { kind: 'fail'; error: string }

const lstat = (p: string): Stats | undefined => {
  try {
    return lstatSync(p)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}

/** 不是平台用户的、是符号链接、类型不对时给出原因；权限不是 mode 时改成 mode（fix 为 false 时只核对，不改）。 */
const own = (p: string, st: Stats, dir: boolean, mode: number, fix: boolean): string | undefined => {
  if (st.isSymbolicLink()) return `${p} 是符号链接，平台不跟随它`
  if (dir ? !st.isDirectory() : !st.isFile()) return `${p} 不是${dir ? '目录' : '普通文件'}`
  const uid = process.getuid?.()
  if (uid !== undefined && st.uid !== uid) return `${p} 不属于平台的用户（uid ${uid}，它属于 uid ${st.uid}）`
  if (fix && (st.mode & 0o7777) !== mode) chmodSync(p, mode)
  return undefined
}

const message = (e: unknown): string => {
  const err = e as NodeJS.ErrnoException
  return err.code === 'EACCES' || err.code === 'EPERM' ? `没有权限（${err.code}）：${err.path ?? ''}` : err.message
}

/** 写入并落盘（fsync）：第一次启动后马上断电，也不会留下空的密钥文件、却已经有用它加密的凭据。flag 'wx'：已经有了就失败。 */
const writeDurably = (p: string, text: string): void => {
  const fd = openSync(p, 'wx', 0o600)
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

const fsyncDir = (p: string): void => {
  const fd = openSync(p, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** 文件系统不支持硬链接时 link 报的错（vfat、部分网络和 FUSE 文件系统）。 */
const NO_LINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])

/**
 * 读数据目录里的密钥文件。create 为 true 时没有就生成一把。
 * create 为 false（设置了 EOS_MASTER_KEY 时）只读：不建目录、不改权限，只为了认出用它加密的凭据。
 */
export const loadKeyFile = (dataDir: string, create: boolean): FileKey => {
  const dir = join(dataDir, KEY_DIR)
  const path = join(dir, KEY_FILE)
  try {
    if (create) {
      mkdirSync(dataDir, { recursive: true })
      try {
        mkdirSync(dir, { mode: 0o700 })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      }
    }
    const dirStat = lstat(dir)
    if (dirStat === undefined) return { kind: 'absent' }
    const badDir = own(dir, dirStat, true, 0o700, create)
    if (badDir !== undefined) return { kind: 'fail', error: badDir }
    let created = false
    if (lstat(path) === undefined) {
      if (!create) return { kind: 'absent' }
      const text = `${randomBytes(32).toString('base64')}\n`
      const tmp = join(dir, `.${KEY_FILE}.${process.pid}.${randomBytes(4).toString('hex')}`)
      writeDurably(tmp, text)
      try {
        linkSync(tmp, path)
        created = true
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code ?? ''
        // EEXIST：另一个同时启动的进程先放好了，用它的。
        if (NO_LINK.has(code)) {
          // 不支持硬链接：直接独占创建最终的文件。同时启动的另一个进程可能读到还没写完的文件，报「是空的」，重启即可。
          try {
            writeDurably(path, text)
            created = true
          } catch (e2) {
            if ((e2 as NodeJS.ErrnoException).code !== 'EEXIST') throw e2
          }
        } else if (code !== 'EEXIST') throw e
      } finally {
        unlinkSync(tmp)
      }
      fsyncDir(dir)
    }
    const fileStat = lstat(path)
    if (fileStat === undefined) return { kind: 'fail', error: `${path} 刚建好又不见了` }
    const badFile = own(path, fileStat, false, 0o600, create)
    if (badFile !== undefined) return { kind: 'fail', error: badFile }
    const parsed = parseMasterKey(readFileSync(path, 'utf8'), path)
    if (parsed.kind === 'missing') return { kind: 'fail', error: `${path} 是空的` }
    if (parsed.kind === 'invalid') return { kind: 'fail', error: parsed.error }
    return { kind: 'ok', key: parsed.key, path, created }
  } catch (e) {
    return { kind: 'fail', error: `读写密钥文件 ${path} 失败：${message(e)}` }
  }
}

/**
 * 平台启动时定下用哪把主密钥：设置了 EOS_MASTER_KEY 就用它（并从 env 删掉），否则用数据目录里的密钥文件，没有就生成。
 * 设置了却格式不对时不退回文件：那是配错了，要让人看到。
 */
export const resolveMasterKey = (env: NodeJS.ProcessEnv, dataDir: string): MasterKeyState => {
  const fromEnv = takeMasterKey(env)
  if (fromEnv.kind === 'invalid') return { kind: 'fail', error: fromEnv.error }
  if (fromEnv.kind === 'ok') {
    const file = loadKeyFile(dataDir, false)
    return { kind: 'ok', key: fromEnv.key, source: { kind: 'env', ...(file.kind === 'ok' && file.key.id !== fromEnv.key.id ? { fileKeyId: file.key.id } : {}) } }
  }
  const file = loadKeyFile(dataDir, true)
  if (file.kind === 'ok') return { kind: 'ok', key: file.key, source: { kind: 'file', path: file.path, created: file.created } }
  return { kind: 'fail', error: file.kind === 'fail' ? file.error : `没能生成密钥文件 ${keyFilePath(dataDir)}` }
}
