using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using TcEventLoggerAdsProxyLib;

var token = Environment.GetEnvironmentVariable("NEX_ALARM_TOKEN");
if (string.IsNullOrWhiteSpace(token) || token.Length < 32)
    throw new InvalidOperationException("Set NEX_ALARM_TOKEN (at least 32 characters)");
var targets = Environment.GetEnvironmentVariable("NEX_ALARM_TARGETS")?.Split(',', StringSplitOptions.TrimEntries)
    ?? throw new InvalidOperationException("Set NEX_ALARM_TARGETS to permitted AMS Net IDs");
var writable = Environment.GetEnvironmentVariable("NEX_ALARM_CONFIRM_TARGETS")?.Split(',', StringSplitOptions.TrimEntries) ?? [];
var builder = WebApplication.CreateBuilder(args);
var port = int.Parse(Environment.GetEnvironmentVariable("NEX_ALARM_PORT") ?? "18761");
var publicPath = Environment.GetEnvironmentVariable("NEX_ALARM_PUBLIC_CERT");
using var certificate = publicPath == null ? null : DockerCertificate();
builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, port, listen =>
{
    if (certificate != null) listen.UseHttps(certificate);
}));
var app = builder.Build();
var stopName = Environment.GetEnvironmentVariable("NEX_ALARM_STOP_EVENT");
using var stopSignal = stopName == null ? null : new EventWaitHandle(false, EventResetMode.AutoReset, stopName);
var shutdown = stopSignal == null ? null : ThreadPool.RegisterWaitForSingleObject(stopSignal,
    (_, _) => app.Lifetime.StopApplication(), null, Timeout.Infinite, true);
if (certificate != null)
{
    // Publish only after binding the port. Never send the private key to the container.
    app.Lifetime.ApplicationStarted.Register(() =>
    {
        File.WriteAllText(publicPath! + ".tmp", certificate.ExportCertificatePem());
        File.Move(publicPath! + ".tmp", publicPath!, true);
    });
}
app.UseWebSockets();
app.Use(async (context, next) =>
{
    var supplied = Encoding.UTF8.GetBytes(context.Request.Headers.Authorization.ToString());
    if (!CryptographicOperations.FixedTimeEquals(supplied, Encoding.UTF8.GetBytes("Bearer " + token)))
    {
        context.Response.StatusCode = 401;
        return;
    }
    await next();
});
app.MapGet("/health", () => new { protocol = 1, sdk = "2.10.2" });
app.MapGet("/v1/events", async (HttpContext context) =>
{
    var query = context.Request.Query;
    string address = query["target"].ToString();
    if (!context.WebSockets.IsWebSocketRequest || !targets.Contains(address) ||
        !int.TryParse(query["language"], out int language) || language < 1 ||
        !uint.TryParse(query["limit"], out uint limit) || limit > 100000 ||
        !long.TryParse(query["since"], out long since) || since < 0)
    {
        context.Response.StatusCode = 400;
        return;
    }
    using var socket = await context.WebSockets.AcceptWebSocketAsync();
    using var stop = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted, app.Lifetime.ApplicationStopping);
    try
    {
        var session = new Session(socket, language, stop);
        await session.Run(address, limit, since, writable.Contains(address));
    }
    catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
    catch (Exception ex)
    {
        app.Logger.LogWarning("EventLogger session ended: {Reason}", ex.Message);
    }
    finally { socket.Abort(); }
});
try { await app.RunAsync(); }
finally { shutdown?.Unregister(null); }

static X509Certificate2 DockerCertificate()
{
    using var key = RSA.Create(2048);
    var request = new CertificateRequest("CN=host.docker.internal", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    var names = new SubjectAlternativeNameBuilder();
    names.AddDnsName("host.docker.internal");
    request.CertificateExtensions.Add(names.Build());
    request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new("1.3.6.1.5.5.7.3.1") }, true));
    // Windows SChannel needs a key it can reopen. Dispose the temporary key container at shutdown.
    using var generated = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddYears(1));
    return new X509Certificate2(generated.Export(X509ContentType.Pfx));
}

internal sealed class Session(WebSocket socket, int language, CancellationTokenSource stop)
{
    private readonly TcEventLogger logger = new();
    private readonly Channel<object> outgoing = Channel.CreateBounded<object>(8192);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly string session = Guid.NewGuid().ToString("N");

    private void Enqueue(object frame)
    {
        if (!outgoing.Writer.TryWrite(frame) && !stop.IsCancellationRequested)
        {
            Console.Error.WriteLine("Event stream overloaded, resync required");
            stop.Cancel();
        }
    }

    private void Publish(ITcEvent item)
    {
        if (stop.IsCancellationRequested) return;
        try { Enqueue(new { op = "event", item = EventData.Read(item, language) }); }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Event conversion failed: {ex.Message}");
            stop.Cancel();
        }
    }

    private void Transition(TcAlarm alarm, bool removed) => Publish(alarm);

    private async Task Send(object frame)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(frame, Json);
        await socket.SendAsync(bytes.AsMemory(), WebSocketMessageType.Text, true, stop.Token);
    }

    public async Task Run(string address, uint limit, long since, bool writable)
    {
        logger.AlarmRaised += Publish;
        logger.AlarmCleared += Transition;
        logger.AlarmConfirmed += Transition;
        logger.MessageSent += Publish;
        try
        {
            logger.Connect(address);
            if (!logger.IsConnected) throw new IOException("ADS offline");
            await Send(new { op = "hello", protocol = 1, writable });
            var alarms = logger.ActiveAlarms;
            for (int i = 0; i < alarms.Count; i++)
            {
                stop.Token.ThrowIfCancellationRequested();
                await Send(new { op = "active", item = EventData.Read(alarms[i], language) });
            }
            await Send(new { op = "snapshot" });
            if (limit > 0)
            {
                var events = logger.GetLoggedEvents(limit);
                long oldest = long.MaxValue;
                var batch = new List<EventData>(128);
                for (int i = 0; i < events.Count; i++)
                {
                    stop.Token.ThrowIfCancellationRequested();
                    var item = EventData.Read(events[i], language);
                    oldest = Math.Min(oldest, item.RaisedAt);
                    if (Math.Max(item.RaisedAt, Math.Max(item.ClearedAt ?? 0, item.ConfirmedAt ?? 0)) < since) continue;
                    batch.Add(item);
                    if (batch.Count == 128)
                    {
                        await Send(new { op = "history", batch });
                        batch.Clear();
                    }
                }
                if (batch.Count > 0) await Send(new { op = "history", batch });
                if (oldest > since) await Send(new { op = "gap", count = events.Count, oldest });
            }
            await Send(new { op = "ready", session });
            var sending = Pump();
            var receiving = ReadCommands(writable);
            await Task.WhenAny(sending, receiving);
            stop.Cancel();
            await Task.WhenAll(sending, receiving);
        }
        finally
        {
            stop.Cancel();
            logger.AlarmRaised -= Publish;
            logger.AlarmCleared -= Transition;
            logger.AlarmConfirmed -= Transition;
            logger.MessageSent -= Publish;
            logger.Disconnect();
        }
    }

    private async Task Pump()
    {
        while (!stop.IsCancellationRequested)
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
            timeout.CancelAfter(2000);
            object frame;
            try { frame = await outgoing.Reader.ReadAsync(timeout.Token); }
            catch (OperationCanceledException) when (!stop.IsCancellationRequested) { frame = new { op = "heartbeat" }; }
            if (!logger.IsConnected) throw new IOException("ADS disconnected");
            await Send(frame);
        }
    }

    private async Task ReadCommands(bool writable)
    {
        var buffer = new byte[2048];
        long last = 0;
        while (!stop.IsCancellationRequested)
        {
            var read = await socket.ReceiveAsync(buffer.AsMemory(), stop.Token);
            if (read.MessageType != WebSocketMessageType.Text || !read.EndOfMessage || !writable) return;
            var request = JsonSerializer.Deserialize<Command>(buffer.AsSpan(0, read.Count), Json);
            if (request == null || request.Op != "confirm" || request.Session != session || request.Id <= last) return;
            last = request.Id;
            var accepted = false;
            try
            {
                var alarms = logger.ActiveAlarms;
                for (int i = 0; i < alarms.Count; i++)
                {
                    var alarm = alarms[i];
                    if (alarm.ConfirmationState != ConfirmationStateEnum.WaitForConfirmation ||
                        EventData.Read(alarm, language).ExternalOccurrenceId != request.Key) continue;
                    var remaining = request.Expires - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    if (remaining is <= 0 or > 30000 || !logger.IsConnected || stop.IsCancellationRequested) break;
                    alarm.Confirm();
                    accepted = true;
                    break;
                }
            }
            catch (Exception ex) { Console.Error.WriteLine($"Confirm failed: {ex.Message}"); }
            // Success is established by the AlarmConfirmed callback only.
            if (!accepted) Enqueue(new { op = "rejected", request.Id });
        }
    }

    private record Command(string Op, string Session, long Id, string Key, long Expires);
}
