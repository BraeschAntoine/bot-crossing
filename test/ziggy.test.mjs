/**
 * Threads that Ziggy runs: opened in Ziggy's page rather than resumed, and a question put to you
 * counted as the thread waiting on you.
 *
 * The live-process cases spawn a real child with Ziggy's variables in its environment, because
 * only a real `/proc/<pid>/environ` proves the address is read from the process itself.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { loopbackHttp, ziggyUrlFromEnviron, ziggyUrlOfPid } from '../server/lib/ziggy.mjs'
import { present } from '../server/api.mjs'
import { withEnv } from './support/env.mjs'

const linuxOnly = { skip: process.platform !== 'linux' }
const SESSION = '11111111-2222-4333-8444-555555555555'
const env = (vars) => Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\0') + '\0'

// ── reading the environment ───────────────────────────────────────────────────

test("Ziggy's agent page wins, then its server's lookup by session id", () => {
  const agent = 'http://127.0.0.1:4545/s/agent-7'
  assert.equal(ziggyUrlFromEnviron(env({ PATH: '/bin', ZIGGY_AGENT_URL: agent, ZIGGY_URL: 'http://127.0.0.1:4545' }), SESSION), agent)
  assert.equal(
    ziggyUrlFromEnviron(env({ ZIGGY_URL: 'http://127.0.0.1:4545' }), SESSION),
    `http://127.0.0.1:4545/s/${SESSION}`
  )
  assert.equal(ziggyUrlFromEnviron(env({ ZIGGY_URL: 'http://localhost:4545/' }), SESSION), `http://localhost:4545/s/${SESSION}`)
  assert.equal(ziggyUrlFromEnviron(env({ PATH: '/bin', HOME: '/home/x' }), SESSION), '', 'not started by Ziggy')
  assert.equal(ziggyUrlFromEnviron(env({ ZIGGY_URL: 'http://127.0.0.1:4545' }), ''), '', 'no id, no lookup')
})

test('only http(s) on this machine is ever handed to a browser', () => {
  assert.equal(loopbackHttp('http://[::1]:80/s/x'), 'http://[::1]/s/x')
  for (const bad of ['https://example.com/s/x', 'file:///etc/passwd', 'javascript:alert(1)', 'http://127.0.0.1.evil.test/', '', 'nonsense']) {
    assert.equal(loopbackHttp(bad), '', bad)
  }
  assert.equal(ziggyUrlFromEnviron(env({ ZIGGY_AGENT_URL: 'https://example.com/s/x' }), SESSION), '')
})

test('no process, no address', async () => {
  assert.equal(await ziggyUrlOfPid(0, SESSION), '')
  assert.equal(await ziggyUrlOfPid(2 ** 31 - 1, SESSION), '')
})

// ── a real process, as Ziggy would start it ───────────────────────────────────

function sleeper(vars) {
  const child = spawn('sleep', ['30'], { env: { ...process.env, ...vars }, stdio: 'ignore' })
  return child
}

/** A Claude Code home with one transcript, and a live-session record pointing at `pid`. */
async function fakeHome(pid, records) {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'ziggy-home-'))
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

test("a live thread Ziggy started opens on Ziggy's page", linuxOnly, async () => {
  const agent = 'http://127.0.0.1:4545/s/agent-7'
  const child = sleeper({ ZIGGY_AGENT_URL: agent, ZIGGY_URL: 'http://127.0.0.1:4545' })
  const home = await fakeHome(child.pid, [prompt])
  try {
    const h = await claudeIn(home)
    const opened = await h.openThread({ cliSessionId: SESSION, cwd: '/tmp/demo' })
    assert.equal(opened.ok, true)
    assert.equal(opened.web, agent)
  } finally {
    child.kill()
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test('a live thread started anywhere else has no Ziggy page', linuxOnly, async () => {
  const child = sleeper({ ZIGGY_AGENT_URL: '', ZIGGY_URL: '' })
  const home = await fakeHome(child.pid, [prompt])
  try {
    const h = await claudeIn(home)
    const opened = await h.openThread({ cliSessionId: SESSION, cwd: '/tmp/demo' })
    assert.equal(opened.web, undefined)
  } finally {
    child.kill()
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test("present opens Ziggy's page whatever the page asked for", async () => {
  // An empty PATH: nothing can actually be started, so no browser opens during the test.
  const empty = await fsp.mkdtemp(path.join(os.tmpdir(), 'ziggy-nopath-'))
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
