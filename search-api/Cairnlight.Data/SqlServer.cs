using Microsoft.Data.SqlClient;

namespace Cairnlight.Data;

/// <summary>Connection strings for the SQL Server in docker-compose.yml (service "sqlserver").</summary>
public static class SqlServer
{
    // Matches the docker-compose.yml defaults. The password is a public development
    // default, safe only because the container listens on 127.0.0.1.
    // Override with SQLSERVER_CONNECTION_STRING (without a database name).
    const string DefaultConnectionString =
        "Server=127.0.0.1,14333;User Id=sa;Password=Cairnlight-dev-2026;Encrypt=True;TrustServerCertificate=True";

    /// <summary>The server connection string, pointed at one database ("master" for server-level work).</summary>
    public static string ConnectionString(string database)
    {
        var builder = new SqlConnectionStringBuilder(
            Environment.GetEnvironmentVariable("SQLSERVER_CONNECTION_STRING") ?? DefaultConnectionString)
        {
            InitialCatalog = database,
            ApplicationName = "cairnlight",
        };
        return builder.ConnectionString;
    }
}
