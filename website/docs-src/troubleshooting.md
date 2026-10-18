# Troubleshooting and FAQ

This page collects the problems people run into most often, with the messages Botream shows and what to do about them. Start with [Where to find the logs](#where-to-find-the-logs) when the cause is not obvious.

## Agents

### The agent is offline or does not connect

The tray icon's tooltip and the agent window (tray icon → **Open dashboard**) show the connection state and the reason. The **Logs** tab (tray icon → **View logs**) shows every connection attempt.

| Message on the agent | Cause | Fix |
|---|---|---|
| Cannot connect to `<address>` | The server address is wrong, the **BotreamServer** service is stopped, or a firewall blocks the port | Check the address in the tray app's **Settings** (**Server address**, for example `http://rpa-server:3000`). Open the same address in a browser on the agent machine. |
| Invalid agent credentials | The registration token is wrong | Copy the token from **Administration → Agents → Install an agent**, paste it into **Registration token** in the tray app's **Settings** and click **Save and connect**. |
| Another machine already uses the agent name '…' | Two machines use the same **Agent name** | Choose another agent name in the tray app's **Settings**. |
| Agent connections are disabled on this server | The server has no registration token configured | An administrator sets `AGENT_REGISTRATION_TOKEN` in the server configuration. |
| This agent was rejected by an administrator / This agent has been deactivated | An administrator blocked the agent | An administrator activates it again under **Administration → Agents**. |
| This agent's identity does not match; reset its identity on the Agents page or reinstall the agent | The secret the agent sends is not the one the server issued to it (for example a copied or restored installation) | An agent manager chooses **Reset identity** for the agent under **Administration → Agents**; then restart the agent. |

After a refusal like the last five, the agent tries again only once a minute, so fix the cause and click **Reconnect** in the tray menu instead of waiting. Network problems are retried automatically, with growing pauses of up to a minute.

> **Tip:** On an installed agent, the settings belong to the machine and only an administrator can change them. If the **Settings** window shows **Change as administrator**, use it.

### The agent connects but runs nothing ("Waiting for approval")

When **Require approval for new agents** is on (**Administration → Settings**, Agents; on by default), a new agent waits for an administrator. The tray icon turns amber and shows "Waiting for administrator approval". An administrator opens **Administration → Agents**, finds the agent marked **Waiting for approval** and chooses **Approve**. No task runs on the agent until then.

### "No agent is online" or "Several agents are online"

These messages come from captures, recordings and the AI Task Generator, which need the agent on your own computer:

- **No agent is online**: start the Botream Agent on your computer (Start menu → **Botream Agent**) and check that it is connected.
- **Several agents are online: choose the one on your computer**: pick your agent in the dialog. The agent you last captured with in this browser (or your own workstation) is already selected.
- **Agent '…' is offline** or **is not approved**: see the sections above.
- **No agent you may capture on is online**, **'…' is another person's workstation agent** or **'…' is a workstation agent without an owner**: only a workstation's owner and people with **Manage agents** capture on it. An agent manager sets the owner with **Set owner…** under **Administration → Agents** (see [Agents](agents.html#who-may-use-an-agent-by-hand)).
- **Capturing on the robot agent '…' is not allowed**: an agent manager switches on **Allow capture by task editors** for that agent under **Administration → Agents**.

### The agent does not appear in the tray

Check that the **BotreamAgent** Windows service is running. It starts the tray app on the signed-in user's desktop. If a user exits the tray app on a workstation, it stays closed until the next sign-in; start it again from the Start menu (**Botream Agent**). On an unattended robot it is started again automatically.

## Element capture and recording

### Web element capture does not start

Web capture and the browser part of the recorder need the Botream Element Capture extension, connected to the tray app on the same computer. The typical error is "The Botream Chrome extension is not connected to this agent. Install it and keep Chrome open, or open the page with a browser command first".

Check, in this order:

1. **The tray app runs** on the computer where you capture. The Windows service alone cannot capture.
2. **The extension is installed** in Chrome or Edge (`chrome://extensions` or `edge://extensions`). The agent installer adds it through browser policy, which browsers accept only on domain-joined or otherwise managed machines. On other machines, load it by hand; see [Installing the extension](install-extension.html).
3. **The extension is connected.** Its toolbar icon shows a red `!` while it cannot reach the agent, and its popup shows the connection state. In the agent's **Logs** tab you see "Browser extension connected" when it connects.
4. **Reload the extension.** If the icon stays red, press the extension's reload button on `chrome://extensions`, or restart the browser.

Also note:

- Browser pages such as `chrome://` pages, the Web Store and the PDF viewer cannot be captured.
- Elements inside iframes cannot be captured yet; the iframe itself is selected.
- A capture waits up to 120 seconds for your click. **Esc** cancels it after you confirm.

### Desktop capture or recording does not start

Desktop capture, screen area marking and the desktop part of the recorder are shown by the tray app. Messages such as "Desktop capture needs the Botream Agent tray app (the Windows service has no desktop)" mean the tray app is not running on that computer. Desktop recording also does not start while a task is running on the agent.

## Desktop automation fails under the Windows service

Windows runs services in a separate session (Session 0) that has no desktop: no windows, no mouse, no keyboard. That is why Botream does not run tasks in the **BotreamAgent** service. The service only keeps the **tray app** running on the desktop of the signed-in user, and the tray app runs the tasks, where browser and desktop automation work.

So desktop automation needs a signed-in Windows session:

- **Workstations**: tasks run while someone is signed in.
- **Machines that run scheduled tasks**: install the agent as **Unattended robot**. Windows then signs in automatically at every start and the agent runs all the time. See [Installing an agent](install-agent.html).
- **Remote Desktop**: on a robot machine, when you close a Remote Desktop window, the agent moves the session back to the console so the desktop stays usable for robots.

Commands that need a screen fail with a clear message when there is none, for example "messagebox needs the Botream Agent tray app; the Windows service has no desktop to show dialogs on". See [Desktop automation](desktop-automation.html).

## A selector broke

Pages and programs change, and an element that was found yesterday may not be found today. Botream has three safety nets, and each leaves a trace in the run's log:

| Log warning | What happened | What to do |
|---|---|---|
| Not found: … Using the fallback … instead; re-capture the element so the task stays reliable | The main locator found nothing, a fallback locator did | Capture the element again |
| Not found: … Self-healed: used … instead (93 % similar); apply the suggestion in the editor so the task stays reliable | Self-healing used the most similar element | In the editor, the command shows the suggestion in the properties panel: **Apply** puts the element's properties into the command, **Dismiss** ignores it |
| Self-healing: the most similar element, … is 72 % similar; 90 % is needed | No element was similar enough, so the step failed | Capture the element again |

Where to look:

- **Selector health** (**Edit tasks** permission) lists every element command that ran recently, worst first, with a status: **Healed**, **Fallback**, **Drifting** (found, but the element changed since it was captured: re-capture it before it breaks) and broken ones. A row opens the editor at that command.
- The failed run's page shows the screen picture and the variables at the moment of the failure; [AI failure analysis](ai.html#ai-failure-analysis) can explain it.
- An administrator can have a daily selector health report emailed (**Daily selector health report** under **Administration → Settings**, Notifications).

Self-healing is set under **Administration → Settings**, Self-healing (**Heal elements that are not found**, **Minimum similarity**, **Only suggest for clicks that cannot be undone**), and per task in **Task details** under **Self-healing**. See [Finding elements reliably](finding-elements.html).

## AI features

| Message | Cause and fix |
|---|---|
| … is not set up: an administrator enters the API key under Administration → Settings → AI | **API base URL**, **API key** or **Model** is empty. See [AI settings](settings.html#ai). |
| The AI service at `<host>` did not answer within `<n>` s. Free endpoints can queue requests for minutes: try a faster model or a longer timeout under Administration → Settings → AI. | The model was too slow. Raise **Timeout** or choose a faster model. |
| The AI service at `<host>` could not be reached | The Botream Server cannot reach the address in **API base URL**: check the address, DNS, proxy and firewall from the server machine. |
| The AI service answered `<status>`: … | The provider refused the request. The provider's own message follows: typically a wrong key (401), an unknown model name or a quota limit. |
| The model used the whole answer length (`<n>` tokens) for thinking before writing an answer. Raise "Maximum answer length" under Administration → Settings → AI. | A "thinking" model ran out of tokens. Raise **Maximum answer length**. |
| The answer was cut off at the maximum answer length (`<n>` tokens), so the code is incomplete. … | The AI Task Generator's code is incomplete. Raise **Maximum answer length**, or ask for a smaller part of the task. |
| The ai command is turned off under Administration → Settings → AI | **Allow the ai command in tasks** is off. |
| Agent '…' cannot explore: it needs the Botream Agent tray app of this version or later (the Windows service has no desktop) | Explore mode needs a current tray app on the chosen agent. Update the agent or start the tray app. |
| Agent '…' is already exploring; stop that first | Only one exploration runs per agent. |

See [AI features](ai.html).

## Scheduled runs do not start

1. **Is the scheduler running?** The scheduler runs inside the Botream Server and needs SQL Server. When it cannot work, the **Schedules** page shows "The scheduler is not working". **Administration → System health** shows its state and the last error. It recovers by itself once the database is reachable again.
2. **What happened last time?** The **Last run** column of the **Schedules** page shows the outcome of the last trigger; hover over it for the message:
   - **Skipped**: there was no free agent, the agent was offline, or "The previous run is still going". The schedule tries again at its next time.
   - **Waiting for an agent**: no agent was free and the schedule waits for one (see [Waiting for an agent](schedules.html#waiting-for-an-agent)).
   - **Failed**: for example "The task has never been saved" (the task has no public version: push it first, see [Versions](versions.html)), "The task has been deleted", or the [license](licenses.html) has expired.
3. **Is the target agent able to run it?** The agent (or a member of the agent group) must be online, approved and not busy. For desktop work it needs a signed-in session: install machines that run schedules as **Unattended robot**.
4. **Was the server stopped at the time?** A run is missed when the server was not running at the scheduled time. Under **If a run is missed** a schedule either uses **Skip it** (the default) or **Run once when back (within 24 h)**.

See [Schedules](schedules.html).

## Signing in

### A user forgot their password

An administrator opens **Administration → Users**, edits the user and enters a **New password**. Changing it signs the user out everywhere. Botream does not send password reset emails.

### Sign-in is refused after many attempts

Sign-in attempts are rate limited (by default 10 per minute). Wait a minute and try again. After 5 failed sign-ins with one user name, that name also has to wait: 30 seconds, doubling with each further failure up to 15 minutes (see [Signing in and sessions](users-roles.html#signing-in-and-sessions)). For scripts, see [REST API](api.html).

## Where to find the logs

| What | Where |
|---|---|
| A run's log | **Executions** → the run: the live log with level filter and search. Debug lines are kept only when **Keep debug log lines** is on (**Administration → Settings**, Executions). |
| Why a run failed | The run's page: error, failing line, screen picture, variables and [AI failure analysis](ai.html#ai-failure-analysis) |
| Agent activity (connection, captures, recordings) | Tray icon → **View logs**. **Copy** puts the lines on the clipboard. These lines are kept only while the tray app runs. |
| Agent service | `C:\ProgramData\Botream\logs\agent-service-*.log` (one file per day), and warnings in the Windows Event Log (Application, source "Botream Agent") |
| Agent self-updates | `C:\ProgramData\Botream\logs\agent-update-<version>.log` |
| Agent settings | `C:\ProgramData\Botream\agent.json` (the agent's identity is in `identity.dat` next to it) |
| Server | `C:\ProgramData\Botream\Server` (logs roll daily and are kept for 14 days; readable by administrators only) |
| Who changed what | **Administration → Audit log** |
| Server and scheduler health | **Administration → System health** |

> **Warning:** `C:\ProgramData\Botream\Server\server.json` holds the server's secret keys, including the key that encrypts vault passwords. Never send it with a support request, and keep a backup of it together with the database. See [Upgrade and backup](upgrade-backup.html).
