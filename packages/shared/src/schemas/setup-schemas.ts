import { z } from 'zod';

/**
 * First-run setup of the server: which SQL Server to use and the first administrator. Only
 * reachable from the server machine itself, and only until setup is done.
 */

/** Characters the SQL Server connection string cannot carry in a value. */
const NO_BRACES = /^[^{}]*$/;

export const databaseConnectionSchema = z.object({
  /** Host name or IP of SQL Server (a named instance needs its TCP port instead). */
  host: z
    .string()
    .trim()
    .min(1, 'Enter the SQL Server host')
    .max(255)
    .refine((value) => !value.includes('\\'), 'Named instances are not supported: enter the host and the instance TCP port'),
  port: z.number().int().min(1).max(65535).default(1433),
  database: z
    .string()
    .trim()
    .min(1, 'Enter a database name')
    .max(128)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Letters, digits and _ only; cannot start with a digit'),
  username: z.string().trim().min(1, 'Enter the SQL login').max(128).regex(NO_BRACES, 'The login cannot contain { or }'),
  password: z.string().min(1, 'Enter the password').max(256).regex(NO_BRACES, 'The password cannot contain { or }'),
  /** Accept the server's self-signed certificate (usual on-premise). */
  trustServerCertificate: z.boolean().default(true),
});
export type DatabaseConnection = z.infer<typeof databaseConnectionSchema>;
export type DatabaseConnectionInput = z.input<typeof databaseConnectionSchema>;

export const databaseCheckSchema = z.object({
  ok: z.boolean(),
  /** Why the connection failed (ok = false). */
  message: z.string().nullable(),
  serverVersion: z.string().nullable(),
  databaseExists: z.boolean(),
  /** The database already holds Botream tables (reinstall or move). */
  hasBotreamData: z.boolean(),
  userCount: z.number().int(),
});
export type DatabaseCheck = z.infer<typeof databaseCheckSchema>;

/**
 * A database connection the server installer already set up (in the config file), shown without
 * its password. The wizard then only asks for the administrator.
 */
export const preparedDatabaseSchema = z.object({
  host: z.string(),
  port: z.number().int(),
  database: z.string(),
  username: z.string(),
});
export type PreparedDatabase = z.infer<typeof preparedDatabaseSchema>;

export const completeSetupRequestSchema = z.object({
  /** Omitted: use the connection the installer prepared (see SetupStatus.preparedDatabase). */
  database: databaseConnectionSchema.optional(),
  /** Omitted when the database already has Botream users to keep. */
  admin: z
    .object({
      username: z.string().trim().min(3, 'At least 3 characters').max(50).regex(/^[A-Za-z0-9._-]+$/, 'Letters, digits, . _ - only'),
      email: z.email('Enter a valid email address'),
      password: z.string().min(8, 'At least 8 characters').max(128),
    })
    .optional(),
  /**
   * The encryption key of a previous installation on the same database, so stored passwords
   * (vaults, SMTP, AI key) stay readable. Empty: a new key is generated.
   */
  encryptionKey: z
    .string()
    .trim()
    .refine((value) => value === '' || /^[A-Za-z0-9+/]{43}=$/.test(value), 'Paste the 44-character key (32 bytes, base64)')
    .default(''),
});
export type CompleteSetupRequest = z.input<typeof completeSetupRequestSchema>;

export const completeSetupResponseSchema = z.object({
  /** Shown once so agents can be installed right away (Administration → Agents shows it later). */
  agentRegistrationToken: z.string(),
  /** Keep a copy: without it vault passwords cannot be decrypted after a reinstall. */
  encryptionKey: z.string(),
  configPath: z.string(),
});
export type CompleteSetupResponse = z.infer<typeof completeSetupResponseSchema>;

export const setupStatusSchema = z.object({
  setupRequired: z.boolean(),
  /** Setup can only be done in a browser on the server itself. */
  fromThisMachine: z.boolean(),
  preparedDatabase: preparedDatabaseSchema.nullable().optional(),
});
export type SetupStatus = z.infer<typeof setupStatusSchema>;
