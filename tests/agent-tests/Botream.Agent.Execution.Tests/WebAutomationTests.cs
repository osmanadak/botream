using System.Text.Json.Nodes;
using Botream.Agent.Automation.Web;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.Core.Models;
using Botream.Agent.Execution.Commands;
using static Botream.Agent.Execution.Tests.Dsl;

namespace Botream.Agent.Execution.Tests;

/// <summary>Drives the installed Edge (headless) against local pages.</summary>
public sealed class WebAutomationTests : IDisposable
{
    private readonly string _folder = Directory.CreateTempSubdirectory("botream-web").FullName;
    private readonly string _page1;
    private readonly string _page2;

    public WebAutomationTests()
    {
        _page1 = Path.Combine(_folder, "page1.html");
        _page2 = Path.Combine(_folder, "page2.html");
        File.WriteAllText(_page2, "<html><head><title>Second</title></head><body><h1>Page two</h1></body></html>");
        File.WriteAllText(_page1, """
            <html><head><title>Order form</title></head><body>
              <input id="name" />
              <select id="country"><option value="DE">Germany</option><option value="TR">Turkey</option></select>
              <input id="agree" type="checkbox" />
              <button id="submit" onclick="setTimeout(() => {
                const result = document.createElement('div');
                result.id = 'result';
                const field = (id) => document.getElementById(id);
                result.textContent = [field('name').value, field('country').value, field('agree').checked].join('|');
                document.body.appendChild(result);
              }, 300)">Send</button>
              <ul><li>a</li><li>b</li><li>c</li></ul>
              <a id="next" href="page2.html">Next</a>
            </body></html>
            """);
    }

    private static Engine.ExecutionEngine WebEngine()
    {
        var factory = new PlaywrightWebAutomationFactory(new WebAutomationOptions());
        return CreateEngine(new BrowserExecutor(factory), new CaptureExecutor(factory), new WaitExecutor(factory, new Botream.Agent.Automation.Desktop.FlaUiDesktopAutomationFactory()));
    }

    [Fact]
    public async Task Reads_an_html_table_into_a_datatable_and_loops_its_rows()
    {
        var page = Path.Combine(_folder, "table.html");
        File.WriteAllText(page, """
            <html><body>
              <table id="orders">
                <thead><tr><th colspan="3">Orders</th></tr><tr><th>Id</th><th>Customer</th><th></th></tr></thead>
                <tbody>
                  <tr><td>1</td><td><b>Ali</b>  Veli</td><td>10</td></tr>
                  <tr><td>2</td><td>Ayşe<table><tr><td>nested</td></tr></table></td><td>25</td></tr>
                  <tr><td colspan="2">Total</td><td id="total">35</td></tr>
                </tbody>
              </table>
              <table id="plain"><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>
              <p id="note">No table here</p>
            </body></html>
            """);
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            // A cell of the table is enough: the table around it is read.
            Cmd("capture", P("action", "gettable"), P("dompath", "#total"), P("output", "orders")),
            Cmd("capture", P("action", "gettable"), P("dompath", "#plain"), P("header", "false"), P("output", "plain")),
            Cmd("set", P("name", "customers"), P("type", "string"), P("value", "")),
            Block("loop", [P("type", "datatable"), P("table", "$orders$"), P("variable", "row")],
                [Cmd("set", P("name", "customers"), P("value", "$customers$$row.Customer$;"))]),
            Cmd("capture", P("action", "gettable"), P("dompath", "#note"), P("timeout", "2"), P("output", "none")),
        ], engine: WebEngine());

        // The last command fails (no table there); everything before it ran.
        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Contains("No HTML table at #note", result.Error!.Message);
        var orders = Assert.IsType<Variables.DataTableValue>(context.GetVariable("orders"));
        Assert.Equal(["Id", "Customer", "Column3"], orders.Columns);
        Assert.Equal(3, orders.Count);
        var first = (IDictionary<string, object?>)orders[0]!;
        Assert.Equal("Ali Veli", first["Customer"]);
        Assert.Equal("10", first["Column3"]);
        Assert.Equal("Ayşe nested", ((IDictionary<string, object?>)orders[1]!)["Customer"]);
        var total = (IDictionary<string, object?>)orders[2]!;
        Assert.Equal(("Total", "Total", "35"), ((string)total["Id"]!, (string)total["Customer"]!, (string)total["Column3"]!));
        var plain = Assert.IsType<Variables.DataTableValue>(context.GetVariable("plain"));
        Assert.Equal(["Column1", "Column2"], plain.Columns);
        Assert.Equal(2, plain.Count);
        Assert.Equal("Ali Veli;Ayşe nested;Total;", context.GetVariable("customers"));
    }

    [Fact]
    public async Task Shows_the_element_each_action_works_on_even_under_a_strict_content_security_policy()
    {
        var page = Path.Combine(_folder, "pointer.html");
        File.WriteAllText(page, """
            <html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'none'; script-src 'unsafe-inline'"></head>
            <body><button id="go" onclick="document.getElementById('done').textContent = 'clicked'">Go</button><div id="done"></div><input id="name" /></body></html>
            """);
        var factory = new PlaywrightWebAutomationFactory(new WebAutomationOptions { ShowActionsWhenHeadless = true });
        var engine = CreateEngine(new BrowserExecutor(factory), new CaptureExecutor(factory));
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("action", "click"), P("dompath", "#go")),
            Cmd("capture", P("action", "settext"), P("dompath", "#name"), P("value", "Ali")),
            // The pointer stays on the page; the frame and label of the last action are still there.
            Cmd("browser", P("action", "executejs"), P("script", "(() => { const host = document.getElementById('__botream_pointer'); return [!!host?.querySelector('[data-part=cursor] svg'), [...host.querySelectorAll('[data-part=mark]')].map(n => n.textContent).join('|')].join(';'); })()"), P("output", "pointer")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#done"), P("output", "done")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#name"), P("property", "value"), P("output", "name")),
        ], engine: engine);

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message);
        // The indicator never takes the click or the typing.
        Assert.Equal("clicked", context.GetVariable("done"));
        Assert.Equal("Ali", context.GetVariable("name"));
        // Frame, label and ripple of the last action only (the click's were replaced).
        Assert.Equal("true;|Type|", context.GetVariable("pointer"));
    }

    [Fact]
    public async Task Reads_states_lists_and_positions_appends_text_and_selects_by_index()
    {
        var page = Path.Combine(_folder, "states.html");
        File.WriteAllText(page, """
            <html><body style="margin:0">
              <input id="note" value="Order" style="position:absolute;left:40px;top:20px;width:100px;height:30px;box-sizing:border-box" />
              <select id="city"><option value="ist">Istanbul</option><option value="izm">Izmir</option><option value="ank">Ankara</option></select>
              <input id="agree" type="checkbox" checked />
              <button id="off" disabled>Off</button>
              <div id="hidden" style="display:none">x</div>
            </body></html>
            """);
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("action", "appendtext"), P("dompath", "#note"), P("value", " 42")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#note"), P("property", "value"), P("output", "note")),
            Cmd("capture", P("action", "selectindex"), P("dompath", "#city"), P("index", "3")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#city"), P("property", "selectedtext"), P("output", "selected")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#city"), P("property", "selectedindex"), P("output", "selectedIndex")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#city"), P("property", "itemcount"), P("output", "count")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#agree"), P("property", "checked"), P("output", "agree")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#off"), P("property", "enabled"), P("output", "enabled")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#hidden"), P("property", "visible"), P("output", "visible")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#note"), P("property", "x"), P("output", "x")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#note"), P("property", "width"), P("output", "width")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message);
        Assert.Equal("Order 42", context.GetVariable("note"));
        Assert.Equal(("Ankara", "3", "3"), ((string?)context.GetVariable("selected"), (string?)context.GetVariable("selectedIndex"), (string?)context.GetVariable("count")));
        Assert.Equal(("true", "false", "false"), ((string?)context.GetVariable("agree"), (string?)context.GetVariable("enabled"), (string?)context.GetVariable("visible")));
        Assert.Equal(("40", "100"), ((string?)context.GetVariable("x"), (string?)context.GetVariable("width")));
    }

    [Fact]
    public async Task Turns_the_wheel_over_the_page_and_over_a_scrolling_panel()
    {
        var page = Path.Combine(_folder, "wheel.html");
        File.WriteAllText(page, """
            <html><body style="margin:0">
              <div id="panel" style="height:150px;overflow:auto;border:1px solid #ccc"><div style="height:2000px">Rows</div></div>
              <div style="height:5000px">Long page</div>
            </body></html>
            """);
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Cmd("browser", P("action", "scroll"), P("amount", "-3")),
            Cmd("browser", P("action", "executejs"), P("script", "String(Math.round(window.scrollY))"), P("output", "down")),
            Cmd("browser", P("action", "scroll"), P("amount", "1")),
            Cmd("browser", P("action", "executejs"), P("script", "String(Math.round(window.scrollY))"), P("output", "back")),
            // The pointer goes over the panel (the page scrolls back to show it), then the wheel scrolls the panel only.
            Cmd("capture", P("action", "scroll"), P("dompath", "#panel"), P("amount", "-2")),
            Cmd("browser", P("action", "executejs"), P("script", "String(document.getElementById('panel').scrollTop)"), P("output", "panel")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message);
        // One notch is 100 pixels: three down, then one back up; two down in the panel.
        var down = int.Parse((string)context.GetVariable("down")!);
        Assert.InRange(down, 280, 320);
        Assert.InRange(int.Parse((string)context.GetVariable("back")!), down - 120, down - 80);
        Assert.Equal("200", context.GetVariable("panel"));
    }

    [Fact]
    public async Task Sends_keys_and_shortcuts_to_an_element()
    {
        var page = Path.Combine(_folder, "keys.html");
        File.WriteAllText(page, """
            <html><body>
              <input id="first" value="old" /><input id="second" />
              <div id="log" tabindex="0" onkeydown="this.textContent += event.key + ';'"></div>
            </body></html>
            """);
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            // Select all replaces the old text; Tab moves on and the rest goes to the next field.
            Cmd("capture", P("action", "sendkeys"), P("dompath", "#first"), P("keys", "[CTRL+A]Ali[[1][TAB]Veli")),
            Cmd("capture", P("action", "sendkeys"), P("dompath", "#log"), P("keys", "[DOWN][ESC][F2]")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#first"), P("property", "value"), P("output", "first")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#second"), P("property", "value"), P("output", "second")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#log"), P("output", "log")),
            Cmd("capture", P("action", "sendkeys"), P("dompath", "#first"), P("keys", "[CTRL+NOPE]")),
        ], engine: WebEngine());

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Contains("[CTRL+NOPE]", result.Error!.Message);
        Assert.Equal("Ali[1]", context.GetVariable("first"));
        Assert.Equal("Veli", context.GetVariable("second"));
        Assert.Equal("ArrowDown;Escape;F2;", context.GetVariable("log"));
    }

    [Fact]
    public async Task Element_conditions_check_what_the_page_shows_and_wait_when_asked()
    {
        var page = Path.Combine(_folder, "conditions.html");
        File.WriteAllText(page, """
            <html><body>
              <button id="save">Save</button>
              <div id="error" style="display:none">Wrong</div>
              <div id="spinner">Loading</div>
              <script>
                setTimeout(() => {
                  document.getElementById('spinner').remove();
                  const late = document.createElement('div');
                  late.id = 'late';
                  late.textContent = 'Done';
                  document.body.appendChild(late);
                }, 400);
              </script>
            </body></html>
            """);
        CommandNode Set(string name, string value) => Cmd("set", P("name", name), P("type", "string"), P("value", value));
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Block("if", [P("type", "elementexists"), P("dompath", "#save")], [Set("save", "shown")]),
            // In the page but hidden: not shown, so the elseif holds.
            Block("if", [P("type", "elementexists"), P("dompath", "#error")], [Set("error", "shown")],
                Clause("elseif", [P("type", "elementnotexists"), P("dompath", "#error")], Set("error", "hidden"))),
            // Missing is an answer, not an error.
            Block("if", [P("type", "elementexists"), P("dompath", "//div[@id='nothing']")], [Set("nothing", "shown")], Clause("else", [], Set("nothing", "missing"))),
            // A fallback locator that is shown counts (the page changed since the capture).
            Block("if", [P("type", "elementexists"), P("dompath", "#saveOld"), P("fallback", "#save")], [Set("fallback", "shown")]),
            // Waiting: the spinner goes and the result comes within --timeout.
            Block("if", [P("type", "elementnotexists"), P("dompath", "#spinner"), P("timeout", "5")], [Set("spinner", "gone")]),
            Block("if", [P("type", "elementexists"), P("dompath", "#late"), P("timeout", "5")], [Set("late", "shown")]),
            Block("if", [P("type", "elementexists"), P("dompath", "#never"), P("timeout", "0.3")], [Set("never", "shown")], Clause("else", [], Set("never", "timed out"))),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message);
        Assert.Equal("shown", context.GetVariable("save"));
        Assert.Equal("hidden", context.GetVariable("error"));
        Assert.Equal("missing", context.GetVariable("nothing"));
        Assert.Equal("shown", context.GetVariable("fallback"));
        Assert.Equal("gone", context.GetVariable("spinner"));
        Assert.Equal("shown", context.GetVariable("late"));
        Assert.Equal("timed out", context.GetVariable("never"));
    }

    [Fact]
    public async Task Fills_a_form_reads_results_and_navigates()
    {
        var screenshot = Path.Combine(_folder, "shot.png");
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(_page1).AbsoluteUri), P("headless", "true"), P("output", "session")),
            Cmd("browser", P("action", "gettitle"), P("output", "title")),
            Cmd("capture", P("action", "type"), P("dompath", "//input[@id='name']"), P("value", "Ali")),
            Cmd("capture", P("action", "select"), P("dompath", "#country"), P("value", "Turkey")),
            Cmd("capture", P("action", "check"), P("dompath", "#agree")),
            Cmd("capture", P("action", "click"), P("dompath", "#submit")),
            Cmd("wait", P("type", "element"), P("dompath", "#result"), P("timeout", "5")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#result"), P("output", "result")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#name"), P("property", "value"), P("output", "typed")),
            Cmd("capture", P("action", "exists"), P("dompath", ".missing"), P("output", "missing")),
            Cmd("browser", P("action", "executejs"), P("script", "document.querySelectorAll('li').length"), P("output", "items")),
            Cmd("capture", P("action", "click"), P("dompath", "#next")),
            Cmd("wait", P("type", "url"), P("value", "*page2.html"), P("timeout", "5")),
            Cmd("browser", P("action", "gettitle"), P("output", "title2")),
            Cmd("browser", P("action", "screenshot"), P("screenshot", screenshot)),
            Cmd("browser", P("action", "close")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message);
        Assert.Equal("browser", ((Dictionary<string, object?>)context.GetVariable("session")!)["Kind"]);
        Assert.Equal("Order form", context.GetVariable("title"));
        Assert.Equal("Ali|TR|true", context.GetVariable("result"));
        Assert.Equal("Ali", context.GetVariable("typed"));
        Assert.Equal(false, context.GetVariable("missing"));
        Assert.Equal("3", context.GetVariable("items"));
        Assert.Equal("Second", context.GetVariable("title2"));
        Assert.True(new FileInfo(screenshot).Length > 0);
    }

    [Fact]
    public async Task The_explorer_numbers_elements_acts_on_them_and_returns_recorded_steps()
    {
        var options = new WebAutomationOptions { ShowActions = false };
        await using var explorer = new WebExplorer(options);
        // A visible browser (the explorer is for people to watch); closed with the explorer.
        var started = JsonNode.Parse(await explorer.StartAsync(new Uri(_page1).AbsoluteUri, screenshot: false, default))!;
        Assert.Equal("open", (string?)started["step"]!["action"]);
        var elements = started["snapshot"]!["elements"]!.AsArray();
        var name = elements.First(element => (string?)element!["tag"] == "input" && (string?)element!["type"] is null)!;
        var submit = elements.First(element => (string?)element!["text"] == "Send")!;
        Assert.Equal("Order form", (string?)started["snapshot"]!["title"]);

        var typed = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"type","element":{{(int)name["n"]!}},"text":"Ada"}""", default))!;
        Assert.Null(typed["error"]);
        Assert.Equal(("settext", "Ada"), ((string?)typed["step"]!["action"], (string?)typed["step"]!["value"]));
        var properties = typed["step"]!["element"]!["properties"]!.AsArray();
        Assert.Contains(properties, property => (string?)property!["name"] == "id" && (string?)property!["value"] == "name" && (bool)property!["use"]!);

        // Numbers change with every snapshot: the button is looked up again.
        var button = typed["snapshot"]!["elements"]!.AsArray().First(element => (string?)element!["text"] == "Send")!;
        var recordedOnly = JsonNode.Parse(await explorer.ActAsync($$"""{"type":"click","element":{{(int)button["n"]!}},"perform":false}""", default))!;
        Assert.Equal("click", (string?)recordedOnly["step"]!["action"]);
        Assert.DoesNotContain("result", recordedOnly["snapshot"]!["text"]!.ToString());

        var missing = JsonNode.Parse(await explorer.ActAsync("""{"type":"click","element":999}""", default))!;
        Assert.Contains("not on the page", (string?)missing["error"]);
        Assert.NotNull(submit);
    }

    [Fact]
    public async Task Self_healing_clicks_the_most_similar_element_when_the_recorded_one_changed()
    {
        var page = Path.Combine(_folder, "healing.html");
        // The button was recorded as id "btnSave", "Save order"; the site renamed it since.
        File.WriteAllText(page, """
            <html><head><title>Healing</title></head><body>
              <button id="btnCancel" class="btn">Cancel</button>
              <button id="btnSaveOrder" class="btn btn-primary" onclick="document.getElementById('saved').textContent='yes'">Save order</button>
              <a href="#">Save order</a>
              <div id="saved"></div>
            </body></html>
            """);
        const string captured = """{"match":{"tag":"button","id":"btnSave"},"other":{"text":"Save order","class":"btn btn-primary","path":"/html/body/button[2]"}}""";
        var healed = new List<HealingEntry>();
        var health = new List<ElementHealthEntry>();
        var log = new CollectingSink();
        var context = new Context.TaskExecutionContext(log) { Healing = new HealingOptions(HealingMode.Auto, 0.8), HealingSink = new ListHealingSink(healed), ElementHealth = new ListHealthSink(health) };
        var result = await WebEngine().RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("action", "click"), P("dompath", "#btnSave"), P("timeout", "1"), P("properties", captured)),
            Cmd("capture", P("action", "gettext"), P("dompath", "#saved"), P("output", "saved")),
            // Found by its id, but the checked XPath no longer finds it (its class changed): drift.
            Cmd("capture", P("action", "hover"), P("dompath", "#btnCancel"), P("properties", """{"match":{"tag":"button","id":"btnCancel","xpath":"//button[@class='btn btn-light']"},"other":{"text":"Cancel"}}""")),
            // The checked XPath still finds it; an unchecked class change does not count.
            Cmd("capture", P("action", "hover"), P("dompath", "#btnCancel"), P("properties", """{"match":{"tag":"button","xpath":"//button[@id='btnCancel']"},"other":{"class":"btn btn-light"}}""")),
        ], context, CancellationToken.None);

        Assert.Null(result.Error);
        Assert.Equal("yes", context.GetVariable("saved"));
        var entry = Assert.Single(healed);
        Assert.Equal(("web", "#btnSave", "/html/body/button[2]"), (entry.Kind, entry.Original, entry.Healed));
        Assert.Equal("btnSaveOrder", entry.Properties["id"]);
        Assert.Equal([ElementOutcome.Healed, ElementOutcome.Found, ElementOutcome.Found], health.Select(item => item.Outcome));
        Assert.Equal(3.0 / 7, health[1].Score!.Value, 3); // id 3 of 3 + XPath 4: the XPath counts most
        Assert.Equal(1, health[2].Score);

        // At 95 % the renamed button is not similar enough: the step fails and says how close it came.
        var strict = new Context.TaskExecutionContext(new CollectingSink()) { Healing = new HealingOptions(HealingMode.Auto, 0.95) };
        var failed = await WebEngine().RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("action", "click"), P("dompath", "#btnSave"), P("timeout", "1"), P("properties", captured)),
        ], strict, CancellationToken.None);
        Assert.Matches(@"Self-healing: the most similar element, button ""Save order"", is \d+ % similar; 95 % is needed", failed.Error!.Message);
    }

    private sealed class ListHealingSink(List<HealingEntry> entries) : IHealingSink
    {
        public void Write(HealingEntry entry) => entries.Add(entry);
    }

    private sealed class ListHealthSink(List<ElementHealthEntry> entries) : IElementHealthSink
    {
        public void Write(ElementHealthEntry entry) => entries.Add(entry);
    }

    [Fact]
    public async Task Anchors_pick_the_field_next_to_a_label_and_fallbacks_find_renamed_elements()
    {
        var page = Path.Combine(_folder, "form.html");
        File.WriteAllText(page, """
            <html><head><title>Anchors</title></head><body>
              <table>
                <tr><td><label>Customer</label></td><td><input class="f" /></td></tr>
                <tr><td><label>Amount</label></td><td><input class="f" /></td></tr>
                <tr><td><label>Note</label></td><td><input class="f" /></td></tr>
              </table>
              <div><span>Total</span></div>
              <div><button data-testid="save-btn" onclick="document.getElementById('saved').textContent='yes'">Save</button></div>
              <div id="saved"></div>
            </body></html>
            """);
        var (result, context, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("action", "settext"), P("dompath", "input.f"), P("value", "42"), P("anchor", "//label[.=\"Amount\"]"), P("anchorposition", "right")),
            Cmd("capture", P("action", "settext"), P("dompath", "//input"), P("value", "last"), P("anchor", "//span[.=\"Total\"]"), P("anchorposition", "above")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "(//input)[2]"), P("property", "value"), P("output", "amount")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "(//input)[3]"), P("property", "value"), P("output", "note")),
            // The id the task was recorded with is gone; the fallbacks (as the server derives them from the properties) still find the button.
            Cmd("capture", P("action", "click"), P("dompath", "#btnSave"), P("timeout", "1"), P("fallback", "//button[@name=\"nope\"] || //button[@data-testid=\"save-btn\"]")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#saved"), P("output", "saved")),
            Cmd("capture", P("action", "exists"), P("dompath", "#btnSave"), P("fallback", "//button[@data-testid=\"save-btn\"]"), P("output", "exists")),
            Cmd("capture", P("action", "click"), P("dompath", "#btnSave"), P("timeout", "1"), P("fallback", "#alsoMissing")),
        ], engine: WebEngine());

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Contains("#btnSave", result.Error!.Message); // the last click: no fallback exists either
        Assert.Equal("42", context.GetVariable("amount"));
        Assert.Equal("last", context.GetVariable("note"));
        Assert.Equal("yes", context.GetVariable("saved"));
        Assert.Equal(true, context.GetVariable("exists"));
        Assert.Contains(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Not found: web element '#btnSave'. Using the fallback web element '//button[@data-testid=\"save-btn\"]'"));

        var (noSide, _, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(page).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("action", "click"), P("dompath", "button"), P("anchor", "//span[.=\"Total\"]"), P("anchorposition", "above"), P("timeout", "2")),
        ], engine: WebEngine());
        Assert.Contains("is above the anchor", noSide.Error!.Message);
    }

    /// <summary>A page with an iframe, upload controls, a download link, dialogs and a link that opens a tab.</summary>
    private string CreateToolsPage()
    {
        File.WriteAllText(Path.Combine(_folder, "inner.html"), "<html><body><input id='inside' /><iframe id='deep' src='page2.html'></iframe></body></html>");
        var page = Path.Combine(_folder, "tools.html");
        File.WriteAllText(page, """
            <html><head><title>Tools</title></head><body>
              <iframe id="frame" src="inner.html"></iframe>
              <input id="file" type="file" multiple onchange="document.getElementById('picked').textContent = [...this.files].map(f => f.name).join(',')" />
              <button id="choose" onclick="document.getElementById('file').click()">Choose…</button>
              <div id="picked"></div>
              <a id="download" href="data:text/plain,report content" download="monthly-report.txt">Download</a>
              <button id="ask" onclick="document.getElementById('answer').textContent = confirm('Delete the order?') + '|' + prompt('Why?')">Ask</button>
              <div id="answer"></div>
              <a id="popup" href="page2.html" target="_blank">Open in a new tab</a>
            </body></html>
            """);
        return new Uri(page).AbsoluteUri;
    }

    [Fact]
    public async Task Works_inside_iframes_and_uploads_and_downloads_files()
    {
        var tools = CreateToolsPage();
        var first = Path.Combine(_folder, "a.txt");
        var second = Path.Combine(_folder, "b.txt");
        File.WriteAllText(first, "a");
        File.WriteAllText(second, "b");
        var downloads = Directory.CreateDirectory(Path.Combine(_folder, "downloads")).FullName;
        var (result, context, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", tools), P("headless", "true")),
            Cmd("capture", P("action", "type"), P("frame", "#frame"), P("dompath", "#inside"), P("value", "in the frame")),
            Cmd("capture", P("action", "getproperty"), P("frame", "#frame"), P("dompath", "#inside"), P("property", "value"), P("output", "framed")),
            Cmd("capture", P("action", "gettext"), P("frame", "#frame >> #deep"), P("dompath", "h1"), P("output", "nested")),
            Cmd("capture", P("action", "exists"), P("dompath", "#inside"), P("output", "outside")),
            Cmd("capture", P("action", "upload"), P("dompath", "#file"), P("file", $"{first}, {second}")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#picked"), P("output", "picked")),
            Cmd("capture", P("action", "upload"), P("dompath", "#choose"), P("file", second)),
            Cmd("capture", P("action", "gettext"), P("dompath", "#picked"), P("output", "pickedByDialog")),
            Cmd("capture", P("action", "download"), P("dompath", "#download"), P("path", downloads), P("output", "byName")),
            Cmd("capture", P("action", "download"), P("dompath", "#download"), P("path", Path.Combine(downloads, "sub", "mine.txt")), P("output", "byPath")),
            Cmd("browser", P("action", "close")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("in the frame", context.GetVariable("framed"));
        Assert.Equal("Page two", context.GetVariable("nested"));
        Assert.Equal(false, context.GetVariable("outside")); // without --frame the page itself is searched
        Assert.Equal("a.txt,b.txt", context.GetVariable("picked"));
        Assert.Equal("b.txt", context.GetVariable("pickedByDialog"));
        Assert.Equal(Path.Combine(downloads, "monthly-report.txt"), context.GetVariable("byName"));
        Assert.Equal("report content", File.ReadAllText((string)context.GetVariable("byName")!));
        Assert.Equal("report content", File.ReadAllText((string)context.GetVariable("byPath")!));
    }

    [Fact]
    public async Task Switches_tabs_answers_dialogs_and_manages_cookies()
    {
        var tools = CreateToolsPage();
        var (result, context, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", tools), P("headless", "true"), P("output", "page")),
            // Dialogs are dismissed unless the task says otherwise.
            Cmd("capture", P("action", "click"), P("dompath", "#ask")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#answer"), P("output", "dismissed")),
            Cmd("browser", P("action", "ondialog"), P("accept", "true"), P("text", "duplicate")),
            Cmd("capture", P("action", "click"), P("dompath", "#ask")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#answer"), P("output", "accepted")),
            Cmd("browser", P("action", "getlastdialog"), P("output", "lastDialog")),
            // A link opens a second tab; the browser variable follows the tab the task switches to.
            Cmd("capture", P("action", "click"), P("dompath", "#popup")),
            Cmd("browser", P("action", "switchtab"), P("title", "Second"), P("timeout", "10")),
            Cmd("capture", P("browser", "$page$"), P("action", "gettext"), P("dompath", "h1"), P("output", "inSecondTab")),
            Cmd("browser", P("action", "gettabs"), P("output", "tabs")),
            Cmd("browser", P("action", "newtab"), P("url", new Uri(_page1).AbsoluteUri)),
            Cmd("browser", P("action", "gettitle"), P("output", "newTabTitle")),
            Cmd("browser", P("action", "closetab")),
            Cmd("browser", P("action", "switchtab"), P("url", "*tools.html")),
            Cmd("browser", P("action", "gettitle"), P("output", "backTitle")),
            Cmd("browser", P("action", "setcookie"), P("name", "session"), P("value", "abc"), P("domain", "example.com")),
            Cmd("browser", P("action", "getcookies"), P("output", "cookies")),
            Cmd("browser", P("action", "clearcookies")),
            Cmd("browser", P("action", "getcookies"), P("output", "noCookies")),
            Cmd("browser", P("action", "close")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("false|null", context.GetVariable("dismissed"));
        Assert.Equal("true|duplicate", context.GetVariable("accepted"));
        Assert.Equal("Why?", context.GetVariable("lastDialog"));
        Assert.Equal("Page two", context.GetVariable("inSecondTab"));
        var tabs = ((List<object?>)context.GetVariable("tabs")!).Cast<Dictionary<string, object?>>().ToList();
        Assert.Equal(["Tools", "Second"], tabs.Select(tab => tab["Title"]));
        Assert.Equal([false, true], tabs.Select(tab => tab["IsCurrent"]));
        Assert.Equal("Order form", context.GetVariable("newTabTitle"));
        Assert.Equal("Tools", context.GetVariable("backTitle"));
        var cookie = (Dictionary<string, object?>)Assert.Single((List<object?>)context.GetVariable("cookies")!)!;
        Assert.Equal(("session", "abc", "example.com"), (cookie["Name"], cookie["Value"], cookie["Domain"]));
        Assert.Empty((List<object?>)context.GetVariable("noCookies")!);
    }

    [Theory]
    [InlineData("switchtab", "No tab of this browser has the title 'Invoices'")]
    [InlineData("noswitch", "needs --title or --url")]
    [InlineData("closetab", "last tab")]
    [InlineData("upload", "File not found")]
    public async Task Tab_and_file_problems_are_plain_errors(string kind, string expected)
    {
        var command = kind switch
        {
            "switchtab" => Cmd("browser", P("action", "switchtab"), P("title", "Invoices"), P("timeout", "1")),
            "noswitch" => Cmd("browser", P("action", "switchtab")),
            "closetab" => Cmd("browser", P("action", "closetab")),
            _ => Cmd("capture", P("action", "upload"), P("dompath", "#file"), P("file", Path.Combine(_folder, "nope.txt"))),
        };
        var (result, _, _) = await RunAsync(
            [Cmd("browser", P("action", "open"), P("url", CreateToolsPage()), P("headless", "true")), command], engine: WebEngine());
        Assert.Contains(expected, result.Error!.Message);
    }

    [Fact]
    public async Task Missing_elements_time_out_and_can_be_retried()
    {
        var (result, _, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(_page1).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("action", "click"), P("dompath", "#does-not-exist"), P("timeout", "1"), P("retry", "1"), P("retryinterval", "0")),
        ], engine: WebEngine());

        Assert.Equal(ExecutionStatus.Failed, result.Status);
        Assert.Equal("capture", result.Error!.CommandType);
        Assert.Contains("Timeout", result.Error.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Single(log.Messages(ExecutionLogLevel.Warning), message => message.StartsWith("Attempt 1 of 2 failed"));
    }

    [Theory]
    [InlineData("ChromeHTML", BrowserKind.Chrome)]
    [InlineData("MSEdgeHTM", BrowserKind.Edge)]
    [InlineData("FirefoxURL-308046B0AF4A39CB", BrowserKind.Firefox)]
    [InlineData("OperaStable", null)]
    [InlineData(null, null)]
    public void Maps_windows_default_browser(string? progId, BrowserKind? expected)
    {
        Assert.Equal(expected, DefaultBrowser.FromProgId(progId));
    }

    [Theory]
    [InlineData("default")]
    [InlineData("edge")]
    [InlineData("chrome")]
    public async Task Opens_the_requested_browser(string browser)
    {
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("browser", browser), P("url", new Uri(_page2).AbsoluteUri), P("headless", "true")),
            Cmd("browser", P("action", "gettitle"), P("output", "title")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message);
        Assert.Equal("Second", context.GetVariable("title"));
    }

    /// <summary>
    /// Firefox needs Playwright's own build (downloaded on first use, ~80 MB), so this only runs
    /// when BOTREAM_TEST_FIREFOX=1.
    /// </summary>
    [Fact]
    public async Task Opens_firefox_when_enabled()
    {
        if (Environment.GetEnvironmentVariable("BOTREAM_TEST_FIREFOX") != "1") return;
        var (result, context, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("browser", "firefox"), P("url", new Uri(_page2).AbsoluteUri), P("headless", "true")),
            Cmd("browser", P("action", "gettitle"), P("output", "title")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, result.Error?.Message);
        Assert.Equal("Second", context.GetVariable("title"));
    }

    [Fact]
    public async Task Rejects_unknown_browsers()
    {
        var (result, _, _) = await RunAsync([Cmd("browser", P("action", "open"), P("browser", "netscape"))], engine: WebEngine());
        Assert.Contains("Unknown browser 'netscape'", result.Error!.Message);
    }

    [Fact]
    public async Task Commands_before_open_fail_clearly()
    {
        var (result, _, _) = await RunAsync([Cmd("capture", P("action", "click"), P("dompath", "#x"))], engine: WebEngine());
        Assert.Contains("No browser is open", result.Error!.Message);
    }

    [Fact]
    public async Task Browser_variables_target_separate_pages()
    {
        var form = new Uri(_page1).AbsoluteUri;
        var second = new Uri(_page2).AbsoluteUri;
        var (result, context, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", second), P("headless", "true"), P("output", "source")),
            Cmd("browser", P("action", "open"), P("url", form), P("headless", "true"), P("output", "target")),
            // Reads from the first page although the second one was opened last.
            Cmd("capture", P("browser", "$source$"), P("action", "gettext"), P("dompath", "h1"), P("output", "heading")),
            Cmd("capture", P("browser", "$target$"), P("action", "type"), P("dompath", "#name"), P("value", "$heading$")),
            Cmd("capture", P("browser", "$target$"), P("action", "getproperty"), P("dompath", "#name"), P("property", "value"), P("output", "typed")),
            Cmd("browser", P("browser", "$source$"), P("action", "gettitle"), P("output", "sourceTitle")),
            // Without --browser the page used last ($source$) is the target.
            Cmd("browser", P("action", "gettitle"), P("output", "lastTitle")),
            Cmd("wait", P("browser", "$target$"), P("type", "element"), P("dompath", "#submit"), P("timeout", "5")),
            Cmd("browser", P("browser", "$source$"), P("action", "close")),
            Cmd("browser", P("browser", "$target$"), P("action", "gettitle"), P("output", "targetTitle")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("Page two", context.GetVariable("heading"));
        Assert.Equal("Page two", context.GetVariable("typed"));
        Assert.Equal("Second", context.GetVariable("sourceTitle"));
        Assert.Equal("Second", context.GetVariable("lastTitle"));
        Assert.Equal("Order form", context.GetVariable("targetTitle"));
        // The browser actually opened (this machine's default), never the requested "default".
        Assert.Contains(((Dictionary<string, object?>)context.GetVariable("target")!)["Browser"], new object?[] { "chrome", "edge", "firefox" });
    }

    [Fact]
    public async Task Closed_or_wrong_browser_variables_fail_clearly()
    {
        var (closed, _, _) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("headless", "true"), P("output", "page")),
            Cmd("browser", P("browser", "$page$"), P("action", "close")),
            Cmd("browser", P("browser", "$page$"), P("action", "gettitle"), P("output", "title")),
        ], engine: WebEngine());
        Assert.Contains("This browser has been closed", closed.Error!.Message);

        var (wrong, _, _) = await RunAsync(
        [
            Cmd("set", P("name", "text"), P("value", "hello")),
            Cmd("capture", P("browser", "$text$"), P("action", "click"), P("dompath", "#x")),
        ], engine: WebEngine());
        Assert.Contains("--browser must be a page from browser --action:open --output: $text$ holds the text 'hello'", wrong.Error!.Message);
        Assert.Contains("a set --type:browser alone holds no page", wrong.Error.Message);
    }

    [Fact]
    public async Task Window_variables_pick_the_page_by_title()
    {
        var (result, context, log) = await RunAsync(
        [
            // Window titles as the window list shows them, with the browser name at the end.
            Cmd("set", P("name", "window1"), P("type", "window"), P("title", "Second - Google Chrome")),
            Cmd("set", P("name", "window2"), P("type", "window"), P("title", "Order*")),
            Cmd("browser", P("action", "open"), P("url", new Uri(_page2).AbsoluteUri), P("headless", "true")),
            Cmd("browser", P("action", "open"), P("url", new Uri(_page1).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("window", "$window1$"), P("action", "gettext"), P("dompath", "h1"), P("output", "heading")),
            Cmd("capture", P("window", "$window2$"), P("action", "type"), P("dompath", "#name"), P("value", "$heading$")),
            Cmd("capture", P("action", "getproperty"), P("dompath", "#name"), P("property", "value"), P("output", "typed")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("Page two", context.GetVariable("heading"));
        Assert.Equal("Page two", context.GetVariable("typed"));

        var (missing, _, _) = await RunAsync(
        [
            Cmd("set", P("name", "window1"), P("type", "window"), P("title", "Invoices*")),
            Cmd("browser", P("action", "open"), P("url", new Uri(_page2).AbsoluteUri), P("headless", "true")),
            Cmd("capture", P("window", "$window1$"), P("action", "click"), P("dompath", "h1"), P("timeout", "1")),
        ], engine: WebEngine());
        Assert.Contains("No open browser page has the title 'Invoices*'", missing.Error!.Message);
    }

    /// <summary>Opens a visible browser window, so it runs with the desktop tests (BOTREAM_TEST_DESKTOP=1).</summary>
    [Fact]
    public async Task Visible_browsers_stay_open_after_the_run_until_the_task_closes_them()
    {
        if (Environment.GetEnvironmentVariable("BOTREAM_TEST_DESKTOP") != "1") return;
        var profiles = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Botream", "browser-profiles");
        var before = RunningProfiles(profiles);
        try
        {
            var (kept, _, keptLog) = await RunAsync(
            [
                Cmd("browser", P("action", "open"), P("browser", "edge"), P("url", new Uri(_page1).AbsoluteUri), P("output", "page")),
                Cmd("capture", P("action", "type"), P("dompath", "#name"), P("value", "stays")),
            ], engine: WebEngine());
            Assert.True(kept.Status == ExecutionStatus.Completed, string.Join("\n", keptLog.Messages()));
            await Task.Delay(1000);
            var afterFirstRun = RunningProfiles(profiles).Except(before).ToList();
            Assert.Single(afterFirstRun);

            var (closed, _, closedLog) = await RunAsync(
            [
                Cmd("browser", P("action", "open"), P("browser", "edge"), P("output", "page")),
                Cmd("browser", P("browser", "$page$"), P("action", "close")),
            ], engine: WebEngine());
            Assert.True(closed.Status == ExecutionStatus.Completed, string.Join("\n", closedLog.Messages()));
            await Task.Delay(3000);
            // The browser closed by the task is gone; the first one is still open.
            Assert.Equal(afterFirstRun, RunningProfiles(profiles).Except(before));
        }
        finally
        {
            foreach (var profile in RunningProfiles(profiles).Except(before)) await CloseBrowserAsync(profile);
        }
    }

    /// <summary>
    /// Tabs, dialogs and downloads in a visible window, which the agent attaches to differently
    /// than to a headless browser (BOTREAM_TEST_DESKTOP=1).
    /// </summary>
    [Fact]
    public async Task Visible_browsers_download_switch_tabs_and_answer_dialogs()
    {
        if (Environment.GetEnvironmentVariable("BOTREAM_TEST_DESKTOP") != "1") return;
        var downloads = Directory.CreateDirectory(Path.Combine(_folder, "visible-downloads")).FullName;
        var (result, context, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("browser", "edge"), P("url", CreateToolsPage()), P("output", "page")),
            Cmd("browser", P("action", "ondialog"), P("accept", "true"), P("text", "visible")),
            Cmd("capture", P("action", "click"), P("dompath", "#ask")),
            Cmd("capture", P("action", "gettext"), P("dompath", "#answer"), P("output", "accepted")),
            Cmd("capture", P("action", "download"), P("dompath", "#download"), P("path", downloads), P("output", "file")),
            Cmd("capture", P("action", "click"), P("dompath", "#popup")),
            Cmd("browser", P("action", "switchtab"), P("title", "Second"), P("timeout", "10")),
            Cmd("capture", P("action", "gettext"), P("dompath", "h1"), P("output", "inSecondTab")),
            Cmd("browser", P("action", "newtab"), P("url", new Uri(_page1).AbsoluteUri)),
            Cmd("browser", P("action", "gettitle"), P("output", "newTabTitle")),
            Cmd("browser", P("action", "closetab")),
            Cmd("browser", P("browser", "$page$"), P("action", "close")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        Assert.Equal("true|visible", context.GetVariable("accepted"));
        Assert.Equal("report content", File.ReadAllText((string)context.GetVariable("file")!));
        Assert.Equal("Page two", context.GetVariable("inSecondTab"));
        Assert.Equal("Order form", context.GetVariable("newTabTitle"));
    }

    /// <summary>A product list page of the extraction tests; the last page's Next link is disabled.</summary>
    private string ShopPage(int page, bool last)
    {
        var next = last ? """<a class="next disabled" aria-disabled="true">Next</a>""" : $"""<a class="next" href="shop{page + 1}.html">Next</a>""";
        var path = Path.Combine(_folder, $"shop{page}.html");
        File.WriteAllText(path, $"""
            <html><head><title>Shop page {page}</title></head><body>
              <div id="results"><ul>
                <li><div class="card"><h3>Product {page}A</h3><span class="price">{page}0.00</span><a href="item-{page}a.html">Details</a></div></li>
                <li><div class="card"><h3>  Product
                  {page}B </h3><a href="item-{page}b.html">Details</a></div></li>
              </ul></div>
              {next}
            </body></html>
            """);
        return path;
    }

    private const string ShopColumns = """[{"name":"Title","path":"./h3","read":"text"},{"name":"Price","path":"span.price","read":"text"},{"name":"Link","path":".//a","read":"href"}]""";

    [Fact]
    public async Task Extracts_repeating_items_page_after_page_until_the_next_link_is_disabled()
    {
        var first = ShopPage(1, last: false);
        ShopPage(2, last: false);
        ShopPage(3, last: true);
        CommandNode Extract(string output, params (string Name, string Value)[] extra) =>
            Cmd("capture", [P("action", "extract"), P("dompath", "//div[@id='results']/ul/li/div"), P("columns", ShopColumns), P("next", "a.next"), P("output", output), .. extra]);
        var (result, context, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", new Uri(first).AbsoluteUri), P("headless", "true")),
            Extract("all"),
            Cmd("browser", P("action", "navigate"), P("url", new Uri(first).AbsoluteUri)),
            Extract("firstThree", P("maxrows", "3")),
            Cmd("browser", P("action", "navigate"), P("url", new Uri(first).AbsoluteUri)),
            Extract("twoPages", P("maxpages", "2")),
            Cmd("browser", P("action", "navigate"), P("url", new Uri(first).AbsoluteUri)),
            // Without --next only the page shown is read.
            Cmd("capture", P("action", "extract"), P("dompath", "div.card"), P("columns", """[{"name":"Title","path":"h3"}]"""), P("output", "onePage")),
            // No item at all: an empty table with the columns, not an error.
            Cmd("capture", P("action", "extract"), P("dompath", "div.missing"), P("columns", ShopColumns), P("timeout", "1"), P("output", "none")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        var all = Assert.IsType<Variables.DataTableValue>(context.GetVariable("all"));
        Assert.Equal(["Title", "Price", "Link"], all.Columns);
        Assert.Equal(6, all.Count);
        var rows = all.Cast<IDictionary<string, object?>>().ToList();
        Assert.Equal(["Product 1A", "Product 1B", "Product 2A", "Product 2B", "Product 3A", "Product 3B"], rows.Select(row => (string)row["Title"]!));
        Assert.Equal("10.00", rows[0]["Price"]);
        // A value an item does not have is empty.
        Assert.Equal(string.Empty, rows[1]["Price"]);
        Assert.Equal(new Uri(new Uri(first), "item-3b.html").AbsoluteUri, rows[5]["Link"]);
        Assert.Equal(3, Assert.IsType<Variables.DataTableValue>(context.GetVariable("firstThree")).Count);
        Assert.Equal(4, Assert.IsType<Variables.DataTableValue>(context.GetVariable("twoPages")).Count);
        var onePage = Assert.IsType<Variables.DataTableValue>(context.GetVariable("onePage"));
        Assert.Equal(["Title"], onePage.Columns);
        Assert.Equal(2, onePage.Count);
        var none = Assert.IsType<Variables.DataTableValue>(context.GetVariable("none"));
        Assert.Equal(["Title", "Price", "Link"], none.Columns);
        Assert.Empty(none);
        Assert.Contains(log.Messages(), message => message.Contains("Extracted 6 row(s) from 3 page(s)", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Extracts_lists_a_script_redraws_or_extends_and_stops_when_the_page_does_not_change()
    {
        var page = Path.Combine(_folder, "app.html");
        File.WriteAllText(page, """
            <html><body>
              <div id="list"></div>
              <button id="next">Next</button><button id="more">Load more</button><button id="stuck">Nothing</button>
              <script>
                const data = [['A1', 'A2'], ['B1', 'B2'], ['C1']];
                let page = 0;
                const row = (text) => { const div = document.createElement('div'); div.className = 'row'; div.innerHTML = '<b>' + text + '</b><img src="' + text + '.png">'; return div; };
                const show = (append) => {
                  const list = document.getElementById('list');
                  if (!append) list.innerHTML = '';
                  for (const text of data[page]) list.appendChild(row(text));
                  document.getElementById('next').disabled = page === data.length - 1;
                  if (page === data.length - 1) document.getElementById('more').remove();
                };
                document.getElementById('next').onclick = () => setTimeout(() => { page++; show(false); }, 300);
                document.getElementById('more').onclick = () => setTimeout(() => { page++; show(true); }, 300);
                show(false);
              </script>
            </body></html>
            """);
        const string columns = """[{"name":"Name","path":"./b"},{"name":"Picture","path":"./img","read":"src"}]""";
        var url = new Uri(page).AbsoluteUri;
        var (result, context, log) = await RunAsync(
        [
            Cmd("browser", P("action", "open"), P("url", url), P("headless", "true")),
            Cmd("capture", P("action", "extract"), P("dompath", "#list > div.row"), P("columns", columns), P("next", "#next"), P("output", "paged")),
            Cmd("browser", P("action", "navigate"), P("url", url)),
            Cmd("capture", P("action", "extract"), P("dompath", "#list > div.row"), P("columns", columns), P("next", "#more"), P("output", "loaded")),
            Cmd("browser", P("action", "navigate"), P("url", url)),
            Cmd("capture", P("action", "extract"), P("dompath", "#list > div.row"), P("columns", columns), P("next", "#stuck"), P("timeout", "2"), P("output", "stuck")),
        ], engine: WebEngine());

        Assert.True(result.Status == ExecutionStatus.Completed, string.Join("\n", log.Messages()));
        string Names(string variable) => string.Join(",", Assert.IsType<Variables.DataTableValue>(context.GetVariable(variable)).Cast<IDictionary<string, object?>>().Select(row => (string)row["Name"]!));
        Assert.Equal("A1,A2,B1,B2,C1", Names("paged"));
        // "Load more" keeps the earlier rows on the page: they are not read twice.
        Assert.Equal("A1,A2,B1,B2,C1", Names("loaded"));
        Assert.Equal("A1,A2", Names("stuck"));
        var first = (IDictionary<string, object?>)Assert.IsType<Variables.DataTableValue>(context.GetVariable("paged"))[0]!;
        Assert.Equal(new Uri(new Uri(url), "A1.png").AbsoluteUri, first["Picture"]);
        Assert.Contains(log.Messages(), message => message.Contains("did not change after clicking Next", StringComparison.Ordinal));
    }

    /// <summary>Botream browser profiles whose browser is running (it keeps the profile's lockfile open).</summary>
    private static List<string> RunningProfiles(string profiles)
    {
        if (!Directory.Exists(profiles)) return [];
        return Directory.EnumerateDirectories(profiles).Where(profile =>
        {
            var lockFile = Path.Combine(profile, "lockfile");
            if (!File.Exists(lockFile)) return false;
            try
            {
                using var stream = File.Open(lockFile, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
                return false;
            }
            catch (IOException)
            {
                return true;
            }
        }).ToList();
    }

    private static async Task CloseBrowserAsync(string profile)
    {
        var port = File.ReadLines(Path.Combine(profile, "DevToolsActivePort")).First();
        using var playwright = await Microsoft.Playwright.Playwright.CreateAsync();
        var browser = await playwright.Chromium.ConnectOverCDPAsync($"http://127.0.0.1:{port}");
        var session = await browser.NewBrowserCDPSessionAsync();
        await session.SendAsync("Browser.close");
    }

    [Theory]
    [InlineData("Orders - Google Chrome", "Orders", true)]
    [InlineData("*Orders* - Microsoft​ Edge", "My Orders", true)]
    [InlineData("Orders and 2 more pages - Work - Microsoft​ Edge", "Orders", true)]
    [InlineData("Orders - Shop - Google Chrome", "Orders - Shop", true)]
    [InlineData("Orders — Mozilla Firefox", "Orders", true)]
    [InlineData("Order?", "Orders", true)]
    [InlineData("Orders - Google Chrome", "Invoices", false)]
    public void Browser_window_titles_match_page_titles(string pattern, string pageTitle, bool matches) =>
        Assert.Equal(matches, BrowserTitle.Patterns(pattern).Any(regex => regex.IsMatch(pageTitle)));

    public void Dispose() => Directory.Delete(_folder, recursive: true);
}
