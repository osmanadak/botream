BEGIN TRY

BEGIN TRAN;

-- DropForeignKey
ALTER TABLE [dbo].[TaskTest] DROP CONSTRAINT [TaskTest_taskId_fkey];

-- DropForeignKey
ALTER TABLE [dbo].[TaskTest] DROP CONSTRAINT [TaskTest_createdById_fkey];

-- DropForeignKey
ALTER TABLE [dbo].[TaskTestRun] DROP CONSTRAINT [TaskTestRun_testId_fkey];

-- DropForeignKey
ALTER TABLE [dbo].[TaskTestRun] DROP CONSTRAINT [TaskTestRun_executionId_fkey];

-- DropForeignKey
ALTER TABLE [dbo].[TaskTestRun] DROP CONSTRAINT [TaskTestRun_startedById_fkey];

-- AlterTable (its default constraint goes first: SQL Server keeps a column that has one)
ALTER TABLE [dbo].[Task] DROP CONSTRAINT [Task_requirePassingTests_df];
ALTER TABLE [dbo].[Task] DROP COLUMN [requirePassingTests];

-- DropTable
DROP TABLE [dbo].[TaskTest];

-- DropTable
DROP TABLE [dbo].[TaskTestRun];

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

