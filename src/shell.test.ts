import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { answerFrom, cofreLine, connectLine, disconnectLine, findAddress, findMissing, findProblem, findStep, findStop, giteaUrl, parseResult, parseState, SCOPES, stateLine } from './shell'

const URL_ = 'https://gitea.example'
const FULL = `${URL_}/login/oauth/authorize?client_id=d57cb8c4-630c-4168-8324-ec79935e18d4&code_challenge=${'c'.repeat(43)}&code_challenge_method=S256&redirect_uri=http%3A%2F%2F127.0.0.1%3A18765&response_type=code&scope=admin+user+issue+misc+notification+organization+package+repository&state=${'s'.repeat(32)}`
const OUTPUT = `Starting local server on 127.0.0.1:18765...\nOpening browser for authorization...\nPlease authorize the application by visiting this URL in your browser:\n${FULL}\nFailed to open browser:  exec: "xdg-open": executable file not found in $PATH`

/** A home folder with a `tea` that behaves like the real one, kept in files. */
function machine({ tea = true, logins = [] as { name: string; url: string; user: string }[], admin = 'refused', gitconfig = '', waits = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'orca-gitea-'))
  const bin = join(home, '.local', 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(home, 'logins.json'), JSON.stringify(logins))
  if (gitconfig) writeFileSync(join(home, '.gitconfig'), gitconfig)
  const answers: Record<string, string> = {
    refused: '{"message":"token does not have at least one of required scope(s), required=[read:admin]"}', allowed: '[{"id":1}]', unknown: 'gateway timeout'
  }
  if (tea) {
    writeFileSync(join(bin, 'tea'), `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), f = ${JSON.stringify(join(home, 'logins.json'))}
const all = () => JSON.parse(fs.readFileSync(f)), save = (x) => fs.writeFileSync(f, JSON.stringify(x))
fs.writeFileSync(f + '.where', JSON.stringify([process.cwd(), process.env.LC_ALL]))
if (a[0] === 'login' && a[1] === 'list') console.log(JSON.stringify(all(), null, 2))
if (a[0] === 'logout') { if (!all().some((l) => l.name === a[1])) process.exit(1); save(all().filter((l) => l.name !== a[1])) }
if (a[0] === 'login' && a[1] === 'add') { 
  const done = () => save([...all(), { name: 'orca-gitea', url: a[a.indexOf('--url') + 1], user: 'ana' }])
  fs.writeFileSync(f + '.path', process.env.PATH)
  if (!${waits}) done()
  else require('http').createServer((q, r) => { fs.writeFileSync(f + '.asked', q.url); done(); r.end('ok', () => process.exit(0)) }).listen(+new URL(a[a.indexOf('--redirect-url') + 1]).port, '127.0.0.1')
}
if (a[0] === 'api') { if (!all().some((l) => l.name === a[2])) process.exit(1); console.log(a[3].startsWith('/admin') ? ${JSON.stringify(answers[admin])} : '{"id":1,"login":"ana","email":"ana@gitea.example"}') }
`)
    chmodSync(join(bin, 'tea'), 0o755)
  }
  // The folder left out may hold a real tea.
  const run = (line: string, input = '') => execFileSync('/bin/sh', ['-c', line.replace(':/usr/local/bin:', ':')], { input, encoding: 'utf8', cwd: home, env: { HOME: home, PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'pipe', 'pipe'] })
  return { home, run, logins: () => JSON.parse(readFileSync(join(home, 'logins.json'), 'utf8')), git: () => (existsSync(join(home, '.gitconfig')) ? readFileSync(join(home, '.gitconfig'), 'utf8') : '') }
}

test('an address is https, and carries nothing a shell or Gitea would read as something else', () => {
  assert.equal(giteaUrl(' https://gitea.example/ '), URL_)
  assert.equal(giteaUrl('https://x.example:8443/git/'), 'https://x.example:8443/git')
  for (const bad of ['', 'gitea.example', 'http://gitea.example', 'https://u:p@gitea.example', 'https://gitea.example/?a=1', 'https://gitea.example/#a', 'https://gitea.example/$(id)', "https://gitea.example/';id;'", 'https://gitea.example/a b']) assert.throws(() => giteaUrl(bad))
})
test('the address keeps everything but the scopes', () => {
  const found = findAddress(OUTPUT, URL_, 18765)!
  const before = new URL(FULL).searchParams
  const after = new URL(found.open).searchParams
  assert.equal(after.get('scope'), SCOPES)
  for (const [name, value] of before) if (name !== 'scope') assert.equal(after.get(name), value)
  assert.deepEqual([[...after.keys()].sort(), found.state], [[...before.keys()].sort(), 's'.repeat(32)])
  assert.equal(findAddress(OUTPUT, 'https://other.example', 18765), null)
  assert.equal(findAddress(OUTPUT, URL_, 18766), null)
  assert.equal(findAddress(OUTPUT.replace('127.0.0.1%3A', 'evil.example%3A'), URL_, 18765), null)
  assert.equal(findAddress('sh -c tea', URL_, 1), null)
})
test('only a plain code and state are passed on', () => {
  assert.equal(answerFrom('gta_A-b.c~1', 'st_1'), 'code=gta_A-b.c~1&state=st_1')
  for (const bad of ['', 'a b', 'a"b', 'a\nb', '$(id)', 'a&b=c', 'x'.repeat(513)]) {
    assert.throws(() => answerFrom(bad, 'ok'))
    assert.throws(() => answerFrom('ok', bad))
  }
})
test('what tea says when it gives up', () => {
  assert.equal(findProblem('Error: authorization failed: authorization error: server_error: a grant exists with different scope'), 'other-grant')
  assert.equal(findProblem('Error: authorization failed: authorization error: access_denied: x'), 'refused')
  assert.equal(findProblem('Error: authorization failed: authentication timed out after 1m0s'), 'timeout')
  assert.equal(findProblem('Error: authorization failed: failed to start local server: listen tcp 127.0.0.1:1: bind: address already in use'), 'port')
  assert.equal(findProblem('Error: token exchange failed: EOF'), 'failed')
  assert.equal(findProblem(OUTPUT), null)
})
test('the state of a machine, without its passwords', () => {
  const bare = machine({ tea: false })
  assert.deepEqual({ ...parseState(bare.run(stateLine(URL_, 'a1')), 'a1'), machine: '' }, { machine: '', tea: false, logins: [], live: null, gitUser: null, helper: 'none', cofre: false })
  const dev = machine({ logins: [{ name: 'work', url: URL_, user: 'ana' }], gitconfig: '[credential]\n\thelper = store\n' })
  writeFileSync(join(dev.home, '.git-credentials'), 'https://dev-bot:PASSWORD-1@gitea.example\n')
  const out = dev.run(stateLine(URL_, 'a1'))
  const state = parseState(out, 'a1')!
  assert.deepEqual([state.tea, state.logins, state.live, state.gitUser, state.helper], [true, [{ name: 'work', url: URL_, user: 'ana' }], null, 'dev-bot', 'none'])
  assert.ok(!out.includes('PASSWORD-1') && !out.includes(Buffer.from('PASSWORD-1').toString('base64').slice(0, 10)))
  assert.equal(parseState(out, 'b2'), null, 'an answer to another question')
  assert.equal(parseState(stateLine(URL_, 'a1'), 'a1'), null, 'the command echoed by the terminal is no answer')
})
test('connecting sets Git up for this address only, and disconnecting puts it back', () => {
  const before = '[user]\n\tname = dev-bot\n[credential]\n\thelper = store\n'
  const host = machine({ gitconfig: before, logins: [{ name: 'other', url: 'https://elsewhere.example', user: 'bob' }] })
  assert.deepEqual(parseResult(host.run(connectLine(URL_, 18765, false, 'a1')), 'a1'), { user: 'ana', admin: 'refused', git: 'ours' })
  assert.equal(readFileSync(join(host.home, 'logins.json.path'), 'utf8'), '/nonexistent', 'tea must not find a browser to open')
  const state = parseState(host.run(stateLine(URL_, 'a2')), 'a2')!
  assert.deepEqual([state.live, state.helper], ['ana', 'ours'])
  assert.ok(!host.git().includes('elsewhere'))
  // Again, over an existing connection.
  assert.equal(parseResult(host.run(connectLine(URL_, 18765, false, 'a3')), 'a3')?.user, 'ana')
  host.run(disconnectLine(URL_, 'a4'))
  assert.equal(host.git(), before)
  assert.deepEqual(host.logins().map((login: any) => login.name), ['other'])
})
test('a Git setting somebody else made for this address is left alone', () => {
  const theirs = `[credential "${URL_}"]\n\thelper = store --file=/x\n`
  const host = machine({ gitconfig: theirs })
  assert.deepEqual(parseResult(host.run(connectLine(URL_, 1, false, 'a1')), 'a1'), { user: 'ana', admin: 'refused', git: 'other' })
  host.run(disconnectLine(URL_, 'a2'))
  assert.equal(host.git(), theirs)
})
test('a login that can administer Gitea, or cannot be checked, does not stay', () => {
  for (const admin of ['allowed', 'unknown'] as const) {
    const host = machine({ admin })
    assert.equal(parseResult(host.run(connectLine(URL_, 1, false, 'a1')), 'a1')?.admin, admin)
    assert.deepEqual([host.logins(), host.git()], [[], ''])
  }
})
test('without tea, connecting says so', () => {
  assert.equal(parseResult(machine({ tea: false }).run(connectLine(URL_, 1, false, 'a1')), 'a1'), null)
  assert.equal(findMissing(machine({ tea: false }).run(connectLine(URL_, 1, false, 'a1')), 'a1'), 'no-tea')
})

test('tea is asked from outside any repository, and in English', () => {
  const host = machine()
  host.run(connectLine(URL_, 1, false, 'a1'))
  assert.deepEqual(JSON.parse(readFileSync(join(host.home, 'logins.json.where'), 'utf8')), ['/', 'C'])
})
test('the answer typed into the terminal reaches the waiting tea, and is not printed', () => {
  const host = machine({ waits: true })
  // The real line waits for the address to be read first; here the answer is already there, so give tea a moment.
  const line = connectLine(URL_, 28765, true, 'a1').replace('read -r q;', 'read -r q; sleep 1;')
  const out = host.run(line, 'code=gta_abc&state=st1\n')
  assert.equal(parseResult(out, 'a1')?.user, 'ana')
  assert.equal(readFileSync(join(host.home, 'logins.json.asked'), 'utf8'), '/?code=gta_abc&state=st1')
  assert.ok(!out.includes('gta_abc'))
  assert.ok(!/curl[^;|]*\$q/.test(line), 'nor in the arguments of a program')
})

test('a machine with gitea-connect says so, and its answers are read', () => {
  const host = machine()
  const program = join(host.home, '.local', 'bin', 'gitea-connect')
  const says = (key: string, value = '') => `echo "GITEA1:$4:${key}:${Buffer.from(value).toString('base64')}."`
  const answer = (...lines: string[]) => { writeFileSync(program, `#!/bin/sh\necho "$1 $2 $3"\n${lines.join('\n')}\n`); chmodSync(program, 0o755); return host.run(cofreLine(URL_, 'a1').replace('sleep 60', 'exit 0')) }
  const good = answer(says('step', 'login'), says('user', 'ana'), says('admin', 'refused'), says('git', 'ours'), says('end'))
  assert.equal(parseState(host.run(stateLine(URL_, 'b1')), 'b1')?.cofre, true)
  assert.match(good, /^--url https:\/\/gitea\.example --panel$/m)
  assert.deepEqual([findStep(good, 'a1'), findStop(good, 'a1'), parseResult(good, 'a1')], ['login', null, { user: 'ana', admin: 'refused', git: 'ours' }])
  const steps = answer(says('step', 'login'), says('step', 'code'))
  assert.deepEqual([findStep(steps, 'a1'), findStep(steps, 'b2'), findStep(answer(says('step', 'x')), 'a1'), findStep('', 'a1')], ['code', null, null, null])
  for (const [said, expected] of [['declined', 'declined'], ['expired', 'expired'], ['sign-in', 'sign-in'], ['screen', 'screen'], ['busy', 'busy'], ['other-grant', 'other-grant'], ['timeout', 'failed'], ['toString', 'failed']] as const) assert.equal(findStop(answer(says('problem', said), says('end')), 'a1'), expected)
  // Killed, or it did not start: said at once. What it said itself comes first.
  assert.deepEqual([findStop(answer(says('step', 'login'), 'kill -9 $$'), 'a1'), findStop(answer('exit 2'), 'a1'), findStop(answer(says('problem', 'declined'), says('end'), 'exit 4'), 'a1')], ['failed', 'failed', 'declined'])
  assert.equal(findStop(cofreLine(URL_, 'a1'), 'a1'), null)
})
