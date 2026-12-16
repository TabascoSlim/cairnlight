// Cairnlight's search service on SQL Server. Version 1.1: meaning search only.
//
//   dotnet run --project search-api/Cairnlight.SearchApi
//
// The question is turned into a vector by the Next.js app (the same model that made
// the stored embeddings) and sent here, so both backends compare identical vectors.

using System.Diagnostics;
using Cairnlight.Data;
using Cairnlight.SearchApi;
using Microsoft.Data.SqlClient;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddProblemDetails();
var app = builder.Build();
app.UseExceptionHandler();

const int DefaultLimit = 30; // CANDIDATES in src/lib/search/search.ts
const int MaxLimit = 50;

app.MapPost("/search", async (SearchRequest request, CancellationToken ct) =>
{
    var errors = new Dictionary<string, string[]>();
    var database = Vaults.Database(request.Vault);
    if (database is null)
        errors["vault"] = [$"Unknown vault. Known: {string.Join(", ", Vaults.DatabaseById.Keys)}"];
    if (request.Vector is not { Length: SemanticSearch.Dimensions } || !request.Vector.All(float.IsFinite))
        errors["vector"] = [$"Expected {SemanticSearch.Dimensions} finite numbers."];
    var limit = request.Limit ?? DefaultLimit;
    if (limit is < 1 or > MaxLimit)
        errors["limit"] = [$"Expected 1 to {MaxLimit}."];
    if (errors.Count > 0) return Results.ValidationProblem(errors);

    var timer = Stopwatch.StartNew();
    try
    {
        var hits = await SemanticSearch.RunAsync(database!, request.Vector!, limit, ct);
        return Results.Ok(new SearchResponse(request.Vault!, "semantic", timer.Elapsed.TotalMilliseconds, hits));
    }
    catch (SqlException ex)
    {
        app.Logger.LogError(ex, "SQL Server search failed");
        return Results.Problem("SQL Server is unreachable or failed the query.", statusCode: 503);
    }
});

// Is SQL Server up, and how many passages does each vault have?
app.MapGet("/health", async (CancellationToken ct) =>
{
    var vaults = new Dictionary<string, object>();
    foreach (var (id, database) in Vaults.DatabaseById)
    {
        try
        {
            await using var conn = new SqlConnection(SqlServer.ConnectionString(database));
            await conn.OpenAsync(ct);
            await using var cmd = new SqlCommand("SELECT COUNT(*) FROM chunks WHERE embedding IS NOT NULL", conn);
            vaults[id] = new { passages = (int)(await cmd.ExecuteScalarAsync(ct))! };
        }
        catch (SqlException ex)
        {
            vaults[id] = new { error = ex.Message };
        }
    }
    return Results.Ok(new { vaults });
});

app.Run();

record SearchRequest(string? Vault, float[]? Vector, int? Limit);
record SearchResponse(string Vault, string Mode, double TookMs, List<SemanticHit> Results);
