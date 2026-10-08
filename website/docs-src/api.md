# REST API

Everything the web app does goes through the Botream Server's REST API, so you can start runs, read results and manage queues from your own scripts and systems. This page shows how to sign in, call the API and find the full reference.

## Base address

The API lives under `/api` on the same address and port as the web app, for example `http://rpa-server:3000/api`. Requests and responses use JSON.

> **Warning:** Access tokens and passwords travel in every request. Publish Botream behind HTTPS when clients reach it over networks you do not trust.

## Authentication

Every endpoint needs a signed-in user, except signing in, refreshing, signing out, the health probe (`GET /api/system/health`) and the API documentation. API calls run with the permissions of the user who signed in, so create a dedicated user with the smallest role that does the job (see [Users and roles](users-roles.html)).

### Sign in

Send the user name and password to `POST /api/auth/login`:

```bash
curl -X POST http://rpa-server:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"api-runner","password":"<password>"}'
```

The answer contains a short-lived **access token**, its lifetime in seconds and the user:

```json
{
  "accessToken": "eyJhbGciOi...",
  "expiresIn": 900,
  "user": { "id": 7, "username": "api-runner", "...": "..." }
}
```

The server also sets a **refresh token** as an HttpOnly cookie (path `/api/auth`). The refresh token never appears in the response body.

### Token lifetimes

| Token | Default lifetime | Server setting |
|---|---|---|
| Access token | 15 minutes (900 s) | `ACCESS_TOKEN_TTL_SECONDS` |
| Refresh token | 7 days | `REFRESH_TOKEN_TTL_DAYS` |

When the access token expires, either sign in again or call `POST /api/auth/refresh` with the refresh cookie. Each refresh returns a new access token and **rotates** the refresh cookie: the old refresh token stops working. Reusing an old refresh token is treated as theft and ends the session. `POST /api/auth/logout` revokes the session behind the cookie.

With curl, keep the cookie in a file:

```bash
# Sign in and store the refresh cookie
curl -c botream.cookies -X POST http://rpa-server:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"api-runner","password":"<password>"}'

# Later: a new access token (and a new cookie)
curl -b botream.cookies -c botream.cookies -X POST http://rpa-server:3000/api/auth/refresh
```

> **Note:** Sign-in attempts are rate limited (by default 10 per minute, `LOGIN_RATE_LIMIT_PER_MINUTE`). A script should sign in once and reuse the access token until it expires, not sign in for every call.

## Calling the API

Send the access token in the `Authorization` header:

```bash
TOKEN="eyJhbGciOi..."
curl http://rpa-server:3000/api/auth/me -H "Authorization: Bearer $TOKEN"
```

In PowerShell:

```powershell
$login = Invoke-RestMethod -Method Post -Uri "http://rpa-server:3000/api/auth/login" `
  -ContentType "application/json" -Body '{"username":"api-runner","password":"<password>"}'
$headers = @{ Authorization = "Bearer $($login.accessToken)" }
Invoke-RestMethod -Uri "http://rpa-server:3000/api/agents" -Headers $headers
```

### Errors

Failed requests answer with an HTTP status and a JSON body:

```json
{ "statusCode": 409, "code": "CONFLICT", "message": "No agent is online" }
```

Validation errors add an `issues` list with the `path` and `message` of each invalid field. Typical statuses: `400` invalid request, `401` missing or expired token, `403` the user's role may not do this, `404` not found (also for executions the user may not see), `409` the request conflicts with the current state.

## Interactive documentation (Swagger)

The server can publish an OpenAPI 3.1 description of the API with a Swagger UI:

| What | Address |
|---|---|
| Swagger UI | `http://<server>:<port>/api/docs` |
| OpenAPI document (JSON) | `http://<server>:<port>/api/docs/json` |

The documentation is on by default except in production. An installed Botream Server runs in production mode, so turn it on yourself: add `"API_DOCS": "true"` to `C:\ProgramData\Botream\Server\server.json` (or set the `API_DOCS=true` environment variable for the service) and restart the **BotreamServer** service. Each route in the Swagger UI shows its request and response schemas and a **Roles:** line with the roles allowed to call it; routes without that line accept any signed-in user. Click **Authorize** and paste an access token to try calls from the page.

## Endpoint groups

The table summarizes the main groups. The Swagger UI lists every route.

| Group | Main routes | Roles |
|---|---|---|
| Auth | `POST /api/auth/login`, `/refresh`, `/logout`, `GET /api/auth/me` | Public / any signed-in user |
| Tasks | `GET/POST /api/tasks`, `GET/PUT/DELETE /api/tasks/{id}`, versions, pull, push, clone, `GET/POST /api/folders` | Admin, Developer |
| Executions | `POST /api/executions` (run a task), `GET /api/executions`, `GET /api/executions/{id}`, `/logs`, `/failure`, `/cancel`, `GET /api/dashboard/stats` | Admin, Developer, Runner |
| Schedules | `GET/POST /api/schedules`, `PUT/DELETE /api/schedules/{id}`, `POST /api/schedules/{id}/run`, `GET /api/schedules/status` | Admin, Developer, Runner |
| Queues | `GET /api/queues`, `GET /api/queues/{id}/items` (Runner too); create and change queues, `POST /api/queues/{id}/items` to add items, retry and delete items | Admin, Developer (read: also Runner) |
| Vaults | `GET /api/vaults`, `GET /api/vaults/{id}/credentials`, credential routes (subject to the user's vault access); creating vaults and granting access is for Admins. No route ever returns a password. | Admin, Developer, Runner / Admin |
| Agents | `GET /api/agents` (live status), `GET /api/agent-groups`; approve and manage agents under `/api/admin/agents`, manage groups | Admin, Developer, Runner / Admin |
| Self-healing | `POST /api/healings/lookup`, `GET /api/selector-health`, `GET /api/selector-health/summary` | Admin, Developer (summary: also Runner) |
| Performance | `GET /api/performance`, `GET /api/performance/export` (Excel), business units | Admin (business unit list: Admin, Developer) |
| AI | `POST /api/ai/generate-task`, `/refine-recording`, `/explore`; `POST /api/executions/{id}/failure/analysis` | Admin, Developer; analysis also Runner |
| Administration | `/api/users`, `/api/roles`, `/api/settings`, `/api/audit-logs` | Admin |
| System | `GET /api/system/health` (public probe), `GET /api/system/health/details` | Public / Admin |

Live updates (execution logs, agent status) are not part of the REST API: the web app receives them over Socket.io on `/monitor`.

## Starting a run

`POST /api/executions` starts the current public version of a task, the same version schedules run.

| Field | Required | Meaning |
|---|---|---|
| `taskId` | yes | The task's id (shown in the address of the editor, `/tasks/<id>`, or returned by `GET /api/tasks`) |
| `agentId` | no | The agent to run on; without it, the first online agent that is not busy |
| `inputs` | no | Values for the task's inputs, by input name |

```bash
curl -X POST http://rpa-server:3000/api/executions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"taskId": 42, "agentId": 3, "inputs": {"customer": "ACME Ltd", "maxOrders": 5}}'
```

The answer (`201 Created`) is the new execution, including its `id`. Follow it with:

```bash
# Status and result
curl http://rpa-server:3000/api/executions/1234 -H "Authorization: Bearer $TOKEN"

# Log lines
curl http://rpa-server:3000/api/executions/1234/logs -H "Authorization: Bearer $TOKEN"

# Stop it
curl -X POST http://rpa-server:3000/api/executions/1234/cancel -H "Authorization: Bearer $TOKEN"
```

Poll `GET /api/executions/{id}` until the status is final. When a run failed, `GET /api/executions/{id}/failure` returns the failing line, the variables (secrets masked) and whether a screen picture exists (`GET /api/executions/{id}/failure/screenshot`).

> **Tip:** To feed a robot with work instead of starting it per item, add items to a [work queue](queues.html) with `POST /api/queues/{id}/items` and let a schedule process the queue.

## Roles

API calls follow the same rules as the web app. In short:

| Role | Through the API |
|---|---|
| **Admin** | Everything, including users, settings, agents, vault administration, audit log and performance |
| **Developer** | Tasks and folders, runs (including the user's local copies with `"workspace": "local"`), schedules, queues, vaults, self-healing, AI features |
| **Runner** | Run tasks, see the runs they started, schedules, read queues, use the vaults granted to them, agent status, failure analysis |

Runners only see the executions they started; for executions they may not see, the API answers `404`. Every security-relevant call (sign-ins, changes, credential access) is written to the audit log. See [Users and roles](users-roles.html) for details.
