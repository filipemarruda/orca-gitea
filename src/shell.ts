// The lines this plugin runs on a machine, and how it reads what they print. Nothing here touches the machine by itself.

export const LOGIN = 'orca-gitea'
/** No administration, though the account may have it. The order matters: Gitea compares it as text with the earlier authorization. */
export const SCOPES = 'write:repository write:issue read:user read:organization read:notification'

export type TeaLogin = { name: string; url: string; user: string }
/** `live`: the account our own login answers with now. `gitUser`: who Git signs in as at this address, by any means. */
export type MachineState = { machine: string; tea: boolean; logins: TeaLogin[]; live: string | null; gitUser: string | null; helper: Helper; cofre: boolean }
export type Helper = 'ours' | 'other' | 'none'
export type Result = { user: string; admin: 'refused' | 'allowed' | 'unknown'; git: Helper }
/** What the person is asked for through Cofre. */
export type Step = 'login' | 'code'
export type Problem = 'other-grant' | 'refused' | 'timeout' | 'port' | 'failed'

/** The address as every line below uses it. It goes into a shell, so only what an address needs gets through. */
export function giteaUrl(text: string): string {
  const url = new URL(text.trim())
  const clean = url.origin + url.pathname.replace(/\/+$/, '')
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^[\w.:/~-]+$/.test(clean)) throw new Error('not a Gitea address')
  return clean
}

/** Tells the answer to one line from those of any other. */
export const newId = (): string => Math.random().toString(36).slice(2, 10)

/** Marked answers. The marker is put together by printf, so the command itself, echoed by the terminal, never looks like one. */
const EMIT = (id: string) => `e() { printf "GITEA%s:%s:%s:%s.\\n" 1 ${id} "$1" "$(base64 | tr -d "\\n")"; }`
// Outside any repository, whose remotes would change what tea does, and in the language tea expects of Git.
const FIND_TEA = 'cd /; LC_ALL=C; export LC_ALL; PATH="$PATH:$HOME/.local/bin:$HOME/go/bin:/usr/local/bin:/opt/homebrew/bin"; t=$(command -v tea)'
const helperKey = (url: string) => `credential.${url}.helper`
const HELPER = (url: string) => `h=$(git config --global --get-all ${helperKey(url)} 2>/dev/null | tr "\\n" "|"); case "$h" in "") h=none;; "|!tea login helper|") h=ours;; *) h=other;; esac`
const API = (path: string) => `"$t" api --login ${LOGIN} "${path}" 2>/dev/null </dev/null`
const WHO = `$(${API('/user')} | sed -n "s/.*\\"login\\": *\\"\\([^\\"]*\\)\\".*/\\1/p")`
/** Removes our login, and the Git setting unless another login of tea uses it. */
const DROP = (url: string) => `"$t" logout ${LOGIN} >/dev/null 2>&1 </dev/null; ${HELPER(url)}; ` +
  `if [ $h = ours ] && ! "$t" login list --output json 2>/dev/null </dev/null | grep -qF "\\"${url}\\""; then git config --global --unset-all ${helperKey(url)}; fi`

const line = (id: string, ...steps: string[]) => {
  if (!/^\w+$/.test(id)) throw new Error('bad id')
  const script = [EMIT(id), FIND_TEA, ...steps].join('; ')
  if (script.includes("'")) throw new Error('bad line')
  return `sh -c '${script}'`
}

export const stateLine = (url: string, id: string): string => line(id,
  'uname -n | e machine',
  'if [ -n "$t" ]; then echo yes | e tea; "$t" login list --output json 2>/dev/null </dev/null | e logins',
  `if "$t" login list --output json 2>/dev/null </dev/null | grep -qF "\\"${LOGIN}\\""; then echo "${WHO}" | e live; fi; fi`,
  'if command -v gitea-connect >/dev/null; then echo yes | e cofre; fi',
  `${HELPER(url)}; echo $h | e helper`,
  // Only the name leaves this pipe. Nothing may ask a person: neither on the terminal nor in a window.
  `if [ $h != ours ]; then printf "protocol=https\\nhost=%s\\n\\n" "${new URL(url).host}" | GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=false SSH_ASKPASS=false GCM_INTERACTIVE=never git credential fill 2>/dev/null | sed -n "s/^username=//p" | e git; fi`,
  'echo | e end')

/**
 * Signs tea in and checks the result. tea prints an address and waits 60 s for the answer on `port`.
 * It gets no PATH, so it cannot open a browser itself: that address asks for full access.
 * With `relay`, the answer is typed into this terminal and handed on through a pipe, so on that machine it is in no
 * history, screen or program argument.
 */
export const connectLine = (url: string, port: number, relay: boolean, id: string): string => {
  const login = `PATH=/nonexistent "$t" login add --oauth --name ${LOGIN} --url ${url} --redirect-url http://127.0.0.1:${port} </dev/null`
  return line(id,
    'if [ -z "$t" ]; then echo no-tea | e problem; exit; fi',
    ...(relay ? ['if ! command -v curl >/dev/null; then echo no-curl | e problem; exit; fi'] : []),
    DROP(url),
    relay
      ? `stty -echo 2>/dev/null; ${login} & p=$!; read -r q; printf "url = \"http://127.0.0.1:${port}/?%s\"\\n" "$q" | curl -q -s --noproxy "*" -m 20 -o /dev/null -K -; wait $p || exit 1; stty echo 2>/dev/null`
      : `${login} || exit 1`,
    `u=${WHO}`,
    `a=$(${API('/admin/users?limit=1')}); case "$a" in *"required scope"*) a=refused;; "["*) a=allowed;; *) a=unknown;; esac`,
    `if [ $a = refused ] && [ -n "$u" ]; then ${HELPER(url)}; if [ $h = none ]; then git config --global --add ${helperKey(url)} "" && git config --global --add ${helperKey(url)} "!tea login helper" && h=ours; fi; else ${DROP(url)}; h=none; fi`,
    'echo "$u" | e user; echo $a | e admin; echo $h | e git; echo | e end')
}

/**
 * The other way to sign in, on a machine that has the `gitea-connect` command: it asks for the login through Cofre, does the
 * same as the line above with a browser of its own, and prints answers with the same marks.
 */
export const cofreLine = (url: string, id: string): string => line(id,
  // It may be killed, or not start: then nothing else would say so. The first problem said is the one that counts.
  `gitea-connect --url ${url} --panel ${id} || echo failed | e problem`, 'echo | e end',
  // This plugin closes the terminal, unless Orca stopped it meanwhile.
  'sleep 60; "${ORCA_CLI_COMMAND:-orca}" terminal close --terminal "$ORCA_TERMINAL_HANDLE" >/dev/null 2>&1')

export const disconnectLine = (url: string, id: string): string => line(id, `if [ -n "$t" ]; then ${DROP(url)}; fi`, 'echo | e end')

/** The marked answers in a terminal's output, once all of them are there. */
function answers(output: string, id: string): Map<string, string> | null {
  const found = new Map([...output.matchAll(/^GITEA1:(\w+):(\w+):([\w+/=]*)\.\r?$/gm)].filter((m) => m[1] === id).map((m) => [m[2]!, Buffer.from(m[3]!, 'base64').toString('utf8').trim()]))
  return found.has('end') ? found : null
}
export const isDone = (output: string, id: string): true | null => (answers(output, id) ? true : null)

export function parseState(output: string, id: string): MachineState | null {
  const found = answers(output, id)
  if (!found) return null
  let listed: unknown = []
  try { listed = JSON.parse(found.get('logins') || '[]') } catch { /* tea says something else when it has none */ }
  const logins = (Array.isArray(listed) ? listed : []).map((l) => ({ name: String(l.name), url: String(l.url).replace(/\/+$/, ''), user: String(l.user) }))
  return { machine: found.get('machine') ?? '', tea: found.has('tea'), logins, live: found.get('live') || null, gitUser: found.get('git') || null, helper: (found.get('helper') ?? 'none') as Helper, cofre: found.has('cofre') }
}
export function parseResult(output: string, id: string): Result | null {
  const found = answers(output, id)
  return found?.has('user') ? { user: found.get('user')!, admin: found.get('admin') as Result['admin'], git: found.get('git') as Helper } : null
}
/** A program the line needs and did not find. */
export function findMissing(output: string, id: string): 'no-tea' | 'no-curl' | null {
  const said = new RegExp(`^GITEA1:${id}:problem:([\\w+/=]*)\\.\\r?$`, 'm').exec(output)
  return said ? (Buffer.from(said[1]!, 'base64').toString('utf8').trim() as 'no-tea' | 'no-curl') : null
}

const saidBy = (output: string, id: string, key: string): string[] =>
  [...output.matchAll(/^GITEA1:(\w+):(\w+):([\w+/=]*)\.\r?$/gm)].filter((m) => m[1] === id && m[2] === key).map((m) => Buffer.from(m[3]!, 'base64').toString('utf8').trim())
/** What gitea-connect last asked the person for. */
export function findStep(output: string, id: string): Step | null {
  const last = saidBy(output, id, 'step').at(-1)
  return last === 'login' || last === 'code' ? last : null
}
const STOPS = ['declined', 'expired', 'sign-in', 'screen', 'busy', 'no-tea', 'other-grant', 'refused', 'too-much-access', 'unverified'] as const
/** Why gitea-connect gave up. */
export function findStop(output: string, id: string): (typeof STOPS)[number] | 'failed' | null {
  const why = saidBy(output, id, 'problem')[0]
  return why === undefined ? null : STOPS.find((known) => known === why) ?? 'failed'
}

/** The address tea printed, asking for less. Null until it is there, or when it is not the one expected. */
export function findAddress(output: string, url: string, port: number): { open: string; state: string } | null {
  for (const [text] of output.matchAll(/^https:\/\/\S+$/gm)) {
    const address = new URL(text)
    const state = address.searchParams.get('state')
    if (address.origin + address.pathname !== `${url}/login/oauth/authorize` || !state) continue
    if (address.searchParams.get('redirect_uri')?.replace(/\/$/, '') !== `http://127.0.0.1:${port}`) continue
    address.searchParams.set('scope', SCOPES)
    return { open: address.href, state }
  }
  return null
}

export function findProblem(output: string): Problem | null {
  const said = /^Error: (.*)$/m.exec(output)?.[1]
  if (said === undefined) return null
  if (said.includes('failed to start local server')) return 'port'
  if (said.includes('different scope')) return 'other-grant'
  if (said.includes('access_denied')) return 'refused'
  return said.includes('timed out') ? 'timeout' : 'failed'
}

/** What is typed for the waiting line to pass on. */
export function answerFrom(code: string, state: string): string {
  if (![code, state].every((value) => /^[\w.~-]{1,512}$/.test(value))) throw new Error('unexpected answer')
  return `code=${code}&state=${state}`
}
