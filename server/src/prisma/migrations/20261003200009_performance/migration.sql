BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Task] ADD [businessUnitId] INT,
[humanSeconds] FLOAT(53),
[measurePerformance] BIT NOT NULL CONSTRAINT [Task_measurePerformance_df] DEFAULT 0,
[unitCount] INT NOT NULL CONSTRAINT [Task_unitCount_df] DEFAULT 1;

-- CreateTable
CREATE TABLE [dbo].[BusinessUnit] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [description] VARCHAR(500),
    [isActive] BIT NOT NULL CONSTRAINT [BusinessUnit_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [BusinessUnit_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [BusinessUnit_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BusinessUnit_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[PerformanceRecord] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [executionId] BIGINT NOT NULL,
    [taskId] INT NOT NULL,
    [businessUnitId] INT,
    [agentId] INT NOT NULL,
    [machineName] VARCHAR(255),
    [scope] VARCHAR(10) NOT NULL,
    [line] INT,
    [startedAt] DATETIME2 NOT NULL,
    [completedAt] DATETIME2 NOT NULL,
    [unitCount] INT NOT NULL,
    [humanSeconds] FLOAT(53) NOT NULL,
    [robotSeconds] FLOAT(53) NOT NULL,
    [succeeded] BIT NOT NULL,
    CONSTRAINT [PerformanceRecord_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PerformanceRecord_startedAt_idx] ON [dbo].[PerformanceRecord]([startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PerformanceRecord_businessUnitId_startedAt_idx] ON [dbo].[PerformanceRecord]([businessUnitId], [startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PerformanceRecord_agentId_startedAt_idx] ON [dbo].[PerformanceRecord]([agentId], [startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PerformanceRecord_taskId_startedAt_idx] ON [dbo].[PerformanceRecord]([taskId], [startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PerformanceRecord_executionId_idx] ON [dbo].[PerformanceRecord]([executionId]);

-- AddForeignKey
ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_businessUnitId_fkey] FOREIGN KEY ([businessUnitId]) REFERENCES [dbo].[BusinessUnit]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PerformanceRecord] ADD CONSTRAINT [PerformanceRecord_executionId_fkey] FOREIGN KEY ([executionId]) REFERENCES [dbo].[Execution]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PerformanceRecord] ADD CONSTRAINT [PerformanceRecord_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PerformanceRecord] ADD CONSTRAINT [PerformanceRecord_businessUnitId_fkey] FOREIGN KEY ([businessUnitId]) REFERENCES [dbo].[BusinessUnit]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PerformanceRecord] ADD CONSTRAINT [PerformanceRecord_agentId_fkey] FOREIGN KEY ([agentId]) REFERENCES [dbo].[Agent]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
