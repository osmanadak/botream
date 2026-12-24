# Export and import

Tasks move between Botream servers as a **task package**: a ZIP file with one text file per task in Botream's [task language](dsl.html).

Exporting and importing need the **Edit tasks** permission. Both are written to the audit log.

## Export

On the **Tasks** page:

- **Export** in a task's menu downloads that task.
- **Export folder** (in the header while a folder is selected) downloads every task in the folder and its subfolders.

The package also takes the tasks they call with `runtask`, `stoptask`, `pausetask` and `resumetask`, directly or through each other, so it runs as a whole on the other server. Each task is exported as its current public version; a task that was never pushed is exported from your local copy. You only get the tasks you can see.

The file is named after the task or folder and the date, for example `botream-Invoices-2026-12-11.zip`. Inside:

| Entry | Content |
|---|---|
| `botream-package.json` | The list of tasks: folder, name, description |
| `tasks/<folder>/<name>.txt` | Each task as text |

Calls between tasks of the package are written as package paths (`Finance/Login`), so they keep working wherever the package is imported.

## Import

1. On the **Tasks** page, choose **Import**.
2. Drop the ZIP file in the window or click to choose it.
3. **Import into**: the folder the package's folders are created under, or **No folder (top level)**.
4. **When a task of the same name is already there**: **Import it under a new name** (`Login (2)`) or **Skip it** (calls to it then go to the existing task).
5. Choose **Import**.

The tasks arrive in **your local workspace**, not pushed: nobody else sees them, and schedules do not use them yet. Check them in the editor, then [push](versions.html#push) them.

The result lists:

| List | Meaning |
|---|---|
| **Imported** | The tasks that were added, with the new name when one was renamed |
| **Skipped** | Tasks whose name was taken (with **Skip it**) |
| **Not imported (errors)** | Tasks whose text has errors, with the line and the message; the others are imported |
| **Called tasks that do not exist** | Calls to tasks that are neither in the package nor on this server: create them or change the call |

Missing folders are created; folders that exist are reused. Calls between the imported tasks are changed to their new place and name.
