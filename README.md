<p align="center">
  <img src="https://raw.githubusercontent.com/alpha-nu/captain-log/media/banner.png" width="100%" alt="Captain's Log: every question your Claude Code sessions are waiting on, in one list. Answer it, and your words go back to the session that asked.">
</p>

<p align="center">
  <img alt="Claude Code plugin" src="https://img.shields.io/badge/Claude%20Code-plugin-1E3A5F?style=flat-square">
  <img alt="VS Code extension" src="https://img.shields.io/badge/VS%20Code-extension-1E3A5F?style=flat-square">
  <img alt="macOS and Linux" src="https://img.shields.io/badge/macOS%20%C2%B7%20Linux-supported-1E3A5F?style=flat-square">
  <img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-D9B26A?style=flat-square">
</p>

<p align="center">
  <a href="#installing-the-plugin"><b>Install the plugin</b></a> &nbsp;·&nbsp;
  <a href="#installing-the-vs-code-extension"><b>Install the VS Code extension</b></a> &nbsp;·&nbsp;
  <a href="#how-it-works"><b>How it works</b></a>
</p>

Your Claude Code sessions ask you questions in the chat, where they scroll away while you work somewhere else. Run a
backend session, a frontend session and a docs session at once, and their questions wait in tabs you aren't looking
at.

**Captain's Log keeps every question a session is waiting on in one list:** in a pane beside the conversation, in VS
Code's side bar, and in the terminal. You answer there, and your answer goes back to the session that asked, in your
words.

<p align="center">
  <img src="https://raw.githubusercontent.com/alpha-nu/captain-log/media/demo-vscode.webp" width="100%" alt="In VS Code, a backend session and a frontend session each ask a question. Both wait in the Captain's Log side bar and in the pane. One is answered from the side bar and the other from the pane, and each answer reaches the session that asked. The closed decisions then show in History.">
</p>

## How it works

<p align="center">
  <img src="https://raw.githubusercontent.com/alpha-nu/captain-log/media/how-it-works.png" width="100%" alt="1. A session asks: it puts the decision on the Captain's Log with raise_decision. 2. You answer, anywhere: in the side bar, the pane or the terminal. 3. Your words go back to the session that asked, which closes the decision with close_decision and carries on.">
</p>

1. **A session asks.** In place of the question dialog, it raises a decision with its `raise_decision` tool: the
   question, its options, and what each option changes. It marks one as recommended only when it has a real
   preference.
2. **You answer, wherever you are.** Press an option or type your own answer, in the pane, in VS Code's side bar or in
   the terminal.
3. **Your words go back to the session that asked.** It gets them as a message from the Captain's Log, closes the
   decision with `close_decision`, and carries on. With the plugin, an answer given in that session's own pane is
   sent at once, and any other within 30 seconds.

## What you get

<table>
<tr>
<td width="50%" valign="top">

**One list for every session**<br>
Each question waits with its options until you answer. The status line, and the badge on VS Code's activity bar,
count what's waiting.

</td>
<td width="50%" valign="top">

**Answer where you are**<br>
In the pane beside the conversation, in VS Code's side bar, or in the terminal. Press an option, or type your own
answer.

</td>
</tr>
<tr>
<td valign="top">

**Back to the session that asked**<br>
Your answer goes to that session and no other, quoting your words.

</td>
<td valign="top">

**Through `/clear` and restarts**<br>
After a restart, `/clear`, `/resume` or a fork, a session is told to list its decisions first, and finds your
answer.

</td>
</tr>
<tr>
<td valign="top">

**This project, or every project**<br>
One switch picks whose decisions you see, and the pane and the side bar share it.

</td>
<td valign="top">

**History**<br>
The closed decisions and the answers you gave, 25 to a page, until you clear them.

</td>
</tr>
<tr>
<td valign="top">

**Plain files on your machine**<br>
Each project's decisions are JSON files in `~/.claude/captain-log`. The plugin reaches no network.

</td>
<td valign="top">

**With or without the plugin**<br>
The VS Code extension shows the same list. Without the plugin, its Connect gives Claude Code sessions the same tools,
in the panel and in a terminal, and you answer in VS Code's side bar.

</td>
</tr>
</table>

## In the terminal

The same pane works in Claude Code in a terminal: `/captain-log` opens it beside the conversation.

<p align="center">
  <img src="https://raw.githubusercontent.com/alpha-nu/captain-log/media/demo-terminal.webp" width="100%" alt="In a terminal, a docs session asks whether its README examples should use curl or fetch. The question shows in the Captain's Log pane beside the conversation. The answer, fetch, reaches the session at once, and the closed decision shows in History until it is cleared.">
</p>

## Installing the plugin

In a shell:

```bash
claude plugin install captain-log --marketplace alpha-nu/captain-log
```

This adds this repository as a plugin marketplace named `captain-log`, then installs the plugin from it for every
project. The same, in two steps:

```bash
claude plugin marketplace add alpha-nu/captain-log
claude plugin install captain-log@captain-log
```

New Claude Code sessions load it. These shell commands clone over HTTPS when you have no GitHub SSH key. `/plugin`
inside Claude Code doesn't: to install or update from there without an SSH key, start Claude Code with
`CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1` set.

The plugin keeps its decisions in `~/.claude/captain-log`. To use another folder, add
`--config decisions_folder=<path>` to the install command, or run `/plugin configure captain-log@captain-log` in Claude
Code.

Updates aren't installed for you unless you turn on auto-update for the `captain-log` marketplace under `/plugin`.
To update by hand, run `claude plugin update captain-log@captain-log`, then `/reload-plugins` in each session that's
open. To uninstall, run `claude plugin uninstall captain-log@captain-log`.

To work on the plugin, install it from a clone of this repository instead:

```bash
claude plugin marketplace add <captain-log-dir>
claude plugin install captain-log@captain-log
```

where `<captain-log-dir>` is your clone's path. The plugin is then read from the clone itself. After a `git pull`, run
`/reload-plugins` in each session that's open to pick up the change.

On a Team or Enterprise login the plugin works the same. If your organization's managed settings allow only its own
mods (`allowManagedModsOnly`), Claude Code doesn't run the plugin's pane, tools or delivery.
Switch the plugin off with `claude plugin disable captain-log@captain-log`, and use the VS Code extension's Connect
instead ("Without the plugin" in `vscode/captain-log/README.md`).

## Trying the plugin in one folder first

To try the plugin before every session gets it, switch it on for one folder's sessions only, and give it a folder of
its own for its decisions, so a trial never touches the real list:

```bash
mkdir -p <trial-dir>/decisions
cd <trial-dir>
claude plugin install captain-log --marketplace <captain-log-dir> --scope local --config decisions_folder=<trial-dir>/decisions
```

where `<trial-dir>` is a folder of your choosing, outside any git repository: inside one, the plugin is switched on
for the whole repository. Only Claude sessions started in `<trial-dir>` load it. To remove it, from the same folder:

```bash
claude plugin uninstall captain-log@captain-log --scope local
```

Uninstall the trial before installing the plugin for every session: uninstalling also clears its folder setting, so
the plugin goes back to `~/.claude/captain-log`.

## Installing the VS Code extension

In VS Code, search the Extensions view for `alpha-nu.captain-log`, or run:

```bash
code --install-extension alpha-nu.captain-log
```

Its page is https://marketplace.visualstudio.com/items?itemName=alpha-nu.captain-log, and VS Code updates it like
its other extensions. In VSCodium, Cursor and other editors, install it from Open VSX:
https://open-vsx.org/extension/alpha-nu/captain-log.

Then point it at the plugin's decisions folder: set `captainLog.decisionsFolder` in your user settings (the default
is `~/.claude/captain-log`, the plugin's default too; for a trial, the trial's `<trial-dir>/decisions`).

To build it yourself instead, from `vscode/captain-log/` in a clone of this repository:

```bash
npm ci
npx @vscode/vsce package
```

This makes `captain-log-<version>.vsix`. Install it with `code --install-extension captain-log-<version>.vsix`, or
the Extensions view's **Install from VSIX...**. A build installed this way isn't updated for you.

## What's in this repository

The decisions your Claude Code sessions are waiting on you for, in one list where you answer them. This repository is
a Claude Code plugin marketplace, named `captain-log` (`.claude-plugin/marketplace.json`). It holds the plugin, and a
VS Code extension that shows the same list in VS Code's side bar. A plugin runs code inside Claude Code (hooks, panes,
tools); a VS Code extension runs in VS Code itself. Both support macOS and Linux.

| Name | Folder | Description |
|---|---|---|
| `captain-log` (plugin) | `plugins/captain-log/` | Lists the decisions waiting on you in a pane, the Captain's Log. A session asks with its `raise_decision` tool, and your press goes back to that session in your words. A session restarted, cleared with `/clear` or resumed with `/resume` since it asked is told as it starts to find your answer with its `list_decisions` tool. `/captain-log` opens the pane. In VS Code the pane sits beside the chat when the Claude panel is 800px wide or more, and above the message box when it is narrower. A switch in its heading, "All projects" or "This project", picks whose decisions it shows: this project's by default. On "This project", a line under the heading counts the decisions waiting in other projects; pressing it switches to "All projects". History lists the closed decisions, and its "Clear history" deletes the ones it lists, after you confirm. Each project's decisions are kept in a folder of their own in `~/.claude/captain-log/`, named after the folder its sessions start in, so two projects whose folders share a name share one list. |
| `captain-log` (VS Code extension) | `vscode/captain-log/` | The same list in VS Code's side bar. Its icon in the activity bar carries the count of decisions waiting; the side bar shows them with their options, and the closed ones in a history you can clear. It follows the same switch as the pane: flip it in either and both show the same list. It reads the same folders as the plugin. Without the plugin, its Connect gives Claude Code sessions the same tools, and a session that asked reads your answer once you give it; with the plugin, the plugin delivers it. |

## Support

Questions and bugs: https://github.com/alpha-nu/captain-log/issues. Security reports: through GitHub's private
vulnerability reporting, on the repository's Security tab.

## Licence

MIT. See [LICENSE](LICENSE).
