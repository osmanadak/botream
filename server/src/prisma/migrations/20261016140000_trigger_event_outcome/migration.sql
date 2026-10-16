BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[TriggerEventOutcome] (
    [id] INT NOT NULL IDENTITY(1,1),
    [triggerId] INT NOT NULL,
    [eventId] NVARCHAR(100) NOT NULL,
    [status] VARCHAR(20) NOT NULL,
    [executionId] VARCHAR(30),
    [message] NVARCHAR(500) NOT NULL,
    [at] DATETIME2 NOT NULL,
    CONSTRAINT [TriggerEventOutcome_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TriggerEventOutcome_triggerId_eventId_key] UNIQUE NONCLUSTERED ([triggerId],[eventId])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TriggerEventOutcome_at_idx] ON [dbo].[TriggerEventOutcome]([at]);

-- AddForeignKey
ALTER TABLE [dbo].[TriggerEventOutcome] ADD CONSTRAINT [TriggerEventOutcome_triggerId_fkey] FOREIGN KEY ([triggerId]) REFERENCES [dbo].[Trigger]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
