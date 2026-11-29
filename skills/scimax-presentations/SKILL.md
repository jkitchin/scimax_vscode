---
name: scimax-presentations
description: >-
  Makes slide decks two ways: org-mode to Beamer PDF with the scimax CLI, and
  Marp Markdown decks built with `scimax marp build` into one self-contained HTML file
  with presenter tools (pen, highlighter, laser pointer, spotlight, sticky
  notes, talk timer, zoom, captions, recording, save-with-annotations) and live,
  editable Python cells run by Pyodide that read the deck's data files. Exports
  org files to Marp too, with video, YouTube and countdowns.
  Also makes conference posters as one-slide Marp decks.
  Use when the user wants to make, convert, build, present or fix a
  presentation, slides, a slide deck, lecture slides, a talk or a poster, or mentions
  Beamer, Marp, marp-present, scimax marp build, annotating slides, a laser pointer, a talk
  timer, recording a talk, video in slides, or live Python in slides.
license: MIT
compatibility: Beamer needs the scimax CLI and a LaTeX install; Marp decks need the scimax CLI and marp-cli (or npx). Never uses Emacs.
metadata:
  version: "0.17.0"
  author: John Kitchin
allowed-tools: Bash(scimax:*) Bash(marp:*) Bash(npx:*) Bash(which:*) Read Glob Grep Write
---

# Scimax presentations

## Tools: the scimax CLI only, never Emacs

"scimax" here means the **scimax-vscode** extension and its `scimax` command-line tool, not
Emacs Scimax. Do every org-mode operation (export, tangle, table alignment, citation checks,
agenda, search, publishing) with the `scimax` CLI, or by reading and editing the files
directly. **Never run `emacs`, `emacsclient`, `emacs --batch`, or any Emacs Lisp**
(`org-table-align`, `org-export-*`, `org-babel-tangle` and so on), even if Emacs is
installed and even when it looks quicker. Do not write an ad hoc script that imitates an
org-mode operation either. If the CLI cannot do what is needed, tell the user and stop.

## Before You Respond

1. Read `~/.config/scimax/learnings.md` (or `$XDG_CONFIG_HOME/scimax/learnings.md`) if it
   exists and apply relevant corrections. Append a dated `## YYYY-MM-DD: title` entry there
   when the user corrects you; never edit existing entries.
2. Read [references/presentations-reference.md](references/presentations-reference.md)
   before making or fixing a deck. It has the Marp syntax, `scimax marp build` options, the
   presenter keys, live Python cells, the build workflow and troubleshooting.

## Two routes

| Goal | Command |
|------|---------|
| Export org to Beamer LaTeX | `scimax export slides.org --format beamer` |
| Compile Beamer to PDF | `scimax export slides.org --format beamer-pdf` |
| Build a Marp deck (one HTML file + presenter tools) | `scimax marp build talk.md --open` |
| Export org to a Marp deck (`talk.md`) | `scimax export talk.org --format marp` |
| Export org to Marp and build it in one step | `scimax marp build talk.org --open` |
| Build a poster (HTML + full-size PDF) | `scimax marp build poster.md --pdf` |

- **org → Beamer** (`scimax export slides.org --format beamer-pdf`): LaTeX-quality PDF slides
  from an org file.
- **Marp + `scimax marp build`** (the scimax presenter tools; it replaces the old standalone `marp-present`): Markdown slides built into one
  self-contained HTML file. It works offline and can be emailed. The presenter tools work while
  you talk: pen and highlighter, laser pointer, hold-to-spotlight, Markdown sticky notes and a
  right-click menu. `s` saves an annotated standalone copy, and Cmd+P prints with annotations.
  ```` ```python run ```` blocks become editable, runnable Python cells (Pyodide), warmed up in the
  background when the deck opens. Cells can read data files next to the deck, call `display()`
  and `input()`; `presenter: offline` puts Python in the file so they run without a network.

- **org → Marp** (`scimax marp build talk.org`): the org file is exported to `talk.md` next to
  it (as `C-c C-e m s` does in VS Code, with `#+INCLUDE` expanded and the
  `scimax.export.marp.*` settings), then built. Each build replaces `talk.md`, so edit the org
  file, not the deck. `#+MARP_*` keywords, `:MARP_CLASS:` properties, `:run t` on source blocks
  and movie/YouTube links are in the reference's "Writing slides in org".

Default to Marp + `scimax marp build` for lectures and talks shown from a browser (from an org
source too), and to Beamer when the output must be a LaTeX-quality PDF. If `scimax marp` is not available, build with plain
Marp CLI and say that the presenter tools are missing. Put `presenter: true` in the front matter of every new
Marp deck (unless the user asks for a plain slideshow). When handing over a Marp deck, list the
presenter keys from the reference.

For a **poster**, make a one-slide Marp deck with a theme whose `@size` is the poster (33 x 48 in is
`3168px 4608px`), registered in `.marprc.yml`; the Posters section of the reference has the theme,
layout, type sizes and fit check.

For org syntax inside a Beamer source file, use the **scimax-org** skill.
