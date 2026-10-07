BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Task] ADD [requirePassingTests] BIT NOT NULL CONSTRAINT [Task_requirePassingTests_df] DEFAULT 0;

-- CreateTable
CREATE TABLE [dbo].[TaskTest] (
    [id] INT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [name] NVARCHAR(200) NOT NULL,
    [inputValuesJson] NVARCHAR(max),
    [expectJson] NVARCHAR(max) NOT NULL,
    [isActive] BIT NOT NULL CONSTRAINT [TaskTest_isActive_df] DEFAULT 1,
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TaskTest_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [TaskTest_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[TaskTestRun] (
    [id] INT NOT NULL IDENTITY(1,1),
    [testId] INT NOT NULL,
    [executionId] BIGINT,
    [workspace] VARCHAR(10) NOT NULL,
    [versionNumber] INT,
    [commandsHash] VARCHAR(64) NOT NULL,
    [status] VARCHAR(10) NOT NULL,
    [checksJson] NVARCHAR(max),
    [message] NVARCHAR(1000),
    [startedById] INT NOT NULL,
    [startedAt] DATETIME2 NOT NULL CONSTRAINT [TaskTestRun_startedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [finishedAt] DATETIME2,
    CONSTRAINT [TaskTestRun_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskTest_taskId_idx] ON [dbo].[TaskTest]([taskId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskTest_createdById_idx] ON [dbo].[TaskTest]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskTestRun_testId_startedById_idx] ON [dbo].[TaskTestRun]([testId], [startedById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskTestRun_executionId_idx] ON [dbo].[TaskTestRun]([executionId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskTestRun_startedById_idx] ON [dbo].[TaskTestRun]([startedById]);

-- AddForeignKey
ALTER TABLE [dbo].[TaskTest] ADD CONSTRAINT [TaskTest_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskTest] ADD CONSTRAINT [TaskTest_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskTestRun] ADD CONSTRAINT [TaskTestRun_testId_fkey] FOREIGN KEY ([testId]) REFERENCES [dbo].[TaskTest]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskTestRun] ADD CONSTRAINT [TaskTestRun_executionId_fkey] FOREIGN KEY ([executionId]) REFERENCES [dbo].[Execution]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskTestRun] ADD CONSTRAINT [TaskTestRun_startedById_fkey] FOREIGN KEY ([startedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

