// The machines Orca reaches, and one line at a time on each of them, in a terminal that is closed afterwards.
import type { RunOrca } from './orca-cli'

/** `folder`: where a terminal may open there. Null when the machine did not answer, or has no folder in Orca. */
export type Host = { id: string; name: string; kind: 'local' | 'wsl' | 'remote'; platform: string; folder: string | null; reachable: boolean }
export type Terminal = {
  read(): Promise<{ text: string; ended: boolean }>
  type(text: string): Promise<void>
  close(): Promise<void>
}
export type Hosts = ReturnType<typeof createHosts>

const TITLE = 'Gitea'
/** Reads that may fail in a row before a machine counts as lost: a paired one drops the odd connection. */
const TRIES = 4
export const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

export function createHosts(run: RunOrca, { wait = 700, platform = process.platform as string } = {}) {
  const at = (host: Host) => (host.kind === 'local' ? [] : ['--environment', host.id])

  async function withFolder(host: Host): Promise<Host> {
    if (host.platform === 'win32') return host // nothing is ever run there
    try {
      const { worktrees } = await run('worktree ps', ['--limit', '200', ...at(host)])
      const usable = worktrees.filter((worktree) => !worktree.isArchived)
      return { ...host, folder: (usable.find((worktree) => worktree.isMainWorktree) ?? usable[0])?.worktreeId ?? null, reachable: true }
    } catch { return { ...host, reachable: false } }
  }
  async function list(): Promise<Host[]> {
    const { hosts } = await run('host list', ['--include-wsl'])
    return Promise.all(hosts
      // An idle WSL of a paired computer is left asleep.
      .filter(({ kind, state }) => kind === 'local' || kind === 'environment' || (kind === 'wsl' && state === 'ready'))
      .map(({ kind, name, id, platform: system }) => withFolder({
        id, name, kind: kind === 'local' ? 'local' : id.startsWith('wsl:') ? 'wsl' : 'remote',
        platform: system ?? (kind === 'local' ? platform : 'linux'), folder: null, reachable: true
      })))
  }

  async function start(host: Host, line: string): Promise<Terminal> {
    if (!host.folder) throw new Error('no folder')
    const { terminal } = await run('terminal create', ['--worktree', `id:${host.folder}`, '--title', TITLE, '--command', line, ...at(host)])
    const here = ['--terminal', terminal.handle]
    return {
      async read() {
        for (let i = 1; ; i++) {
          try {
            const { terminal: now } = await run('terminal read', [...here, '--limit', '400', ...at(host)])
            return { text: now.tail.join('\n'), ended: now.status === 'exited' }
          } catch (error) { if (i === TRIES) throw error }
          await pause(wait)
        }
      },
      async type(text) {
        const { send } = await run('terminal send', [...here, '--text', text, '--enter', ...at(host)])
        if (!send.accepted) throw new Error('not accepted')
      },
      async close() { await run('terminal close', [...here, ...at(host)]).catch(() => {}) }
    }
  }
  /** Reads until `parse` finds something. Null when the time is up or the terminal ended without it. */
  async function until<T>(terminal: Terminal, parse: (text: string) => T | null, ms: number, every = wait): Promise<T | null> {
    for (const end = Date.now() + ms; ;) {
      const { text, ended } = await terminal.read()
      const found = parse(text)
      if (found !== null || ended || Date.now() > end) return found
      await pause(every)
    }
  }
  async function ask<T>(host: Host, line: string, parse: (text: string) => T | null, ms = 30_000): Promise<T | null> {
    const terminal = await start(host, line)
    try { return await until(terminal, parse, ms) } finally { await terminal.close() }
  }
  return { list, start, until, ask }
}
