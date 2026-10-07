# Task tests

A test runs a task with sample inputs and checks what comes out: whether the run completes (or fails as it should, for example on bad data) and the values of its outputs. Tests are kept with the task, run on a real agent like any run, and can be required to pass before a task is pushed.

## Add a test {#add-a-test}

In the editor, open the **TESTS** tab on the left and click **New test**:

| Field | Description |
|---|---|
| **Name** | What the test proves, e.g. *Doubles the amount* or *Refuses a negative amount*. |
| **Run with** | A value for each `input` the task declares. Empty inputs take their default. |
| **Expect** | **The run completes**, or **The run fails** — then optionally **Error message contains** and the **Error type** (*Business* for `throw`, *System* for technical failures). |
| **Check an output** | For each `output` to check: the output, a comparison (*equals*, *does not equal*, *contains*, *does not contain*, *is empty*, *is not empty*, *is greater than*, *is less than*, *matches (regex)*) and the value. |
| **The run may take up to** | Seconds before the test counts as failed (600 by default). |
| **Active** | Inactive tests are kept but skipped by **Run all**. |

Comparisons: numbers are compared as numbers (`42` equals `42.0`); *contains* ignores case; lists and records are compared as JSON text, and an empty list or record is empty.

## Run the tests {#run-the-tests}

**Run all** runs every active test; the ▶ button next to a test runs only that one. The tests run one after another, each as a run on an agent (any free agent), and the tab shows the result as each finishes:

- ✔ passed, ✖ failed, ⟳ running; grey when the task has changed since the test ran (the result no longer counts).
- Hover the result to see every check — what was expected and what came — and a link to the run with its log and failure details.

Tests run the task **as it is saved**: save your changes first. In your local workspace they run your local copy; when you only view the public version, they run that.

## Require passing tests to push {#require-passing-tests}

In the task's details (**Task details** in the task list), turn on **Pushing needs passing tests**. Pushing then needs every active test to have passed **on your local copy as it is now**; after any change, run the tests again. The push dialog shows how many tests passed and offers **Run tests**.

## Good practice {#good-practice}

- Test the rules of the process: one test for a normal case, one for each kind of bad input that must be refused (expect a failure with a business error).
- Keep tests independent of what other tests did: each run starts with its own inputs.
- Tests act on real systems. Point them at a test environment through inputs or [global values](variables.html#global-values), not at production.
- Creating, changing, deleting and running tests is recorded in the [audit log](monitoring.html#audit-log).
