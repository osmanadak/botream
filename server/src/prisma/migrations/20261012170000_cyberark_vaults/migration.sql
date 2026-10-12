BEGIN TRY

BEGIN TRAN;

-- Vaults get a type: botream (secrets encrypted in Botream, as before) or cyberark (secrets fetched
-- from the CyberArk Central Credential Provider; its connection is one encrypted JSON blob).
ALTER TABLE [dbo].[Vault] ADD [type] VARCHAR(20) NOT NULL CONSTRAINT [Vault_type_df] DEFAULT 'botream',
[providerSettingsEncrypted] NVARCHAR(max);

-- Credentials of a CyberArk vault store no password, only where CyberArk finds the account.
ALTER TABLE [dbo].[Credential] ALTER COLUMN [passwordEncrypted] VARCHAR(1000) NULL;
ALTER TABLE [dbo].[Credential] ADD [lookupJson] NVARCHAR(2000);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
