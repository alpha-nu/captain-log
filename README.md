# Captain's Log

The decisions your Claude Code sessions are waiting on you for, in one list where you answer them. This repository is
a Claude Code plugin marketplace, named `captain-log` (`.claude-plugin/marketplace.json`). It holds the plugin, and a
VS Code extension that shows the same list in VS Code's side bar. A plugin runs code inside Claude Code (hooks, panes,
tools); a VS Code extension runs in VS Code itself. Both support macOS and Linux.

| Name | Folder | Description |
|---|---|---|
| `captain-log` (plugin) | `plugins/captain-log/` | Lists the decisions waiting on you in a pane, the Captain's Log. A session asks with its `raise_decision` tool, and your press goes back to that session in your words. A session restarted, cleared with `/clear` or resumed with `/resume` since it asked is told as it starts to find your answer with its `list_decisions` tool. `/captain-log` opens the pane. In VS Code the pane sits beside the chat when the Claude panel is 800px wide or more, and above the message box when it is narrower. A switch in its heading, "All projects" or "This project", picks whose decisions it shows: this project's by default. On "This project", a line under the heading counts the decisions waiting in other projects; pressing it switches to "All projects". History lists the closed decisions, and its "Clear history" deletes the ones it lists, after you confirm. Each project's decisions are kept in a folder of their own in `~/.claude/captain-log/`, named after the folder its sessions start in, so two projects whose folders share a name share one list. |
| `captain-log` (VS Code extension) | `vscode/captain-log/` | The same list in VS Code's side bar. Its icon in the activity bar carries the count of decisions waiting; the side bar shows them with their options, and the closed ones in a history you can clear. It follows the same switch as the pane: flip it in either and both show the same list. It reads the same folders as the plugin. Without the plugin, its Connect gives Claude Code sessions the same tools, and a session that asked reads your answer once you give it; with the plugin, the plugin delivers it. |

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

From `vscode/captain-log/` in a clone of this repository:

```bash
npm ci
npx @vscode/vsce package
```

This makes `captain-log-<version>.vsix`. Install it either way:

- `code --install-extension captain-log-<version>.vsix`
- or the Extensions view's **Install from VSIX...**

Then point it at the plugin's decisions folder: set `captainLog.decisionsFolder` in your user settings (the default
is `~/.claude/captain-log`, the plugin's default too; for a trial, the trial's `<trial-dir>/decisions`). An update
isn't installed for you: package it and install it again by hand.
