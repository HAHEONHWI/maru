---
description: Search, read, and write notes in the vault. Read before you change a note. Link with [[Name]]. Append captures through the inbox.
---

# Notes

Notes are plain Markdown files in the vault folder. The person can open the same folder in Obsidian.

Search notes before guessing at a fact that may already be written down.

## Changing a note

Read the note first. Pass the `version` from the read back to `write_document`. If the write is refused because the note changed, read it again and redo the change on the new text. Use `edit_document` for a small change.

## Linking

Write a link as [[Name]], the note's file name without `.md`. Use [[Folder/Name]] when two notes share a name.

## Inbox

Use add_to_inbox to append a dated entry to Inbox.md. Do not create a second inbox.

## Moving and deleting

`move_document` and `delete_document` wait for the person's approval. A deleted note goes to the vault's `.trash` folder.

## Memory

Your memory folder is linked into the vault under `Maru/<your name>/`. Keep writing `memory/facts.md` as before.
