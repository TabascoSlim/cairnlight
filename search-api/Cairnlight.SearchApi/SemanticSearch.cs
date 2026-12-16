using System.Text.Json;
using Cairnlight.Data;
using Microsoft.Data;
using Microsoft.Data.SqlClient;
using Microsoft.Data.SqlTypes;

namespace Cairnlight.SearchApi;

public record SemanticHit(
    int ChunkId,
    int NoteId,
    string Title,
    string Path,
    string[] HeadingPath,
    int StartLine,
    int EndLine,
    /// <summary>Cosine distance: 0 is the same direction, 1 unrelated, 2 opposite.</summary>
    double Distance,
    /// <summary>1-based position in this list, as RRF will use it.</summary>
    int SemanticRank);

/// <summary>
/// Meaning search: the passages whose embeddings are closest to the question's.
/// The SQL Server twin of semanticSearch in src/lib/search/search.ts.
/// </summary>
public static class SemanticSearch
{
    public const int Dimensions = 384;

    // VECTOR_DISTANCE compares the question with every passage (an exact scan).
    // Postgres uses an HNSW index instead, which is approximate; at a few hundred
    // passages the exact scan takes milliseconds. The id breaks ties, as in Postgres.
    const string Sql = """
        SELECT TOP (@limit)
               c.id, c.note_id, n.title, n.path, c.heading_path, c.start_line, c.end_line,
               VECTOR_DISTANCE('cosine', c.embedding, @query) AS distance
          FROM chunks c
          JOIN notes n ON n.id = c.note_id
         WHERE c.embedding IS NOT NULL
         ORDER BY distance, c.id
        """;

    public static async Task<List<SemanticHit>> RunAsync(
        string database, float[] vector, int limit, CancellationToken ct)
    {
        await using var conn = new SqlConnection(SqlServer.ConnectionString(database));
        await conn.OpenAsync(ct);
        await using var cmd = new SqlCommand(Sql, conn);
        cmd.Parameters.AddWithValue("@limit", limit);
        cmd.Parameters.Add(new SqlParameter("@query", SqlDbTypeExtensions.Vector)
        {
            Value = new SqlVector<float>(vector),
        });

        var hits = new List<SemanticHit>();
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            hits.Add(new SemanticHit(
                ChunkId: reader.GetInt32(0),
                NoteId: reader.GetInt32(1),
                Title: reader.GetString(2),
                Path: reader.GetString(3),
                HeadingPath: JsonSerializer.Deserialize<string[]>(reader.GetString(4)) ?? [],
                StartLine: reader.GetInt32(5),
                EndLine: reader.GetInt32(6),
                Distance: reader.GetDouble(7),
                SemanticRank: hits.Count + 1));
        }
        return hits;
    }
}
