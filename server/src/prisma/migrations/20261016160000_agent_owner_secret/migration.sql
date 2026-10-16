BEGIN TRY

BEGIN TRAN;

-- Workstation agents belong to a person: only they (and agent managers) run tasks and capture on it.
-- Robots allow capture by people who edit tasks only when allowCapture is set.
-- secretHash: SHA-256 of the per-agent secret issued on the first connection (trust on first use).
ALTER TABLE [dbo].[Agent] ADD [ownerUserId] INT,
    [allowCapture] BIT NOT NULL CONSTRAINT [Agent_allowCapture_df] DEFAULT 0,
    [secretHash] VARCHAR(64);

CREATE NONCLUSTERED INDEX [Agent_ownerUserId_idx] ON [dbo].[Agent]([ownerUserId]);

ALTER TABLE [dbo].[Agent] ADD CONSTRAINT [Agent_ownerUserId_fkey] FOREIGN KEY ([ownerUserId]) REFERENCES [dbo].[User]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
