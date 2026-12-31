import { env } from 'orca'
import type { Failure, Row } from './protocol'

const en = {
  address: 'Gitea address', addressHint: 'The Gitea your agents should work on, starting with https://', save: 'Save', change: 'Change',
  checking: 'Checking…', refresh: 'Check again', here: 'This computer', noMachines: 'Orca listed no machine.',
  connect: 'Connect', reconnect: 'Connect again', disconnect: 'Disconnect', cancel: 'Cancel', useMine: 'Use my account', viaBrowser: 'Authorize in this browser', viaCofre: 'Sign in through Cofre', openCofre: 'Open Cofre',
  cofre: { login: 'There is a request in your Cofre. Release your login there, also from your phone, within 25 minutes. If nothing changes here after that, press Check again.', code: 'The login also wants a two-step code. There is another request in your Cofre for it.' },
  preparing: 'Preparing…', authorize: 'Open Gitea to authorize', waiting: 'You have about 50 seconds to authorize. If Gitea asks you to sign in first, sign in and try again.',
  disconnecting: 'Disconnecting…', applications: 'Open my applications in Gitea', access: 'Disconnecting signs one machine out. To cancel the access itself, for every machine, revoke tea in Gitea.',
  scope: 'Agents get full access to your repositories, issues and pull requests, but not to the administration of Gitea.',
  switchTo: (user: string) => `Git on this machine uses ${user} there. Use your account instead? Disconnecting goes back to ${user}.`,
  otherGit: 'Git keeps the setting it already had for this address.', install: 'How to install tea',
  status: (row: Row): string => ({
    checking: 'Checking…', connected: `tea connected as ${row.user}`, expired: `tea signed in as ${row.user}, but Gitea does not answer it`,
    outside: `tea connected as ${row.user}, outside this plugin`, git: `Git connected as ${row.user}`, none: 'Not connected',
    'no-tea': 'tea is not installed', windows: 'Windows is not supported yet', 'no-folder': 'Add a project on this machine in Orca first', unreachable: 'No contact'
  })[row.status],
  errors: {
    timeout: 'Nobody authorized in time. Try again: once you are signed in to Gitea, it takes one click.',
    'other-grant': 'Gitea already has an authorization for tea with other permissions. Revoke it there, then connect again. This signs out whatever still uses it.',
    refused: 'The authorization was refused in Gitea.', 'no-tea': 'tea is not installed on this machine.', 'no-curl': 'curl is not installed on this machine.',
    'too-much-access': 'This access could administer Gitea, so it was undone.', unverified: 'The access could not be checked, so it was undone. Try again.',
    unreachable: 'The machine stopped answering.', busy: 'This machine is still busy.', failed: 'It did not work. Try again.',
    declined: 'You declined the request in Cofre. Nothing changed.', expired: 'Nobody answered the request in Cofre in time. Nothing changed.',
    'sign-in': 'The login page did not accept the login you released. If the password saved in Cofre is wrong, correct it there.',
    screen: 'The login showed a screen this way does not know. Authorize in this browser instead.',
    'bad-url': 'Use the full address, starting with https://.'
  } as Record<Failure, string>
}
const pt: typeof en = {
  address: 'Endereço do Gitea', addressHint: 'O Gitea em que seus agentes devem trabalhar, começando com https://', save: 'Salvar', change: 'Trocar',
  checking: 'Verificando…', refresh: 'Verificar de novo', here: 'Este computador', noMachines: 'O Orca não listou nenhuma máquina.',
  connect: 'Conectar', reconnect: 'Conectar de novo', disconnect: 'Desconectar', cancel: 'Cancelar', useMine: 'Usar minha conta', viaBrowser: 'Autorizar neste navegador', viaCofre: 'Entrar pelo Cofre', openCofre: 'Abrir o Cofre',
  cofre: { login: 'Há um pedido no seu Cofre. Libere o seu login ali, também pelo celular, em até 25 minutos. Se nada mudar aqui depois disso, aperte Verificar de novo.', code: 'O login pede também um código de duas etapas. Há outro pedido no seu Cofre para ele.' },
  preparing: 'Preparando…', authorize: 'Abrir o Gitea para autorizar', waiting: 'Você tem cerca de 50 segundos para autorizar. Se o Gitea pedir login antes, entre e tente de novo.',
  disconnecting: 'Desconectando…', applications: 'Abrir meus aplicativos no Gitea', access: 'Desconectar tira o acesso de uma máquina. Para cancelar o acesso em si, em todas, revogue o tea no Gitea.',
  scope: 'Os agentes recebem acesso completo aos seus repositórios, issues e pull requests, mas não à administração do Gitea.',
  switchTo: (user) => `O Git desta máquina usa ${user} ali. Usar a sua conta no lugar? Ao desconectar, volta para ${user}.`,
  otherGit: 'O Git continua com a configuração que já tinha para este endereço.', install: 'Como instalar o tea',
  status: (row) => ({
    checking: 'Verificando…', connected: `tea conectado como ${row.user}`, expired: `tea com login de ${row.user}, mas o Gitea não responde a ele`,
    outside: `tea conectado como ${row.user}, fora deste plugin`, git: `Git conectado como ${row.user}`, none: 'Sem conexão',
    'no-tea': 'O tea não está instalado', windows: 'Windows ainda não é atendido', 'no-folder': 'Adicione antes um projeto desta máquina no Orca', unreachable: 'Sem contato'
  })[row.status],
  errors: {
    timeout: 'Ninguém autorizou a tempo. Tente de novo: com o login já feito no Gitea, basta um clique.',
    'other-grant': 'O Gitea já tem uma autorização do tea com outras permissões. Revogue ali e conecte de novo. Isso desconecta o que ainda a usa.',
    refused: 'A autorização foi recusada no Gitea.', 'no-tea': 'O tea não está instalado nesta máquina.', 'no-curl': 'O curl não está instalado nesta máquina.',
    'too-much-access': 'Este acesso permitia administrar o Gitea, então foi desfeito.', unverified: 'Não deu para conferir o acesso, então ele foi desfeito. Tente de novo.',
    unreachable: 'A máquina parou de responder.', busy: 'Esta máquina ainda está ocupada.', failed: 'Não deu certo. Tente de novo.',
    declined: 'Você recusou o pedido no Cofre. Nada mudou.', expired: 'O pedido no Cofre venceu sem resposta. Nada mudou.',
    'sign-in': 'A página não aceitou o login que você liberou. Se a senha guardada no Cofre estiver errada, corrija-a lá.',
    screen: 'O login mostrou uma tela que este caminho não conhece. Autorize neste navegador.',
    'bad-url': 'Use o endereço completo, começando com https://.'
  }
}
export const text = (): typeof en => (env.locale.toLowerCase().startsWith('pt') ? pt : en)
