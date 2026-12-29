using System.Text.Json.Nodes;
using Botream.Agent.Automation.Web;

namespace Botream.Agent.Execution.Tests;

/// <summary>
/// The AI exploration's view of a back-office page: a shell with a drawer menu and the form in an
/// iframe, labels in table cells, a read-only date field, a script-driven dropdown, a field in a
/// shadow root and a dialog. Opens a visible browser, like the explorer test in WebAutomationTests.
/// </summary>
public sealed class WebExplorerTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-explore-").FullName;

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private const string Shell = """
        <!doctype html><html><head><title>Back office</title><style>
          body { margin: 0; font-family: Arial; }
          header { height: 48px; background: #333; color: #fff; display: flex; align-items: center; gap: 12px; padding: 0 12px; }
          #drawer { position: fixed; left: 0; top: 48px; width: 220px; bottom: 0; background: #eee; transform: translateX(-100%); transition: transform .2s; }
          #drawer.open { transform: none; }
          iframe { border: 0; width: 100%; height: 520px; }
        </style></head><body>
          <header><button id="burger" aria-label="Menu" aria-expanded="false" onclick="toggle()">☰</button><span>Botream Test</span></header>
          <nav id="drawer"><a href="#customers">Customers</a><br><a href="#companies">Companies</a></nav>
          <iframe id="content" name="content" title="Content" src="form.html"></iframe>
          <script>function toggle() { const d = document.getElementById('drawer'); d.classList.toggle('open'); document.getElementById('burger').setAttribute('aria-expanded', d.classList.contains('open')); }</script>
        </body></html>
        """;

    private const string Form = """
        <!doctype html><html><head><title>Form</title><style>
          .combo { border: 1px solid #999; width: 200px; padding: 4px; cursor: pointer; }
          .list { border: 1px solid #999; width: 200px; } .list li { cursor: pointer; list-style: none; padding: 2px; }
          .modal { position: fixed; inset: 0; background: rgba(0,0,0,.3); display: flex; align-items: center; justify-content: center; }
          .modal > div { background: #fff; padding: 20px; }
        </style></head><body>
          <h2>Filter</h2>
          <form>
            <table>
              <tr><td>Adı</td><td><input id="name" type="text"></td></tr>
              <tr><td>Tarih</td><td><input id="date" type="text" readonly placeholder="gg.aa.yyyy"></td></tr>
              <tr><td>Şirket türü</td><td><div id="kind" class="combo">Seçiniz</div><ul id="kinds" class="list" hidden><li>Limited</li><li>Anonim</li></ul></td></tr>
            </table>
            <tax-field></tax-field>
            <button type="button" id="save">Kaydet</button>
          </form>
          <script>
            document.getElementById('kind').addEventListener('click', () => { document.getElementById('kinds').hidden = false; });
            for (const item of document.querySelectorAll('#kinds li')) item.addEventListener('click', () => { document.getElementById('kind').textContent = item.textContent; document.getElementById('kinds').hidden = true; });
            customElements.define('tax-field', class extends HTMLElement {
              constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<label>Vergi no <input id="tax" type="text"></label>'; }
            });
            document.getElementById('save').addEventListener('click', () => {
              const modal = document.createElement('div');
              modal.className = 'modal';
              modal.innerHTML = '<div role="dialog" aria-label="Onay"><p>Kaydedilsin mi?</p><button id="yes">Evet</button><button id="no">Hayır</button></div>';
              document.body.append(modal);
            });
          </script>
        </body></html>
        """;

    private static JsonObject Element(JsonObject reply, Func<JsonObject, bool> match) =>
        reply["snapshot"]!["elements"]!.AsArray().Select(node => node!.AsObject()).FirstOrDefault(match)
            ?? throw new Xunit.Sdk.XunitException($"No such element in: {reply["snapshot"]!["elements"]!.ToJsonString()}");

    private static int N(JsonObject element) => (int)element["n"]!;

    [Fact]
    public async Task SeesFramesLabelsDropdownsShadowRootsAndDialogs_LikeAPerson()
    {
        await File.WriteAllTextAsync(Path.Combine(_folder, "shell.html"), Shell);
        await File.WriteAllTextAsync(Path.Combine(_folder, "form.html"), Form);
        await using var explorer = new WebExplorer(new WebAutomationOptions());

        var start = JsonNode.Parse(await explorer.StartAsync(new Uri(Path.Combine(_folder, "shell.html")).AbsoluteUri, screenshot: true, CancellationToken.None))!.AsObject();
        Assert.False(string.IsNullOrEmpty((string?)start["screenshot"]));        Assert.Matches(@"^\d{4}-\d{2}-\d{2}$", (string)start["snapshot"]!["today"]!["date"]!);
        // The drawer is closed: its links are not offered; the menu button says so.
        Assert.DoesNotContain(start["snapshot"]!["elements"]!.AsArray(), node => (string?)node!["text"] == "Customers");
        Assert.False((bool)Element(start, e => (string?)e["label"] == "Menu")["expanded"]!);
        // In the frame, named by the table cell before them.
        var name = Element(start, e => (string?)e["label"] == "Adı");
        Assert.Equal("Content", (string?)name["frame"]);
        var date = Element(start, e => (string?)e["label"] == "Tarih");
        Assert.True((bool)date["readonly"]!);
        Assert.Equal("gg.aa.yyyy", (string?)date["placeholder"]);
        Assert.Equal("form", ((string?)Element(start, e => (string?)e["label"] == "Adı")["context"])?.Split(' ')[0]);
        var tax = Element(start, e => (string?)e["label"] == "Vergi no");
        Assert.True((bool)tax["shadow"]!);

        // A dropdown driven by script: clicking it lists its options.
        var kind = Element(start, e => (string?)e["text"] == "Seçiniz");
        var opened = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"click","element":{{N(kind)}}}""", CancellationToken.None))!.AsObject();
        Assert.Null(opened["error"]);
        Assert.Equal("""#content""", (string?)opened["step"]!["frame"]);
        var anonim = Element(opened, e => (string?)e["text"] == "Anonim");
        var chosen = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"click","element":{{N(anonim)}}}""", CancellationToken.None))!.AsObject();
        Element(chosen, e => (string?)e["text"] == "Anonim" && (string?)e["tag"] == "div");

        // A field in a shadow root: found by its CSS path.
        tax = Element(chosen, e => (string?)e["label"] == "Vergi no");
        var typed = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"type","element":{{N(tax)}},"text":"123"}""", CancellationToken.None))!.AsObject();
        Assert.Null(typed["error"]);
        Assert.Contains("tax", (string?)typed["step"]!["element"]!["selector"]);
        Assert.Equal("123", (string?)Element(typed, e => (string?)e["label"] == "Vergi no")["value"]);

        // A value worked out when the task runs.
        name = Element(typed, e => (string?)e["label"] == "Adı");
        var computed = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"type","element":{{N(name)}},"text":"Ali","computed":"the customer's first name"}""", CancellationToken.None))!.AsObject();
        Assert.Equal("the customer's first name", (string?)computed["step"]!["valueRule"]);

        // A read-only field: the model is told to use its picker.
        date = Element(computed, e => (string?)e["label"] == "Tarih");
        var refused = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"type","element":{{N(date)}},"text":"05.10.2026"}""", CancellationToken.None))!.AsObject();
        Assert.Contains("read-only", (string?)refused["error"]);

        // A dialog: only its buttons can be used.
        var save = Element(refused, e => (string?)e["text"] == "Kaydet");
        var dialog = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"click","element":{{N(save)}}}""", CancellationToken.None))!.AsObject();
        Assert.Equal("Onay", (string?)dialog["snapshot"]!["dialog"]);
        var texts = dialog["snapshot"]!["elements"]!.AsArray().Select(node => (string?)node!["text"]).ToList();
        Assert.Contains("Evet", texts);
        Assert.DoesNotContain("Kaydet", texts);
    }

    /// <summary>The exploration evaluation's pages (tests/explore-eval/site), found from the test's folder.</summary>
    private static string EvaluationPage(string name)
    {
        for (var folder = new DirectoryInfo(AppContext.BaseDirectory); folder is not null; folder = folder.Parent)
        {
            var page = Path.Combine(folder.FullName, "tests", "explore-eval", "site", name);
            if (File.Exists(page)) return new Uri(page).AbsoluteUri;
        }
        throw new FileNotFoundException($"tests/explore-eval/site/{name} not found above {AppContext.BaseDirectory}");
    }

    private static async Task<JsonObject> OpenAsync(WebExplorer explorer, string page) =>
        JsonNode.Parse(await explorer.StartAsync(EvaluationPage(page), screenshot: false, CancellationToken.None))!.AsObject();

    /// <summary>
    /// What the model needs on the evaluation's pages is there, named as a person reads it, and
    /// what a person cannot use (closed menus, other tabs, other table pages) is not.
    /// </summary>
    [Fact]
    public async Task The_evaluation_pages_show_the_model_what_their_tasks_need()
    {
        await using (var explorer = new WebExplorer(new WebAutomationOptions { ShowActions = false }))
        {
            var customers = await OpenAsync(explorer, "customers.html");
            Assert.Equal("İçerik", (string?)Element(customers, e => (string?)e["label"] == "Adı")["frame"]);
            Assert.True((bool)Element(customers, e => (string?)e["label"] == "Kayıt Tarihi")["readonly"]!);
            Assert.Equal("Seçiniz ▾", (string?)Element(customers, e => (string?)e["label"] == "Şirket Türü")["text"]);
            Assert.DoesNotContain(customers["snapshot"]!["elements"]!.AsArray(), node => (string?)node!["text"] == "Raporlar");
            Assert.False((bool)Element(customers, e => (string?)e["label"] == "Menü")["expanded"]!);
        }

        await using (var explorer = new WebExplorer(new WebAutomationOptions { ShowActions = false }))
        {
            var invoices = await OpenAsync(explorer, "invoices.html");
            Assert.DoesNotContain("FT-2026-0217", invoices["snapshot"]!["text"]!.ToString());
            Element(invoices, e => (string?)e["text"] == "2");
            var profile = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"navigate","url":"{{EvaluationPage("profile.html")}}"}""", CancellationToken.None))!.AsObject();
            Assert.DoesNotContain(profile["snapshot"]!["elements"]!.AsArray(), node => (string?)node!["label"] == "Şehir");
            Element(profile, e => (string?)e["text"] == "Adres");
            var supplier = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"navigate","url":"{{EvaluationPage("supplier.html")}}"}""", CancellationToken.None))!.AsObject();
            Assert.True((bool)Element(supplier, e => (string?)e["label"] == "Vergi No")["shadow"]!);
            var leave = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"navigate","url":"{{EvaluationPage("leave.html")}}"}""", CancellationToken.None))!.AsObject();
            Assert.Equal("yyyy-MM-dd", (string?)Element(leave, e => (string?)e["label"] == "İzin başlangıcı")["format"]);
        }
    }

    [Theory]
    [InlineData("Element is not editable", "read-only")]
    [InlineData("Malformed value", "yyyy-MM-dd")]
    [InlineData("<div> intercepts pointer events", "covers it")]
    [InlineData("Timeout 10000ms exceeded", "Timeout 10000ms exceeded")]
    public void Explain_TurnsPlaywrightErrorsIntoAdvice(string error, string expected) => Assert.Contains(expected, WebExplorer.Explain(error));
}
