import { request } from 'node:http'
import { assert, test } from 'orca/testing'
import { ConnectError, createConnector } from './connect'
import type { Host, Hosts, Terminal } from './hosts'
import { SCOPES } from './shell'

const URL_ = 'https://gitea.example'
const host = (kind: Host['kind'] = 'remote', id = 'env-1'): Host => ({ id, name: id, kind, platform: 'linux', folder: 'w', reachable: true })
const STATE = 'S'.repeat(32)
const CODE = 'gta_secret-code'
const encode = (value: string) => Buffer.from(value).toString('base64')

/** A machine whose tea prints an address and finishes when the answer is typed. */
function fake({ admin = 'refused', busyPort = 0, first = '', silent = false, stuck = false } = {}) {
  const seen = { typed: [] as string[], closed: 0, started: [] as string[] }
  const start = async (_host: Host, line: string): Promise<Terminal> => {
    seen.started.push(line)
    const port = /--redirect-url http:\/\/127\.0\.0\.1:(\d+)/.exec(line)?.[1]
    const id = /%s\.\\n" 1 (\w+) /.exec(line)![1]!
    let text = first
    if (!port) text = `GITEA1:${id}:end:.`
    else if (seen.started.length <= busyPort) text = 'Error: authorization failed: failed to start local server: in use'
    else if (!first && !silent) text = `${URL_}/login/oauth/authorize?scope=admin&redirect_uri=http%3A%2F%2F127.0.0.1%3A${port}&state=${STATE}`
    const finish = () => { if (!stuck) text += `\nGITEA1:${id}:user:${encode('ana')}.\nGITEA1:${id}:admin:${encode(admin)}.\nGITEA1:${id}:git:${encode('ours')}.\nGITEA1:${id}:end:.` }
    if (!line.includes('read -r q')) setTimeout(finish, 30)
    return { read: async () => ({ text: text.replace(/^no-\w+$/, (what) => `GITEA1:${id}:problem:${encode(what)}.`), ended: false }), type: async (typed) => { seen.typed.push(typed); finish() }, close: async () => { seen.closed++ } }
  }
  const until: Hosts['until'] = async (terminal, parse, ms) => {
    for (const end = Date.now() + ms; ;) {
      const found = parse((await terminal.read()).text)
      if (found !== null || Date.now() > end) return found
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
  }
  const hosts = { start, until, list: async () => [], ask: async (at: Host, line: string, parse: any, ms = 100) => { const terminal = await start(at, line); try { return await until(terminal, parse, ms) } finally { await terminal.close() } } } as unknown as Hosts
  return { seen, hosts }
}
const back = (open: string) => new URL(open).searchParams.get('redirect_uri')!
const visit = (url: string, method = 'GET') => new Promise<number>((resolve, reject) => { request(url, { method }, (answer) => { answer.resume(); resolve(answer.statusCode!) }).on('error', reject).end() })
const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (error) => (error instanceof ConnectError ? error.code : String(error)))

test('the answer of the browser reaches tea once, and a made-up one never does', async () => {
  const { seen, hosts } = fake()
  const connector = createConnector(hosts)
  const { open } = await connector.begin(host(), URL_)
  assert.equal(new URL(open).searchParams.get('scope'), SCOPES)
  const url = back(open)
  assert.deepEqual([await visit(`${url}/?code=evil&state=wrong`), await visit(`${url}/x?code=evil&state=${STATE}`), await visit(`${url}/?code=evil&state=${STATE}`, 'POST'), await visit(`${url}/?code=a%22b&state=${STATE}`)], [404, 404, 404, 404])
  assert.equal(await visit(`${url}/?code=${CODE}&state=${STATE}`), 200)
  assert.deepEqual(await connector.finished('env-1'), { user: 'ana', git: 'ours' })
  assert.deepEqual(seen.typed, [`code=${CODE}&state=${STATE}`])
  assert.equal(seen.closed, 1)
  await assert.rejects(visit(`${url}/`)) // the listener is gone
})
test('what Gitea refuses is told apart', async () => {
  for (const [query, expected] of [['error=server_error&error_description=a+grant+exists+with+different+scope', 'other-grant'], ['error=access_denied', 'refused'], ['error=server_error', 'failed']]) {
    const { seen, hosts } = fake()
    const connector = createConnector(hosts)
    const { open } = await connector.begin(host(), URL_)
    await visit(`${back(open)}/?${query}&state=${STATE}`)
    assert.equal(await code(connector.finished('env-1')), expected)
    assert.deepEqual([seen.typed, seen.closed], [[], 1])
  }
})
test('nobody answers in time, and a second try works', async () => {
  const { seen, hosts } = fake()
  const connector = createConnector(hosts, { seconds: 0.05 })
  const late = await connector.begin(host(), URL_)
  assert.equal(await code(connector.finished('env-1')), 'timeout')
  assert.equal(seen.closed, 1)
  await assert.rejects(visit(`${back(late.open)}/`))
  const again = createConnector(hosts)
  const { open } = await again.begin(host(), URL_)
  await visit(`${back(open)}/?code=${CODE}&state=${STATE}`)
  assert.equal(await code(again.finished('env-1')), 'ok')
})
test('a login that can administer, or that nobody could check, is an error', async () => {
  for (const [admin, expected] of [['allowed', 'too-much-access'], ['unknown', 'unverified']]) {
    const connector = createConnector(fake({ admin }).hosts)
    const { open } = await connector.begin(host(), URL_)
    await visit(`${back(open)}/?code=${CODE}&state=${STATE}`)
    assert.equal(await code(connector.finished('env-1')), expected)
  }
})
test('a login nobody saw being checked is undone', async () => {
  const { seen, hosts } = fake({ stuck: true })
  const connector = createConnector(hosts, { result: 20 })
  const { open } = await connector.begin(host(), URL_)
  await visit(`${back(open)}/?code=${CODE}&state=${STATE}`)
  assert.equal(await code(connector.finished('env-1')), 'unverified')
  assert.equal(seen.started.length, 2)
  assert.ok(seen.started[1]!.includes('logout orca-gitea') && !seen.started[1]!.includes('login add'))
  assert.equal(seen.closed, 2)
  // Nothing was signed in when nobody authorized, so there is nothing to undo.
  const late = fake()
  const second = createConnector(late.hosts, { seconds: 0.02 })
  await second.begin(host(), URL_)
  await code(second.finished('env-1'))
  assert.equal(late.seen.started.length, 1)
})
test('one connection at a time on a machine, and several machines at once', async () => {
  const connector = createConnector(fake().hosts)
  const opened = await Promise.all([connector.begin(host('remote', 'a'), URL_), connector.begin(host('remote', 'b'), URL_)])
  assert.equal(await code(connector.begin(host('remote', 'a'), URL_)), 'busy')
  for (const { open } of opened) await visit(`${back(open)}/?code=${CODE}&state=${STATE}`)
  assert.deepEqual([await code(connector.finished('a')), await code(connector.finished('b'))], ['ok', 'ok'])
})
test('a port taken over there: another port, and on WSL no listener, since Windows passes the answer on', async () => {
  const remote = fake({ busyPort: 1 })
  const first = createConnector(remote.hosts)
  const { open } = await first.begin(host(), URL_)
  const ports = remote.seen.started.map((line) => /127\.0\.0\.1:(\d+) /.exec(line)![1])
  assert.ok(ports[0] !== ports[1])
  await visit(`${back(open)}/?code=${CODE}&state=${STATE}`)
  assert.equal(await code(first.finished('env-1')), 'ok')
  const wsl = fake({ busyPort: 1 })
  const second = createConnector(wsl.hosts)
  const answer = await second.begin(host('wsl'), URL_)
  await assert.rejects(visit(`${back(answer.open)}/`))
  assert.equal(await code(second.finished('env-1')), 'ok')
  assert.deepEqual(wsl.seen.typed, [])
  assert.equal(await code(createConnector(fake({ busyPort: 9 }).hosts).begin(host(), URL_)), 'failed')
})
test('no tea, no address, and a machine that goes away', async () => {
  assert.equal(await code(createConnector(fake({ first: 'no-tea' }).hosts).begin(host(), URL_)), 'no-tea')
  assert.equal(await code(createConnector(fake({ first: 'no-curl' }).hosts).begin(host(), URL_)), 'no-curl')
  const quiet = fake({ silent: true })
  assert.equal(await code(createConnector(quiet.hosts, { address: 20 }).begin(host(), URL_)), 'failed')
  assert.equal(quiet.seen.closed, 1)
  const gone = { ...fake().hosts, start: async () => { throw new Error(`terminal create: ${CODE}`) } } as unknown as Hosts
  const error = await createConnector(gone).begin(host(), URL_).catch((caught) => caught)
  assert.deepEqual([error.code, String(error).includes(CODE)], ['unreachable', false])
})
test('stopping closes what is open', async () => {
  const { seen, hosts } = fake()
  const connector = createConnector(hosts)
  const { open } = await connector.begin(host(), URL_)
  connector.stop()
  assert.equal(await code(connector.finished('env-1')), 'failed')
  assert.ok(seen.closed >= 1)
  await assert.rejects(visit(`${back(open)}/`))
})

/** A machine whose gitea-connect says `lines`, one more at each read. */
function withCofre(...lines: string[]) {
  const { hosts, seen } = fake()
  let reads = 0
  const start = async (_host: Host, line: string): Promise<Terminal> => {
    seen.started.push(line)
    const id = /--panel (\w+)/.exec(line)![1]
    return { read: async () => ({ text: lines.slice(0, ++reads).join('\n').replaceAll('ID', id!), ended: reads > lines.length }), type: async () => { throw new Error('nothing is typed') }, close: async () => { seen.closed++ } }
  }
  return { seen, hosts: { ...hosts, start } as Hosts }
}
const says = (key: string, value = '') => `GITEA1:ID:${key}:${encode(value)}.`
test('through the Cofre: says what the person is asked for, then who it is', async () => {
  const { seen, hosts } = withCofre(says('step', 'login'), says('step', 'code'), [says('user', 'ana'), says('admin', 'refused'), says('git', 'ours'), says('end')].join('\n'))
  const steps: string[] = []
  assert.deepEqual(await createConnector(hosts).throughCofre(host(), URL_, (step) => steps.push(step)), { user: 'ana', git: 'ours' })
  assert.deepEqual([steps, seen.closed, seen.started.length], [['login', 'code'], 1, 1])
})
test('through the Cofre: a failure is told apart, and the machine is free again', async () => {
  for (const [lines, expected] of [[[says('problem', 'declined')], 'declined'], [[says('step', 'login'), says('problem', 'screen')], 'screen'], [['sh: gitea-connect: not found'], 'failed'], [[[says('user', 'ana'), says('admin', 'allowed'), says('end')].join('\n')], 'unverified']] as const) {
    const { seen, hosts } = withCofre(...lines)
    const connector = createConnector(hosts, { cofre: 50 })
    const first = connector.throughCofre(host(), URL_, () => {})
    assert.equal(await code(connector.throughCofre(host(), URL_, () => {})), 'busy')
    assert.equal(await code(first), expected)
    assert.equal(seen.closed, 1)
    assert.equal(await code(connector.throughCofre(host(), URL_, () => {})), expected, 'not busy any more')
  }
})
test('through the Cofre: a connection that drops for a while does not withdraw the request', async () => {
  const drops = (lost: number) => {
    const { seen, hosts } = withCofre(says('step', 'login'), [says('user', 'ana'), says('admin', 'refused'), says('git', 'ours'), says('end')].join('\n'))
    let fails = 6
    const start: Hosts['start'] = async (...args) => { const terminal = await hosts.start(...args); return { ...terminal, read: () => (fails-- > 0 ? Promise.reject(new Error('gone')) : terminal.read()) } }
    return { seen, going: createConnector({ ...hosts, start } as Hosts, { lost }).throughCofre(host(), URL_, () => {}) }
  }
  assert.deepEqual(await drops(60_000).going, { user: 'ana', git: 'ours' })
  assert.equal(await code(drops(-1).going), 'unreachable')
})
test('through the Cofre: it goes on there when Orca stops this plugin', async () => {
  const { seen, hosts } = withCofre(says('step', 'login'))
  const connector = createConnector(hosts, { cofre: 200 })
  const going = code(connector.throughCofre(host(), URL_, () => {}))
  await new Promise((resolve) => setTimeout(resolve, 5))
  connector.stop()
  assert.equal(seen.closed, 0)
  await going
})
