BEGIN TRY

BEGIN TRAN;

-- Task documentation: a technical description and developer notes (Markdown) written by people,
-- who saved them last, when, and the task version current at that moment. The technical summary
-- is generated from the commands on every request and never stored.
ALTER TABLE [dbo].[Task] ADD [technicalDescription] NVARCHAR(max),
[developerNotes] NVARCHAR(max),
[documentationUpdatedById] INT,
[documentationUpdatedAt] DATETIME2,
[documentationVersion] INT;

ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_documentationUpdatedById_fkey] FOREIGN KEY ([documentationUpdatedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
