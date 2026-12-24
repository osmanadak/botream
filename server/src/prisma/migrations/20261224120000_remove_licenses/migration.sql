-- Botream is free without limits: the uploaded license files and the trial state are not used any more.
DROP TABLE [dbo].[License];

DELETE FROM [dbo].[SystemSetting] WHERE [settingKey] = 'license.trialStartedAt';
