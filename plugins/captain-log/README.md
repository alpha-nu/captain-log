# Captain's Log

Your Claude Code sessions ask you questions in the chat, where they scroll away while you work somewhere else.
Captain's Log keeps every question a session is waiting on in one list, in a pane beside the conversation. You answer
there, and your answer goes back to the session that asked, in your words.

It supports macOS and Linux, and needs Claude Code 2.1.331 or later.

## Install

In a shell:

```bash
claude plugin install captain-log --marketplace alpha-nu/captain-log
```

New Claude Code sessions load it. To install or update from `/plugin` inside Claude Code without a GitHub SSH key,
start Claude Code with `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1` set: the shell command falls back to HTTPS by itself, and
`/plugin` doesn't.

To update, run `claude plugin update captain-log@captain-log`, then `/reload-plugins` in each session that's open, or
turn on auto-update for the `captain-log` marketplace under `/plugin`. To uninstall, run
`claude plugin uninstall captain-log@captain-log`.

## What it adds

- **Three tools for Claude:**
  - `raise_decision` puts a question to you, with its options and what each one changes. A session marks one option
    as recommended only when it has a real preference.
  - `list_decisions` lists the decisions of a session's lane in this project that aren't closed, whichever session
    raised them, with your answer once you give it. A lane is who is asking: a role, such as backend, or else the
    project's name.
  - `close_decision` closes a decision before the session records your answer.
- **A skill,** `/captain-log:decisions`. It tells Claude to ask you through the Captain's Log in place of the question
  dialog, and what to do after a restart or `/clear`.
- **The pane.** It opens by itself when a session starts, and again when a new decision arrives after you closed it;
  `/captain-log` opens it any time. It shows each decision waiting on you, with its options as buttons and a
  field to type your own answer. A switch in its heading shows this project's decisions (the default) or every
  project's. History lists the closed decisions, 25 to a page, and its Clear history deletes them once you confirm.
- **A count of the decisions waiting,** in the status line, and in a line above the message box while the pane is
  closed.
- **The decisions waiting, above the question dialog,** when Claude asks you something there.
- **A start hook.** After a restart, `/clear`, `/resume` or a fork, when this project has a decision that isn't
  closed, it tells the session to list its decisions first.

## How your answer reaches the session

Press an option, or type an answer. The answer goes back to the session that asked, as a message from the Captain's
Log quoting your words. Answer in that session's own pane and it's sent at once. Otherwise it's sent on that session's
next read, which runs every 30 seconds.

After `/clear` or a fork, a session has a new id, so nothing is sent to it. The start hook tells it to list its
decisions, and `list_decisions` shows your answer.

## Files, programs and network

- **Files.** It reads and writes only inside its folder setting, `decisions_folder` (by default
  `~/.claude/captain-log`). That folder holds one folder per project, named after the folder the project's sessions
  start in. A project's folder holds a JSON file for each decision, one for its answer, a marker naming the session
  that closed it, and the switch's setting. A closed decision's files stay until Clear history deletes them; the
  folders and the switch's setting stay.
- **Reads.** It reads those folders when a session starts and every 30 seconds after, to keep the list current.
- **Programs.** It runs `ln`, `rm` and `mv`, without a shell, to put those files in place and remove them. When a
  session starts, and after `/clear`, `/resume` or a fork, `sh` runs the plugin's start script, which checks the
  project's folder with `grep`.
- **Prompts.** When your answer arrives, it submits it as a prompt into the session that asked, and into no other.
- **Network.** It reaches none.

## Setting

`decisions_folder` is the folder that holds one folder of decisions per project. Change it in `/config` or with
`/plugin configure captain-log@captain-log`, or when you install, with `--config decisions_folder=<path>`. Two
projects whose folders have the same name share one list.

## On a Team or Enterprise login

It works the same there. If your organization's managed settings allow only its own mods (`allowManagedModsOnly`),
Claude Code doesn't run the plugin's pane, tools or delivery. Switch the plugin off, and use the
Captain's Log VS Code extension's Connect instead.

## In VS Code

The Captain's Log extension for VS Code shows the same list in VS Code's side bar, reading the same files. Flip the
switch in either one and both follow. Install it from the VS Code Marketplace,
https://marketplace.visualstudio.com/items?itemName=alpha-nu.captain-log, or, in VSCodium, Cursor and other editors,
from Open VSX, https://open-vsx.org/extension/alpha-nu/captain-log.

## Examples

1. **Two sessions, two roles.** A backend session and a frontend session each need a decision from you. Both
   questions wait in the pane, with their options. You answer each when you get to it, and each session carries on
   with your words.
2. **Away from the chat.** A long task reaches a choice between two ways forward while you're in another window. The
   question waits in the list, not in the scrollback, and the status line counts it. Your press reaches the session
   on its next read.
3. **After `/clear`.** You cleared a session while it was waiting on you. As it starts, it's told decisions are
   waiting, lists them, closes the one you answered, and carries on.

## Troubleshooting

- **No pane:** run `/captain-log`. In VS Code the pane sits beside the chat when the Claude panel is 800 pixels wide
  or more, and above the message box when it's narrower.
- **A session didn't get your answer:** answers go to the session that asked, by its session id. After `/clear` or a
  fork, the id is new: tell the session "I answered your decision on the Captain's Log", and it lists and finds it.
- **Another project's decisions show under "This project":** two projects whose folders have the same name share
  one folder of decisions. Renaming one of the folders separates them.
- **Nothing works on a work machine:** see "On a Team or Enterprise login" above.

## Support

Questions and bugs: https://github.com/alpha-nu/captain-log/issues. Security reports: through GitHub's private
vulnerability reporting, on the repository's Security tab.

## Licence

MIT. See LICENSE.
