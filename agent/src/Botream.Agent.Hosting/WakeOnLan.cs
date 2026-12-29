using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.RegularExpressions;

namespace Botream.Agent.Hosting;

/// <summary>A wired network card: its MAC address and the broadcast address of its IPv4 network.</summary>
public sealed record WakeTarget(string Mac, string Broadcast);

/// <summary>
/// Wake-on-LAN. The agent tells the server its wired network cards when it connects, so the
/// server can wake this machine later; and it sends the packets for sleeping machines of its own
/// network when the server asks (routers seldom pass broadcasts between networks).
/// </summary>
public static partial class WakeOnLan
{
    [GeneratedRegex("^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$")]
    private static partial Regex MacPattern();

    public const int Port = 9;

    private static readonly NetworkInterfaceType[] Wired =
    [
        NetworkInterfaceType.Ethernet,
        NetworkInterfaceType.GigabitEthernet,
        NetworkInterfaceType.FastEthernetT,
        NetworkInterfaceType.FastEthernetFx,
        NetworkInterfaceType.Ethernet3Megabit,
    ];

    /// <summary>Virtual cards (hypervisors, VPNs) cannot wake the machine.</summary>
    private static readonly string[] VirtualMarkers = ["virtual", "hyper-v", "vmware", "virtualbox", "vpn", "tap-", "wan miniport", "loopback", "bluetooth"];

    /// <summary>The machine's wired, connected, physical cards with an IPv4 address.</summary>
    public static IReadOnlyList<WakeTarget> LocalTargets()
    {
        var targets = new List<WakeTarget>();
        try
        {
            foreach (var card in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (card.OperationalStatus != OperationalStatus.Up || !Wired.Contains(card.NetworkInterfaceType)) continue;
                var description = $"{card.Name} {card.Description}".ToLowerInvariant();
                if (VirtualMarkers.Any(description.Contains)) continue;
                var mac = FormatMac(card.GetPhysicalAddress().GetAddressBytes());
                if (mac is null) continue;
                foreach (var address in card.GetIPProperties().UnicastAddresses)
                {
                    if (address.Address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(address.Address)) continue;
                    targets.Add(new WakeTarget(mac, BroadcastAddress(address.Address, address.IPv4Mask).ToString()));
                }
            }
        }
        catch (NetworkInformationException)
        {
            // No card information: the machine just cannot be woken.
        }
        return targets.DistinctBy(target => target.Mac).Take(16).ToList();
    }

    /// <summary>"00:11:22:AA:BB:CC", or null for anything but a real six-byte address.</summary>
    public static string? FormatMac(byte[] bytes) =>
        bytes.Length == 6 && bytes.Any(value => value != 0) && !bytes.All(value => value == 0xFF) ? string.Join(':', bytes.Select(value => value.ToString("X2"))) : null;

    public static IPAddress BroadcastAddress(IPAddress address, IPAddress? mask)
    {
        var ip = address.GetAddressBytes();
        // A missing mask: assume the common /24.
        var bits = mask?.GetAddressBytes() is { Length: 4 } known && known.Any(value => value != 0) ? known : [255, 255, 255, 0];
        return new IPAddress(ip.Select((value, index) => (byte)(value | ~bits[index])).ToArray());
    }

    /// <summary>Six 0xFF bytes, then the MAC address sixteen times.</summary>
    public static byte[] MagicPacket(string mac)
    {
        if (!MacPattern().IsMatch(mac)) throw new FormatException($"Invalid MAC address: {mac}");
        var address = mac.Split(':', '-').Select(part => Convert.ToByte(part, 16)).ToArray();
        var packet = new byte[6 + 16 * 6];
        Array.Fill(packet, (byte)0xFF, 0, 6);
        for (var copy = 0; copy < 16; copy++) address.CopyTo(packet, 6 + copy * 6);
        return packet;
    }

    /// <summary>Sends the packets to each card's network and to this machine's own; returns how many cards were reached.</summary>
    public static async Task<int> SendAsync(IEnumerable<WakeTarget> targets, CancellationToken cancellation = default)
    {
        using var udp = new UdpClient(AddressFamily.InterNetwork) { EnableBroadcast = true };
        var sent = 0;
        foreach (var target in targets)
        {
            byte[] packet;
            try
            {
                packet = MagicPacket(target.Mac);
            }
            catch (FormatException)
            {
                continue;
            }
            var delivered = false;
            foreach (var address in new[] { target.Broadcast, IPAddress.Broadcast.ToString() }.Distinct())
            {
                if (!IPAddress.TryParse(address, out var ip)) continue;
                try
                {
                    await udp.SendAsync(packet, new IPEndPoint(ip, Port), cancellation);
                    delivered = true;
                }
                catch (SocketException)
                {
                    // No route to that network from here.
                }
            }
            if (delivered) sent++;
        }
        return sent;
    }
}
