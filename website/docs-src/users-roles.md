# Users and roles

Every person who signs in to Robira has a user account with exactly one role, and the role decides which pages they see and what the server lets them do.

## Roles

Robira has four built-in roles. You cannot add roles or change their permissions; you assign a role to each user.

| Role | Typical user | In short |
|------|--------------|----------|
| **Admin** | Platform administrator | Everything, including users, agents, vaults, settings and the audit log. |
| **Developer** | RPA developer | Builds, runs, debugs and schedules tasks; uses every vault. |
| **Runner** | Operator | Runs tasks and follows their own runs; uses the vaults granted to them. |
| **User** | Business user | Can sign in and see the dashboard welcome page; no access to tasks or runs. |

### What each role can do

These are the permissions the server enforces. The **Administration → Roles** page shows the same table.

| Capability | Admin | Developer | Runner | User |
|------------|:-----:|:---------:|:------:|:----:|
| Create, edit and delete tasks and folders | Yes | Yes | – | – |
| Capture web and desktop elements | Yes | Yes | – | – |
| Start and stop task runs | Yes | Yes | Yes | – |
| See every execution and its live log | Yes | Yes | – | – |
| See the executions they started | Yes | Yes | Yes | – |
| Create, change and run schedules (API) | Yes | Yes | Yes | – |
| Schedules page in the web app | Yes | Yes | – | – |
| Create vaults and grant access to them | Yes | – | – | – |
| Use credentials | Every vault | Every vault | Granted vaults | – |
| Add, change and delete credentials | Yes | – | – | – |
| Manage users and roles | Yes | – | – | – |
| Approve agents and manage agent groups | Yes | – | – | – |
| Settings, audit log, system health, performance report | Yes | – | – | – |
| Sign in and see the dashboard | Yes | Yes | Yes | Yes |

### Pages per role

The menu shows only the pages a role may open:

| Page | Roles |
|------|-------|
| **Dashboard** | All (the **User** role sees a welcome page without run figures) |
| **Tasks**, **Selector health**, **Schedules** | Admin, Developer |
| **Executions**, **Queues**, **Vaults**, **Command reference** | Admin, Developer, Runner |
| **Administration**: **Users**, **Roles**, **Agents**, **Settings**, **Performance**, **Audit log**, **System health** | Admin |

Runners start tasks and manage schedules through the [API](api.html); in the web app they follow their runs under **Executions**, see the queues and use the vaults granted to them. See [Running tasks](running-tasks.html) and [Vaults and credentials](vaults.html).

### Role descriptions

On **Administration → Roles**, each role card shows the number of active users and a description. Click the edit button on a card to change the description, for example to say who in your company gets the role.

## Manage users

Open **Administration → Users**. The list shows each user's name, username and email, **Role**, **Status** (**Active** or **Inactive**) and **Last login**. Search by name, username or email.

### Add a user

Click **Add user** and fill in the **New user** dialog:

| Field | Rules |
|-------|-------|
| **Username** | At least 3 characters: letters, digits, `.`, `_` and `-`. It cannot be changed later. |
| **Email** | A valid address; each address can belong to one user only. |
| **First name**, **Last name** | Optional. |
| **Password** | See the password policy below. |
| **Role** | One of the four roles (default **Developer**). |
| **Active** | Whether the user can sign in. |

### Edit a user

Choose **Edit** in the row's menu, or double-click the row. Leave **New password** blank to keep the current password.

Changing a user's password or role, or deactivating them, signs them out on every device at once.

> **Note:** You cannot change your own role or deactivate your own account, and at least one active Admin must always remain.

### Deactivate a user

Choose **Deactivate** in the row's menu. The user is signed out immediately and can no longer log in. Users are never deleted: their history, such as the runs they started and their audit entries, stays intact. To let them back in, edit the user and switch **Active** on.

## Password policy

Passwords must:

- be 8 to 128 characters long,
- contain at least one letter,
- contain at least one digit.

Passwords are stored only as bcrypt hashes; nobody, administrators included, can read them.

## Signing in and sessions

- Sign in with your username and password. A failed sign-in does not tell whether the username exists.
- Sign-in attempts are rate limited per minute (10 by default), so passwords cannot be guessed quickly.
- After sign-in, the browser holds a short-lived access token (15 minutes by default) and a refresh cookie (7 days by default) that renews it in the background. You stay signed in while you use Robira, also across tabs.
- **Sign out** in the user menu (top right) ends the session.
- If a refresh token that was already used is presented again, Robira treats it as stolen: it ends all sessions of that user and records the event in the audit log.

The token lifetimes and the sign-in rate limit are part of the server's configuration file; see [Install the server](install-server.html).

## Audit

Sign-ins (successful and failed), sign-outs, refresh-token reuse, user creation, changes and deactivation, and role description changes are recorded in the [audit log](monitoring.html#audit-log). Failed sign-ins include the reason, for example an unknown user or a wrong password.
