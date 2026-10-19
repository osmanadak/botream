# Running tasks

You start a task from the editor, follow it live in the web app and on the agent's screen, and find every run afterwards under **Executions** with its log, outputs and, when it failed, the details of why.

## Start a run

Open the task in the editor and click **Run** in the toolbar. The **Run** dialog opens, titled with the task's name.

> **Note:** Agents run the saved task. If you have unsaved changes, save first (Ctrl+S): the editor reminds you with *Save your changes first*.

### What the editor runs

The editor runs what it shows:

- In your **local** workspace, the run uses your local copy (the dialog title ends with *(local copy)*). Tasks it calls with `runtask` also use your local copies where you have them, else their public versions.
- In the **public** workspace, the run uses the current public version.

Executions record which one ran: the history shows *v3*, *Local copy of v3* or *Local copy* (for a task never pushed). Schedules and triggers always run the public version. See [Versions and workspaces](versions.html).

### Choose the agent

The **Agent** list offers:

- **Any available agent (N online)**: the run goes to the first idle, online and approved robot agent, or a workstation of your own.
- A specific agent. Each agent shows its status, and workstation agents are tagged **Workstation**; agents that are offline, busy or not approved (*Not approved*), and other people's workstations, cannot be chosen. See [Who may use an agent by hand](agents.html#who-may-use-an-agent-by-hand).

When no agent is online, **Run** is disabled and the dialog says *No agent is online. Start the Botream Agent on a machine first.* For how agents are picked, see [Agents](agents.html#how-a-run-picks-its-agent).

> **Note:** Agent groups are used by [schedules](schedules.html) and [triggers](triggers.html). A run from the **Run** dialog goes to one agent or to any available agent.

When the trial or the license has expired, the dialog says so and **Run** is disabled until an administrator uploads a new license under **Administration → Licenses**.

### Fill in the inputs

If the task declares inputs (`input --name:... --type:...`), the dialog lists them under **INPUTS** with their type. Default values are filled in; required inputs without a default must be entered. Boolean inputs offer **Yes (true)** and **No (false)**.

```botream
input --name:invoiceDate --type:datetime --required:true
input --name:maxInvoices --type:number --default:50 --required:false
```

Click **Run** to start.

### While it runs

The editor is covered by a small card saying *Starting the task…*, then which task runs on which agent, with the elapsed time:

- **Cancel** stops the task on the agent.
- **Watch the live log** opens the execution page.

When the run ends, the card closes and a notification shows the result. On the agent machine, the progress window shows the current command and lets someone pause or stop the run (see [Agents](agents.html#watching-a-run-on-the-machine)).

> **Tip:** To start at a later command, use **Run from here** in a block's menu, or **Debug** to stop at breakpoints. See [Debugging](debugging.html).

## Execution history

**Executions** lists every run, newest first, and updates live. Each row shows:

| Column | Content |
|--------|---------|
| **Task** | Task name, execution number and version (for example *#1042 · v3*) |
| **Status** | **Waiting**, **Running**, **Paused**, **Completed**, **Failed** or **Stopped** |
| **Agent** | Where it ran |
| **Started** | When it started (hover for the exact time) |
| **Duration** | How long it took, or *running…* |
| **Started by** | The user, the schedule (clock icon) or the trigger |
| **Error** | The error message of a failed run |

Filter the list with **Search tasks** (task name), the status list (**Any status**) and the agent list (**Any agent**). Click a row to open the run.

Users with the **See all runs** permission (Admin and Developer by default) see every execution; everyone else sees only the runs they started.

## The execution page

The execution page shows one run:

- The task name (a link to the task for users with **Edit tasks**), the status and the version.
- **Agent**, **Started** (or *Waiting for the agent*), **Duration** (live while running) and **Started by**.
- **Inputs**: the values the run received.
- **Outputs**: the values of the task's `output` variables, once it has finished.
- **Pause** / **Resume**: shown while the run is going. A paused run waits before its next command; its status shows **Paused**, with the reason when the task paused itself.
- **Stop**: shown while the run is going; stops it on the agent. The execution ends as **Stopped**.

## Stopping and pausing from the task {#stop-and-pause-from-the-task}

Three commands next to `runtask` let a task stop or pause runs:

```botream
if --condition:"$orders.Count$ = 0"
    stoptask --message:"No orders today"
endif
pausetask --message:"Check the invoice in the ERP, then press Run" --timeout:600
stoptask --name:"Finance/Import" --output:stopped
pausetask --name:Export
resumetask --name:Export
```

| Command | What it does |
|---|---|
| `stoptask` | Ends the run here, **successfully**: the commands after it do not run, `finally` sections still do and the outputs are returned. `catch` does not see it. `--scope:task` ends only the task it is in, so a task called by `runtask` returns to its caller. |
| `pausetask` | The run waits until someone resumes it: **Run** in the progress window on the agent machine, **Resume** on the run's page in the web app, or `resumetask`. `--message` is shown while it waits; `--timeout` (seconds) lets it go on by itself. |
| `stoptask --name`, `pausetask --name` | Stop or pause every run of another task (by name, or folder path when several folders have a task of that name), on any agent. The run that gives the command is left alone. `--output` receives how many runs were reached. |
| `resumetask --name` | Resumes the paused runs of another task. |

Stopping, pausing and resuming another task's runs is recorded in the [audit log](monitoring.html#audit-log), as are **Pause** and **Resume** in the web app.

## Run time limit and long runs {#run-time-limit}

A robot that hangs (a dialog waiting for an answer, a page that never loads) would otherwise keep its agent busy all night. Two safeguards catch it:

- **Run time limit:** in the task list, choose **Edit details**; in **Task details**, under **Run time limit**, set **Stop a run after** (minutes, up to 7 days). The server checks every 30 seconds: a run still going after this time is stopped and **fails** with the message *Stopped: the run went past the task's maximum run time of n minutes*. The failure email (Settings → Notifications) and the AI failure analysis apply as to any failed run, and the stop is recorded in the [audit log](monitoring.html#audit-log) as `EXECUTION_TIMEOUT`. Empty means no limit. Debug runs are never stopped.
- **Longer than usual:** **Email when a run takes longer than usual** in [Settings](settings.html) → Notifications (3 × by default) emails the addresses of **Email when a run fails** once, when a run is still going after that many times its task's average run time of the last 30 days. It needs at least 3 completed runs of the task; runs shorter than 2 minutes and runs from the editor are left out. The run keeps going: stop it on its page if it is stuck. 0 turns the email off.

### Live log

The log streams in while the task runs. Each line shows the time, the level (**DBG**, **INF**, **WRN**, **ERR**), the line number in the task (hover it for the command) and the message.

- Filter by level: **All**, **Info +** (info, warnings and errors), **Warnings**, **Errors** or **Debug**.
- **Search in log** keeps only matching lines.
- **Follow** keeps the newest line in view. Scrolling up pauses it; click **Follow** (or **Latest** for a finished run) to jump back to the end.

The log handles very long runs, with hundreds of thousands of lines.

> **Note:** Passwords read from a [vault](vaults.html) are replaced with `***` in log lines, error messages and outputs. Debug lines are kept only while **Keep debug log lines** is on in [Settings](settings.html).

## Failure details

When an error that no `catch` handles ends a run, the agent records what it saw at that moment. The execution page shows:

- The error message, with the **Line** number and the **command** that failed.
- The error type: **Business rule** (thrown by the task with `throw`: fix the data or the process, a retry would not help) or **System error** (the application, network or machine failed: a retry may work). See [Error handling](error-handling.html).
- **Screen when the task failed**: a picture of the agent's whole screen (all monitors). Click it to view it full size.
- **Variables at the failure**: the task's variables as a tree. Secrets are masked and long values cut.

Inside a `runtask` call, the details are those of the called task, where the error happened.

### AI failure analysis

On a failed run, **AI failure analysis** can explain what happened, the likely cause and how to fix it. Click **Analyze with AI**; the answer is kept with the run, and **Analyze again** asks once more. The model receives the error, the failing command, the last log lines and the variables, with passwords left out; the screenshot only when an administrator allows it. See [AI features](ai.html).

> **Warning:** AI can be wrong. Check the analysis before you act on it.

## Dashboard overview

The **Dashboard** is the first page after sign-in and updates live. Choose the period at the top right: **7 days**, **14 days** or **30 days**.

| Card | What it shows |
|------|---------------|
| **Running now** | Runs in progress, and how many wait for an agent |
| **Last 24 hours** | Runs in the last day, completed and failed |
| **Success rate** | Share of finished runs that completed in the period |
| **Average run time** | Average duration of completed runs |
| **Agents online** | Online agents out of all agents, and when the next schedule runs |
| **Runs per day** | Completed, failed and stopped runs per day |
| **Agents** | Every agent live: idle, offline (with last seen) or the task it runs, linked to the run |
| **Trend** | Success rate and average duration per day |
| **Recent runs** | The latest runs; **View all** opens Executions |
| **Most failures** | The tasks that failed most often in the period |
| **Selector health** | How captured elements behaved in recent runs (see below) |

### Selector health card

The card counts what happened to the element commands of recent runs:

- **Steps healed**: steps where self-healing used a similar element.
- **Saved by fallbacks**: steps a fallback locator found.
- **Failures prevented**: runs that completed only because an element was healed or found by a fallback.
- **Drifting**: selectors whose element changed since the capture. Re-capture them before they break.
- **Broken**: selectors whose element was not found in their latest run.
- **Healthy**: element commands that found their element as captured.

Users with **Edit tasks** can click **View report** for the full **Selector health** page. See [Finding elements reliably](finding-elements.html).

Users with the **User** role see a welcome page instead of the dashboard figures; see [Users and roles](users-roles.html).
