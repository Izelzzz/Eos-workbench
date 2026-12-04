import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Call, Task } from '../src/engine/types.ts'
import type { AskHandler } from '../src/executor/types.ts'
import { keyOf, nonceOf, runTask } from '../src/runner/runner.ts'
import { Store } from '../src/store/store.ts'
import { FakeExecutor, type Script } from './fake-executor.ts'
import { CHANGES, PASS, workflow } from './helpers.ts'

const meta = { repo: '/r', worktree: '/w', branch: 'eos/t', baseSha: 'abc' }
const dbPath = () => join(mkdtempSync(join(import.meta.dirname, '..', 'node_modules', '.eos-test-')), 'eos.db')

const setup = (escalate = true, maxRounds = 2) => {
  const path = dbPath()
  const store = new Store(path)
  store.create({ id: 't', request: '加一个求和函数', workflow: workflow({ maxRounds, escalate }), workflowSource: 'yaml', meta }, 0)
  return { store, path }
}

/** 按会话轮流回复：评审第一次要求修改、第二次通过。 */
const reviewOnce: Script = async ({ key }) => {
  if (key.endsWith('/review')) return (reviewOnce as any).n++ === 0 ? CHANGES : PASS
  return `回复 ${key}`
}

/** 只问一个问题、要一个回答：执行器接口的提问是一组，这里包成一个 */
const one = (ask: AskHandler, id: string, text: string, signal: AbortSignal, options?: string[]) =>
  ask({ id, items: [{ text, ...(options === undefined ? {} : { options: options.map(label => ({ label })) }) }] }, signal).then(a => a[0]!)

test('runs the workflow to done, committing after every developer turn', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const ex = new FakeExecutor(reviewOnce)
  const writes: string[] = []
  const task = await runTask('t', {
    store,
    executor: ex,
    pollMs: 1,
    afterWrite: (_t, c) => {
      writes.push(`${c.purpose}@${c.session}`)
    },
  })
  assert.equal(task.status, 'done')
  assert.deepEqual(writes, ['produce@build', 'respond@build'])
  assert.deepEqual(ex.sent, ['t/c1', 't/c2', 't/c3', 't/c4', 't/c5'])
  assert.equal(task.sessions.build, `s:${keyOf('t', 'build')}`)
})

test('each call in the log records the executor and model its reply came from', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const ex = new FakeExecutor(reviewOnce)
  const send = ex.send.bind(ex)
  ex.send = async p => ({ ...(await send(p)), executor: 'fake' })
  const task = await runTask('t', { store, executor: ex, pollMs: 1 })
  const calls = task.log.filter(e => e.type === 'call')
  assert.ok(calls.length > 0)
  assert.ok(calls.every(e => e.type === 'call' && e.executor === 'fake' && e.model === 'deepseek-flash'))
})

test('afterWrite 报回的越界路径记进日志，并出现在同一会话下一次调用的提示词里', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const prompts: string[] = []
  const ex = new FakeExecutor(async p => {
    prompts.push(p.prompt)
    return reviewOnce(p)
  })
  const task = await runTask('t', { store, executor: ex, pollMs: 1, afterWrite: (_t, c) => (c.purpose === 'produce' ? ['top.txt'] : []) })
  assert.equal(task.status, 'done')
  const entry = task.log.find(e => e.type === 'call' && e.purpose === 'produce' && e.node === 'build')
  assert.deepEqual(entry?.type === 'call' ? entry.reverted : undefined, ['top.txt'])
  const respond = prompts.find(p => /评审意见/.test(p))
  assert.match(respond ?? '', /有改动被撤销[\s\S]*top\.txt/, '回应评审的提示词里带上了被撤销的路径')
})

test('a reply already in the session log is used instead of sending the call again', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const ex = new FakeExecutor(reviewOnce)
  const first = store.get('t')!.pending as Call
  ex.completed.set(nonceOf('t', first), { sessionId: 's:t/plan', text: '崩溃前已完成的方案', usage: { input: 7, output: 1, cacheRead: 0, cacheWrite: 0 }, ms: 9 })
  const task = await runTask('t', { store, executor: ex, pollMs: 1 })
  assert.equal(ex.sent.includes('t/c1'), false, 'c1 was not resent')
  assert.equal(task.outputs.plan, '崩溃前已完成的方案')
  const calls = task.log.filter(e => e.type === 'call')
  assert.equal(calls.filter(e => e.type === 'call' && e.call === first.id).length, 1, 'usage of c1 counted once')
})

test('an agent question pauses the call until another process answers it', async () => {
  const { store, path } = setup()
  const other = new Store(path)
  const ex = new FakeExecutor(async ({ key, ask }) => {
    if (key.endsWith('/plan')) return `方案：${await one(ask, 'n1', '红色还是绿色？', new AbortController().signal, ['红色', '绿色'])}`
    return key.endsWith('/review') ? PASS : '实现'
  })
  const answering = (async () => {
    for (;;) {
      const t = other.get('t')!
      if (t.question !== undefined) return other.dispatch('t', { kind: 'answered', questionId: t.question.id, text: '绿色' }, 1, 'cli')
      await new Promise(r => setTimeout(r, 2))
    }
  })()
  const task = await runTask('t', { store, executor: ex, pollMs: 2 })
  await answering
  assert.equal(task.status, 'done')
  assert.equal(task.outputs.plan, '方案：绿色')
  assert.deepEqual(
    task.log.filter(e => e.type === 'question' || e.type === 'answer').map(e => e.type),
    ['question', 'answer'],
  )
})

test('a group of questions from one call is put to the user as one question; the agent gets one answer per question', async () => {
  const { store, path } = setup()
  const other = new Store(path)
  const items = [{ header: '范围', text: '导出哪些任务？', options: [{ label: '全部' }, { label: '只要进行中的' }] }, { text: '文件用什么编码？' }]
  let got: string[] = []
  const ex = new FakeExecutor(async ({ key, ask }) => {
    if (key.endsWith('/plan')) return ((got = await ask({ id: 'a+b', items }, new AbortController().signal)), '方案')
    return key.endsWith('/review') ? PASS : '实现'
  })
  const answering = (async () => {
    for (;;) {
      const t = other.get('t')!
      if (t.question !== undefined) {
        assert.deepEqual(t.question.items, items)
        assert.match(t.question.text, /【范围】导出哪些任务？[\s\S]*文件用什么编码？/)
        return other.dispatch('t', { kind: 'answered', questionId: t.question.id, text: '', answers: ['全部', 'UTF-8'] }, 1, 'cli')
      }
      await new Promise(r => setTimeout(r, 2))
    }
  })()
  const task = await runTask('t', { store, executor: ex, pollMs: 2 })
  await answering
  assert.equal(task.status, 'done')
  assert.deepEqual(got, ['全部', 'UTF-8'])
})

// 也是升级的兼容：上一个进程记下的问题没有 items（旧格式），用一段文字回答（没有 answers），agent 照样拿到回答
test('after a crash while waiting for an answer, the resent call reuses the open question', async () => {
  const { store, path } = setup()
  const first = store.get('t')!.pending as Call
  store.dispatch('t', { kind: 'asked', call: first.id, question: { id: 'n1', text: '红色还是绿色？' } }, 1, 'executor') // 上一个进程问到一半就退出了
  const other = new Store(path)
  const ex = new FakeExecutor(async ({ key, ask }) => {
    if (key.endsWith('/plan')) return `方案：${await one(ask, 'n1', '红色还是绿色？', new AbortController().signal)}`
    return key.endsWith('/review') ? PASS : '实现'
  })
  setTimeout(() => other.dispatch('t', { kind: 'answered', questionId: 'q1', text: '红色' }, 2, 'cli'), 20)
  const task = await runTask('t', { store, executor: ex, pollMs: 2 })
  assert.equal(task.outputs.plan, '方案：红色')
  assert.equal(task.log.filter(e => e.type === 'question').length, 1, 'no duplicate question')
})

test('a failing call leaves the task failed and retryable', async () => {
  const { store } = setup()
  const ex = new FakeExecutor(async () => {
    throw new Error('连接被重置\n    at socket (net.js:1)')
  })
  const details: string[] = []
  const lines: string[] = []
  const task: Task = await runTask('t', { store, executor: ex, pollMs: 1, detail: d => details.push(d), log: l => lines.push(l) })
  assert.equal(task.status, 'failed')
  assert.equal(
    task.failure,
    ['哪一步：[plan] planner · produce（调用 c1）', '原因：连接被重置', '怎么修：没有认出这个错误：看日志里这一步前后的详细输出。处理后在任务页点「重试」，或运行 npm run eos -- retry t'].join('\n'),
  )
  assert.deepEqual(
    lines.filter(l => l.startsWith('✗')),
    ['✗ [plan] planner · produce（调用 c1）：连接被重置'],
    '终端只打一行',
  )
  assert.match(details.join('\n'), /完整错误：\n[\s\S]*at socket \(net\.js:1\)/, '完整错误只进日志文件')
  assert.equal(store.dispatch('t', { kind: 'retry' }, 9, 'cli').accepted, true)
})

test('without wait, the runner returns when the loop needs the user', async () => {
  const { store } = setup(false, 1)
  const ex = new FakeExecutor(async ({ key }) => (key.endsWith('/review') ? CHANGES : '回复'))
  const task = await runTask('t', { store, executor: ex, pollMs: 1, wait: false })
  assert.equal(task.status, 'waiting_user')
  assert.equal(task.question?.source, 'loop')
})

test('every call gets a trace: streamed while it runs, replayed from the session log when recovered', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const ex = new FakeExecutor(reviewOnce)
  const first = store.get('t')!.pending as Call
  ex.completed.set(nonceOf('t', first), { sessionId: 's:t/plan', text: '找回的方案', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, ms: 1 })
  await runTask('t', { store, executor: ex, pollMs: 1 })
  const trace = store.trace('t')
  assert.deepEqual(
    trace.filter(r => r.call === 'c1').map(r => r.event.kind),
    ['call_start', 'step_start'],
    'recovered call replayed from the log',
  )
  assert.deepEqual(
    trace.filter(r => r.call === 'c2').map(r => r.event.kind),
    ['call_start', 'step_start', 'step_end'],
    'live call streamed',
  )
})

test('a trace write that fails does not break the agent call', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const original = store.appendTrace.bind(store)
  store.appendTrace = (id, call, events) => {
    if (events.some(e => e.kind === 'step_start')) throw new Error('database is locked')
    original(id, call, events)
  }
  const lines: string[] = []
  const task = await runTask('t', { store, executor: new FakeExecutor(reviewOnce), pollMs: 1, log: l => lines.push(l) })
  assert.equal(task.status, 'done')
  assert.ok(lines.some(l => l.includes('trace 记录失败：database is locked')))
})

test('a commit that fails after a developer turn fails the call visibly instead of stopping the runner silently', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const task = await runTask('t', {
    store,
    executor: new FakeExecutor(reviewOnce),
    pollMs: 1,
    afterWrite: () => {
      throw Object.assign(new Error('git failed'), { stderr: 'hint: something\nfatal: not a git repository' })
    },
  })
  assert.equal(task.status, 'failed')
  assert.match(task.failure ?? '', /^哪一步：\[build\] dev · produce（调用 c2）\n原因：提交改动失败：fatal: not a git repository\n怎么修：任务的 worktree 被删除或损坏/)
  assert.doesNotMatch(task.failure ?? '', /日志：/)
  assert.equal(task.pending?.node, 'build', 'the developer call is kept for retry')
})

test('after a crash, a resent call that asks something different replaces the stale question', async () => {
  const { store, path } = setup()
  const first = store.get('t')!.pending as Call
  store.dispatch('t', { kind: 'asked', call: first.id, question: { id: 'n1', text: '红色还是绿色？' } }, 1, 'executor') // 上一个进程问的
  const other = new Store(path)
  const ex = new FakeExecutor(async ({ key, ask }) => {
    if (key.endsWith('/plan')) return `方案：${await one(ask, 'n1', '圆形还是方形？', new AbortController().signal)}`
    return key.endsWith('/review') ? PASS : '实现'
  })
  // 另一个进程回答当前显示的问题
  setTimeout(async () => {
    for (;;) {
      const q = other.get('t')!.question
      if (q?.text === '圆形还是方形？') return other.dispatch('t', { kind: 'answered', questionId: q.id, text: '方形' }, 2, 'cli')
      await new Promise(r => setTimeout(r, 2))
    }
  }, 5)
  const task = await runTask('t', { store, executor: ex, pollMs: 2 })
  assert.equal(task.outputs.plan, '方案：方形', 'the answer to the new question reaches the agent')
  const questions = task.log.filter(e => e.type === 'question').map(e => (e.type === 'question' ? e.question.text : ''))
  assert.deepEqual(questions, ['红色还是绿色？', '圆形还是方形？'])
})

test('two questions asked at once in the same call are put to the user one after the other, each getting its own answer', { timeout: 20_000 }, async () => {
  const { store, path } = setup()
  const other = new Store(path)
  const ex = new FakeExecutor(async ({ key, ask }) => {
    if (!key.endsWith('/plan')) return key.endsWith('/review') ? PASS : '实现'
    const signal = new AbortController().signal
    const [color, shape] = await Promise.all([one(ask, 'a', '红色还是绿色？', signal), one(ask, 'b', '圆形还是方形？', signal)])
    return `${color}/${shape}`
  })
  const answers: Record<string, string> = { '红色还是绿色？': '绿色', '圆形还是方形？': '方形' }
  const answering = (async () => {
    let answered = 0
    const deadline = Date.now() + 15_000 // 修复失效时不要让整个测试进程挂住
    while (answered < 2 && Date.now() < deadline) {
      const q = other.get('t')!.question
      if (q !== undefined && other.dispatch('t', { kind: 'answered', questionId: q.id, text: answers[q.text]! }, 2, 'cli').accepted) answered++
      await new Promise(r => setTimeout(r, 2))
    }
  })()
  const task = await runTask('t', { store, executor: ex, pollMs: 2 })
  await answering
  assert.equal(task.outputs.plan, '绿色/方形')
  assert.deepEqual(
    task.log.filter(e => e.type === 'question').map(e => (e.type === 'question' ? e.question.text : '')),
    ['红色还是绿色？', '圆形还是方形？'],
  )
})

test('a queued question that was cancelled before its turn is never put to the user', { timeout: 20_000 }, async () => {
  const { store, path } = setup()
  const other = new Store(path)
  const cancelB = new AbortController()
  const outcome: Record<string, string> = {}
  const ex = new FakeExecutor(async ({ key, ask }) => {
    if (!key.endsWith('/plan')) return key.endsWith('/review') ? PASS : '实现'
    const a = one(ask, 'a', 'A？', new AbortController().signal).then(x => (outcome.a = x))
    const b = one(ask, 'b', 'B？', cancelB.signal).then(
      x => (outcome.b = x),
      e => (outcome.b = `失败：${(e as Error).message}`),
    )
    cancelB.abort() // B 还在排队时被取消
    await Promise.all([a, b])
    return '方案'
  })
  const deadline = Date.now() + 15_000
  const answering = (async () => {
    while (Date.now() < deadline) {
      const q = other.get('t')!.question
      if (q?.text === 'A？' && other.dispatch('t', { kind: 'answered', questionId: q.id, text: '是' }, 2, 'cli').accepted) return
      await new Promise(r => setTimeout(r, 2))
    }
  })()
  const task = await runTask('t', { store, executor: ex, pollMs: 2 })
  await answering
  assert.deepEqual(outcome, { a: '是', b: '失败：提问被取消' })
  assert.deepEqual(
    task.log.filter(e => e.type === 'question').map(e => (e.type === 'question' ? e.question.text : '')),
    ['A？'],
    'B was never asked',
  )
  assert.equal(task.status, 'done')
})

test('aborting the task while a check runs signals the checker, and the runner stops', async () => {
  const store = new Store(dbPath())
  store.create({ id: 't', request: '需求', workflow: workflow({ maxRounds: 2, escalate: true, checks: 'review' }), workflowSource: 'yaml', meta }, 0)
  let aborted = false
  const done = runTask('t', {
    store,
    executor: new FakeExecutor(async () => '回复'),
    pollMs: 5,
    checker: (_t, run, signal) =>
      new Promise(resolve => {
        store.dispatch('t', { kind: 'abort' }, 1, 'cli')
        signal.addEventListener('abort', () => {
          aborted = true
          resolve(run.checks.map(check => ({ check, passed: false, detail: '任务已中止' })))
        })
      }),
  })
  const task = await done
  assert.equal(task.status, 'aborted')
  assert.equal(aborted, true, 'the check was told to stop')
})

test('before reverting a writer’s changes the runner first ends the agent’s processes; readers skip both (Izelzzz/Eos-workbench#28)', async () => {
  const { store } = setup()
  const order: string[] = []
  await runTask('t', {
    store,
    executor: new FakeExecutor(reviewOnce),
    pollMs: 5,
    beforeRevert: async (_t, call) => {
      order.push(`end processes ${call.role}`)
    },
    afterWrite: (_t, call) => {
      order.push(`revert ${call.role}`)
    },
  })
  // 开发的每次调用（包括在评审对话里回应）都是先结束进程、再撤销。
  assert.ok(order.length >= 4, order.join(' / '))
  for (let i = 0; i < order.length; i += 2) assert.deepEqual(order.slice(i, i + 2), ['end processes dev', 'revert dev'])
  assert.ok(!order.some(o => / (planner|rev)$/.test(o)), 'read-only roles neither end processes nor revert')
})

test('检查起不来：原因只取关键的一行并保留前缀，修法对应检查命令；worktree 不在时认成 worktree 损坏', async () => {
  for (const [message, reason, fix] of [
    ['spawn failed\nerror: npm not found', '检查无法执行：error: npm not found', /检查命令起不来/],
    ['worktree 不存在：/w', '检查无法执行：worktree 不存在：/w', /worktree 被删除或损坏/],
  ] as const) {
    const path = dbPath()
    const store = new Store(path)
    store.create({ id: 't', request: '需求', workflow: workflow({ maxRounds: 2, escalate: true, checks: 'only' }), workflowSource: 'yaml', meta }, 0)
    const task = await runTask('t', {
      store,
      executor: new FakeExecutor(async () => '回复'),
      pollMs: 1,
      afterWrite: () => [],
      checker: async () => {
        throw new Error(message)
      },
    })
    assert.equal(task.status, 'failed')
    const lines = (task.failure ?? '').split('\n')
    assert.equal(lines[1], `原因：${reason}`)
    assert.match(lines[2] ?? '', fix)
  }
})

test('卡点：人验收时 runner 停下不挂工作；重开存储、重跑 runner 不会重复发起，结论之后接着跑完', async () => {
  const path = dbPath()
  let store = new Store(path)
  store.create({ id: 't', request: '加一个求和函数', workflow: workflow({ maxRounds: 1, escalate: false, gate: 'human' }), workflowSource: 'yaml', meta }, 0)
  const ex = new FakeExecutor(async ({ key }) => (key.endsWith('/review') ? PASS : `回复 ${key}`))
  const lines: string[] = []
  const run = () => runTask('t', { store, executor: ex, pollMs: 1, wait: false, log: l => lines.push(l) })
  let task = await run()
  assert.equal(task.status, 'waiting_accept')
  assert.deepEqual(ex.sent, ['t/c1', 't/c2', 't/c3'])
  assert.ok(lines.some(l => l.startsWith('⏸ 等待验收（accept 第 1 次）')))
  // 平台进程重启：重新打开存储、再跑 runner，什么都不发。
  store.close()
  store = new Store(path)
  task = await run()
  assert.equal(task.status, 'waiting_accept')
  assert.deepEqual(ex.sent, ['t/c1', 't/c2', 't/c3'], '不会重复发起验收')
  assert.ok(store.dispatch('t', { kind: 'decided', gate: 'accept' as never, round: 1, pass: false, comment: '补负数的测试' }, 1, 'cli').accepted)
  task = await run()
  assert.equal(task.status, 'waiting_accept')
  assert.equal(task.gate?.round, 2)
  assert.deepEqual(ex.sent, ['t/c1', 't/c2', 't/c3', 't/c4'], '打回只发一次修改，交回开发的会话')
  const last = task.log.findLast(e => e.type === 'call')
  assert.deepEqual(last?.type === 'call' && [last.purpose, last.role], ['amend', 'dev'])
  assert.equal(task.sessions.build, `s:${keyOf('t', 'build')}`)
  store.close()
  store = new Store(path)
  assert.ok(store.dispatch('t', { kind: 'decided', gate: 'accept' as never, round: 2, pass: true, comment: '' }, 2, 'cli').accepted)
  task = await run()
  assert.equal(task.status, 'done')
  assert.deepEqual(ex.sent, ['t/c1', 't/c2', 't/c3', 't/c4'])
  store.close()
})

/** 记下每次发出和找回时交给哪个执行器、用哪个模型。 */
const routed = () => {
  ;(reviewOnce as any).n = 0
  const ex = new FakeExecutor(reviewOnce)
  const sends: [string, string | undefined, string | undefined][] = []
  const finds: [string, string | undefined][] = []
  const send = ex.send.bind(ex)
  ex.send = async p => {
    const spec = (p as unknown as { spec: { executor?: string; model?: string } }).spec
    sends.push([p.nonce, spec.executor, spec.model])
    // 和注册表一样在回复上带上跑它的执行器
    return { ...(await send(p)), ...(spec.executor === undefined ? {} : { executor: spec.executor }) }
  }
  const find = ex.findReply.bind(ex)
  ex.findReply = async (key, nonce, executor) => {
    finds.push([nonce, executor])
    return find(key, nonce, executor)
  }
  return { ex, sends, finds }
}

test('没写执行器的角色用调用时的默认执行器；会话已经开始的角色留在原来的执行器，模型按调用时的设置', async () => {
  const { store } = setup()
  const { ex, sends } = routed()
  const current = { executor: 'a', model: { a: 'a-1', b: 'b-1' } as Record<string, string> }
  const routing = { defaultExecutor: () => current.executor, defaultModel: (name: string) => current.model[name]!, previousDefault: () => 'a' }
  const script = ex.send.bind(ex)
  ex.send = async p => {
    const r = await script(p)
    // 开发第一次交出代码之后，设置页上把默认执行器换成 b、a 的默认模型换成 a-2
    if (p.nonce === 't/c2') Object.assign(current, { executor: 'b', model: { a: 'a-2', b: 'b-1' } })
    return r
  }
  const task = await runTask('t', { store, executor: ex, routing, pollMs: 1 })
  assert.equal(task.status, 'done')
  assert.deepEqual(sends, [
    ['t/c1', 'a', 'a-1'], // plan
    ['t/c2', 'a', 'a-1'], // build
    ['t/c3', 'b', 'b-1'], // review：新会话，用新的默认执行器
    ['t/c4', 'a', 'a-2'], // build 回应评审：会话在 a 里，留在 a；模型按现在给 a 设的
    ['t/c5', 'b', 'b-1'], // review 第二轮：会话在 b 里
  ])
  const starts = store.callStarts('t').map(s => [s.call, s.event.executor, s.event.model, s.event.call?.session])
  assert.deepEqual(starts, [
    ['c1', 'a', 'a-1', 'plan'],
    ['c2', 'a', 'a-1', 'build'],
    ['c3', 'b', 'b-1', 'review'],
    ['c4', 'a', 'a-2', 'build'],
    ['c5', 'b', 'b-1', 'review'],
  ])
})

test('发出之后、回复之前平台崩溃：续跑时按记下的执行器和模型找回、重发，不按续跑时的默认执行器', async () => {
  const { store } = setup()
  const { ex, sends, finds } = routed()
  const first = store.get('t')!.pending as Call
  // 崩溃前：c1 已经按当时的默认执行器 a 发出（记了 call_start），还没有回复
  store.appendTrace('t', first.id, [
    { kind: 'call_start', t: 1, call: { node: first.node, role: first.role, purpose: first.purpose, prompt: first.prompt, session: first.session }, executor: 'a', model: 'a-1' },
  ])
  const routing = { defaultExecutor: () => 'b', defaultModel: (name: string) => `${name}-now`, previousDefault: () => 'a' }
  const task = await runTask('t', { store, executor: ex, routing, pollMs: 1 })
  assert.equal(task.status, 'done')
  assert.deepEqual(finds[0], ['t/c1', 'a'], '找回问的是发出时的执行器')
  assert.deepEqual(sends[0], ['t/c1', 'a', 'a-1'], '会话里没有回复：按记下的执行器和模型重发')
  assert.deepEqual(sends[1], ['t/c2', 'b', 'b-now'], '之后的新会话用现在的默认执行器')
})

test('没有 routing、角色也没写时不填执行器和模型，由注册表定', async () => {
  const { store } = setup()
  const { ex, sends } = routed()
  await runTask('t', { store, executor: ex, pollMs: 1 })
  assert.ok(sends.every(([, executor, model]) => executor === undefined && model === undefined))
})

test('调用失败后重试：按重试时的设置重新定执行器和模型（改了设置才修得好），不沿用失败那次记下的', async () => {
  const { store } = setup()
  const { ex, sends } = routed()
  const current = { executor: 'a' }
  const routing = { defaultExecutor: () => current.executor, defaultModel: (name: string) => `${name}-m`, previousDefault: () => 'a' }
  const send = ex.send.bind(ex)
  let failOnce = true
  ex.send = async p => {
    if (failOnce) {
      failOnce = false
      throw new Error('model not found')
    }
    return send(p)
  }
  assert.equal((await runTask('t', { store, executor: ex, routing, pollMs: 1 })).status, 'failed')
  current.executor = 'b'
  assert.equal(store.dispatch('t', { kind: 'retry' }, Date.now() + 1, 'cli').accepted, true)
  await new Promise(r => setTimeout(r, 5))
  assert.equal((await runTask('t', { store, executor: ex, routing, pollMs: 1 })).status, 'done')
  assert.deepEqual(sends[0], ['t/c1', 'b', 'b-m'])
})

test('能改默认执行器之前的会话（调用日志里没有执行器）：修正时留在当时的默认执行器，不换到现在的', async () => {
  ;(reviewOnce as any).n = 0
  const { store } = setup()
  const old = new FakeExecutor(reviewOnce)
  assert.equal((await runTask('t', { store, executor: old, pollMs: 1 })).status, 'done')
  assert.equal(store.dispatch('t', { kind: 'corrected', node: 'build' as never, text: '再补一个测试' }, Date.now(), 'cli').accepted, true)
  const { ex, sends } = routed()
  const routing = { defaultExecutor: () => 'b', defaultModel: (name: string) => `${name}-m`, previousDefault: () => 'a' }
  await runTask('t', { store, executor: ex, routing, pollMs: 1 })
  assert.deepEqual(sends[0]?.slice(1), ['a', 'a-m'])
})
