/**
 * Threads that live inside Ziggy.
 *
 * Ziggy runs `claude` in a pty of its own and answers the session's questions and permission
 * prompts in its own page. A thread like that has no terminal window to front, and resuming it
 * (`claude --resume`) starts a second process on the same transcript, one that cannot answer
 * the question the first one is waiting on. The right place to open it is Ziggy's page for that
 * agent, with its terminal tab.
 *
 * Ziggy says so in the process's environment: `ZIGGY_AGENT_URL` is the agent's page (stable
 * across a `/clear`), `ZIGGY_URL` the server, whose `/s/<sessionId>` finds the agent too. On
 * Linux the environment a process started with is in `/proc/<pid>/environ`, readable by its
 * own user. Nothing else on the machine is asked, and nothing is written.
 *
 * Only loopback http(s) is accepted. The value comes from another program's environment and
 * goes to a browser, so anything that is not Ziggy on this machine is ignored.
 */
import fsp from 'node:fs/promises'

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** The URL, normalised, if it is http(s) on this machine; '' otherwise. */
export function loopbackHttp(value) {
  try {
    const url = new URL(value)
    if ((url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK.has(url.hostname)) return url.href
  } catch {
    /* not a URL */
  }
  return ''
}

/** Ziggy's page for a session, from a NUL-separated `environ` block; '' if Ziggy did not start it. */
export function ziggyUrlFromEnviron(environ, sessionId) {
  const env = {}
  for (const pair of String(environ).split('\0')) {
    const eq = pair.indexOf('=')
    if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1)
  }
  const agent = loopbackHttp(env.ZIGGY_AGENT_URL || '')
  if (agent) return agent
  const base = loopbackHttp(env.ZIGGY_URL || '')
  if (base && sessionId) return new URL(`s/${encodeURIComponent(sessionId)}`, base.endsWith('/') ? base : `${base}/`).href
  return ''
}

/** Ziggy's page for the live process `pid`, or '' (not Linux, no such process, not Ziggy's). */
export async function ziggyUrlOfPid(pid, sessionId, procRoot = '/proc') {
  if (process.platform !== 'linux' || !Number.isInteger(pid) || pid <= 0) return ''
  try {
    return ziggyUrlFromEnviron(await fsp.readFile(`${procRoot}/${pid}/environ`, 'latin1'), sessionId)
  } catch {
    return ''
  }
}
