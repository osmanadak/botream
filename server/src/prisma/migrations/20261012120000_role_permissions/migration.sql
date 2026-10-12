BEGIN TRY

BEGIN TRAN;

-- Roles get feature permissions, a system flag (Admin) and directory groups; names may hold any letters.
ALTER TABLE [dbo].[Role] DROP CONSTRAINT [Role_name_key];
ALTER TABLE [dbo].[Role] ALTER COLUMN [name] NVARCHAR(50) NOT NULL;
ALTER TABLE [dbo].[Role] ALTER COLUMN [description] NVARCHAR(255) NULL;
ALTER TABLE [dbo].[Role] ADD [directoryGroups] NVARCHAR(max),
[isSystem] BIT NOT NULL CONSTRAINT [Role_isSystem_df] DEFAULT 0,
[permissionsJson] NVARCHAR(max) NOT NULL CONSTRAINT [Role_permissionsJson_df] DEFAULT '[]',
[updatedAt] DATETIME2 NOT NULL CONSTRAINT [Role_updatedAt_df] DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE [dbo].[Role] ADD CONSTRAINT [Role_name_key] UNIQUE NONCLUSTERED ([name]);

-- CreateTable: a user has one or more roles.
CREATE TABLE [dbo].[UserRole] (
    [userId] INT NOT NULL,
    [roleId] INT NOT NULL,
    CONSTRAINT [UserRole_pkey] PRIMARY KEY CLUSTERED ([userId],[roleId])
);
CREATE NONCLUSTERED INDEX [UserRole_roleId_idx] ON [dbo].[UserRole]([roleId]);
ALTER TABLE [dbo].[UserRole] ADD CONSTRAINT [UserRole_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE [dbo].[UserRole] ADD CONSTRAINT [UserRole_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[Role]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Data (dynamic SQL: the batch is compiled before the new columns exist).
-- Every user keeps the role they had.
EXEC('INSERT INTO [dbo].[UserRole] ([userId], [roleId]) SELECT [id], [roleId] FROM [dbo].[User]');

-- The four built-in roles get the permissions they had as fixed roles; Admin becomes the system role.
EXEC('UPDATE [dbo].[Role] SET [isSystem] = 1, [permissionsJson] = ''[]'' WHERE [name] = ''Admin''');
EXEC('UPDATE [dbo].[Role] SET [permissionsJson] = ''["tasks.edit","tasks.debug","tasks.run","executions.viewAll","schedules.manage","triggers.manage","queues.manage","globals.manage","vaults.readAll"]'' WHERE [name] = ''Developer''');
EXEC('UPDATE [dbo].[Role] SET [permissionsJson] = ''["tasks.run"]'' WHERE [name] = ''Runner''');
EXEC('UPDATE [dbo].[Role] SET [permissionsJson] = ''[]'' WHERE [name] = ''User''');

-- The directory group settings move to their roles (the stored setting is a JSON string; the
-- server reads the list as it was typed: names separated by commas, DNs by semicolons).
EXEC('
UPDATE [r] SET [directoryGroups] = [s].[groups]
FROM [dbo].[Role] [r]
JOIN (
  SELECT ''Admin'' AS [roleName], ''ldap.adminGroups'' AS [settingKey]
  UNION ALL SELECT ''Developer'', ''ldap.developerGroups''
  UNION ALL SELECT ''Runner'', ''ldap.runnerGroups''
  UNION ALL SELECT ''User'', ''ldap.userGroups''
) [m] ON [m].[roleName] = [r].[name]
CROSS APPLY (
  SELECT NULLIF(LTRIM(RTRIM(JSON_VALUE(N''['' + [settingValue] + N'']'', ''$[0]''))), N'''') AS [groups]
  FROM [dbo].[SystemSetting] WHERE [settingKey] = [m].[settingKey] AND ISJSON(N''['' + [settingValue] + N'']'') = 1
) [s]
');
DELETE FROM [dbo].[SystemSetting] WHERE [settingKey] IN ('ldap.adminGroups', 'ldap.developerGroups', 'ldap.runnerGroups', 'ldap.userGroups');

-- A user's role now lives in UserRole.
ALTER TABLE [dbo].[User] DROP CONSTRAINT [User_roleId_fkey];
DROP INDEX [User_roleId_idx] ON [dbo].[User];
ALTER TABLE [dbo].[User] DROP COLUMN [roleId];

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
