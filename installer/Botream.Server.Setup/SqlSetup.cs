using System;
using System.Data.SqlClient;
using System.Security.Cryptography;
using System.Text;

namespace Botream.Server.Setup
{
    /// <summary>The outcome of a connection check, worded for the wizard.</summary>
    internal sealed class SqlCheck
    {
        public SqlCheck(bool ok, string message)
        {
            Ok = ok;
            Message = message;
        }

        public bool Ok { get; }

        public string Message { get; }
    }

    /// <summary>SQL Server connection checks and the preparation of a local instance for Botream.</summary>
    internal static class SqlSetup
    {
        /// <summary>The SQL login setup creates on a local instance for the Botream service.</summary>
        public const string ServiceLogin = "botream";

        /// <summary>The same format the server writes (server/src/setup/database-url.ts): values in braces.</summary>
        public static string DatabaseUrl(string host, int port, string database, string user, string password, bool trustServerCertificate) =>
            $"sqlserver://{host}:{port};database={{{database}}};user={{{user}}};password={{{password}}};encrypt=true;trustServerCertificate={(trustServerCertificate ? "true" : "false")}";

        /// <summary>Letters, digits and _ only, not starting with a digit (the server's rule).</summary>
        public static bool IsValidDatabaseName(string name) =>
            name.Length is > 0 and <= 128 && (char.IsLetter(name[0]) || name[0] == '_') && name.IndexOfAny("{}[]'\" ;".ToCharArray()) < 0 && System.Text.RegularExpressions.Regex.IsMatch(name, "^[A-Za-z_][A-Za-z0-9_]*$");

        /// <summary>Braces cannot be carried in the database URL.</summary>
        public static bool IsValidCredential(string value) => value.Length > 0 && value.IndexOfAny(new[] { '{', '}' }) < 0;

        public static SqlCheck CheckRemote(string server, int port, string database, string user, string password, bool trustServerCertificate)
        {
            var builder = new SqlConnectionStringBuilder
            {
                DataSource = $"tcp:{server},{port}",
                InitialCatalog = "master",
                UserID = user,
                Password = password,
                Encrypt = true,
                TrustServerCertificate = trustServerCertificate,
                ConnectTimeout = 15,
            };
            try
            {
                using var connection = new SqlConnection(builder.ConnectionString);
                connection.Open();
                var version = Scalar(connection, "SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(128))");
                var exists = Scalar(connection, "SELECT CASE WHEN DB_ID(@name) IS NULL THEN 0 ELSE 1 END", database) == "1";
                var canCreate = Scalar(connection, "SELECT HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE ANY DATABASE')") == "1";
                if (!exists && !canCreate)
                {
                    return new SqlCheck(false, $"Connected to SQL Server {version}, but database '{database}' does not exist and '{user}' may not create it. Create it (and give '{user}' db_owner rights on it), or use a login that may create databases.");
                }
                return new SqlCheck(true, $"Connected to SQL Server {version}. " + (exists ? $"Database '{database}' exists; Botream sets up its tables." : $"Database '{database}' will be created."));
            }
            catch (SqlException exception)
            {
                return new SqlCheck(false, $"Cannot connect to {server}:{port}: {exception.Message}");
            }
        }

        /// <summary>Signs in to a local instance with the installing user's Windows account (a sysadmin is needed to prepare it).</summary>
        public static SqlCheck CheckLocalWindows(LocalSqlInstance instance, string database)
        {
            try
            {
                using var connection = OpenLocal(instance);
                var who = Scalar(connection, "SELECT SUSER_SNAME()");
                if (Scalar(connection, "SELECT IS_SRVROLEMEMBER('sysadmin')") != "1")
                {
                    return new SqlCheck(false, $"Connected to {instance.Name} as {who}, but that account is not a SQL Server administrator (sysadmin). Run setup as one, or choose 'A SQL Server login' and enter a login that may create databases.");
                }
                var steps = new System.Collections.Generic.List<string>();
                steps.Add(Scalar(connection, "SELECT CASE WHEN DB_ID(@name) IS NULL THEN 0 ELSE 1 END", database) == "1" ? $"use database '{database}'" : $"create database '{database}'");
                steps.Add($"create the SQL login '{ServiceLogin}' for the Botream service");
                steps.AddRange(instance.NeededChanges());
                var restart = instance.NeededChanges().Count > 0 ? " SQL Server restarts once for this." : string.Empty;
                return new SqlCheck(true, $"Connected to {instance.Name} as {who} (administrator). Setup will {string.Join(", ", steps)}.{restart}");
            }
            catch (SqlException exception)
            {
                return new SqlCheck(false, $"Cannot sign in to {instance.Name} with your Windows account: {exception.Message}");
            }
        }

        /// <summary>A SQL login on a local instance (checked over shared memory, so TCP/IP may still be off).</summary>
        public static SqlCheck CheckLocalLogin(LocalSqlInstance instance, string user, string password)
        {
            if (!instance.SqlLoginsEnabled)
            {
                return new SqlCheck(false, $"{instance.Name} accepts Windows accounts only. Choose 'My Windows account' so setup can allow SQL Server logins.");
            }
            try
            {
                using var connection = new SqlConnection(new SqlConnectionStringBuilder { DataSource = instance.LocalDataSource, InitialCatalog = "master", UserID = user, Password = password, ConnectTimeout = 15 }.ConnectionString);
                connection.Open();
                var changes = instance.NeededChanges();
                return new SqlCheck(true, $"Connected to {instance.Name} as {user}." + (changes.Count > 0 ? $" Setup will {string.Join(" and ", changes)}; SQL Server restarts once for this." : string.Empty));
            }
            catch (SqlException exception)
            {
                return new SqlCheck(false, $"Cannot sign in to {instance.Name} as {user}: {exception.Message}");
            }
        }

        /// <summary>
        /// Creates the database (if missing) and the login the Botream service uses, owner of that
        /// database, with a new random password. Needs a sysadmin Windows account.
        /// </summary>
        public static string PrepareLocal(LocalSqlInstance instance, string database)
        {
            var password = NewPassword();
            using var connection = OpenLocal(instance);
            Execute(connection, $"IF DB_ID(N'{database}') IS NULL CREATE DATABASE [{database}]");
            var literal = password.Replace("'", "''");
            Execute(connection,
                $"IF SUSER_ID(N'{ServiceLogin}') IS NULL CREATE LOGIN [{ServiceLogin}] WITH PASSWORD = N'{literal}', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = [{database}] " +
                $"ELSE ALTER LOGIN [{ServiceLogin}] WITH PASSWORD = N'{literal}', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF; ALTER LOGIN [{ServiceLogin}] ENABLE;");
            Execute(connection,
                $"USE [{database}]; IF USER_ID(N'{ServiceLogin}') IS NULL CREATE USER [{ServiceLogin}] FOR LOGIN [{ServiceLogin}] ELSE ALTER USER [{ServiceLogin}] WITH LOGIN = [{ServiceLogin}]; ALTER ROLE [db_owner] ADD MEMBER [{ServiceLogin}];");
            return password;
        }

        private static SqlConnection OpenLocal(LocalSqlInstance instance)
        {
            var connection = new SqlConnection(new SqlConnectionStringBuilder { DataSource = instance.LocalDataSource, InitialCatalog = "master", IntegratedSecurity = true, ConnectTimeout = 15 }.ConnectionString);
            connection.Open();
            return connection;
        }

        private static string Scalar(SqlConnection connection, string sql, string? name = null)
        {
            using var command = new SqlCommand(sql, connection);
            if (name is not null) command.Parameters.AddWithValue("@name", name);
            return Convert.ToString(command.ExecuteScalar()) ?? string.Empty;
        }

        private static void Execute(SqlConnection connection, string sql)
        {
            using var command = new SqlCommand(sql, connection);
            command.ExecuteNonQuery();
        }

        /// <summary>32 characters that meet SQL Server's password policy and need no escaping in the database URL.</summary>
        private static string NewPassword()
        {
            const string lower = "abcdefghijkmnpqrstuvwxyz", upper = "ABCDEFGHJKLMNPQRSTUVWXYZ", digits = "23456789", symbols = "-_.!#";
            const string all = lower + upper + digits + symbols;
            var bytes = new byte[32];
            using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
            var text = new StringBuilder();
            text.Append(lower[bytes[0] % lower.Length]).Append(upper[bytes[1] % upper.Length]).Append(digits[bytes[2] % digits.Length]).Append(symbols[bytes[3] % symbols.Length]);
            for (var i = 4; i < bytes.Length; i++) text.Append(all[bytes[i] % all.Length]);
            return text.ToString();
        }
    }
}
