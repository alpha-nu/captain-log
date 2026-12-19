---
description: Ask the owner through the Captain's Log, in place of the question dialog. Raise each question with raise_decision; after a restart, /clear or /resume, find the answers with list_decisions; close a decision with close_decision before recording its answer.
when_to_use: When you need the owner to decide something; first thing after a restart, /clear or /resume; and when the owner says they answered a decision.
---

# Decisions on the Captain's Log

Use this only where the `raise_decision` tool exists. Where it doesn't, ask the owner the usual way.

## After a restart, /clear or /resume

Call `list_decisions` with your lane before anything else.

- Close each answered decision with `close_decision` before anything else, then do what its reply says.
- For each one still waiting, tell the owner which decision you are waiting on. Call `list_decisions` again when they
  say they answered.
- Leave the decisions it marks as raised by this session: their answers come to this session as a message.

## When to raise one

Raise every question for the owner with `raise_decision`, in place of the question dialog. The owner's answer comes
back to this session as a message from the Captain's Log, quoting their words.

## How to word one

- Your lane: your role if you have one, such as backend; otherwise this project's folder name. Give the same text
  every time: closing and listing match it exactly.
- Write the question so it makes sense read on its own, away from this conversation, and say who is asking.
- Give each option a short label and what choosing it changes.
- Recommend an option only when you have a real preference: put it first and name it in `recommended`. With no
  preference, leave `recommended` out. Don't add "(Recommended)" to a label: the list marks the one you name.

## When the answer comes

Close the decision with `close_decision` first. Record the answer only if its reply says you record it.

## Never by hand

Never write, edit or delete the Captain's Log's files yourself. Only its tools, and the owner's presses, change them.
