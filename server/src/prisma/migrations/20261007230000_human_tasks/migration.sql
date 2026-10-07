BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[HumanTask] (
    [id] INT NOT NULL IDENTITY(1,1),
    [title] NVARCHAR(200) NOT NULL,
    [description] NVARCHAR(4000),
    [fieldsJson] NVARCHAR(max) NOT NULL,
    [valuesJson] NVARCHAR(max) NOT NULL,
    [outcomesJson] NVARCHAR(1200) NOT NULL,
    [assigneesJson] NVARCHAR(2000),
    [status] VARCHAR(20) NOT NULL CONSTRAINT [HumanTask_status_df] DEFAULT 'Open',
    [outcome] NVARCHAR(100),
    [resultJson] NVARCHAR(max),
    [attachmentName] NVARCHAR(260),
    [attachmentType] VARCHAR(100),
    [attachmentData] VARBINARY(max),
    [cancelWithRun] BIT NOT NULL CONSTRAINT [HumanTask_cancelWithRun_df] DEFAULT 0,
    [executionId] BIGINT,
    [taskName] NVARCHAR(200) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [HumanTask_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [dueAt] DATETIME2,
    [completedAt] DATETIME2,
    [completedById] INT,
    CONSTRAINT [HumanTask_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [HumanTask_status_idx] ON [dbo].[HumanTask]([status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [HumanTask_executionId_idx] ON [dbo].[HumanTask]([executionId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [HumanTask_completedById_idx] ON [dbo].[HumanTask]([completedById]);

-- AddForeignKey
ALTER TABLE [dbo].[HumanTask] ADD CONSTRAINT [HumanTask_executionId_fkey] FOREIGN KEY ([executionId]) REFERENCES [dbo].[Execution]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[HumanTask] ADD CONSTRAINT [HumanTask_completedById_fkey] FOREIGN KEY ([completedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

