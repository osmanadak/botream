BEGIN TRY

BEGIN TRAN;

-- Agents report how they were installed: unattended robot (1) or workstation (0). NULL is an agent
-- too old to say; it is treated as a robot for licensing (only robots take a Runner seat, and only
-- robots run schedules, triggers and queues).
ALTER TABLE [dbo].[Agent] ADD [unattended] BIT;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH