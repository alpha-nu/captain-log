# Captain's Log for VS Code

Your Claude Code sessions ask you questions in the chat, where they scroll away while you work somewhere else.
Captain's Log lists every question a session is waiting on in VS Code's side bar. You answer there, and your answer
goes back to the session that asked, in your words.

It supports macOS and Linux. It works with the Captain's Log plugin for Claude Code, or without it:

- **With the plugin,** the plugin gives Claude Code sessions their tools, sends your answer to the session that asked,
  and shows the same list in a pane beside the conversation. To install it, run
  `claude plugin install captain-log --marketplace alpha-nu/captain-log` in a shell.
- **Without it,** the extension's Connect gives Claude Code sessions the same tools ("Without the plugin", below).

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

With the Claude Code plugin off, **Connect to Claude Code** gives Claude Code conversations the plugin's three
tools, in every project. It is in the Waiting view while that lists nothing, and in the Command Palette. Before you
press it, it shows the two things it changes:

- it adds Captain's Log's tool server to Claude Code (`~/.claude.json`), with Claude Code's own
  `claude mcp add-json --scope user`;
- it adds `mcp__captain-log__*` to `permissions.allow` in `~/.claude/settings.json`, so the tools run without asking.

Connect then starts the tool server once to check it answers; if it doesn't, Connect takes both changes back out.
Conversations you start afterwards get the tools, in the Claude panel and in a terminal alike. A conversation that
asks waits in the background, and reads your answer once you give it. Its question shows only in VS Code's side bar,
where you answer it: the pane, the status line count and `/captain-log` come with the plugin alone.
**Disconnect from Claude Code**, in the Waiting view's ⋯ menu or the Command Palette, asks first, then takes both
changes out; conversations already open keep the tools until they end.

While the plugin is switched on in your user settings (`~/.claude/settings.json`), the extension shows the list
only. Connect works in a VS Code window on this computer, on macOS or Linux. It isn't offered in a remote window or in
another editor.

## Setting

`captainLog.decisionsFolder` names the folder that holds one folder of decisions per project, each named after the
folder its sessions start in, so two projects whose folders share a name share one list. The default is
`~/.claude/captain-log`. Give an absolute path, or one starting with `~/`. Use the same folder as the Claude Code
plugin's `decisions_folder` setting. It's a machine setting, so it goes in your user settings, not a workspace's.

"This project" is the folder named after the first folder open in the window, so open VS Code on the folder your
Claude Code sessions start in. A window with no folder open shows every project's decisions.

## In VSCodium, Cursor and other editors

Install it from Open VSX (open-vsx.org). The side bar works there as in VS Code. Connect is offered only in VS Code
itself, so there the Captain's Log plugin for Claude Code gives sessions their tools.

## Support

Questions and bugs: https://github.com/alpha-nu/captain-log/issues. Licence: MIT.
