using System.Windows;
using System.Windows.Input;
using System.Windows.Threading;
using Botream.Agent.Core.Interfaces;
using Botream.Agent.UI.Localization;
using Botream.Agent.UI.Services;
using Wpf.Ui.Controls;

namespace Botream.Agent.UI.Views;

/// <summary>
/// The <c>messagebox</c> dialog: always on top, Enter picks the first (primary) button, Esc or
/// closing picks the "safe" answer (cancel, else no, else ok). With an auto-close time it counts
/// down ("Closes in 5 s") and answers <c>timeout</c> when it reaches zero.
/// </summary>
public partial class MessagePromptWindow : Window
{
    private readonly string _dismissChoice;
    private DispatcherTimer? _countdown;

    public MessagePromptWindow(string title, string message, MessageButtons buttons, TimeSpan? autoClose = null)
        : this(title, message, ChoicesOf(buttons), DismissChoiceOf(ChoicesOf(buttons)), autoClose)
    {
    }

    /// <param name="title">The window title and heading.</param>
    /// <param name="message">The text of the dialog.</param>
    /// <param name="choices">The buttons, the first one primary (Enter).</param>
    /// <param name="dismissChoice">The answer for Esc or closing the window.</param>
    /// <param name="autoClose">Answers <c>timeout</c> after this long.</param>
    public MessagePromptWindow(string title, string message, (string Label, string Choice)[] choices, string dismissChoice, TimeSpan? autoClose = null)
    {
        InitializeComponent();
        Title = title;
        TitleText.Text = title;
        MessageText.Text = message;
        Icon = StatusIcons.WindowIcon;
        _dismissChoice = dismissChoice;

        for (var i = 0; i < choices.Length; i++)
        {
            var (label, choice) = choices[i];
            var button = new Wpf.Ui.Controls.Button
            {
                Content = label,
                MinWidth = 88,
                Margin = new Thickness(i == 0 ? 0 : 8, 0, 0, 0),
                Appearance = i == 0 ? ControlAppearance.Primary : ControlAppearance.Secondary,
                IsDefault = i == 0,
            };
            button.Click += (_, _) => Choose(choice);
            ButtonsPanel.Children.Add(button);
        }

        Header.MouseLeftButtonDown += (_, e) =>
        {
            if (e.ButtonState == MouseButtonState.Pressed) DragMove();
        };
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key != Key.Escape) return;
            e.Handled = true;
            Choose(_dismissChoice);
        };
        Closed += (_, _) =>
        {
            _countdown?.Stop();
            Chosen?.Invoke(Choice ?? _dismissChoice);
        };
        if (autoClose is { } delay) StartCountdown(delay);
    }

    private static (string Label, string Choice)[] ChoicesOf(MessageButtons buttons) => buttons switch
    {
        MessageButtons.YesNo => [(Loc.T("Yes"), "yes"), (Loc.T("No"), "no")],
        MessageButtons.OkCancel => [(Loc.T("OK"), "ok"), (Loc.T("Cancel"), "cancel")],
        MessageButtons.YesNoCancel => [(Loc.T("Yes"), "yes"), (Loc.T("No"), "no"), (Loc.T("Cancel"), "cancel")],
        _ => [(Loc.T("OK"), "ok")],
    };

    private static string DismissChoiceOf((string Label, string Choice)[] choices) =>
        choices.Select(c => c.Choice).FirstOrDefault(c => c == "cancel")
            ?? choices.Select(c => c.Choice).FirstOrDefault(c => c == "no")
            ?? "ok";

    private void StartCountdown(TimeSpan delay)
    {
        var closesAt = DateTime.UtcNow + delay;
        CountdownText.Visibility = Visibility.Visible;
        void Tick()
        {
            var left = (int)Math.Ceiling((closesAt - DateTime.UtcNow).TotalSeconds);
            if (left <= 0)
            {
                Choose("timeout");
                return;
            }
            CountdownText.Text = left == 1 ? Loc.T("Closes in 1 second") : Loc.T("Closes in {seconds} seconds", ("seconds", left));
        }
        Tick();
        _countdown = new DispatcherTimer(TimeSpan.FromMilliseconds(250), DispatcherPriority.Normal, (_, _) => Tick(), Dispatcher);
        _countdown.Start();
    }

    /// <summary>Raised once, when the window closes, with the chosen answer.</summary>
    public event Action<string>? Chosen;

    public string? Choice { get; private set; }

    private void Choose(string choice)
    {
        Choice = choice;
        Close();
    }
}
