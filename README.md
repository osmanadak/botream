# Botream RPA Platform

Botream is a web-based Robotic Process Automation platform. You build automations ("tasks") in the browser, as blocks or as DSL code, and Windows agents run them: web pages through Playwright, desktop apps through Windows UI Automation (FlaUI), plus Excel, files, databases, mail and REST calls.

```
 Browser (React + antd)  ──REST / Socket.io──►  API server (Node.js, Fastify)  ──►  SQL Server (Prisma)
                                                     │  (also runs the schedules)
 Chrome extension (element capture)                  │
            ▲                                        │ Socket.io (/agents)
            └────── local WebSocket ────  Windows agent (.NET 8: tray app + Windows service)
                                           Playwright · FlaUI · ClosedXML · MailKit
```

- The **server** owns users, tasks, versions, vaults, schedules and execution history, and dispatches runs to agents.
- The **agent** receives tasks as JSON commands; it never parses DSL text. The DSL parser lives in `@task1/shared` and is used by the server and the web editor.
- The **Chrome extension** lets the agent capture web elements in the user's own browser.

More detail: [architecture.md](architecture.md) (design, DSL reference, protocols), [database.md](database.md) (schema) and [prompts.md](prompts.md) (build phases).

## Repository layout

| Path | What it is |
|---|---|
| `packages/shared` | `@task1/shared`: DSL tokenizer, parser, serializer and validator, command definitions, Zod schemas shared by server and client |
| `server` | Fastify API, Socket.io hub, scheduler (on SQL Server), Prisma schema and migrations |
| `client` | React 18 web app (antd 5, Tailwind, Zustand, TanStack Query, Monaco) |
| `extension` | Chrome extension (Manifest V3) for web element capture |
| `agent` | .NET 8 solution: execution engine, web/desktop automation, Windows service, WPF tray app |
| `tests/shared-tests`, `tests/server-tests`, `tests/extension-tests` | Vitest suites |
| `tests/agent-tests` | xUnit tests of the agent |
| `e2e` | Playwright browser tests of the web UI |
| `scripts` | `ci.ps1` (full check suite), agent scaffolding |

## Prerequisites

- Windows 10/11 (the agent is Windows-only; the server and web app also run elsewhere)
- Node.js 22+ and pnpm 10 (`corepack enable`; the repository pins `pnpm@10.34.5`)
- SQL Server 2019+ (Express is fine) with SQL authentication — the only external component
- .NET 8 SDK for the agent
- Google Chrome (element capture and the browser tests)

## First-time setup

```powershell
pnpm install

# Server configuration
Copy-Item server/.env.example server/.env
# Edit server/.env: DATABASE_URL, JWT_ACCESS_SECRET, SEED_ADMIN_PASSWORD, AGENT_REGISTRATION_TOKEN,
# CREDENTIAL_ENCRYPTION_KEY (the file shows how to generate each secret)

# Database: create the schema and the first admin account
cd server
npx prisma migrate deploy
pnpm db:seed
cd ..
```

Back up `CREDENTIAL_ENCRYPTION_KEY`: vault passwords cannot be decrypted without it.

## Running in development

```powershell
pnpm dev                     # API on http://localhost:3000 and web app on http://localhost:5173
```

Sign in with the seeded admin account. API documentation (Swagger UI) is at http://localhost:3000/api/docs (enabled outside production; set `API_DOCS=true` to keep it in production).

### Agent

```powershell
cd agent
dotnet build Task1.Agent.sln
dotnet run --project src/Task1.Agent.UI        # tray app: runs tasks on the user's desktop
```

On first start, open the tray app's settings and enter the server URL (`http://localhost:3000`), an agent name and the `AGENT_REGISTRATION_TOKEN`. The token is stored encrypted for the current Windows user in `%LOCALAPPDATA%\Botream\agent.json`. `dotnet run --project src/Task1.Agent -- --settings <file>` runs a headless agent (no desktop automation) for development and tests.

**Installed agent (one per machine).** On client machines the agent is installed machine-wide with the **BotreamAgent** Windows service (`src/Task1.Agent`, LocalSystem, automatic start). Session 0 has no desktop, so the service does not run tasks itself: it starts the tray app (`Botream.Agent.UI.exe --machine`) on the signed-in user's desktop, restarts it after a crash and, when the user closes it, leaves it closed until the next sign-in. The tray app then uses the machine's settings in `%ProgramData%\Botream\agent.json` (token protected for the machine), so whoever signs in is the same agent to the server; only administrators change them (**Change as administrator** in the settings window). The service logs to `%ProgramData%\Botream\logs\agent-service-*.log`.

Unattended robot machines (`--unattended true`) additionally sign in to Windows automatically, keep the display on with no screen saver, restart the agent whenever it exits and move a session left by Remote Desktop back to the console so it stays unlocked. The installer uses these commands of `Botream.Agent.exe` (elevated prompt); secrets come from standard input, an environment variable or a hidden prompt, never from the command line:

```powershell
Botream.Agent.exe configure --server http://rpa-server:3000 --name ROBOT-01 --unattended true --token-stdin
Botream.Agent.exe autologon enable --user ROBOT-01\robot     # password asked; kept as an LSA secret
Botream.Agent.exe autologon status | disable
```

If **Settings → Require approval for new agents** is on, approve the new machine under **Administration → Agents** before it runs tasks.

### Chrome extension

```powershell
cd extension
pnpm build
```

Load `extension/dist` as an unpacked extension in `chrome://extensions` (Developer mode). The agent talks to it for web element capture.

## Tests

| Command | What it runs |
|---|---|
| `pnpm test` | All Vitest suites: shared (DSL, schemas), server integration tests (real SQL Server), extension |
| `pnpm test:coverage` | Shared and server suites with V8 coverage (HTML reports in `tests/*/coverage`) |
| `pnpm test:e2e` | Playwright browser tests: starts an isolated API (port 3200) and web app (port 5175) |
| `pnpm test:agent` | .NET xUnit tests (`dotnet test agent/Task1.Agent.sln`) |
| `pnpm lint`, `pnpm typecheck` | ESLint and TypeScript across the monorepo |
| `./scripts/ci.ps1` | Everything above plus the production web build, with a summary (`-SkipE2E`, `-SkipAgent`, `-Coverage`) |

The server and browser tests use a separate database named **`Task1_Test`** on the server from `server/.env`. It is created by `prisma migrate deploy` on the first run and wiped between tests. The tests refuse to run against any other database.

Stop the tray app before running the .NET build or tests; it locks the build output.

## Production build

```powershell
pnpm build                                  # shared, server (dist) and client (client/dist)
node server/dist/index.js                   # API, web app and scheduler on one port (default 3000)
```

One process serves everything: the API, Socket.io, the scheduler and the web app (`client/dist`, or `WEB_ROOT`). It applies pending database migrations itself at start-up, so no Prisma CLI is needed on the server.

**First run.** Without a configuration the server starts in setup mode: open `http://localhost:3000` **in a browser on the server** (setup requests from the network are refused). The wizard tests the SQL Server connection, creates the database and its tables, creates the first administrator and generates the secrets. Settings are saved to `%ProgramData%\Botream\Server\server.json` (`TASK1_CONFIG` overrides the path) and the server switches to normal mode without a restart. Environment variables and `server/.env` still override the file, which is how development works. The agent registration token can be looked up later under **Administration → Agents → Registration token**.

Set `COOKIE_SECURE=true` when the server is reached over HTTPS.

Publish the agent with `dotnet publish agent/src/Task1.Agent.UI -c Release -r win-x64`.

### Server installer (MSI)

```powershell
.\installer\build-server.ps1     # -> installer\out\Botream-Server-<version>.msi  (-SkipBuild reuses dist)
```

Needs the .NET 8 SDK and the WiX 5 tool (`dotnet tool install -g wix --version 5.0.2`, then `wix extension add -g WixToolset.UI.wixext/5.0.2 WixToolset.Util.wixext/5.0.2 WixToolset.Firewall.wixext/5.0.2`). The package carries its own Node.js, the server with only the files it loads (traced by `installer/scripts/trace-server.mjs`), the web app and `Botream.ServerHost.exe`.

The installer asks for the folder, the port (default 3000) and where SQL Server is, registers the **BotreamServer** Windows service (Local Service account, automatic start, restarted on failure), opens the port in the Windows firewall and finally opens the setup wizard in the browser. Only SQL Server is needed besides it.

- **On this computer**: setup lists the installed instances. With your Windows account (a SQL Server administrator) it creates the database and a `botream` SQL login that owns it (random password, only in the server's config), and turns on TCP/IP on a fixed port and SQL Server logins when they are off (SQL Server restarts once for that). Or enter an existing SQL login.
- **On another computer**: host, port, database and a SQL login that may create the database; **Test connection** checks them.
- **Decide later**: the browser setup asks, as before.

With the database chosen in the installer, the browser setup only asks for the first administrator (it shows the prepared connection without its password, and **Use a different SQL Server** switches back to the form). Silent install:

```powershell
msiexec /i Botream-Server-<version>.msi /qn PORT=3000                                    # database later, in the browser
msiexec /i Botream-Server-<version>.msi /qn SQLMODE=local [SQLINSTANCE=SQLEXPRESS] [SQLDATABASE=Botream] [SQLUSER=.. SQLPASSWORD=..]
msiexec /i Botream-Server-<version>.msi /qn SQLMODE=remote SQLSERVER=sql01 [SQLPORT=1433] [SQLDATABASE=Botream] SQLUSER=.. SQLPASSWORD=.. [SQLTRUSTCERT=0]
```

`SQLMODE=local` without `SQLUSER` signs in with the Windows account running the installation, which must be a sysadmin of that instance. Upgrades keep the configured database.

### Agent installer (MSI)

```powershell
.\installer\build-agent.ps1      # -> installer\out\Botream-Agent-<version>.msi  (run before build-server.ps1)
```

`build-server.ps1` puts the newest agent MSI into the web app's `downloads` folder, so administrators download it under **Administration → Agents → Install an agent**, which also shows the server address, the registration token and a ready-made silent command. The wizard asks for the server address and token (**Test connection**; Next checks them too), the agent name, and **Workstation** or **Unattended robot** (the robot account is verified with Windows before anything is installed). Upgrades and repairs keep the saved settings.

```powershell
msiexec /i Botream-Agent-<version>.msi /qn SERVER=http://rpa-server:3000 TOKEN=<token> [AGENTNAME=<name>]
        [MODE=robot ROBOTUSER=.\robot ROBOTPASSWORD=<password>] [EXTENSION=0]
```

The installer also adds the Botream browser extension to the Chrome and Edge ExtensionInstallForcelist policies: from the Chrome Web Store and Edge Add-ons once the store ids are in `installer/extension-store.json` (any machine), or from the Botream server (`<server>/extension/update.xml`, signed with `extension/dist.pem`; browsers accept this on domain-joined or otherwise managed machines; `EXTENSIONSOURCE=server`). See `extension/README.md` and `extension/store/README.md`. Uninstalling removes the service, the policy and an automatic sign-in the installer set up, and keeps the machine's agent identity (`%ProgramData%\Botream\agent.json`).

**Automatic updates.** The BotreamAgent service asks the server every 30 minutes (`GET /api/agents/update`). When the server offers a newer agent MSI (the newest `Botream-Agent-x.y.z.msi` in its `downloads` folder) and no task is running, the service downloads it into `%ProgramData%\Botream\updates` (SYSTEM and administrators only), checks its SHA-256 and installs it silently; settings and identity are kept. So to update every agent, install the new server MSI built after `build-agent.ps1`, or copy the new agent MSI into `<server install>\web\downloads`. **Administration → Settings → Update agents automatically** turns it off; the Agents list marks agents that are behind. Serve Botream over HTTPS when agents reach it across untrusted networks.

Server settings and logs live in `%ProgramData%\Botream\Server` (readable only by SYSTEM, Administrators and the service); logs rotate daily and are kept 14 days. Uninstalling keeps that folder, so a reinstall or upgrade finds its settings again.

### License generator (internal, never shipped)

Licenses (`.lic`) are signed files with an expiry date and counts of Administrators, Bot Creators and Runners; customers upload them under **Administration → Licenses** (without one a server runs a 30-day trial). See `architecture.md` → LICENSING for the format and the enforcement.

```powershell
.\tools\build-license-generator.ps1 [-Test]   # -> installer\out\Botream-License-Generator.exe (self-contained, one file)
dotnet test tools\Botream.LicenseGenerator.sln  # signing and canonical form tests
```

Start the program, fill in the customer, expiry (**+1 year** / **+3 years**), the three counts and notes, and choose **Create license…**; it saves `<customer>-<expiry>.lic` and shows a summary. The same from the command line:

```powershell
Botream-License-Generator.exe --create --customer "Acme" --expires 2027-12-31 --administrators 2 --bot-creators 5 --runners 10 [--notes "…"] [--out acme.lic]
Botream-License-Generator.exe --verify acme.lic      # also --init-key, --public-key, --export-backup, --import-backup, --help
```

**The signing key.** At its first start the generator offers **Create signing key** or **Import key backup**. The private key is kept only in `%LOCALAPPDATA%\Botream License Generator\signing-key.dpapi`, encrypted with DPAPI for that Windows user on that computer; it is never in this repository. **Back it up**: Key → **Export key backup…** writes a password-protected PEM; keep the file and its password in separate safe places. If the key is lost, no new licenses can be made for servers already installed: a new key means a new public key in `server/src/licensing/license-public-key.ts` (Key → **Show public key…** or `--public-key`) and a new server build, after which older licenses are refused.

## Configuration

Server settings come from environment variables (`server/.env`, validated at start-up by `server/src/config/env.ts`). Runtime settings are changed by administrators under **Administration → Settings** and stored in the database, so they need no restart. They cover agent approval, execution and audit-log retention, debug-log storage, failure notification emails and SMTP.

## Security notes

- All `/api` routes require a JWT access token except login, refresh, logout, the health probe and the API docs.
- Refresh tokens are rotated HttpOnly cookies; reuse of an old token revokes the session.
- Vault and SMTP passwords are encrypted with AES-256-GCM. They are never returned by the API and are masked in agent logs.
- Security-relevant actions (sign-ins, changes, credential access, administration) are written to the audit log (**Administration → Audit log**).
- Never commit `server/.env` or the extension signing key (`*.pem`); both are ignored by git. The license signing key never leaves `%LOCALAPPDATA%\Botream License Generator` except as a password-protected backup.

## Troubleshooting

- **"No agent is online"**: the tray app is not running, points to another server URL, or uses a wrong registration token. The tray tooltip and dashboard show the reason.
- **Schedules do not fire**: the scheduler runs inside the API server and needs SQL Server. **Administration → System health** shows its state and the last error.
- **The web editor opens empty after many hot reloads**: restart `pnpm dev` and reload with Ctrl+F5.
