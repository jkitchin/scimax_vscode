# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- TODO and done keywords in Markdown and Quarto headings are red and green on
  any theme, as in org files, instead of taking the theme's heading colour.

## [0.18.1] - 2026-12-18

### Changed

- PDF export removes the generated `.tex` and `.synctex.gz` after a successful
  compile, along with the other auxiliary files. Failed exports keep them, as
  does the PDF panel, which needs them for sync. Set
  `scimax.export.pdf.cleanAuxFiles` to `false` to keep them always.
- Releases are published with Marketplace Trusted Publishing instead of a
  personal access token, and `@vscode/vsce` is now 4.1.

### Fixed

- `#+EXPORT_BACKEND: <id>`, written by the CMU memo and MS report templates,
  now selects the custom exporter like `#+EXPORTER:`. It was ignored, so
  `C-c C-e l o` used the built-in LaTeX export. The templates now write
  `#+EXPORTER:`.

## [0.18.0] - 2026-12-13

### Added

- Lab item IDs: samples, reagents, instruments and other lab things get short
  IDs (`S-7K3QX9`) kept in a heading's `:ITEM_ID:`, and `item:` links refer to
  them from org or Markdown. Hover shows a QR code, the record and where the
  item is used. Commands create, assign, scan, go to and batch-create items
  and print QR labels (including Avery sheets); duplicate and missing IDs are
  reported with quick fixes (`scimax.item.*`, `docs/49-lab-items.org`).
- Paste or Shift+drop images and files into org: they are saved to the note's
  `media/` folder and linked. This includes screenshots and iPhone photos from
  Universal Clipboard (`scimax.media.smartPaste`).
- Phone inbox: insert photos, recordings, captions and transcripts captured on
  a phone into a synced folder, with a status bar count of waiting captures
  (`scimax.media.insertFromInbox`, `docs/50-phone-and-media.org`).
- Capture from the browser: bookmarklets that capture the selected text as a
  quote, cite the page's DOI, or store a link to the page for *Insert Link*.
- Markdown to org conversion: `C-c C-e o` in a Markdown file, or
  `scimax export notes.md`. Handles GFM and common Pandoc, Quarto and Obsidian
  syntax, including citations (`docs/51-markdown-to-org.org`).
- `M-o` on a file link opens a menu: open in another window or the default
  app, reveal, terminal, dired, copy path, rename or move the file and update
  the link, or delete the link.
- Links to Office documents and other files VS Code cannot show open in the
  system's default app, as does opening one from the Explorer or Quick Open
  (`scimax.links.openExternally`).
- Org tables shade every other data row and the row under the cursor
  (`scimax.highlighting.tableStripes`, `scimax.highlighting.tableCurrentRow`).
- `scimax.export.preserveLineBreaks` keeps single newlines in a paragraph as
  line breaks in exports; a file's `#+OPTIONS: \n:t` or `\n:nil` wins.
- `scimax export talk.org --format marp` writes a Marp deck, and
  `scimax marp build talk.org` goes from org to HTML slides in one step
  (issue #108).
- Marp export: `#+PAUSE:` reveals the content after it as one step, like
  Beamer's `\pause` (issue #97).
- Marp export: `#+MARP_LEFT_COL:`, `#+MARP_RIGHT_COL:` and `#+MARP_END_COL:`
  lay out two columns without headings or property drawers.
- Links in the Marp slide preview are clickable.
- org-lint reports body text that directly follows a heading or its planning
  line or drawer, with an *Insert blank line* quick fix.
- *Scimax: Create Project Journal* (`scimax.notebook.createJournal`) sets up a
  journal for a notebook.
- Marp export from org: `***` headings with `:MARP_COL:` or Beamer's
  `:BEAMER_col:` become side-by-side columns with those widths, so Beamer
  column layouts export unchanged (issue #97).
- Project journals: a notebook whose `.scimax/config.json` sets
  `journalDirectory` gets its own journal, which the journal commands use
  while the active file is in that notebook. A relative
  `scimax.journal.directory` in a workspace's `.vscode/settings.json` is now
  relative to the workspace folder (and in user settings, to
  `scimax.directory`), so a project can carry `"journal"`.
- `scimax task deadline <id> <date>` moves a task's deadline and, as `C-c C-d`
  does in the editor, the unfinished tasks that wait on it (directly or
  through others, across files) by the same days, keeping times, repeaters
  and warnings. Without `--shift`, `--shift-only a,b` or `--no-shift` it lists
  what would move and writes nothing. `scimax task show` now also lists the
  tasks further downstream.
- *Modus Operandi* (light) and *Modus Vivendi* (dark) colour themes, after
  Protesilaos Stavrou's Modus themes for Emacs (contributed by uliw, #115).
- *Scimax: Team View (Workload)* (`scimax.team.view`): each person's planned
  hours, week by week, against their `:CAPACITY:`, across every project, with
  time away from "Away" subheadings. Click a person for their tasks by
  project, or a cell for the tasks behind that week.
- `scimax.team.defaultCapacity` sets the capacity of a person without
  `:CAPACITY:`.
- *Scimax: Contacts* filters as you type: `+tag` and `-tag` keep or drop
  contacts by tag (own or inherited), and other words are matched against the
  name, email, tags, properties and the notes under the contact's heading. A
  match found only in the notes shows the matching line.
- In *Search Crucible* and *Search All Crucibles*, `M-o` opens the crucible
  graph filtered to the results, one graph per crucible with results
  (`scimax.crucible.searchResultsGraph`).
- Right-clicking a node in the crucible graph opens a menu: for a concept
  tag, open its concept article or any article carrying the tag, or filter
  by it; for an article or source, open it; for any node, centre there.
- *Scimax: Show Crucible Graph* (`scimax.crucible.graph`): an interactive SVG
  of a crucible's knowledge graph (`crucible graph --json`), centred on the
  open article and following you between articles; click a node to open it.
  Filter it by a `crucible search` query, concept tags and article types.
- *Scimax: Ingest File into Crucible* (`scimax.crucible.ingest`): run
  `crucible ingest` on the active file, or one right-clicked in the Explorer or
  on an editor tab, with an optional DOI for PDF, Markdown and HTML files.
- *Scimax: Distill Crucible Source with Claude Code* (`scimax.crucible.distill`):
  pick an undigested source and open a Claude Code chat prefilled with a prompt
  to plan, then write, its wiki articles.
- *Scimax: Ask Crucible with Claude Code* (`scimax.crucible.ask`): type a
  question and open a Claude Code chat that answers it from the crucible's
  articles, with links and cite keys.

### Changed

- Repeated `#+MARP_STYLE:` lines add up in order instead of the last winning.
- `C-x C-f` shows a *[Create new file]* row whenever no file matches the name
  exactly, so a new name that only resembles existing files no longer opens
  one of them on Enter.
- Notebooks and projects share one registry: a notebook is a known project
  (the projectile list) with an optional `.scimax/config.json`. The separate
  *Notebooks* view is gone; each row of the *Projects* view expands into the
  notebook sections (recent files, drawings, collaborators, info) and has the
  notebook commands in its menu. Projects from the old `notebooks.json` are
  added to the project list once.
- Agent skills brought up to date: *scimax-projects* drops the stale
  "ids resolve within one file" and "no cycle detection" limitations, reports
  `scimax task` warnings, and covers `:CAPACITY:`, time away and the team
  view; *scimax-excalidraw* describes scimax's own drawing editor (no
  Excalidraw extension needed), New Drawing, status badges and `nb:` links;
  *scimax* says when to use crucible's own skill, which crucible views
  scimax has in VS Code, and to run `crucible sync` after editing articles.
- *scimax-presentations* skill: the current slideshow keys (annotate, erasers,
  timer, countdowns, blank, zoom, go to, in-place editing, captions,
  recording), data files and `python-files:`, `display()`, `input()`,
  offline Python, video, sound and YouTube, and the org-to-Marp keywords and
  properties.
- Org colours follow the colour theme. Scimax no longer sets default
  `editor.semanticTokenColorCustomizations` and `editor.tokenColorCustomizations`,
  which act like user settings and overrode every theme (its dark per-level
  heading colours were hard to read on dark themes). Headings, tags,
  timestamps and hashtags now take the theme's colours.
- TODO keywords stay red, done keywords green, citations sea green, links
  blue, cross-references maroon and labels purple on any theme, drawn in new
  theme colours (`scimax.todoForeground`, `scimax.doneForeground`,
  `scimax.citationForeground`, `scimax.linkForeground`, `scimax.refForeground`,
  `scimax.labelForeground`) with light, dark and high-contrast defaults that a
  theme or `workbench.colorCustomizations` can change.
  `scimax.highlighting.keywordColors` turns them off.
- Plain `ref:`/`label:` links and `#+NAME:` names are now semantic tokens
  (`orgRef`, `orgLabel`), and a URL no longer includes a full stop or comma
  that ends the sentence.

- `scimax task` reads tasks with the editor's project parser, and covers every
  indexed project by default (`--local` for the current folder, `--file` for
  one file). `task who` is now the team's workload across projects. Inherited
  `:ASSIGNEE:` and `@name` tags count, a task with several assignees counts for
  each of them (its effort split), and `90m` and `0:30` efforts are no longer
  zero. Dependencies in other files are followed, and a duplicated `:ID:` is
  reported.
- `scimax task` warns about dependency cycles in the tasks it covers.
- `scimax db scan` and `scimax db sync` list the files they did not index
  and why (a size or line limit, with the setting to raise, a binary file, or
  a failure). Before, a file over `scimax.db.maxFileLines` was skipped
  silently and still counted as indexed.
- Added `examples/project-portfolio`, a generated team portfolio for
  stress-testing project management (`scripts/gen-stress-portfolio.cjs`).

### Fixed

- `#+OPTIONS: \n:t` was ignored by every export backend.
- An explicit `\\` line break in LaTeX export no longer also starts a new
  paragraph.
- Descriptive lists (`- term :: text`) export as description lists instead of
  bullets with a literal `::`.
- `C-s` search finds lines containing all the terms in any position, and
  highlights the current line and the matches.
- `C-x C-f`: clicking a row selects it, so Enter and `M-o` act on that row.
- *Open External Terminal Here* and *Reveal in File Manager* (`F12 a b`,
  `F12 a f`) work when the active tab is not a text editor.
- Theme rules for org timestamps, block delimiters (`#+BEGIN_...`/`#+END_...`),
  drawers, tags and verbatim text named scopes the org grammar never
  produces, so in plain TextMate highlighting those kept generic colours. The
  level-1 heading rule also matched every heading title, so with semantic
  highlighting off all levels took level 1's colour. Fixed in Leuven, Modus
  Operandi and Modus Vivendi, and a test now checks every theme's org scopes
  against the grammar.
- Modus Vivendi's dim text (comments, line numbers) reaches 4.5:1 contrast on
  its background, and Modus Operandi's status bar text is readable while
  debugging.
- *Insert cross-reference* (`C-u C-c ]`, `scimax.ref.insertRef`) was slow
  in a large workspace: it opened up to 100 workspace files as documents to
  look for labels. It now offers the labels of the current document and the
  files it includes (`#+INCLUDE:`, `\input`, `\include`), read directly, as
  org-ref does; a ref link can only point inside its own document.
- Dependency diagnostics wait a moment before checking a newly opened file, so
  a command that opens many files no longer runs a workspace-wide cycle check
  for each one.
- The Leuven theme's heading levels are told apart as in Emacs Leuven: level 1
  to 3 heading lines get Emacs Leuven's background tints (`#F0F0F0`,
  `#E5F4FB`, `#EFFFEF`), levels 4 to 6 none, and level 6 is italic. Before,
  levels 1 to 3 differed from body text only by being bold.
- Gantt SVG, PNG and PDF exports no longer draw two month labels over each
  other when a chart starts at the end of a month.

### Security

- Updated `ws` (GHSA-37g9-w4hg-h9qr, high) and `minimatch`
  (GHSA-3924-r96c-gp9w, low).

## [0.17.0] - 2026-11-21

### Added

- *Scimax: New Drawing* (`scimax.excalidraw.newDrawing`): create an
  `.excalidraw.svg` (named after the heading at the cursor, in `diagrams/`),
  link it at the cursor of an org or Markdown file, and open the canvas beside
  the note.
- Right-clicking the Excalidraw canvas offers *Link to note…* (on a shape) and
  *Add linked box…* at the top of Excalidraw's own menu.

### Fixed

- Excalidraw *Link to note* (`C-c C-l`) missed headings in large projects: it
  scanned the first 3,000 org files in path order, so in a journal it showed
  years-old days and never today's. It now lists the notes that link to the
  drawing first, then open org files, then the project newest first.

## [0.16.0] - 2026-11-21

### Added

- **Excalidraw diagrams that link into your notes** - Scimax now has its own Excalidraw editor for `.excalidraw`, `.excalidraw.json` and `.excalidraw.svg` files. *Link to note* (`C-c C-l`) and *Linked box* (`C-c C-b`) tie a shape to a heading, notebook, file or any org link; clicking the shape opens the heading beside the drawing. Linked shapes show the heading's TODO state and priority and a hover preview. Drawings are indexed (`scimax.db.indexDrawings`): their text is searchable, linked headings list them as back-links, and the link graph shows them (and now follows `id:` links). The org preview and HTML export inline drawings as SVG with clickable shapes, and links in an exported `.excalidraw.svg` work from a browser too. `scimax excalidraw build/render/check/links/json` builds drawings from a compact spec and checks their links.
- **Notebooks sidebar view** - recent files, collaborators and notebook info, with context-menu actions, a *Notebook Map* drawing, and a Drawings section. *Run Notebook Command* runs a notebook's `customCommands` as a VS Code task (not in untrusted workspaces), and *Insert Notebook Link* is in the command palette.
- **Undo in the agenda view** - `Cmd+Z` / `Ctrl+Z` (or `C-/`) undoes the last action taken from the view, such as marking an item DONE, and `Cmd+Shift+Z` redoes it. It asks before overwriting edits made since.
- **Actions menu in heading search (`C-c d h`)** - `M-o` on a candidate opens a single-key menu: open in the other window or a new frame, insert or copy an id or file link, cycle TODO, schedule, deadline, clock in, set tags, or add it as a dependency of the heading at point.
- **SVG and drawing links open as previews** - `RET`, `C-c C-o` or a click on a link to an image (SVG included) opens VS Code's image preview, and a drawing link opens the drawing editor, instead of the file's text. `Cmd+Shift+V` / `Ctrl+Shift+V` switches between an SVG or drawing's text and its preview.
- **`scimax` command-line launcher that survives updates (#97)** - *Scimax: Install Command-Line Tool* writes a small `scimax` launcher to a folder on your PATH (`~/.local/bin` by default). It always runs the newest installed extension, so updates no longer break the CLI. A stale `npm link` gets a one-time notice offering the launcher.
- **`#+MARP_CSS: file.css` (#97)** - inlines a CSS file into the exported Marp deck's style, so the deck stays self-contained.
- **Marp Python cells can read data files (#77)** - a presenter deck carries the files its cells name (and those listed under the new `python-files:` front-matter key), so `pd.read_csv("data.csv")` works in the browser. `display()` works as in Jupyter: DataFrames show as tables and matplotlib figures as images.
- **Warning when another extension's chord blocks a scimax key** - e.g. Magit's `alt+x g` chords stop scimax's `M-x`. Scimax offers the `keybindings.json` entries that fix it; the check is also *Scimax: Check Keybinding Conflicts*.
- **Fast TODO state selection** - `#+TODO: INVITED(i) AGREED(a) | DECLINED(d)` keys now work as in org-mode. When a file declares keys, the `t` speed key opens a picker that takes a single keystroke (SPC removes the keyword). `T` and `Scimax: Set TODO State` always open the picker. The command also accepts a state name for keybindings.

### Changed

- **Emailed headings are marked done automatically** - `scimax.emailHeading.markDone` now defaults to `always`: the heading gets its done state and CLOSED stamp as soon as the compose window opens. Set it to `ask` for the old *Mark Done* button.
- **Bundled agent skills say to use the scimax CLI, never Emacs** - for example `scimax table align` instead of `org-table-align`.

### Fixed

- **`STATE(k)` suffixes were read as part of the keyword** - `TODO(t)` became the literal keyword `TODO(t)`, so headings like `* TODO task` were not recognised. Keys and logging specs (`(w@/!)`) are now stripped.
- **TODO cycling stays within a keyword's own sequence** - with several `#+TODO` lines, cycling ran through every state of every line. Now it follows the current keyword's line and returns to no keyword after the last state, as in org-mode.
- **Enter at the start of a heading** pushed it off column 0, so it stopped being a heading. It now moves the heading down a line.
- **Selecting text to delete it no longer replaces the clipboard** - deleting or typing over a just auto-copied selection restores the previous clipboard (`scimax.autoCopy.undoOnDelete`, default on).

## [0.15.4] - 2026-11-14

### Fixed

- **Extension failed to activate in 0.15.3** - the VSIX left out `@isaacs/nonrecursive-glob-match`, a new dependency of `minimatch` 11, so loading stopped with "Cannot find module" and every Scimax command reported "command not found". The package is now included.

## [0.15.3] - 2026-11-14

### Security

- **No remaining audit findings in the packaged extension (#93)** - `minimatch` moves to 11.0.8 for a denial-of-service advisory (GHSA-g3hv-75wg-m249), and an npm override moves `katex` under `@marp-team/marp-core` 4 to 0.18 for a prototype-pollution advisory (GHSA-238p-pmpm-9mq7). `npm audit --omit=dev` now reports 0 vulnerabilities. The marp-core 5 update is tracked in #94.

### Changed

- **Requires VS Code 1.90 or later** (was 1.85) - minimatch 11 needs Node 20, and 1.90 is the first VS Code release that runs it. The CLI also needs Node 20 or later.

### Fixed

- **Webview tab icons on VS Code before 1.108** - the database, agenda, project and search views set a codicon tab icon, an API added in VS Code 1.108. They now set it only on 1.108 and later, and keep the default icon on older versions.

## [0.15.2] - 2026-11-12

### Security

- **Updated dependencies with known vulnerabilities (#93)** - `npm audit fix` updates `handlebars` (custom export templates), `ws` (database client), `markdown-it`, `@xmldom/xmldom` and `source-map-js` (slides and math), and many build and test tools. The packaged extension now has no critical or high findings. Three remain: `minimatch` 9 (moderate; the fix needs Node 20, newer than VS Code 1.85 runs, and the patterns come from your own settings) and `katex` via `@marp-team/marp-core` 4 (low; the fix needs marp-core 5).
- **Dropped the `uuid` package** - Jupyter message and kernel IDs now use Node's built-in `crypto.randomUUID()`.

## [0.15.1] - 2026-11-10

### Fixed

- **The database failed to start on Windows and macOS when installed from the Marketplace (#91)** - The published package was built on Linux, so it had only libsql's Linux binary, and the database failed with `Cannot find module '@libsql/win32-x64-msvc'` (or `darwin-arm64`, `darwin-x64`). The package now includes libsql's binaries for Windows x64, macOS (Apple silicon and Intel) and Linux (x64, arm64, arm), and the build fails if any is missing (`scripts/libsql-binaries.js`).
- **A database that cannot start no longer retries on every use** - Every feature that touched the database tried to start it again and logged another error, so the error count climbed into the hundreds. A missing or unloadable native module now gives one warning and turns the database features off; other start-up failures are retried at most every 30 seconds.

## [0.15.0] - 2026-11-10

### Added

- **Dired refreshes when it gets the focus** - Switching back to the dired tab, or back to VS Code with dired active, reloads the listing (keeping marks and the cursor), so files changed in a terminal, Finder or git show up without `g`. Turn off with `scimax.dired.autoRefresh`.
- **`C-x v ?` opens the Version Control menu** - Like `C-x v m`: forgot a `C-x v` key? Press `?` and pick it from the menu.
- **`q` closes the history view** - The diff, multi-file diff, or patch that `C-x v l` opens closes with `q`, as in Emacs's log view (`scimax.vc.logViewQuit`). Elsewhere `q` types normally.
- **Open a link in the other window (`C-u C-c C-o`)** - `scimax.org.openLinkOtherWindow` opens the link at point in the editor group beside the current one (making one to the right if needed), like Emacs `find-file-other-window`, so an outline or demo script stays in view. Right-click a link in org or Markdown for *Open Link at Point* and *Open Link at Point in Other Window*.
- **Present Marp slides in an app window** - With `window: app` in a deck's front matter, or `scimax.marp.presentWindow` set to `app` (the default is `tab`), Present opens the slideshow in a Chrome, Edge, Chromium or Brave app window: no tabs, address bar or toolbar, so the slides fill a window you can size, move and share. `scimax.marp.appBrowser` picks the browser; with none found, Present opens your default browser as before.
- **Contacts (`C-c S-c`)** - `Scimax: Contacts` (`scimax.contacts`, also `c` in the main menu) fuzzy-picks from every indexed heading with an `:EMAIL:` property or a `:person:` tag, like scimax-contacts in Emacs. Check several contacts to act on them together: insert their addresses or `Name <address>`, email them, insert `id:` links (Markdown: `mailto:` links) or copy any of these. For one contact you can also go to its heading, add a dated note at the end of its entry, insert or copy any property, or open its address in Google Maps. *New contact…* runs `Scimax: New Person`.
- **One setting for where email opens** - New settings `scimax.mail.client` (`gmail`, the default, or `mailto` for the system mail client) and `scimax.mail.gmailAccount`. They apply to Contacts, `mailto:` links in org and Markdown files, the person hover, Pick Entity's *Email* and Email Heading. New command `Scimax: Compose Email` (`scimax.mail.compose`). `scimax.emailHeading.client` and `.gmailAccount` are deprecated but still read when the new settings are not set.
- **Version control on several files at once** - The `C-x v` commands now act on a fileset: the marked files in dired (or the file at point), or the files and folders selected in the Explorer. `C-x v v` works like Emacs `vc-next-action` on a fileset: all untracked files are registered, all edited files are committed in one `*vc-log*` buffer (`git commit -- files`, so other staged files stay staged; a staged rename is committed whole), all resolved conflicts are marked resolved, and files in different states are refused with a list of the files in each state. `C-x v =` opens one multi-file diff editor, `C-x v l` picks a commit touching any of the files and shows what it changed in a multi-file diff, `C-x v u` reverts them all after one confirmation, and `C-x v i` offers a `.gitignore` pattern for each. New command `scimax.vc.stage` stages the files, or unstages them when they are already staged; the VC menu's Stage (`C-x v m s`) uses it.
- **Git status in dired** - Inside a git repository dired shows a status column (`edited`, `edited, staged`, `untracked`, `ignored`, `conflict`, ...; a directory shows the strongest state below it). `* e`, `* ?` and `* c` mark edited, untracked and conflicted files, and `M` marks every file in the same state as the one at point. The listing refreshes after each `C-x v` command and keeps its marks. `M-o` lists the VC commands. New setting `scimax.dired.showGitStatus` (default on).
- **`C-x v d` lists the repository's changed files (vc-dir)** - Instead of opening the Source Control view, `C-x v d` opens a dired buffer listing every changed file in the repository with its status, and the branch, upstream and push/pull counts in the status bar. Mark files with the dired keys, then `v` (next action), `=` (diff), `l` (log), `s` (stage/unstage), `G` (ignore), `P` (push), `+` (pull); `^` goes to dired at the repository root. Also on the VC menu as `D` and in the right-click Version Control submenu, which now appears on folders too.
- **Multimedia example deck** - `examples/marp-present/multimedia.md` shows a movie with a poster, a start time, a background movie, sound, a YouTube video, an Excalidraw whiteboard, a Google Doc, a PhET simulation, a 3D molecule, Desmos, a map and an inline SVG animation, with a new *Video, Sound and Web Pages* section in the Marp docs.
- **smerge mode for merge conflicts** - In a file that git lists as conflicted, single keys at the start of a marker line (`<<<<<<<`, `=======`, `>>>>>>>`) resolve them, like Emacs smerge-mode: `n`/`p` next/previous conflict, `m`/`t`/`b` keep mine/theirs/both (then go to the next one), `B` keep the base (diff3), `M`/`T` keep mine/theirs everywhere, `RET` keep the side of the marker, `=` compare the sides, `e` the 3-way merge editor and `?` the Conflicts menu. The same keys work after `C-c ^` anywhere in the file. The status bar shows `smerge 2/5`. When the last conflict is gone, scimax offers to mark the file resolved (`git add`). The Conflicts menu is `C-x v m m`, and `C-x v v` on a conflicted file offers *Go to First Conflict*. New `scimax.smerge.*` commands.
- **Files menu (`F12 f`)** - A new hydra for files, like the file hydra in Emacs scimax: find file (`f`), find in workspace (`w`), recent files (`r`), Dired here (`d`), reveal in Finder (`o`), external terminal here (`t`), open in the default app (`e`), copy the path (`c`/`C`), insert a file (`i`), rename or move the file (`R`) and move it to the trash (`D`). New commands `scimax.file.openInDefaultApp`, `scimax.file.rename` and `scimax.file.delete`.
- **Export org to Marp slides** - `C-c C-e m s` exports an org file to a Marp deck (`m S` also opens it, `m p` also presents it). Headings become slides, step-by-step sections and list items, with `#+MARP_*` keywords, `:MARP_*:` slide properties, `#+ATTR_MARP:` image options, speaker notes, hidden slides, countdowns, live Python cells and citations. New `scimax.export.marp.*` settings. Thanks to uliw, who suggested this and contributed the ox-marp specification and examples in [#77](https://github.com/jkitchin/scimax_vscode/issues/77).
- **`E` speed key emails a heading** - At the start of an org headline, `E` runs `Scimax: Email Heading`.
- **Email Heading records a Gmail link and can mark the heading done** - After `Scimax: Email Heading` opens the compose window, the heading gets a `SENT_ON` timestamp and, for Gmail, an `EMAIL_LINK` property: a Gmail search for the heading's ID that opens the sent email and its replies later. A *Mark Done* button then sets the heading to the file's first done state with a `CLOSED` timestamp. New settings `scimax.emailHeading.recordSent` (default on) and `scimax.emailHeading.markDone` (`ask`, `always` or `never`; default `ask`).

### Fixed

- `C-x v v` on an unchanged file during a merge (for example, one whose resolution kept your version) now opens the log buffer to conclude the merge, instead of offering to sync the diverged branch.
- Merge conflicts resolved by hand can be marked resolved: saving a conflicted file with no markers left offers *Mark Resolved*, and until it is marked the status bar shows a *Mark Resolved* button (also `r` in the Conflicts menu, or `C-x v v`). New command `scimax.smerge.markResolved`.
- `C-x v l`: picking the commit that added the file no longer fails (it shows the whole file as added), and commits from before a rename show the file under its old name.
- The `*vc-log*` buffer no longer shows VS Code's git *Commit* button, which asked to save the buffer as a file; its own check mark and X in the editor title commit and cancel like `C-c C-c` and `C-c C-k`.
- Speed commands no longer fire on `* lines` inside an org `#+begin_…`/`#+end_…` block, so you can type the `,` that escapes them.
- `C-x v v` on an up-to-date file whose branch is not on a remote offers *Publish* (VS Code's Publish Branch: set the upstream, or create a private or public GitHub repository when there is no remote) instead of a push that has nowhere to go.
- VC filesets on Windows: the repository root from git (`C:/x`) is now spelled with backslashes like the file paths around it, so vc-dir and fileset status match their repository.
- Marp decks: `bibliography:` is completed and explained on hover like the other front matter directives. Org → Marp export settings (`scimax.export.marp.*`), `scimax.marp.cliPath` and the mail client settings are read for the file at hand, so folder settings in a multi-root workspace apply.
- Dired `f` (find file) shows a newly created file in the listing with point on it, creates missing folders for a name like `notes/today.org`, and reports an error instead of failing silently.
- Renaming, moving or deleting files or folders in dired, with F12 f, or in the Explorer no longer leaves stale entries in the database and the Search view: old paths (and every file under a folder) are dropped, moved files are re-indexed at their new paths, and the Search view refreshes.
- The database notices files created, changed or deleted on disk in indexed folders outside the workspace (journal, `scimax.db.include`, projects), and starts watching new file types when `scimax.db.fileExtensions` changes, without a reload.
- Present from an org file (`C-c C-e m p`) starts at the slide under the cursor instead of slide 1, and presents the new export even when the `.md` deck is open in an editor: it waits for the editor to reload, and refuses rather than saving unsaved edits over the export.
- Org → Marp: a bare link to a movie or sound file now becomes a `<video>` or `<audio>` player, and a bare YouTube link becomes an embedded player that keeps its `t=` start time. Before, these exported as plain links. A `[[marp:other.md::5][Talk]]` link now links to the other deck instead of dropping its target.
- The people list (Assign Task, assignee filters, `:ASSIGNEE:` completion) no longer includes subheadings that only inherit `:person:` from a parent, such as notes filed under a person.
- Email addresses: a quoted name with a comma (`"Ramirez, Ana" <ana@x.org>`) is no longer split into two addresses. This applies to Email Heading's To/Cc/Bcc, to the mailto URL it builds, and to mailto links opened through the mail client. `[[mailto:…][Name]]` and `[[id:…][Name]]` links in `:TO:`/`:CC:`/`:BCC:` now become `Name <address>` instead of being sent literally. Id links use the linked heading's `:EMAIL:`.
- *Email Heading* now declines outside org files; in Markdown it used to treat a `* item` bullet as a heading. *Contacts → Insert link* into an org file no longer tries to add an `:ID:` to a contact kept in a Markdown file. It inserts a `mailto:` link, or else a `file:` link. The docs now say that Markdown contacts have no email address.
- `:noweb yes` (and `eval`, `no-export`, `strip-export`, `strip-tangle`) now expands `<<name>>` references when a block runs with C-c C-c or through `#+CALL:`. Before, only tangling expanded them, so the shell or interpreter got the literal `<<name>>`. With `:cache yes`, the cache key now covers the expanded code.
- Shift+Up/Down priority cycling now finds the TODO keyword from the document's own workflow (`#+TODO:`, `scimax.todoStates`), so `* WIP [#A] x` keeps the cookie after `WIP`. It also works on Markdown `#` headings. In org files, Shift+Up/Down on a `# comment` line are no longer swallowed as if the line were a heading.
- **`F12 f R`/`D` ignored dired marks, and deleting a folder left its files open** - In dired, the Files menu's rename and delete acted only on the entry at point; they now run dired's own `R` and `D` on the marked entries. Deleting a folder (from the menu or dired's `D`) closes the tabs of files inside it, and asks to save their unsaved changes first instead of leaving editors on deleted files. Dired's `D` confirmation also counted marked files while deleting only the flagged ones; both now use the same set.
- **`C-x C-f`, `C-x 5 f`, `C-c p .` and `C-x v t` ignored a focused dired buffer** - Find file started in the workspace root, `C-c p .` said the editor was not a file, and `C-x v t` did not open the listed directory's repository. They now use the directory dired shows; `C-c p .` switches to its project and reopens the same dired listing.
- **`scimax marp build` differed from the extension's exports** - `--plain` and `--pdf` builds had no citations (only presenter decks used a Scimax engine, and not the citation one), `--open` ignored a deck's `window: app` and `scimax.marp.presentWindow`, and `scimax.marp.themes`, `browserPath` and `appBrowser` were not read. The CLI now uses the same engine for every format and reads these settings from the user and workspace settings files.
- **mailto links followed through the link registry skipped `scimax.mail.client`** - The registered `mailto` follow handler (used by link following that goes through the adapter registry) opened the system mail app directly. It now composes in the configured client, like the other mailto paths.
- **mailto links in Markdown ignored `scimax.mail.client`** - Ctrl+click on a `mailto:` link in a Markdown or Quarto file, and a click in the Markdown preview, went to the system mail app even with the default Gmail client. Markdown `mailto:` links (and bare `mailto:` URLs) now compose through the configured client in the editor, and with Gmail the preview links open the Gmail compose window.
- **Movie and YouTube fixes only worked in presenter decks, and autoplay played twice in the presenter view** - Pausing media on leaving a slide, autoplay only on its slide, and the YouTube thumbnail in decks opened from a file (Error 153) were part of the presenter tools, so a plain deck (Present, Export HTML, `scimax marp build`) still played hidden movies. They are now a separate script every deck gets. Marp's presenter view plays an autoplay movie muted, and the next-slide preview no longer plays it, so its sound is heard once.
- **`+` in mailto links became a space** - Following `mailto:me+tag@x.org` (or a subject with `+`) composed to `me tag@x.org`. In a mailto URL `+` is a literal plus (RFC 6068); only `%20` is a space.
- **HTML export dropped image captions and showed raw markup in other captions** - An image with `#+CAPTION` or `#+NAME` exported as a bare `<img>`, losing both; it is now a `<figure>` with that `id` and a `<figcaption>`. Table and source block captions printed their markup literally (`=x.csv=`, `*bold*`, links, citations); they are now rendered.
- **Tangling and `#+CALL` missed indented blocks and lost `#+` lines** - The block reader behind tangling, noweb and `#+CALL` only saw `#+BEGIN_SRC` at the start of a line, so blocks inside a list were not tangled or callable, and it took a `#+TITLE:` or `#+NAME:` line inside a block for a keyword and left it out of the code. Indented blocks are now found (with their indentation removed, as org does), and inside a block only `#+END_SRC` ends it.
- **`=verbatim=` and `~code~` were swapped in titles, captions and table cells** - The inline-object parser behind headings, `#+TITLE`/`#+AUTHOR`, captions and table cells read `=x=` as code and `~x~` as verbatim (org has them the other way round), so a LaTeX or Beamer title with `=x_y=` got `\verb`, which breaks inside `\title`, and AST round-trips wrote the markers swapped. Both now follow org.
- **`scimax db ignore` removed the comments from settings.json** - It rewrote the whole file from parsed JSON, dropping every `//` and `/* */` comment and reformatting it. It now changes only the text of `scimax.db.exclude` (adding it at the end when missing).
- **Dired lost wdired edits, marks and single renames** - A `C-x v` command or a File menu rename/delete reloaded dired and threw away names being edited in wdired (`C-x C-q`); the reload now waits until wdired ends. Sorting (`s`) cleared every mark; marks and point are now kept. `R` on one file silently did nothing for a name with `/` while saying "Renamed", and in vc-dir renamed relative to the repository root; it now renames relative to the file's folder (`archive/a.org` and `../a.org` move it), creates missing folders, reports errors and keeps point on the file.
- **File menu commands did nothing in dired** - Dired is not a text editor, so *Finder / File Manager* (`F12 a f`, `F12 f o`), *Open in default app* (`F12 f e`), *Copy path* (`F12 f c`, `C`), *Rename* (`F12 f R`) and *Delete* (`F12 f D`) found no file there, and *Dired here* (`F12 f d`, `F12 a d`) jumped to the workspace root. In dired they now act on the entry at point (folders included for rename and delete, and the listing reloads), and *Dired here* stays put. New commands `scimax.revealInFileManager`, `scimax.file.copyPath` and `scimax.file.copyRelativePath`.
- **`Esc` did not dismiss inline suggestions** - In org, Markdown and Quarto files (and anywhere with a selection) `Esc` began scimax's `Esc a`, `Esc b`, `Esc -` and `Esc Esc` sequences, so VS Code waited for a second key instead of dismissing an inline or next-edit suggestion (Copilot) or the completion list, which then had to be rejected with the mouse. Those sequences now stand aside while a suggestion is showing.
- **Movies and YouTube kept playing after leaving the slide** - Marp only hides the other slides, so a `<video>`, `<audio>` or embedded YouTube player went on playing (and was heard) after you moved on. In a presenter deck, leaving a slide now pauses its movies and sound and its YouTube and Vimeo players, and an `autoplay` movie or sound plays only while its slide is shown, instead of from when the deck opens.
- **YouTube showed "Error 153" in the slideshow** - YouTube now refuses to play an embed in a page with no web address, and Present and `deck.html` open the deck from a file. In a presenter deck opened from a file, a YouTube frame now shows the video's thumbnail and a play button that opens it on YouTube in a new window, at the embed's `start=` time.
- **`mailto:` links opened Apple Mail** - Following a `mailto:` link (Ctrl+click, `C-c C-o`, the org preview, the email link in a person hover) and Pick Entity's *Email* handed the link to the system mail client. They now open in Gmail by default, following `scimax.mail.client`.
- **Inline code after `~=~` was not exported** - In HTML, Markdown, Marp, LaTeX and the other exports, a line such as ``press ~=~ to diff, =u= to unmark`` kept `=u=` as literal text: the `=` inside `~=~` started a code span running to the end of `=u=`, which was then dropped as overlapping and took `=u=` with it. Code and verbatim spans are now found together, left to right.
- **Dired `% m` no longer also marks the file at point** - The key after a dired prefix (`%`, `C-x`) was handled twice: by the prefix and again as a plain key, so `% m` marked the current file as well as asking for a regex, and `C-x v u` from dired also unmarked it.
- **`Shift+Right`/`Shift+Left` on Markdown TODO headings skipped CLOSED and repeaters** - In Markdown, shift-arrow cycling on a `## TODO` heading used its own TODO/DONE-only cycle: it added no `CLOSED` timestamp, a repeating `SCHEDULED`/`DEADLINE` (`+1w`) did not move on, `#+TODO:` keywords and `[TODO]` were ignored, and dependency checks and `[n/m]` cookies were skipped. It now works as in org and as `C-c C-t` does.
- **Movies keep their start time in `deck.html`** - Saving a slideshow as one `deck.html` (`s`, or the `h` export) replaced `<video src="talk.mp4#t=95">` with the movie data and dropped `#t=95`, so the movie started at the beginning. The media fragment is now kept.
- **Movies were stored several times in `deck.html`** - Each `<video>` or `<audio>` got its own base64 copy of the file, and the page's copy of itself (which `s` uses to save it again) held them all once more, so a 13 MB movie used on two slides made an 80 MB file. Each movie or sound file is now stored once at the end of the page and played from there, and the copy of the page leaves them out.
- **Comma escapes in blocks were exported** ([#88](https://github.com/jkitchin/scimax_vscode/issues/88)) - Org writes `,* text` and `,#+text` inside src, example and export blocks so the lines don't read as a heading or keyword, and the comma is not part of the contents. Every export backend kept it. Export, running a block and tangling now drop one escaping comma, as Emacs does (`,,*` stands for `,*`); the file keeps it, and Markdown code blocks run as written. Results written into src, example and export blocks (`:wrap src org`, `:wrap example`, `:results html`/`latex`) now get the comma added to lines starting with `*` or `#+`, so output cannot end the block. `:wrap src python` now closes with `#+END_SRC`.
- **`C-x v =` showed no diff** - It handed the file to the Git extension's `git.openChange`, which does nothing when that extension does not list the file as changed: a clean file, or a repository it has only just opened and not yet scanned. Nothing was shown, not even a message. `C-x v =` now saves the file and opens HEAD and the working file in the diff editor itself (a patch for added or deleted files), and says when there are no changes or the file is untracked or ignored.

## [0.14.0] - 2026-11-07

### Fixed

- **Ink and notes on slides that are not 16:9** - The presenter tools saved and printed ink on a fixed 1280 x 720 canvas stretched over the slide, so on a 4:3 slide or a poster (a theme `@size` such as 33 x 48 in) printed pen strokes were skewed, printed sticky notes landed small in the top-left corner, and on-screen notes were sized by the slide's height, so on a tall page they were huge. Ink now uses each slide's own size, and notes are sized as on a landscape slide of the same width. 16:9 and 4:3 decks look as before.
- **`scimax marp build` ignored the deck's `.marprc` themes** - The HTML build passed Scimax's bundled themes with `--theme-set`, which replaces a `.marprc`'s `themeSet` in Marp CLI, so a deck whose theme was set there was built with the default 1280 x 720 slide; the `--pdf` build had the opposite problem and could not find `theme: scimax`. Both now get the bundled themes and the `.marprc` ones, as the VS Code preview and Present already did.
- **Project switcher (`C-c p p`) order was stale in older windows** - Each window read the project list once at startup, so projects opened in another window did not move to the top. The switcher now re-reads the list each time it opens, most recently opened first.
- **CLI ignored settings with glob patterns** - The CLI read `settings.json` with a regex that took `/**` and `**/` inside glob patterns for comments, so parsing failed and it silently used the defaults (and `scimax db ignore` could write back a truncated file). It now uses a string-aware JSONC parser.
- **CLI agenda excludes** - `scimax.agenda.exclude` now applies to the CLI's today, week, overdue and todos views, not only custom views.
- **Negative CLI arguments** - `--date -1d` and `--date=-1d` were read as flags; they are now values.
- **Errors from live Python cells could vanish** - A traceback could be squeezed to nothing when a slide's CSS made the editor taller. The output now keeps up to 45% of the cell, the error message shows in red in the cell's bar, and tracebacks show the failing lines, as Jupyter does (#77).
- **Slide keys after code cells** - In a Marp slideshow, Shift+Enter and the Run button run a Python cell and leave the editor, so the arrow keys change slides (Ctrl/Cmd+Enter runs and keeps editing); PageUp/PageDown from a clicker always change slides.
- **Slideshow keys while editing or annotating** - After `a`, keys such as `x`, `g`, `b`/`w`, `e`, `l`, `+`/`-`, `v` and Marp's `f`, `p` and `o` did nothing; `r`, `R` and `n` were swallowed too. The editor now keeps only the keys it uses, and Esc first closes a zoom, blank screen, zoom picker or typed slide number. `c` and `C` say what they cleared.
- **No spotlight while `x` picks a box to zoom.**
- **`p` and `f`, not `P` and `F`** - The demo deck and docs said to press `P` (presenter view) and `F` (full screen), which do nothing; Marp listens for lowercase keys.
- **Changing a SCHEDULED or DEADLINE date dropped its time, repeater and warning period.** They are now kept, and `C-c C-d` / `C-c C-s` open the calendar on the heading's current date.

### Added

- **A poster example** - `examples/scimax-poster` is a 34 x 46 in poster about Scimax, made as a one-slide Marp deck with a custom theme size (`@size poster 3264px 4416px`); `make` builds the HTML and a full-size PDF.
- **Posters in the presentations skill** - The `scimax-presentations` agent skill now covers making a poster as a one-slide Marp deck: theme `@size` for common poster sizes, registering the theme in `.marprc.yml`, type sizes, the column layout, the build and a fit check.
- **Narrow to subtree and widen (speed keys `N` and `S`)** - `scimax.speed.narrowToSubtree` folds everything outside the current subtree and its parent headings, leaving the cursor where it is; `scimax.speed.widen` unfolds everything. This narrows by folding, so search and edits still reach the hidden text.
- **Index on save** - Saving an org or Markdown file indexes it wherever it is. A file changing on disk is re-indexed only if it is in the indexed folders or already in the database; before, the watcher indexed any file that changed in an open folder (git pulls, builds, agents). A file listed by exact path in `scimax.db.include` beats an excluded folder. New commands: *Always Index File* / *Always Index Current File* and *Remove Files Outside Indexed Folders...*; *Don't Index File* also takes the file out of `scimax.db.include`.
- **`scimax.db.fileExtensions`** (default `["org", "md"]`) decides which file types are indexed, by the extension and the CLI alike (the CLI scanned only `.org` before). `.markdown` is no longer indexed by default. The home directory and its ancestors are never registered as projects or used as indexing roots.
- **Run Markdown code blocks like notebook cells** - A Markdown file's blocks share one session, and a Python block shows its printed output and then the value of its last line. Org header arguments on the fence (```` ```python :session none ````) or a `#+PROPERTY: header-args` line override the defaults. Run / Clear CodeLens on runnable blocks (`scimax.babel.markdownCodeLens`). In a Marp deck, `C-c C-c` on a plain Python block runs it in the deck's Python panel.
- **`input()` in live Python cells** - In Marp slides and the Python panel, `input()` shows a text box under the cell's output (Chrome and Edge; #77).
- **`examples/marp-present/code.md`** - A deck with every kind of code in slides, including broken cells for teaching. It and the demo deck are published with the presenter tools on GitHub Pages and linked from the README.
- **Four more bundled Marp themes** - `steampunk`, `cyberpunk`, `steel` and `steelpunk`; the theme picker describes each. Every bundled theme tags a highlighted code block with its language.
- **Marp Microphone panel** - Shift+M (or `V` before recording) opens an OBS-style panel in its own window: the microphone in use, a level meter, gain, limiter, voice filter, Chrome's echo cancellation / noise suppression / auto gain, a test recording and Record / Stop. Captions and the recorder share its microphone. Stopping a recording asks where to save it.
- **Annotate tools in the slideshow** - `a` opens an Annotate row with pen, pencil (graphite that darkens when gone over) and highlighter in any colour, a size slider, an eraser that rubs out only the ink under it, a stroke eraser, a lasso to move, recolour, resize or delete strokes, Clear and Clear all. `z` undoes every ink change.
- **Shift+N adds a blank slide** in the slideshow and opens it for editing.
- **`h` shows the slide's Markdown** - A panel with the current slide's Markdown as written, which follows the slides and has a Copy button.
- **Auto-copy on mouse selection** - Text selected with the mouse is copied to the clipboard and kill ring, with a short notification (`scimax.autoCopy.enabled`, `scimax.autoCopy.notify`, *Toggle Auto Copy*).
- **`scimax table align`** - Aligns org and Markdown tables from the command line, with `--line`, `--check`, `--stdout`, `--raw-links` and `--json`. The editor and CLI share the same code.
- **`C-c C-d` / `C-c C-s` in the Agenda view** set the selected item's deadline or scheduled date.
- **`scimax journal --no-create --no-open`**, and the JSON output reports `exists`.

## [0.13.0] - 2026-11-01

### Added

- **Email a heading** - *Scimax: Email Heading* (`scimax.org.emailHeading`) opens a compose window for the heading at point, in Gmail or the default mail app (`scimax.emailHeading.client`). The headline is the subject and the subtree, with links as plain text, is the body; `TO`, `CC` and `BCC` properties fill the recipients. The heading's `:ID:` is added to the body (`scimax.emailHeading.includeId`), and *Go to ID* with no argument asks for one, so a reply can be traced back to the heading.
- **`C-c d ?`** - Lists every database command, as `C-c a ?` does for the agenda: typing a command's `C-c d` key runs it (`C-c d ? s` searches), and the commands with no key, such as semantic search, backup or optimize, are picked from the list.
- **Hashtags you can hover and follow** - A `#hashtag` in an org file is drawn in blue (`#4682B4`, scope `entity.name.tag.hashtag.org`) instead of the theme's heading-tag colour. Hovering it shows how often it is used in the file and lists the other indexed files that use it, each opening at the tag; Ctrl/Cmd+click or `C-c C-o` on it lists every line with the tag across files (*Show Hashtag Occurrences*, `scimax.hashtag.show`). *Search by Hashtag* now ends in that list too.
- **Tasks in Markdown headings** - A Markdown heading can be an org task: `## TODO [#A] Write the intro #paper`, with `SCHEDULED: <...> DEADLINE: <...>` on the next line. The keyword may be bare or in brackets (`[TODO]`), tags are `#tags` or `:a:b:` at the end of the title, and `<!-- #+TODO: A B | C -->` declares more keywords. `C-c C-t`, `C-c ,`, and on a heading `C-c C-s` and `C-c C-d` (and the speed keys `t`, `,`, `s`, `d`) work on them, the database indexes their state, priority, tags and dates for the agenda and TODO lists, and `C-c a < a` / `C-c a < t` open the agenda for a Markdown file. The keyword, priority, tags and planning line are coloured as in org. The next database sync re-indexes Markdown files.
- **Hashtags in Markdown** - `#tags` in Markdown and Quarto files are coloured, hover and click as in org, and are indexed; a heading's own `#` marks are not hashtags.
- **Hashtag completion** - In org and Markdown, typing `#` or `#ta` and pressing `Tab` opens a completion menu of known hashtags, those in the file first (`scimax.hashtag.complete`); `C-c #` (*Insert Hashtag*, `scimax.hashtag.insert`) picks one, or a new one, and inserts it.

### Fixed

- **Old ink when presenting again** - Presenting a deck again brought back the ink, sticky notes and slide edits from the last showing with no way to tell. The slideshow now asks whether to keep them or start fresh; starting fresh keeps a copy in the browser's storage. Live reloads and browser reloads keep them without asking.
- **Equation hover for `$$` blocks** - A display equation with `$$` on its own lines failed with an empty "LaTeX compilation failed" message: the newlines next to the delimiters left a blank line inside `equation*`, which LaTeX rejects. The content is now trimmed, and a failed hover shows TeX's own error (`! Missing $ inserted.`, with its line) instead of nothing.
- **Citations in Marp slides** - `[@key]` and `@key` in a Marp deck showed as typed in the Markdown preview and the slide preview. They now render as numbered citations, [1], [2], in order of first use across the deck (a bare `@key` as Author [1]), and each slide lists the numbered full reference of the sources it cites at its foot, like a footnote, with the DOI or URL as a link. CSS variables (`--scimax-refs-bottom`, `--scimax-refs-inset`, `--scimax-refs-size`) move or resize the list. The slideshow (Present) and Marp exports render them the same way.
- **Citations in the Markdown preview without a `bibliography:` line** - A key the file's own bibliography did not have showed as not found, even when the editor's hover knew it. The preview now also looks keys up in the bibliographies Scimax has loaded (`scimax.ref.bibliographyFiles` and workspace `.bib` files).
- **Equation hover in Markdown** - Hovering LaTeX math in a Markdown or Quarto file showed nothing. It now shows the equation typeset, as in org: `$...$`, `\(...\)`, `$$...$$` and `\[...\]` on one line or several, and math environments; math in code is skipped.
- **Checkbox cookies in Markdown** - Toggling a checkbox in a Markdown file left the `[n/m]` or `[n%]` cookie on its heading or parent item unchanged. It is now updated, with the cookies above it, and `C-c C-c` on a line with a cookie recounts it. Changing a TODO subheading's keyword updates its parent heading's cookie, as in org.
- **`C-c C-s` / `C-c C-d` in a Markdown section** - Away from the heading line they inserted `@scheduled(...)` / `@due(...)` text at the cursor, which the agenda does not read. Anywhere under a heading they now open the calendar date picker, write a SCHEDULED / DEADLINE line under the heading and make it a TODO, as in org.
- **Citations in Markdown export** - Exporting to Markdown (`C-c C-e m m`) turned `cite:&key` into a broken link (`[&key](&key)`) and `bibliography:refs.bib` into a link to the `.bib` file. Citations are now Pandoc citations (`[@a; @b]`, `@a` for `citet`, `[-@a]` for `citeyear`, with prefixes and pages), and the bibliography files and `#+CSL_STYLE` go in YAML front matter, so `pandoc --citeproc` formats them and adds the reference list. Markdown copied to the clipboard does the same. Text before the first heading is no longer left out.
- **`C-c d s` with punctuation** - Searching for `kitchin-2025-beyon-fourt` failed with "no such column: 2025", because FTS5 reads `-` and `:` as query syntax. Words with punctuation are now searched as phrases, half-typed queries (an unclosed quote or parenthesis, a trailing `AND`) are repaired, and a query that is still invalid is searched as plain words. `title: word` with a space works as documented.
- **Find Citations finds them all** - `scimax.ref.findCitations` only looked at workspace files, missed org-ref v3 (`cite:&key`) citations and keys that were not first in a citation, and counted the key in prose. It now searches every indexed file containing the key as well as the workspace and open editors, parses org-ref v2/v3, org-cite, LaTeX and (in Markdown) Pandoc citations with the key anywhere, and lists the results grouped by file. It uses the key at the cursor, or the `.bib` entry the cursor is in, and citation hovers have a *Find citations* link.
- **Markdown export overwrote `.markdown` and `.mkd` sources** - The output path only replaced a `.md` extension, so exporting `notes.markdown` wrote over the file. Any extension is now replaced, and an export never writes to its source.
- **`#` lines in Markdown code, front matter and comments** - A `# comment` in a code block, YAML front matter or an HTML comment was taken for a heading by speed keys, heading and subtree commands, refile, yank, archive, the outline, folding, jump and the database, so speed `k` there killed the enclosing section and `D` could split a code block. DWIM Return inserts a plain newline in code and front matter, treats `* item` as a list bullet, and no longer deletes a line that starts with `|` (in org files too). `.markdown` files are indexed.
- **Markdown files get Markdown syntax** - Markup commands write `**bold**`, `*italic*`, `` `code` ``, `~~strike~~`; `M-;` comments with `<!-- -->`; `C-c C-o` follows `[text](path#anchor)` links and `C-c l` / `C-c C-l` store and insert them; code block results go between `<!-- results -->` and `<!-- /results -->` and are replaced on re-run instead of piling up `#+RESULTS:` blocks.
- **Source block commands** - Merging blocks deleted the text between them (in org files too); kill and move now carry a block's results, CRLF files work, and editing a Markdown fence's header no longer rewrites it as `#+BEGIN_SRC`.
- **GFM tables** - Alignment colons in the delimiter row survive realign and move with their column, the header and delimiter rows stay at the top, and `C-c -` adds a delimiter only when the table has none.
- **Markdown checkbox tasks** - Overdue `@scheduled` tasks are in Today's Tasks, `#123` and URL fragments are not tags, impossible dates such as Feb 30 are rejected, `@deadline(...)` reads as a due date, and the checkbox and date keys work in Quarto files.
- **`CLOSED:` on a heading at the end of a file** - Marking the last line's heading DONE put `CLOSED: [...]` on the heading line itself; it now goes on a new line, and leaving the done state removes that line without leaving a blank one.
- **Hashtags are the same everywhere** - The highlighter and the database disagreed on what a hashtag is: the index took `#` plus word characters anywhere, so it stored URL fragments, `[#A]` priorities and numbers, and cut `#web-dev` to `web`. Both now use one rule, which also skips comments, keyword lines and code blocks. A line starting with `#tag` is no longer coloured as a comment; as in org, a comment needs a space after `#`. Rebuild the database (`scimax.db.rebuild`) to re-index hashtags in unchanged files.

## [0.12.1] - 2026-10-31

### Fixed

- **`r` on a top-level heading** - `r` (and `M-right`) on a level-1 heading such as `* Notes` indented it with two spaces, turning it into a list item, because a `*` followed by a space was taken for a list bullet; `U`/`D` and `M-up`/`M-down` on it moved it as a list item. In org a `*` at the start of a line is now always a heading. Demoting also moved the cursor off the heading start, so a second `r` (or `l`) was typed into the heading; the cursor now stays at the start of the line.

## [0.12.0] - 2026-10-31

### Added

- **`scimax` Marp theme** - `theme: scimax` gives a deck the blues of the crystal Scimax unicorn, with the amber of its horn, laid out like orgmode.org: deep blue and amber headings, grey-blue quote cards with a blue edge, blue code colours, a blue header band and pale footer. Classes `lead` (title slide on pale, faceted crystal), `invert` (white on dark, faceted crystal like the logo's background) and `stars` (Org's leading stars before headings). It ships with the extension, so the thumbnails, preview, slideshow, exports and `scimax marp build` use it with no setting, and *New Custom Theme...* can start from it.
- **Agenda view for the current file** - `C-c a < a` opens the agenda view (the panel `C-c a a` opens) limited to the file you are editing, and `C-c a < t` its TODO list, like org-agenda's `<` restriction. The file shows in the view's *Project* menu, where *All agenda files* lifts the limit. `C-c a <` is now a prefix, so the current-file quick pick it used to open is in the command palette only (*Agenda for Current File*).
- **Agenda view for the current project and `C-c a ?`** - `C-c a p` opens the agenda view limited to the project of the file you are editing, and `C-c a ?` lists every agenda command: typing a command's `C-c a` key runs it, and the commands with no key are picked from the list.
- **Inline LaTeX previews (`C-c C-x C-l`)** - Math fragments and environments can be drawn as rendered equations in the editor, as `org-latex-preview` does: `C-c C-x C-l` toggles the fragment at point, or the previews of the region or current section, and clicking an equation shows its source until the cursor leaves it; `C-u` removes the section's previews, `C-u C-u` previews the whole file and `C-u C-u C-u` clears it. The source comes back while the cursor is in it and the equation is re-rendered from your edits when it leaves, and `#+STARTUP: latexpreview` (or `scimax.latexPreview.startupWithPreview`) previews a file when it opens. Equations match the editor font (`scimax.latexPreview.overlayScale`) and theme (`scimax.latexPreview.overlayForeground`); an environment is drawn across the lines its source takes up.

### Changed

- **`C-c ]` inserts the default cite type** - Choosing a reference with `RET` now inserts it with `scimax.ref.defaultCiteStyle` straight away, as org-ref does; `C-u RET` in the picker asks for the cite type first. It used to ask every time.

### Fixed

- **Project agendas show excluded files** - The agenda limited to a project (the agenda view's *Project* menu, *Current Project* in `C-c a v`, `C-c a p`) left out files matching `scimax.agenda.exclude` or under the built-in excluded folders, such as `/tmp/`, although the project's TODO list showed them. A project agenda now shows every task in the project's org files.
- **Agenda items in edited files** - Opening an agenda item, acting on it, or hovering it went to the wrong line when its file had been edited since it was saved or indexed, because the line came from the database or the file on disk. The heading is now found again by its title near that line, in the agenda buffer, the agenda quick picks and the agenda view; and the agenda view limited to a project or file re-reads open editors as you type, so its lines follow unsaved edits.
- **Assign task picks the highlighted person** - *Assign...* (`scimax.org.assignTask`, and the agenda and project views' right-click action) ignored a person you arrowed to and pressed Enter on unless their box was checked, so nobody was assigned. Enter now takes the highlighted person as well as the checked ones; once you change the checks, Enter takes exactly the checked people, so unchecking everyone still clears the assignee.
- **Duplicate agenda entries** - The agenda for the current file and project agendas listed every subheading's deadline or scheduled date twice (three times one level further down), because each heading was visited both from a flattened list and from its parent.
- **`c` speed key at a subheading** - Global visibility cycling (`c`, `S-TAB`) folded the heading the cursor was on and left the cursor at the end of the visible line, so the next `c` was typed into the heading. The cursor now goes to the start of the visible heading that contains it, so `c` keeps cycling, and SHOWALL puts it back on the heading you started from.

## [0.11.0] - 2026-10-30

### Added

- **Crucible knowledge bases** - A Crucible panel in the Scimax sidebar lists the crucibles in the workspace and in crucible's global registry, with their concepts, articles and article kinds. Commands search one or all crucibles, show the back-links, related articles and derivation history of the open article, open a crucible's index and run `crucible sync`. Opening an article loads the crucible's `references.bib`. Saving an article syncs the crucible in the background, and `crucible lint` issues show in the Problems panel at the broken link or missing cite key (*Scimax: Lint Crucible* checks on demand). Settings: `scimax.crucible.command`, `searchMode`, `searchLimit`, `syncOnSave` and `showLint`. See `docs/48-crucible.org`.
- **Live captions and recording in the Marp slideshow** - `v` shows live captions of what is said, in the slideshow and the presenter view, kept per slide and saved as a Markdown transcript. `Shift+V` records the tab, a ring around the mouse, the microphone and the deck's sound to MP4 or WebM, with WebVTT captions of the recording. The laser pointer has the pens' five colours (`1`-`5`, or the right-click menu).
- **`C-x 5 b`** - Opens a recent org or Markdown file in a new window (`scimax.fuzzySearchRecentFilesOtherWindow`).
- **More `C-x 5` keys** - `C-x 5 d` opens dired in a new window (`scimax.dired.openOtherWindow`), `C-x 5 C-f` is the same as `C-x 5 f`, and `C-x 5 c` is the same as `C-x 5 2`, as in Emacs. There is no `C-x 5 1`: VS Code has no command that closes the other floating windows.
- **Date picker keys** - Arrow keys move a highlighted day (Left/Right a day, Up/Down a week, with Shift a month) and `Enter` picks it, while the text box is empty.
- **Edit the link at point** - `C-c C-l` on a link edits it.
- **`ref:` links** - Bare `ref:`, `eqref:`, `cref:` and similar links are clickable and jump to the label.
- **Tables** - `C-c C-c` in a table row aligns it, and `C-c |` converts the selection or the clipboard to a table.
- **Agent skills for any agent** - The scimax skill is now four skills in `skills/`, following the Agent Skills specification: `scimax` (notes, agenda, journal, export, database), `scimax-org` (org syntax and citations), `scimax-projects` (`scimax task`, dependencies, Gantt charts) and `scimax-presentations` (Beamer and Marp). They install with `uvx knowhow add jkitchin/scimax_vscode` or `npx skills add jkitchin/scimax_vscode`, as well as `scimax skill install` and the new *Scimax: Install AI Agent Skills* command, and work in Claude Code, VS Code (GitHub Copilot), Codex, Cursor, OpenCode and Gemini CLI.
- **`scimax marp build`** - Builds a Marp deck into one self-contained HTML file with the presenter tools from the command line (`--open`, `--pdf`, `--plain`, `-o`, `--json`, and Marp options after `--`). It uses the same scripts and bundler as the HTML export in VS Code and shares its font and offline-Python caches, so the standalone `marp-present` tool is no longer needed. The `scimax-presentations` skill now builds decks with it.

### Changed

- **`scimax skill install`** - Installs like knowhow and npx skills: a copy in `~/.agents/skills/<name>`, a symlink in `~/.claude/skills/<name>` and an entry in `~/.agents/.skill-lock.json`, so `knowhow check`/`upgrade` keep it current. `--project` installs into the current directory, `list` shows what is installed, and `install`/`update` won't replace a skill folder something else installed without `--force`.
- **Skill learnings** - Corrections are kept in `~/.config/scimax/learnings.md`, outside the skill folders, so updates never overwrite them. Learnings from an old `~/.claude/skills/scimax` install are moved there on the next install or update.
- **Descriptive links stay collapsed** - The cursor no longer opens up the literal link. It skips over the hidden brackets and target, as Emacs skips invisible text; edit a link with `C-c C-l`. Set `scimax.org.descriptiveLinksReveal` to `cursor` for the old behaviour. Org files default `editor.disableMonospaceOptimizations` to true so clicks and the cursor line up with the collapsed text.
- **New Marp decks are presenter decks** - *Scimax: Make Marp Deck* adds `presenter: true` to the front matter, and the `scimax-presentations` skill (0.15.0) does the same. Existing decks present as before.
- **Table rows** - A line only needs a leading `|` to be a table row, as in org, so a row still being typed and the `|-` shorthand belong to the table. Aligning closes the row and expands `|-`. With descriptive links on, cells are measured as displayed, so a table of links lines up on screen.

### Fixed

- **Clicking a collapsed link** put the cursor in the hidden target and drew it far to the right of the text.
- **Tab in tables** skipped a cell when aligning shifted cells along the line.
- **`<N>` width cookies** truncated cell text; justification and the expand CodeLens work again.
- **CLOSED left behind** - Changing to any not-done state removes `CLOSED`, whatever the previous state (`S-<left>` from a not-done state could leave it behind).
- **Marp link hover** showed raw `<img>` text or a broken image for decks with large embedded images or raw HTML.
- **Image overlays** - Gutter icons stay visible with the cursor on the link, thumbnails are trimmed and framed so white plots show in light themes, and hover previews fit 480x260 with Open/Reveal actions above the image.
- **Oversized files in the index** - Files over the size, line or binary limits are now dropped from the database. Their stale rows were re-read and skipped every few seconds, which kept the extension busy enough that Ollama embedding requests timed out.

## [0.10.0] - 2026-10-25

### Added

- **Agenda view** - `C-c a a` opens the agenda in a panel laid out like the project view's Gantt chart, as an alternative to the agenda buffer (which stays on `C-c a v`). It shows a day, week, fortnight or month with paging, the TODO list, or any custom agenda, and a *Project* menu limits it to one of the `C-c p p` projects. Menus with counts filter by tag (require or exclude), file, TODO state, priority, assignee (own or inherited `:ASSIGNEE:` and `@tags`), property value and text, and the choices are kept per workspace. Click selects an item; double-click or `Enter` opens it beside the view. Hovering or `Space` shows its outline path and the start of its entry, and `q` closes the view.
- **Shared task actions** - Right-clicking a task in the agenda view or the project view gives the same menu: open, cycle TODO, priority, tags, assign, effort, schedule, deadline, later or earlier by a day, clock in, refile, archive and store link.
- **Custom agenda commands** - Saved agenda views in `scimax.agenda.customCommands`, like Emacs `org-agenda-custom-commands`. They support org match strings (tag logic and regexes, properties, dates, `/TODO`), the agenda, todo, tags, tags-todo, search and stuck block types, composite views, skip conditions, sorting, grouping, line prefix formats and file or directory restrictions. Run them from the agenda menu (`C-c a c`), `scimax.agenda.custom` or `scimax agenda custom` in the CLI. *Store Agenda Views* writes each one's export files (.txt, .org, .html, .ics, .json). Examples are in `examples/custom-agenda`.
- **Emacs-style version control (`C-x v`)** - `C-x v v` does the next sensible thing for the file: register it, commit it through a `*vc-log*` buffer (`C-c C-c` commits, `C-c C-k` cancels), mark conflicts resolved, conclude a merge, or offer push, pull and sync. The prefix also has push (`p`), pull (`P`), status (`t`, edamagit if installed), Source Control (`d`), diff (`=`), history (`l`), revert (`u`), blame (`g`), ignore (`i`) and a menu (`m`). There is a Version Control hydra and right-click submenu, and repositories above the workspace folder are opened as needed.
- **Descriptive links** - `[[target][description]]` displays as just the description, as in Emacs, and the literal link shows while the cursor is inside it. Set `scimax.org.descriptiveLinks` to turn it off, or toggle it with `scimax.org.toggleLinkDisplay`.
- **Repeaters in the agenda** - Repeating items show their repeater (for example ↻+1w) before the TODO state, so you can tell whether marking one done closes it or moves it to its next date.
- **Marp slideshow** - Slides can be added, hidden, deleted and reordered (drag in the overview), and hidden slides show greyed out in the overview. Any deck can get a talk timer during the show (right-click or `Alt+T`), with a menu to pause, reset and adjust it. `scimax.marp.presenter` gives every deck the presenter tools unless it says `presenter: false`.

### Changed

- **Agenda keys** - `C-c a a` opens the new agenda view, `C-c a v` the agenda buffer, and `C-c a c` the agenda menu (built-in views and custom commands).
- **Task menu command ids** - The project view's `scimax.project.task.*` menu commands for open, cycle TODO, assign, priority, effort, schedule and deadline are now `scimax.task.*`. Update any keybindings you made for the old ids.
- **Back-links are scoped** - Heading title and `CUSTOM_ID` links count only from the heading's own file or from `file:` links that name it (`id:` links stay global), so `[[*Summary]]` no longer counts toward every "Summary" heading. Links inside Babel results are not indexed, except `file:` links such as generated images.

### Fixed

- **Highlighting no longer runs away** - An unclosed string or a stray `$` inside a source block, LaTeX environment or math fragment could swallow `#+END_SRC` or the closer and highlight the rest of the file.
- **`#+FILETAGS` are inherited in matches** - `+work` missed entries tagged only by the file. Existing databases reindex org files once to pick this up.
- **Custom agenda restrictions in large databases** - File and directory restrictions were applied after the 5000-row limit, so a restricted block could find nothing.
- **Drawers closed by a lowercase `:end:`** - Babel's `:results:` drawers swallowed the rest of the file.
- **`scimax skill update`** kept dropping the presentations reference. The bundled skill is now v0.13.0 and includes it.

## [0.9.0] - 2026-10-17

### Added

- **Kill ring** - `C-w`, `M-w`, `C-y` and `M-y` work like Emacs. Kills and copies go onto a ring (`scimax.killRing.maxSize`, default 120) and the system clipboard, and kills in a row at one spot join into one entry. `M-y` right after a yank cycles to older kills; at other times it opens a picker. Subtree, block, BibTeX, rectangle and the other kill commands also add to the ring.
- **Progress reporting in the project view** - A *Progress* toggle on the Gantt chart rolls each parent's percent up from its leaf tasks. Tasks are weighted by `EFFORT` or by count (`scimax.project.progressWeighting`), an optional `:PROGRESS: N` gives a task partial credit, and CANCELLED tasks are left out. A quiet amber mark shows tasks that are behind schedule (`scimax.project.behindTolerance`). For large charts: *Outline* grouping follows the heading tree with folding rows and a *Depth* limit, `<` `>` (or `n`/`p`) jump between tasks that are behind, *Behind only* hides the rest, a *Files* checklist hides chosen files, and *Fit* fits the whole date range in the panel. The PDF and Excel exports show all of this too, and Excel has new % done and Status columns.
- **Gantt chart as SVG, PNG or interactive HTML** - The project view also exports the chart as an image or as a self-contained HTML page with hover details, dependency-chain highlighting and zoom. The HTML page can go into a Marp slide with an iframe.
- **Quarto files** - `.qmd` files get scimax's Markdown structure editing, speed commands, folding, tables and citations. `` ```{python} `` chunks are recognized as code blocks, `C-c C-c` in a chunk runs it with Quarto, `:::` fenced divs fold, and `Cmd+Shift+V` opens the Quarto preview. Quarto keeps `Cmd+Enter`, `Shift+Enter` and `Cmd+Shift+K`.
- **Emacs frame keys (`C-x 5`)** - `C-x 5 f` opens a file in a new floating editor window, `C-x 5 2` shows the current file in a new window, `C-x 5 0` closes the current window, and `C-x 5 o` picks a window to switch to. The `C-x C-f` picker's `M-o` menu has a matching `w` action.
- **Switch to the current file's project** - `C-c p .` opens the project of the file you are in (for example a file you reached from the agenda or a search), adds it to the known projects, and reopens the file at the same line.
- **Journal calendar** - `scimax.journal.goto` opens a calendar where days that have entries show a dot. Clicking an empty day creates its entry. There are new yesterday and tomorrow commands, and `M-j ?` opens a menu of the journal commands.
- **Agenda buffer hover** - Hovering an item in the `C-c a v` buffer shows its file and line, the heading with the start of its entry, and links that open it (here or to the side), cycle its TODO state or ignore its file. Links in the preview can be clicked.
- **Marp link hover** - Hovering a `marp:` link shows the deck's first slide, its slide count, and Edit / Preview / Present links.
- **MyST cross-references and citations in the Markdown preview** - Empty `[](#label)` links, `{ref}`, `{numref}` and `{prf:ref}` take the title of their target. `` {eq}`label` `` links to the equation and shows it on hover. `[@key]` and `{cite:t}` / `{cite:p}` citations render author-year, with the full reference as a tooltip, from the bibliography named in front matter, `myst.yml` or a Jupyter Book `_config.yml`. Code cells with a kernel name (`ipython3`, `ir`, `julia-1.x`) are highlighted as that language.
- **Editing toolbar in the Marp slideshow** - While editing a presenter deck (`d`), the bar inserts a text box, an image (from a file or pasted) or a table, and sets the font, size, bold, italic, underline, strikethrough and colour of the selected words or element. Selecting words while typing shows the same controls just above them. `Cmd/Ctrl+B`, `I`, `U` and `/` toggle bold, italic, underline and strikethrough, and `Cmd/Ctrl+C`, `X` and `V` copy, cut and paste elements between slides.
- **Laser pointer tail** - The Marp laser pointer leaves a short fading trail, so it is easier to follow on a projector.
- **`C-c C-c` on a headline sets its tags** - It opens the tag picker, as `C-c C-q` does (on a statistics cookie it still updates the cookie). In the picker the best match is highlighted as you type, and Enter adds it.
- **Dired** - `F` opens the directory in Finder or Explorer, and right-clicking a row opens the `M-o` actions menu.
- **`C-s` runs swiper search** (`scimax.fuzzySearch`). `C-c s` still works.

### Changed

- **Keybindings that could never fire have moved** - In VS Code, a key that also starts a longer chord can only reach one of the two bindings. These have changed:
  - The template commands moved from `C-c C-t i/n/l/s` to `C-c T`, so `C-c C-t` cycles TODO states again (#61).
  - The database menu: `C-c d` → `C-c d d`.
  - Show mark ring: `C-c m s` → `C-c M`.
  - LaTeX change environment: `C-c e` → `C-c E`.
  - Execute to point: `C-c C-v p` → `C-c C-v P` (`C-c C-v p` is previous block).
  - Org preview to the side (Windows/Linux): `Ctrl+K V` → `Ctrl+C Shift+V`.
  - Previous source block (`C-c p`) and LaTeX jump to section (`C-c j`) were removed. Use `C-c C-v p`, `C-<up>` or speed key `p`, and `C-c C-j`.
  - `Esc` chords are off in rectangle mark mode, so `Esc` cancels it.
- **Deadline warning periods** - A deadline with a warning period (`-2w`) now appears in the agenda when the period starts, listed as "In N d.:". There is no 14-day default any more: the agenda window you pick sets how far ahead you see deadlines. The agenda view, the agenda buffer and the CLI all follow the same rule.
- **`C-x 1` keeps only the current window** - It merges all splits into the current one, as Emacs `delete-other-windows` does, and the other files stay open as tabs. Before, it closed the current group's editors.

### Fixed

- **Semantic search went from over a minute to about 2 seconds** - Semantic search never used the libsql vector index, but every write still updated it. On one real database the index was 47.6 GB, and a search took 60-80 s, which is past the query timeout. The index is no longer created, and an existing one is dropped. On that database, dropping it and running VACUUM shrank the file from 50 GB to 2.1 GB.
- **Heading search covers the whole index** - `C-c d h` only filtered the first 5000 headings, and the Add Dependency picker only the first 1000. Both now query the database: every term must match the title, TODO state, tags or path. Results stay in most-recently-modified order and show the full file path. Property-name completion now reads property names from the whole index.
- **Exclude patterns apply to every indexed file** - Saves and file-watcher events skipped the excludes, so VS Code's local-history copies got into the index (duplicate people in the assignee picker, stale TODOs in the agenda). The Claude desktop app's data folder is excluded by default, and `~` in patterns now works on Windows.
- **Embedding progress** - The Database view shows "Embeddings: Generating n/N" during a run instead of "Reindex required" (#59). The queue is also faster: about 20 minutes less per 2500 files.
- **Assign task** - Each person is listed once, and Enter assigns the highlighted person, or the only person left by the filter. Before, it could write an empty `:ASSIGNEE:`.
- **Adding a dependency to a scheduled task** - A `SCHEDULED`/`DEADLINE` line hid the properties drawer, so a second drawer was created. The picker also no longer re-sorts while you look at it.
- **Backlinks and inline tasks** - An inline task's `*************** END` line was taken for a heading titled END that collected every `[[end]]` link (#60).
- **Orphan-link check** - Typed links such as `ref:`, `eqref:`, `cref:`, citation variants and `marp:` are no longer flagged as unresolved.
- **Hydra submenus** - Opening a submenu (`C-c C-e l`) no longer jumps back to the parent menu.
- **Links** - A link to a folder opens it in dired, and `~` in file links means the home directory, for both Ctrl+click and `C-c C-o`.
- **`S-up`/`S-down` on timestamps** - With the cursor right after a field (between `10` and `-` in `<2026-10-19 Mon>`), they now change that field instead of the day.
- **Dired terminals** - Opening a terminal from a dired panel uses the panel's directory.

## [0.8.2] - 2026-10-05

### Fixed

- **Dragging a task in the project view is much faster** - The "Move dependents?" prompt took 5-10 seconds to appear: the drag saved the file first, and the database indexing that a save starts held up the view. The file is now saved after the prompt.
- **Saving an indexed file is faster in a large database** - Re-indexing a file deletes its old rows by file path, which scanned whole tables. A new migration indexes `file_path` on headings, source blocks, anchors, dependencies, hashtags and chunks.
- **Set effort accepts days, hours and minutes** - The custom effort prompt accepted only `H:MM`. It now takes anything the Effort property does (`1:30`, `3h`, `45m`, `2d`), and the list offers `2d` and `5d`.

## [0.8.1] - 2026-10-04

### Fixed

- **`C-c C-c` on a `project-table` block** - it reported "Unknown dynamic block type: project", because the block name was cut at the hyphen. Hyphenated block names are now read whole.

## [0.8.0] - 2026-10-04

### Added

- **The agenda keeps itself current** - Before showing the agenda, the TODO list or the agenda tree, Scimax re-indexes org files that changed on disk since they were indexed (such as edits Dropbox synced from another machine) and drops deleted ones. Checking takes well under a second even for tens of thousands of files. Turn it off with `scimax.agenda.updateChangedFiles`.
- **Double-click a Marp slide to jump to its source** - double-clicking a slide in the Markdown preview puts the cursor on the exact source line: the right line of a multi-line paragraph or code block, list item, or table row. VS Code's own double-click estimates the line from the click's height on the page, which lands several lines off inside scaled slides. Requires `"markdown.preview.doubleClickToSwitchToEditor": true`, which current VS Code releases leave off by default. See `docs/44-marp.org`.
- **Reveal the cursor in the Markdown preview** - `scimax.marp.revealInPreview` (command palette: *Scimax: Reveal Cursor in Markdown Preview*) scrolls the preview so the element on the cursor line sits at its top, opening a preview to the side if none is showing. Works for Marp decks and ordinary Markdown.
- **MyST (Jupyter Book) directives and roles in the Markdown preview** - `:::{admonition}` and typed admonitions render as coloured callouts (`:class: dropdown` collapses), `{figure}` shows its image and caption, `{code-cell}` is highlighted, `{index}` and `{toctree}` are hidden, unknown directives get a labelled box, and roles like `` {ref}`text <target>` `` show their text. Previously directives showed as raw `:::{...}` text or empty code boxes. Controlled by `scimax.markdown.myst.enabled`. See `docs/45-myst-preview.org`.
- **Marp slide thumbnails and Slide Sorter** - A *Marp Slides* view in the Explorer and a Slide Sorter editor tab (`Cmd+Shift+V` in a deck, or the layout icon in its title bar) show a zoomable grid of the active deck's slides. Double-click a thumbnail to jump to its source. Select slides to cut, copy, paste, duplicate, insert, move (keys or drag and drop), hide and delete them; each operation is one edit to the Markdown. Copied slides keep their images when pasted into another deck. The sorter also has a single-slide preview that follows the cursor. See `docs/44-marp.org`.
- **Marp without the Marp extension** - Scimax renders decks in VS Code's Markdown preview with its own copy of Marp Core, and adds a Marp menu to the editor's right-click menu (slide operations, layouts, insert elements, per-slide directives, deck settings, custom themes), directive completion and hover, and *Make Marp Deck* / *Marp Help* commands. `scimax.marp.*` settings fall back to Marp for VS Code's `markdown.marp.*`, and a `.marprc` / `package.json` `marp` key next to the deck is read as Marp CLI does.
- **Present and export Marp decks** - The play button (or `x` in the export menu) opens the deck as Marp's HTML slideshow in the browser, from the first slide or the current one; `[[marp:deck.md::N]]` org links start at slide N. `C-c C-e` in a deck opens a Marp export menu: PDF, HTML, PNG, notes, images and editable PowerPoint through Marp CLI (`marp` on the PATH, or `npx` after asking), editable PowerPoint through Pandoc, and a Google Slides route. Saving a deck reloads its open slideshow at the slide you are editing (`scimax.marp.liveReload`).
- **Marp presenter tools and live Python** - A deck with `presenter: true` gets, in its slideshow and HTML export: a pen with colours, an eraser and undo, a laser pointer, sticky notes, a spotlight, a talk timer (`timer: 20`), blank screen, zoom, go to slide, exercise countdowns, and editing the slides in place (`d`, or double-click). `s` saves one HTML file with the ink, notes and edits, `m` the Markdown with the ink, and the right-click menu a copy that works offline. ` ```python run ` cells run in the browser with Pyodide; `presenter: offline` puts Python in the HTML for a talk without internet, `C-c C-c` runs a cell in a Python panel in VS Code, and *Check for Offline Use* lists what would still need a connection. Marp CLI 4.3's overview shows each slide's ink on its thumbnail. Only in trusted workspaces. Try `examples/marp-present/demo.md`.
- **Edit Marp slides with Claude Code** - From the slide menu, opens Claude Code with a prompt naming the selected slides, or @-mentions their lines in a Claude Code chat that is already open.
- **Ask the docs: in-browser chat for published sites** - With `theme.chat.enabled: true`, the book theme adds a chat button. A question first lists the best-matching sections with the matching text highlighted, ranked by BM25 and then reranked in the browser by a small cross-encoder (transformers.js, about 23 MB; `rerank: false` turns it off). A button then has a model running in the reader's browser (WebLLM, WebGPU) write an answer from those sections, citing them as links. Readers pick the model from a menu (SmolLM2-360M, 380 MB, by default, up to Llama-3.2-3B), and the chat asks before downloading it. No server; the scimax docs site has it turned on. See `docs/31-publishing.org`.
- **Project view with a graphical Gantt chart** - *Scimax: Project View* shows every TODO task in the active file's project (all `.org` files under the project root) on a timeline: bars coloured by status, milestones, dependency arrows, today's line, and filters for assignee, done tasks and grouping. Double-click a task to open it; right-click to cycle its state, assign it, or set priority, effort, schedule or deadline. The chart exports to Excel (a task table with a day-by-day coloured timeline) and to a one-page vector PDF. See `docs/03.6-project-management.org`.
- **Filter the Gantt chart by tags** - The project view's *Tags* button opens a checklist of the project's tags; checking several shows the tasks that have any of them, counting tags inherited from parent headings and `#+FILETAGS`. The Excel and PDF exports follow the filter. `examples/project-management/` now has tags, milestones and a second file with cross-file dependencies to try it on. See `docs/03.6-project-management.org`.
- **Add and remove dependencies from the Gantt chart** - *Depends On...* in a task's right-click menu in the project view picks another project task that must be done first, writes it to the task's `:DEPENDS:` (adding `:ID:`s as needed, across files) and redraws the chart with the new arrow. Tasks that already wait on this one are not offered, so no cycle can be made. *Remove Dependency...* takes dependencies out again.
- **Export to PDF from the Markdown preview** - An export button in the title bar of VS Code's Markdown preview saves the previewed file as a PDF (via Pandoc) and opens it; a Marp deck exports its slides with Marp. The markdown export commands and menu now also work while the preview has focus.
- **Tab expands org snippets** - `ti`, `ca`, `<py`, `<s` and the other org snippets expand on `Tab` (scimax sets `editor.tabCompletion` to `onlySnippets` for org files). `ti` and `ca` now insert `#+TITLE:` and `#+CAPTION:`, matching the completion list. The snippets are now documented in `docs/35-templates.org`.
- **Drag tasks on the Gantt chart** - In the project view, drag a task's bar to move its `SCHEDULED` and `DEADLINE` dates (an undated task gets `SCHEDULED` where you drop it), or drag the right end of a bar that ends on its deadline to move just the deadline. A tip shows the new dates while dragging, and `Escape` cancels. When you let go, the file is saved and scimax offers to move the tasks that wait on it by the same days. *Undo* and *Redo* in the toolbar (or `Cmd/Ctrl+Z`, `Shift+Cmd/Ctrl+Z`) put a drag back, with the tasks that moved with it.
- **Moving a deadline moves the tasks that wait on it** - When a task's deadline moves (*Set Deadline...* in the project view, `C-c C-d`, or `Shift+Up`/`Down` on the date, which waits until you stop pressing), scimax lists the unfinished tasks that depend on it (directly or through others) and moves their `SCHEDULED` and `DEADLINE` dates by the same days, keeping times and repeaters. Uncheck tasks to leave them, or press Escape to move none.
- **Project agenda buffer** - `C-c a v` has a *Current Project* choice that opens the agenda buffer for only the files under the active file's project root (the nearest folder with `.git`, `.projectile` and similar markers), in its own tab. The files are read directly, so they need not be indexed. See `docs/13-agenda.org`.
- **Filter the agenda by assignee** - `@` in an agenda buffer, or *Assignee...* in the `C-c a v` list, shows only the tasks assigned to the people you pick (or unassigned ones), with assignees inherited from parent headings. Combines with the project scope.
- **Blocked tasks flagged in the agenda** - tasks with an unfinished dependency show 🔒 before their title (`scimax.org.depend.hideBlockedInAgenda` still hides them instead).
- **Remove several stale projects at once** - *Scimax: Remove Project* now takes multiple picks, lists the stalest projects first with when each was last opened, and flags projects whose folder is gone. See `docs/17-projectile.org`.
- **Project-wide task table** - `:scope project` on a `project-table` dynamic block gathers tasks from every org file in the project, adds a `file` column, and counts dependencies between files as blocking.
- **Live org preview** - `Cmd+Shift+V` in an org file opens a rendered preview (`Cmd+K V` to the side) that updates as you type, keeps its scroll position, follows the light/dark theme, shows local images, and scrolls with the editor both ways. Double-click jumps to the source line. `scimax.org.previewHtml` now opens it. See `docs/46-org-preview.org`.
- **`scimax db optimize` and a smaller database** - *Scimax: Optimize Database* and the new `scimax db optimize` (with VS Code closed) now rebuild the vector index when it holds far more entries than there are embedded chunks, then VACUUM, and report the size before and after. Older versions could leave most of the index behind as files were re-indexed: one database with no embeddings at all had grown to 58 GB. See `docs/18-database-search.org`.

### Changed

- **Semantic search is off until you set it up** - `scimax.db.embeddingProvider` now defaults to `none`, as the CLI already did, so VS Code and `scimax db sync` agree. Before, the extension tried to reach Ollama even if it was never installed. If you use semantic search, set the provider to `ollama` (or run *Scimax: Configure Embedding Service*).
- **Org files are ready sooner after opening** - Keybindings that depend on where the cursor is (headings, lists, tables, links, dynamic blocks) are set as soon as a file opens instead of after the first cursor move, and only changed values are sent to VS Code. The extension loads about three times faster: it is now bundled, and date-fns, citation-js, Handlebars, js-yaml, JSZip and tesseract.js load on first use. The journal status bar no longer reads every journal entry when you switch files, orphan-link checks wait until a file has opened, and the back-link CodeLens fetches a file's counts in one indexed query (migration 8) instead of one per heading. `scimax.org.backlinks.codeLens` turns the lenses off.
- **Database statistics are quicker** - checking whether any embeddings exist no longer counts every chunk.

### Fixed
- **`[[#custom-id]]` and `[[*Heading]]` links in the org preview and HTML export** - They pointed at an id the heading did not have, so clicking them did nothing, and a link without a description showed its raw target (`#sec:results`). They now go to the heading and show its section number (or title when sections are unnumbered), as Emacs does. Headings with a `CUSTOM_ID` keep their generated id as well, so links to them from other files still work. Two doc links to headings by their old review-mark titles are fixed too.
- **Back after following a link in the org preview** - After jumping to a citation's bibliography entry, a section or a footnote, a *← Back* button (or `Cmd+[`, `Cmd+Left`, `Backspace`) returns to where you were.

- **Line-start shortcuts expand again** - Typing `ti` at the start of a line now offers `#+TITLE:` (likewise `n`, `ca`, `au`, `da`, `op`, and `plt`, `np`, `pxl`, `pyl`, `pl` in Python blocks). They were only offered for the complete prefix, so after the first letter VS Code showed document words and never asked for them again.
- **One embeddings status bar item, with a count** - Each embedding run added its own status bar item, and one that started within two seconds of the last left an "Embeddings complete" behind for good, so they piled up across the status bar. There is now a single item showing `Embeddings: m/n`.
- **Semantic search gets embeddings again** (#59) - The chunks table was always created for 384-dimension vectors, so with the default `nomic-embed-text` (768) every embedding failed and was only logged to the console. The table (and a vector index that recorded the wrong size) is rebuilt for the configured model, files indexed before a provider was set up get embedded on the next sync, failures are reported (naming the cause, such as Ollama not running) instead of "Embeddings complete", and CLI syncs now wait for their embeddings.
- **`file:` links land on their line in `#+STARTUP: overview` files** - Following a link like `[[file:13-agenda.org::527]]` into a file not yet open put the caret and view on a top-level heading, because the startup folding moved the caret before it was read back. The caret and view now stay on the target.
- **No more "FOREIGN KEY constraint failed" from embeddings** - Saving a file while its embeddings were being computed re-indexed it under a new id, and the finished embeddings were then stored for the old one. Those are now dropped (the saved version is embedded again), and a file's chunks are replaced in one transaction.
- **Verse blocks no longer break HTML and LaTeX export** - Exporting a file with a `#+BEGIN_VERSE` block failed with "Cannot read properties of undefined (reading 'value')", which also left the Basic Org Syntax page off the docs site.
- **Docs site lists every page** - 22 pages (Basic Syntax, CLI, Publishing, Marp, MyST and Org preview, Dired, Find File, Link Graph and more) were missing from `docs/_toc.yml`, so they were not on the hosted docs or in its chat. The docs workflow now also rebuilds when `_config.yml` changes.
- **Web links in the org preview and exports** - Plain `https://...` and `<https://...>` links are now links in HTML and LaTeX export, and the `//` in a URL no longer starts italics.
- **`=code=` containing `=`** - `=feral_ordering=metis=` exports as code instead of literal text with its markers; the same for `~verbatim~`.
- **`scimax publish --init --no-github --no-sitemap`** - The two flags were ignored, so the generated configuration always turned on GitHub Pages and the sitemap.
- **Book theme settings keep their defaults** - A `_config.yml` theme section that set only some of its keys (for example a `header` with just a `logo`) blanked the others, such as the site title, instead of keeping their defaults. `theme: book` on one line now selects the book theme too; before, it was ignored.
- **Org preview runs only its own scripts** - The preview's content security policy allowed any script from cdn.jsdelivr.net and cdnjs.cloudflare.com, so a `<script src>` in an `#+HTML:` block could load any npm package. It now allows only the MathJax and highlight.js files the preview uses.
- **`# comments` in Markdown code blocks are no longer headings** - A `# comment` line inside a fenced code block was taken for a heading, so it got its own fold, broke visibility cycling, and showed up in the outline, heading navigation and jumps, and the database index; promote/demote could even edit it. Fenced blocks are now recognised with CommonMark's rules everywhere Markdown headings are found.
- **Marp HTML setting** - when `scimax.marp.enableHtml` is not set, Marp for VS Code's current `markdown.marp.html` (`"all"` / `"off"`) is now honored, not only the deprecated `markdown.marp.enableHtml` that makes that extension warn on every start.
- **Markdown → PDF handles Unicode characters** - PDF export failed with "Unicode character ′ (U+2032) not set up for use with LaTeX" when the text contained characters such as `′`, `→` or Greek letters, because Pandoc ran pdflatex. It now uses xelatex, with Arial Unicode MS as the body font on macOS. Choose the engine and font with `scimax.markdown.export.pdfEngine` and `scimax.markdown.export.mainFont`; a `mainfont` in the YAML front matter takes precedence. If the font lacks some characters, a warning names them.

### Removed

- **Mermaid Gantt block** - the `#+BEGIN: gantt` dynamic block and *Scimax: Insert Gantt Chart* (`scimax.org.insertGantt`) are gone; the project view's interactive chart, with Excel and PDF export, replaces them. Updating an old `gantt` block now reports "Unknown dynamic block type".
- **Marp Slides view** - the Explorer sidebar view is gone; the Slide Sorter tab (`Cmd+Shift+V` in a deck) does everything it did, with more room, and the slide preview covers the one-slide case.

## [0.7.1] - 2026-09-18

### Added

- **Set Tags picks from tags already in use** (#58) - `scimax.speed.setTags` (speed key `:`, and now `C-c C-q` in org files) opens a multi-select list of every tag in the file and the database, with usage counts. Typing a new tag offers it as a new entry and warns when it looks like an existing one (a plural, typo, or case variant), so `:groupmeetings:` doesn't quietly split off from `:groupmeeting:`.

### Fixed

- **Search by Tag lists heading tags** (#58) - `scimax.db.searchByTag` listed `#hashtags` instead of heading `:tags:`, so it couldn't show the tags you actually use. It now lists every heading tag with its count, sorted case-insensitively so spelling variants sit together, like Emacs `org-tags-view`, and finds up to 5000 matching headings instead of 100.

## [0.7.0] - 2026-09-13

### Fixed

- **Commands no longer go missing after an activation error** (#57) - An exception anywhere in activation used to drop every command registered after it, leaving the extension installed but reporting `command 'scimax.…' not found`. Each registration step now fails on its own and is logged, the rest of activation carries on, and a top-level catch offers the log. The journal directory and notebook setup no longer throw when `scimax.journal.directory` does not resolve on this machine (a common Settings Sync situation). Activation logs the resolved directories and names any failed steps, and **Scimax: Show Diagnostic Report** lists them.
- **Scimax activates on Linux builds where `process.report` is unavailable** (#57) - The database client is now loaded on first use rather than when the extension loads, so a native-loader failure disables database features instead of the whole extension. libsql's libc detection no longer reads an undefined diagnostic report, and `detect-libc` is updated so current glibc systems are recognized without it.
- **Per-file TODO keywords decide what is done** - Keywords after `|` in a file's own `#+TODO:` line (e.g. `ABANDONED`) now count as done for that file, so those headings drop out of the agenda, TODO list, link graph, and `scimax task`. `CANCELED` joins `DONE` and `CANCELLED` in `scimax.agenda.doneStates`. A database migration marks org files for reindexing so the change applies on the next sync.
- **SVG images in PDF export** (#49) - `[[file:fig.svg]]` is converted to PDF during export (via rsvg-convert, cairosvg, or inkscape) instead of aborting the LaTeX build.
- **Clear LaTeX errors from `scimax export --format pdf`** (#50) - A failed build prints the first LaTeX error with its `.tex` line, deletes the misleading partial PDF, and reports the details in `--json`. `--show-log` prints the log tail.
- **Trailing colon after a citation** (#52) - `cite:key:` no longer exports `\cite{key:}`.
- **Long inline code wraps in PDF export** (#53) - `=long.dotted.identifier()=` breaks at separators instead of overflowing the margin.
- **Agenda tags** - Tags no longer render as `:[]:` or `:["taxes"]:` in the agenda views.
- **Overdue deadlines** read `N d. ago:` in the agenda instead of looking like future ones.
- **CLI agenda** - `scimax agenda todos` no longer reports zero on large databases, `today`/`week` no longer include every past item, and `--json` output stays parseable.
- **Exclude patterns** - Adding a pattern to `scimax.db.exclude` no longer drops the built-in excludes (`node_modules`, VCS directories, VS Code local history, …), which could flood the index and agenda. `scimax db prune` removes files already indexed that the excludes now match.
- **Escape cancels an avy jump in org files** instead of starting an `Escape` chord.
- **Custom exporters** - A manifest that fails to parse is reported instead of silently skipped (#56), comments and trailing commas in `manifest.json` are tolerated, `#+LATEX_HEADER:` lines are passed to custom LaTeX templates, and a `#+LATEX_CLASS` naming an exporter no longer sends a nonexistent class to LaTeX.
- **Template headers** - Inserting a template no longer strips its `#+TITLE:` and other org keywords.
- **Cross-file heading links in HTML export** - `file:other.org::*Heading` links point at the heading's anchor instead of a 404.
- **Cancelled LaTeX build steps** are reported only once their process has exited.

### Changed

- **Avy-style jump commands rewritten** - Jump labels are now drawn *on top of* the text at their screen positions instead of being listed in a picker, and keystrokes are read straight from the editor (the extension takes over the `type` command for the duration of a jump), so there is no widget and the cursor never leaves the buffer. Labels are assigned nearest-first, so the closest targets get single-character labels; two-character labels narrow as you type, redrawing only the characters left to press. Every visible editor is labeled by default, so a jump can cross a split. Backspace undoes a keystroke, Escape cancels, and if another extension already owns `type` the session falls back to an input box. New settings `scimax.jump.timeoutMs|labelChars|allVisibleEditors|dimBackground|labelBackground|labelForeground`.
- **`scimax.jump.gotoWord` and `gotoSubword` now require a starting character** rather than treating it as optional. Labeling every visible word at once buried the text under labels exactly when it needed to be read.
- **Single-key bindings are suspended during a jump** via a new `scimax.jumpActive` context. A keybinding always beats the `type` dispatch, so the speed commands at headings, source blocks, LaTeX sections and environments, BibTeX entries, and the agenda buffer would otherwise swallow the label character.

### Added

- **Agenda buffer** (`C-c a v`) - A persistent, read-only full-window agenda like Emacs `org-agenda-mode`. `RET` jumps to the heading, `t` cycles its TODO state, `g` refreshes, `f`/`b` page, `.` returns to today, `q` closes.
- **LaTeX build profiles** - Named build sequences (e.g. lualatex + biber + a makeglossaries pass) from built-ins, `scimax.export.pdf.profiles`, or `latex-profiles.json` near the document, chosen per file with `#+LATEX_BUILD:` or `% !SCIMAX build =`. Used by org → PDF export and by `.tex` compiles. Project-local profiles are honored only in a trusted workspace.
- **LaTeX-class exporter routing** - The ordinary LaTeX/PDF exports pick a custom exporter when `#+LATEX_CLASS` matches `scimax.export.latexClassExporters` or names a loaded exporter, and `#+EXPORTER: <id>` (or `none`) selects one per file.
- **`scimax task`** - Project management from the CLI over the database: `next`, `list`, `who`, `show`, `path`, `done`, `assign`, and `files`, honoring `:DEPENDS:` and `:ORDERED:` blocking. The bundled scimax skill documents it.
- **Move a table cell** with `C-M-arrow`, alongside the existing row and column moves.
- **`literal-dollar` lint check** (#54) - Flags a literal `$` in prose (e.g. `$50,000`) that would open math mode in LaTeX export.
- **Custom exporters appear in the export dispatcher** (#56) - Loaded custom exporters are listed by name in the `C-c C-e` menu on digit keys, next to the built-in formats, instead of hiding behind a separate command. A `[!]` entry appears when an exporter failed to load.
- **Org headers for custom exporters** - A custom exporter that declares `keywords` now contributes an org template, listed in the template pickers under *Custom Exporters* and insertable with **Scimax: Insert Custom Exporter Header**: defaults filled in, required keywords left as `<<<PLACEHOLDER>>>`, and `#+LATEX_CLASS` included when a class routes to that exporter. An exporter can ship a real skeleton with a new `orgTemplate` manifest field (the CMU Memo example now does). Exporting with a required keyword missing warns and offers the header instead of writing `[NOT FOUND: to]` into the output.
- **`scimax.export.showExporterProblems`** - Lists every exporter directory that could not be loaded, with the reason, and opens the offending `manifest.json`. `scimax export --list-exporters` reports the same problems, and the searched directories when nothing is found.

- **Open External Terminal Here** (`scimax.openExternalTerminalHere`) - Opens your real terminal application in the current file's directory, alongside the existing "Open Terminal Here" (which uses VS Code's integrated terminal). Available from the editor tab and explorer context menus. Auto-detects an installed terminal per platform (iTerm, Ghostty, WezTerm, kitty, Alacritty, Warp, Terminal.app on macOS; x-terminal-emulator, gnome-terminal, konsole, xfce4-terminal and others on Linux; Windows Terminal, else `cmd.exe`), overridable with `scimax.externalTerminal.app|command|args`.
- **`scimax.ref.citationLinkStyle`** - Insert org-ref citations as bracketed org links, `[[cite:&key]]`, instead of the plain `cite:&key`. That is the form Emacs org-ref/scimax inserts, so files edited in both editors now look the same (#55). Citations carrying pre/post notes are always inserted bracketed, since a plain org link ends at the first space.
- **`scimax.ref.insertCitationForKey`** - Insert a citation for a given key. The hover popup's "Insert Citation" link pointed at this command, which was never registered (clicking it did nothing).

- **`scimax.jump.gotoHeading`** (`C-c j h`) - labels every visible heading, which in a folded buffer is most of the outline. The label covers the leading stars rather than the title, and the cursor lands at column 0 where speed commands are active. Headings are matched per language, so a `#` comment inside an org source block is not mistaken for one.
- **`scimax.jump.gotoCharTimer`** (`C-c j t`) - the `avy-goto-char-timer` equivalent: type any number of characters, and the labels appear when you pause.
- **`scimax.jump.listCommands`** (`C-c j ?`) - lists every jump command with its keybinding and description, read from the extension manifest so it cannot drift, and runs the one chosen.

## [0.6.0] - 2026-07-11

### Added

- **TODO task dependencies (simplified org-depend)** - A task declares what it depends on with a single `:DEPENDS:` property of `id:` links. Completing a task is **blocked** until every dependency is DONE (with a jump-to-blocker action), and completing a task **triggers** any dependent that becomes unblocked (notify + optional promote to a ready state). `:ORDERED: t` forces child tasks to be completed top-to-bottom. Cross-file, backed by a new `dependencies` index. Surfaced via a blocked/ready CodeLens, a **Dependencies** tree view, and dangling/cycle diagnostics. New commands `scimax.org.addDependency`, `scimax.org.gotoBlocker`, `scimax.org.showDependencies`, and settings `scimax.org.depend.enabled|readyState|autoPromote|showIndicators|hideBlockedInAgenda`. Documented in [`docs/03.5-task-dependencies.org`](docs/03.5-task-dependencies.org).
- **Project management** - `#+BEGIN: project-table` and `#+BEGIN: gantt` dynamic blocks build a task table and a Mermaid Gantt chart from `SCHEDULED`/`DEADLINE`/`EFFORT`/priority/`:DEPENDS:`/`:ASSIGNEE:` (dependency `after`-chaining, effort durations, milestones, per-assignee/parent swimlanes). People are `:person:` headings: `:ASSIGNEE:` autocompletes from them (with hover), and **New Person** captures one. A **task dependency graph** webview colors tasks ready/blocked/done. New commands `scimax.org.insertProjectTable`, `insertGantt`, `showTaskGraph`, `newPerson`, and setting `scimax.org.peopleFile`. Example project under [`examples/project-management/`](examples/project-management/). Documented in [`docs/03.6-project-management.org`](docs/03.6-project-management.org).
- **Entity selector (org as a contact/location manager)** - `scimax.org.pickEntity` fuzzy-picks a heading by tag or property and acts on it: insert an `[[id:…][Title]]` link, insert/copy a field (email, address, …), Email (mailto), Open in Maps, Open link (URL), or jump. Entity types are pure configuration (`scimax.org.entities`) — add Contacts, Locations, Reagents, Resources with no code; Contacts (`:person:`) and Locations (`:location:`) ship as defaults. An ad-hoc "By tag…/By property…" path selects any tag/property with zero setup. Documented in [`docs/03.7-contacts-and-locations.org`](docs/03.7-contacts-and-locations.org).
- **Granular addressing** - Anchors (`<<target>>`, `<<<radio>>>`, `#+NAME`) are indexed as addressable, cross-file link targets; object-level **back-links** surface via Find All References and a "← N references" CodeLens; orphan-link diagnostics flag internal links whose target was deleted (#46).
- **Dialog notes** - Capture decisions, questions, and comments as footnotes that are excluded from exports by default (#45).
- **CLI `tangle`** for extracting source blocks, plus multi-line emphasis, Lean syntax highlighting, and Tab-to-fold on source blocks.
- **Emacs-style `C-l`** recenter-top-bottom command, an **"Open in New Window"** editor command, and macOS commands to insert the current **Finder selection** or **Chrome tab** as an org link.
- **Set Property with fuzzy completion** - The Set Property command (speed key `P`, now also bound to `C-c x p`) fuzzy-matches existing property names and values — gathered from the current file and the index — while still allowing new ones, and works from anywhere in an entry (not only on the heading line).
- **Assign Task to Person** (`scimax.org.assignTask`) - A multi-select quick pick over the indexed `:person:` headings, fuzzy-matching on handle, name, role, or email, sets the enclosing entry's `:ASSIGNEE:` property. Existing assignees (from the property or `@tags`) are pre-selected, and clearing the selection unassigns.
- **Datetree capture granularity** - `scimax.capture.datetreeFormat` now works (previously registered but ignored). `file+datetree` capture targets can file entries by `day` (year → month → day), `week` (year → ISO week), or `month` (year → month). Week mode uses the ISO week-numbering year so early-January dates group under the correct year.

### Changed

- **Browse Indexed Files** lists files most-recently-edited first and preserves that order while you narrow the list.
- Custom exporters honor **`#+EXPORT_FILE_NAME`**.

### Fixed

- **`#+LATEX_CLASS: <exporter-id>` no longer fails with "File `<id>.cls' not found"** - A class naming a loaded custom exporter now routes to it even without an entry in `scimax.export.latexClassExporters`; there is no such `.cls` file, the exporter's own template supplies `\documentclass`. Map the class to `none` to force the built-in backend. Inserted headers use `#+EXPORTER: <id>`, which needs no configuration.
- **A custom exporter that fails to load no longer vanishes silently** (#56) - An invalid `manifest.json` was reported only as a `console.warn` nobody sees, so the exporter simply never appeared and the picker said "No custom exporters found". Load problems are now collected, logged, surfaced on reload, and listed by `scimax.export.showExporterProblems`; the "none found" message also lists the directories that were searched. Manifest errors name the file and the JSON complaint, a missing template says which file it looked for, and a `manifest.json` with comments or trailing commas (the usual hand-written mistake) is read with a warning instead of being rejected.

- **Citations written as org links (`[[cite:&key]]`) round-trip with Emacs** (#55) - Such a citation was parsed as an org-cite citation whose key was `&key`, so editing it (append a key, sort, transpose) rewrote it to `[cite:@&key]` and broke the link. It is now recognized as an org-ref citation, keeping its brackets and any link description. Bracketed `citep:`/`citet:`/`ref:`/`doi:` links also export correctly instead of degrading to a cross-reference, and clicking one opens the bibliography entry.
- **Appending to a plain `cite:&key` no longer eats the following text** - The pattern used by Insert Citation allowed spaces inside the key list, so `cite:&smith-2020 and more words here.` matched through `here` and adding a second key replaced the whole span. A plain citation now ends at the first space, as org itself parses it; notes with spaces belong in the bracketed form.
- **org-cite insertion uses org-cite style names** - `citet`/`citep`/`citeauthor`/`citeyear` were written as `[cite/citet:@key]`; they are now `[cite/t:@key]`, `[cite/p:…]`, `[cite/a:…]`, `[cite/y:…]`.

- **Editor responsiveness in org files** - Several fixes so editing and cycling TODO states in large files stay snappy: the assignee completion provider no longer registers space/colon as global trigger characters (removing per-keystroke completion work); the dependency tree view rebuilds only when visible and debounced; the save-triggered re-index queues embeddings for the background worker instead of generating them synchronously (a save no longer blocks on embedding the whole file); the blocked/ready CodeLens skips its per-heading whole-document scan when a file has no `:DEPENDS:`/`:ORDERED:` markup; dependency triggers run in the background; and people lookups are cached.
- **Add Dependency** now offers the current file's headings from the live buffer (not only the saved index), so unsaved/just-edited headings appear.
- **LaTeX export hardening** - Adversarial-input hardening plus fixes for longtable pagination, Unicode in code blocks, cross-references, inline math split across lines, table cells containing pipes inside math, and links/captions/tables/emphasis/blocks; non-ASCII characters are translated to LaTeX.
- Back-links CodeLens no longer renders a "no commands" placeholder on zero-reference headings; `~`/`=` inline markers no longer run past their span in highlighting; interior slashes are allowed in italic emphasis; the find-file path-traversal check is hardened; macOS Screen Recording permission errors from screenshot capture are surfaced.
- **Following a doc link no longer hides the target line** - `#+STARTUP: overview`/`fold`/`content` folding is applied ~100 ms after a file opens, which was collapsing the line you had just jumped to (via a `file:line` link, go-to-definition, or a search result) back out of view. Startup folding now unfolds around the caret and re-centers it when the file was opened at a specific position, matching Emacs where startup folding never hides point. It also no longer folds a different editor if you switch tabs during that delay.
- **Faster org tab switching** - Switching between large org files no longer stalls. The back-links CodeLens stopped clearing its cache (and re-running one database query per heading) on every editor activation — it now refreshes only on save, when reference counts can actually change — and the orphan-link and dependency diagnostics skip their rescan (including workspace-wide cycle detection) when the document text is unchanged since the last scan, coalescing rapid tab cycling through their existing debounce.
- **Stale Jupyter kernels no longer hang execution** - kernelspecs whose interpreter no longer exists (typically a registered venv kernel whose venv was deleted) are now skipped during kernel selection for a language. Starting a kernel whose process dies at launch now fails fast instead of reporting success and leaving `execute` waiting forever on a socket nobody answers, and a kernel that dies mid-execution rejects in-flight requests instead of leaving them pending.
- **Emphasis markers in technical notation no longer run away** - an unclosed emphasis opener (`*`, `/`, `_`, `+`) now styles at most the rest of its own line instead of everything up to the next blank line, and signed or plus-minus notation like `(+0.56)`, `(+-1)`, and `(+/-0.5)` no longer opens a strikethrough span. Closed spans, including hard-wrapped multi-line ones, highlight as before.
- **Configure Agenda Files no longer errors** (#47) - `Scimax: Configure Agenda Files` wrote to `scimax.agenda.files`, a setting that was unregistered when the agenda became a database view, so every add failed with "not a registered configuration". The command now appends the selected directories/files to `scimax.db.include` (the setting that actually drives the agenda) and triggers an incremental database refresh so items appear immediately. Single-file entries in `scimax.db.include` are now indexed too (previously only directories worked). Dynamic blocks with agenda scope (`clocktable :scope agenda`, `columnview :id agenda`) read the indexed file list from the database instead of the dead setting, and a leftover `scimax.agenda.files` value in settings.json now triggers the deprecated-settings toast pointing at `scimax.db.include`.
- **Broken command invocations** (repo correctness audit, same failure class as #47) - Several code paths invoked commands that were never registered, so the actions failed with "command not found": *Clear All Results* from scimax-ob delegated to a nonexistent `scimax.babel.clearResults` (now uses `scimax.org.clearAllResults`); following a `cite:`/`citep:`/`citet:` link at point invoked a nonexistent `scimax.citation.action` (now parses the keys and jumps to the entry via `scimax.ref.gotoCitation`); *Open in Dired* from the find-file panel invoked a nonexistent `scimax.dired` (now `scimax.dired.open`, which accepts an optional directory argument and skips the folder picker when given one); the post-screenshot inline-image refresh invoked a nonexistent `scimax.org.refreshInlineImages` (now `scimax.imageOverlays.refresh`, silently).
- **Phantom command-palette entries** - `Scimax: Insert Code Block`, `Scimax: Go to Next/Previous Code Block` were declared in package.json but never implemented, so picking them errored. Removed in favor of the real `scimax.ob.insertBlockAbove/Below`, `scimax.ob.nextBlock`, `scimax.ob.previousBlock` entries. `Scimax: Refresh Journal View` (`scimax.journal.refresh`) is now actually registered and refreshes the journal calendar.
- **Settings that existed in code but not in the Settings UI** - `scimax.capture.defaultDirectory`, `scimax.capture.showPreview`, `scimax.capture.openAfterCapture`, and `scimax.db.dirsPerSession` were read by the extension but never registered, so they were invisible in the Settings UI and flagged as unknown in settings.json. All four are now registered.
- **Settings that existed in the Settings UI but did nothing** - `scimax.db.maxFileSizeMB`, `scimax.db.maxParseSizeKB`, and `scimax.db.maxFileLines` were honored by the CLI but silently ignored by the extension (hardcoded defaults); they now flow into the indexer. `scimax.dired.defaultSort` and `scimax.dired.showHidden` now set the initial dired state. `scimax.manuscript.autoCompile` (always/if-needed/never/ask) now controls the compile-before-flatten prompt. The never-implemented `scimax.capture.autoSave` and `scimax.ref.autoDownloadPdf` config fields were removed.
- **Datetree captures never created their date headings** - a `file+datetree` capture into a file missing the `year`/`month`/`day` headings computed the scaffold but discarded it (nothing carried it to the writer), leaving an orphaned entry. The scaffold is now inserted, so the date tree is created as needed.
- **Zotero LaTeX citations honor the citation style setting** - inserting a citation in a LaTeX buffer read a nonexistent `scimax.ref.latexCiteStyle` setting and always fell back to `\cite`; it now uses `scimax.ref.defaultCiteStyle`.
- **Relative capture template paths resolved against a file** - when `scimax.capture.defaultDirectory` was unset, a relative `file:` in a capture template was joined onto the default capture *file* path (e.g. `~/scimax/notes.org/inbox.org`); it now resolves against that file's directory.
- **Invalid `scimax.dired.defaultSort` values** - a stale or misspelled value (e.g. `"date"`) is now validated against the allowed sort fields and falls back to `name` instead of being stored as an invalid sort state.

### Security

- **handlebars 4.7.8 → 4.7.9** - Clears the critical prototype-pollution / AST-type-confusion advisories affecting the custom-export template engine.

### Internal

- **Deflaked the test suite under parallel runs** - the parser benchmarks now measure CPU time instead of wall-clock time (parallel test files oversubscribe the CPU and inflated wall time past the 1.25x baseline tolerance), accumulating CPU time across repeated executions up to a fixed floor so platforms with a coarse CPU-usage clock (Windows, ~15.6 ms) no longer round a sub-millisecond parse down to zero (which had failed the Windows CI with `expected 0 to be greater than 0` and an `Infinity` scaling ratio). The Jupyter suite gets a 15s per-test timeout because most of its tests shell out to the multi-second `jupyter` CLI.
- **Regression tests for the correctness-audit fixes** - Added a manifest-consistency test suite (`src/__tests__/manifestConsistency.test.ts`) that fails the build if any invoked command is unregistered, any declared command is unimplemented, any setting read is undeclared, any registered setting is unused and not deprecated, or any `when`-clause context is undefined — preventing regressions of the whole #47 class. Added focused unit tests for the database size limits, cite-key parsing, capture path resolution, Zotero citation formatting, dired config seeding, manuscript compile-option resolution, and journal calendar refresh. To make the fixes testable, `extractCiteKeysFromPath` and `resolveCompileOption` were extracted as pure helpers.

## [0.5.1] - 2026-05-10

### Added

- **Beamer export backend** - New `scimax.org.exportBeamer`, `exportBeamerPdf`, and `exportBeamerOpen` commands generate LaTeX Beamer presentations from org files. Supports themes, color/font/inner/outer themes, columns, overlays (`\pause`, action specifications), notes, `\alert{}` for bold, aspect ratios, multi-line `#+BEAMER_HEADER` preamble, and tag/property frame configuration. Doc-level `#+OPTIONS: H:N` overrides the configured frame level. CLI: `scimax export <file> --format beamer|beamer-pdf`. New settings under `scimax.export.beamer.*` and demo at `examples/templates/org/beamer-demo.org`. Documented in [`docs/41-export-beamer.org`](docs/41-export-beamer.org).
- **Beamer aux-file cleanup** - Beamer-specific artifacts (`.nav`, `.snm`, `.vrb`, per-frame `*.<N>.vrb`) are removed after PDF compilation in CLI, manuscript compiler, and VS Code Beamer-PDF paths.
- **Per-level heading colors and tinted background bars** - Org headings now expose `orgHeading1`...`orgHeading6` semantic tokens with matching `scimax.heading1Background`...`scimax.heading6Background` workbench colors, plus a new `scimax.highlighting.headingBackgroundBars` setting (default `true`) that draws a whole-line tint behind each heading, fading at deeper levels.

### Changed

- **CLI database commands consolidated** - `scimax db sync` is the single daily-driver subcommand: it discovers, refreshes, and prunes in one pass over `scimax.db.include` ∪ journal ∪ `agenda.include` ∪ NotebookManager projects. `scimax db clear` wipes the index. The legacy `db reindex` and `db rebuild` subcommands print a migration message and exit. The VS Code command palette entry "Reindex Files" is renamed to **Sync Files**.

### Fixed

- **Speed commands not activating until cursor moves** (#44) - Context keys (`scimax.atHeadingStart`, `atSrcBlockStart`, `atLatexSectionStart`, `atLatexEnvironmentStart`) now refresh on activation, tab switches, and same-line edits — not only on selection-change. Opening an org file with the cursor already on a heading and pressing a speed key now works immediately.
- **Export parser: chained markup and multi-line math** - Three related fixes to the fast export parser. Emphasis border characters widen `PRE`/`POST` so chained markup like `=foo=/=bar=/=baz=` parses each span individually. Verbatim/code wins when an emphasis match strictly contains it. Display and inline math (`\[...\]`, `\(...\)`) switch to lazy matching so content may span newlines and contain bracketed groups like `\\[2pt]` or `\(E(\mathbf{x}_i)\)`. Paragraph-break rules are suspended while `\[...\]` is open.

### Infrastructure

- **Restored `registerCommandMarkupDecorations`** in `extension.ts` that had been dropped during a Dropbox/git resolution.
- **`.gitignore`** - Beamer demo build artifacts (`examples/templates/org/beamer-demo.{tex,pdf}`) are now ignored, matching the existing pattern for `test-features.*` and `tasks.*`.

## [0.5.0] - 2026-05-03

### Added

- **Custom TODO workflows** - Support multiple pipes (e.g. `TODO IN-PROGRESS | DONE CANCELLED`) and assign semantic colors per state, matching org-mode's full TODO grammar
- **"Exclude from Agenda" tab context action** - Right-click an editor tab to hide a file from the agenda view (still indexed for search)
- **Hover for Emacs-style command markup** - `~scimax.foo~`, `=scimax.foo=`, and similar markup now show command details on hover; markup colors are theme-independent (#43)
- **Full org-cite style/variant grammar in LaTeX export** - `[cite/style/variant: ...]` parses every documented org-cite style and variant combination and emits the right `\citestyle` (#42)
- **Stale-index activation prompt** - New setting `scimax.db.checkStaleOnActivation` (default `true`) checks on startup whether any indexed files changed on disk and offers a one-shot Refresh. Useful for catching Dropbox-synced edits made while VS Code was closed.
- **CLI `scimax export --exporter` flag** - Pass through to the custom-exporter pipeline so user-defined exporters work from the terminal
- **CLI `scimax project` management flags** - `--remove <path>`, `--cleanup` (drop projects whose paths no longer exist), and `--scan <dir>` (discover git/projectile projects under a directory)

### Changed

- **Sub/superscript default is now braces-only** - `H_2O` no longer renders the `2` as a subscript; you must write `H_{2}O`. Honors `#+OPTIONS: ^:{}` for parity with Emacs org-mode. Set `#+OPTIONS: ^:t` to restore the old behavior per file.
- **Database reindex renamed to refresh** - Command palette entry is now *Refresh Database (incremental)* (`scimax.db.refresh`); `scimax.db.reindex` stays registered as an alias so existing keybindings keep working
- **Agenda is now a pure view over the database** - Removed the duplicate file-scan path; agenda always reflects what's indexed. `rebuild` and `refresh` share one directory-collection helper that reads `scimax.db.*` exclusively.
- **Database agenda/todo/deadline commands collapsed to aliases** - `scimax.db.agenda`, `scimax.db.showTodos`, and `scimax.db.deadlines` now delegate to the corresponding `scimax.agenda.*` commands; one implementation, consistent behavior regardless of entry point
- **Word Count is org-aware and Unicode-friendly** - Strips org markup, handles non-ASCII text correctly; works on any buffer with selection-aware counting
- **org-ref hover and citation parsing** - Improved tooltip content and tolerance for pre/post notes, multi-key citations, and odd whitespace

### Fixed

- **Currency `$` no longer triggers math mode** - Sentences like "It cost $5 then $10" no longer render as a stray inline equation; LaTeX export polish for the same edge cases
- **Emphasis whitespace at boundaries** - TextMate grammar fix: `*bold *` and similar boundary cases now follow org-mode's rules
- **Equation regex** - Fixed a regexp that mis-handled certain equation patterns
- **Agenda after db clear/rebuild** - Agenda now refreshes automatically after the database is cleared or rebuilt, and recovers cleanly when the database initializes after activation

## [0.4.0] - 2026-04-14

### Added

#### Features
- **Markdown export with Pandoc** - Export markdown files to HTML, LaTeX, PDF, and DOCX via a new `scimax.markdown.export*` command family with an interactive export menu
- **Terminal navigation with CLI hyperlinks** - Open files produced by `scimax` CLI output directly from the integrated terminal
- **Fuzzy search for recent files** (`C-x b`) - Quick pick over recently modified org/md files tracked in the scimax database, ordered by mtime with relative-time labels. Replaces the built-in `quickOpenPreviousRecentlyUsedEditor` on `C-x b`
- **DWIM comment toggle** (`Alt-;`) - Emacs-style `comment-dwim`: toggles `# ` prefix on the current line, or adds/removes it across a selection based on whether all lines are already commented
- **Selection-aware word count** - `scimax.latex.wordCount` now works on any buffer, counts the current selection when one is active, and only strips LaTeX commands in LaTeX files
- **Agenda refresh status bar notification** - Brief status bar message when the agenda finishes refreshing

#### CLI
- `scimax journal` - Open, create, and navigate journal entries from the command line
- `scimax project` - Fuzzy-pick and switch projects from the command line

### Changed

- **LaTeX export**: restored the Emacs org-mode default package list (inputenc, fontenc, geometry, graphicx, longtable, wrapfig, rotating, ulem, amsmath, amssymb, capt-of, hyperref, booktabs, minted) with dedup guards against user-supplied preamble content
- `scimax.export.latex.defaultPreamble` default now loads `natbib` with `[numbers,super]` options plus `natmove`, and drops `hyperref` (emitted automatically by the backend)
- LaTeX compilation via `latexmk` now passes `-f` to continue past non-fatal errors
- LaTeX export: entities like `α`, `→`, and `\pm` now render in math mode where appropriate; improved table handling and image height support
- **Org-mode syntax reference** shipped with the scimax skill (v0.6.0) so Claude Code can answer org syntax and citation questions without web lookups

### Fixed

- **CLI LaTeX export** was producing `.tex` files without the default package list because the CLI never passed `preamble` to `exportToLatex`. VS Code export and `scimax export --format latex` now match
- **DOCX export**: relative bibliography paths are now resolved against the document's directory instead of the invoker's CWD, so DOCX export from subfolders or the CLI finds `refs.bib`
- **Agenda scanning**: stray `.org` backups under `~/Library/Application Support`, `~/Library/Caches`, `~/.Trash`, `~/AppData`, `~/.cache`, and `~/.emacs.d/{elpa,straight}` no longer leak into agenda views
- **Clock operations** no longer throw when a previously clocked-in file has been deleted
- **Clocking**: `LOGBOOK` drawer placement when clocking in on the final heading at end-of-file
- **Citation keys** may now contain `.`, `/`, and `+` (e.g., `doi:10.1021/ja.5b00123`)
- **Markup export**: removed the 500-character length cap on inline bold/italic/code/verbatim patterns that was silently dropping long spans
- **`org-store-link`** persistence and heading return behavior improvements
- **DWIM return on heading lines**: pressing Enter at column 0 of a heading like `* test` was routed through the list-item handler (the list regex matched `*` bullets at column 0) and fell through to VS Code's default Enter, whose `increaseIndentPattern` then indented the heading to `    * test`. Headings are now checked first, `*` bullets require leading whitespace in both the language configuration and DWIM regexes, and heading return bails out when the cursor is at column 0 so a plain newline inserts above the heading
- **Move-subtree trailing newline**: `scimax.org.moveSubtreeUp` / `moveSubtreeDown` used `Range(endLine + 1, 0)` to slice the subtree, which VS Code silently clamps to end-of-line when the final line has no trailing newline. The separator was dropped and output came out mashed like `* test3* test`. Switched to line-array collection joined with newlines
- **Inline `\s+` regex** in the PDF viewer webview template (`pdfViewerPanel.ts:1418`) was being clobbered to `/s+/` at runtime by an unnecessary backslash escape. Masked as a lint nit until the ESLint burn-down uncovered it

### Infrastructure

- **Release automation** - New `.github/workflows/publish.yml` fires on GitHub release, guards `package.json` version against the release tag, runs tests, publishes to the VS Code Marketplace via `vsce`, and attaches the VSIX as a release asset. Requires `VSCE_PAT` repo secret
- **`RELEASING.md`** checklist and release process documentation at the repo root, with a clean-working-tree check and a `[Unreleased]`-not-empty check added during finalization
- Database layer refactored so the CLI reuses `ScimaxDbCore` directly, sharing logic with the VS Code extension
- **ESLint errors down to zero** (122 fixed: `no-useless-escape`, `no-var-requires`, `ban-ts-comment`, `no-constant-condition`, `no-shadow-restricted-names`, `prefer-const`, `no-empty`, `no-control-regex`). 872 warnings remain as accepted policy debt (`no-explicit-any`, `no-unused-vars`). Enables a local pre-commit lint hook with no grandfathered debt
- **Makefile VSIX name** now derived from `package.json` version (was pinned to `0.3.1`), and `code --install-extension` passes `--force` so rebuilds over the same version actually replace the installed extension
- **`.vscodeignore` / `.gitignore`** now exclude root-level personal working files (`why-org-mode.*`, `archive/`) so they cannot leak into packaged VSIX builds
- **Lockfile sync**: `package-lock.json` was bumped to match `package.json` 0.4.0 so `npm ci` succeeds in CI and the publish workflow

## [0.3.1] - 2026-02-14

### Fixed

- **LaTeX export: duplicate packages** - Hardcoded "essential packages" (inputenc, fontenc, graphicx, hyperref, natbib) were duplicating packages from the `defaultPreamble` setting. All default packages now come solely from the user-configurable `scimax.export.latex.defaultPreamble` setting.
- **LaTeX export: org-ref v3 citations** - `cite:&key` was exporting as `\cite{&key}` instead of `\cite{key}`. Now correctly strips `&` prefixes and converts `;` separators to `,` for all citation commands.
- **LaTeX export: `bibliographystyle:` links** - `bibliographystyle:unsrtnat` was passing through as plain text. Now recognized by both parsers and correctly exports as `\bibliographystyle{unsrtnat}`.
- **Rectangle mark mode operation switching** - Invoking a different rectangle command while in mark mode (e.g., copy while in open mode) now executes the new operation instead of the old one
- **Rectangle mark mode immediate execution** - Rectangle commands execute immediately when invoked during mark mode, no double-Enter needed

### Added

- **Rectangle kill/copy to system clipboard** - Kill (`C-x r k`) and copy (`C-x r M-w`) now write rectangle contents to the system clipboard in addition to the internal rectangle register

### Changed

- `scimax.export.latex.defaultPreamble` default now includes `fontenc`, `hyperref`, and `natbib`

## [0.3.0] - 2026-02-04

### Added

#### Core Features
- **Link graph visualization** - Interactive graph view showing connections between org files
- **Plugin extension architecture** - Extensible system for Babel executors, export hooks, and block extensions
- **Calendar date picker** - Visual calendar for inserting deadlines and scheduling timestamps
- **Dired file manager** - Full Emacs-style file manager with standard keybindings
- **Find-file command** (C-x C-f) - Quick file navigation with create-new-file option
- **Space-separated fuzzy matching** in project picker for better file discovery

#### Export System
- **Custom exporter system** with Handlebars template support
- **Jupyter Notebook (ipynb) export** - Convert org files to Jupyter notebooks
- **DOCX export** via Pandoc integration
- **LaTeX manuscript flattening** for journal submission (single-file output)
- **Document template system** for consistent document creation

#### Reference Management
- **Zotero citation support** - Integration with Zotero library
- **CrossRef search command** - Search and insert citations from CrossRef
- **SOTA search** with query expansion and reranking for literature discovery

#### Integrations
- **Excalidraw integration** - Embed and edit Excalidraw diagrams
- **Database extension points** for knowledge graph applications

#### CLI
- `scimax db scan` - Batch scan and index directories
- `scimax db publish` - Publish org projects to static sites
- `scimax agenda` - View agenda from command line
- `scimax export` - Export files from command line

### Fixed

#### Security
- Parser crash vulnerabilities from malformed input (heading recursion, unclosed blocks)
- XSS vulnerabilities in HTML export (proper content escaping)
- Command injection in PDF export (removed shell: true)
- Predictable temp file names (now using crypto.randomBytes)

#### Stability
- Memory leaks and OOM crashes during large file indexing
- Database locking issues with concurrent access
- Windows path handling in multiple modules

#### Parser
- Heading extraction edge cases
- Source block detection with unusual delimiters
- Table formula evaluation errors
- Link parsing with special characters

### Changed

- Unified navigation keybindings across org/markdown/LaTeX modes
- Improved table formula system with better error messages
- Centralized logging system with module-specific loggers
- Database operations now use retry logic for transient failures
- Better error handling throughout with detailed logging

### Deprecated

- None

### Removed

- None

### Security

- API keys now stored in OS credential manager via SecretStorage
- LaTeX compilation uses `-shell-restricted` by default
- Parser has built-in limits to prevent DoS from malformed input
- SQL queries use parameterized statements throughout

## [0.2.0] - Previous Release

Initial tracked release with core org-mode features, Babel execution, journal system, and database-backed search.
