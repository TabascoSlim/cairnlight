using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace Cairnlight.Data;

/// <summary>
/// Applies db/sqlserver/migrations/*.sql once each, in name order, each file in its
/// own transaction. The SQL Server twin of src/lib/migrate.ts.
/// </summary>
public static partial class Migrator
{
    /// <summary>Creates the database if it doesn't exist yet. Returns true when it was created.</summary>
    public static async Task<bool> EnsureDatabaseAsync(string database)
    {
        // The name goes into CREATE DATABASE, which can't take a parameter: only known names get here.
        if (!Vaults.DatabaseById.Values.Contains(database))
            throw new ArgumentException($"Unknown database \"{database}\"");

        await using var conn = new SqlConnection(SqlServer.ConnectionString("master"));
        await conn.OpenAsync();
        await using var exists = new SqlCommand("SELECT DB_ID(@name)", conn);
        exists.Parameters.AddWithValue("@name", database);
        if (await exists.ExecuteScalarAsync() is not DBNull) return false;

        await using var create = new SqlCommand($"CREATE DATABASE [{database}]", conn);
        await create.ExecuteNonQueryAsync();
        return true;
    }

    /// <summary>Applies the migrations this database hasn't had yet. Returns their file names.</summary>
    public static async Task<List<string>> MigrateAsync(string database, string migrationsDir)
    {
        await using var conn = new SqlConnection(SqlServer.ConnectionString(database));
        await conn.OpenAsync();

        await using (var create = new SqlCommand("""
            IF OBJECT_ID('schema_migrations') IS NULL
              CREATE TABLE schema_migrations (
                name       nvarchar(200) NOT NULL CONSTRAINT pk_schema_migrations PRIMARY KEY,
                applied_at datetime2     NOT NULL CONSTRAINT df_schema_migrations_applied DEFAULT SYSUTCDATETIME()
              )
            """, conn))
        {
            await create.ExecuteNonQueryAsync();
        }

        var applied = new HashSet<string>();
        await using (var list = new SqlCommand("SELECT name FROM schema_migrations", conn))
        await using (var reader = await list.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync()) applied.Add(reader.GetString(0));
        }

        var newlyApplied = new List<string>();
        foreach (var file in Directory.GetFiles(migrationsDir, "*.sql").Order(StringComparer.Ordinal))
        {
            var name = Path.GetFileName(file);
            if (applied.Contains(name)) continue;

            await using var tx = (SqlTransaction)await conn.BeginTransactionAsync();
            try
            {
                foreach (var batch in SplitBatches(await File.ReadAllTextAsync(file)))
                {
                    await using var cmd = new SqlCommand(batch, conn, tx);
                    await cmd.ExecuteNonQueryAsync();
                }
                await using var record = new SqlCommand("INSERT INTO schema_migrations (name) VALUES (@name)", conn, tx);
                record.Parameters.AddWithValue("@name", name);
                await record.ExecuteNonQueryAsync();
                await tx.CommitAsync();
                newlyApplied.Add(name);
            }
            catch (Exception ex)
            {
                await tx.RollbackAsync();
                throw new InvalidOperationException($"migration {name} failed: {ex.Message}", ex);
            }
        }
        return newlyApplied;
    }

    /// <summary>
    /// Splits a script on lines that hold only "GO". GO isn't T-SQL: it's a batch
    /// separator understood by sqlcmd and Management Studio, so a program has to split itself.
    /// </summary>
    public static IEnumerable<string> SplitBatches(string script) =>
        GoLine().Split(script).Where(b => !string.IsNullOrWhiteSpace(b));

    [GeneratedRegex(@"^\s*GO\s*$", RegexOptions.Multiline | RegexOptions.IgnoreCase)]
    private static partial Regex GoLine();

    /// <summary>Finds db/sqlserver/migrations by walking up from the current directory.</summary>
    public static string FindMigrationsDir()
    {
        for (var dir = new DirectoryInfo(Directory.GetCurrentDirectory()); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, "db", "sqlserver", "migrations");
            if (Directory.Exists(candidate)) return candidate;
        }
        throw new DirectoryNotFoundException("db/sqlserver/migrations not found above the current directory");
    }
}
