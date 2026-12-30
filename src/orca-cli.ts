// Runs the `orca` command that ships with the Orca this plugin runs in.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'

/** What this plugin reads of each command's `--json` answer. */
export type OrcaAnswers = {
  'host list': { hosts: { kind: 'local' | 'ssh' | 'environment' | 'wsl'; name: string; id: string; platform?: string | null; state?: string | null }[] }
  'worktree ps': { worktrees: { worktreeId: string; isMainWorktree?: boolean; isArchived?: boolean }[] }
  'terminal create': { terminal: { handle: string } }
  'terminal read': { terminal: { status: 'running' | 'exited' | 'unknown'; tail: string[] } }
  'terminal send': { send: { accepted: boolean } }
  'terminal close': unknown
  'plugin list': { plugins: { pluginKey: string; status: string }[] }
  'plugin open': unknown
}
export type RunOrca = <C extends keyof OrcaAnswers>(command: C, args: string[]) => Promise<OrcaAnswers[C]>

function findOrca(env = process.env, execPath = process.execPath): string {
  const [contents] = /^.*?\.app\/Contents/.exec(execPath) ?? []
  const folders = [
    contents ? join(contents, 'Resources', 'bin') : join(dirname(execPath), 'resources', 'bin'),
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'bin')] : []),
    ...(env.PATH ?? '').split(delimiter).filter(Boolean)
  ]
  const names = process.platform === 'win32' ? ['orca.exe'] : ['orca', 'orca-ide']
  return folders.flatMap((folder) => names.map((name) => join(folder, name))).find((path) => existsSync(path)) ?? 'orca'
}

function orcaResult(stdout: string): any {
  let answer
  try { answer = JSON.parse(stdout.slice(stdout.indexOf('{'))) } catch { throw new Error('orca did not answer') }
  if (!answer.ok) throw new Error(answer.error?.code ?? 'orca refused') // not the message: it may quote what was sent
  return answer.result
}

export function orcaCli(): RunOrca {
  const orca = findOrca()
  return (command, args) => new Promise((resolve, reject) => {
    execFile(orca, [...command.split(' '), ...args, '--json'], { timeout: 15_000, windowsHide: true, maxBuffer: 8 << 20 }, (_error, stdout) => {
      try { resolve(orcaResult(stdout)) } catch (error) { reject(new Error(`${command}: ${(error as Error).message}`)) }
    })
  })
}
