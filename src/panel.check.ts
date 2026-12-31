import { defineCheck } from 'orca/testing'
import type { Row, Snapshot } from './protocol'

const row = (name: string, change: Partial<Row>): Row => ({ id: name, name, status: 'none', user: null, git: 'none', busy: null, open: null, error: null, cofre: false, waiting: null, ...change })
const list = (rows: Row[], url = 'https://gitea.example') => ({ requests: { 'gitea.list': (): Snapshot => ({ url, cofre: 'https://cofre.example', rows, loading: false, failed: false }) } })

export default defineCheck({
  start: list([], ''),
  machines: list([
    row('lane', { status: 'connected', user: 'ana', git: 'ours' }), row('dev', { status: 'git', user: 'dev-bot' }), row('Ubuntu (WSL)', { status: 'outside', user: 'ana' }),
    row('laptop', { status: 'windows' }), row('server', { status: 'no-tea' })]),
  connecting: list([
    row('lane', { busy: 'connecting', open: 'https://gitea.example/login/oauth/authorize?state=x' }), row('dev', { busy: 'connecting' }),
    row('server', { error: 'other-grant' }), row('box', { status: 'expired', user: 'ana', error: 'timeout' })]),
  cofre: list([
    row('lane', { cofre: true }), row('phone', { cofre: true, busy: 'connecting', waiting: 'login' }), row('two-step', { cofre: true, busy: 'connecting', waiting: 'code' }),
    row('old', { cofre: true, status: 'expired', user: 'ana', error: 'sign-in' })])
})
