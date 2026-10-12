BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[License] (
    [id] INT NOT NULL IDENTITY(1,1),
    [licenseId] VARCHAR(36) NOT NULL,
    [customer] NVARCHAR(200) NOT NULL,
    [issuedAt] DATETIME2 NOT NULL,
    [expiresAt] DATE NOT NULL,
    [administrators] INT NOT NULL,
    [botCreators] INT NOT NULL,
    [runners] INT NOT NULL,
    [rawJson] NVARCHAR(max) NOT NULL,
    [uploadedById] INT,
    [uploadedAt] DATETIME2 NOT NULL CONSTRAINT [License_uploadedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [License_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [License_uploadedAt_idx] ON [dbo].[License]([uploadedAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
