# Gitea for agents

An [Orca](https://github.com/stablyai/orca) plugin that signs [`tea`](https://gitea.com/gitea/tea), the
official Gitea command line, in to your own account on the machines where your agents work.

*[Português](README.pt-BR.md)*

You press **Connect** next to a machine and authorize in your browser, with whatever login your Gitea
uses (password, SSO, passkey). From then on, agents on that machine can use `tea` for issues and pull
requests, and `git` over HTTPS, as you.

It works for WSL and for every Linux or macOS Orca server you paired, and on your own computer if it
runs Linux or macOS. Windows itself is not supported yet.

## Install

1. On the computer where you use the Orca app (1.4.300 or newer):

   ```bash
   orca plugin install filipemarruda/orca-gitea
   ```

2. [`tea`](https://gitea.com/gitea/tea#installation) 0.15 or newer, `git` and `curl` on each machine you want to connect.
3. Open the **Gitea** panel in Orca, enter the address of your Gitea, and connect.

## What agents can do

| | |
|---|---|
| Allowed | everything you can do in a repository: code, issues, pull requests, and also its settings, such as branch protection, deploy keys, and deleting it; read your profile, organizations and notifications |
| Refused by Gitea | administration of the Gitea server, packages, your account settings, and your own SSH keys and tokens |

That holds even if your account is an administrator: the plugin asks for less than `tea` does by itself,
then checks that Gitea refuses an administration request. If it does not, the login is undone.

**The access is still yours.** What an agent does appears under your name, and it can push and merge
wherever you can. Gitea has no permission for "code but not settings", so where you administer a repository, branch
protection does not stop an agent that decides to remove it.

## Good to know

- **The plugin never has your token.** `tea` creates and stores it on the machine. The one-time code from your
  browser passes through the plugin, which types it into the waiting `tea` and never logs it. It is useless without a
  secret that only that `tea` has.
- **About 50 seconds to authorize.** `tea` waits one minute. If Gitea asks you to sign in first, do that and connect again.
- **One set of permissions per account.** If you already used `tea login add --oauth` elsewhere, Gitea refuses a
  second authorization with other permissions. The panel sends you to the page where you can revoke the old one.
- **Git is set up for that address only**, and only if it had no setting of its own there. Where Git already signs
  in as somebody else, the panel asks first; disconnecting goes back to them.
- **Logins the plugin did not make are shown, never touched.** Its own is called `orca-gitea`.
- **Disconnecting signs out one machine.** To cancel the access itself, revoke `tea` under *Settings > Applications* in Gitea.
- Each check opens a short-lived terminal on the machine. Checks happen when you first open the panel, when you press
  *Check again*, and around connecting. Nothing runs on a timer.

## Through Cofre, for servers only

[Cofre](https://github.com/filipemarruda/orca-cofre) hands a saved password to a page without the agent seeing it. On a machine that
has a command named `gitea-connect`, the panel also offers **Sign in through Cofre**, which works from a phone:

- The plugin runs `gitea-connect --url ADDRESS --panel ID` there. That program is not part of this plugin: it opens a
  browser of its own, asks for your login through Cofre, and signs `tea` in with the same name and the same access as above.
- It answers with lines `GITEA1:ID:KEY:VALUE.`, the value in base64: `step` (`login` or `code`), then `user`, `admin`, `git` and
  `end`, or `problem` and `end`. `src/shell.ts` reads them.
- Set *Cofre page* in the plugin's settings to get a button that opens the page where you answer.

## Development

```bash
orca plugin types .   # types for the editor
orca plugin test .
orca plugin check .
```

`src/shell.ts` has every line that runs on a machine. MIT license.
