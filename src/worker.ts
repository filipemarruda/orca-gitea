import type { OrcaWorkerApi } from 'orca/worker'
import { ConnectError, createConnector, type Connector } from './connect'
import { createHosts, type Host, type Hosts } from './hosts'
import { orcaCli, type RunOrca } from './orca-cli'
import type { Answer, Failure, Row, Snapshot, Status } from './protocol'
import { giteaUrl, LOGIN, newId, parseState, stateLine } from './shell'

const PANEL = 'gitea'
/** `ownUrl`: where our login there points, which may be an address set earlier. */
type Machine = { host: Host; row: Row; ownUrl: string | null }
let stop = () => {}

/** Brings the panel forward. The plugin API has no call for this; the CLI does. */
async function openPanel(run: RunOrca): Promise<void> {
  const { plugins } = await run('plugin list', [])
  const mine = plugins.filter((plugin) => plugin.pluginKey.endsWith(`.${PANEL}`))
  const key = (mine.find((plugin) => plugin.status === 'running') ?? mine[0])?.pluginKey
  if (key) await run('plugin open', [key, '--panel', PANEL])
}

export function start(orca: OrcaWorkerApi, hosts: Hosts, connector: Connector, run: RunOrca): void {
  let machines: Machine[] = []
  let checked = '' // the address the machines were last checked for
  let checking: { url: string; done: Promise<void> } | null = null
  let failed = false

  const report = (error: unknown) => { orca.log(error instanceof Error ? error.message : 'unknown error') }
  const codeOf = (error: unknown): Failure => (error instanceof ConnectError ? error.code : 'failed')
  async function address(): Promise<string> {
    try { return giteaUrl(String((await orca.settings.get('url')) ?? '')) } catch { return '' }
  }
  /** Where the person answers requests. It is opened in their browser, so only a secure address is taken. */
  async function cofrePage(): Promise<string> {
    const set = String((await orca.settings.get('cofre')) ?? '').trim()
    return URL.canParse(set) && new URL(set).protocol === 'https:' ? new URL(set).href : ''
  }
  const snapshot = async (): Promise<Snapshot> => ({ url: await address(), cofre: await cofrePage(), rows: machines.map(({ row }) => row), loading: checking !== null, failed })
  const publish = () => { snapshot().then((now) => orca.panels.post('gitea.changed', now)).catch(report) }
  const change = (machine: Machine, to: Partial<Row>) => { machine.row = { ...machine.row, ...to }; publish() }

  async function inspect(machine: Machine, url: string): Promise<void> {
    const { host } = machine
    const say = (status: Status, user: string | null = null) => change(machine, { status, user, git: 'none' })
    if (host.platform === 'win32') return say('windows')
    if (!host.reachable) return say('unreachable')
    if (!host.folder) return say('no-folder')
    const id = newId()
    const state = await hosts.ask(host, stateLine(url, id), (text) => parseState(text, id)).catch(() => null)
    if (!state) return say('unreachable')
    const own = state.logins.find((login) => login.name === LOGIN)
    const other = state.logins.find((login) => login.name !== LOGIN && login.url === url)
    machine.ownUrl = own?.url ?? null
    machine.row.cofre = state.cofre
    if (/^[\d.]+$|:/.test(host.name) && state.machine) machine.row.name = state.machine // paired by its IP address
    if (!state.tea) return say('no-tea')
    if (own?.url === url) return change(machine, { status: state.live ? 'connected' : 'expired', user: state.live ?? own.user, git: state.helper })
    if (other) return say('outside', other.user)
    return state.gitUser ? say('git', state.gitUser) : say('none')
  }
  async function checkAll(url: string): Promise<void> {
    const found = await hosts.list()
    const busy = new Map(machines.filter(({ row }) => row.busy).map((machine) => [machine.host.id, machine]))
    machines = found.map((host) => busy.get(host.id) ?? { host, ownUrl: null, row: { id: host.id, name: host.name, status: 'checking', user: null, git: 'none', busy: null, open: null, error: null, cofre: false, waiting: null } })
    publish()
    await Promise.all(machines.filter(({ row }) => !row.busy).map((machine) => inspect(machine, url)))
  }
  /** One check at a time; whoever asks for the same address meanwhile shares it. */
  function check(url: string): Promise<void> {
    if (checking) return checking.url === url ? checking.done : checking.done.then(() => check(url))
    checked = url
    failed = false
    if (!url) { machines = []; publish(); return Promise.resolve() }
    const done = checkAll(url).catch((error) => { failed = true; report(error) }).finally(() => { checking = null; publish() })
    checking = { url, done }
    return done
  }

  /** Starts work on one machine and answers at once. How it went is on its row. */
  async function work(id: string, busy: 'connecting' | 'disconnecting', may: (row: Row) => boolean, act: (machine: Machine, url: string) => Promise<void>): Promise<Answer> {
    const url = await address()
    if (url && url !== checked) await check(url) // Orca stops an idle worker, also while the panel is open
    const machine = machines.find(({ host }) => host.id === id)
    if (machine?.row.busy) return { ok: false, error: 'busy' }
    if (!url || !machine || !may(machine.row)) return { ok: false, error: 'failed' }
    change(machine, { busy, error: null })
    act(machine, url).catch(async (error) => {
      report(new Error(`${machine.host.name}: ${codeOf(error)}`))
      change(machine, { open: null, waiting: null })
      await inspect(machine, url) // the login that was there may be gone
      change(machine, { error: codeOf(error) })
    }).finally(async () => {
      if (url !== checked) await inspect(machine, checked) // the address changed meanwhile
      change(machine, { busy: null, open: null, waiting: null })
    }).catch(report)
    return { ok: true }
  }

  orca.commands.register('gitea.open', () => openPanel(run))
  orca.panels.handle('gitea.list', async () => {
    const url = await address()
    if (url !== checked) void check(url)
    return snapshot()
  })
  orca.panels.handle('gitea.refresh', async (): Promise<Answer> => { await check(await address()); return failed ? { ok: false, error: 'failed' } : { ok: true } })
  orca.panels.handle('gitea.url', async ({ url }): Promise<Answer> => {
    let clean
    try { clean = giteaUrl(url) } catch { return { ok: false, error: 'bad-url' } }
    await orca.settings.set('url', clean)
    void check(clean)
    return { ok: true }
  })
  orca.panels.handle('gitea.connect', ({ id, via }) =>
    work(id, 'connecting', (row) => ['none', 'git', 'expired'].includes(row.status) && (!via || row.cofre), via ? throughCofre : throughBrowser))
  async function throughCofre(machine: Machine, url: string): Promise<void> {
    const { user, git } = await connector.throughCofre(machine.host, url, (waiting) => change(machine, { waiting }))
    machine.ownUrl = url
    change(machine, { status: 'connected', user, git })
  }
  async function throughBrowser(machine: Machine, url: string): Promise<void> {
    if (machine.ownUrl && machine.ownUrl !== url) await connector.disconnect(machine.host, giteaUrl(machine.ownUrl))
    const { open } = await connector.begin(machine.host, url)
    change(machine, { open })
    const { user, git } = await connector.finished(machine.host.id)
    machine.ownUrl = url
    change(machine, { status: 'connected', user, git })
  }
  orca.panels.handle('gitea.disconnect', ({ id }) => work(id, 'disconnecting', (row) => ['connected', 'expired'].includes(row.status), async (machine, url) => {
    await connector.disconnect(machine.host, machine.ownUrl ? giteaUrl(machine.ownUrl) : url)
    await inspect(machine, url)
  }))
  const watching = orca.settings.onDidChange(() => { address().then((url) => (url === checked ? undefined : check(url))).catch(report) })
  stop = () => { watching.dispose(); connector.stop() }
}

export default function activate(orca: OrcaWorkerApi): void {
  const run = orcaCli()
  const hosts = createHosts(run)
  start(orca, hosts, createConnector(hosts), run)
}
export function deactivate(): void { stop() }
