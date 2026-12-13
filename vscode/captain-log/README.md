# Captain's Log for VS Code

Lists the decisions your Claude Code sessions raise, in VS Code's side bar. It reads the same decisions folders as the
Claude Code plugin in `plugins/captain-log/`, and works with the plugin or without it.

## What it shows

The Captain's Log icon in the activity bar carries the count of decisions waiting. It opens three views:

- **Waiting**: one row per decision waiting, its lane and its question. The filter icon in its header, shown when you
  point at the header, switches between this project's decisions (the default) and every project's. On this project
  the header shows "This project", or "This project · 3 more in other projects" when decisions wait elsewhere.
- **Answer**: a card for each decision not yet closed: its options to press, or an answer to type; once answered, what
  you sent, until its lane closes it.
- **History**: the closed decisions, 25 to a page with Older and Newer. It starts collapsed. The trash icon in its
  header deletes the closed decisions it lists, once you confirm in VS Code's warning.

The switch is the Claude Code pane's own, kept for each project: flip it in either, and both show the same list. The
count on the icon, the three views and what a clear deletes all follow it.

## Without the plugin

With the Claude Code plugin off, **Connect to Claude Code** in the Waiting view gives Claude Code conversations the
plugin's three tools, in every project. Before you press it, it shows the two things it changes:

- it adds Captain's Log's tool server to Claude Code (`~/.claude.json`), with Claude Code's own
  `claude mcp add-json --scope user`;
- it adds `mcp__captain-log__*` to `permissions.allow` in `~/.claude/settings.json`, so the tools run without asking.

Connect then starts the tool server once to check it answers; if it doesn't, Connect takes both changes back out.
Conversations you start afterwards get the tools. A conversation that asks waits in the background, and reads your
answer once you give it. **Disconnect from Claude Code**, in the Waiting view's ⋯ menu or the Command Palette, asks
first, then takes both changes out; conversations already open keep the tools until they end.

While the plugin is on, the extension shows the list only. Connect is offered in a VS Code window on this computer
(macOS or Linux), not in a remote window or another editor.

## Setting

`captainLog.decisionsFolder` names the folder that holds one folder of decisions per project, each named after the
folder its sessions start in, so two projects whose folders share a name share one list. The default is
`~/.claude/captain-log`. Give an absolute path, or one starting with `~/`. Use the same folder as the Claude Code
plugin's `decisions_folder` setting. It's a machine setting, so it goes in your user settings, not a workspace's.

"This project" is the folder named after the first folder open in the window, so open VS Code on the folder your
Claude Code sessions start in. A window with no folder open shows every project's decisions.

## Build and install

From this folder:

    npm install
    npx @vscode/vsce package --skip-license --allow-missing-repository

This makes `captain-log-<version>.vsix`. The two flags let it package with no licence file and no `repository` field
in `package.json`; without them it stops twice to ask whether to continue. Install it either way:

- `code --install-extension captain-log-<version>.vsix`
- or the Extensions view's **Install from VSIX...**

An update isn't installed for you: package it and install it again by hand.
