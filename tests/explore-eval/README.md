# AI exploration evaluation

Measures how well the AI Task Generator's **Explore in a browser** mode works, so a change of model, prompt or page reader can be judged by numbers instead of impressions.

`site/` holds small back-office pages with the difficulties real ones have; `scenarios.mjs` says what the model is asked on each, how the outcome is checked, and solves each one with Playwright as a reference.

| Scenario | What makes it hard |
|---|---|
| `iframe-filter` | Shell with a drawer menu, the form in an iframe, labels in table cells, generated field names (`ctl00$txt1`), a read-only date filled by a calendar, a drop-down built from divs, "2 days ago" |
| `nested-menu` | Drawer menu with a collapsed group |
| `search-detail` | Search, open a detail, carry a value to another field |
| `confirm-dialog` | Native select and a confirmation dialog |
| `shadow-form` | Form inside a web component (shadow DOM) |
| `paged-table` | The row is on the second page of a table |
| `native-dates` | `type=date` fields: first and last day of this month |
| `tabs` | The field is on another tab |

Each page reports what it ended with (a filter applied, a record saved) to the evaluation's own web server. A run passes when every check passes. For values relative to today, the run must also note the rule in the recording (`valueRule`) and refining must compute the value in the task instead of typing the recorded date.

## Running it

```powershell
# The pages and checks themselves (no AI, no Botream server):
pnpm explore:eval -- --self-test

# The real thing: a Botream server with Settings → AI set up and a connected agent (tray app) on this machine:
pnpm explore:eval -- --server http://localhost:3000 --user admin --password <password>
```

| Option | Meaning |
|---|---|
| `--agent <name>` | The agent whose browser explores (default: the only online agent) |
| `--only <id,id>` | Some scenarios only |
| `--runs <n>` | Runs per scenario (models are not deterministic; 3 gives a fairer picture) |
| `--max-steps <n>` | Steps per exploration (default 40) |
| `--host <name>` / `--port <n>` | How the agent reaches the evaluation pages (default `localhost:8765`); use this machine's name for an agent elsewhere |
| `--no-refine` | Skip the refining check |
| `--label <text>` | Name of the run in the report (default: the model) |
| `--min <0..1>` | Exit with an error below this pass rate |

`BOTREAM_EVAL_SERVER`, `BOTREAM_EVAL_USER` and `BOTREAM_EVAL_PASSWORD` can replace the options. Clicks the explorer would ask about are allowed (the pages are only for this); a question for the person ends the run as a failure.

Reports go to `results/` (not in git): a `.md` table per run and the full `.json` with every check, turn and step count. Compare two models by running with each one set under Settings → AI.

The agent tests (`WebExplorerTests.The_evaluation_pages_show_the_model_what_their_tasks_need`) also open these pages and check that the page reader shows the model what it needs, without any model.
