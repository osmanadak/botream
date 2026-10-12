# Vaults and credentials

Vaults keep the user names and passwords your tasks sign in with: passwords are encrypted, never shown to anyone, and handed to an agent only while it runs a task that needs them.

## Vaults and credentials

- A **vault** groups credentials, for example *Production* or *Test systems*.
- A **credential** lives in a vault and has a **Name**, a **Username**, a **Password** and a **Description**. Tasks refer to it by vault name and credential name.

Open **Vaults** to see the vaults you can use. Select a vault on the left to list its credentials with their username and the time they were last updated. The password column always shows dots.

## Create vaults and credentials

Only administrators create and change vaults and credentials.

1. Click **New vault**, enter a name and a description, and save.
2. Select the vault and click **New credential**.
3. Enter the **Name** (tasks use it; quotes and backticks are not allowed), the **Username**, the **Password** and an optional **Description**, then click **Create**.

To change a credential, open its menu and choose **Edit or replace password**. Leave **Password** empty to keep the stored one. The vault's own menu offers **Rename or describe** and **Delete vault**.

> **Warning:** Deleting a vault deletes all its credentials. Deleting a credential, or renaming it or its vault, makes the tasks that use it fail until you update them.

## Who can use a vault

| Permission | Access |
|------|--------|
| **Manage vaults** (Admin by default) | Every vault: create, change and delete vaults and credentials, and grant access. |
| **Use every vault** (Developer by default) | Use every vault: see credential names and usernames, and run tasks that read them. |
| **Run tasks** without the two above (Runner by default) | Use only the vaults granted to them or to one of their roles. |
| None of them (User by default) | No access. |

To grant access, select the vault and click **Access** (**Manage vaults** only). In the **Access to** *vault* drawer, click **Add role or user**, choose a role or a user and keep **Use** ticked, then click **Save**. An empty list means only users with **Manage vaults** or **Use every vault** can use the vault. A user with several roles can use the vaults granted to any of them.

A grant always means *use*: tasks started by that role or user may read the vault's credentials. Nobody but an administrator can add, change or delete credentials, and nobody can view a stored password.

## Use a credential in a task

Read a credential into a variable with `set --type:credential`, then use its `Username` and `Password` properties:

```botream
set --name:erp --type:credential --vault:"Production" --credential:"ERP Bot"
browser --action:open --url:"https://erp.example.com/login" --output:web
capture --browser:$web$ --action:settext --dompath:"//input[@id='user']" --value:$erp.Username$
capture --browser:$web$ --action:settext --dompath:"//input[@id='password']" --value:$erp.Password$
capture --browser:$web$ --action:click --dompath:"//button[@type='submit']"
```

In the properties panel, the **vault** and **credential** fields offer pickers with the vaults and credentials you can use.

> **Tip:** On the **Vaults** page, the copy button next to a credential copies the matching `set --type:credential` line to the clipboard.

Commands that take a credential variable, such as [mail](cmd:mail), accept it directly, for example `--credential:$mailbox$`.

### Email accounts

The [mail](cmd:mail) command asks for its account itself: choose the **vault** and the **credential** in the properties panel (they are shown with the required fields), and it signs in with that credential's user name and password. There is no separate `set` line, and the password never appears in the task:

```botream
mail --action:send --smtp:"smtp.gmail.com" --port:587 --vault:"Mail" --credential:"Robot mailbox" --from:"robot@company.com" --to:"team@company.com" --subject:"Report" --body:"The report is attached" --attachment:"C:\Reports\daily.pdf"
mail --action:read --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --subject:"Invoice" --output:messages
```

Store the mail address (or the account's user name) as the credential's user name. Gmail, Outlook.com and Yahoo do not accept the normal password from programs: turn on 2-step verification for the account and store an **app password** instead. Microsoft 365 mailboxes where password sign-in is switched off use `--authtype:oauth2` with an app registration; see [mail](cmd:mail). A relay server that takes mail without signing in needs no credential (`--authtype:none`).

If the server refuses the sign-in, the error says so and the command is not repeated by `--retry`, because repeated failures can lock the account.

### When the password is read

The agent asks the server for the credential when the `set --type:credential` command runs. The server hands it over only if:

- the agent is running that execution and the execution is running, and
- the user who started the run may use the vault. For a scheduled run, that is the user who created the schedule.

Otherwise the command fails with a message such as *The user who started the execution has no access to vault 'Production'*.

## How passwords are protected

- **Encrypted at rest** with AES-256-GCM. The key is set on the server at installation; back it up with the server, because stored passwords cannot be read without it. See [Upgrade and backup](upgrade-backup.html).
- **Never shown**: no page and no API returns a password, not even to administrators. A password can only be replaced.
- **Masked in logs**: the agent replaces every password it has read with `***` in log lines, error messages, the error variable of a catch and task outputs. The variables shown in [failure details](running-tasks.html#failure-details) and in the debugger are masked too.
- **Sent only while running**: agents receive a password only during the run that asks for it.

> **Note:** Use HTTPS between the server, browsers and agents in production, so credentials never cross the network in plain text. See [Install the server](install-server.html).

## Audit

Every vault and credential change, every grant change and every attempt to read a credential is recorded in the [audit log](monitoring.html#audit-log), without the password:

| Action | When |
|--------|------|
| Vault create / update / delete | A vault is created, renamed or described, or deleted. |
| Vault permissions change | The access list of a vault is saved. |
| Credential create / update / delete | A credential is created, changed or deleted. |
| Credential access | An agent read a credential for a run. |
| Credential access denied | A run asked for a credential it may not use. |
