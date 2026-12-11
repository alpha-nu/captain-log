# Publishing Captain's Log

How to ship Captain's Log to the four places the owner named on 2026-12-08:

- the VS Code extension on the Visual Studio Marketplace;
- the same extension on Open VSX, where VSCodium and other VS Code forks install from (Cursor too, by reports not
  checked against Cursor's own docs);
- the Claude Code plugin, installable from a public GitHub repository;
- the plugin in Claude Code's plugin directory.

**No step runs before the owner says go,** and each owner step is the owner's own act. The owner's to-do list,
TODO.md (local; git ignores it), says where publishing sits in the work and how far it has got.

Sources:

- **Read 2026-12-04:**
  - VS Code's publishing guide, raw:
    https://raw.githubusercontent.com/microsoft/vscode-docs/main/api/working-with-extensions/publishing-extension.md
  - the packaging tool's own source, `@vscode/vsce` 3.9.2, installed in `vscode/captain-log/node_modules/@vscode/vsce/out/`.
- **Read 2026-12-08.** Four researchers each covered one target, and a skeptic checked each claim against its source:
  - VS Code's extension manifest reference:
    https://raw.githubusercontent.com/microsoft/vscode-docs/main/api/references/extension-manifest.md
  - the Azure DevOps post on retiring global tokens:
    https://devblogs.microsoft.com/devops/retirement-of-global-personal-access-tokens-in-azure-devops/
  - vsce's releases, 4.1.1's source, and packaging runs on scratch copies of the extension;
  - Claude Code's plugin docs: `publish`, `host-marketplace`, `loading`, `install`, `marketplace-reference`,
    `manifest-reference`, `cli-reference`, `troubleshooting`, `mods/overview` and `mods/admin`, under
    https://code.claude.com/docs/en/plugins/, and https://code.claude.com/docs/en/settings-reference.md and
    https://code.claude.com/docs/en/env-vars.md;
  - the plugin directory's pages, https://claude.com/docs/plugins/submit,
    https://claude.com/docs/plugins/pre-submission-checklist, https://claude.com/docs/plugins/platform-support and
    https://claude.com/docs/directory/publish, and its Terms and Policy at support.claude.com (articles 13145338 and
    13145358);
  - the output of `claude plugin validate`, with and without `--profile directory` (Claude Code 2.1.332);
  - Open VSX: the open-vsx.org wiki (https://github.com/EclipseFdn/open-vsx.org/wiki, pages Publishing-Extensions and
    Managing-Namespaces), the openvsx wiki (https://github.com/eclipse/openvsx/wiki, pages Namespace-Access,
    Trusted-Publishing and Deleting-Extensions), open-vsx.org's server configuration, its Publisher Agreement v1.1,
    and the `ovsx` CLI.

Anything not checked against them says so.

## The order

| Step | Who | What |
|---|---|---|
| 1 | Owner | Decisions |
| 2 | Agent | Replace the work names, in the files the push would publish: done 2026-12-11 |
| 3 | Owner | Start the history again, in a new GitHub repository: done 2026-12-11 |
| 4 | Agent | The listings: the extension's, the plugin's and the marketplace's |
| 5 | Owner | Push `main` to GitHub |
| 6 | Agent, then owner | Try installing the plugin from GitHub, put that command in the READMEs; owner pushes again |
| 7 | Agent, then owner | Package and check; make the release tag or branch, which the owner pushes |
| 8 | Owner | The accounts: Open VSX's and the plugin directory's; the Marketplace's publisher after step 9's claim |
| 9 | Owner | Publish: Open VSX, its namespace claim, the Marketplace, the plugin directory, in that order |
| 10 | Agent, then owner | Each release after the first |

## 1. Decisions for the owner

Three of these can change the product: which systems, Team and Enterprise users, and what holds for older files.
Each is ruled below (the owner, 2026-12-08), and any work they add is built before step 4.

- **A licence.** Open VSX refuses an extension without one ("This extension cannot be accepted because it has no
  license"), and the plugin directory refuses a plugin without one. MIT is the usual choice for a small free tool.
  **Ruled 2026-12-08: MIT** (the owner's pick). Since 2026-12-11 the repository's root holds GitHub's MIT `LICENSE`,
  the new repository's first commit; its copyright line names the owner, not `alpha-nu`.
- **The repository's name on GitHub:** `alpha-nu/captain-log`, which the owner created; it is public, and it is
  `origin`. Step 4 writes its URL into `package.json` and `plugin.json`. `<owner>/<repo>` in the steps below stands
  for it.
- **The work names.** Tests, doc comments and these documents used the owner's work project names and a work path as
  examples, and named the owner's team skill. Step 2 replaced them on 2026-12-11 with neutral names (`my-app`,
  `My.App`, `other-app`; the owner's pick, "my-app style"). Step 3 left the old history, which held them, behind.
- **The commit email.** Every commit carries its author's name and email, and pushing publishes them. GitHub offers
  a private no-reply address instead. **Ruled 2026-12-11: keep the owner's personal email** (the owner's pick, over
  the no-reply address, when step 3 started the history again). Since then this repository sets no git identity of
  its own, so commits take the machine's global one. The licence's commit, made by GitHub, carries the no-reply
  address.
- **Whether PUBLISHING.md ships.** It is notes for agents and the owner, and it has been public since the 2026-12-11
  push; after step 2 nothing in it is private. Git ignores TODO.md and CLAUDE.md, and no commit carries them since
  step 3 started the history again (the owner ruled TODO.md out of the commit history too: "SHOULD NOT BE PART OF
  THE REPO or the commit history"). So its references to them point at files the repository doesn't have. Still to
  decide: keep it, replacing each reference with what it cites or dropping it, or take it out of git as TODO.md was
  (its copy in the history stays).
- **How plugin versions are numbered.**
  - **Keep `version` in `plugin.json` and raise it for each release (recommended).** People who installed from GitHub
    stay on their version until the number changes. `claude plugin validate --strict` and `claude plugin tag` need
    the field.
  - **Or drop it.** Each pushed commit then counts as a new version, though people still get it only when they
    update.
- **The lowest versions claimed.**
  - **Claude Code (`engines` in `plugin.json`).** The plugin was measured only on 2.1.331 and 2.1.332. The docs say
    mods run from 2.1.287 in the terminal (2.1.286 in the Desktop app). In the VS Code panel, what a mod draws appears
    from extension 2.1.299, or 2.1.304 in a session that doesn't fetch feature flags, such as one on Amazon Bedrock.
    The `network` field needs 2.1.328 or later. `engines` itself needs 2.1.323 or later, and versions 2.0.15 to 2.1.75
    refuse a manifest that has it.
  - **VS Code (`engines.vscode`).** Today it is `^1.100.0`, which matches `@types/vscode` 1.100, but only 1.139 has
    been tried. Forks lag VS Code: a third-party report (September and October 2026, not checked against Cursor's
    own docs) puts Cursor's base at 1.128 and says Cursor refuses an extension that asks for more. So 1.139 would
    likely shut Cursor out. The two real options:
    - **try first (recommended):** at step 7 the owner installs the packaged `.vsix` in Cursor or VSCodium, or in an
      older VS Code, and the claim becomes the lowest version that works, with `@types/vscode` at or below it;
    - **or keep `^1.100.0` untried,** knowing that versions 1.100 to 1.138 have never run it.
- **Which systems.** The plugin runs `ln`, `rm` and `mv` and reads `HOME`, which probably fail on Windows. The
  options are to say macOS and Linux only, or to make it work on Windows. **Ruled 2026-12-08: macOS and Linux only**
  (the owner's pick). Nothing is built for Windows; step 4 says so in the listings. Revisit if Windows users ask.
- **Team and Enterprise users.** Wherever Claude Code's built-in guard loads (a Team or Enterprise `/login`, or a
  machine with managed settings or `managed-mcp.json`), the plugin's `classic.SessionStart` handler never runs, so after
  `/clear`, `/resume` and a fork it doesn't pin its project again or restart its pane. The source is
  code.claude.com/docs/en/plugins/mods/admin.md, "Know which hooks of a user's mod don't run" (read 2026-12-08). An
  organization can also refuse the plugin's mod, and with it the tools, the delivery and the pane
  (`allowManagedModsOnly`); hooks in `hooks/hooks.json` still run there. **Ruled 2026-12-08: "Measure, then decide"**
  (the owner's pick, over reworking it now or only stating the limit). The trial runs `/clear`, `/resume` and a fork
  once with that handler off. If the pane and `/captain-log` survive them, step 4 states the limit in the plugin's
  README; if they don't, the restore is rebuilt so every user gets it back, and that pass runs again.
- **The plugin directory's account and branch.**
  - **Which claude.ai account submits.** It needs a paid plan: on Pro, Max or Ultra your own account; on Team, an
    Owner; on Enterprise, an Owner or a member with the Directory permission. The first organization to submit the
    plugin's folder holds the listing, a second organization's submission is refused, and the docs give no way to move
    it. A personal account is recommended, never a work one, by the same rule as the commit identity.
  - **Which branch or tag the directory follows.** It scans every commit pushed to a branch, and each can go live. A
    release branch or tag is recommended, not `main`. With a branch, a release is a merge to it; with a tag, each
    release means changing the tag in the portal (step 10), and so does each fix while validating (step 9). So a
    release branch is simpler. The agent makes it at step 7 and the owner pushes it.
- **Support and security contacts.** The directory asks for a support link, for example the repository's GitHub
  issues, and a way to receive security reports: a `SECURITY.md`, or GitHub's private vulnerability reporting, which
  the owner turns on.
- **The Marketplace's Q&A tab.** It is on by default. It can point at GitHub issues instead, or be off.
- **Moving vsce to 4.1.1.** This is an install, so it needs the owner's OK. Run from a terminal, 3.9.2 always warns
  that a newer vsce exists. Automated publishing (see "Later") needs 4.1.0 or later, and 4.x needs Node 22 or later.
- **What holds for older files.** The old rule, "No migration code, no backward compatibility", was set while the owner
  was the only user. After the first release, strangers' files are in the shape their version wrote, and the plugin and
  the extension update separately. **Ruled 2026-12-08: "Version + one step back"** (the owner's pick, over reading every
  older shape or keeping no compatibility): every file the product writes records its shape version; each surface
  skips versions it doesn't know, still reads the shape one release back, and says to update when it is the older one.

## 2. Replace the work names (agent, after the owner's go)

Done on 2026-12-11. The check that finds the names is kept in `.claude/CLAUDE.md` ("Checks"), which git ignores, so
the list of names stays off the repository. Run it before every commit, since a name once committed stays in the
history: it must list nothing.

1. List the files with that check. On 2026-12-11 it listed the tests and doc comments of both surfaces, TODO.md and
   this file. Everything in `plugins/captain-log/`, `tests/` included, reaches every plugin directory user.
2. Propose neutral names and get the owner's approval. The owner picked "my-app style": `my-app`, `My.App` (a folder
   name with dots and capitals, which a test shows unchanged), `other-app`, and `/Users/someone/dev/` as the path.
3. Replace them, then run both test suites (CLAUDE.md, "Checks"). Two tests compare sorted lists, so their expected
   order changed with the names.
4. TODO.md left git instead of being cleaned (the owner, 2026-12-11), and step 3 left its old copies behind with the
   old history. This file names no team skill.
5. Review and commit as usual (CLAUDE.md, "Working with the owner").

## 3. The history (owner)

**Ruled 2026-12-11: start the history again, in a new repository** (the owner's pick, over force-pushing a new
history over the old one, or keeping it). Each commit stores every file, so a new commit couldn't remove what the
earlier ones held: the work names, the old TODO.md, and the agents' old notes as a tracked CLAUDE.md at the root.
Force-pushing wasn't enough either: GitHub's docs ("Removing sensitive data from a repository") say the old commits
stay reachable by anyone who knows their hash until GitHub Support purges them. The old repository had no forks.

Done on 2026-12-11, by the owner:

1. deleted the old repository on GitHub, and the local `.git` folder, so no copy of the old history is kept;
2. made the repository again (public, the same name), with GitHub's MIT `LICENSE` as its first commit;
3. started the local history again with one commit of the cleaned files, put it on top of the licence's commit
   (`git rebase origin/main`), and pushed `main`.

An agent never rewrites history on its own. It does so only on the owner's explicit instruction, or the owner does it.
Only the owner pushes.

## 4. The listings (agent)

### The extension (`vscode/captain-log/`)

The Marketplace page and the Open VSX page are both built from `package.json` and the README inside the `.vsix`.

- **`package.json`:**
  - `description`: one line about what the extension does;
  - `categories`, from VS Code's fixed list, for example `["Other"]`, and a few `keywords` (30 at most, tags
    included);
  - `repository`: `{ "type": "git", "url": "https://github.com/<owner>/<repo>.git" }`. Without `homepage` and
    `bugs`, vsce builds the page's Learn and Support links from it (`…#readme`, `…/issues`);
  - `license`: `SEE LICENSE IN LICENSE`, which the manifest reference advises when a LICENSE file is there, or `MIT`;
  - `engines.vscode`, as step 1 decides. It can't be older than the `@types/vscode` version (1.100), and can't be
    `*`;
  - optionally `galleryBanner` (`color`, and `theme` `dark` or `light`), and `qna` as step 1 decides. `pricing` is
    Free by default;
  - raise `version` for the release. An agent may, as part of a release the owner ordered.
  - `displayName` ("Captain's Log") and `name` must be unique on the Marketplace. Not checked: search the Marketplace
    and Open VSX before step 9.
- **LICENSE file:** the repository root's `LICENSE` (step 1), the one GitHub shows. Put a copy in
  `vscode/captain-log/` itself: `vsce` looks for it only in the extension's own folder, after `.vscodeignore` has
  filtered the files. `--skip-license` is about that copy, not the `license` field: with the field set and no file
  there, the warning stays.
- **`.vscodeignore` keeps only what it names.** It starts with `**` and then lists the files to keep. `vsce` adds back
  only `package.json` and the README. So add `!LICENSE`, and a keep-line naming the listing icon's exact path, for
  example `!media/icon.png`: `!media/*.svg` doesn't cover a PNG, and an icon the package leaves out is an error, not
  a warning.
- **The listing icon** is a PNG of at least 128×128 px; `vsce` refuses an SVG there ("SVGs can't be used as icons").
  It is a separate file from the side bar icon, which is white on transparent and would vanish on the Marketplace's
  white page. Draw the same logbook and wheel in colour, or on a coloured rounded square, at 256×256. A 1024×1024
  master can also make the plugin's icon (below). `rsvg-convert -w 256 -h 256 <svg> -o <png>` turns an SVG into a
  PNG. This is new UI, so show the owner options and build only the one picked (CLAUDE.md, "Working with the owner").
- **The extension's README becomes both registries' page.** Rewrite it for someone installing from either:
  - what it does, and that it needs the Claude Code plugin, with how to install it (step 6 supplies the command);
  - that it supports macOS and Linux only (step 1);
  - the `captainLog.decisionsFolder` setting;
  - installing in VSCodium or Cursor, from Open VSX;
  - drop "Build and install" and paths into this repository such as `plugins/captain-log/`.

  `vsce` rewrites a relative link against the repository's root on branch `HEAD`, not against `vscode/captain-log/`
  (its source says `HEAD`, though the guide says `main`). So write absolute `https` links, or set
  `"vsce": { "baseContentUrl": "…/blob/main/vscode/captain-log", "baseImagesUrl": "…/raw/main/vscode/captain-log" }`
  in `package.json`, which keeps `vsce package` free of flags. A `../` link comes out broken, and a bare ` #N` becomes
  a link to issue N. Images can't be SVGs, except badges from the trusted providers the guide lists.

### The plugin (`plugins/captain-log/`)

Most of the plugin directory's checks read only the plugin's own folder (a few also read the rest of the repository),
and people who install it get only that folder.

- **`.claude-plugin/plugin.json`:**
  - `description`, worded for anyone. Today's says "the owner", and the directory shows it as the listing's short
    description;
  - `displayName` (`Captain's Log`), `author` (`name`, `url`), `homepage` and `repository` (the GitHub URL),
    `license` (the SPDX id from step 1), a few `keywords`;
  - `"network": { "hosts": [] }`. This says the plugin reaches no host. It allows and blocks nothing, and clears the
    validator's "Hosts not declared";
  - `supportUrl`, and `engines` if step 1 sets one. `privacyPolicyUrl` is optional: the directory's policy asks for
    one from software that collects user data, and whether local files count isn't stated. A privacy paragraph in the
    README is cheap;
  - `version` lives here only, never in the marketplace's entry.
- **LICENSE and README.md in `plugins/captain-log/` itself.** The directory accepts `license` in `plugin.json` or a
  LICENSE file in the plugin folder. The local validator also accepts the repository root's file; whether the portal
  does isn't settled, so put a copy in the folder. The README is the directory listing's description. It needs at
  least 40 words outside code blocks, and must say everything the plugin does, because the security scan compares the
  two:
  - that it supports macOS and Linux only (step 1);
  - for Team and Enterprise users, the limit the trial found, if the guard ruling (step 1) leaves one to state;
  - its tools;
  - the pane, the status line, the strip above the message box and the list above the question dialog;
  - the files it reads and writes under `decisions_folder` (default `~/.claude/captain-log`), kept until Clear history;
  - the programs it starts (`ln`, `rm`, `mv`, with no shell);
  - that it submits a prompt into the asking session when an answer arrives;
  - the 30-second read, and that it reaches no network.

  Also add troubleshooting, three example uses and a support contact. Don't write the icon's path in backticks.
- **The plugin's icon** is advised, not required: without one the check only warns. A square PNG or JPEG, 512 to
  2048 px a side, under 2 MB, at `.claude-plugin/icon.png` or named by `icon`. SVG and WebP are refused. The
  directory takes it as the listing's icon only once, the first time the plugin is saved or submitted in its portal,
  so it must be final before then. New UI: options first.
- **Security reports:** a `SECURITY.md` at the repository root, or GitHub's private vulnerability reporting (step 1).

### The marketplace (`.claude-plugin/marketplace.json`)

It still has the description from the skills library this repository came from ("Claude Code plugins for a team of
sessions working one repository"). Replace it with a top-level `description` of Captain's Log, the docs' main field
(`metadata.description` is the alternative place). `owner.url` and the entry's `category` are optional.

README.md, at the repository's root, is the page GitHub shows to people installing the plugin from there: say there too
that it supports macOS and Linux only (step 1).

### The packaging flags

Once `vscode/captain-log/LICENSE` and the `repository` field exist, drop `--skip-license --allow-missing-repository`
everywhere they appear:

- README.md, "Installing the VS Code extension";
- `vscode/captain-log/README.md`, with its sentence explaining them.

## 5. Push (owner)

The GitHub repository is public, and it is `origin` (made again in step 3); `main` follows `origin/main`. The owner
pushes. Agents never push; an agent tells the owner when `main` has commits to push.

The plugin directory needs the repository public before the listing goes live, and it is. (A private one would need the
Claude GitHub App installed, and the owner's agreement to its source being uploaded to Anthropic.) Push before
uploading the extension too: its page's links point into the repository.

## 6. Install the plugin from GitHub (agent, then owner)

The docs say this works (code.claude.com/docs/en/plugins/publish.md, read 2026-12-08); it hasn't been tried yet.
This repository is a plugin marketplace (`.claude-plugin/marketplace.json`, named `captain-log`). As the repository
is public, the plugin installs with the same two commands the README uses for a local clone, given the GitHub path
instead of a folder:

```bash
claude plugin marketplace add <owner>/<repo>
claude plugin install captain-log@captain-log
```

`claude plugin install captain-log --marketplace <owner>/<repo>` does both in one command (Claude Code 2.1.292 or
later). Inside a session, `/plugin install captain-log --marketplace <owner>/<repo>` does the same (2.1.275 or later).

1. **Try it, with the owner's OK, under a separate Claude Code config.** It can't be tried in the owner's own config:
   - that config already has a marketplace named `captain-log`, pointing at this clone, and an add from another
     source under the same name is refused;
   - removing the marketplace to make room uninstalls the owner's plugin and deletes its `decisions_folder` setting;
   - a `--scope local` install also writes its settings at user level, under the same id as the real one.

   So:
   - run from an empty scratch folder, outside this repository, at the default user scope;
   - put `CLAUDE_CONFIG_DIR=<scratch>/cfg CLAUDE_CODE_PLUGIN_CACHE_DIR=<scratch>/cfg/plugins` before every command;
   - before `marketplace add`, run `claude plugin marketplace list --json` and stop unless it lists no marketplace. A
     fresh config has none; one named `captain-log` means the prefix didn't take and this is the owner's real config;
   - after `marketplace add`, run `claude plugin marketplace list --json` and stop unless its `installLocation` is
     under the scratch folder;
   - install with `--config decisions_folder=<scratch>/decisions`, then check `claude plugin list --json`;
   - to try the HTTPS route (`CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`), start from a fresh scratch config, because a second
     add of the same marketplace clones nothing;
   - clean up by deleting the scratch folder. Never run `marketplace remove`: if the prefix didn't take, it acts on the
     owner's real marketplace.
2. **Once it works, rewrite both READMEs' install sections:**
   - the two commands, and the one-command form;
   - `decisions_folder`: a shell install never asks for it, and the default applies. It is changed with `--config
     decisions_folder=…` or `/plugin configure captain-log@captain-log`;
   - updating: `claude plugin update captain-log@captain-log`, then `/reload-plugins`. Auto-update is off by default
     for a marketplace like this one; each person can turn it on in `/plugin`. README.md's "After a `git pull`, run
     `/reload-plugins`" holds only for a clone;
   - `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1` for people with no SSH key;
   - uninstalling;
   - keep the install from a clone, for contributors: it loads in place, with no version to raise.
3. The owner pushes again.

**How a new version reaches people who installed from GitHub** (answered 2026-12-08). With `version` in
`plugin.json`, each person keeps their version until the number changes and they update, or have auto-update on. A
push that doesn't change the number reaches no one. Claude Code keeps each version in its own folder in its plugin
cache.

## 7. Package and check (agent, then owner)

The extension:

```bash
cd vscode/captain-log
npm ci
npm test
npx @vscode/vsce package
npx @vscode/vsce ls
```

- `package` should run with no warning. Run outside a terminal, as an agent runs it, `vsce` answers its own questions
  "y", so read the output for `WARNING` lines. Run in a terminal, vsce 3.9.2 always adds one warning that a newer
  vsce exists; moving to 4.1.1 (step 1) clears it only until the next vsce release. If it prints any other warning,
  fix the cause before going on.
- `vsce ls` lists what goes into the package. Only these belong there:
  - `package.json`, `README.md`, `LICENSE` and the listing icon;
  - `out/extension.js` and `out/core/*.js`;
  - `media/*.svg`, `media/*.js` and `media/*.css`.
- Inside the `.vsix`, the LICENSE is stored as `extension/LICENSE.txt` and the README as `extension/readme.md`. A
  raised `version` writes a new `.vsix` beside the old one.
- If step 1 chose to try older versions first, the owner installs this `.vsix` in Cursor or VSCodium, or in an older
  VS Code, and tries it. The agent then sets `engines.vscode` to the lowest version that worked and packages again.

The plugin, from the repository's root:

```bash
claude plugin test plugins/captain-log
claude plugin validate . --strict
claude plugin validate plugins/captain-log --profile directory --strict
```

- Run the last one on a fresh clone of the exact commit the directory will read. The portal reads only what is
  committed on the branch or tag it follows, so an uncommitted LICENSE, README or icon passes here and blocks there.
- A plain `--strict` run passes with no licence; only `--profile directory` catches it. That profile needs the plugin
  folder: on the repository's root it stops, because the root is a marketplace.
- It may print advice about a missing install line in the README. That doesn't fail the check.
- The portal applies rules of its own to code a plugin runs, which no public doc lists, plus a security scan and a
  policy review. Passing here doesn't mean the directory accepts the plugin.

Once the directory check passes on that fresh clone, the agent makes what the directory will follow (step 1) in this
repository, not in the scratch clone, on that same commit: the tag, with `claude plugin tag plugins/captain-log` (it
makes `captain-log--v<version>`, locally only, and needs a clean working tree), or the release branch. The owner
pushes it from here. Step 9 names it.

## 8. The accounts (owner; the Marketplace's publisher waits for step 9's claim)

- **Open VSX:**
  1. an Eclipse Foundation account (accounts.eclipse.org/user/register), with its GitHub Username field set to the
     GitHub account that will log in to open-vsx.org;
  2. log in to open-vsx.org with GitHub; in Settings > Profile, choose "Log in with Eclipse";
  3. "Show Publisher Agreement", then Agree.
- **The plugin directory:** in the claude.ai account step 1 picked, connect the owner's GitHub account. (The Claude
  GitHub App is needed only for a private repository; this one is public.)
- **The Marketplace's publisher:** only after step 9's Open VSX claim (see there).
  1. Sign in with a Microsoft account at https://marketplace.visualstudio.com/manage.
  2. Choose **Create publisher**.
     - The **ID** must be `alpha-nu`, exactly the `publisher` in `package.json`. An ID can never be changed. The form
       fills the ID in from the Name: overwrite it before choosing Create. Whether `alpha-nu` is still free hasn't
       been checked.
     - **Name** is what the page shows as the author. It must be unique too.
  3. Accept the Marketplace Publisher Agreement.

## 9. Publish (owner), in this order

1. **Open VSX first.** Once the publisher `alpha-nu` has an extension on the Marketplace, Open VSX holds a first
   publish under an unclaimed `alpha-nu` namespace until a claim is granted. Publishing here first avoids that.
   - **By hand:** Publish > Publish Extension, and drop in the `.vsix` from step 7. This needs no token, and creates
     the namespace when it matches the GitHub account logged in.
   - **Or with a token:** `npx ovsx create-namespace alpha-nu -p <token>`, then
     `npx ovsx publish vscode/captain-log/captain-log-<version>.vsix -p <token>`. Take this route if automated
     publishing is planned (see "Later"): it needs a first version published with a token, and whether a hand upload
     counts isn't known.

   Publish the `.vsix` from step 7; never let `ovsx` package from source, which would build with another vsce. Check
   that the listing turns active and reads right. It will warn that the namespace has no verified publisher.
2. **Claim the namespace,** with the "Claim namespace ownership" issue template at
   https://github.com/EclipseFdn/open-vsx.org/issues. A namespace equal to the GitHub account's name needs no more
   proof while no Marketplace publisher of that name exists. The GitHub account needs 12 months of public history
   (not checked). The claim removes the warning, and automated publishing needs it. Wait for it to be granted.
3. **The Marketplace.** Create the publisher (step 8). Then, on the same page, add a new Visual Studio Code extension
   and choose the same `.vsix`.
4. **The plugin directory,** at claude.ai/directory/manage: Submit new > Plugin bundle.
   1. **Source:** the repository `<owner>/<repo>`, the plugin path `plugins/captain-log`, and the branch or tag made
      at step 7. Left empty, the directory follows the default branch.
   2. **Validate.** Push fixes and validate again until nothing blocks. This is where the portal's own rules for a
      plugin's code show up. With a tag in Source, a pushed fix isn't on it: after each fix, run step 7's checks
      again, make a new tag on the fixed commit (raise `version`, or move the tag with `--force`, which the owner
      then force-pushes), and put it in Source before validating again.
   3. **Listing details.**
   4. **Data handling:** questions and answers are kept in files on the machine until Clear history. The plugin itself
      makes no network request. When an answer arrives, its text and the question are submitted as a prompt into the
      Claude Code session that asked, and go wherever that session's conversation goes.
   5. **Compliance:** a contact email and the acknowledgements.
   6. **Review and submit,** choosing updates by webhook or by a scheduled check, and whether passing versions publish
      by themselves. Where the form shows the surfaces the plugin is offered on, pick Claude Code only (the owner,
      2026-12-08). If it offers no choice, the skill's opening rule keeps it harmless where the tools are missing.

   Each version gets automated validation and a security scan, and a person reviews a new listing. Then press
   Publish. People get the plugin through their claude.ai account, and Claude Code loads it as `captain-log@synced`
   at its next start, only in sessions signed in to claude.ai. A copy from the GitHub marketplace takes precedence
   over the synced one.

   Not sourced as reasons to refuse, but worth expecting questions on:
   - the plugin submits a prompt built from a file (the answer);
   - it keeps question and answer text on disk;
   - "in place of a question dialog" steers Claude away from a built-in tool.

   Once the listing is live, add the directory as a way to install in both READMEs. The plugin's README is the
   listing's description, so that edit makes a new version, which is scanned and reviewed in turn.

## 10. Each release after the first (agent, then owner)

- **The plugin:**
  1. the agent raises `version` in `plugin.json` and runs `claude plugin validate . --strict`;
  2. review and commit as usual (CLAUDE.md, "Working with the owner");
  3. if the directory follows a tag, `claude plugin tag plugins/captain-log`, which needs a clean working tree, makes
     `captain-log--v<version>`, and makes it locally only;
  4. the owner pushes the branch, and the tag if there is one;
  5. the directory picks the version up:
     - **following a branch:** the owner merges the release to it. The directory finds the commit on its schedule, at
       once with the push webhook, or on "Check for new commits", scans it, and publishes it as its setting says;
     - **following a tag:** a tag stays on its commit, and each release has a new one. The owner sets the new tag in
       the portal (the plugin's Settings tab, Tracked branch or tag, Save), and once it passes, presses Publish
       update.
- **The extension:**
  1. raise `version` (major.minor.patch only), package once, and upload the same `.vsix` to Open VSX and to the
     Marketplace;
  2. Open VSX refuses a version number already published, and so does the Marketplace's server when vsce publishes
     (it answers 409). Not checked for the Marketplace's upload page: assume it does too. A deleted version's number
     stays taken for good, so never delete a published version;
  3. after the Marketplace upload, Open VSX may hold an update until the namespace claim is granted.

## Later: automated publishing

- **The Marketplace.**
  - **Tokens.** The guide says global personal access tokens were retired on 2026-12-01, but the Azure DevOps post it
    links now gives January 27, 2027, and creating one is no longer blocked. vsce 3.9.2 can also sign in with
    `--azure-credential` (Microsoft Entra ID), documented for Azure Pipelines with a managed identity and not known to
    work for a personal Microsoft account. Uploading by hand stays a documented route.
  - **The guide's route** is GitHub Actions with Marketplace Trusted Publishing, which stores no secret. See its
    section "Publish with GitHub Actions and Trusted Publishing". The owner creates a policy on the publisher's
    Trusted Publishing page (the repository's owner and name, the workflow's file name, optionally an environment).
    The workflow has `permissions: id-token: write` and runs `npx @vscode/vsce publish --oidc`.
  - **Versions.** `--oidc` came hidden in vsce 4.0.0 and shows from 4.1.0. 4.x needs Node 22 or later.
  - **Not found:** whether the first release can be published this way.
- **Open VSX** has its own: `npx ovsx publish <vsix> --trusted-publishing` from GitHub Actions (ovsx 1.1.0 or later;
  1.4.0 needs Node 22). It needs:
  - the namespace claim granted, and a first version published with an access token (whether a hand upload counts
    isn't known);
  - the workflow file pushed before the owner registers it at open-vsx.org/user-settings/trusted-publishers;
  - a workflow that builds the `.vsix` first.

  The `HaaLeo/publish-vscode-extension` action can't do it: it needs a stored token.
- **The plugin directory** updates itself from a branch it follows. A tag it follows has to be changed in the portal
  for each release (step 10).
