import { assert, test } from 'orca/testing'
import { createHosts, type Host } from './hosts'
import type { RunOrca } from './orca-cli'

const HOST: Host = { id: 'env-1', name: 'lane', kind: 'remote', platform: 'linux', folder: 'w1', reachable: true }
function orca(answers: Record<string, (args: string[]) => unknown>) {
  const calls: [string, string[]][] = []
  const run = (async (command: string, args: string[]) => { calls.push([command, args]); return (answers[command] ?? (() => ({})))(args) }) as RunOrca
  return { calls, named: (command: string) => calls.filter(([name]) => name === command), hosts: createHosts(run, { wait: 1, platform: 'win32' }) }
}

test('lists what can be reached, and one that fails hides no other', async () => {
  const { hosts, named } = orca({
    'host list': () => ({ hosts: [
      { kind: 'local', name: 'this machine', id: 'local' }, { kind: 'ssh', name: 's', id: 'ssh-1' }, { kind: 'wsl', name: 'idle', id: 'relayed-wsl:x', state: 'stopped' },
      { kind: 'environment', name: 'lane', id: 'env-1', platform: 'linux' }, { kind: 'environment', name: 'off', id: 'env-2', platform: 'linux' },
      { kind: 'environment', name: 'Ubuntu (WSL)', id: 'wsl:Ubuntu', platform: 'linux' }, { kind: 'environment', name: 'pc', id: 'env-3', platform: 'win32' }] }),
    'worktree ps': (args) => {
      if (args.includes('env-2')) throw new Error('offline')
      return { worktrees: args.includes('env-1') ? [{ worktreeId: 'old', isArchived: true }, { worktreeId: 'side' }, { worktreeId: 'main', isMainWorktree: true }] : [] }
    }
  })
  assert.deepEqual((await hosts.list()).map(({ name, kind, folder, reachable }) => [name, kind, folder, reachable]), [
    ['this machine', 'local', null, true], ['lane', 'remote', 'main', true], ['off', 'remote', null, false], ['Ubuntu (WSL)', 'wsl', null, true], ['pc', 'remote', null, true]])
  assert.equal(named('worktree ps').length, 3, 'nothing is asked of Windows')
})
test('a line runs in a terminal of that machine, which is always closed', async () => {
  const ways: [() => unknown, unknown][] = [
    [() => ({ terminal: { status: 'running', tail: ['a', 'yes'] } }), 'yes'],
    [() => ({ terminal: { status: 'exited', tail: ['no'] } }), null],
    [() => ({ terminal: { status: 'running', tail: [] } }), null]]
  for (const [read, expected] of ways) {
    const { hosts, named } = orca({ 'terminal create': () => ({ terminal: { handle: 't1' } }), 'terminal read': read })
    assert.equal(await hosts.ask(HOST, 'uname', (text) => /yes/.exec(text)?.[0] ?? null, 20), expected)
    assert.deepEqual(named('terminal create')[0]![1], ['--worktree', 'id:w1', '--title', 'Gitea', '--command', 'uname', '--environment', 'env-1'])
    assert.deepEqual(named('terminal close').map(([, args]) => args), [['--terminal', 't1', '--environment', 'env-1']])
  }
})
test('one lost answer is not a lost machine, several are', async () => {
  let reads = 0
  const flaky = orca({ 'terminal create': () => ({ terminal: { handle: 't1' } }), 'terminal read': () => { if (reads++ < 2) throw new Error('closed'); return { terminal: { status: 'running', tail: ['yes'] } } } })
  assert.equal(await flaky.hosts.ask(HOST, 'x', (text) => text, 20), 'yes')
  const off = orca({ 'terminal create': () => ({ terminal: { handle: 't1' } }), 'terminal read': () => { throw new Error('closed') } })
  await assert.rejects(off.hosts.ask(HOST, 'x', (text) => text, 20))
  assert.equal(off.named('terminal close').length, 1)
})
