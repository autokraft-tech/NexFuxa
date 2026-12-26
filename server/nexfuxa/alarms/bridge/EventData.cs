using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using TcEventLoggerAdsProxyLib;

internal sealed record EventData(Guid EventClass, uint EventId, Guid SourceGuid, uint SourceId, string Source,
    string Kind, string Severity, string Text, int Language, bool RequiresConfirmation,
    [property: JsonIgnore] long RawRaised, [property: JsonIgnore] long RawCleared, [property: JsonIgnore] long RawConfirmed)
{
    public bool Formatted => true;
    public string FileTimeRaised => RawRaised.ToString();
    public string FileTimeCleared => RawCleared.ToString();
    public string FileTimeConfirmed => RawConfirmed.ToString();
    public long RaisedAt => Unix(RawRaised);
    public long? ClearedAt => RawCleared > 0 ? Unix(RawCleared) : null;
    public long? ConfirmedAt => RawConfirmed > 0 ? Unix(RawConfirmed) : null;
    public string ExternalOccurrenceId => Convert.ToHexString(SHA256.HashData(
        JsonSerializer.SerializeToUtf8Bytes(new { EventClass, EventId, SourceGuid, SourceId, Source, Kind, RawRaised })));

    private static long Unix(long time) => new DateTimeOffset(DateTime.FromFileTimeUtc(time)).ToUnixTimeMilliseconds();

    private static (string, int) Localize(Func<int, string> read, int language, uint id)
    {
        foreach (var locale in new[] { language, 1033 }.Distinct())
        {
            try
            {
                var text = read(locale);
                if (!string.IsNullOrEmpty(text)) return (text, locale);
            }
            catch (Exception ex) { Console.Error.WriteLine($"Event {id} LCID {locale}: {ex.GetType().Name}"); }
        }
        return ($"Event {id} [text unavailable]", 0);
    }

    public static EventData Read(ITcEvent e, int language)
    {
        var alarm = e as ITcAlarm;
        var (text, locale) = Localize(e.GetText, language, e.EventId);
        return new(e.EventClass, e.EventId, e.SourceGuid, e.SourceId, e.SourceName,
            alarm == null ? "message" : "alarm", e.SeverityLevel.ToString(), text, locale,
            alarm?.ConfirmationState is ConfirmationStateEnum.WaitForConfirmation or ConfirmationStateEnum.Confirmed,
            e.FileTimeRaised, alarm?.FileTimeCleared ?? 0, alarm?.FileTimeConfirmed ?? 0);
    }

    public static EventData Read(ITcLoggedEvent e, int language)
    {
        var (text, locale) = Localize(e.GetText, language, e.EventId);
        return new(e.EventClass, e.EventId, e.SourceGuid, e.SourceId, e.SourceName,
            e.EventType == EventTypeEnum.Message ? "message" : "alarm", e.SeverityLevel.ToString(), text, locale,
            e.WithConfirmation, e.FileTimeRaised, e.FileTimeCleared, e.FileTimeConfirmed);
    }
}
