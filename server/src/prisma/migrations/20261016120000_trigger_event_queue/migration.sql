BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[TriggerEvent] (
    [id] INT NOT NULL IDENTITY(1,1),
    [triggerId] INT NOT NULL,
    [dataJson] NVARCHAR(max) NOT NULL,
    [eventId] NVARCHAR(100),
    [queuedAt] DATETIME2 NOT NULL,
    [claimedUntil] DATETIME2,
    CONSTRAINT [TriggerEvent_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TriggerEvent_triggerId_id_idx] ON [dbo].[TriggerEvent]([triggerId], [id]);

-- AddForeignKey
ALTER TABLE [dbo].[TriggerEvent] ADD CONSTRAINT [TriggerEvent_triggerId_fkey] FOREIGN KEY ([triggerId]) REFERENCES [dbo].[Trigger]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
