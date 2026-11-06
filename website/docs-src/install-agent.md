# Install agents

The Botream Agent is the robot that runs tasks on a Windows machine; you install it with one MSI on every machine that runs tasks or that you build tasks on.

<div class="flow">
  <div><b>Install an agent</b><span>Web app, <strong>Administration → Agents</strong>: installer, address, token</span></div>
  <div><b>Run the MSI</b><span>On the machine, as an administrator</span></div>
  <div><b>Approve</b><span>Only if new agents need approval</span></div>
  <div><b>Connected</b><span>The tray icon shows the state</span></div>
</div>

## Requirements

| Item | Requirement |
|---|---|
| Operating system | Windows 10 (version 1809 or later) or Windows 11, 64-bit |
| Rights | Administrator rights for the installation |
| Network | Access to the server at `http://<server>:<port>` |
| Browser | Google Chrome or Microsoft Edge, to capture web elements and to record |
| OCR | The `ocr` command uses Windows' built-in text recognition: the language to read must be installed under Windows **Settings → Time & language → Language** (the Windows display language always is) |

You do not install .NET: it is included in the package.

## How the agent runs

The agent consists of two parts:

| Part | What it does |
|---|---|
| **Botream Agent** tray app | Runs in the signed-in user's Windows session and executes the tasks: browsers, desktop programs, element capture, recording, message boxes. Its icon in the notification area shows the connection state. |
| `BotreamAgent` Windows service | Runs as Local System and starts automatically. It starts the tray app in the active user session, restarts it after a crash, and installs agent updates. |

Tasks run in the tray app because Windows services run in Session 0, which has no desktop: a service cannot see or operate windows, so desktop automation, element capture and recording need a signed-in session. The same applies to the [AI Task Generator](ai.html)'s exploration in a browser: only an agent with its tray app running can do it.

In practice this means:

- **A machine runs tasks only while a user is signed in to Windows.** For robots that must run around the clock, install the agent as an *Unattended robot*: Windows then signs in automatically on every start.
- If a user exits the tray app on a workstation, it stays closed until the next sign-in. It can also be started with the **Botream Agent** shortcut in the Start menu. On robot machines it is always restarted.

There is one agent identity per machine, shared by all its users.

## Get the installer and the details

As an administrator, open **Administration → Agents** in the web app and click **Install an agent**. The dialog offers:

1. **Download the installer** — the `Botream-Agent-<version>.msi` this server offers.
2. **Run it on the machine and enter** — the **Server address** and the **Registration token** (click **Show token**).
3. **Or install silently (software deployment)** — a ready `msiexec` command for a **Workstation** or an **Unattended robot**.

![The Install an agent dialog](images/agents-install.png "Administration → Agents → Install an agent: the installer, the server address and the registration token.")

> **Warning:** If you opened the web app as `localhost`, the dialog's server address is `localhost` too. Other machines cannot reach it: use the server's name or IP address with the same port.

## Run the agent installer

Run the MSI on the agent machine:

1. **Welcome** — click **Next**.
2. **Destination Folder** — default `C:\Program Files\Botream Agent`.
3. **Botream server**
   - **Server address:** the address of the web app, for example `http://rpa-server:3000`.
   - **Registration token:** the token from the **Install an agent** dialog. When you install again on a machine already registered with the same server, leave it empty to keep the stored one.
   - **Test connection** tries it; **Next** checks it as well.

   ```figure
   agent-server
   The Botream server page: the two values from the Install an agent dialog.
   ```

4. **This machine**
   - **Agent name:** the name shown in the web app when you choose where a task runs.
   - How the agent runs:

     | Option | Behavior | For |
     |---|---|---|
     | **Workstation** | The agent runs while someone is signed in to Windows. It takes no license seat and runs only what users who edit tasks start by hand (trying tasks out); never schedules or triggers. | Task authors' computers |
     | **Unattended robot** | Windows signs in automatically on every start and the agent runs all the time. It takes a **Runner** license seat and is the only kind that runs schedules, triggers and other users' runs. | Machines that run tasks for the business |

   - **Install the Botream extension in Chrome and Edge:** needed to capture web elements; leave it checked. See [Install the browser extension](install-extension.html).

   ```figure
   agent-machine
   The This machine page, here for a robot machine.
   ```

5. **Automatic sign-in** (only for **Unattended robot**)
   - **Windows account:** `robot` for a local account, `COMPANY\robot` for a domain account. Preferably an account used only by the robot.
   - **Password:** the account is verified with Windows before the installation. Windows keeps the password encrypted (as an LSA secret); it is not written to a file or the registry. When you install again, leave it empty to keep the current automatic sign-in.

   ```figure
   agent-robot
   The Automatic sign-in page of an unattended robot.
   ```

6. **Ready to install** — click **Install**, then **Finish**.

After the installation the `BotreamAgent` service runs, and the agent starts on the signed-in user's desktop (in the notification area) and connects to the server. On robot machines, restart Windows to test the automatic sign-in.

> **Warning:** Anyone who can reach a robot machine's screen gets to the robot account's desktop. Keep robot machines in a locked place or use them only through Remote Desktop. When a Remote Desktop session ends, the agent moves the desktop back to the console.

## Silent installation

From an elevated command prompt:

```powershell
msiexec /i Botream-Agent-<version>.msi /qn SERVER=http://rpa-server:3000 TOKEN=<token> [AGENTNAME=<name>]
        [MODE=robot ROBOTUSER=.\robot ROBOTPASSWORD=<password>] [EXTENSION=0] [EXTENSIONSOURCE=store|server]
```

| Property | Meaning |
|---|---|
| `SERVER` | Server address |
| `TOKEN` | Registration token |
| `AGENTNAME` | Agent name (default: the computer name) |
| `MODE=robot` | Install as an unattended robot; needs `ROBOTUSER` and `ROBOTPASSWORD` |
| `ROBOTUSER`, `ROBOTPASSWORD` | Windows account that signs in automatically |
| `EXTENSION=0` | Do not add the browser extension policy |
| `UPDATEOVERHTTP=0` | Update automatically only from an `https://` server address (default `1`: plain `http://` too, with a warning in the service log) |

A repair or change of an installed agent rewrites its settings only when an administrator starts it; a standard user's repair keeps the server address, token, sign-in and extension policy as they are.

## What the agent protects on the machine

- `%ProgramData%\Botream` (settings, logs, downloaded updates) can only be changed by SYSTEM and administrators; users can read the settings the tray app needs. Settings files a standard user created there before are put aside (`agent.json.untrusted-…`) when the service starts: configure the agent again if that happens.
- The agent's identity (its machine key, the registration token and the secret the server issued) is in `%ProgramData%\Botream\identity.dat`, which only SYSTEM and administrators can open. The tray app gets it from the Botream Agent service, which hands it only to the installed tray app running in the agent's own Windows session as that session's user. Other users of the machine cannot read it, so they cannot pass for the agent. The token is dropped once the agent has its own secret.
- Automatic updates come only from the agent's own server and run only after the SHA-256 check and the check of the Botream build's signature: a package changed on the way or put on the server by someone else is refused. A code-signed agent also requires the package to be signed by the same publisher. An `https://` server address is still recommended.
- The local endpoint the browser extension uses accepts only the Botream extension installed with the agent, in Chrome or Edge running in the agent's own Windows session, and paired with the agent (see [Install the browser extension](install-extension.html#how-it-connects)). For an unpacked development build, an administrator adds its id to `HKLM\SOFTWARE\Botream\Agent\AllowedExtensionIds` (separated by `;`).

## Approve the agent

If **Require approval for new agents** is on under **Administration → Settings** ([Agents settings](settings.html#agents)), a new machine waits until an administrator approves it, and no task runs on it until then.

- The tray icon shows **Waiting for administrator approval** and Windows shows one notification about it.
- Under **Administration → Agents**, the agent has the tag **Waiting for approval**. Click **Approve**.

![The Agents page with an agent waiting for approval](images/agents-list.png "Administration → Agents: ROBOT-03 waits for approval; the others are online.")

The actions menu of an agent also offers **Reject** (disconnects it and refuses it from then on), **Deactivate** and **Activate**. See [Agents](agents.html).

## Check the connection

The tray icon's colour and tooltip show the state:

| Tooltip | Meaning |
|---|---|
| **Connected** | Ready to run tasks |
| **Running** *task* | A task is running |
| **Connecting…** / **Reconnecting…** | Trying to reach the server |
| **Disconnected, retrying** | The connection was lost; the agent retries by itself |
| **Waiting for administrator approval** | See *Approve the agent* |
| **Refused:** *reason* | The server refused the agent, for example because of a wrong token, or because it was rejected or deactivated |
| **Not configured** | No server address or token yet |

Right-click the icon for **Open dashboard**, **View logs**, **Settings**, **Reconnect** and **Exit**. The dashboard shows the current task (with **Stop**), the agent's name, server, machine, IP address, Windows version and agent version, and the recent runs.

In the web app, the **Dashboard** and **Administration → Agents** show which agents are online.

## Change the server address or token

Open **Settings** from the tray icon. The settings belong to the machine, so a standard user sees them read-only and clicks **Change as administrator** to edit them. Change **Server address**, **Agent name** or **Registration token** (leave the token box empty to keep the stored one) and click **Save and connect**. The running agent reconnects without a restart.

## Agent groups

Under **Administration → Agents → Groups** you can group agents, for example "Finance robots". A [schedule](schedules.html) that targets a group runs on the first free, online member. See [Agents](agents.html).

## Keep robot machines available

A schedule runs only on a machine that is switched on, awake and signed in, with its agent connected. On an unattended robot machine the agent keeps the machine from sleeping and the screen from locking while it runs, signs in again by itself after a restart (Windows updates, power cuts), and moves a closed Remote Desktop session back to the console. What it cannot do is start a machine that is switched off or asleep. For that:

- Keep robot machines on around the clock if you can (virtual machines are the simplest), and set the power plan to never sleep or hibernate.
- On physical machines, turn on the firmware (BIOS/UEFI) setting that starts the machine when power returns.
- If a group policy locks idle sessions, exempt the robot account from it: a locked desktop cannot be automated.
- Or let schedules [wait for an agent](schedules.html#waiting-for-an-agent) and [wake the machine](schedules.html#waking-agent-machines) with Wake-on-LAN.

## Waking machines with Wake-on-LAN

Each agent reports its wired network cards (MAC address and network) when it connects. The server can then wake the machine: from a [schedule](schedules.html#waking-agent-machines), or by hand under **Administration → Agents** (row menu → **Wake (Wake-on-LAN)**, for offline agents). The packets go out from the server, and through up to two online agents of the same network, because routers seldom pass them between networks.

What the machine needs:

| Where | Setting |
|---|---|
| Firmware (BIOS/UEFI) | *Wake on LAN* or *Power on by PCI-E* enabled. To wake a machine that is switched off, also *Deep sleep* (or *ErP*) disabled. |
| Network card (Device Manager → the card → **Power Management** and **Advanced**) | **Allow this device to wake the computer** and **Only allow a magic packet to wake the computer** ticked; **Wake on Magic Packet** enabled. |
| Windows | Fast startup off (Control Panel → Power Options → *Choose what the power buttons do*), so a shut-down machine stays wakeable. |
| Network | A wired connection. Wi-Fi cards and virtual machines are not reported (virtual machines are started from their host instead). |

When woken, the machine starts Windows; an unattended robot machine signs in by itself and its agent connects a few minutes later. A workstation without automatic sign-in waits at the sign-in screen, so its agent does not connect until someone signs in.

## Updates

Installed agents update themselves when the server offers a newer agent installer and no task is running. See [Upgrade, back up and uninstall](upgrade-backup.html#update-agents).

## Files and service

| What | Where |
|---|---|
| Program | `C:\Program Files\Botream Agent` |
| Agent settings and identity | `C:\ProgramData\Botream\agent.json` |
| Service logs | `C:\ProgramData\Botream\logs\agent-service-*.log` |
| Windows service | `BotreamAgent`, runs as Local System, starts automatically |

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| **No agent is online** in the run dialog, or the agent does not connect | The server address or registration token is wrong, or the agent is waiting for approval. The tray icon's tooltip and the agent dashboard show the reason. |
| The agent does not appear in the notification area | Check that the `BotreamAgent` service is running. If the user exited the agent, it starts again at the next sign-in; the **Botream Agent** shortcut in the Start menu also starts it. |
| Scheduled tasks do not run on a machine | Nobody is signed in: install the machine as an *Unattended robot*. Also check **Administration → System health** for the scheduler's state. |
| Desktop capture or the AI Task Generator's exploration fails | Only the tray app in a signed-in session can do them: check that it is running on that machine. |
| Element capture does not work | See [Install the browser extension](install-extension.html#troubleshooting). |
