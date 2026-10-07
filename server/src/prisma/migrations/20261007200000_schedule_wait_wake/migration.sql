BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Agent] ADD [wakeTargetsJson] NVARCHAR(2000);

-- AlterTable
ALTER TABLE [dbo].[Schedule] ADD [lastWakeAt] DATETIME2,
[retryAt] DATETIME2,
[waitForAgentMinutes] INT NOT NULL CONSTRAINT [Schedule_waitForAgentMinutes_df] DEFAULT 0,
[waitingSince] DATETIME2,
[wakeAgents] BIT NOT NULL CONSTRAINT [Schedule_wakeAgents_df] DEFAULT 0;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

