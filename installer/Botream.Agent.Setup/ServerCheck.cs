using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace Botream.Agent.Setup
{
    /// <summary>Outcome of <see cref="ServerCheck.Run"/>, worded for the wizard.</summary>
    internal sealed class ServerCheckResult
    {
        public ServerCheckResult(bool reachable, bool tokenValid, bool nameAvailable, string message)
        {
            Reachable = reachable;
            TokenValid = tokenValid;
            NameAvailable = nameAvailable;
            Message = message;
        }

        public bool Reachable { get; }

        public bool TokenValid { get; }

        public bool NameAvailable { get; }

        public string Message { get; }
    }

    /// <summary>
    /// Calls the server's installation check (POST /api/agents/installation-check): is this a Botream
    /// server, is the registration token right, is the agent name free.
    /// </summary>
    internal static class ServerCheck
    {
        /// <summary>"rpa-server:3000" → "http://rpa-server:3000"; null when it is not an http(s) address.</summary>
        public static string? NormalizeUrl(string? input)
        {
            var text = (input ?? string.Empty).Trim().TrimEnd('/');
            if (text.Length == 0) return null;
            // Passed on to Botream.Agent.exe and into policies: printable ASCII without spaces, quotes or backslashes.
            if (text.Any(c => c <= ' ' || c > '~' || c == '"' || c == '\\' || c == '\'' || c == '`')) return null;
            if (!text.Contains("://")) text = "http://" + text;
            return Uri.TryCreate(text, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps) && uri.Host.Length > 0
                ? text
                : null;
        }

        public static ServerCheckResult Run(string serverUrl, string token, string agentName, string? machineKey)
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var body = "{\"token\":" + Json(token) + ",\"name\":" + Json(agentName) + (machineKey is null ? string.Empty : ",\"machineKey\":" + Json(machineKey)) + "}";
            var request = (HttpWebRequest)WebRequest.Create(serverUrl + "/api/agents/installation-check");
            request.Method = "POST";
            request.ContentType = "application/json";
            request.Timeout = 15000;
            request.ReadWriteTimeout = 15000;
            try
            {
                var bytes = Encoding.UTF8.GetBytes(body);
                using (var stream = request.GetRequestStream()) stream.Write(bytes, 0, bytes.Length);
                using var response = (HttpWebResponse)request.GetResponse();
                var json = Read(response);
                var nameAvailable = Regex.IsMatch(json, "\"nameAvailable\"\\s*:\\s*true");
                var approval = Regex.IsMatch(json, "\"requiresApproval\"\\s*:\\s*true");
                if (!nameAvailable)
                {
                    return new ServerCheckResult(true, true, false, $"Connected, but another machine already uses the agent name '{agentName}'. Choose a different name.");
                }
                return new ServerCheckResult(true, true, true,
                    "Connected to the Botream server. The token is correct." + (approval ? " An administrator has to approve this agent before it runs tasks." : string.Empty));
            }
            catch (WebException exception) when (exception.Response is HttpWebResponse response)
            {
                using (response)
                {
                    var serverMessage = Regex.Match(Read(response), "\"message\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").Groups[1].Value;
                    return (int)response.StatusCode switch
                    {
                        401 => new ServerCheckResult(true, false, false, "The server did not accept the registration token. Copy it again from Administration → Agents → Install an agent."),
                        404 => new ServerCheckResult(false, false, false, $"{serverUrl} answered, but it is not a Botream server (or a version without agent installation checks)."),
                        429 => new ServerCheckResult(true, false, false, "Too many attempts. Wait a minute and try again."),
                        _ => new ServerCheckResult(true, false, false, serverMessage.Length > 0 ? Regex.Unescape(serverMessage) : $"The server answered with HTTP {(int)response.StatusCode}."),
                    };
                }
            }
            catch (WebException exception)
            {
                return new ServerCheckResult(false, false, false,
                    $"Cannot reach {serverUrl} ({exception.Message.TrimEnd('.')}). Check the address, and that the server is running and its port is open in the server's firewall.");
            }
        }

        /// <summary>Is a Botream server there (GET /api/system/health)? For an agent that keeps its identity and has no token to test.</summary>
        public static ServerCheckResult Reach(string serverUrl)
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var request = (HttpWebRequest)WebRequest.Create(serverUrl + "/api/system/health");
            request.Timeout = 15000;
            request.ReadWriteTimeout = 15000;
            try
            {
                using var response = (HttpWebResponse)request.GetResponse();
                return Regex.IsMatch(Read(response), "\"status\"\\s*:\\s*\"ok\"")
                    ? new ServerCheckResult(true, true, true, "Connected to the Botream server. This machine is already registered and keeps its identity.")
                    : new ServerCheckResult(false, false, false, $"{serverUrl} answered, but it is not a Botream server.");
            }
            catch (WebException exception) when (exception.Response is HttpWebResponse response)
            {
                using (response) return new ServerCheckResult(false, false, false, $"{serverUrl} answered with HTTP {(int)response.StatusCode}; it is not a Botream server.");
            }
            catch (WebException exception)
            {
                return new ServerCheckResult(false, false, false,
                    $"Cannot reach {serverUrl} ({exception.Message.TrimEnd('.')}). Check the address, and that the server is running and its port is open in the server's firewall.");
            }
        }

        private static string Read(HttpWebResponse response)
        {
            using var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8);
            return reader.ReadToEnd();
        }

        private static string Json(string value)
        {
            var builder = new StringBuilder("\"");
            foreach (var c in value)
            {
                switch (c)
                {
                    case '"': builder.Append("\\\""); break;
                    case '\\': builder.Append("\\\\"); break;
                    default:
                        if (c < ' ') builder.AppendFormat("\\u{0:x4}", (int)c);
                        else builder.Append(c);
                        break;
                }
            }
            return builder.Append('"').ToString();
        }
    }
}
