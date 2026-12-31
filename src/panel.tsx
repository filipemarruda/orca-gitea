import { atom, Button, Callout, Card, EmptyState, Input, Link, plugin, read, Row, set, shell, Spinner, Stack, Text, type PanelContext } from 'orca'
import type { Answer, Failure, Row as Machine, Snapshot, Status } from './protocol'
import { text } from './text'

const data = atom<Snapshot | null>(null)
const failure = atom<Failure | null>(null)
/** The address being typed. Null while the saved one is shown. */
const typing = atom<string | null>(null)
/** How to sign in, and the machine whose other Git account the person was asked about. */
type Way = 'cofre' | undefined
const asking = atom<{ id: string; via: Way } | null>(null)

const TONES: Partial<Record<Status, 'success' | 'warning'>> = { connected: 'success', outside: 'success', expired: 'warning', unreachable: 'warning' }
const INSTALL = 'https://gitea.com/gitea/tea#installation'

async function send(act: Promise<Answer>): Promise<boolean> {
  set(failure, null)
  const answer = await act.catch((): Answer => ({ ok: false, error: 'failed' }))
  if (!answer.ok) set(failure, answer.error)
  return answer.ok
}
/** The worker may have to check the machines first. */
const LONG = { timeoutMs: 120_000 }
const refresh = () => send(plugin.request('gitea.refresh', undefined, LONG))
async function save(): Promise<void> {
  if (await send(plugin.request('gitea.url', { url: read(typing) ?? '' }))) set(typing, null)
}
function connect(row: Machine, via?: Way): void {
  const sure = row.status !== 'git' || read(asking)?.id === row.id
  set(asking, sure ? null : { id: row.id, via })
  if (sure) void send(plugin.request('gitea.connect', { id: row.id, ...(via && { via }) }, LONG))
}
const open = (url: string) => { shell.openExternal(url).catch(() => set(failure, 'failed')) }

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('gitea.changed', (now) => set(data, now)))
  plugin.request('gitea.list').then((now) => set(data, now), () => set(failure, 'failed'))
}

function Address({ url }: { url: string }) {
  const t = text()
  const typed = read(typing)
  if (url && typed === null) {
    return (
      <Row gap="xs" justify="between">
        <Text size="sm">{url}</Text>
        <Button variant="ghost" size="sm" onPress={() => set(typing, url)}>{t.change}</Button>
      </Row>
    )
  }
  return (
    <Stack gap="sm">
      <Input label={t.address} value={typed ?? ''} placeholder="https://gitea.example.com" onChange={(value: string) => set(typing, value)} onSubmit={save} />
      <Text muted size="xs">{t.addressHint}</Text>
      <Row gap="xs" justify="end">
        {url ? <Button variant="ghost" onPress={() => set(typing, null)}>{t.cancel}</Button> : null}
        <Button variant="solid" tone="accent" disabled={!typed} onPress={save}>{t.save}</Button>
      </Row>
    </Stack>
  )
}

function Actions({ row, cofre }: { row: Machine; cofre: string }) {
  const t = text()
  const address = row.open
  if (address) {
    return (
      <Stack gap="xs">
        <Text size="xs">{t.waiting}</Text>
        <Row justify="end"><Button variant="solid" tone="accent" icon="open-external" onPress={() => open(address)}>{t.authorize}</Button></Row>
      </Stack>
    )
  }
  if (row.waiting) {
    return (
      <Stack gap="xs">
        <Text size="xs">{t.cofre[row.waiting]}</Text>
        {cofre ? <Row justify="end"><Button variant="solid" tone="accent" icon="open-external" onPress={() => open(cofre)}>{t.openCofre}</Button></Row> : null}
      </Stack>
    )
  }
  if (row.busy) return <Spinner label={row.busy === 'connecting' ? t.preparing : t.disconnecting} />
  if (row.status === 'no-tea') return <Link href={INSTALL}>{t.install}</Link>
  const asked = read(asking)
  if (asked?.id === row.id && row.status === 'git') {
    return (
      <Stack gap="xs">
        <Text size="xs">{t.switchTo(row.user ?? '')}</Text>
        <Row gap="xs" justify="end">
          <Button variant="ghost" onPress={() => set(asking, null)}>{t.cancel}</Button>
          <Button variant="solid" tone="accent" onPress={() => connect(row, asked.via)}>{t.useMine}</Button>
        </Row>
      </Stack>
    )
  }
  const mine = row.status === 'connected' || row.status === 'expired'
  const free = row.status === 'none' || row.status === 'git' || row.status === 'expired'
  if (!mine && !free) return null
  return (
    <Row gap="xs" justify="end">
      {mine ? <Button variant="ghost" size="sm" onPress={() => { void send(plugin.request('gitea.disconnect', { id: row.id }, LONG)) }}>{t.disconnect}</Button> : null}
      {free ? <Button size="sm" onPress={() => connect(row)}>{row.cofre ? t.viaBrowser : mine ? t.reconnect : t.connect}</Button> : null}
      {free && row.cofre ? <Button size="sm" onPress={() => connect(row, 'cofre')}>{t.viaCofre}</Button> : null}
    </Row>
  )
}

function MachineCard({ row, url, cofre }: { row: Machine; url: string; cofre: string }) {
  const t = text()
  return (
    <Card title={row.id === 'local' ? t.here : row.name}>
      <Stack gap="sm">
        <Text size="sm" tone={TONES[row.status]} muted={!TONES[row.status]}>{t.status(row)}</Text>
        {row.status === 'connected' && row.git === 'other' ? <Text muted size="xs">{t.otherGit}</Text> : null}
        {row.error ? <Callout tone="danger">{t.errors[row.error]}</Callout> : null}
        {row.error === 'other-grant' ? <Row justify="end"><Applications url={url} /></Row> : null}
        <Actions row={row} cofre={cofre} />
      </Stack>
    </Card>
  )
}
function Applications({ url }: { url: string }) {
  return <Button variant="ghost" size="sm" icon="open-external" onPress={() => open(`${url}/user/settings/applications`)}>{text().applications}</Button>
}

export default function Panel() {
  const t = text()
  const now = read(data)
  const error = read(failure) ?? (now?.failed ? 'failed' : null)
  if (!now) return error ? <Callout tone="danger">{t.errors[error]}</Callout> : <Spinner label={t.checking} />
  return (
    <Stack gap="md">
      {error ? <Callout tone="danger">{t.errors[error]}</Callout> : null}
      <Address url={now.url} />
      {now.url ? now.rows.map((row) => <MachineCard key={row.id} row={row} url={now.url} cofre={now.cofre} />) : null}
      {now.url && !now.rows.length && !now.loading ? <EmptyState title={t.noMachines} /> : null}
      {now.url ? (
        <Stack gap="xs">
          <Row justify="end">{now.loading ? <Spinner label={t.checking} /> : <Button variant="ghost" size="sm" icon="refresh" onPress={refresh}>{t.refresh}</Button>}</Row>
          <Text muted size="xs">{t.scope}</Text>
          {now.rows.some((row) => row.status === 'connected') ? <Text muted size="xs">{t.access}</Text> : null}
          {now.rows.some((row) => row.status === 'connected') ? <Row justify="end"><Applications url={now.url} /></Row> : null}
        </Stack>
      ) : null}
    </Stack>
  )
}
