using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Win32;

namespace Botream.Server.Setup
{
    /// <summary>A SQL Server instance installed on this machine, as its registry describes it.</summary>
    internal sealed class LocalSqlInstance
    {
        public LocalSqlInstance(string name, string id)
        {
            Name = name;
            Id = id;
        }

        /// <summary>MSSQLSERVER for the default instance, else e.g. SQLEXPRESS.</summary>
        public string Name { get; }

        /// <summary>Registry id, e.g. MSSQL16.SQLEXPRESS.</summary>
        public string Id { get; }

        public bool IsDefault => Name.Equals("MSSQLSERVER", StringComparison.OrdinalIgnoreCase);

        public string ServiceName => IsDefault ? "MSSQLSERVER" : "MSSQL$" + Name;

        /// <summary>For SqlClient on this machine (shared memory; works while TCP/IP is off).</summary>
        public string LocalDataSource => IsDefault ? "." : ".\\" + Name;

        public string Version => Read(@"Setup", "Version") as string ?? "?";

        public string Edition => Read(@"Setup", "Edition") as string ?? "SQL Server";

        public bool TcpEnabled => Read(@"MSSQLServer\SuperSocketNetLib\Tcp", "Enabled") is int enabled && enabled == 1;

        /// <summary>The fixed TCP port, or null when the instance uses a dynamic one (or none).</summary>
        public int? StaticPort => int.TryParse((Read(@"MSSQLServer\SuperSocketNetLib\Tcp\IPAll", "TcpPort") as string)?.Split(',')[0].Trim(), out var port) && port > 0 ? port : null;

        public int? DynamicPort => int.TryParse((Read(@"MSSQLServer\SuperSocketNetLib\Tcp\IPAll", "TcpDynamicPorts") as string)?.Trim(), out var port) && port > 0 ? port : null;

        /// <summary>1: Windows authentication only; 2: SQL Server logins too.</summary>
        public bool SqlLoginsEnabled => Read(@"MSSQLServer", "LoginMode") is int mode && mode == 2;

        /// <summary>The port Botream will use: the fixed one, else the current dynamic one (made fixed), else 1433 / 14330.</summary>
        public int PlannedPort => StaticPort ?? DynamicPort ?? (IsDefault ? 1433 : 14330);

        /// <summary>What preparing it for Botream changes (empty: nothing).</summary>
        public IReadOnlyList<string> NeededChanges()
        {
            var changes = new List<string>();
            if (!TcpEnabled || StaticPort is null) changes.Add($"turn on TCP/IP on port {PlannedPort}");
            if (!SqlLoginsEnabled) changes.Add("allow SQL Server logins");
            return changes;
        }

        public string Describe()
        {
            var port = TcpEnabled && StaticPort is { } fixedPort ? $"port {fixedPort}" : TcpEnabled ? "dynamic port" : "TCP/IP off";
            return $"{Name} ({Edition}, {Version}, {port})";
        }

        private string RegistryPath(string relative) => $@"SOFTWARE\Microsoft\Microsoft SQL Server\{Id}\{relative}";

        private object? Read(string relative, string value)
        {
            using var key = Registry.LocalMachine.OpenSubKey(RegistryPath(relative));
            return key?.GetValue(value);
        }

        /// <summary>Turns on TCP/IP on <see cref="PlannedPort"/> and SQL Server logins (needs administrator rights and a restart).</summary>
        public bool Configure()
        {
            var changed = false;
            var port = PlannedPort;
            using (var tcp = Registry.LocalMachine.CreateSubKey(RegistryPath(@"MSSQLServer\SuperSocketNetLib\Tcp")))
            {
                if (!(tcp.GetValue("Enabled") is int enabled && enabled == 1))
                {
                    tcp.SetValue("Enabled", 1, RegistryValueKind.DWord);
                    changed = true;
                }
            }
            if (StaticPort is null)
            {
                using var all = Registry.LocalMachine.CreateSubKey(RegistryPath(@"MSSQLServer\SuperSocketNetLib\Tcp\IPAll"));
                all.SetValue("TcpPort", port.ToString(), RegistryValueKind.String);
                all.SetValue("TcpDynamicPorts", string.Empty, RegistryValueKind.String);
                changed = true;
            }
            if (!SqlLoginsEnabled)
            {
                using var server = Registry.LocalMachine.CreateSubKey(RegistryPath("MSSQLServer"));
                server.SetValue("LoginMode", 2, RegistryValueKind.DWord);
                changed = true;
            }
            return changed;
        }

        public static IReadOnlyList<LocalSqlInstance> Find()
        {
            using var names = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL");
            if (names is null) return Array.Empty<LocalSqlInstance>();
            return names.GetValueNames()
                .Select(name => new LocalSqlInstance(name, names.GetValue(name) as string ?? string.Empty))
                .Where(instance => instance.Id.Length > 0)
                .OrderByDescending(instance => instance.IsDefault)
                .ThenBy(instance => instance.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        public static LocalSqlInstance? Named(string? name)
        {
            var all = Find();
            if (string.IsNullOrWhiteSpace(name)) return all.FirstOrDefault();
            return all.FirstOrDefault(instance => instance.Name.Equals(name!.Trim(), StringComparison.OrdinalIgnoreCase));
        }
    }
}
