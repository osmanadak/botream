using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using WixToolset.Dtf.WindowsInstaller;

namespace Botream.Agent.Setup
{
    /// <summary>
    /// Custom actions of the agent installer (installer/agent/Package.wxs).
    /// <list type="bullet">
    /// <item>Immediate, in the wizard: pre-fill from an earlier installation, test the server and
    /// token, verify the robot account.</item>
    /// <item>Immediate, before the install script: validate (silent installs have no wizard) and
    /// hand the values to the deferred actions.</item>
    /// <item>Deferred, as LocalSystem: write the machine's agent settings, set up automatic sign-in,
    /// add or remove the browser extension policy, stop running agents before files are replaced.</item>
    /// </list>
    /// Public properties: SERVER, TOKEN, AGENTNAME, MODE (workstation | robot), ROBOTUSER,
    /// ROBOTPASSWORD, EXTENSION (1 | 0), EXTENSIONSOURCE (store | server), EXTENSIONUPDATEURL,
    /// UPDATEOVERHTTP (1 | 0); built in: EXTENSIONID, CHROMESTOREID, EDGESTOREID.
    /// A repair or change started by a standard user (Package.wxs: AdminUser) leaves the settings,
    /// the automatic sign-in and the extension policy alone: those actions run as LocalSystem.
    /// </summary>
    public static class CustomActions
    {
        private const string Robot = "robot";
        private const string Workstation = "workstation";
        private const string AgentKey = @"SOFTWARE\Botream\Agent";
        private const string AutoLogonMarker = "AutoLogonByInstaller";
        private const string FromStore = "store";
        private const string FromServer = "server";
        private const string ChromeStoreUpdateUrl = "https://clients2.google.com/service/update2/crx";
        private const string EdgeStoreUpdateUrl = "https://edge.microsoft.com/extensionwebstorebase/v1/crx";

        [CustomAction]
        public static ActionResult ReadExistingSettings(Session session)
        {
            var existing = ExistingInstallation.Read();
            SetIfEmpty(session, "SERVER", existing.ServerUrl);
            SetIfEmpty(session, "AGENTNAME", existing.AgentName ?? Environment.MachineName);
            SetIfEmpty(session, "MODE", existing.Unattended ? Robot : Workstation);
            if (existing.Unattended && existing.AutoLogonEnabled) SetIfEmpty(session, "ROBOTUSER", existing.AutoLogonUser);
            session["EXISTINGTOKEN"] = existing.Token is not null || existing.Registered ? "1" : string.Empty;
            session["WASROBOT"] = existing.Unattended ? "1" : string.Empty;
            session["AUTOLOGONENABLED"] = existing.AutoLogonEnabled ? "1" : string.Empty;
            SetIfEmpty(session, "EXTENSIONSOURCE", ExistingExtensionSource());
            SetIfEmpty(session, "EXTENSIONSOURCE", DefaultExtensionSource(session));
            session.Log($"Botream: existing settings {(existing.ServerUrl is null ? "not found" : $"for {existing.ServerUrl} ({existing.AgentName})")}");
            return ActionResult.Success;
        }

        /// <summary>"Test connection" and the Next buttons of the server and agent pages. With CHECKNAME=1 a taken name fails the check.</summary>
        [CustomAction]
        public static ActionResult CheckServer(Session session)
        {
            var (ok, message) = CheckServerCore(session, session["CHECKNAME"] == "1");
            session["CHECKOK"] = ok ? "1" : "0";
            session["CHECKRESULT"] = message;
            return ActionResult.Success;
        }

        [CustomAction]
        public static ActionResult CheckRobotAccount(Session session)
        {
            var problem = RobotAccountProblem(session);
            session["ROBOTOK"] = problem is null ? "1" : "0";
            session["CHECKRESULT"] = problem ?? string.Empty;
            return ActionResult.Success;
        }

        /// <summary>Execute sequence: the same rules as the wizard for silent installs, then the deferred actions' data.</summary>
        [CustomAction]
        public static ActionResult PrepareInstall(Session session)
        {
            var server = ServerCheck.NormalizeUrl(session["SERVER"]);
            var mode = session["MODE"] == Robot ? Robot : Workstation;
            var name = session["AGENTNAME"].Trim();
            string? problem = null;
            if (server is null) problem = "Enter the Botream server address (SERVER=https://rpa-server:3000), without spaces or quotes.";
            else if (session["UPDATEOVERHTTP"].Trim() is { Length: > 0 } http && http != "0" && http != "1") problem = "UPDATEOVERHTTP must be 1 or 0.";
            else if (session["EXTENSIONSOURCE"].Trim().ToLowerInvariant() is { Length: > 0 } source && source != FromStore && source != FromServer) problem = "EXTENSIONSOURCE must be store or server.";
            else if (session["TOKEN"].Trim().Length == 0 && !KeepsIdentity(ExistingInstallation.Read(), server)) problem = "Enter the agent registration token (TOKEN=...).";
            else if (name.Length == 0 || name.Length > 100 || name.Contains("\"")) problem = "The agent name must be 1 to 100 characters, without quotes (AGENTNAME=...).";
            else if (mode == Robot) problem = RobotAccountProblem(session);
            if (problem is not null) return Fail(session, problem);

            var install = session["INSTALLFOLDER"];
            session["ConfigureAgent"] = new CustomActionData
            {
                ["Exe"] = Path.Combine(install, "Botream.Agent.exe"),
                ["Server"] = server!,
                ["Name"] = name,
                ["Mode"] = mode,
                ["Token"] = session["TOKEN"].Trim(),
                // Given: written; not given (upgrades, automatic updates): the saved choice stays.
                ["HttpUpdates"] = session["UPDATEOVERHTTP"].Trim() switch { "1" => "true", "0" => "false", _ => string.Empty },
            }.ToString();
            session["ConfigureAutoLogon"] = new CustomActionData
            {
                ["Exe"] = Path.Combine(install, "Botream.Agent.exe"),
                ["Mode"] = mode,
                ["User"] = session["ROBOTUSER"].Trim(),
                ["Password"] = session["ROBOTPASSWORD"],
                ["WasRobot"] = session["WASROBOT"],
            }.ToString();
            // Written to the registry with the files, so upgrades keep the choice.
            session["EXTENSIONSOURCE"] = ExtensionSource(session);
            session["SetBrowserExtension"] = new CustomActionData
            {
                ["Enabled"] = session["EXTENSION"] == "1" ? "1" : "0",
                ["Source"] = session["EXTENSIONSOURCE"],
                ["ServerId"] = session["EXTENSIONID"].Trim(),
                ["ChromeStoreId"] = session["CHROMESTOREID"].Trim(),
                ["EdgeStoreId"] = session["EDGESTOREID"].Trim(),
                // The extension the Botream server hosts (installer/scripts/pack-extension.mjs).
                ["ServerUrl"] = session["EXTENSIONUPDATEURL"].Trim() is { Length: > 0 } url ? url : server + "/extension/update.xml",
            }.ToString();
            return ActionResult.Success;
        }

        /// <summary>Uninstall: which extensions to take out of the policies and where the agent lives.</summary>
        [CustomAction]
        public static ActionResult PrepareRemove(Session session)
        {
            var ids = new[] { "EXTENSIONID", "CHROMESTOREID", "EDGESTOREID" }.Select(name => session[name].Trim()).Where(id => id.Length > 0);
            session["RemoveBrowserExtension"] = new CustomActionData { ["Ids"] = string.Join(";", ids) }.ToString();
            session["StopAgentApps"] = new CustomActionData { ["Dir"] = session["INSTALLFOLDER"] }.ToString();
            return ActionResult.Success;
        }

        [CustomAction]
        public static ActionResult ConfigureAgent(Session session)
        {
            var data = session.CustomActionData;
            var token = data["Token"];
            var arguments = new System.Collections.Generic.List<string> { "configure", "--server", data["Server"], "--name", data["Name"], "--unattended", data["Mode"] == Robot ? "true" : "false" };
            if (data.ContainsKey("HttpUpdates") && data["HttpUpdates"].Length > 0) arguments.AddRange(new[] { "--http-updates", data["HttpUpdates"] });
            if (token.Length > 0) arguments.Add("--token-stdin");
            var exit = AgentExe.Run(data["Exe"], arguments.ToArray(), token.Length > 0 ? token : null, out var output);
            session.Log($"Botream: configure exited with {exit}: {output}");
            return exit == 0 ? ActionResult.Success : Fail(session, $"The agent settings could not be saved: {output}");
        }

        [CustomAction]
        public static ActionResult ConfigureAutoLogon(Session session)
        {
            var data = session.CustomActionData;
            if (data["Mode"] == Robot && data["Password"].Length > 0)
            {
                var exit = AgentExe.Run(data["Exe"], new[] { "autologon", "enable", "--user", data["User"], "--password-stdin" }, data["Password"], out var output);
                session.Log($"Botream: autologon enable exited with {exit}: {output}");
                if (exit != 0) return Fail(session, $"Automatic sign-in could not be set up: {output}");
                using var key = Microsoft.Win32.Registry.LocalMachine.CreateSubKey(AgentKey);
                key.SetValue(AutoLogonMarker, "1");
            }
            else if (data["Mode"] != Robot && data["WasRobot"] == "1")
            {
                // Robot → workstation: the stored sign-in goes too.
                DisableAutoLogonIfOurs(session, data["Exe"]);
            }
            return ActionResult.Success;
        }

        /// <summary>Uninstall (not an upgrade): remove automatic sign-in if this installer set it up.</summary>
        [CustomAction]
        public static ActionResult RemoveAutoLogon(Session session)
        {
            DisableAutoLogonIfOurs(session, Path.Combine(session.CustomActionData["Dir"], "Botream.Agent.exe"));
            return ActionResult.Success;
        }

        /// <summary>
        /// Puts one Botream extension in each browser's install policy: the stores' (Chrome Web Store
        /// for Chrome, Edge Add-ons for Edge, else the Chrome Web Store one) or the server's. The other
        /// Botream ids go, so switching the source never leaves two Botream extensions installed.
        /// </summary>
        [CustomAction]
        public static ActionResult SetBrowserExtension(Session session)
        {
            var data = session.CustomActionData;
            // An upgrade from an agent that installed the extension under its old key.
            BrowserPolicy.RemoveRetired();
            var serverId = data["ServerId"];
            var chromeStoreId = data["ChromeStoreId"];
            var edgeStoreId = data["EdgeStoreId"];
            var ours = new[] { serverId, chromeStoreId, edgeStoreId }.Where(id => id.Length > 0).Distinct().ToList();
            if (ours.Count == 0) return ActionResult.Success;
            if (data["Enabled"] != "1")
            {
                foreach (var id in ours) BrowserPolicy.Remove(id);
                return ActionResult.Success;
            }

            var fromStore = chromeStoreId.Length > 0 && (data["Source"] == FromStore || serverId.Length == 0);
            var chrome = fromStore ? (Id: chromeStoreId, Url: ChromeStoreUpdateUrl) : (Id: serverId, Url: data["ServerUrl"]);
            var edge = !fromStore ? chrome : edgeStoreId.Length > 0 ? (Id: edgeStoreId, Url: EdgeStoreUpdateUrl) : (Id: chromeStoreId, Url: ChromeStoreUpdateUrl);
            foreach (var (policy, extension) in new[] { (BrowserPolicy.Chrome, chrome), (BrowserPolicy.Edge, edge) })
            {
                foreach (var id in ours.Where(id => id != extension.Id)) BrowserPolicy.Remove(policy, id);
                BrowserPolicy.Add(policy, extension.Id, extension.Url);
            }
            session.Log($"Botream: extension {chrome.Id} (Chrome) and {edge.Id} (Edge) added to the install policies, from {(fromStore ? "the stores" : chrome.Url)}");
            return ActionResult.Success;
        }

        [CustomAction]
        public static ActionResult RemoveBrowserExtension(Session session)
        {
            foreach (var id in session.CustomActionData["Ids"].Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries)) BrowserPolicy.Remove(id);
            BrowserPolicy.RemoveRetired();
            return ActionResult.Success;
        }

        /// <summary>The service is stopped by then; the tray apps it started still hold their files.</summary>
        [CustomAction]
        public static ActionResult StopAgentApps(Session session)
        {
            var folder = Path.GetFullPath(session.CustomActionData["Dir"]).TrimEnd('\\') + "\\";
            // Before 0.1.1 the tray app was Task1.Agent.UI.exe.
            foreach (var process in Process.GetProcessesByName("Botream.Agent.UI").Concat(Process.GetProcessesByName("Task1.Agent.UI")))
            {
                using (process)
                {
                    try
                    {
                        if (process.MainModule?.FileName.StartsWith(folder, StringComparison.OrdinalIgnoreCase) != true) continue;
                        process.Kill();
                        process.WaitForExit(10_000);
                        session.Log($"Botream: stopped the agent (process {process.Id})");
                    }
                    catch (Exception exception) when (exception is InvalidOperationException or System.ComponentModel.Win32Exception)
                    {
                        // Already gone.
                    }
                }
            }
            return ActionResult.Success;
        }

        private static (bool Ok, string Message) CheckServerCore(Session session, bool nameMustBeFree)
        {
            var server = ServerCheck.NormalizeUrl(session["SERVER"]);
            if (server is null) return (false, "Enter the server address, e.g. http://rpa-server:3000");
            session["SERVER"] = server;

            var existing = ExistingInstallation.Read();
            var token = session["TOKEN"].Trim();
            if (token.Length == 0) token = existing.Token ?? string.Empty;
            var keepIdentity = token.Length == 0 && KeepsIdentity(existing, server);
            if (token.Length == 0 && !keepIdentity) return (false, "Enter the registration token (Administration → Agents → Install an agent in the web app).");

            var name = session["AGENTNAME"].Trim();
            if (name.Length == 0 || name.Length > 100 || name.Contains("\"")) return (false, "The agent name must be 1 to 100 characters, without quotes.");

            if (keepIdentity)
            {
                // Without the token the server says nothing about names: the agent keeps its own.
                var reachable = ServerCheck.Reach(server);
                return (reachable.Reachable, reachable.Message);
            }
            var result = ServerCheck.Run(server, token, name, existing.MachineKey);
            return (result.TokenValid && (result.NameAvailable || !nameMustBeFree), result.Message);
        }

        /// <summary>
        /// Registered before: the agent connects with its saved token, or with its own secret as long
        /// as the server stays the same (the agent drops the secret for another server, AgentSettings.Save).
        /// </summary>
        private static bool KeepsIdentity(ExistingInstallation existing, string? server) =>
            existing.Token is not null
            || (existing.Registered && server is not null && string.Equals(existing.ServerUrl?.TrimEnd('/'), server, StringComparison.OrdinalIgnoreCase));

        private static string? RobotAccountProblem(Session session)
        {
            var user = session["ROBOTUSER"].Trim();
            var password = session["ROBOTPASSWORD"];
            if (user.Length == 0) return "Enter the Windows account the robot signs in with (ROBOTUSER=...).";
            if (user.Contains("\"")) return "The account name cannot contain quotes.";
            if (password.Length == 0)
            {
                // Upgrade or repair of a robot: its automatic sign-in stays as it is.
                return session["AUTOLOGONENABLED"] == "1" && session["WASROBOT"] == "1"
                    ? null
                    : "Enter the password of the robot account (ROBOTPASSWORD=...).";
            }
            return WindowsAccount.Verify(user, password);
        }

        private static void DisableAutoLogonIfOurs(Session session, string exe)
        {
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(AgentKey, writable: true);
            if (key?.GetValue(AutoLogonMarker) as string != "1") return;
            var exit = AgentExe.Run(exe, new[] { "autologon", "disable" }, null, out var output);
            session.Log($"Botream: autologon disable exited with {exit}: {output}");
            if (exit == 0) key.DeleteValue(AutoLogonMarker, throwOnMissingValue: false);
        }

        /// <summary>The source chosen on the command line or in the wizard, else the earlier one, else the default.</summary>
        private static string ExtensionSource(Session session)
        {
            var source = session["EXTENSIONSOURCE"].Trim().ToLowerInvariant();
            if (source.Length == 0) source = ExistingExtensionSource() ?? DefaultExtensionSource(session);
            // Without store ids (or without the server's) there is only one place to install from.
            if (source == FromStore && session["CHROMESTOREID"].Trim().Length == 0) return FromServer;
            if (source == FromServer && session["EXTENSIONID"].Trim().Length == 0 && session["CHROMESTOREID"].Trim().Length > 0) return FromStore;
            return source;
        }

        /// <summary>The stores when the published extension's ids are built in: they work on unmanaged machines too.</summary>
        private static string DefaultExtensionSource(Session session) =>
            session["CHROMESTOREID"].Trim().Length > 0 ? FromStore : FromServer;

        /// <summary>
        /// The installed agent's choice. Agents from before the choice existed installed the server's
        /// extension: they keep it, so an automatic update never moves a network without internet to
        /// the stores (EXTENSIONSOURCE=store switches).
        /// </summary>
        private static string? ExistingExtensionSource()
        {
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(AgentKey);
            if (key is null) return null;
            if (key.GetValue("ExtensionSource") is string value && (value == FromStore || value == FromServer)) return value;
            return key.GetValue("InstallDir") is string ? FromServer : null;
        }

        private static void SetIfEmpty(Session session, string property, string? value)
        {
            if (string.IsNullOrEmpty(session[property]) && !string.IsNullOrEmpty(value)) session[property] = value!;
        }

        /// <summary>Shows the reason (logged in silent installs) and fails the installation.</summary>
        private static ActionResult Fail(Session session, string message)
        {
            session.Log($"Botream: {message}");
            using var record = new Record { FormatString = message };
            session.Message(InstallMessage.Error | (InstallMessage)MessageButtons.OK | (InstallMessage)MessageIcon.Error, record);
            return ActionResult.Failure;
        }
    }
}
