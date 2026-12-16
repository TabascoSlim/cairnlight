namespace Cairnlight.Data;

/// <summary>
/// The vaults the search service knows about, and the database each lives in.
/// Mirrors VAULTS in src/lib/vaults.ts: each vault has a database of the same
/// name on the Postgres server and on the SQL Server.
/// </summary>
public static class Vaults
{
    public static readonly IReadOnlyDictionary<string, string> DatabaseById = new Dictionary<string, string>
    {
        ["sherlock"] = "cairnlight",
        ["lab-docs"] = "cairnlight_lab_docs",
    };

    /// <summary>The database for a vault id, or null for an unknown id (never a name taken from a request).</summary>
    public static string? Database(string? id) =>
        id is not null && DatabaseById.TryGetValue(id, out var db) ? db : null;
}
