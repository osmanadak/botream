BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[WorkQueue] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [description] VARCHAR(500),
    [maxRetries] INT NOT NULL CONSTRAINT [WorkQueue_maxRetries_df] DEFAULT 0,
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [WorkQueue_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [WorkQueue_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [WorkQueue_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[WorkItem] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [queueId] INT NOT NULL,
    [status] VARCHAR(20) NOT NULL CONSTRAINT [WorkItem_status_df] DEFAULT 'New',
    [priority] INT NOT NULL CONSTRAINT [WorkItem_priority_df] DEFAULT 0,
    [reference] VARCHAR(200),
    [dataJson] NVARCHAR(max) NOT NULL,
    [resultJson] NVARCHAR(max),
    [errorMessage] NVARCHAR(max),
    [attempt] INT NOT NULL CONSTRAINT [WorkItem_attempt_df] DEFAULT 0,
    [executionId] BIGINT,
    [createdById] INT,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [WorkItem_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [startedAt] DATETIME2,
    [completedAt] DATETIME2,
    CONSTRAINT [WorkItem_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [WorkItem_queueId_status_priority_id_idx] ON [dbo].[WorkItem]([queueId], [status], [priority], [id]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [WorkItem_queueId_reference_idx] ON [dbo].[WorkItem]([queueId], [reference]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [WorkItem_executionId_idx] ON [dbo].[WorkItem]([executionId]);

-- AddForeignKey
ALTER TABLE [dbo].[WorkQueue] ADD CONSTRAINT [WorkQueue_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[WorkItem] ADD CONSTRAINT [WorkItem_queueId_fkey] FOREIGN KEY ([queueId]) REFERENCES [dbo].[WorkQueue]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
