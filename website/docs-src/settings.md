# Settings

Platform-wide configuration lives on one page, **Administration → Settings**, which needs the **Manage settings** permission (the Directory (LDAP) settings can only be changed by members of the Admin role); changes apply as soon as you save them.

## Working with the settings page

- Settings are grouped into cards: Directory (LDAP), Agents, Executions, Self-healing, Notifications, Mail (SMTP), AI, Performance and Audit. Each setting shows what it does and, once changed, who changed it and when.
- The sections start closed: click a section's title to open or close it. A closed section with changes shows how many are unsaved.
- Edit as many settings as you need, then click **Save changes** (or **Discard**). Settings marked **Unsaved** have not been saved yet. Every save is recorded in the [audit log](monitoring.html) with what changed.
- A setting you never changed uses its default, shown in the reference below. Robots and the server read the settings each time they need them, so there is nothing to restart.

### Secrets

The SMTP password, the AI API key and the directory lookup account's password are stored encrypted (AES-256-GCM) and are never shown again or returned by the API. The field shows that a value is stored; typing replaces it, **Clear** removes it, and leaving it empty keeps it. In the audit log a changed secret appears as "(changed)". Changing where a stored secret is sent (the SMTP server or user name, the lookup account, the AI address) needs the secret to be entered again.

### Mail (SMTP) for tasks

The Mail (SMTP) settings also send the mails of tasks: `mail --action:send` without `--smtp` hands the message to the server, so a task needs only `--to`, `--subject` and `--body`. Such mails come from **Sender address** (a `--from` becomes the reply address) unless **Tasks may send from any address** is on. See [mail](cmd:mail).

### Actions on the page

- **Send test email** (Mail (SMTP)): sends a message with the saved mail settings to an address you enter. Save your changes first.
- **Test sign-in** (Directory (LDAP)): tries a directory account with the saved settings and shows its groups and the roles it would get (directory groups are set on each role under **Administration → Roles**). See [Directory sign-in](users-roles.html#directory-sign-in).
- **Clean up now** (Executions): applies the retention settings at once instead of waiting for the next automatic cleanup, which runs every few hours.

### FTE and labour cost {#performance-settings}

The Performance settings say what one full-time employee (FTE) and one working hour stand for: the Performance report turns the human work the robots took over into FTE and, with an hourly cost, into the labour cost saved. See [FTE and cost](performance.html#fte-and-cost).

> **Tip:** Self-healing can also be set per task: open the task's details and choose under **Self-healing**. A task without its own choice follows the settings below. See [Finding elements reliably](finding-elements.html).

The reference below is generated from the settings the server knows, with their limits and defaults.
