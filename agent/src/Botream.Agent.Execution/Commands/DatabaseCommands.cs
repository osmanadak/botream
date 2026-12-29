using System.Data;
using System.Data.Common;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>An open connection, registered in the run under its <c>--session</c> name.</summary>
public sealed class DatabaseSession(DbConnection connection, string provider) : IDisposable
{
    public const string Kind = "database";

    public DbConnection Connection { get; } = connection;

    public string Provider { get; } = provider;

    public void Dispose() => Connection.Dispose();
}

/// <summary>
/// <c>database --action:connect|query|execute|callprocedure|disconnect --session:name</c> over ADO.NET.
/// Query results are datatables: lists of records keyed by column name.
/// </summary>
public sealed class DatabaseExecutor : ICommandExecutor
{
    public string CommandType => "database";

    public async Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        var name = command.Text(context, "session");
        if (action == "connect")
        {
            await ConnectAsync(command, context, name, cancellationToken);
            return;
        }

        var session = context.GetSession<DatabaseSession>(DatabaseSession.Kind, name);
        switch (action)
        {
            case "query":
                await using (var query = CreateCommand(session, command, context, command.Text(context, "query"), System.Data.CommandType.Text))
                {
                    Web.SetOutput(command, context, await ReadTableAsync(query, cancellationToken));
                }
                break;
            case "execute":
                await using (var execute = CreateCommand(session, command, context, command.Text(context, "query"), System.Data.CommandType.Text))
                {
                    Web.SetOutput(command, context, (decimal)await execute.ExecuteNonQueryAsync(cancellationToken));
                }
                break;
            case "callprocedure":
                await using (var procedure = CreateCommand(session, command, context, command.Text(context, "procedure"), System.Data.CommandType.StoredProcedure))
                {
                    Web.SetOutput(command, context, await ReadTableAsync(procedure, cancellationToken));
                }
                break;
            case "disconnect":
                context.CloseSession(DatabaseSession.Kind, name);
                break;
            default:
                throw new DslRuntimeException($"Unknown database action '{command.Param("action")}'");
        }
    }

    private static async Task ConnectAsync(CommandNode command, TaskExecutionContext context, string name, CancellationToken cancellationToken)
    {
        var provider = command.Required("provider").ToLowerInvariant();
        DbConnection connection = provider switch
        {
            "sqlserver" => new Microsoft.Data.SqlClient.SqlConnection(),
            "sqlite" => new Microsoft.Data.Sqlite.SqliteConnection(),
            "postgresql" => new Npgsql.NpgsqlConnection(),
            "mysql" => new MySqlConnector.MySqlConnection(),
            "oracle" => new Oracle.ManagedDataAccess.Client.OracleConnection(),
            _ => throw new DslRuntimeException($"Unknown database provider '{provider}'"),
        };
        try
        {
            connection.ConnectionString = command.Text(context, "connectionstring");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds((double)command.Number(context, "timeout", 30)));
            await connection.OpenAsync(timeout.Token);
            context.OpenSession(DatabaseSession.Kind, name, new DatabaseSession(connection, provider));
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            await connection.DisposeAsync();
            throw new DslRuntimeException($"Could not connect to the {provider} database within the timeout");
        }
        catch (ArgumentException exception)
        {
            // Never echo the connection string: it may contain a password.
            await connection.DisposeAsync();
            throw new DslRuntimeException($"Invalid connection string: {exception.Message}");
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    private static DbCommand CreateCommand(DatabaseSession session, CommandNode command, TaskExecutionContext context, string text, System.Data.CommandType type)
    {
        var dbCommand = session.Connection.CreateCommand();
        dbCommand.CommandText = text;
        dbCommand.CommandType = type;
        dbCommand.CommandTimeout = (int)command.Number(context, "timeout", 30);
        var oracle = session.Provider == "oracle";
        if (dbCommand is Oracle.ManagedDataAccess.Client.OracleCommand oracleCommand) oracleCommand.BindByName = true;

        foreach (var (key, value) in ParseParams(command.Param("params"), context))
        {
            var parameter = dbCommand.CreateParameter();
            // Oracle binds :name placeholders by bare name; the others use @name.
            parameter.ParameterName = oracle ? key : "@" + key;
            parameter.Value = value ?? DBNull.Value;
            dbCommand.Parameters.Add(parameter);
        }
        return dbCommand;
    }

    /// <summary>
    /// <c>--params:"status=active,id=$id$"</c>. Pairs are split before evaluation, so values taken
    /// from variables may contain commas; a lone <c>$var$</c> keeps its type (number, date, ...).
    /// </summary>
    public static List<(string Name, object? Value)> ParseParams(string? raw, TaskExecutionContext context)
    {
        if (string.IsNullOrWhiteSpace(raw)) return [];
        return raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(pair =>
        {
            var separator = pair.IndexOf('=');
            if (separator <= 0) throw new DslRuntimeException($"--params entry '{pair}' must look like name=value");
            var key = pair[..separator].Trim().TrimStart('@', ':');
            return (key, context.Evaluate(pair[(separator + 1)..].Trim()));
        }).ToList();
    }

    private static async Task<List<object?>> ReadTableAsync(DbCommand dbCommand, CancellationToken cancellationToken)
    {
        await using var reader = await dbCommand.ExecuteReaderAsync(cancellationToken);
        // Columns come from the result's schema, so a query without rows still has them.
        var columns = Enumerable.Range(0, reader.FieldCount).Select(i => reader.GetName(i) is { Length: > 0 } name ? name : $"Column{i + 1}").ToList();
        var rows = new DataTableValue(columns.Distinct(StringComparer.OrdinalIgnoreCase));
        while (await reader.ReadAsync(cancellationToken))
        {
            var record = ValueConverter.NewRecord();
            for (var i = 0; i < reader.FieldCount; i++) record[columns[i]] = ToDslValue(reader.IsDBNull(i) ? null : reader.GetValue(i));
            rows.Add(record);
        }
        return rows;
    }

    /// <summary>Numbers become decimals, date/time values DateTime; anything else text.</summary>
    private static object? ToDslValue(object? value) => value switch
    {
        null => null,
        string or bool or DateTime or decimal => value,
        byte or sbyte or short or ushort or int or uint or long or ulong => Convert.ToDecimal(value),
        float single when float.IsFinite(single) => (decimal)single,
        double number when double.IsFinite(number) && Math.Abs(number) < 7.9e28 => (decimal)number,
        DateTimeOffset offset => offset.LocalDateTime,
        DateOnly date => date.ToDateTime(TimeOnly.MinValue),
        byte[] bytes => Convert.ToBase64String(bytes),
        _ => Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture),
    };
}
