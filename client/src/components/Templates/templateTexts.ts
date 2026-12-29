import type { TaskTemplate, TaskTemplateCategory } from '@botream/shared';
import { t } from '@/i18n';

/**
 * The shown texts of the task templates (@botream/shared TASK_TEMPLATES), written out here so the
 * translation check sees them. A text missing here (a new template) is shown in English.
 */
const TEXTS: Readonly<Record<string, string>> = {
  // Save PDF attachments of unread e-mails
  'Save PDF attachments of unread e-mails': t('Save PDF attachments of unread e-mails'),
  'Reads the unread e-mails with attachments, saves their PDF files into a folder and marks the e-mails as read.': t(
    'Reads the unread e-mails with attachments, saves their PDF files into a folder and marks the e-mails as read.',
  ),
  'The mail account (vault and credential) and the IMAP server on the mail blocks': t('The mail account (vault and credential) and the IMAP server on the mail blocks'),
  'The folder for the attachments': t('The folder for the attachments'),
  'The subject to look for': t('The subject to look for'),
  // Type Excel rows into a web form
  'Type Excel rows into a web form': t('Type Excel rows into a web form'),
  'Reads the rows of an Excel sheet and fills in a web form for each row, then saves it.': t(
    'Reads the rows of an Excel sheet and fills in a web form for each row, then saves it.',
  ),
  'The Excel file (a header row with Name, Email, Phone)': t('The Excel file (a header row with Name, Email, Phone)'),
  'The address of the form': t('The address of the form'),
  'The form fields and the Save button (Capture)': t('The form fields and the Save button (Capture)'),
  // Extract invoice fields from PDFs with AI
  'Extract invoice fields from PDFs with AI': t('Extract invoice fields from PDFs with AI'),
  'Reads every PDF invoice in a folder with AI (invoice number, date, supplier, total) and writes them into an Excel report.': t(
    'Reads every PDF invoice in a folder with AI (invoice number, date, supplier, total) and writes them into an Excel report.',
  ),
  'The folder with the PDF invoices': t('The folder with the PDF invoices'),
  'The Excel report file': t('The Excel report file'),
  'An AI model in Settings → AI': t('An AI model in Settings → AI'),
  // Copy a web page table into Excel
  'Copy a web page table into Excel': t('Copy a web page table into Excel'),
  'Opens a web page, reads an HTML table on it and writes the rows into an Excel file.': t(
    'Opens a web page, reads an HTML table on it and writes the rows into an Excel file.',
  ),
  'The address of the page': t('The address of the page'),
  'The table on the page (Capture)': t('The table on the page (Capture)'),
  'The Excel file to write': t('The Excel file to write'),
  // Monthly sales summary from Excel
  'Monthly sales summary from Excel': t('Monthly sales summary from Excel'),
  'Reads the sales of a month from Excel, calculates the revenue of every row, totals it per region and writes a summary report with the grand total.': t(
    'Reads the sales of a month from Excel, calculates the revenue of every row, totals it per region and writes a summary report with the grand total.',
  ),
  'The Excel file with the sales (a header row with Region, Product, Quantity, UnitPrice)': t('The Excel file with the sales (a header row with Region, Product, Quantity, UnitPrice)'),
  'The report file to write': t('The report file to write'),
  // Collect search results from several pages into Excel
  'Collect search results from several pages into Excel': t('Collect search results from several pages into Excel'),
  'Opens a search page, reads every result (title, link, text) page after page with Extract data and writes them into an Excel file.': t(
    'Opens a search page, reads every result (title, link, text) page after page with Extract data and writes them into an Excel file.',
  ),
  'The address of the search results': t('The address of the search results'),
  'The results, their values and the Next button (Extract data wizard)': t('The results, their values and the Next button (Extract data wizard)'),
  'The number of pages and the Excel file': t('The number of pages and the Excel file'),
  // Process work queue items
  'Process work queue items': t('Process work queue items'),
  'Takes the items of a work queue one at a time; a finished item is completed, an item that fails is marked failed with the reason (and retried by the queue).': t(
    'Takes the items of a work queue one at a time; a finished item is completed, an item that fails is marked failed with the reason (and retried by the queue).',
  ),
  'The work queue (Queues page)': t('The work queue (Queues page)'),
  'The work for one item': t('The work for one item'),
  // Daily report e-mail about yesterday
  'Daily report e-mail about yesterday': t('Daily report e-mail about yesterday'),
  "Finds yesterday's report files in a folder and sends a summary e-mail with yesterday's date. Schedule it to run every morning.": t(
    "Finds yesterday's report files in a folder and sends a summary e-mail with yesterday's date. Schedule it to run every morning.",
  ),
  'The mail account (vault and credential) and the SMTP server': t('The mail account (vault and credential) and the SMTP server'),
  'The sender and the recipients': t('The sender and the recipients'),
  'The report folder': t('The report folder'),
  // Archive files older than N days
  'Archive files older than N days': t('Archive files older than N days'),
  'Moves the files of a folder that have not changed for a number of days into an archive folder.': t(
    'Moves the files of a folder that have not changed for a number of days into an archive folder.',
  ),
  'The folder to clean up': t('The folder to clean up'),
  'The archive folder': t('The archive folder'),
  'The number of days': t('The number of days'),
  // Ask for approval of a large amount
  'Ask for approval of a large amount': t('Ask for approval of a large amount'),
  "Asks a person in the web app's Inbox to approve a payment above a limit and goes on with the answer.": t(
    "Asks a person in the web app's Inbox to approve a payment above a limit and goes on with the answer.",
  ),
  'The amount and the supplier (inputs of the task)': t('The amount and the supplier (inputs of the task)'),
  'The approval limit': t('The approval limit'),
  'Who approves (Admin by default)': t('Who approves (Admin by default)'),
};

const CATEGORIES: Readonly<Record<TaskTemplateCategory, string>> = {
  Email: t('Email'),
  'Excel & data': t('Excel & data'),
  Web: t('Web'),
  'Documents & AI': t('Documents & AI'),
  Files: t('Files'),
  'Work queues': t('Work queues'),
  Approvals: t('Approvals'),
};

/** A template's title, description or input in the app's language. */
export const templateText = (text: string): string => TEXTS[text] ?? text;

export const categoryText = (category: TaskTemplateCategory): string => CATEGORIES[category];

/** Name and description for a task created from the template. */
export const templateTaskDefaults = (template: TaskTemplate) => ({ name: templateText(template.title), description: templateText(template.description) });
