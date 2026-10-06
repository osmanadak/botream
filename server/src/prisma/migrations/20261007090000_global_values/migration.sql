BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[GlobalValue] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [type] VARCHAR(20) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [description] NVARCHAR(500),
    [updatedById] INT,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [GlobalValue_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [GlobalValue_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [GlobalValue_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [GlobalValue_updatedById_idx] ON [dbo].[GlobalValue]([updatedById]);

-- AddForeignKey
ALTER TABLE [dbo].[GlobalValue] ADD CONSTRAINT [GlobalValue_updatedById_fkey] FOREIGN KEY ([updatedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

