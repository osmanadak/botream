BEGIN TRY

BEGIN TRAN;

-- Task: the pull lock
ALTER TABLE [dbo].[Task] ADD [pulledById] INT NULL, [pulledAt] DATETIME2 NULL;
ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_pulledById_fkey] FOREIGN KEY ([pulledById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE NONCLUSTERED INDEX [Task_pulledById_idx] ON [dbo].[Task]([pulledById]);

-- TaskLocalCopy: pulled drafts and clones
CREATE TABLE [dbo].[TaskLocalCopy] (
    [id] INT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [userId] INT NOT NULL,
    [kind] VARCHAR(10) NOT NULL,
    [versionId] INT,
    [commandsJson] NVARCHAR(max),
    [syntaxVersion] INT NOT NULL CONSTRAINT [TaskLocalCopy_syntaxVersion_df] DEFAULT 2,
    [modified] BIT NOT NULL CONSTRAINT [TaskLocalCopy_modified_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TaskLocalCopy_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [TaskLocalCopy_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TaskLocalCopy_taskId_userId_key] UNIQUE NONCLUSTERED ([taskId],[userId])
);
CREATE NONCLUSTERED INDEX [TaskLocalCopy_userId_idx] ON [dbo].[TaskLocalCopy]([userId]);
CREATE NONCLUSTERED INDEX [TaskLocalCopy_versionId_idx] ON [dbo].[TaskLocalCopy]([versionId]);
ALTER TABLE [dbo].[TaskLocalCopy] ADD CONSTRAINT [TaskLocalCopy_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE [dbo].[TaskLocalCopy] ADD CONSTRAINT [TaskLocalCopy_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[TaskLocalCopy] ADD CONSTRAINT [TaskLocalCopy_versionId_fkey] FOREIGN KEY ([versionId]) REFERENCES [dbo].[TaskVersion]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Execution: runs of local copies (a task never pushed has no version)
ALTER TABLE [dbo].[Execution] DROP CONSTRAINT [Execution_taskVersionId_fkey];
DROP INDEX [Execution_taskVersionId_idx] ON [dbo].[Execution];
ALTER TABLE [dbo].[Execution] ALTER COLUMN [taskVersionId] INT NULL;
CREATE NONCLUSTERED INDEX [Execution_taskVersionId_idx] ON [dbo].[Execution]([taskVersionId]);
ALTER TABLE [dbo].[Execution] ADD CONSTRAINT [Execution_taskVersionId_fkey] FOREIGN KEY ([taskVersionId]) REFERENCES [dbo].[TaskVersion]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[Execution] ADD [isLocal] BIT NOT NULL CONSTRAINT [Execution_isLocal_df] DEFAULT 0;

-- Tasks never saved become their creator's local (pulled) tasks; saved ones are public.
-- Dynamic SQL: the batch is compiled before the new columns exist.
EXEC(N'UPDATE [dbo].[Task] SET [pulledById] = [createdById], [pulledAt] = [createdAt] WHERE [currentVersionId] IS NULL;');
EXEC(N'INSERT INTO [dbo].[TaskLocalCopy] ([taskId], [userId], [kind], [versionId], [commandsJson], [syntaxVersion], [modified], [createdAt], [updatedAt])
SELECT [id], [createdById], ''pull'', NULL, ''[]'', 2, 1, [createdAt], [updatedAt] FROM [dbo].[Task] WHERE [currentVersionId] IS NULL;');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH