import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { ConnectError, type Connected, type Connector } from './connect'
import type { Host, Hosts } from './hosts'
import type { Failure, Snapshot } from './protocol'
import type { MachineState } from './shell'
import { deactivate, start } from './worker'

const URL_ = 'https://gitea.example'
const bare: MachineState = { machine: 'lane', tea: true, logins: [], live: null, gitUser: null, helper: 'none', cofre: false }
const mine = (url = URL_) => ({ name: 'orca-gitea', url, user: 'ana' })
const at = (id: string, change: Partial<Host> = {}): Host => ({ id, name: id, kind: 'remote', platform: 'linux', folder: 'w', reachable: true, ...change })

async function boot(states: Record<string, MachineState | null>, { url = URL_ as string, cofre = '', extra = [] as Host[] } = {}) {
  const asked: string[] = []
  const did: string[] = []
  const ends = new Map<string, { resolve(value: Connected): void; reject(error: Error): void; promise: Promise<Connected> }>()
  const state = { states, fail: null as Failure | null, listFails: false }
  const hosts = {
    list: async () => { if (state.listFails) throw new Error('orca did not answer'); return [...Object.keys(states).map((id) => at(id)), ...extra] },
    ask: async (host: Host) => { asked.push(host.id); return state.states[host.id] }
  } as unknown as Hosts
  const connector: Connector = {
    begin: async (host, to) => {
      did.push(`connect ${host.id} ${to}`)
      if (state.fail) throw new ConnectError(state.fail)
      let end = {} as any
      const promise = new Promise<Connected>((resolve, reject) => { end = { resolve, reject } })
      promise.catch(() => {})
      ends.set(host.id, { ...end, promise })
      return { open: `${to}/login/oauth/authorize?state=x` }
    },
    finished: (id) => ends.get(id)!.promise,
    throughCofre: (host, to, onStep) => {
      did.push(`cofre ${host.id} ${to}`)
      const promise = new Promise<Connected>((resolve, reject) => { ends.set(host.id, { resolve, reject, promise: null as any }) })
      onStep('login')
      return promise
    },
    disconnect: async (host, to) => { did.push(`disconnect ${host.id} ${to}`); state.states[host.id] = bare },
    stop: () => { did.push('stop') }
  }
  const host = mockHost({ settings: { url, cofre } })
  const worker = await mountWorker({ default: (orca: any) => start(orca, hosts, connector, async () => ({ plugins: [] }) as any), deactivate } as any, { host })
  const list = () => worker.request('gitea.list') as Promise<Snapshot>
  const settled = async (until: (now: Snapshot) => boolean = (now) => !now.loading && now.rows.every((row) => !row.busy)) => {
    for (let i = 0; i < 200; i++) { const now = await list(); if (until(now)) return now; await new Promise((resolve) => setTimeout(resolve, 2)) }
    throw new Error('never settled')
  }
  return { state, asked, did, ends, host, worker, list, settled }
}
const row = (now: Snapshot, id: string) => now.rows.find((one) => one.id === id)!

test('says how each machine stands, and asks only those that can answer', async () => {
  const { asked, settled } = await boot({
    connected: { ...bare, logins: [mine()], live: 'ana', helper: 'ours' }, expired: { ...bare, logins: [mine()] },
    outside: { ...bare, logins: [{ name: 'work', url: URL_, user: 'bob' }], gitUser: 'bob' }, git: { ...bare, gitUser: 'dev-bot' },
    none: { ...bare, logins: [{ name: 'work', url: 'https://elsewhere.example', user: 'bob' }] }, notea: { ...bare, tea: false, gitUser: 'x' }, silent: null
  }, { extra: [at('windows', { platform: 'win32', folder: null }), at('off', { reachable: false }), at('empty', { folder: null })] })
  const { rows } = await settled()
  assert.deepEqual(rows.map((one) => [one.id, one.status, one.user]), [
    ['connected', 'connected', 'ana'], ['expired', 'expired', 'ana'], ['outside', 'outside', 'bob'], ['git', 'git', 'dev-bot'], ['none', 'none', null],
    ['notea', 'no-tea', null], ['silent', 'unreachable', null], ['windows', 'windows', null], ['off', 'unreachable', null], ['empty', 'no-folder', null]])
  assert.equal(asked.length, 7)
})
test('each machine is checked once, until somebody asks again', async () => {
  const { asked, worker, settled } = await boot({ a: bare })
  await settled(); await settled()
  assert.equal(asked.length, 1)
  await Promise.all([worker.request('gitea.refresh'), worker.request('gitea.refresh')])
  assert.equal(asked.length, 2)
})
test('nothing is opened before there is an address', async () => {
  const { asked, worker, settled, host } = await boot({ a: bare }, { url: '' })
  assert.deepEqual([(await settled()).url, asked.length], ['', 0])
  assert.deepEqual(await worker.request('gitea.url', { url: 'http://gitea.example' }), { ok: false, error: 'bad-url' })
  assert.deepEqual(await worker.request('gitea.url', { url: ` ${URL_}/ ` }), { ok: true })
  assert.deepEqual([(await settled()).url, host.data().settings.url, asked.length], [URL_, URL_, 1])
})
test('connects: the address to authorize at, then who it is', async () => {
  const { worker, settled, list, ends, asked } = await boot({ a: bare })
  await settled()
  assert.deepEqual(await worker.request('gitea.connect', { id: 'a' }), { ok: true })
  const waiting = row(await settled((now) => row(now, 'a').open !== null), 'a')
  assert.deepEqual([waiting.busy, waiting.open], ['connecting', `${URL_}/login/oauth/authorize?state=x`])
  assert.deepEqual(await worker.request('gitea.connect', { id: 'a' }), { ok: false, error: 'busy' })
  assert.deepEqual(await worker.request('gitea.disconnect', { id: 'a' }), { ok: false, error: 'busy' })
  await worker.request('gitea.refresh')
  assert.equal(row(await list(), 'a').busy, 'connecting', 'a refresh leaves it alone')
  ends.get('a')!.resolve({ user: 'ana', git: 'other' })
  assert.deepEqual(row(await settled(), 'a'), { id: 'a', name: 'a', status: 'connected', user: 'ana', git: 'other', busy: null, open: null, error: null, cofre: false, waiting: null })
  assert.equal(asked.length, 1)
})
test('a failure says why and shows how the machine was left', async () => {
  const { worker, settled, state, ends } = await boot({ a: { ...bare, logins: [mine()] } })
  await settled()
  state.states.a = bare
  await worker.request('gitea.connect', { id: 'a' })
  await settled((now) => row(now, 'a').open !== null)
  ends.get('a')!.reject(new ConnectError('timeout'))
  const left = row(await settled(), 'a')
  assert.deepEqual([left.status, left.error, left.open], ['none', 'timeout', null])
  state.fail = 'other-grant'
  await worker.request('gitea.connect', { id: 'a' })
  assert.equal(row(await settled(), 'a').error, 'other-grant')
  await worker.request('gitea.refresh')
  assert.equal(row(await settled(), 'a').error, null)
})
test('touches only the login it made, also after the address changed', async () => {
  const { worker, settled, did } = await boot({
    outside: { ...bare, logins: [{ name: 'work', url: URL_, user: 'bob' }] }, old: { ...bare, logins: [mine('https://old.example')] }, a: { ...bare, logins: [mine()], live: 'ana' }
  })
  await settled()
  for (const kind of ['gitea.connect', 'gitea.disconnect'] as const) for (const id of ['outside', 'nobody']) assert.deepEqual(await worker.request(kind, { id }), { ok: false, error: 'failed' })
  await worker.request('gitea.connect', { id: 'old' })
  await settled((now) => row(now, 'old').open !== null)
  await worker.request('gitea.disconnect', { id: 'a' })
  assert.equal(row(await settled((now) => !row(now, 'a').busy), 'a').status, 'none')
  assert.deepEqual(did, ['disconnect old https://old.example', `connect old ${URL_}`, `disconnect a ${URL_}`])
})
test('no list of machines is an error, not an empty list', async () => {
  const { state, settled, worker } = await boot({ a: bare })
  await settled()
  state.listFails = true
  await worker.request('gitea.refresh')
  assert.equal((await settled()).failed, true)
})
test('a worker Orca stopped while the panel was open checks the machines again on the next click', async () => {
  const { worker, did } = await boot({ a: bare, b: { ...bare, logins: [mine()] } })
  assert.deepEqual(await worker.request('gitea.connect', { id: 'a' }), { ok: true })
  const other = await boot({ b: { ...bare, logins: [mine()] } })
  assert.deepEqual(await other.worker.request('gitea.disconnect', { id: 'b' }), { ok: true })
  assert.deepEqual([did, other.did], [[`connect a ${URL_}`], [`disconnect b ${URL_}`]])
})
test('an address changed during a connection does not pass the login off as one of the new address', async () => {
  const { worker, settled, state, ends } = await boot({ a: bare })
  await settled()
  await worker.request('gitea.connect', { id: 'a' })
  await settled((now) => row(now, 'a').open !== null)
  state.states.a = { ...bare, logins: [mine()], live: 'ana' }
  await worker.request('gitea.url', { url: 'https://new.example' })
  await settled((now) => !now.loading)
  ends.get('a')!.resolve({ user: 'ana', git: 'ours' })
  assert.equal(row(await settled(), 'a').status, 'none')
})
test('a machine paired by its IP address goes by its own name', async () => {
  const { settled } = await boot({ '192.0.2.7': bare, laptop: bare })
  assert.deepEqual((await settled()).rows.map((one) => one.name), ['lane', 'laptop'])
})

test('through the Cofre only where the machine offers it', async () => {
  const { worker, settled, did, ends } = await boot({ a: { ...bare, cofre: true }, b: bare, old: { ...bare, cofre: true, logins: [mine('https://old.example')] } })
  assert.deepEqual((await settled()).rows.map((one) => one.cofre), [true, false, true])
  assert.deepEqual(await worker.request('gitea.connect', { id: 'b', via: 'cofre' }), { ok: false, error: 'failed' })
  assert.deepEqual(await worker.request('gitea.connect', { id: 'a', via: 'cofre' }), { ok: true })
  const waiting = row(await settled((now) => row(now, 'a').waiting !== null), 'a')
  assert.deepEqual([waiting.busy, waiting.waiting, waiting.open], ['connecting', 'login', null])
  ends.get('a')!.reject(new ConnectError('declined'))
  const left = row(await settled((now) => !row(now, 'a').busy), 'a')
  assert.deepEqual([left.status, left.error, left.waiting], ['none', 'declined', null])
  await worker.request('gitea.connect', { id: 'old', via: 'cofre' })
  await settled((now) => row(now, 'old').waiting !== null)
  ends.get('old')!.resolve({ user: 'ana', git: 'ours' })
  assert.deepEqual([row(await settled(), 'old').status, row(await settled(), 'old').waiting], ['connected', null])
  assert.deepEqual(did, [`cofre a ${URL_}`, `cofre old ${URL_}`], 'the login that was there is only replaced once the new one works')
  assert.equal((await settled()).cofre, '')
})
test('the address of the Cofre page is used only when it is one', async () => {
  for (const [set, expected] of [['https://cofre.example/page', 'https://cofre.example/page'], ['javascript:alert(1)', ''], ['', '']]) {
    const { settled } = await boot({ a: bare }, { cofre: set })
    assert.equal((await settled()).cofre, expected)
  }
})
