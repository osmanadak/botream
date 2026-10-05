BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[ExecutionFailure] ADD [analysis] NVARCHAR(max),
[analysisModel] VARCHAR(200),
[analyzedAt] DATETIME2;

-- CreateTable
CREATE TABLE [dbo].[HealingEvent] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [executionId] BIGINT NOT NULL,
    [commandId] VARCHAR(100) NOT NULL,
    [line] INT,
    [kind] VARCHAR(10) NOT NULL,
    [original] NVARCHAR(4000) NOT NULL,
    [healed] NVARCHAR(4000) NOT NULL,
    [score] FLOAT(53) NOT NULL,
    [properties] NVARCHAR(max) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [HealingEvent_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [HealingEvent_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [HealingEvent_commandId_createdAt_idx] ON [dbo].[HealingEvent]([commandId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [HealingEvent_executionId_idx] ON [dbo].[HealingEvent]([executionId]);

-- AddForeignKey
ALTER TABLE [dbo].[HealingEvent] ADD CONSTRAINT [HealingEvent_executionId_fkey] FOREIGN KEY ([executionId]) REFERENCES [dbo].[Execution]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
