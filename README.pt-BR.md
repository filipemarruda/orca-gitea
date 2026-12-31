# Gitea para agentes

Um plugin do [Orca](https://github.com/stablyai/orca) que conecta o [`tea`](https://gitea.com/gitea/tea), a
linha de comando oficial do Gitea, à sua própria conta nas máquinas em que seus agentes trabalham.

*[English](README.md)*

Você aperta **Conectar** ao lado de uma máquina e autoriza no navegador, com o login que o seu Gitea usar
(senha, SSO, chave de acesso). A partir daí, os agentes daquela máquina usam o `tea` para issues e pull
requests, e o `git` por HTTPS, como você.

Funciona no WSL e em todo servidor do Orca com Linux ou macOS que você pareou, e no próprio computador se
ele usar Linux ou macOS. O Windows em si ainda não é atendido.

## Instalação

1. No computador em que você usa o Orca (1.4.300 ou mais novo):

   ```bash
   orca plugin install filipemarruda/orca-gitea
   ```

2. [`tea`](https://gitea.com/gitea/tea#installation) 0.15 ou mais novo, `git` e `curl` em cada máquina que você quer conectar.
3. Abra o painel **Gitea** no Orca, informe o endereço do seu Gitea e conecte.

## O que os agentes podem fazer

| | |
|---|---|
| Permitido | tudo o que você pode fazer em um repositório: código, issues, pull requests e também as configurações dele, como a proteção de branches, chaves de deploy e apagá-lo; ler seu perfil, organizações e notificações |
| Recusado pelo Gitea | administração do servidor Gitea, pacotes, configurações da sua conta, e suas chaves SSH e tokens |

Isso vale mesmo que a sua conta seja de administrador: o plugin pede menos do que o `tea` pede sozinho e depois
confere se o Gitea recusa um pedido de administração. Se não recusar, o login é desfeito.

**O acesso continua sendo seu.** O que um agente fizer aparece no seu nome, e ele pode fazer push e merge
onde você pode. O Gitea não tem uma permissão de "código, mas não configurações". Por isso, onde você administra o
repositório, a proteção de branches não segura um agente que decida removê-la.

## Bom saber

- **O plugin nunca tem o seu token.** O `tea` o cria e guarda na máquina. O código de uso único do navegador
  passa pelo plugin, que o digita no `tea` à espera e nunca o registra em log. Ele não serve para nada sem um
  segredo que só aquele `tea` tem.
- **Cerca de 50 segundos para autorizar.** O `tea` espera um minuto. Se o Gitea pedir login antes, entre e conecte de novo.
- **Um conjunto de permissões por conta.** Se você já usou `tea login add --oauth` em outro lugar, o Gitea recusa uma
  segunda autorização com outras permissões. O painel leva à página em que dá para revogar a antiga.
- **O Git é configurado só para aquele endereço**, e só se não tinha configuração própria ali. Onde o Git já entra
  como outra pessoa, o painel pergunta antes; ao desconectar, volta para ela.
- **Logins que o plugin não criou aparecem, mas não são tocados.** O dele se chama `orca-gitea`.
- **Desconectar tira o acesso de uma máquina.** Para cancelar o acesso em si, revogue o `tea` em *Configurações > Aplicativos* no Gitea.
- Cada verificação abre um terminal rápido na máquina. Isso acontece na primeira vez que você abre o painel, quando
  aperta *Verificar de novo* e ao conectar. Nada roda em intervalos.

## Pelo Cofre, só em servidores

O [Cofre](https://github.com/filipemarruda/orca-cofre) entrega uma senha guardada a uma página sem que o agente a veja. Em uma
máquina que tem um comando chamado `gitea-connect`, o painel oferece também **Entrar pelo Cofre**, que funciona pelo celular:

- O plugin roda ali `gitea-connect --url ENDEREÇO --panel ID`. Esse programa não faz parte do plugin: ele abre um navegador
  próprio, pede o seu login pelo Cofre e conecta o `tea` com o mesmo nome e o mesmo acesso descritos acima.
- Ele responde com linhas `GITEA1:ID:CHAVE:VALOR.`, o valor em base64: `step` (`login` ou `code`), depois `user`, `admin`, `git` e
  `end`, ou `problem` e `end`. Quem as lê é `src/shell.ts`.
- Preencha *Cofre page* nas configurações do plugin para ter um botão que abre a página em que você responde.

## Desenvolvimento

```bash
orca plugin types .   # tipos para o editor
orca plugin test .
orca plugin check .
```

Em `src/shell.ts` está toda linha que roda em uma máquina. Licença MIT.
