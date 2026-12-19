#!/bin/sh
# The plugin's start hook (hooks.json, SessionStart): after a restart, /clear, /resume or a fork, when this project's
# folder holds a decision that isn't closed, it tells the session to list its lane's decisions first. After /clear or
# a fork the session has a new id, so no answer is delivered to it, and it no longer knows it was waiting.
#
# A hook in hooks.json, not the mod's classic.SessionStart: it runs where an organization's guard holds that back.
# What it prints is added for Claude to read. It prints nothing for a project with nothing waiting.

# The main folder: the plugin's setting, which reaches a hook only once set, with a leading `~` as HOME.
main=${CLAUDE_PLUGIN_OPTION_DECISIONS_FOLDER:-$HOME/.claude/captain-log}
case $main in
'~') main=$HOME ;;
'~/'*) main=$HOME/${main#'~/'} ;;
esac

# The project's folder is named after the last part of the folder the session started in, as the plugin names it.
for file in "$main/${CLAUDE_PROJECT_DIR##*/}"/*.json; do
  # Decisions only, as a read takes them: answers, claims, the switch and temporary files have a dot in the name.
  case ${file##*/} in
  *[!A-Za-z0-9-]*.json | .json) continue ;;
  esac
  [ -f "$file" ] || continue
  grep -q '"status": "closed"' "$file" && continue
  echo "Captain's Log: this project has decisions that aren't closed. Before anything else, call list_decisions with" \
    "your lane and act on what it lists, as the captain-log:decisions skill says. If you have no list_decisions tool," \
    "ignore this."
  exit 0
done
