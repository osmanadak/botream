using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.ServiceProcess;
using System.Web.Script.Serialization;
using WixToolset.Dtf.WindowsInstaller;

namespace Botream.Server.Setup
{
    /// <summary>
    /// Custom actions of the server installer (installer/server/Package.wxs): where Botream's SQL
    /// Server database is.
    /// <list type="bullet">
    /// <item>SQLMODE=local: an instance on this machine (SQLINSTANCE). With the installing user's
    /// Windows account (a sysadmin) setup creates the database and a "botream" login for the service,
    /// and turns on TCP/IP and SQL Server logins when they are off; or SQLUSER/SQLPASSWORD are used.</item>
    /// <item>SQLMODE=remote: SQLSERVER, SQLPORT, SQLUSER, SQLPASSWORD, SQLTRUSTCERT.</item>
    /// <item>SQLMODE=later (default for silent installs and upgrades): the browser setup asks.</item>
    /// </list>
    /// The connection goes into %ProgramData%\Botream\Server\server.json; the browser setup then
    /// only asks for the first administrator.
    /// </summary>
    public static class CustomActions
    {
        private const string Local = "local";
        private const string Remote = "remote";
        private const string Later = "later";

        private static string ConfigPath =>
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Botream", "Server", "server.json");

        /// <summary>Fills the instance list of the wizard and picks the defaults.</summary>
        [CustomAction]
        public static ActionResult FindSqlInstances(Session session)
        {
            var instances = LocalSqlInstance.Find();
            session["SQLINSTANCECOUNT"] = instances.Count.ToString();
            if (session["UILevel"] == "5" && session.Database.Tables.Contains("ComboBox"))
            {
                using var view = session.Database.OpenView("SELECT `Property`, `Order`, `Value`, `Text` FROM `ComboBox`");
                var order = 1;
                foreach (var instance in instances)
                {
                    using var record = new Record("SQLINSTANCE", order++, instance.Name, instance.Describe());
                    view.Execute(record);
                    view.Modify(ViewModifyMode.InsertTemporary, record);
                }
            }
            if (string.IsNullOrEmpty(session["SQLINSTANCE"]) && instances.Count > 0) session["SQLINSTANCE"] = instances[0].Name;
            // The wizard offers the Windows account first; silently a SQLUSER means a SQL login.
            if (session["UILevel"] == "5" && string.IsNullOrEmpty(session["SQLAUTH"])) session["SQLAUTH"] = "windows";
            if (string.IsNullOrEmpty(session["SQLMODE"]))
            {
                // Without a wizard (silent) nothing changes unless asked for; an upgrade keeps its database.
                session["SQLMODE"] = !string.IsNullOrEmpty(session["WIX_UPGRADE_DETECTED"]) || session["UILevel"] != "5"
                    ? (!string.IsNullOrEmpty(session["SQLSERVER"]) ? Remote : Later)
                    : instances.Count > 0 ? Local : Remote;
            }
            session.Log($"Botream: {instances.Count} local SQL Server instance(s): {string.Join(", ", instances.Select(instance => instance.Describe()))}; SQLMODE={session["SQLMODE"]}");
            return ActionResult.Success;
        }

        /// <summary>The Test and Next buttons of the database pages.</summary>
        [CustomAction]
        public static ActionResult CheckDatabase(Session session)
        {
            var check = Check(session);
            session["CHECKOK"] = check.Ok ? "1" : "0";
            session["CHECKRESULT"] = check.Message;
            return ActionResult.Success;
        }

        /// <summary>
        /// Before the install script: checks again (silent installs have no wizard), prepares a local
        /// instance with the installing user's Windows account, and hands the connection to the
        /// deferred actions.
        /// </summary>
        [CustomAction]
        public static ActionResult PrepareDatabase(Session session)
        {
            var mode = session["SQLMODE"];
            if (mode != Local && mode != Remote) return ActionResult.Success;
            var check = Check(session);
            if (!check.Ok) return Fail(session, check.Message);

            var database = Database(session);
            string url;
            if (mode == Remote)
            {
                url = SqlSetup.DatabaseUrl(session["SQLSERVER"].Trim(), Port(session), database, session["SQLUSER"].Trim(), session["SQLPASSWORD"], session["SQLTRUSTCERT"] != "0");
            }
            else
            {
                var instance = LocalSqlInstance.Named(session["SQLINSTANCE"])!;
                if (UsesWindowsAccount(session))
                {
                    var password = SqlSetup.PrepareLocal(instance, database);
                    url = SqlSetup.DatabaseUrl("localhost", instance.PlannedPort, database, SqlSetup.ServiceLogin, password, true);
                    session.Log($"Botream: prepared database {database} and login {SqlSetup.ServiceLogin} on {instance.Name}");
                }
                else
                {
                    url = SqlSetup.DatabaseUrl("localhost", instance.PlannedPort, database, session["SQLUSER"].Trim(), session["SQLPASSWORD"], true);
                }
                session["ConfigureLocalSql"] = new CustomActionData { ["Instance"] = instance.Name }.ToString();
            }
            // PrepareLocal gave the service login a new password: a connection saved earlier no longer works.
            var newServicePassword = mode == Local && UsesWindowsAccount(session);
            session["WriteDatabaseConfig"] = new CustomActionData { ["Url"] = url, ["Replace"] = newServicePassword ? "1" : "0" }.ToString();
            return ActionResult.Success;
        }

        /// <summary>Deferred (LocalSystem): TCP/IP on a fixed port and SQL Server logins, then one restart.</summary>
        [CustomAction]
        public static ActionResult ConfigureLocalSql(Session session)
        {
            var instance = LocalSqlInstance.Named(session.CustomActionData["Instance"]);
            if (instance is null) return Fail(session, "The SQL Server instance was not found anymore.");
            if (!instance.Configure())
            {
                session.Log($"Botream: {instance.Name} needs no changes");
                return ActionResult.Success;
            }
            session.Log($"Botream: restarting {instance.ServiceName} for TCP/IP on port {instance.PlannedPort} and SQL Server logins");
            try
            {
                Restart(instance.ServiceName);
                WaitForPort(instance.PlannedPort, TimeSpan.FromSeconds(60));
            }
            catch (Exception exception) when (exception is InvalidOperationException or System.ComponentModel.Win32Exception or System.ServiceProcess.TimeoutException)
            {
                return Fail(session, $"SQL Server ({instance.ServiceName}) could not be restarted: {exception.Message}");
            }
            return ActionResult.Success;
        }

        /// <summary>
        /// Deferred (LocalSystem): the connection into server.json. A server that is already set up
        /// (a reinstall or upgrade finds its settings) keeps its connection, unless setup has just
        /// given the service login a new password, which the saved connection would not know.
        /// </summary>
        [CustomAction]
        public static ActionResult WriteDatabaseConfig(Session session)
        {
            var path = ConfigPath;
            // Settings a standard user planted (a Server folder made before this installer protected
            // it) would bring their own sign-in secret and encryption key: put aside, never kept.
            if (File.Exists(path) && !TrustedFiles.IsTrustedOwner(path))
            {
                var aside = path + $".untrusted-{DateTime.Now:yyyyMMddHHmmss}";
                File.Move(path, aside);
                session.Log($"Botream: {path} was not written by the server or an administrator and was moved to {aside}");
            }
            AdoptLegacyConfig(session, path);
            var config = File.Exists(path)
                ? new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(path)) ?? new Dictionary<string, object>()
                : new Dictionary<string, object>();
            var replace = session.CustomActionData.ContainsKey("Replace") && session.CustomActionData["Replace"] == "1";
            if (config.ContainsKey("JWT_ACCESS_SECRET") && !replace)
            {
                session.Log("Botream: the server is already set up; its database connection is kept");
                return ActionResult.Success;
            }
            config["DATABASE_URL"] = session.CustomActionData["Url"];
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var temp = path + ".tmp";
            File.WriteAllText(temp, new JavaScriptSerializer().Serialize(config));
            if (File.Exists(path)) File.Replace(temp, path, null);
            else File.Move(temp, path);
            session.Log("Botream: database connection written to server.json");
            return ActionResult.Success;
        }

        /// <summary>
        /// A server installed under one of the product's earlier names (Robira, Task1) keeps its settings
        /// and secrets: %ProgramData%\Robira\Server (or ...\Task1\Server) is moved to the new folder
        /// before anything is written.
        /// </summary>
        private static void AdoptLegacyConfig(Session session, string path)
        {
            foreach (var legacy in new[] { "Robira", "Task1" }) AdoptLegacyConfig(session, path, legacy);
        }

        private static void AdoptLegacyConfig(Session session, string path, string legacyName)
        {
            var dataDir = Path.GetDirectoryName(path);
            var legacyDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), legacyName, "Server");
            if (File.Exists(path) || !File.Exists(Path.Combine(legacyDir, "server.json"))) return;
            // Anyone may create the old folders: only what the server or an administrator wrote is taken.
            if (!TrustedFiles.IsTrustedOwner(Path.Combine(legacyDir, "server.json")))
            {
                session.Log($"Botream: {legacyDir} was not written by the server or an administrator; not taken over");
                return;
            }
            try
            {
                Directory.CreateDirectory(dataDir);
                foreach (var file in Directory.GetFiles(legacyDir))
                {
                    var target = Path.Combine(dataDir, Path.GetFileName(file));
                    if (File.Exists(target) || !TrustedFiles.IsTrustedOwner(file)) continue;
                    File.Move(file, target);
                    TrustedFiles.InheritFromFolder(target, isFolder: false);
                }
                foreach (var folder in Directory.GetDirectories(legacyDir))
                {
                    var target = Path.Combine(dataDir, Path.GetFileName(folder));
                    if (Directory.Exists(target) || !TrustedFiles.IsTrustedOwner(folder)) continue;
                    Directory.Move(folder, target);
                    TrustedFiles.InheritFromFolder(target, isFolder: true);
                }
                session.Log($"Botream: settings moved from {legacyDir} to {dataDir}");
            }
            catch (Exception exception) when (exception is IOException || exception is UnauthorizedAccessException)
            {
                session.Log($"Botream: could not move {legacyDir}: {exception.Message}");
            }
        }

        private static SqlCheck Check(Session session)
        {
            var mode = session["SQLMODE"];
            var database = Database(session);
            if (!SqlSetup.IsValidDatabaseName(database)) return new SqlCheck(false, "The database name may contain letters, digits and _ only, and cannot start with a digit (SQLDATABASE).");
            if (mode == Remote)
            {
                var server = session["SQLSERVER"].Trim();
                if (server.Length == 0 || server.Contains("\\") || server.IndexOfAny(new[] { ';', ':', '{', '}' }) >= 0)
                {
                    return new SqlCheck(false, "Enter the SQL Server host name or IP (SQLSERVER). For a named instance, enter its TCP port instead of the instance name.");
                }
                if (Port(session) is < 1 or > 65535) return new SqlCheck(false, "Enter the SQL Server TCP port (SQLPORT, usually 1433).");
                if (!SqlSetup.IsValidCredential(session["SQLUSER"].Trim()) || !SqlSetup.IsValidCredential(session["SQLPASSWORD"]))
                {
                    return new SqlCheck(false, "Enter the SQL login and its password (SQLUSER, SQLPASSWORD); they cannot contain { or }.");
                }
                return SqlSetup.CheckRemote(server, Port(session), database, session["SQLUSER"].Trim(), session["SQLPASSWORD"], session["SQLTRUSTCERT"] != "0");
            }
            if (mode == Local)
            {
                var instance = LocalSqlInstance.Named(session["SQLINSTANCE"]);
                if (instance is null) return new SqlCheck(false, $"No SQL Server instance '{session["SQLINSTANCE"]}' is installed on this computer (SQLINSTANCE).");
                if (UsesWindowsAccount(session)) return SqlSetup.CheckLocalWindows(instance, database);
                if (!SqlSetup.IsValidCredential(session["SQLUSER"].Trim()) || !SqlSetup.IsValidCredential(session["SQLPASSWORD"]))
                {
                    return new SqlCheck(false, "Enter the SQL login and its password; they cannot contain { or }.");
                }
                return SqlSetup.CheckLocalLogin(instance, session["SQLUSER"].Trim(), session["SQLPASSWORD"]);
            }
            return new SqlCheck(true, "The database is set up in the browser after the installation.");
        }

        /// <summary>Local instance: the Windows account unless a SQL login was chosen (SQLAUTH=sql, or SQLUSER given silently).</summary>
        private static bool UsesWindowsAccount(Session session) =>
            session["SQLAUTH"] == "sql" ? false : session["SQLAUTH"] == "windows" || string.IsNullOrEmpty(session["SQLUSER"]);

        private static string Database(Session session) => string.IsNullOrWhiteSpace(session["SQLDATABASE"]) ? "Botream" : session["SQLDATABASE"].Trim();

        private static int Port(Session session) => int.TryParse(session["SQLPORT"], out var port) ? port : 1433;

        private static void Restart(string serviceName)
        {
            using var service = new ServiceController(serviceName);
            var dependents = service.DependentServices.Where(dependent => dependent.Status == ServiceControllerStatus.Running).Select(dependent => dependent.ServiceName).ToList();
            if (service.Status != ServiceControllerStatus.Stopped)
            {
                service.Stop();
                service.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(90));
            }
            service.Start();
            service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(90));
            foreach (var name in dependents)
            {
                using var dependent = new ServiceController(name);
                dependent.Start();
            }
        }

        /// <summary>SQL Server reports "running" before it listens.</summary>
        private static void WaitForPort(int port, TimeSpan timeout)
        {
            var deadline = DateTime.UtcNow + timeout;
            while (DateTime.UtcNow < deadline)
            {
                try
                {
                    using var client = new TcpClient();
                    client.Connect("127.0.0.1", port);
                    return;
                }
                catch (SocketException)
                {
                    System.Threading.Thread.Sleep(1000);
                }
            }
        }

        private static ActionResult Fail(Session session, string message)
        {
            session.Log($"Botream: {message}");
            using var record = new Record { FormatString = message };
            session.Message(InstallMessage.Error | (InstallMessage)MessageButtons.OK | (InstallMessage)MessageIcon.Error, record);
            return ActionResult.Failure;
        }
    }
}
