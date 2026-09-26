BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Agent] ADD [approvalStatus] VARCHAR(20) NOT NULL CONSTRAINT [Agent_approvalStatus_df] DEFAULT 'Approved';

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_timestamp_idx] ON [dbo].[AuditLog]([timestamp]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Execution_createdAt_idx] ON [dbo].[Execution]([createdAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
