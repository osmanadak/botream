BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Execution] ADD [triggerId] INT;

-- CreateTable
CREATE TABLE [dbo].[Trigger] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [type] VARCHAR(20) NOT NULL,
    [taskId] INT NOT NULL,
    [agentId] INT,
    [agentGroupId] INT,
    [configJson] NVARCHAR(max) NOT NULL,
    [inputValuesJson] NVARCHAR(max),
    [webhookTokenHash] VARCHAR(64),
    [isActive] BIT NOT NULL CONSTRAINT [Trigger_isActive_df] DEFAULT 1,
    [lastFiredAt] DATETIME2,
    [lastStatus] VARCHAR(20),
    [lastMessage] NVARCHAR(500),
    [fireCount] INT NOT NULL CONSTRAINT [Trigger_fireCount_df] DEFAULT 0,
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Trigger_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Trigger_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Trigger_taskId_idx] ON [dbo].[Trigger]([taskId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Trigger_agentId_idx] ON [dbo].[Trigger]([agentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Trigger_agentGroupId_idx] ON [dbo].[Trigger]([agentGroupId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Trigger_createdById_idx] ON [dbo].[Trigger]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Execution_triggerId_idx] ON [dbo].[Execution]([triggerId]);

-- AddForeignKey
ALTER TABLE [dbo].[Execution] ADD CONSTRAINT [Execution_triggerId_fkey] FOREIGN KEY ([triggerId]) REFERENCES [dbo].[Trigger]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Trigger] ADD CONSTRAINT [Trigger_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Trigger] ADD CONSTRAINT [Trigger_agentId_fkey] FOREIGN KEY ([agentId]) REFERENCES [dbo].[Agent]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Trigger] ADD CONSTRAINT [Trigger_agentGroupId_fkey] FOREIGN KEY ([agentGroupId]) REFERENCES [dbo].[AgentGroup]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Trigger] ADD CONSTRAINT [Trigger_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

