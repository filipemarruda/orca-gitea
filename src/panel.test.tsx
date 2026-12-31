import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { Answer, Row, Snapshot } from './protocol'

const URL_ = 'https://gitea.example'
const row = (change: Partial<Row> = {}): Row => ({ id: 'a', name: 'lane', status: 'none', user: null, git: 'none', busy: null, open: null, error: null, cofre: false, waiting: null, ...change })
const snapshot = (rows: Row[], change: Partial<Snapshot> = {}): Snapshot => ({ url: URL_, rows, cofre: '', loading: false, failed: false, ...change })

async function open(first: Snapshot, locale = 'en-US') {
  const calls: unknown[] = []
  const state = { answer: { ok: true } as Answer }
  const heard = (name: string) => (input: unknown) => { calls.push([name, input]); return state.answer }
  const host = mockHost({
    requests: { 'gitea.list': () => first, 'gitea.refresh': heard('refresh'), 'gitea.url': heard('url'), 'gitea.connect': heard('connect'), 'gitea.disconnect': heard('disconnect') },
    results: { 'shell.openExternal': { opened: true } }
  })
  const view = await mount(panel, { host, locale })
  const clean = () => assert.deepEqual([view.errors, view.refusals, view.warnings], [[], [], []])
  return { calls, state, view, host, clean }
}

test('says how each machine stands, and offers only what makes sense there', async () => {
  const cases: [Partial<Row>, string, string[]][] = [
    [{ status: 'connected', user: 'ana' }, 'tea connected as ana', ['Disconnect']], [{ status: 'expired', user: 'ana' }, 'tea signed in as ana, but Gitea does not answer it', ['Disconnect', 'Connect again']],
    [{ status: 'outside', user: 'ana' }, 'tea connected as ana, outside this plugin', []], [{ status: 'git', user: 'dev-bot' }, 'Git connected as dev-bot', ['Connect']],
    [{ status: 'none' }, 'Not connected', ['Connect']], [{ status: 'no-tea' }, 'tea is not installed', []], [{ status: 'windows' }, 'Windows is not supported yet', []],
    [{ status: 'no-folder' }, 'Add a project on this machine in Orca first', []], [{ status: 'unreachable' }, 'No contact', []], [{ status: 'checking' }, 'Checking…', []]]
  for (const [change, says, offers] of cases) {
    const { view, clean } = await open(snapshot([row(change)]))
    assert.ok(view.find({ text: says }), says)
    for (const label of ['Connect', 'Connect again', 'Disconnect']) assert.equal(view.find({ role: 'button', text: label }) !== null, offers.includes(label), `${change.status}: ${label}`)
    clean()
    await view.unmount()
  }
})
test('connects after one click, and Gitea opens with the next', async () => {
  const { calls, view, host, clean } = await open(snapshot([row()]))
  await view.press({ text: 'Connect' })
  assert.deepEqual(calls, [['connect', { id: 'a' }]])
  clean()
  await view.unmount()
  const ready = await open(snapshot([row({ busy: 'connecting', open: `${URL_}/login/oauth/authorize?state=x` })]))
  await ready.view.press({ text: 'Open Gitea to authorize' })
  assert.deepEqual(ready.host.callsOf('shell.openExternal'), [{ url: `${URL_}/login/oauth/authorize?state=x` }])
  ready.clean()
  await ready.view.unmount()
})
test('another Git account there is asked about before it is replaced', async () => {
  const { calls, view, clean } = await open(snapshot([row({ status: 'git', user: 'dev-bot' })]))
  await view.press({ text: 'Connect' })
  assert.equal(calls.length, 0)
  assert.ok(view.find({ text: /uses dev-bot there. Use your account instead/ }))
  await view.press({ text: 'Cancel' })
  assert.equal(view.find({ text: 'Use my account' }), null)
  await view.press({ text: 'Connect' })
  await view.press({ text: 'Use my account' })
  assert.deepEqual(calls, [['connect', { id: 'a' }]])
  clean()
  await view.unmount()
})
test('an older authorization leads to where it can be revoked', async () => {
  const { view, host, clean } = await open(snapshot([row({ error: 'other-grant' })]))
  assert.ok(view.find({ text: /already has an authorization/ }))
  await view.press({ text: 'Open my applications in Gitea' })
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: `${URL_}/user/settings/applications` }])
  clean()
  await view.unmount()
})
test('without an address it asks for one, and says what is wrong with it', async () => {
  const { calls, state, view, clean } = await open(snapshot([], { url: '' }))
  assert.equal(view.find({ text: 'Check again' }), null)
  state.answer = { ok: false, error: 'bad-url' }
  await view.type({ role: 'textbox' }, 'gitea')
  await view.press({ text: 'Save' })
  assert.deepEqual(calls, [['url', { url: 'gitea' }]])
  assert.ok(view.find({ text: /Use the full address/ }))
  clean()
  await view.unmount()
})
test('in Portuguese, with refresh and what disconnecting does not do', async () => {
  const { calls, view, clean } = await open(snapshot([row({ status: 'connected', user: 'ana', git: 'other' }), row({ id: 'local', name: 'this machine', status: 'windows' })]), 'pt-BR')
  for (const says of ['tea conectado como ana', /revogue o tea no Gitea/, /O Git continua com a configuração/]) assert.ok(view.find({ text: says }), String(says))
  assert.ok(JSON.stringify(view.tree()).includes('"Este computador"'))
  await view.press({ text: 'Verificar de novo' })
  await view.press({ text: 'Desconectar' })
  assert.deepEqual(calls.map((call: any) => call[0]), ['refresh', 'disconnect'])
  clean()
  await view.unmount()
})

test('a machine with the Cofre way offers both, and says where to answer', async () => {
  const { calls, view, clean } = await open(snapshot([row({ cofre: true })]))
  await view.press({ text: 'Connect' })
  // Side by side when they fit; in a narrow sidebar the second goes below instead of out of the card.
  const rows = view.findAll({ type: 'Row' }).filter((r) => r.props.wrap)
  assert.equal(rows.length, 1)
  await view.press({ text: 'Sign in through Cofre' })
  assert.deepEqual(calls, [['connect', { id: 'a' }], ['connect', { id: 'a', via: 'cofre' }]])
  clean()
  await view.unmount()
  const ready = await open(snapshot([row({ cofre: true, busy: 'connecting', waiting: 'login' })], { cofre: 'https://cofre.example/page' }), 'pt-BR')
  assert.ok(ready.view.find({ text: /pedido no seu Cofre/ }))
  await ready.view.press({ text: 'Abrir o Cofre' })
  assert.deepEqual(ready.host.callsOf('shell.openExternal'), [{ url: 'https://cofre.example/page' }])
  ready.clean()
  await ready.view.unmount()
  const code = await open(snapshot([row({ cofre: true, busy: 'connecting', waiting: 'code' })]))
  assert.ok(code.view.find({ text: /two-step code/ }))
  assert.equal(code.view.find({ text: 'Open Cofre' }), null)
  await code.view.unmount()
})
test('another Git account is asked about before the Cofre too', async () => {
  const { calls, view, clean } = await open(snapshot([row({ cofre: true, status: 'git', user: 'dev-bot' })]))
  await view.press({ text: 'Sign in through Cofre' })
  assert.equal(calls.length, 0)
  await view.press({ text: 'Use my account' })
  assert.deepEqual(calls, [['connect', { id: 'a', via: 'cofre' }]])
  clean()
  await view.unmount()
})
