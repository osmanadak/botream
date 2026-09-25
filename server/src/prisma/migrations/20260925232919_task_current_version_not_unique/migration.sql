BEGIN TRY

BEGIN TRAN;

-- DropIndex
ALTER TABLE [dbo].[Task] DROP CONSTRAINT [Task_currentVersionId_key];

-- CreateIndex
CREATE NONCLUSTERED INDEX [Task_currentVersionId_idx] ON [dbo].[Task]([currentVersionId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
