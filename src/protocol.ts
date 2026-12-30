// Panel <-> worker contract. Neither side ever has a token; `open` is the address the person authorizes at.
import type { Helper } from './shell'

export type Failure = 'timeout' | 'other-grant' | 'refused' | 'no-tea' | 'no-curl' | 'too-much-access' | 'unverified' | 'unreachable' | 'busy' | 'failed' | 'bad-url'
export type Answer = { ok: true } | { ok: false; error: Failure }
export type Status = 'checking' | 'connected' | 'expired' | 'outside' | 'git' | 'none' | 'no-tea' | 'windows' | 'no-folder' | 'unreachable'
export type Row = {
  id: string; name: string; status: Status
  /** Who tea is signed in as, or who Git is for `git`. */
  user: string | null
  git: Helper
  busy: 'connecting' | 'disconnecting' | null
  open: string | null
  error: Failure | null
}
/** `url` is empty until a valid address is set. `failed`: Orca did not say which machines there are. */
export type Snapshot = { url: string; rows: Row[]; loading: boolean; failed: boolean }

declare module 'orca' {
  interface PluginRequests {
    /** The first one checks the machines; after that, only `gitea.refresh` and a new address do. */
    'gitea.list': { output: Snapshot }
    'gitea.refresh': { output: Answer }
    'gitea.url': { input: { url: string }; output: Answer }
    /** Both answer at once; what happens next arrives in `gitea.changed`. */
    'gitea.connect': { input: { id: string }; output: Answer }
    'gitea.disconnect': { input: { id: string }; output: Answer }
  }
  interface PluginPanelEvents { 'gitea.changed': Snapshot }
}
