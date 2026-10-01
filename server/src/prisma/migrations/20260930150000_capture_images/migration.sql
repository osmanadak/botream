BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[CaptureImage] (
    [id] VARCHAR(36) NOT NULL,
    [contentType] VARCHAR(50) NOT NULL,
    [data] VARBINARY(max) NOT NULL,
    [width] INT NOT NULL,
    [height] INT NOT NULL,
    [highlightX] INT NOT NULL,
    [highlightY] INT NOT NULL,
    [highlightWidth] INT NOT NULL,
    [highlightHeight] INT NOT NULL,
    [createdById] INT,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CaptureImage_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [CaptureImage_pkey] PRIMARY KEY CLUSTERED ([id])
);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
