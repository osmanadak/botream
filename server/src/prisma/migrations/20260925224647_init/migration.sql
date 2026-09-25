BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[Role] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(50) NOT NULL,
    [description] VARCHAR(255),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Role_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Role_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Role_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[User] (
    [id] INT NOT NULL IDENTITY(1,1),
    [username] VARCHAR(100) NOT NULL,
    [email] VARCHAR(255) NOT NULL,
    [passwordHash] VARCHAR(255) NOT NULL,
    [firstName] VARCHAR(100),
    [lastName] VARCHAR(100),
    [roleId] INT NOT NULL,
    [isActive] BIT NOT NULL CONSTRAINT [User_isActive_df] DEFAULT 1,
    [lastLoginAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [User_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [User_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [User_username_key] UNIQUE NONCLUSTERED ([username]),
    CONSTRAINT [User_email_key] UNIQUE NONCLUSTERED ([email])
);

-- CreateTable
CREATE TABLE [dbo].[UserSession] (
    [id] INT NOT NULL IDENTITY(1,1),
    [userId] INT NOT NULL,
    [token] VARCHAR(500) NOT NULL,
    [ipAddress] VARCHAR(45),
    [userAgent] VARCHAR(500),
    [expiresAt] DATETIME2 NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [UserSession_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [isRevoked] BIT NOT NULL CONSTRAINT [UserSession_isRevoked_df] DEFAULT 0,
    CONSTRAINT [UserSession_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [UserSession_token_key] UNIQUE NONCLUSTERED ([token])
);

-- CreateTable
CREATE TABLE [dbo].[AuditLog] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [userId] INT,
    [action] VARCHAR(100) NOT NULL,
    [entityType] VARCHAR(100) NOT NULL,
    [entityId] VARCHAR(100),
    [details] NVARCHAR(max),
    [ipAddress] VARCHAR(45),
    [timestamp] DATETIME2 NOT NULL CONSTRAINT [AuditLog_timestamp_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AuditLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Vault] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [description] VARCHAR(500),
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Vault_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Vault_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Vault_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[VaultPermission] (
    [id] INT NOT NULL IDENTITY(1,1),
    [vaultId] INT NOT NULL,
    [userId] INT,
    [roleId] INT,
    [canRead] BIT NOT NULL CONSTRAINT [VaultPermission_canRead_df] DEFAULT 0,
    [canWrite] BIT NOT NULL CONSTRAINT [VaultPermission_canWrite_df] DEFAULT 0,
    [grantedById] INT NOT NULL,
    [grantedAt] DATETIME2 NOT NULL CONSTRAINT [VaultPermission_grantedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [VaultPermission_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Credential] (
    [id] INT NOT NULL IDENTITY(1,1),
    [vaultId] INT NOT NULL,
    [name] VARCHAR(100) NOT NULL,
    [username] VARCHAR(255),
    [passwordEncrypted] VARCHAR(1000) NOT NULL,
    [description] VARCHAR(500),
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Credential_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Credential_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Credential_vaultId_name_key] UNIQUE NONCLUSTERED ([vaultId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[TaskFolder] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(255) NOT NULL,
    [parentFolderId] INT,
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TaskFolder_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TaskFolder_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TaskFolder_name_parentFolderId_key] UNIQUE NONCLUSTERED ([name],[parentFolderId])
);

-- CreateTable
CREATE TABLE [dbo].[Task] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(255) NOT NULL,
    [description] NVARCHAR(1000),
    [folderId] INT,
    [currentVersionId] INT,
    [isActive] BIT NOT NULL CONSTRAINT [Task_isActive_df] DEFAULT 1,
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Task_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Task_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Task_name_key] UNIQUE NONCLUSTERED ([name]),
    CONSTRAINT [Task_currentVersionId_key] UNIQUE NONCLUSTERED ([currentVersionId])
);

-- CreateTable
CREATE TABLE [dbo].[TaskVersion] (
    [id] INT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [versionNumber] INT NOT NULL,
    [commandsJson] NVARCHAR(max) NOT NULL,
    [dslText] NVARCHAR(max),
    [notes] NVARCHAR(1000),
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TaskVersion_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TaskVersion_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TaskVersion_taskId_versionNumber_key] UNIQUE NONCLUSTERED ([taskId],[versionNumber])
);

-- CreateTable
CREATE TABLE [dbo].[TaskInput] (
    [id] INT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [name] VARCHAR(100) NOT NULL,
    [variableType] VARCHAR(50) NOT NULL,
    [defaultValue] NVARCHAR(max),
    [isRequired] BIT NOT NULL CONSTRAINT [TaskInput_isRequired_df] DEFAULT 0,
    [sortOrder] INT NOT NULL CONSTRAINT [TaskInput_sortOrder_df] DEFAULT 0,
    CONSTRAINT [TaskInput_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TaskInput_taskId_name_key] UNIQUE NONCLUSTERED ([taskId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[TaskOutput] (
    [id] INT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [name] VARCHAR(100) NOT NULL,
    [variableType] VARCHAR(50) NOT NULL,
    [sortOrder] INT NOT NULL CONSTRAINT [TaskOutput_sortOrder_df] DEFAULT 0,
    CONSTRAINT [TaskOutput_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TaskOutput_taskId_name_key] UNIQUE NONCLUSTERED ([taskId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[TaskVariable] (
    [id] INT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [name] VARCHAR(100) NOT NULL,
    [variableType] VARCHAR(50) NOT NULL,
    [defaultValue] NVARCHAR(max),
    [description] VARCHAR(500),
    [sortOrder] INT NOT NULL CONSTRAINT [TaskVariable_sortOrder_df] DEFAULT 0,
    CONSTRAINT [TaskVariable_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TaskVariable_taskId_name_key] UNIQUE NONCLUSTERED ([taskId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[TaskPermission] (
    [id] INT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [userId] INT,
    [roleId] INT,
    [canRun] BIT NOT NULL CONSTRAINT [TaskPermission_canRun_df] DEFAULT 0,
    [canEdit] BIT NOT NULL CONSTRAINT [TaskPermission_canEdit_df] DEFAULT 0,
    [canSchedule] BIT NOT NULL CONSTRAINT [TaskPermission_canSchedule_df] DEFAULT 0,
    [grantedById] INT NOT NULL,
    [grantedAt] DATETIME2 NOT NULL CONSTRAINT [TaskPermission_grantedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TaskPermission_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Agent] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [machineKey] VARCHAR(255) NOT NULL,
    [machineName] VARCHAR(255),
    [ipAddress] VARCHAR(45),
    [osVersion] VARCHAR(100),
    [agentVersion] VARCHAR(50),
    [status] VARCHAR(20) NOT NULL CONSTRAINT [Agent_status_df] DEFAULT 'Offline',
    [lastHeartbeatAt] DATETIME2,
    [isActive] BIT NOT NULL CONSTRAINT [Agent_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Agent_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Agent_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Agent_name_key] UNIQUE NONCLUSTERED ([name]),
    CONSTRAINT [Agent_machineKey_key] UNIQUE NONCLUSTERED ([machineKey])
);

-- CreateTable
CREATE TABLE [dbo].[AgentGroup] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [description] VARCHAR(500),
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AgentGroup_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AgentGroup_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AgentGroup_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[AgentGroupMember] (
    [id] INT NOT NULL IDENTITY(1,1),
    [agentGroupId] INT NOT NULL,
    [agentId] INT NOT NULL,
    CONSTRAINT [AgentGroupMember_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AgentGroupMember_agentGroupId_agentId_key] UNIQUE NONCLUSTERED ([agentGroupId],[agentId])
);

-- CreateTable
CREATE TABLE [dbo].[Schedule] (
    [id] INT NOT NULL IDENTITY(1,1),
    [name] VARCHAR(100) NOT NULL,
    [taskId] INT NOT NULL,
    [agentId] INT,
    [agentGroupId] INT,
    [cronExpression] VARCHAR(100) NOT NULL,
    [inputValuesJson] NVARCHAR(max),
    [isActive] BIT NOT NULL CONSTRAINT [Schedule_isActive_df] DEFAULT 1,
    [missedExecutionPolicy] VARCHAR(50) NOT NULL CONSTRAINT [Schedule_missedExecutionPolicy_df] DEFAULT 'Skip',
    [nextRunAt] DATETIME2,
    [lastRunAt] DATETIME2,
    [createdById] INT NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Schedule_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Schedule_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Execution] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [taskId] INT NOT NULL,
    [taskVersionId] INT NOT NULL,
    [agentId] INT NOT NULL,
    [scheduleId] INT,
    [status] VARCHAR(50) NOT NULL,
    [inputValuesJson] NVARCHAR(max),
    [outputValuesJson] NVARCHAR(max),
    [startedAt] DATETIME2,
    [completedAt] DATETIME2,
    [durationMs] INT,
    [errorMessage] NVARCHAR(max),
    [triggeredById] INT,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Execution_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Execution_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ExecutionLog] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [executionId] BIGINT NOT NULL,
    [lineNumber] INT,
    [commandType] VARCHAR(100),
    [logLevel] VARCHAR(20) NOT NULL,
    [message] NVARCHAR(max) NOT NULL,
    [details] NVARCHAR(max),
    [timestamp] DATETIME2 NOT NULL CONSTRAINT [ExecutionLog_timestamp_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ExecutionLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[SystemSetting] (
    [id] INT NOT NULL IDENTITY(1,1),
    [settingKey] VARCHAR(100) NOT NULL,
    [settingValue] NVARCHAR(max) NOT NULL,
    [description] NVARCHAR(500),
    [category] VARCHAR(100) NOT NULL,
    [updatedById] INT,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [SystemSetting_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [SystemSetting_settingKey_key] UNIQUE NONCLUSTERED ([settingKey])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [User_roleId_idx] ON [dbo].[User]([roleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [UserSession_userId_idx] ON [dbo].[UserSession]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_userId_idx] ON [dbo].[AuditLog]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_entityType_entityId_idx] ON [dbo].[AuditLog]([entityType], [entityId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Vault_createdById_idx] ON [dbo].[Vault]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [VaultPermission_vaultId_idx] ON [dbo].[VaultPermission]([vaultId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [VaultPermission_userId_idx] ON [dbo].[VaultPermission]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [VaultPermission_roleId_idx] ON [dbo].[VaultPermission]([roleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Credential_createdById_idx] ON [dbo].[Credential]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskFolder_parentFolderId_idx] ON [dbo].[TaskFolder]([parentFolderId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Task_folderId_idx] ON [dbo].[Task]([folderId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskVersion_createdById_idx] ON [dbo].[TaskVersion]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskPermission_taskId_idx] ON [dbo].[TaskPermission]([taskId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskPermission_userId_idx] ON [dbo].[TaskPermission]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [TaskPermission_roleId_idx] ON [dbo].[TaskPermission]([roleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AgentGroup_createdById_idx] ON [dbo].[AgentGroup]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AgentGroupMember_agentId_idx] ON [dbo].[AgentGroupMember]([agentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Schedule_taskId_idx] ON [dbo].[Schedule]([taskId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Schedule_agentId_idx] ON [dbo].[Schedule]([agentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Schedule_agentGroupId_idx] ON [dbo].[Schedule]([agentGroupId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Schedule_createdById_idx] ON [dbo].[Schedule]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Execution_taskId_idx] ON [dbo].[Execution]([taskId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Execution_taskVersionId_idx] ON [dbo].[Execution]([taskVersionId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Execution_agentId_idx] ON [dbo].[Execution]([agentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Execution_scheduleId_idx] ON [dbo].[Execution]([scheduleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ExecutionLog_executionId_idx] ON [dbo].[ExecutionLog]([executionId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SystemSetting_category_idx] ON [dbo].[SystemSetting]([category]);

-- AddForeignKey
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[Role]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[UserSession] ADD CONSTRAINT [UserSession_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AuditLog] ADD CONSTRAINT [AuditLog_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Vault] ADD CONSTRAINT [Vault_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[VaultPermission] ADD CONSTRAINT [VaultPermission_vaultId_fkey] FOREIGN KEY ([vaultId]) REFERENCES [dbo].[Vault]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[VaultPermission] ADD CONSTRAINT [VaultPermission_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[VaultPermission] ADD CONSTRAINT [VaultPermission_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[Role]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[VaultPermission] ADD CONSTRAINT [VaultPermission_grantedById_fkey] FOREIGN KEY ([grantedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Credential] ADD CONSTRAINT [Credential_vaultId_fkey] FOREIGN KEY ([vaultId]) REFERENCES [dbo].[Vault]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Credential] ADD CONSTRAINT [Credential_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskFolder] ADD CONSTRAINT [TaskFolder_parentFolderId_fkey] FOREIGN KEY ([parentFolderId]) REFERENCES [dbo].[TaskFolder]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskFolder] ADD CONSTRAINT [TaskFolder_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_folderId_fkey] FOREIGN KEY ([folderId]) REFERENCES [dbo].[TaskFolder]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Task] ADD CONSTRAINT [Task_currentVersionId_fkey] FOREIGN KEY ([currentVersionId]) REFERENCES [dbo].[TaskVersion]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskVersion] ADD CONSTRAINT [TaskVersion_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskVersion] ADD CONSTRAINT [TaskVersion_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskInput] ADD CONSTRAINT [TaskInput_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskOutput] ADD CONSTRAINT [TaskOutput_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskVariable] ADD CONSTRAINT [TaskVariable_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskPermission] ADD CONSTRAINT [TaskPermission_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskPermission] ADD CONSTRAINT [TaskPermission_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskPermission] ADD CONSTRAINT [TaskPermission_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[Role]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TaskPermission] ADD CONSTRAINT [TaskPermission_grantedById_fkey] FOREIGN KEY ([grantedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AgentGroup] ADD CONSTRAINT [AgentGroup_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AgentGroupMember] ADD CONSTRAINT [AgentGroupMember_agentGroupId_fkey] FOREIGN KEY ([agentGroupId]) REFERENCES [dbo].[AgentGroup]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[AgentGroupMember] ADD CONSTRAINT [AgentGroupMember_agentId_fkey] FOREIGN KEY ([agentId]) REFERENCES [dbo].[Agent]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Schedule] ADD CONSTRAINT [Schedule_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Schedule] ADD CONSTRAINT [Schedule_agentId_fkey] FOREIGN KEY ([agentId]) REFERENCES [dbo].[Agent]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Schedule] ADD CONSTRAINT [Schedule_agentGroupId_fkey] FOREIGN KEY ([agentGroupId]) REFERENCES [dbo].[AgentGroup]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Schedule] ADD CONSTRAINT [Schedule_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Execution] ADD CONSTRAINT [Execution_taskId_fkey] FOREIGN KEY ([taskId]) REFERENCES [dbo].[Task]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Execution] ADD CONSTRAINT [Execution_taskVersionId_fkey] FOREIGN KEY ([taskVersionId]) REFERENCES [dbo].[TaskVersion]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Execution] ADD CONSTRAINT [Execution_agentId_fkey] FOREIGN KEY ([agentId]) REFERENCES [dbo].[Agent]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Execution] ADD CONSTRAINT [Execution_scheduleId_fkey] FOREIGN KEY ([scheduleId]) REFERENCES [dbo].[Schedule]([id]) ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Execution] ADD CONSTRAINT [Execution_triggeredById_fkey] FOREIGN KEY ([triggeredById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ExecutionLog] ADD CONSTRAINT [ExecutionLog_executionId_fkey] FOREIGN KEY ([executionId]) REFERENCES [dbo].[Execution]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SystemSetting] ADD CONSTRAINT [SystemSetting_updatedById_fkey] FOREIGN KEY ([updatedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
