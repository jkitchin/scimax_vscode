---
name: scimax-projects
description: >-
  Project management over org-mode tasks with the scimax CLI: what to work on
  next, what is ready or blocked, who is overloaded, the critical path, marking
  tasks done and reporting what got unblocked. Covers :DEPENDS: and :ORDERED:
  task dependencies, :ASSIGNEE: and people, :EFFORT: totals, and project-table
  and gantt dynamic blocks. Use when the user asks what's next, what can I work
  on, what's blocked or ready, about a blocker or task dependency, who's working
  on something or overloaded, capacity or time away, project status, a Gantt chart or project table,
  the critical path, or wants to assign, unblock, reschedule or finish a task.
license: MIT
compatibility: Requires the scimax CLI (installed with the scimax-vscode extension) on PATH. Never uses Emacs.
metadata:
  version: "0.17.0"
  author: John Kitchin
allowed-tools: Bash(scimax:*) Bash(code --goto:*) Read Glob Grep Write
---

# Scimax project management

Task questions are answered with **`scimax task`** — never with `scimax project`,
which is only a folder registry with no task semantics.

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
2. Read [references/pm-reference.md](references/pm-reference.md) for the full `scimax task`
   command reference, how to pick the right project file, and the known limitations. Do not
   improvise database queries.

## Quick Reference

| Question | Command |
|---|---|
| What's next? | `scimax task next` |
| What's blocked? | `scimax task list --blocked` |
| What can X start? | `scimax task list --ready --assignee X` |
| Who's overloaded? | `scimax task who` |
| What's the long pole? | `scimax task path` |
| If I finish X? | `scimax task show X` |
| Mark X done | `scimax task done X` |
| Assign X to someone | `scimax task assign X <person>` |
| Move X's deadline | `scimax task deadline X <date>` (then `--shift`, `--shift-only`, `--no-shift`) |
| Which files have tasks? | `scimax task files` |

`scimax task next` already ranks and explains its recommendation — lead with it
instead of re-deriving one from a raw task list.

## Three things to get right

- **`scimax task done` refuses blocked tasks** by design, matching the editor's
  guard. Report the blockers; do not pass `--force` on the user's behalf.
- **Say what got unblocked.** After a `done`, the command reports newly ready
  tasks — that is usually the most useful part of the answer.
- **Pick the right scope.** The scope is global by default: every indexed file
  with tasks, so `task who` is the whole team's load across projects. Add
  `--local` (run in the project's folder) when the user means the current
  project, or `--file <path>` for one file. `scimax task files` lists the files.

Tasks without an `:EFFORT:` count as 0 days; `task who` reports them in an
`unestimated` column. Mention it rather than presenting a total as complete.

**Pass on the warnings.** `scimax task` prints warnings on stderr for an `:ID:`
defined twice and for dependency cycles (open tasks in a cycle can never
become ready), and shows dependencies on unknown ids as "(not found)". Report
these to the user; they are usually mistakes in the files.

`task who` is total open effort, not load over time. For load per week against
`:CAPACITY:` and time away, see "Capacity and the team view" in the reference
and point the user to **Scimax: Team View (Workload)** in VS Code.

**Move deadlines with `scimax task deadline`**, not by editing the file: it
lists the tasks that wait on it and moves the ones the user picks by the same
days. Run it once without `--shift` to show the plan, then ask.

## Display Conventions

List tasks as a numbered list with clickable links whose URI uses the absolute path:

```
1. TODO  XRD characterization   [project.org:42](vscode://file/Users/you/org/project.org:42)
```

When the user says **"open N"**, run `code --goto /absolute/path/to/file.org:LINE`.

## Writing tasks

For the org syntax of `:ID:`, `:DEPENDS:`, `:ORDERED:`, `:ASSIGNEE:`, `:person:` headings and
the `project-table`/`gantt` dynamic blocks, use the **scimax-org** skill. The agenda, search
and journal are in the **scimax** skill.
