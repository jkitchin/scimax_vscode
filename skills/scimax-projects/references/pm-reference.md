# Scimax Project Management Reference

Answer project questions — what's next, what's stuck, who's loaded — and move
tasks forward, through the `scimax task` command family.

## Scope

`scimax project` is **not** project management. It is a projectile-style folder
registry (`--add`, `--list`, `--scan`) that fuzzy-opens a directory in VS Code.
Never use it to answer task questions. Use `scimax task`.

A **task** is an org heading with a TODO keyword and an `:ID:` property:

```org
*** TODO XRD characterization
    :PROPERTIES:
    :ID: xrd
    :EFFORT: 2d
    :ASSIGNEE: liam
    :DEPENDS: id:synth
    :END:
```

| Property | Meaning |
|---|---|
| `ID` | Stable task id — the handle every command takes |
| `ASSIGNEE` | Person handle(s), space-separated; inherited by the subtree, and `@name` tags count too |
| `EFFORT` | Any effort unit: `2d`, `4h`, `90m`, `0:30` |
| `DEPENDS` | `id:a id:b` — must finish before this one |
| `ORDERED: t` | On a *parent*: its children run top-to-bottom |

Blocking comes from **both** `:DEPENDS:` and `:ORDERED:`. `scimax task` honors
both. Reading the `dependencies` table alone does not — it has no ORDERED edges —
so do not hand-roll SQL for readiness questions.

## Commands

```bash
scimax task next                 # what to work on now, ranked, with reasoning
scimax task list                 # open tasks; --ready --blocked --assignee X
scimax task who                  # workload per assignee
scimax task path                 # critical path through remaining work
scimax task show <id>            # one task: blockers + what it unblocks
scimax task done <id>            # mark DONE; refuses if blocked
scimax task assign <id> <who>    # set :ASSIGNEE:
scimax task files                # which files contain tasks
```

Every command takes `--file <path>`, `--local`, and `--json`.

**The scope is global by default.** Commands cover every indexed file with
tasks, so `scimax task who` is the whole team's workload across projects and
`scimax task next` ranks ready work everywhere.

- `--local` confines it to the task files under the current directory. Reach
  for it whenever the user is clearly asking about *this* project ("what's
  next here?", or the conversation is rooted in a project folder).
- `--file <path>` limits it to one file.
- `scimax task files` lists the files with task counts.

Dependencies are always resolved against every indexed task, whatever the
scope, so a task waiting on another project is blocked only while that task is
open. A dependency on an id no file defines keeps the task blocked and shows as
"(not found)". An `:ID:` defined twice prints a warning, and the first is used.
A dependency cycle prints a warning naming its tasks; report it to the user,
since open tasks in a cycle can never become ready.

## Answering questions

| The user asks | Run |
|---|---|
| "What's next?" / "What should I work on?" | `scimax task next` |
| "What's blocked?" | `scimax task list --blocked` |
| "What can Liam start?" | `scimax task list --ready --assignee liam` |
| "Who's overloaded?" | `scimax task who` |
| "What's the long pole?" | `scimax task path` |
| "If I finish X, what opens up?" | `scimax task show X` |
| "Mark X done" | `scimax task done X` |

`scimax task next` already ranks and explains — lead with its recommendation
rather than re-deriving one. It orders by deadline, then priority, then whether
the task sits on the critical path.

## Making changes

Writes edit the org file and reindex it immediately, so a follow-up query
reflects the change.

`scimax task done` enforces the same guard as the editor: a task with unfinished
blockers is refused (exit 1). **Do not reach for `--force` on the user's behalf.**
Report the blockers and let them decide.

After marking something done, say what it unblocked — the command reports this,
and it is usually the most useful part of the answer.

## Reporting

Use the skill's numbered list + `vscode://file/ABSOLUTE_PATH:LINE` convention so
the user can say "open N".

Lead with the answer, then the reasoning:

> Next up: **Synthesize perovskite samples** (@liam, 5d, scheduled Mon).
> It's one of only 2 actionable tasks and gates the 33-day critical path.

## Limitations — state these when they matter

1. **Index freshness.** Task files are read from disk, so edits count at once,
   but which files hold tasks comes from the index. A new project file needs
   `scimax db sync` before it shows up. `db scan` and `db sync` list the files
   they left out of the index and why (too large, excluded, failed); check
   that list when a project's tasks are missing.
2. **Effort math.** `days` are 8-hour days in any effort unit (`2d`, `4h`,
   `90m`, `0:30`); a shared task is split between its assignees, and tasks
   without an effort count as 0. `scimax task who` reports an `unestimated`
   column — mention it rather than presenting a total as complete.
3. **`ORDERED` covers direct children only.** Deeper descendants of an ORDERED
   parent are not chained.
4. **`done` does not add a `CLOSED:` timestamp** or run org's logging hooks, and
   it does not regenerate `project-table` / `gantt` dynamic blocks. Those refresh
   when the user next runs `C-c C-c` on the block in VS Code.

## Moving a deadline

Use `scimax task deadline <id> <date>`, never edit the `DEADLINE` line
yourself: the command also moves the tasks that wait on it, as `C-c C-d` does
in the editor.

```bash
scimax task deadline synth +3d               # plan only: lists what would move, writes nothing
scimax task deadline synth +3d --shift       # move it and every task listed
scimax task deadline synth +3d --shift-only xrd,paper
scimax task deadline synth 2026-12-15 --no-shift   # only this task
```

The date is `2026-12-15`, `friday`, `next monday`, ... or `+3d`, `-1w`, `+1m`,
which move the current deadline. The tasks listed are every unfinished, dated
task downstream, directly or through others, across files; they move by the
same days, keeping times, repeaters and warning periods.

1. Run it without a choice first and show the user the list (task, old and new
   dates). If nothing waits on the task, the command just moves it.
2. Ask which to move, then run it again with `--shift`, `--shift-only` or
   `--no-shift`. Do not pick `--shift` on the user's behalf.
3. Report what moved. A task that had no deadline gets one and moves nothing
   else.

`scimax task show <id>` also lists the tasks further downstream with their
dates, for "what does this affect?".

## Capacity and the team view

`scimax task who` sums open effort per person; it does not compare it with
anyone's capacity or spread it over weeks. For "who is overloaded *when*",
point the user to **Scimax: Team View (Workload)** (`scimax.team.view`) in
VS Code: each person's planned hours per week against their `:CAPACITY:`,
across every project, with weeks away hatched. It reads:

```org
* Kwame Osei                                  :person:
  :PROPERTIES:
  :NICK: osei
  :CAPACITY: 40h/week
  :END:
** Away
   <2026-12-21 Mon>--<2027-01-01 Fri>
```

`:CAPACITY:` takes `32h/week`, `32h`, `4d/week`, `80%` (of 40 h), `0.5` or a
plain number of hours. Time away is a subheading of the person titled `Away...`
or tagged `:away:`, with a date or date range. Each task's effort is spread over
the working days between its `SCHEDULED`/dependencies and its `DEADLINE`, as
the Gantt chart lays it out. When the user asks to set a capacity or record
time away, edit the person's heading in their people file this way.

## Escape hatch

For questions the commands do not cover, query the index directly:

```bash
DB=$(scimax db stats 2>/dev/null | sed -n 's/.*Database: //p')
sqlite3 "$DB" "SELECT json_extract(properties,'\$.ASSIGNEE'), COUNT(*)
  FROM headings WHERE properties LIKE '%ASSIGNEE%' GROUP BY 1;"
```

Task properties live in the `headings.properties` JSON blob; explicit edges are
in `dependencies` (`from_id` → `to_id`). Remember ORDERED edges are absent there.
