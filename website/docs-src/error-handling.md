# Error handling and retries

When a command fails, the run stops with an error unless your task handles it. Use `try`/`catch`/`finally` to react to errors, `--retry` to try flaky steps again, and `throw` to stop on purpose when the data breaks a rule of your process.

## try, catch and finally

```botream
browser --action:open --url:"https://portal.example.com" --output:portal
try
    capture --browser:$portal$ --action:click --dompath:"#export" --timeout:20
catch --error:err
    log --message:"Export failed at line $err.CommandLine$: $err.Message$" --level:error
finally
    browser --action:close --browser:$portal$
endtry
```

- The **try** section runs first. When a command in it fails, the rest of the section is skipped.
- The **catch** section runs when a command in the try section failed. The error counts as handled: after the block, the task goes on with the next command.
- The **finally** section always runs at the end: after a successful try section, after catch, after an error no catch handled (which then goes on), and when `break` or `continue` leaves the block. Close browsers, workbooks and connections here.
- A try needs a catch, a finally or both, in that order.
- An error (or a `break`/`continue`) inside finally replaces whatever came before it. A cancelled run skips finally.

In the editor, add the sections from the palette (under **Try**), from the **+ Catch** and **+ Finally** buttons on the block's end line, or from **Sections** in the properties panel.

### The error variable

`catch --error:err` puts the error into a record variable named `err` (choose any name; in the properties panel it is the **Error** field). There is no built-in error variable: a catch without `--error` handles the error without keeping its details.

| Field | Value |
|---|---|
| `$err.Message$` | The error message |
| `$err.Type$` | `Business` or `System` (see below) |
| `$err.CommandLine$` | Line number of the failing command, as shown in the editor |
| `$err.CommandType$` | The failing command, such as `capture` or `throw` |
| `$err.Timestamp$` | When the error happened |

Tasks written when every catch filled a built-in `$error$` keep working: when they are opened, each of their catch sections gets `--error:error`.

`catch` can also copy the message and the line into variables of your own:

```botream
try
    excel --action:open --file:C:\In\orders.xlsx --session:orders
catch --errormessage:problem --errorline:failedAt
    log --message:"Line $failedAt$: $problem$" --level:error
endtry
```

## Business and system errors

Botream distinguishes two kinds of errors:

| Type | What it means | Examples | Retried? |
|---|---|---|---|
| **System** | The application, the network or the machine failed. Trying again may work. | Element not found, timeout, file missing, connection refused | Yes |
| **Business** | A rule of your process is broken. Trying again changes nothing. | Invoice has no total, customer unknown, approval missing | No |

Every error a command raises is a system error. Errors you raise with `throw` are business errors unless you say otherwise. A called task's error keeps its type through `runtask`.

The type decides what happens next:

- `--retry` repeats only system errors.
- In `loop --type:queue`, a round that fails with a system error puts the work item back for another attempt (while the queue allows retries); a business error fails the item for good. See [Work queues](queues.html).
- The execution page shows a failed run as **Business rule** or **System error**.

### Handling one type only

`catch --errortype:business` (or `system`) handles only errors of that type. The other type passes on to an outer catch, after the finally sections in between have run.

```botream
try
    runtask --name:BookInvoice --invoiceNo:$row.No$
catch --error:err --errortype:business
    log --message:"Skipped invoice $row.No$: $err.Message$" --level:warning
endtry
```

## Raising errors with throw

`throw` stops the normal flow with an error of your own. The nearest catch handles it; without one, the run fails with your message.

```botream
if --condition:$total$ <= 0
    throw --message:"Invoice $no$ has no total"
endif
if --condition:$response.StatusCode$ = 503
    throw --message:"The booking service is unavailable" --type:system
endif
```

- `--type:business` is the default; use `--type:system` for technical failures you detect yourself, so that retries and queues treat them as such.
- `--message` is required, except inside a catch section: there, `throw` without a message passes the caught error on to the next catch outside, keeping its message and type.

```botream
try
    database --action:execute --session:erp --query:"UPDATE Orders SET Status='Booked' WHERE Id=@id" --params:id=$id$
catch --error:err
    log --message:"Booking failed: $err.Message$" --level:error
    throw
endtry
```

## Retrying a command

### Passing problems are tried again by themselves

Commands that work with screens and files (`capture`, `desktop`, `image`, `sap`, `mouse`, `sendkeys`, `browser`, `window`, `excel`, `csv`, `pdf`, `file`, `folder`, `zip`, `xml`, `json`) try once more, after 1.5 seconds, when they fail for a reason that passes by itself:

- the page was loading or re-rendering while it was used (the element came off the page for a moment);
- a loading overlay or spinner covered the element;
- another program had the file open;
- a desktop element was being rebuilt.

The log says so ("A passing problem: … Trying once more"), and "The second try worked" when it did. Actions that must not happen twice, such as clicks, key presses, choices and uploads, are tried again only when the problem means they did not happen at all (the target was covered or gone). An element that is not found is not tried again: the command already waited its `--timeout` for it, and [self-healing](finding-elements.html) handles elements that changed. `mail`, `restapi` and `database` are not tried again by themselves, because their request may have reached the other side; give them `--retry` when repeating is safe.

`--retry:0` turns the automatic try off for a command; any other `--retry` replaces it.

### --retry

These commands accept `--retry` (number of extra attempts) and `--retryinterval` (seconds between attempts, default 1):

| Command | Typical use |
|---|---|
| `capture` | A web element that appears late or a page that is slow |
| `desktop` | A desktop element that is not ready yet |
| `database` | A connection or query that fails now and then |
| `mail` | A mail server that refuses a connection |
| `restapi` | A service that times out or answers with an error |
| `ai` | An AI model that is busy |
| `file --action:wait` | A file that is still being written |
| `runtask` | A called task that fails for a technical reason |

```botream
restapi --action:post --url:"https://api.example.com/bookings" --body:$booking$ --output:response --retry:3 --retryinterval:5
capture --browser:$shop$ --action:click --dompath:"#checkout" --retry:2 --retryinterval:2
```

Each failed attempt writes a warning to the log ("Attempt 1 of 4 failed: … Retrying in 5s"). When the last attempt fails too, the command fails with its error, which a catch can handle. Business errors are never retried.

> **Tip:** Web and desktop commands already wait up to `--timeout` seconds (30 by default) for their element. Use `--retry` for failures that a later attempt can cure, not to make a short timeout longer.

## Retrying a group of commands {#retry-block}

`--retry` repeats one command. When several commands belong together, such as signing in to a portal and opening a page, put them in a **retry** block (UiPath's Retry Scope): when any of them fails, the block waits and runs all of them again from the top.

```botream
retry --times:3 --interval:5
    browser --action:open --url:"https://portal.example.com" --output:portal
    capture --browser:$portal$ --action:click --dompath:"#login"
    wait --type:element --browser:$portal$ --dompath:"#dashboard" --failontimeout:true
endretry
```

| Parameter | Default | Meaning |
|---|---|---|
| `--times` | 3 | Attempts in all, the first one included |
| `--interval` | 1 | Seconds to wait before the next attempt |
| `--until` | – | A condition (written like `if --condition`) that must be true after the commands ran; while it is false the block tries again |

```botream
retry --times:10 --interval:30 --until:"$status$ = Ready"
    restapi --action:get --url:"https://api.example.com/jobs/$jobId$" --output:job
    set --name:status --value:$job.Json.status$
endretry
```

- Each new attempt writes a warning to the log: "Attempt 2 of 3 after: …" with the error and its line.
- When the last attempt fails, the error goes on as usual: a `try` around the block catches it, otherwise the run fails. With `--until`, a condition that is still false after the last attempt fails the block ("The retry condition was still false after 10 attempts").
- Business errors (`throw`) are not retried, nor errors after which the action may already have happened (a mail the server may have taken) — the error goes on at once.
- `break` and `continue` inside the block leave it at once, as do `stoptask` and stopping the run.
- While debugging, the run stops only at the error of the last attempt; *Step into* goes into the block.
- The commands inside still use their own `--retry` (and the automatic second try) first.

In the editor, add **Retry** from the palette (Error Handling), drop the commands into it and set the attempts in its properties. The retry block needs the current agent: an older agent is not sent such a task, and the run is refused with a message to update the agent.

## Waits that time out

`wait` does not fail when its time is up: it logs a warning, the task goes on, and `--output` receives `false`. Add `--failontimeout:true` to make it fail, so that a catch handles it.

```botream
wait --type:fileexists --path:C:\In\*.csv --timeout:300 --failontimeout:true
```

## Messages and prompts

Cancelling a `prompt` dialog on the agent machine fails the command. Wrap it in try/catch when the person may cancel.

## When a run fails

When an error that no catch handles ends a run, the agent keeps a snapshot before it closes browsers and sessions. The execution page shows:

- the error message with the failing line and command, and whether it was a **Business rule** or a **System error**;
- **Screen when the task failed**: a picture of the agent machine's screen at that moment (click for full size);
- **Variables at the failure**: every variable of the task, with passwords masked and long values shortened.

When the failure happens inside a called task, the snapshot is the called task's, where it actually failed.

### AI failure analysis

When an AI model is set up, **Analyze with AI** on a failed run explains what happened, the likely cause and how to fix it, from the error, the failing command, the log and the variables (passwords are left out). The answer is kept with the run. See [AI features](ai.html).

### Stopping at errors while debugging

In a debug run, **Stop at errors no catch handles** (on by default) pauses the run at the failing command, so you can look at the variables before the run fails. See [Debugging](debugging.html).

## Good practice

- Open browsers, Excel sessions and database connections just before the `try` and close them in `finally`, so they are closed even after an error (a close in finally that refers to something never opened fails itself).
- Throw business errors for bad data and keep them out of retries; let technical failures be system errors.
- Wrap steps that fail now and then as a whole (sign in, open the page) in a `retry` block, and put a `try` around it for what to do when every attempt failed.
- Name the error in catch sections (`catch --error:err`) and log `$err.Message$` and `$err.CommandLine$`; the line number matches the editor.
- In loops over many items, put the try inside the loop so one bad item does not stop the batch, or use `loop --type:queue`, which handles each item's failure for you.
