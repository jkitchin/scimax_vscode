# Presentations: Marp and the scimax presenter toolkit

Load this when the user wants to make, convert, build, present or fix a slide deck.

## Which tool

| Need | Use |
|---|---|
| Slides from an org file, LaTeX-heavy, printed handouts | org → Beamer: `scimax export slides.org --format beamer-pdf` |
| A lecture or talk in the browser: animations, live widgets, editable Python, pen/laser/notes while presenting | **Marp** Markdown built with **`scimax marp build`** (below) |
| An editable PowerPoint for someone else | Marp `--pptx` (slides become images) or python-pptx |

The rest of this file is about Marp.

## Marp basics

A deck is one Markdown file. The front matter switches Marp on, and `---` on its own line separates slides:

```markdown
---
marp: true
theme: default          # default | gaia | uncover | scimax | a custom theme (see below)
paginate: true
presenter: true         # presenter tools (see below); always include it in a new deck
size: 16:9              # 1280 x 720 slides
math: katex             # $inline$ and $$display$$
transition: fade        # slide transitions in the HTML output
footer: My course · Lecture 3
---

<!-- _class: lead -->
<!-- _paginate: false -->

# Title slide

---

## A content slide

- One idea per slide, at most ~6 bullets of ~10 words
- ![width:500px](figures/plot.png)

<!-- Speaker notes: an HTML comment that is not a directive. -->
```

**Directives:**
- `<!-- class: x -->` applies to this and every later slide, and `<!-- _class: x -->` to this slide only. The same goes for `paginate`, `footer`, `header`, `backgroundColor` and so on.
- Front-matter keys are global.

**Images:**
- `![width:600px](a.png)` sets the size.
- `![bg](a.png)` makes a full background, and `![bg right:40%](a.png)` a split layout with the image on the right.
- `![bg contain](a.png)` fits the image without cropping.

**Fit and layout:**
- `<!-- fit -->` before a heading shrinks it to fit.
- Columns and cards need raw HTML (`<div style="display:flex">…</div>`), which requires `--html`.
- Leave blank lines between the HTML and any Markdown inside it.

**Scimax theme:** `theme: scimax` ships with Scimax (blues of the crystal Scimax unicorn with amber accents, laid out like orgmode.org: deep blue headings, amber h3, grey-blue quote cards, blue header band). Classes: `lead` (centred title slide on pale faceted crystal), `invert` (white on dark faceted crystal, for section slides), `stars` (Org's `*`/`**` before headings). `scimax marp build` and the VS Code exports include it with no `--theme-set`; a custom theme can `@import 'scimax';`.

**Custom theme:** a CSS file that starts with `/* @theme name */` and usually `@import 'default';`. Use it with `theme: name` in the front matter, and build with `--theme-set path/to/theme.css`. Style `section` (the slide), `h1`/`h2`, and classes you assign with `_class`. Two traps when extending the default theme:
- **Content sits too low.** The default theme sets `align-content: safe center` on `section`, which Chrome applies to block layout, so content ends up vertically centred. Add `align-content: start` to your `section` rule.
- **`section::before` collapses.** It's the default theme's clearfix (`display: table`), so a decorative `::before` band needs `display: block` and an explicit height.

**Marp CLI pitfalls** (only relevant when calling `marp` directly; `scimax marp build` handles them):
- **Pass `--no-stdin`.** Without it, Marp waits on stdin forever when there is no terminal (under `make`, a background shell, or Claude Code).
- **Put the input file before `--theme-set`.** That option takes several values and swallows a following `slides.md`, and then Marp just prints its help.
- **Raw HTML needs `--html`.** That covers `<div>`, `<iframe>` and `<script>`. A plain Markdown preview, or Marp for VS Code without HTML enabled, shows such HTML as text.
- **`--allow-local-files`** is needed for local images in PDF/PPTX output.
- **PNG previews of every slide:** `marp deck.md --images png -o out/s.png`. These are good for checking layout, but iframes render blank in them.

## The scimax customization: `scimax marp build`

`scimax marp build` turns any Marp deck into **one self-contained HTML file with presenter tools**. The slides need no changes and no script tags. It is the same build as the VS Code extension's HTML export, with the scripts that ship in the extension (it replaces the old standalone `marp-present` tool).

- **Command:** `scimax marp build`, part of the scimax CLI. Marp CLI comes from `marp` on the PATH, else `npx` (downloaded the first time).
- **Fallback:** if `scimax marp` is not available, build with plain Marp CLI instead and mention that the presenter tools are missing.

```bash
scimax marp build talk.md                       # -> talk.html (one file: email it, open it offline)
scimax marp build talk.md --open                # build and open in the browser
scimax marp build talk.md -o build/talk.html    # choose the output file
scimax marp build talk.md --pdf                 # also talk.pdf (plain Marp PDF, not bundled)
scimax marp build talk.md --plain               # plain Marp HTML, no presenter tools
scimax marp build talk.md -- --theme-set theme/custom.css    # args after -- go to Marp
scimax marp build talk.md --json                # result as JSON (missing files, web refs, offline issues)
```

**Front matter it reads:**

| Key | Effect |
|---|---|
| `presenter: true` | Adds the tools. The build adds them anyway, but VS Code's Present and HTML export only do with this key, so put it in every new deck |
| `presenter: false` | Leaves the tools out |
| `presenter: offline` | Embeds Pyodide and the packages the `run` cells import, so cells run with no network (see Offline Python) |
| `timer: 20` | A talk timer in the corner: `20` minutes, or `20m`, `45:00`, `1h30m`, `90s` |
| `python-files: [data/, results.json]` | Extra data files or folders for the Python cells (see Data files) |
| `lang: de-DE` | Language for live captions |

**What the build does:**
- It runs Marp with `--html --allow-local-files --no-stdin`, plus an engine plugin for runnable Python cells. Marp runs from the deck's folder, so relative paths and any `.marprc` apply.
- It inlines everything local into the HTML: images (including `![bg]`), `<iframe src="local.html">` pages (as `srcdoc`, with their own CSS, JS and data), scripts, stylesheets, and KaTeX fonts (downloaded once, cached in the extension's global storage).
- After the build, it lists files it could not find and any remaining web references, as `deck.md:LINE: message`.
- It embeds a copy of the Markdown and a pristine base64 copy of the page, which the `s` key uses to save an annotated copy.
- The file is about 2.3× the size of its content, typically 1–4 MB.

**From a Makefile:** `html: ; scimax marp build slides.md -- --theme-set theme/x.css`, or list the theme under `themeSet` in a `.marprc.yml` next to the deck (the build passes those themes along with the bundled ones).

### Presenter tools (tell the user these when you hand over a deck)

| Key / action | What it does |
|---|---|
| arrows, `f`, `p`, `o` | Marp: change slides, fullscreen, presenter view, overview |
| `a` | Annotate: pen on (and the Annotate row); `a` again ends it · `1`–`5` colours red, blue, green, black, yellow highlighter |
| `r` / `R` | Stroke eraser (removes whole strokes) / eraser that rubs out exactly the ink under it |
| `z` · `c` / `C` | Undo this slide's last ink change · clear this slide / every slide |
| `l` | Laser pointer (`1`–`5` pick its colour) |
| hold mouse button | Spotlight: darkens everything except a circle at the cursor |
| `n` | Sticky note at the mouse: Markdown, rendered when you click away |
| `h` | This slide's Markdown in a panel that follows the slides, with Copy |
| `t` / `T` · `+` / `-` · Alt+T | Start or pause / reset the talk timer · add / take off a minute · type a new time |
| `e` / `E` | Start or pause / reset this slide's exercise countdown |
| `b` / `w` | Black / white screen; again, Esc or a click returns |
| `x` | Zoom: drag a box (or click) to magnify; `x` or Esc zooms out |
| `g`, or a number then Enter | Go to a slide by number or by words from its title or text |
| `d` · `N` | Edit the slides' text and layout in place (the HTML, not the Markdown) · new blank slide after this one |
| `v` | Live captions (Chrome/Edge speech recognition); right-click → Save transcript… |
| `V` · `M` | Record the talk as a video (opens the Microphone window first) · Microphone panel |
| right-click | A menu with every tool and its key; Shift+right-click gives the browser's own menu |
| `s` | Save a **standalone copy** with ink, notes and edits, `<deck>-annotated.html` |
| `m` | Save the Markdown with the ink as inline SVG, `<deck>-annotated.md` |
| `S` / `i` | Save / load ink and notes as JSON (or drop the file on the deck) |
| Cmd/Ctrl+P | Print → Save as PDF with ink and notes, as vector graphics |

PageUp and PageDown (what clickers send) always change slides, even while editing a cell.
Right-click → *Save a copy that works offline…* in a `presenter: true` deck saves
`<deck>-offline.html` with Python inside (it needs a connection while saving).

**How annotations behave:**
- Ink and notes belong to their slide and are stored relative to it, so they survive resizing and fullscreen.
- They are kept in localStorage, so they also survive a reload.
- Keys typed in a note or code cell stay there.
- Note Markdown is sanitized: raw HTML shows as text, and unsafe links are dropped.

**Extending it:** the presenter is a small core (`presenter/core.js`) plus one file per tool in
`presenter/features/` (ink, laser, spotlight, notes). A new tool is one file that calls
`MarpPresent.feature({name, keys, menu, init, data, …})`, and the core wires it into keys, the
right-click menu, storage, all save formats and printing. Live Python cells register this way too.
See "Writing a feature" in the toolkit README, which has a worked example: a talk timer.

### Live Python cells

Add `run` to a fenced block. During the talk it becomes an editable CodeMirror cell, with Pyodide (Python 3.14) running in the browser:

````markdown
```python run hidden
import numpy as np, matplotlib.pyplot as plt     # setup: not shown; keep it light
```

```python run
x = np.linspace(0, 10, 101)
plt.plot(x, np.sin(x))
```
````

**Running and output:**
- Shift+Enter or ▶ runs a cell and leaves the editor; Ctrl/Cmd+Enter runs it and keeps editing. Esc leaves without running, ↺ restores the original code, and ⟲ restarts Python.
- Output shows printed text, tracebacks (with the failing lines, as Jupyter does; errors are meant to stay visible for teaching), the last value and matplotlib figures. A DataFrame (anything with `_repr_html_`) shows as a table, and `display(obj)` works as in Jupyter.
- `input()` shows a text box under the cell and returns the answer as a string; Esc raises `EOFError`. It needs Chrome or Edge (WebAssembly JSPI) and gets no input in a `hidden` cell.
- One Python is shared by the whole deck, like a notebook.
- In VS Code, `C-c C-c` in a `run` cell runs it in a Python panel beside the deck with the same Pyodide, so code that works there works in the talk. Use it (or *Run All Python Cells*) to check cells while writing.

**Flags:**
- `run auto` runs when its slide is first shown.
- `run hidden` is setup code that runs before any other cell. Every run waits for it, so keep it light.

**Packages are never embedded:**
- Pyodide packages (numpy, scipy, pandas, sympy, scikit-learn, …) load on `import`.
- `%pip install seaborn` installs from PyPI, and a failed import is tried once from PyPI.
- `import pycse` uses the pycse-book recipe, which mocks jax.
- Running needs internet; editing works offline.

**Data files:** the browser cannot read the disk, so the build puts the files the cells read into the HTML and writes them into Python's file system at the same relative path when Python starts. Any path a cell names in quotes, relative to the deck (`"data.csv"`, `"data/run1.csv"`, `"../x.csv"`), comes along by itself; absolute paths never do. For a name the code builds (`os.path.join("data", name)`), list the file or folder in `python-files:`. Files over 25 MB are left out. The build reports how many it added and any listed file it could not find. Writes from a cell are never saved to disk.

**Offline Python (`presenter: offline`):** Pyodide and the packages found in the `run` cells' top-level `import` / `from` lines (with dependencies) go into the HTML. About 12 MB for Python alone, 35–45 MB with numpy, matplotlib and pandas. Import a package that is only used later in a `run hidden` cell so it is included. `%pip` and packages outside Pyodide (pycse, seaborn) still need a network. In VS Code, *Scimax Marp: Check for Offline Use* lists in Problems everything in a deck that would need a connection.

**Warm-up:**
- When the deck opens, Python downloads in the background, the setup cells run, and every cell's imports and installs are prefetched without running your code. Heavy cells (`%pip`, pycse) go last.
- Cell bars show *preparing Python…*, then *Python ready*.
- First runs then take about 0.3 s instead of 15–40 s.
- A Run jumps the queue, but it can't interrupt the prefetch job already in progress.

**Fitting:**
- A cell never grows past the room left on its slide. The editor and output scroll inside it.
- Plots shrink to fit; click a plot for full size, and click again to fit.

**In static output:** the static HTML and the PDF show ordinary highlighted code, and `hidden` cells are left out.

### Interactive widgets (iframes)

For explorables (sliders, animations, step-through demos):
- **The pattern:** write each one as a small standalone HTML page using vanilla JS and SVG, then embed it with `<iframe class="w" src="interactive/x.html">`. `scimax marp build` inlines it, with its scripts.
- **Data:** put numbers computed in Python into `interactive/data/x.js` as `window.X = {...}` and load it with `<script src>`. Use a script rather than `fetch()`, because `fetch()` fails from `file://`.
- **PDF fallbacks:**
  1. Screenshot each widget with headless Chrome. Add a `?static` URL mode that renders the final state with no animation.
  2. Add `<img class="fallback">` next to each iframe.
  3. Swap them with `@media print { iframe { display: none } img.fallback { display: block } }`.
- **Example:** `discopt-plugins/doe-book/doe-slides` is a full example. It has 12 widgets, a custom theme, verified code snippets in `code/*.py`, and a Makefile.

## Countdowns, hidden slides and notes

````markdown
```countdown 3:00
Discuss with your neighbour: *which step is rate limiting?*
```
````

A `countdown` fence is a countdown box on the slide (first line the time, rest a Markdown
label; `e` starts it). An HTML comment that is not a directive is a speaker note. A hidden
slide (left out of the show and every export, kept in the file) is wrapped as
`<!-- scimax-hidden` … `scimax-hidden -->`, with any `-->` inside written as `-\->`.

## Video, sound and web pages

Raw HTML works in a `presenter: true` deck:

```markdown
<video src="media/talk.mp4#t=95,120" poster="media/talk.jpg" controls></video>
<audio src="media/clip.m4a" controls></audio>
<iframe src="https://www.youtube-nocookie.com/embed/VIDEO_ID?start=90"
        width="768" height="432" allowfullscreen></iframe>
<iframe src="https://docs.google.com/document/d/DOC_ID/preview" style="width:100%;height:470px"></iframe>
```

- Paths are relative to the deck; `#t=95,120` plays 1:35 to 2:00. `autoplay muted loop` plays while the slide is shown. Leaving a slide pauses its media.
- YouTube needs the `/embed/VIDEO_ID` form. From a file (Present, `deck.html`) YouTube refuses to play ("Error 153"), so the frame shows a thumbnail that opens the video on YouTube; tell the user.
- Google Docs/Sheets/Slides: replace `/edit…` with `/preview` and share as "anyone with the link". Sites that send `X-Frame-Options` show an empty box; link to them instead.
- Canvas pages (Excalidraw, Desmos, PhET, 3Dmol.js, maps) look blurred in a plain iframe. Draw the frame at 150% and scale it back: in front matter `style:` add `.sharp { position: relative; overflow: hidden; } .sharp > iframe { position: absolute; top: 0; left: 0; width: 150%; height: 150%; border: 0; transform: scale(0.6667); transform-origin: 0 0; }`, and use `<div class="sharp" style="height:470px"><iframe src="…"></iframe></div>`.
- The build embeds movies and sound (base64, a third larger), so shrink long ones first: `ffmpeg -i in.mp4 -vf scale=1280:-2,fps=15 -crf 30 -tune stillimage out.mp4`. Web pages stay online. PDF and PPTX show a movie's poster and an empty box for a web page.

## Writing slides in org

`scimax export talk.org --format marp` writes `talk.md`; `scimax marp build talk.org` also builds the HTML. `#+INCLUDE` is expanded, the `scimax.export.marp.*` settings apply, and `#+EXPORT_FILE_NAME` and `-o` are honoured. Edit the org file, never the generated `.md`.

| Org | Marp |
|---|---|
| `#+TITLE:`, `#+AUTHOR:`, `#+DATE:`, `#+SUBTITLE:` | Front matter and a `lead` title slide |
| `*` and `**` headings | Slides (`headingDivider: 2`) |
| `***` heading | A section revealed in one step |
| `****` and deeper | List items `**Heading:** first paragraph` |
| `-`, `+` and `1.` lists | Lists revealed one item at a time |
| `#+begin_notes` or a `:NOTES:` drawer | Speaker notes |
| `#+begin_countdown 3:00` | A countdown |
| `#+begin_export marp` (or `md`, `html`) | Copied as is |
| `-----` | An explicit slide break |
| `[[cite:&key]]`, `#+BIBLIOGRAPHY:` | Pandoc citations numbered per slide, `bibliography:` front matter |
| `[[file:talk.mp4#t=95]]`, `[[file:clip.m4a]]`, a bare YouTube link | `<video>`, `<audio>`, an embedded player (a link with a description stays a link) |
| `[[marp:other.md::5][Talk]]` | A link to another deck |
| `:noexport:` tag, `COMMENT` | Left out |

| Keyword | Effect |
|---|---|
| `#+MARP_THEME: scimax` | `theme:` |
| `#+MARP_PRESENTER: offline` | `presenter:` (`nil` for none) |
| `#+MARP_<X>: v` | Any other front matter key, camelCased (`#+MARP_SIZE: 4:3`, `#+MARP_HEADING_DIVIDER: 1`) |
| `#+MARP_FRONT_MATTER: key: value` | A raw front matter line |
| `#+MARP_STYLE: section { … }` | `style:` CSS for this deck |
| `#+MARP_CSS: tweaks.css` | The file's CSS copied into `style:` (repeatable, before `MARP_STYLE`) |
| `#+OPTIONS: marp-title-slide:nil marp-fragments:nil` | No title slide / no step-by-step reveals |

Per slide: `:MARP_CLASS: invert`, `:MARP_FIT: t`, any `:MARP_<X>:` local directive, and a `:hidden:` tag. Source blocks honour `:exports`; `:run t` (or `auto`, `hidden`) makes a live Python cell, and `jupyter-python` becomes `python`. `#+ATTR_MARP: :bg right:40% :width 300px` sets image options, and `#+CAPTION:` adds an italic line under an image.

## Posters

A conference poster is a **one-slide Marp deck** with a theme whose `@size` is the poster. The same tools build it, preview it in VS Code and present it, and `--pdf` gives a PDF that prints at full size. A working 34 x 46 in example (`@size poster 3264px 4416px`) is `examples/scimax-poster` in the scimax_vscode repo.

**Size.** Marp works in CSS pixels at 96 px/in, so give the theme `@size <name> <W>px <H>px` and set the same `width`/`height` on `section`; the front matter then says `size: <name>`.

| Poster | `@size` |
|---|---|
| 33 x 48 in (portrait) | `@size poster 3168px 4608px` |
| 36 x 48 in (portrait) | `@size poster 3456px 4608px` |
| 48 x 36 in (landscape) | `@size poster 4608px 3456px` |
| A0, 841 x 1189 mm | `@size poster 3179px 4494px` |

**Theme** (`poster.css`), registered in a `.marprc.yml` next to the deck so Marp CLI, `scimax marp build` and the VS Code preview, thumbnails and Present all find it with no `--theme-set`:

```css
/*!
 * @theme my-poster
 * @size poster 3168px 4608px
 */
@import 'scimax';                 /* or 'default' */

section {
  width: 3168px; height: 4608px;
  padding: 0; font-size: 42px; line-height: 1.35;
  align-content: start;           /* the default theme centres content vertically */
  display: flex; flex-direction: column;
}
section::before { display: none; } /* drop the scimax header band */
```

```yaml
# .marprc.yml
themeSet:
  - ./poster.css
```

```markdown
---
marp: true
theme: my-poster
size: poster
paginate: false
presenter: true
---
```

**Type scale.** A poster is read from 1 to 2 m away. About 42 px body text, 54 px subheadings, 80 px section headings and 150 to 200 px for the title read well at 33 x 48 in (roughly 2.5 times a 1280-wide slide). Shrink a section's text before the body goes below about 36 px; cut words instead.

**Layout** is raw HTML around Markdown (leave a blank line between a tag and the Markdown inside it). The pattern that works: a title `.banner` (logo, `# title`, authors, a QR code `<img>` to the paper or repo), an optional one-paragraph `.lede`, a `.grid` of `.col` columns (`display: grid; grid-template-columns: 1fr 1fr 1fr`) each holding `.card` boxes with an `## heading`, and a `.foot` strip. Give the last card of each column `flex: 1` (a `.grow` class, with `.col { display: flex; flex-direction: column }`) so the column bottoms line up. Images in cards should be `width: 100%`.

**Build:** `scimax marp build poster.md --pdf` makes `poster.html` (presenter tools: pen, notes and zoom on the poster) and `poster.pdf` at full print size. Embedded screenshots make the HTML large (10 MB or more), so treat both as build output. A Makefile rule:

```make
poster.html: poster.md poster.css .marprc.yml
	scimax marp build poster.md --pdf
```

**Check the fit** before printing: nothing may run past the bottom of `section` (the last child's bottom ≤ the poster height in slide coordinates), and no card may overflow its column. A small PNG is a quick look: `marp poster.md --no-stdin --images png --image-scale 0.25 -o preview.png` (run from the deck folder so `.marprc.yml` applies).

## Making a deck: workflow

1. **Outline first.** Write about one slide per 1.5–2 minutes, so roughly 30 slides for an hour. Give each section the same structure, for example question → premise → case study → code.
2. **Write the deck** with a custom theme if it has sections (a colour per section, badges, `_class: divider` section openers). Keep text density low, since slides are visual aids.
3. **Make every code snippet real.** Keep runnable copies in `code/*.py`, check them with `make check` or similar, and paste them into slides. Or use `python run` cells.
4. **Build with `scimax marp build`.**
5. **Verify the layout:**
   - Render PNGs (`marp --images png`) and look at contact sheets.
   - Check overflow in the browser: for each `section`, the bottom of the last child should be ≤ 700 px in slide coordinates. Ignore KaTeX SVG paths.
   - Check that the widgets load (iframe `contentDocument` has SVG nodes) and that clicking every button throws no console errors.
6. **Hand over** with the key table above. For a deck with Python cells, say whether they need a network (`presenter: true`) or run offline.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `marp` hangs | Missing `--no-stdin` |
| Marp prints its help and builds nothing | The input file comes after `--theme-set`; put the file first |
| `<script>`/`<div>` shown as text | The output wasn't built with `--html`, or a plain Markdown preview is being used |
| Content vertically centred / colour band missing | The default theme's `align-content` / `::before` clearfix; see Custom theme |
| Python cell: "could not start" | No internet (Pyodide comes from jsdelivr); use `presenter: offline` |
| `FileNotFoundError` in a cell | The path is built at run time; list it in `python-files:` |
| `input()` stops with a message | The browser lacks JSPI; present in Chrome or Edge |
| YouTube shows "Error 153" | Expected from a file; the thumbnail opens it on YouTube |
| An iframe of Desmos, PhET, … looks blurred | Use the 150% `.sharp` frame above |
| Text or plot cut off at the slide bottom | Rebuild with `scimax marp build`: cells fit the slide. Plain HTML still overflows, so split the slide |
| Poster built at 1280 x 720 | The theme has no `@size`, the front matter has no matching `size:`, or the theme is not in `.marprc.yml` / `--theme-set` |
| Widget blank in PDF | Iframes don't print; use the fallback-image pattern |
| `s` saves Markdown instead of HTML | The deck wasn't built with `scimax marp build` (no embedded copy) |
