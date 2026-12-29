using System.Collections;
using System.Xml;
using System.Xml.Linq;
using System.Xml.XPath;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Context;
using Botream.Agent.Execution.Engine;
using Botream.Agent.Execution.Variables;

namespace Botream.Agent.Execution.Commands;

/// <summary>An XML document, registered in the run under its <c>--session</c> name.</summary>
public sealed class XmlSession(XDocument document, string? path)
{
    public const string Kind = "xml";

    public XDocument Document { get; } = document;

    /// <summary>Null for documents made with <c>create</c> until <c>saveas</c>.</summary>
    public string? Path { get; set; } = path;

    /// <summary>
    /// Prefixes for XPath: every namespace declared on the root keeps its prefix and the default
    /// namespace is available as <c>ns</c>, e.g. <c>/ns:Invoice/ns:Total</c>.
    /// </summary>
    public IXmlNamespaceResolver Namespaces()
    {
        var manager = new XmlNamespaceManager(new NameTable());
        foreach (var attribute in Document.Root?.Attributes().Where(a => a.IsNamespaceDeclaration) ?? [])
        {
            manager.AddNamespace(attribute.Name.Namespace == XNamespace.None ? "ns" : attribute.Name.LocalName, attribute.Value);
        }
        return manager;
    }
}

/// <summary><c>xml --action:... --session:name</c>: XPath reads and edits on an in-memory document.</summary>
public sealed class XmlExecutor : ICommandExecutor
{
    public string CommandType => "xml";

    public Task ExecuteAsync(CommandNode command, TaskExecutionContext context, CancellationToken cancellationToken)
    {
        var action = command.Required("action").ToLowerInvariant();
        var name = command.Text(context, "session");
        switch (action)
        {
            case "open":
                var path = System.IO.Path.GetFullPath(command.Text(context, "file"));
                if (!File.Exists(path)) throw new DslRuntimeException($"XML file not found: {path}");
                context.OpenSession(XmlSession.Kind, name, new XmlSession(Load(() => XDocument.Load(path)), path));
                return Task.CompletedTask;
            case "create":
                var document = command.Param("text") is not null
                    ? Load(() => XDocument.Parse(command.Text(context, "text")))
                    : new XDocument(new XElement(command.Text(context, "root", "root")));
                context.OpenSession(XmlSession.Kind, name, new XmlSession(document, null));
                return Task.CompletedTask;
        }

        var session = context.GetSession<XmlSession>(XmlSession.Kind, name);
        switch (action)
        {
            case "getvalue":
                Web.SetOutput(command, context, Evaluate(session, command, context) switch
                {
                    IList { Count: 0 } => throw new DslRuntimeException($"No node matches {command.Text(context, "xpath")}"),
                    IList nodes => ValueOf((XObject)nodes[0]!),
                    var scalar => scalar,
                }, required: true);
                break;
            case "setvalue":
                var value = ValueConverter.ToText(command.Value(context, "value"));
                foreach (var node in Select(session, command, context, requireMatch: true))
                {
                    switch (node)
                    {
                        case XElement element: element.Value = value; break;
                        case XAttribute attribute: attribute.Value = value; break;
                        default: throw new DslRuntimeException("setvalue works on elements and attributes");
                    }
                }
                break;
            case "getattribute":
                var first = Elements(session, command, context).First();
                Web.SetOutput(command, context, first.Attribute(command.Text(context, "attribute"))?.Value, required: true);
                break;
            case "setattribute":
                var attributeValue = ValueConverter.ToText(command.Value(context, "value"));
                foreach (var element in Elements(session, command, context)) element.SetAttributeValue(command.Text(context, "attribute"), attributeValue);
                break;
            case "removeattribute":
                foreach (var element in Elements(session, command, context)) element.Attribute(command.Text(context, "attribute"))?.Remove();
                break;
            case "getnodes":
                Web.SetOutput(command, context, Select(session, command, context, requireMatch: false).Select(node => (object?)ToRecord(node)).ToList(), required: true);
                break;
            case "count":
                Web.SetOutput(command, context, Evaluate(session, command, context) switch
                {
                    IList nodes => (decimal)nodes.Count,
                    var scalar => ValueConverter.ToNumber(scalar, "XPath result"),
                }, required: true);
                break;
            case "addnode":
                var parent = Elements(session, command, context).First();
                var child = new XElement(command.Text(context, "name"));
                if (command.Param("value") is not null) child.Value = ValueConverter.ToText(command.Value(context, "value"));
                parent.Add(child);
                break;
            case "deletenode":
                foreach (var node in Select(session, command, context, requireMatch: false))
                {
                    if (node is XAttribute attribute) attribute.Remove();
                    else if (node is XNode xmlNode && xmlNode.Parent is not null) xmlNode.Remove();
                    else throw new DslRuntimeException("The root element cannot be deleted");
                }
                break;
            case "getxml":
                Web.SetOutput(command, context, command.Param("xpath") is null
                    ? session.Document.ToString()
                    : Elements(session, command, context).First().ToString(), required: true);
                break;
            case "save":
                Save(session, session.Path ?? throw new DslRuntimeException($"XML session '{name}' was created in memory; use saveas with --file"));
                break;
            case "saveas":
                session.Path = System.IO.Path.GetFullPath(command.Text(context, "file"));
                Save(session, session.Path);
                break;
            case "close":
                if (command.Bool(context, "save", false))
                {
                    Save(session, session.Path ?? throw new DslRuntimeException($"XML session '{name}' was created in memory; use saveas with --file"));
                }
                context.CloseSession(XmlSession.Kind, name);
                break;
            default:
                throw new DslRuntimeException($"Unknown xml action '{command.Param("action")}'");
        }
        return Task.CompletedTask;
    }

    private static XDocument Load(Func<XDocument> load)
    {
        try
        {
            return load();
        }
        catch (XmlException exception)
        {
            throw new DslRuntimeException($"Invalid XML: {exception.Message}");
        }
    }

    private static void Save(XmlSession session, string path)
    {
        var directory = System.IO.Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        session.Document.Save(path);
    }

    /// <summary>Node-set results come back as a list of XObjects; count(), sum() etc. as a scalar.</summary>
    private static object? Evaluate(XmlSession session, CommandNode command, TaskExecutionContext context)
    {
        var xpath = command.Text(context, "xpath");
        object result;
        try
        {
            result = session.Document.XPathEvaluate(xpath, session.Namespaces());
        }
        catch (XPathException exception)
        {
            throw new DslRuntimeException($"Invalid XPath '{xpath}': {exception.Message}");
        }
        return result switch
        {
            IEnumerable nodes when result is not string => nodes.Cast<XObject>().ToList(),
            double number => (decimal)number,
            _ => result,
        };
    }

    private static List<XObject> Select(XmlSession session, CommandNode command, TaskExecutionContext context, bool requireMatch)
    {
        if (Evaluate(session, command, context) is not List<XObject> nodes)
        {
            throw new DslRuntimeException($"XPath '{command.Text(context, "xpath")}' must select nodes");
        }
        if (requireMatch && nodes.Count == 0) throw new DslRuntimeException($"No node matches {command.Text(context, "xpath")}");
        return nodes;
    }

    private static List<XElement> Elements(XmlSession session, CommandNode command, TaskExecutionContext context)
    {
        var elements = Select(session, command, context, requireMatch: true).OfType<XElement>().ToList();
        return elements.Count > 0 ? elements : throw new DslRuntimeException($"XPath '{command.Text(context, "xpath")}' must select elements");
    }

    private static string? ValueOf(XObject node) => node switch
    {
        XElement element => element.Value,
        XAttribute attribute => attribute.Value,
        XText text => text.Value,
        _ => node.ToString(),
    };

    /// <summary>Name, Value and Xml, plus one entry per attribute (unless it clashes with those).</summary>
    private static Dictionary<string, object?> ToRecord(XObject node)
    {
        var record = ValueConverter.NewRecord();
        record["Name"] = node switch
        {
            XElement element => element.Name.LocalName,
            XAttribute attribute => attribute.Name.LocalName,
            _ => null,
        };
        record["Value"] = ValueOf(node);
        record["Xml"] = node.ToString();
        if (node is XElement withAttributes)
        {
            foreach (var attribute in withAttributes.Attributes().Where(a => !a.IsNamespaceDeclaration)) record.TryAdd(attribute.Name.LocalName, attribute.Value);
        }
        return record;
    }
}
