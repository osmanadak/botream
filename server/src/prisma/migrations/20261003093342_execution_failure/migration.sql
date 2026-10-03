BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[ExecutionFailure] (
    [executionId] BIGINT NOT NULL,
    [line] INT,
    [commandType] VARCHAR(100),
    [variablesJson] NVARCHAR(max),
    [imageContentType] VARCHAR(50),
    [imageData] VARBINARY(max),
    [imageWidth] INT,
    [imageHeight] INT,
    CONSTRAINT [ExecutionFailure_pkey] PRIMARY KEY CLUSTERED ([executionId])
);

-- AddForeignKey
ALTER TABLE [dbo].[ExecutionFailure] ADD CONSTRAINT [ExecutionFailure_executionId_fkey] FOREIGN KEY ([executionId]) REFERENCES [dbo].[Execution]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
