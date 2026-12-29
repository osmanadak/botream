using Botream.Agent.Core.Interfaces;

namespace Botream.Agent.Automation.Web;

/// <summary>
/// The page script of <c>capture --action:extract</c> and of the Extract data wizard's preview:
/// evaluated once over all matched items (Playwright <c>EvaluateAll</c>), it reads every column of
/// every item. Must read like <c>extractInPage</c> in extension/src/content/extract.ts, which the
/// preview runs in the user's Chrome.
/// </summary>
public static class WebExtractScript
{
    /// <summary>
    /// <c>(items, { columns, maxRows }) =&gt; { count, rows, signature }</c>: rows of the first
    /// <c>maxRows</c> items (all when 0), and a signature of the items that changes when the page shows other items.
    /// </summary>
    public const string Source = """
        (items, args) => {
          const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
          const find = (item, path) => {
            const p = String(path ?? '').trim();
            if (p === '' || p === '.') return item;
            try {
              if (p.startsWith('.') || p.startsWith('/') || p.startsWith('(')) {
                return item.ownerDocument.evaluate(p, item, null, 9, null).singleNodeValue;
              }
              return item.querySelector(p);
            } catch {
              return null;
            }
          };
          const link = (node, name, selector) => {
            const own = node[name];
            if (typeof own === 'string' && own !== '') return own;
            const attribute = node.getAttribute(name);
            if (attribute) return attribute;
            const near = (node.closest ? node.closest(selector) : null) || node.querySelector(selector);
            return near ? (near[name] || near.getAttribute(name) || '') : '';
          };
          const read = (node, mode) => {
            if (!node) return '';
            if (node.nodeType !== 1) return clean(node.nodeValue ?? node.textContent);
            const how = String(mode || 'text').trim();
            switch (how.toLowerCase()) {
              case 'text': return clean(node.innerText ?? node.textContent);
              case 'value': return node.value !== undefined && node.value !== null ? String(node.value) : clean(node.textContent);
              case 'href': return link(node, 'href', 'a[href]');
              case 'src': return link(node, 'src', 'img[src]');
              case 'html': return node.innerHTML;
              default: return node.getAttribute(how) ?? '';
            }
          };
          const all = Array.from(items);
          const max = args && args.maxRows > 0 ? Math.min(args.maxRows, all.length) : all.length;
          const columns = (args && args.columns) || [];
          const rows = all.slice(0, max).map((item) => columns.map((column) => read(find(item, column.path), column.read)));
          const text = (item) => (item ? clean(item.textContent).slice(0, 300) : '');
          return { count: all.length, rows, signature: `${all.length}|${text(all[0])}|${text(all[all.length - 1])}` };
        }
        """;

    /// <summary>The argument of <see cref="Source"/>.</summary>
    public static object Arguments(IReadOnlyList<WebExtractColumn> columns, int maxRows) => new
    {
        columns = columns.Select(column => new { name = column.Name, path = column.Path, read = column.Read }).ToArray(),
        maxRows,
    };

    /// <summary>XPath when it starts with / or (, otherwise CSS (Playwright's own prefixes are kept).</summary>
    public static string Selector(string selector) =>
        selector.StartsWith('/') || selector.StartsWith('(') ? $"xpath={selector}" : selector;
}
