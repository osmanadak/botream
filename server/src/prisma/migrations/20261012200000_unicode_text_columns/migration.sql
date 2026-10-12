BEGIN TRY

BEGIN TRAN;

-- Text people type or that comes from outside (names, descriptions, user names, e-mails, machine
-- names, work item references...) was VARCHAR, i.e. the database's single-byte code page, so
-- letters outside it (Turkish İ ş ğ ı, ...) were changed or lost. These columns become NVARCHAR of
-- the same length; NULL / NOT NULL stays as it was. Existing values convert without loss (every
-- code-page character exists in Unicode); characters that were already replaced cannot be recovered.
-- SQL Server cannot alter a column an index or unique constraint uses, so those are dropped first
-- and recreated afterwards with the same names and definitions. Technical columns (status/type
-- codes, hashes, tokens, ids, IP addresses, content types, cron expressions, setting keys) stay VARCHAR.

-- Drop the indexes and unique constraints on the converted columns.
ALTER TABLE [dbo].[User] DROP CONSTRAINT [User_username_key];
ALTER TABLE [dbo].[User] DROP CONSTRAINT [User_email_key];
DROP INDEX [AuditLog_entityType_entityId_idx] ON [dbo].[AuditLog];
ALTER TABLE [dbo].[Vault] DROP CONSTRAINT [Vault_name_key];
ALTER TABLE [dbo].[Credential] DROP CONSTRAINT [Credential_vaultId_name_key];
ALTER TABLE [dbo].[TaskFolder] DROP CONSTRAINT [TaskFolder_name_parentFolderId_key];
ALTER TABLE [dbo].[Task] DROP CONSTRAINT [Task_folderId_name_key];
ALTER TABLE [dbo].[TaskInput] DROP CONSTRAINT [TaskInput_taskId_name_key];
ALTER TABLE [dbo].[TaskOutput] DROP CONSTRAINT [TaskOutput_taskId_name_key];
ALTER TABLE [dbo].[TaskVariable] DROP CONSTRAINT [TaskVariable_taskId_name_key];
ALTER TABLE [dbo].[Agent] DROP CONSTRAINT [Agent_name_key];
ALTER TABLE [dbo].[AgentGroup] DROP CONSTRAINT [AgentGroup_name_key];
ALTER TABLE [dbo].[BusinessUnit] DROP CONSTRAINT [BusinessUnit_name_key];
ALTER TABLE [dbo].[WorkQueue] DROP CONSTRAINT [WorkQueue_name_key];
DROP INDEX [WorkItem_queueId_reference_idx] ON [dbo].[WorkItem];
DROP INDEX [SystemSetting_category_idx] ON [dbo].[SystemSetting];
ALTER TABLE [dbo].[GlobalValue] DROP CONSTRAINT [GlobalValue_name_key];

-- Convert the columns.
ALTER TABLE [dbo].[User] ALTER COLUMN [username] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[User] ALTER COLUMN [email] NVARCHAR(255) NOT NULL;
ALTER TABLE [dbo].[User] ALTER COLUMN [firstName] NVARCHAR(100) NULL;
ALTER TABLE [dbo].[User] ALTER COLUMN [lastName] NVARCHAR(100) NULL;
ALTER TABLE [dbo].[AuditLog] ALTER COLUMN [entityId] NVARCHAR(100) NULL;
ALTER TABLE [dbo].[Vault] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[Vault] ALTER COLUMN [description] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[Credential] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[Credential] ALTER COLUMN [username] NVARCHAR(255) NULL;
ALTER TABLE [dbo].[Credential] ALTER COLUMN [description] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[TaskFolder] ALTER COLUMN [name] NVARCHAR(255) NOT NULL;
ALTER TABLE [dbo].[Task] ALTER COLUMN [name] NVARCHAR(255) NOT NULL;
ALTER TABLE [dbo].[TaskInput] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[TaskOutput] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[TaskVariable] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[TaskVariable] ALTER COLUMN [description] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[Agent] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[Agent] ALTER COLUMN [machineName] NVARCHAR(255) NULL;
ALTER TABLE [dbo].[AgentGroup] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[AgentGroup] ALTER COLUMN [description] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[Schedule] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[BusinessUnit] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[BusinessUnit] ALTER COLUMN [description] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[PerformanceRecord] ALTER COLUMN [machineName] NVARCHAR(255) NULL;
ALTER TABLE [dbo].[WorkQueue] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[WorkQueue] ALTER COLUMN [description] NVARCHAR(500) NULL;
ALTER TABLE [dbo].[WorkItem] ALTER COLUMN [reference] NVARCHAR(200) NULL;
ALTER TABLE [dbo].[SystemSetting] ALTER COLUMN [category] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[GlobalValue] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;
ALTER TABLE [dbo].[Trigger] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;

-- Recreate the indexes and unique constraints (largest key: TaskFolder/Task name 510 bytes + 4).
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_username_key] UNIQUE NONCLUSTERED ([username]);
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_email_key] UNIQUE NONCLUSTERED ([email]);
CREATE NONCLUSTERED INDEX [AuditLog_entityType_entityId_idx] ON [dbo].[AuditLog]([entityType], [entityId]);
ALTER TABLE [dbo].[Vault] ADD CONSTRAINT [Vault_name_key] UNIQUE NONCLUSTERED ([name]);
ALTER TABLE [dbo].[Credential] ADD CONSTRAINT [Credential_vaultId_name_key] UNIQUE NONCLUSTERED ([vaultId], [name]);
ALTER TABLE [dbo].[TaskFolder] ADD CONSTRAINT [TaskFolder_name_parentFolderId_key] UNIQUE NONCLUSTERED ([name], [parentFolderId]);
ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_folderId_name_key] UNIQUE NONCLUSTERED ([folderId], [name]);
ALTER TABLE [dbo].[TaskInput] ADD CONSTRAINT [TaskInput_taskId_name_key] UNIQUE NONCLUSTERED ([taskId], [name]);
ALTER TABLE [dbo].[TaskOutput] ADD CONSTRAINT [TaskOutput_taskId_name_key] UNIQUE NONCLUSTERED ([taskId], [name]);
ALTER TABLE [dbo].[TaskVariable] ADD CONSTRAINT [TaskVariable_taskId_name_key] UNIQUE NONCLUSTERED ([taskId], [name]);
ALTER TABLE [dbo].[Agent] ADD CONSTRAINT [Agent_name_key] UNIQUE NONCLUSTERED ([name]);
ALTER TABLE [dbo].[AgentGroup] ADD CONSTRAINT [AgentGroup_name_key] UNIQUE NONCLUSTERED ([name]);
ALTER TABLE [dbo].[BusinessUnit] ADD CONSTRAINT [BusinessUnit_name_key] UNIQUE NONCLUSTERED ([name]);
ALTER TABLE [dbo].[WorkQueue] ADD CONSTRAINT [WorkQueue_name_key] UNIQUE NONCLUSTERED ([name]);
CREATE NONCLUSTERED INDEX [WorkItem_queueId_reference_idx] ON [dbo].[WorkItem]([queueId], [reference]);
CREATE NONCLUSTERED INDEX [SystemSetting_category_idx] ON [dbo].[SystemSetting]([category]);
ALTER TABLE [dbo].[GlobalValue] ADD CONSTRAINT [GlobalValue_name_key] UNIQUE NONCLUSTERED ([name]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
