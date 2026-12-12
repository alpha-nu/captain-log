# Captain's Log for VS Code

Lists the decisions your Claude Code sessions raise, in VS Code's side bar. It reads the same decisions folders as the
Claude Code plugin in `plugins/captain-log/`.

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
