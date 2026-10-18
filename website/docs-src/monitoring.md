# Monitoring and administration

Botream shows what your robots are doing as it happens, keeps a record of every security-relevant action, and cleans up old history on its own; this page covers the dashboard, system health, the audit log and retention.

## Dashboard

The **Dashboard** is the first page after sign-in. It updates live whenever a run starts or ends, so you do not need to refresh it.

- Stat cards: **Running now**, **Last 24 hours**, **Success rate**, **Average run time** and **Agents online** (with the time of the next scheduled run).
- **Runs per day**: completed, failed and stopped runs.
- **Agents**: every agent with its live state and the task it is running, linked to the run.
- **Trend**: success rate and average duration per day.
- **Recent runs** and **Most failures**.
- **Selector health**: how captured elements behaved in recent runs.

Choose **7 days**, **14 days** or **30 days** at the top right. For a card-by-card description, see [Running tasks](running-tasks.html#dashboard-overview).

For a single run, open it from **Executions** to follow its live log and see its failure details. For a single agent, see the **Agents** card here or **Administration → Agents**; see [Agents](agents.html).

## System health

**Administration → System health** (**See system health** permission) checks the parts of Botream Server every 10 seconds; **Check now** checks at once. A banner sums up the result: *All systems are working*, *Some parts need attention* or *The database is unreachable*.

| Card | What it shows |
|------|---------------|
| **SQL Server** | Whether the database answers, and its response time. |
| **Scheduler** | Whether schedules can fire, its last error, and the number of **Active schedules**. |
| **API server** | **Uptime**, **Node.js** version, **Platform** and **Process id**. |
| **Load & connections** | **CPU (one core)**, **Heap**, **Memory (RSS)**, **Event loop delay**, **Agents connected** and **Browsers watching** (open web app pages receiving live updates). |

Each component shows **Healthy**, **Degraded**, **Down** or **Disabled**.

> **Note:** When the scheduler is down (usually because the database cannot be reached), schedules do not fire until it recovers, which it does by itself. Everything else keeps working. See [Schedules](schedules.html#when-the-scheduler-is-not-working).

> **Tip:** For a load balancer or an external monitoring tool, the server also answers a minimal health check that needs no sign-in. See [API](api.html).

## Audit log

**Administration → Audit log** (**See the audit log** permission) lists security-relevant actions, newest first: sign-ins, changes, credential use and administration.

Each entry shows **When**, the **Action**, the **User** (or *system*), the **Target** (for example *Vault #3*), a **Summary** of its details and the **IP address**. Expand an entry to see all its details. Failed and denied actions are highlighted in red, deletions and deactivations in amber.

### Filters

- **Search id, details or IP**: matches the target's id, the details text or the IP address.
- **Any action**: one action type.
- **Any target**: one target type, such as *User*, *Vault* or *Execution*.
- A date range.

### What is logged

| Area | Actions |
|------|---------|
| Sign-in | Login success, Login failed (with the reason), Logout, Refresh token reuse detected |
| Users and roles | User create, User update, User deactivate, Role create, Role update, Role delete, Directory test |
| Tasks | Task create, Task update, Task delete, Task version create (push), Task pull, Task cancel pull, Task clone, Task lock release, Task documentation update |
| Runs | Execution start, Execution cancel, Execution pause, Execution resume, Execution task control (`stoptask`/`pausetask`/`resumetask --name`) |
| Inbox | Human task complete |
| Schedules | Schedule create, Schedule update, Schedule delete, Schedule run now |
| Triggers | Trigger create, Trigger update, Trigger delete, Trigger token renew |
| Vaults | Vault create / update / delete, Vault permissions change, Vault connection test, Credential create / update / delete, Credential test, Credential access, Credential access denied, Credential access failed |
| Queues | Queue create, Queue update, Queue delete |
| Global values | Global value create, Global value update, Global value delete |
| Agents | Agent approve, Agent reject, Agent activate, Agent deactivate, Agent access update, Agent wake, Agent identity issued, Agent identity reset, Agent connect rejected, Agent token view, Agent installer upload, Agent group create / update / delete |
| Settings and license | Settings update, Mail test, Retention run, License upload |
| Performance | Business unit create / update / delete |
| AI and self-healing | AI generate task, AI analyze failure, AI task command, AI refine recording, AI explore, AI improve documentation, Healing apply, Healing dismiss |

Audit entries never contain passwords, tokens or other secret values. A changed secret setting, such as the SMTP password, appears as *(changed)*. The AI Task Generator's entries (AI generate task, AI refine recording) show under **usage** how many tokens the request used (prompt, cached and answer).

> **Tip:** To find out who used a credential, filter **Any action** by *Credential access* and search for the vault or credential name.

## Retention

Botream deletes old history automatically. Administrators set the periods in [Settings](settings.html):

| Setting | Default | Effect |
|---------|---------|--------|
| **Keep execution history for** | 90 days | Finished executions older than this are deleted with their logs and failure details. 0 keeps them forever. |
| **Keep audit log for** | 0 (forever) | Audit entries older than this are deleted. 0 keeps them forever; otherwise at least 30 days. |

The cleanup runs every 6 hours. To run it at once, click **Clean up now** on the **Executions** card of the Settings page and confirm; the result tells you how many executions, log lines and audit entries were deleted. Running executions are never deleted.

> **Warning:** Deleted history cannot be restored. Back up the database if you need older records; see [Upgrade and backup](upgrade-backup.html).

To keep the database smaller, you can also turn off **Keep debug log lines**: Debug lines sent by agents are then neither stored nor streamed, while info, warnings and errors are always kept.

## Selector health

**Selector health** (**Edit tasks** permission) shows how the element commands of recent runs found their elements: healthy, found by a fallback, healed, drifting or broken. Drifting selectors still work, but their element changed: re-capture them before they break. A daily email report can be sent to the addresses in **Daily selector health report** under [Notifications](settings.html#notifications).

See [Finding elements reliably](finding-elements.html) for the full page and what to do about each status.

## Other administration pages

| Page | Purpose | See |
|------|---------|-----|
| **Users**, **Roles** | Accounts and their roles | [Users and roles](users-roles.html) |
| **Agents** | Approve, retire and group agents; install agents | [Agents](agents.html) |
| **Settings** | Platform-wide configuration | [Settings](settings.html) |
| **Performance** | Work done and time saved | [Performance measurement](performance.html) |
| **Licenses** | The license in force, the seats in use and the server key | [Licenses](licenses.html) |
