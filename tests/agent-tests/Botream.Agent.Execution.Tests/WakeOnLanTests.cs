using System.Net;
using System.Net.Sockets;
using Botream.Agent.Hosting;

namespace Botream.Agent.Execution.Tests;

public class WakeOnLanTests
{
    [Fact]
    public void MagicPacket_IsSixFfBytesThenTheMacSixteenTimes()
    {
        var packet = WakeOnLan.MagicPacket("00:11:22:aa:bb:cc");
        Assert.Equal(102, packet.Length);
        Assert.All(packet[..6], value => Assert.Equal(0xFF, value));
        for (var copy = 0; copy < 16; copy++) Assert.Equal(new byte[] { 0x00, 0x11, 0x22, 0xAA, 0xBB, 0xCC }, packet[(6 + copy * 6)..(12 + copy * 6)]);
        Assert.Equal(packet, WakeOnLan.MagicPacket("00-11-22-AA-BB-CC"));
        Assert.Throws<FormatException>(() => WakeOnLan.MagicPacket("00:11:22"));
    }

    [Theory]
    [InlineData("10.0.5.23", "255.255.255.0", "10.0.5.255")]
    [InlineData("172.16.9.4", "255.255.240.0", "172.16.15.255")]
    [InlineData("192.168.1.7", null, "192.168.1.255")]
    public void BroadcastAddress_SetsTheHostBits(string address, string? mask, string expected)
    {
        Assert.Equal(expected, WakeOnLan.BroadcastAddress(IPAddress.Parse(address), mask is null ? null : IPAddress.Parse(mask)).ToString());
    }

    [Fact]
    public void FormatMac_RefusesEmptyAndBroadcastAddresses()
    {
        Assert.Equal("00:11:22:AA:BB:CC", WakeOnLan.FormatMac([0x00, 0x11, 0x22, 0xAA, 0xBB, 0xCC]));
        Assert.Null(WakeOnLan.FormatMac([0, 0, 0, 0, 0, 0]));
        Assert.Null(WakeOnLan.FormatMac([0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]));
        Assert.Null(WakeOnLan.FormatMac([1, 2, 3]));
    }

    [Fact]
    public void LocalTargets_AreWellFormed()
    {
        foreach (var target in WakeOnLan.LocalTargets())
        {
            Assert.Matches("^([0-9A-F]{2}:){5}[0-9A-F]{2}$", target.Mac);
            Assert.True(IPAddress.TryParse(target.Broadcast, out var broadcast) && broadcast.AddressFamily == AddressFamily.InterNetwork);
        }
    }

    [Fact]
    public async Task SendAsync_DeliversThePacketToTheGivenAddress()
    {
        // The loopback address stands in for a network's broadcast address.
        using var listener = new UdpClient(new IPEndPoint(IPAddress.Loopback, WakeOnLan.Port));
        var receive = listener.ReceiveAsync();
        var sent = await WakeOnLan.SendAsync([new WakeTarget("00:11:22:33:44:55", "127.0.0.1"), new WakeTarget("bad", "127.0.0.1")]);
        Assert.Equal(1, sent);
        var received = await receive.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(WakeOnLan.MagicPacket("00:11:22:33:44:55"), received.Buffer);
    }
}
