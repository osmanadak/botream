BEGIN TRY

BEGIN TRAN;

-- A run still going after this many minutes is stopped and fails (null: no limit).
ALTER TABLE [dbo].[Task] ADD [maxRunMinutes] INT;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
