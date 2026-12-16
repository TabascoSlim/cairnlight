// Copies one vault from its Postgres database into SQL Server: notes, links and
// passages with their embeddings, keeping the Postgres ids. Copying the embeddings
// (instead of computing them again) means both backends search exactly the same
// vectors, so any difference in results comes from the database, not the data.
//
//   dotnet run --project search-api/Cairnlight.Import -- --vault=lab-docs
//
// Postgres comes from DATABASE_URL (as in .env), SQL Server from SQLSERVER_CONNECTION_STRING;
// both default to the docker-compose.yml settings.

using System.Data;
using System.Diagnostics;
using System.Text.Json;
using Cairnlight.Data;
using Microsoft.Data;
using Microsoft.Data.SqlClient;
using Microsoft.Data.SqlTypes;
using Npgsql;

var vaultId = args.FirstOrDefault(a => a.StartsWith("--vault="))?["--vault=".Length..] ?? "sherlock";
var database = Vaults.Database(vaultId);
if (database is null)
{
    Console.Error.WriteLine($"Unknown vault \"{vaultId}\". Known: {string.Join(", ", Vaults.DatabaseById.Keys)}");
    return 1;
}

var timer = Stopwatch.StartNew();

if (await Migrator.EnsureDatabaseAsync(database)) Console.WriteLine($"created database {database}");
foreach (var name in await Migrator.MigrateAsync(database, Migrator.FindMigrationsDir()))
    Console.WriteLine($"{vaultId}: applied {name}");

await using var pg = new NpgsqlConnection(PostgresConnectionString(database));
await pg.OpenAsync();
await using var sql = new SqlConnection(SqlServer.ConnectionString(database));
await sql.OpenAsync();
await using var tx = (SqlTransaction)await sql.BeginTransactionAsync();

try
{
    // Replace everything: children first, because of the foreign keys.
    foreach (var table in new[] { "links", "chunks", "notes" })
    {
        await using var delete = new SqlCommand($"DELETE FROM {table}", sql, tx);
        await delete.ExecuteNonQueryAsync();
    }

    var notes = await CopyAsync(
        "SELECT id, path, title, content, tags, aliases FROM notes ORDER BY id",
        "INSERT INTO notes (id, path, title, content, tags, aliases) VALUES (@id, @path, @title, @content, @tags, @aliases)",
        (r, p) =>
        {
            p["@id"].Value = r.GetInt32(0);
            p["@path"].Value = r.GetString(1);
            p["@title"].Value = r.GetString(2);
            p["@content"].Value = r.GetString(3);
            p["@tags"].Value = JsonSerializer.Serialize(r.GetFieldValue<string[]>(4));
            p["@aliases"].Value = JsonSerializer.Serialize(r.GetFieldValue<string[]>(5));
        },
        new SqlParameter("@id", SqlDbType.Int),
        new SqlParameter("@path", SqlDbType.NVarChar, 450),
        new SqlParameter("@title", SqlDbType.NVarChar, 400),
        new SqlParameter("@content", SqlDbType.NVarChar, -1),
        new SqlParameter("@tags", SqlDbType.NVarChar, -1),
        new SqlParameter("@aliases", SqlDbType.NVarChar, -1));

    var links = await CopyAsync(
        """
        SELECT id, source_note_id, target, target_note_id, heading, block, alias, embed, attachment, line
          FROM links ORDER BY id
        """,
        """
        INSERT INTO links (id, source_note_id, target, target_note_id, heading, block, alias, embed, attachment, line)
        VALUES (@id, @source, @target, @targetNote, @heading, @block, @alias, @embed, @attachment, @line)
        """,
        (r, p) =>
        {
            p["@id"].Value = r.GetInt32(0);
            p["@source"].Value = r.GetInt32(1);
            p["@target"].Value = r.GetString(2);
            p["@targetNote"].Value = r.IsDBNull(3) ? DBNull.Value : r.GetInt32(3);
            p["@heading"].Value = r.IsDBNull(4) ? DBNull.Value : r.GetString(4);
            p["@block"].Value = r.IsDBNull(5) ? DBNull.Value : r.GetString(5);
            p["@alias"].Value = r.IsDBNull(6) ? DBNull.Value : r.GetString(6);
            p["@embed"].Value = r.GetBoolean(7);
            p["@attachment"].Value = r.GetBoolean(8);
            p["@line"].Value = r.GetInt32(9);
        },
        new SqlParameter("@id", SqlDbType.Int),
        new SqlParameter("@source", SqlDbType.Int),
        new SqlParameter("@target", SqlDbType.NVarChar, -1),
        new SqlParameter("@targetNote", SqlDbType.Int),
        new SqlParameter("@heading", SqlDbType.NVarChar, -1),
        new SqlParameter("@block", SqlDbType.NVarChar, -1),
        new SqlParameter("@alias", SqlDbType.NVarChar, -1),
        new SqlParameter("@embed", SqlDbType.Bit),
        new SqlParameter("@attachment", SqlDbType.Bit),
        new SqlParameter("@line", SqlDbType.Int));

    // pgvector's vector type is cast to real[] so the Postgres driver can read it
    // as a plain float[] without a pgvector plugin.
    var chunks = await CopyAsync(
        """
        SELECT id, note_id, chunk_index, heading_path, start_line, end_line, text, word_count,
               embedding::real[], embedding_model
          FROM chunks ORDER BY id
        """,
        """
        INSERT INTO chunks (id, note_id, chunk_index, heading_path, start_line, end_line, text, word_count,
                            embedding, embedding_model)
        VALUES (@id, @note, @index, @headingPath, @startLine, @endLine, @text, @wordCount, @embedding, @model)
        """,
        (r, p) =>
        {
            p["@id"].Value = r.GetInt32(0);
            p["@note"].Value = r.GetInt32(1);
            p["@index"].Value = r.GetInt32(2);
            p["@headingPath"].Value = JsonSerializer.Serialize(r.GetFieldValue<string[]>(3));
            p["@startLine"].Value = r.GetInt32(4);
            p["@endLine"].Value = r.GetInt32(5);
            p["@text"].Value = r.GetString(6);
            p["@wordCount"].Value = r.GetInt32(7);
            // SqlVector sends the floats in SQL Server's binary vector format, not as JSON text.
            p["@embedding"].Value = r.IsDBNull(8) ? DBNull.Value : new SqlVector<float>(r.GetFieldValue<float[]>(8));
            p["@model"].Value = r.IsDBNull(9) ? DBNull.Value : r.GetString(9);
        },
        new SqlParameter("@id", SqlDbType.Int),
        new SqlParameter("@note", SqlDbType.Int),
        new SqlParameter("@index", SqlDbType.Int),
        new SqlParameter("@headingPath", SqlDbType.NVarChar, -1),
        new SqlParameter("@startLine", SqlDbType.Int),
        new SqlParameter("@endLine", SqlDbType.Int),
        new SqlParameter("@text", SqlDbType.NVarChar, -1),
        new SqlParameter("@wordCount", SqlDbType.Int),
        new SqlParameter("@embedding", SqlDbTypeExtensions.Vector),
        new SqlParameter("@model", SqlDbType.NVarChar, 200));

    await tx.CommitAsync();
    Console.WriteLine(
        $"{vaultId}: copied {notes} notes, {links} links, {chunks} passages into SQL Server " +
        $"database {database} in {timer.Elapsed.TotalSeconds:0.0} s");
    return 0;
}
catch
{
    await tx.RollbackAsync();
    throw;
}

// Reads every row of a Postgres query and inserts it with one prepared SQL Server command.
async Task<int> CopyAsync(
    string select, string insert, Action<NpgsqlDataReader, SqlParameterCollection> bind, params SqlParameter[] parameters)
{
    await using var insertCmd = new SqlCommand(insert, sql, tx);
    insertCmd.Parameters.AddRange(parameters);
    await using var selectCmd = new NpgsqlCommand(select, pg);
    await using var reader = await selectCmd.ExecuteReaderAsync();
    var count = 0;
    while (await reader.ReadAsync())
    {
        bind(reader, insertCmd.Parameters);
        await insertCmd.ExecuteNonQueryAsync();
        count++;
    }
    return count;
}

// DATABASE_URL is a URL (postgres://user:password@host:port/db); Npgsql wants key=value pairs.
static string PostgresConnectionString(string database)
{
    var url = new Uri(Environment.GetEnvironmentVariable("DATABASE_URL")
        ?? "postgres://cairnlight:cairnlight@127.0.0.1:5433/cairnlight");
    var userInfo = url.UserInfo.Split(':', 2);
    return new NpgsqlConnectionStringBuilder
    {
        Host = url.Host,
        Port = url.IsDefaultPort ? 5432 : url.Port,
        Username = Uri.UnescapeDataString(userInfo[0]),
        Password = userInfo.Length > 1 ? Uri.UnescapeDataString(userInfo[1]) : null,
        Database = database,
    }.ConnectionString;
}
