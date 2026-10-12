/**
 * Ready-made tasks a new user can start from (the "Start from a template" gallery of the New task
 * dialog and of the editor's empty state). Each template is DSL text that parses and validates
 * without errors (tests/shared-tests/templates.test.ts); the things a user has to fill in are
 * `input` declarations with defaults, and the elements to capture are marked by a comment
 * starting with "CAPTURE THIS". Titles, descriptions and inputs are English here and translated by
 * the client when shown; the DSL (and its comments) stays English like every task.
 */

/** Gallery filter; the order here is the order of the filter buttons. */
export const TASK_TEMPLATE_CATEGORIES = ['Email', 'Excel & data', 'Web', 'Documents & AI', 'Files', 'Work queues', 'Approvals'] as const;
export type TaskTemplateCategory = (typeof TASK_TEMPLATE_CATEGORIES)[number];

export interface TaskTemplate {
  /** Stable id (kebab-case). */
  id: string;
  title: string;
  /** One or two sentences: what the task does. */
  description: string;
  category: TaskTemplateCategory;
  /** What the user fills in before the first run, e.g. "The mail account (vault and credential)". */
  inputs: readonly string[];
  /** The task as DSL text. */
  dsl: string;
}

/** Drops the first line break and the trailing whitespace of a template's DSL block. */
const dsl = (text: string): string => text.replace(/^\r?\n/, '').trimEnd();

export const TASK_TEMPLATES: readonly TaskTemplate[] = [
  {
    id: 'mail-save-pdf-attachments',
    title: 'Save PDF attachments of unread e-mails',
    description: 'Reads the unread e-mails with attachments, saves their PDF files into a folder and marks the e-mails as read.',
    category: 'Email',
    inputs: ['The mail account (vault and credential) and the IMAP server on the mail blocks', 'The folder for the attachments', 'The subject to look for'],
    dsl: dsl(String.raw`
comment --text:"Saves the PDF attachments of unread e-mails into a folder and marks the e-mails as read."
comment --text:"Before the first run: on the loop and on each mail block choose your vault and the mail account's credential (Vaults page), and the IMAP server of your provider."
input --name:attachmentFolder --type:string --default:"C:\Botream\Attachments" --required:false
input --name:subjectFilter --type:string --default:"Invoice" --required:false
folder --action:create --path:$attachmentFolder$
loop --type:mail --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --unread:true --subject:$subjectFilter$ --hasattachments:true --max:50 --variable:message
    mail --action:saveattachments --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --id:$message.Id$ --destination:$attachmentFolder$ --filter:"*.pdf" --output:savedFiles
    log --message:"Saved the PDF files of: $message.Subject$"
    mail --action:markread --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --id:$message.Id$
endloop
`),
  },
  {
    id: 'excel-to-web-form',
    title: 'Type Excel rows into a web form',
    description: 'Reads the rows of an Excel sheet and fills in a web form for each row, then saves it.',
    category: 'Web',
    inputs: ['The Excel file (a header row with Name, Email, Phone)', 'The address of the form', 'The form fields and the Save button (Capture)'],
    dsl: dsl(String.raw`
comment --text:"Reads customers from an Excel sheet and types each row into a web form."
comment --text:"The sheet needs a header row with the columns Name, Email and Phone (change the names in the blocks below to your columns)."
input --name:excelFile --type:string --default:"C:\Botream\Customers.xlsx" --required:false
input --name:formUrl --type:string --default:"https://example.com/customers/new" --required:false
excel --action:open --file:$excelFile$ --session:Customers
excel --action:readrange --session:Customers --output:customers
excel --action:close --session:Customers
browser --action:open --url:$formUrl$ --output:web
loop --type:datatable --table:$customers$ --variable:row
    comment --text:"CAPTURE THIS: select the next block, click Capture in the properties panel and click the Name field of the form."
    capture --browser:$web$ --action:settext --dompath:"//input[@name='name']" --value:$row.Name$
    comment --text:"CAPTURE THIS: the Email field."
    capture --browser:$web$ --action:settext --dompath:"//input[@name='email']" --value:$row.Email$
    comment --text:"CAPTURE THIS: the Phone field."
    capture --browser:$web$ --action:settext --dompath:"//input[@name='phone']" --value:$row.Phone$
    comment --text:"CAPTURE THIS: the Save button."
    capture --browser:$web$ --action:click --dompath:"//button[@type='submit']"
    log --message:"Entered $row.Name$"
    browser --browser:$web$ --action:navigate --url:$formUrl$
endloop
browser --browser:$web$ --action:close
`),
  },
  {
    id: 'pdf-invoices-ai-to-excel',
    title: 'Extract invoice fields from PDFs with AI',
    description: 'Reads every PDF invoice in a folder with AI (invoice number, date, supplier, total) and writes them into an Excel report.',
    category: 'Documents & AI',
    inputs: ['The folder with the PDF invoices', 'The Excel report file', 'An AI model in Settings → AI'],
    dsl: dsl(String.raw`
comment --text:"Reads every PDF invoice in a folder with AI and writes the fields into an Excel report."
comment --text:"Needs an AI model set up in Settings → AI. Change --fields to the fields you need."
input --name:invoiceFolder --type:string --default:"C:\Botream\Invoices" --required:false
input --name:reportFile --type:string --default:"C:\Botream\Invoice report.xlsx" --required:false
set --name:report --type:datatable
loop --type:eachfile --folder:$invoiceFolder$ --filter:"*.pdf" --variable:file
    try
        ai --action:extract --file:$file.Path$ --fields:"InvoiceNo, Date:date, Supplier, Total:number" --output:invoice
        datatable --action:addrow --name:report --value:{"File": "$file.Name$", "InvoiceNo": "$invoice.InvoiceNo$", "Date": "$invoice.Date$", "Supplier": "$invoice.Supplier$", "Total": "$invoice.Total$"}
    catch --error:err
        log --message:"Could not read $file.Name$: $err.Message$" --level:warning
    endtry
endloop
excel --action:open --file:$reportFile$ --session:Report --create:true
excel --action:writerange --session:Report --range:"A1" --data:$report$
excel --action:close --session:Report --save:true
log --message:"Invoice report written to $reportFile$"
`),
  },
  {
    id: 'web-table-to-excel',
    title: 'Copy a web page table into Excel',
    description: 'Opens a web page, reads an HTML table on it and writes the rows into an Excel file.',
    category: 'Excel & data',
    inputs: ['The address of the page', 'The table on the page (Capture)', 'The Excel file to write'],
    dsl: dsl(String.raw`
comment --text:"Copies an HTML table from a web page into an Excel file."
input --name:pageUrl --type:string --default:"https://example.com/prices" --required:false
input --name:excelFile --type:string --default:"C:\Botream\Web table.xlsx" --required:false
browser --action:open --url:$pageUrl$ --output:web
comment --text:"CAPTURE THIS: select the next block, click Capture in the properties panel and click any cell of the table."
capture --browser:$web$ --action:gettable --dompath:"//table" --output:table
browser --browser:$web$ --action:close
datatable --action:rowcount --name:table --output:rowCount
excel --action:open --file:$excelFile$ --session:Export --create:true
excel --action:writerange --session:Export --range:"A1" --data:$table$
excel --action:close --session:Export --save:true
log --message:"Copied $rowCount$ rows to $excelFile$"
`),
  },
  {
    id: 'excel-monthly-sales-summary',
    title: 'Monthly sales summary from Excel',
    description: 'Reads the sales of a month from Excel, calculates the revenue of every row, totals it per region and writes a summary report with the grand total.',
    category: 'Excel & data',
    inputs: ['The Excel file with the sales (a header row with Region, Product, Quantity, UnitPrice)', 'The report file to write'],
    dsl: dsl(String.raw`
comment --text:"Totals a month of sales per region: revenue per row, a group by region and a grand total, written into an Excel report."
comment --text:"The sales sheet needs a header row with the columns Region, Product, Quantity and UnitPrice (change the names in the blocks below to your columns)."
input --name:salesFile --type:string --default:"C:\Botream\Sales.xlsx" --required:false
input --name:reportFile --type:string --default:"C:\Botream\Sales summary.xlsx" --required:false
excel --action:open --file:$salesFile$ --session:Sales
excel --action:readrange --session:Sales --output:sales
excel --action:close --session:Sales
comment --text:"Revenue of every row: the formula is calculated for each row, and row.Quantity between dollar signs is that row's quantity."
datatable --action:addcolumn --name:sales --column:Revenue --value:=$row.Quantity$ * $row.UnitPrice$
datatable --action:groupby --name:sales --columns:Region --aggregates:"Revenue=sum(Revenue), Orders=count(), AverageOrder=avg(Revenue)" --output:summary
datatable --action:sort --name:summary --column:Revenue --ascending:false
datatable --action:aggregate --name:sales --function:sum --column:Revenue --output:totalRevenue
datatable --action:rowcount --name:summary --output:regionCount
excel --action:open --file:$reportFile$ --session:Report --create:true
excel --action:writerange --session:Report --range:"A1" --data:$summary$
excel --action:formatcell --session:Report --range:"A1:D1" --bold:true
excel --action:writecell --session:Report --col:A --row:=$regionCount$ + 3 --value:"Total"
excel --action:writecell --session:Report --col:B --row:=$regionCount$ + 3 --value:$totalRevenue$
excel --action:close --session:Report --save:true
log --message:="Total revenue " & format($totalRevenue$, "#,##0.00") & " in " & $regionCount$ & " regions, written to " & $reportFile$
`),
  },
  {
    id: 'web-search-results-to-excel',
    title: 'Collect search results from several pages into Excel',
    description: 'Opens a search page, reads every result (title, link, text) page after page with Extract data and writes them into an Excel file.',
    category: 'Web',
    inputs: ['The address of the search results', 'The results, their values and the Next button (Extract data wizard)', 'The number of pages and the Excel file'],
    dsl: dsl(String.raw`
comment --text:"Reads the results of a search page by page (Extract data) and writes them into an Excel file."
comment --text:"Open the search page in Chrome first, so the wizard can show how many results it finds."
input --name:searchUrl --type:string --default:"https://example.com/search?q=laptop" --required:false
input --name:maxPages --type:number --default:5 --required:false
input --name:excelFile --type:string --default:"C:\Botream\Search results.xlsx" --required:false
browser --action:open --url:$searchUrl$ --output:web
comment --text:"CAPTURE THIS: select the next block and click Extract data… in the properties panel: click two results, then the values you want, then the Next button."
capture --browser:$web$ --action:extract --dompath:"//div[@id='results']/div" --columns:[{"name":"Title","path":".//h3","read":"text"},{"name":"Link","path":".//a","read":"href"},{"name":"Text","path":".//p","read":"text"}] --next:"//a[normalize-space()='Next']" --maxpages:$maxPages$ --output:results
browser --browser:$web$ --action:close
datatable --action:rowcount --name:results --output:rowCount
excel --action:open --file:$excelFile$ --session:Results --create:true
excel --action:writerange --session:Results --range:"A1" --data:$results$
excel --action:close --session:Results --save:true
log --message:"Collected $rowCount$ search results into $excelFile$"
`),
  },
  {
    id: 'work-queue-items',
    title: 'Process work queue items',
    description: 'Takes the items of a work queue one at a time; a finished item is completed, an item that fails is marked failed with the reason (and retried by the queue).',
    category: 'Work queues',
    inputs: ['The work queue (Queues page)', 'The work for one item'],
    dsl: dsl(String.raw`
comment --text:"Processes the items of a work queue one at a time. Create the queue on the Queues page first; another task or a person adds the items."
loop --type:queue --queue:"Invoices" --variable:item
    try
        log --message:"Processing $item.Reference$ (attempt $item.Attempt$)"
        if --type:string --left:$item.Reference$ --operator:isempty
            throw --message:"The item has no reference" --type:business
        endif
        comment --text:"Put the work for one item here, e.g. book $item.Data$ in your system."
        queue --action:complete --item:$item$ --result:"Done"
    catch --error:err
        log --message:"Item $item.Reference$ failed: $err.Message$" --level:error
        queue --action:fail --item:$item$ --reason:$err.Message$
    endtry
endloop
comment --text:"The task error handler runs only when an error stops the whole task (e.g. the queue cannot be reached); the item in progress goes back to the queue."
onerror --error:taskError
    log --message:"The task stopped at line $taskError.CommandLine$: $taskError.Message$" --level:error
endonerror
`),
  },
  {
    id: 'daily-report-mail',
    title: 'Daily report e-mail about yesterday',
    description: "Finds yesterday's report files in a folder and sends a summary e-mail with yesterday's date. Schedule it to run every morning.",
    category: 'Email',
    inputs: ['The mail account (vault and credential) and the SMTP server', 'The sender and the recipients', 'The report folder'],
    dsl: dsl(String.raw`
comment --text:"Sends a summary e-mail about yesterday. Schedule it on the Schedules page, e.g. every weekday at 08:00."
comment --text:"Before the first run: on the mail block choose your vault and credential, the SMTP server and the sender."
input --name:reportFolder --type:string --default:"C:\Botream\Reports" --required:false
input --name:recipients --type:string --default:"team@company.com" --required:false
datetime --action:now --output:today
datetime --action:adddays --name:today --value:-1 --output:yesterday
datetime --action:format --name:yesterday --format:"dd.MM.yyyy" --output:yesterdayText
datetime --action:format --name:yesterday --format:"yyyy-MM-dd" --output:filePrefix
comment --text:"Yesterday's reports are the files whose names start with the date, e.g. 2026-10-11 Sales.xlsx."
folder --action:listfiles --path:$reportFolder$ --filter:"$filePrefix$*" --output:files
list --action:count --name:files --output:fileCount
set --name:fileList --type:string --value:""
loop --type:list --list:$files$ --variable:path
    string --action:concat --name:fileList --value:"$path$<br>"
endloop
set --name:subject --type:string --value:"Daily report $yesterdayText$"
string --action:trim --name:subject
mail --action:send --smtp:"smtp.office365.com" --port:587 --vault:"Mail" --credential:"Robot mailbox" --from:"robot@company.com" --to:$recipients$ --subject:$subject$ --bodytype:html --body:"Good morning,<br><br>$fileCount$ report file(s) were created on $yesterdayText$:<br>$fileList$<br>Botream"
log --message:"Daily report for $yesterdayText$ sent to $recipients$"
`),
  },
  {
    id: 'file-housekeeping',
    title: 'Archive files older than N days',
    description: 'Moves the files of a folder that have not changed for a number of days into an archive folder.',
    category: 'Files',
    inputs: ['The folder to clean up', 'The archive folder', 'The number of days'],
    dsl: dsl(String.raw`
comment --text:"Moves files older than a number of days from a folder into an archive folder."
input --name:sourceFolder --type:string --default:"C:\Botream\Downloads" --required:false
input --name:archiveFolder --type:string --default:"C:\Botream\Archive" --required:false
input --name:days --type:number --default:30 --required:false
folder --action:create --path:$archiveFolder$
datetime --action:now --output:today
set --name:moved --type:number --value:0
loop --type:eachfile --folder:$sourceFolder$ --filter:"*.*" --variable:file
    datetime --action:datediff --name:today --value:$file.ModifiedDate$ --output:ageDays
    if --type:number --left:$ageDays$ --operator:">=" --right:$days$
        file --action:move --source:$file.Path$ --destination:"$archiveFolder$\$file.Name$" --overwrite:true
        number --action:increment --name:moved
    endif
endloop
log --message:"Moved $moved$ file(s) older than $days$ days to $archiveFolder$"
`),
  },
  {
    id: 'approval-large-amount',
    title: 'Ask for approval of a large amount',
    description: "Asks a person in the web app's Inbox to approve a payment above a limit and goes on with the answer.",
    category: 'Approvals',
    inputs: ['The amount and the supplier (inputs of the task)', 'The approval limit', 'Who approves (Admin by default)'],
    dsl: dsl(String.raw`
comment --text:"Asks a person to approve a payment above a limit in the web app's Inbox, and goes on with the answer."
input --name:amount --type:number --default:12500 --required:false
input --name:supplier --type:string --default:"Contoso Ltd." --required:false
input --name:limit --type:number --default:10000 --required:false
if --type:number --left:$amount$ --operator:">" --right:$limit$
    humantask --action:ask --title:"Approve the payment of $amount$ to $supplier$" --fields:"Supplier, Amount:number, Comment:multiline" --values:{"Supplier": "$supplier$", "Amount": $amount$} --readonly:"Supplier, Amount" --outcomes:"Approve, Reject" --assignee:"Admin" --timeout:1440 --output:approval
    if --type:string --left:$approval.Outcome$ --operator:equals --right:"Approve"
        log --message:"Approved by $approval.CompletedBy$"
        comment --text:"Put the payment steps here."
    else
        log --message:"Rejected by $approval.CompletedBy$: $approval.Comment$" --level:warning
        stoptask --message:"The payment was rejected"
    endif
else
    log --message:"$amount$ is below the limit: no approval needed"
endif
`),
  },
];

/** The template with this id, if there is one. */
export function findTaskTemplate(id: string): TaskTemplate | undefined {
  return TASK_TEMPLATES.find((template) => template.id === id);
}
