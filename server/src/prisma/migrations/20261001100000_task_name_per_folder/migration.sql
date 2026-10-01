BEGIN TRY

BEGIN TRAN;

-- DropIndex: task names were unique across all folders
ALTER TABLE [dbo].[Task] DROP CONSTRAINT [Task_name_key];

-- CreateIndex: now unique within a folder
ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_folderId_name_key] UNIQUE NONCLUSTERED ([folderId], [name]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
