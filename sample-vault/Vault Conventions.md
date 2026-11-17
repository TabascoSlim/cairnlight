---
type: meta
tags: [meta]
---

# Vault Conventions

How this vault is organised, so new notes stay consistent.

## Folders

- `Stories/`: one note per story, named exactly as the story title
- `Characters/`: one note per character who matters to a plot
- `Places/` and `Themes/`: cross-cutting notes
- `About/`: the author and the magazine

## Front matter

Every note has a `type`. Character notes list `aliases` for other names, so a search for "Hugh Boone" still finds [[Neville St. Clair]]. Story notes have `order` (position in the book) and `published` (year and month in [[The Strand Magazine]]).

## Tags

Front matter tags describe what a note *is*. Inline tags at the bottom describe a character's role, using nested tags:

```
#role/client
#role/villain
#role/police
```

Headings like the one above are not tags, and neither is anything inside a code block.

## Links

Link to a note by its name only, without the folder: `[[Irene Adler]]`, not `[[Characters/Irene Adler]]`. Use `[[Note#Heading]]` to point at a section.

#meta
