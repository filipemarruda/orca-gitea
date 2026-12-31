// Connects tea on one machine: tea waits there, the person authorizes here, and the answer is passed on.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Host, Hosts, Terminal } from './hosts'
import type { Failure } from './protocol'
import { answerFrom, cofreLine, connectLine, disconnectLine, findAddress, findMissing, findProblem, findStep, findStop, isDone, newId, parseResult, type Helper, type Problem, type Result, type Step } from './shell'

/** tea waits 60 s from the moment it prints the address, which we read a little later. */
const SECONDS = 55
const ADDRESS_MS = 20_000
/** tea fetches the token and asks Gitea three things. */
const RESULT_MS = 40_000
/** gitea-connect ends by itself long before: each request lasts 25 minutes, and there are two at most. */
const COFRE_MS = 60 * 60_000
/** While a person is being waited for, there is no hurry. */
const COFRE_READ_MS = 3000
/** Without an answer for this long, the machine is taken for lost. Closing its terminal would withdraw the request. */
const COFRE_LOST_MS = 5 * 60_000

export class ConnectError extends Error {
  constructor(readonly code: Failure) { super(code) }
}
export type Connected = { user: string; git: Helper }
export type Connector = ReturnType<typeof createConnector>
type Listener = { port: number; answer: Promise<string>; expect(state: string): void; close(): void }

const asFailure = (problem: Problem): Failure => (problem === 'port' ? 'failed' : problem)

/** Waits on this computer for Gitea's answer. Any other request gets a 404 and changes nothing. */
async function listen(): Promise<Listener> {
  let expected: string | null = null
  let settle = (_answer: string) => {}
  let fail = (_error: Error) => {}
  const answer = new Promise<string>((resolve, reject) => { settle = resolve; fail = reject })
  answer.catch(() => {}) // read later, or not at all
  const server: Server = createServer((asked, reply) => {
    const url = new URL(asked.url ?? '/', 'http://127.0.0.1')
    const { code = '', state, error, error_description: why = '' } = Object.fromEntries(url.searchParams)
    let typed = ''
    if (asked.method === 'GET' && url.pathname === '/' && expected && state === expected) {
      try { typed = error === undefined ? answerFrom(code, state) : 'error' } catch { /* not an answer of Gitea */ }
    }
    reply.writeHead(typed ? 200 : 404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
    reply.end(typed ? 'OK. You can close this tab and go back to Orca. / Pode fechar esta aba e voltar ao Orca.' : 'Not found')
    if (!typed) return
    if (error === undefined) settle(typed)
    else fail(new ConnectError(asFailure(findProblem(`Error: ${error} ${why}`) ?? 'failed')))
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port, answer,
    expect(state) { expected = state },
    close() { server.close(); server.closeAllConnections(); fail(new ConnectError('failed')) }
  }
}

export function createConnector(hosts: Hosts, { seconds = SECONDS, address = ADDRESS_MS, result = RESULT_MS, cofre = COFRE_MS, lost = COFRE_LOST_MS } = {}) {
  const active = new Map<string, { finished: Promise<Connected>; stop(): void }>()

  /** One try. `relay` says who hears the browser: this plugin, or tea itself when it runs on this computer. */
  async function attempt(host: Host, url: string, relay: boolean, port?: number) {
    const listener = await listen()
    if (!relay) listener.close() // it only found a free port
    const id = newId()
    const use = port ?? listener.port
    let terminal: Terminal | null = null
    const close = async () => { listener.close(); await terminal?.close() }
    try {
      terminal = await hosts.start(host, connectLine(url, use, relay, id))
      const found = await hosts.until(terminal, (text) => findMissing(text, id) ?? findProblem(text) ?? findAddress(text, url, use), address)
      if (found === null) throw new ConnectError('failed')
      if (typeof found === 'object') {
        listener.expect(found.state)
        return { open: found.open, id, listener, terminal, close, port: use }
      }
      await close()
      if (found === 'port') return { taken: use }
      throw new ConnectError(found)
    } catch (error) {
      await close()
      throw error instanceof ConnectError ? error : new ConnectError('unreachable')
    }
  }
  type Started = Extract<Awaited<ReturnType<typeof attempt>>, { open: string }>

  async function finish(host: Host, url: string, { id, listener, terminal, close }: Started, relay: boolean): Promise<Connected> {
    let timer: NodeJS.Timeout | undefined
    let unseen = !relay // tea may have signed in without us reading how that went
    try {
      if (relay) {
        const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ConnectError('timeout')), seconds * 1000) })
        const typed = await Promise.race([listener.answer, late])
        unseen = true
        await terminal.type(typed)
      }
      const said = await hosts.until<Result | Problem>(terminal, (text) => parseResult(text, id) ?? findProblem(text), result + (relay ? 0 : seconds * 1000))
      if (said === null) throw new ConnectError('unverified')
      unseen = false
      if (typeof said === 'string') throw new ConnectError(asFailure(said))
      if (said.admin === 'allowed') throw new ConnectError('too-much-access')
      if (said.admin !== 'refused' || !said.user) throw new ConnectError('unverified')
      return { user: said.user, git: said.git }
    } catch (error) {
      throw error instanceof ConnectError ? error : new ConnectError('unreachable')
    } finally {
      clearTimeout(timer)
      await close()
      if (unseen) await hosts.ask(host, disconnectLine(url, id), (text) => isDone(text, id)).catch(() => {})
    }
  }

  /** Resolves with the address for the browser. */
  async function begin(host: Host, url: string): Promise<{ open: string }> {
    if (active.has(host.id)) throw new ConnectError('busy')
    active.set(host.id, { finished: Promise.reject(new ConnectError('failed')), stop() {} })
    active.get(host.id)!.finished.catch(() => {})
    try {
      let relay = host.kind !== 'local'
      let started = await attempt(host, url, relay)
      if ('taken' in started) {
        // WSL may share this computer's ports. Then our own listener was in the way, and is not needed.
        if (host.kind === 'wsl') relay = false
        started = await attempt(host, url, relay)
      }
      if ('taken' in started) throw new ConnectError('failed')
      const { close, open } = started
      const finished = finish(host, url, started, relay).finally(() => { active.delete(host.id); last.set(host.id, finished) })
      finished.catch(() => {})
      active.set(host.id, { finished, stop: () => { void close() } })
      return { open }
    } catch (error) {
      active.delete(host.id)
      throw error
    }
  }
  /** How the latest connection of each machine ended, for whoever asks after it did. */
  const last = new Map<string, Promise<Connected>>()
  const finished = (id: string): Promise<Connected> => active.get(id)?.finished ?? last.get(id) ?? Promise.reject(new ConnectError('failed'))

  /** Signs in with the login the person releases through Cofre. `onStep`: there is a request waiting for them. */
  async function throughCofre(host: Host, url: string, onStep: (step: Step) => void): Promise<Connected> {
    if (active.has(host.id)) throw new ConnectError('busy')
    // Not stopped with this plugin: Orca may stop an idle one while the person looks for their phone.
    active.set(host.id, { finished: Promise.reject(new ConnectError('failed')), stop() {} })
    active.get(host.id)!.finished.catch(() => {})
    let terminal: Terminal | null = null
    let asked: Step | null = null
    const id = newId()
    try {
      const started = terminal = await hosts.start(host, cofreLine(url, id))
      let heard = Date.now()
      const read = async () => {
        try { const now = await started.read(); heard = Date.now(); return now } catch (error) {
          if (Date.now() - heard > lost) throw error
          return { text: '', ended: false }
        }
      }
      const said = await hosts.until({ ...started, read }, (text) => {
        const step = findStep(text, id)
        if (step && step !== asked) onStep(asked = step)
        return parseResult(text, id) ?? findStop(text, id)
      }, cofre, COFRE_READ_MS)
      if (said === null) throw new ConnectError('failed')
      if (typeof said === 'string') throw new ConnectError(said)
      if (said.admin !== 'refused' || !said.user) throw new ConnectError('unverified')
      return { user: said.user, git: said.git }
    } catch (error) {
      throw error instanceof ConnectError ? error : new ConnectError('unreachable')
    } finally {
      active.delete(host.id)
      await terminal?.close()
    }
  }

  async function disconnect(host: Host, url: string): Promise<void> {
    if (active.has(host.id)) throw new ConnectError('busy')
    const id = newId()
    const done = await hosts.ask(host, disconnectLine(url, id), (text) => isDone(text, id)).catch(() => { throw new ConnectError('unreachable') })
    if (!done) throw new ConnectError('failed')
  }
  return { begin, finished, throughCofre, disconnect, stop: () => { for (const { stop } of active.values()) stop() } }
}
