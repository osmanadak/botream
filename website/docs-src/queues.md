# Work queues

A work queue holds work items (one invoice, one order, one request) that a task or a person adds and one or more robots process one at a time, each item ending as completed or failed on its own, with retries.

## How queues work

- A **queue** has a name, a description, a number of **Retries** and an optional **Deadline (SLA)**.
- A **work item** carries its **data** (a record or any value), an optional **reference** (a business key such as the invoice number), a **priority** and an optional **deadline**.
- A producer adds items: a task with `queue --action:add`, a person on the **Queues** page, or another system through the [API](api.html).
- A worker task takes items one at a time. Several agents can work the same queue at once; an item is never given to two runs.
- A [work queue trigger](triggers.html#queue-triggers) starts the worker task when items arrive; a [schedule](schedules.html) works too.
- Items are taken by **priority** (highest first), then by **deadline** (earliest first; items without one after those with one), then in the order they arrived.

Queues are stored in the Botream database; no extra component is needed.

### Item statuses

| Status | Meaning |
|--------|---------|
| **New** | Waiting to be processed. |
| **In progress** | Taken by a run that is processing it. |
| **Completed** | Processed successfully, optionally with a result. |
| **Failed** | Failed for good, with the reason. |

### References prevent duplicates

When you add an item with a reference, and an item with the same reference is already **New**, **In progress** or **Completed**, the item is not added again. A **Failed** item with that reference does not block a new one, so you can submit it again.

## Create a queue

Open **Queues** and click **New queue**:

- **Name**: tasks refer to the queue by this name, for example `--queue:Invoices`.
- **Description**: what the items are and which task processes them.
- **Retries**: how many times a failed item goes back to the queue before it stays failed (0: never, up to 100).
- **Deadline (SLA)** (optional): in minutes, how long after it is added an item must be done; see [Deadlines (SLA)](#deadlines-sla).

The list shows each queue with its item counts (**new**, **in progress**, **completed**, **failed**), its **Deadlines**, its **Retries** and when it changed. Users with the **Manage queues** permission (Developer by default) can edit or delete a queue.

> **Warning:** Deleting a queue deletes all its items. Tasks that use it fail until a queue with that name exists again.

## Add items from a task

Use `queue --action:add`. `--output` receives the new item's id.

```botream
loop --type:datatable --table:$invoices$ --variable:invoice
    queue --action:add --queue:Invoices --data:$invoice$ --reference:$invoice.No$ --priority:1 --output:itemId
endloop
```

- `--data`: the item, a record (`$invoice$`) or any value.
- `--reference` (optional): the business key; see above.
- `--priority` (optional, default 0): higher is taken first.
- `--due` (optional): the item's deadline, a date/time such as `$invoice.DueDate$` or `2026-11-10 17:00`. Midnight (a date without a time) means the end of that day. Without it the item gets the queue's SLA, if the queue has one.

```botream
queue --action:add --queue:Invoices --data:$invoice$ --reference:$invoice.No$ --due:$invoice.DueDate$
```

## Deadlines (SLA) {#deadlines-sla}

A deadline says by when an item must be done: the payment date of an invoice, or four hours after a customer request arrived.

- **Where it comes from:** the item's own (`--due`, or `dueAt` when items are added on the page or through the API), else the queue's **Deadline (SLA)** counted from when the item was added, else none.
- **Order:** among items of the same priority, the earliest deadline is taken first, so items close to their deadline move ahead on their own. Priority still comes first.
- **Overdue:** an item still **New** or **In progress** after its deadline is overdue. The Queues page counts overdue items per queue, and the items list marks them.
- **Email:** **Email when work items miss their deadline** in [Settings](settings.html) → Notifications lists the items that went past their deadline, checked every 30 seconds. Each item is in one email only.
- **On time:** the **Deadlines** column shows the share of items with a deadline that ended in the last 30 days in time (**% on time**): completed by the deadline counts as in time; completed later, or failed, as late. Hover for the numbers.

In a task, `$item.Due$` holds the deadline of the item taken (empty when it has none), for example to log how late an item is.

## Process items with a loop

Most worker tasks use `loop --type:queue`. It takes one item per round until the queue has no new items:

```botream
loop --type:queue --queue:Invoices --variable:item
    log --message:"Invoice $item.Data.InvoiceNo$ (attempt $item.Attempt$)"
    runtask --name:"BookInvoice" --invoice:$item.Data$
endloop
```

- A round that ends normally **completes** its item.
- A round that fails with an error **fails** its item, and the loop goes on with the next one, so one bad item never stops the batch.
- A system error (element not found, timeout, network) puts the item back while the queue has retries left. A business error (raised with `throw`) fails the item for good: retrying would not change the data. See [Error handling](error-handling.html).
- Inside the round you can close the item yourself with `queue --action:complete` or `queue --action:fail`; the loop then leaves it alone.
- `break` ends the loop after the current item.

The loop variable is a record:

| Property | Content |
|----------|---------|
| `$item.Data$` | The item's data; read fields with `$item.Data.Field$` |
| `$item.Reference$` | The reference, if any |
| `$item.Id$` | The item's id |
| `$item.Attempt$` | Which processing round this is (1 for the first) |
| `$item.Due$` | The item's deadline, if it has one |

## The queue command

`queue` has five actions. See the [queue](cmd:queue) command reference for every parameter.

| Action | What it does |
|--------|--------------|
| `add` | Adds an item; `--output` receives its id. |
| `next` | Takes the next new item (priority, then deadline, then arrival) and marks it in progress for this run. |
| `complete` | Marks the item this run took as completed; `--result` keeps an outcome with it. |
| `fail` | Marks the item as failed with `--reason`. |
| `count` | Counts items, optionally by `--status` (`new`, `inprogress`, `completed`, `failed`). |

### Processing items by hand

Instead of the loop, you can take and close items yourself:

```botream
queue --action:next --queue:Invoices --output:item
if --type:boolean --value:$item.Found$ --is:false
    log --message:"Nothing to do"
else
    try
        runtask --name:"BookInvoice" --invoice:$item.Data$ --bookingNoTo:bookingNo
        queue --action:complete --item:$item$ --result:$bookingNo$
    catch --error:err
        queue --action:fail --item:$item$ --reason:$err.Message$ --retry:true
    endtry
endif
```

- `next` returns a record with `Found`, `Id`, `Reference`, `Data`, `Attempt`, `Priority` and `Due`. `Found` is false when the queue has no new item.
- `fail` without `--retry` is final: use it for business decisions (the invoice is invalid). With `--retry:true` the item goes back to the queue while the queue has retries left; use it for technical failures.
- Only the run that took an item can complete or fail it.

```botream
queue --action:count --queue:Invoices --status:new --output:pending
log --message:"$pending$ invoices are waiting"
```

> **Note:** The queue command needs the server: the agent asks Botream Server for every action, and the server checks that the agent is running that execution.

## Retries

An item's **Attempt** counts its processing rounds. When an item fails with a retry allowed, it goes back to **New** as long as its attempt is not greater than the queue's **Retries**; after that it stays **Failed** with the reason. With **Retries** set to 2, an item is tried at most three times.

## When a run ends early

When an execution ends while it still has items **In progress** (it was stopped, it crashed, or its agent was lost), the server releases them: each goes back to **New**, or to **Failed** when it has no retries left, with the reason *The run ended before the item was completed*.

## Manage items on the Queues page

Click the items button (or double-click a queue) to open its items:

- Filter by status: **All**, **New**, **In progress**, **Completed** or **Failed**, each with its count.
- Search by **Reference**.
- Each item shows its reference (or number), when and by whom it was added, its status, attempt and priority, its **Deadline** (with **Overdue**, **In time** or **Late**), its **Data** (hover for the whole value) and its **Outcome**: the error, the result, or a link to the execution processing it.

Users with **Manage queues** can also:

- **Back to the queue**: put a **Failed** item back to **New** with its attempts reset.
- **Delete** an item that is not in progress.
- **Add items**: paste JSON, one item or a list.

### Bulk load items

In **Add items**, an item is either its data itself, or an object with `data`, `reference`, `priority` and `dueAt` (a date and time; without an offset it is your computer's time):

```json
[
  {"data": {"invoiceNo": "A-17", "total": 120}, "reference": "A-17"},
  {"data": {"invoiceNo": "A-18", "total": 80}, "reference": "A-18", "priority": 5, "dueAt": "2026-11-10T17:00"}
]
```

Tasks read these fields as `$item.Data.invoiceNo$`. Up to 5,000 items can be added at once. Items whose reference is already in the queue are skipped, and the confirmation tells you how many.

## Who can use queues

| Permission | Access |
|------|--------|
| **Manage queues** (Admin, Developer by default) | Create, edit and delete queues; add, retry and delete items. |
| **Run tasks** (also Runner) | See queues and their items. |

Creating, changing and deleting queues is recorded in the [audit log](monitoring.html#audit-log).

> **Tip:** Measure how much work a queue loop does with `--measure:true`; see [Performance measurement](performance.html).
