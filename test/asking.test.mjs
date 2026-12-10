/**
 * A question put to you counts as the thread waiting on you, and an adapter's `web` answer opens
 * in the browser.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { present } from '../server/api.mjs'
import { withEnv } from './support/env.mjs'

const SESSION = '11111111-2222-4333-8444-555555555555'

/** A Claude Code home with one transcript, and a live-session record pointing at `pid`. */
async function fakeHome(pid, records) {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'asking-home-'))
  const project = path.join(home, '.claude', 'projects', '-tmp-demo')
  await fsp.mkdir(project, { recursive: true })
  await fsp.mkdir(path.join(home, '.claude', 'sessions'), { recursive: true })
  await fsp.writeFile(path.join(project, `${SESSION}.jsonl`), records.map((r) => `${JSON.stringify(r)}\n`).join(''))
  await fsp.writeFile(
    path.join(home, '.claude', 'sessions', `${pid}.json`),
    JSON.stringify({ pid, sessionId: SESSION, cwd: '/tmp/demo', status: 'busy' })
  )
  return home
}

async function claudeIn(home) {
  const vars = {
    HOME: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    BOT_CROSSING_CLAUDE_DESKTOP: path.join(home, 'no-desktop-app'),
  }
  return withEnv(vars, async () => (await import(`../server/harnesses/claude-code.mjs?${home}`)).default)
}

const prompt = { type: 'user', cwd: '/tmp/demo', message: { content: 'build the thing' } }

test('a web answer opens in the browser whatever the page asked for', async () => {
  // An empty PATH: nothing can actually be started, so no browser opens during the test.
  const empty = await fsp.mkdtemp(path.join(os.tmpdir(), 'asking-nopath-'))
  try {
    const result = { ok: true, web: 'http://127.0.0.1:4545/s/agent-7', command: { argv: ['/bin/true'], cwd: '/tmp' } }
    for (const via of ['app', 'terminal']) {
      const shown = await withEnv({ PATH: empty }, () => present(result, via))
      assert.deepEqual(shown, { ok: true, url: result.web, web: true }, via)
    }
  } finally {
    await fsp.rm(empty, { recursive: true, force: true })
  }
})

// ── a question put to you ─────────────────────────────────────────────────────

test('an unanswered AskUserQuestion is the thread waiting on you, not working', async () => {
  const asking = {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input: {} }], stop_reason: 'tool_use' },
  }
  const home = await fakeHome(process.pid, [prompt, asking])
  try {
    const [thread] = await (await claudeIn(home)).scanThreads()
    assert.equal(thread.running, false)
    assert.equal(thread.unread, true)
    assert.equal(thread.asking, true, 'a real question gets the question badge')
  } finally {
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test('once answered, the question is a tool result and the thread is working again', async () => {
  const asking = {
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input: {} }], stop_reason: 'tool_use' },
  }
  const answered = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'yes' }] } }
  const home = await fakeHome(process.pid, [prompt, asking, answered])
  try {
    const [thread] = await (await claudeIn(home)).scanThreads()
    assert.equal(thread.running, true)
  } finally {
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test('a turn that simply finished waits on you too, but is not a question', async () => {
  const done = { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' } }
  const home = await fakeHome(process.pid, [prompt, done])
  try {
    const [thread] = await (await claudeIn(home)).scanThreads()
    assert.equal(thread.unread, true)
    assert.equal(thread.asking, undefined)
  } finally {
    await fsp.rm(home, { recursive: true, force: true })
  }
})
