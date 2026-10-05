BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[HealingEvent] ADD [used] BIT NOT NULL CONSTRAINT [HealingEvent_used_df] DEFAULT 1;

-- AlterTable
ALTER TABLE [dbo].[Task] ADD [healingPolicy] VARCHAR(10);

-- CreateTable
CREATE TABLE [dbo].[ElementCheck] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [executionId] BIGINT NOT NULL,
    [commandId] VARCHAR(100) NOT NULL,
    [line] INT,
    [kind] VARCHAR(10) NOT NULL,
    [outcome] VARCHAR(10) NOT NULL,
    [score] FLOAT(53),
    [uses] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ElementCheck_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ElementCheck_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ElementCheck_createdAt_idx] ON [dbo].[ElementCheck]([createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ElementCheck_commandId_createdAt_idx] ON [dbo].[ElementCheck]([commandId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ElementCheck_executionId_idx] ON [dbo].[ElementCheck]([executionId]);

-- AddForeignKey
ALTER TABLE [dbo].[ElementCheck] ADD CONSTRAINT [ElementCheck_executionId_fkey] FOREIGN KEY ([executionId]) REFERENCES [dbo].[Execution]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
