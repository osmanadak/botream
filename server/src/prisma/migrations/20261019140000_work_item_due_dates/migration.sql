BEGIN TRY

BEGIN TRAN;

-- Deadlines (SLA) of work items: the queue's default, the item's own, and the overdue email.
ALTER TABLE [dbo].[WorkQueue] ADD [slaMinutes] INT;

ALTER TABLE [dbo].[WorkItem] ADD [dueAt] DATETIME2,
    [overdueNotifiedAt] DATETIME2;

CREATE NONCLUSTERED INDEX [WorkItem_status_dueAt_idx] ON [dbo].[WorkItem]([status], [dueAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
