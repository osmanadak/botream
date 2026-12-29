namespace Botream.Agent.UI.Localization;

/// <summary>
/// Turkish texts of the tray app, keyed by the English text (see <see cref="Loc"/>). Placeholders
/// (<c>{name}</c>, and <c>{0}</c> in XAML string formats) must appear unchanged in the translation.
/// Terms follow the web app and the Turkish documentation: Agent → Ajan, Task → Görev,
/// Run → Çalıştırma, Log → Günlük, registration token → kayıt belirteci.
/// </summary>
internal static class Turkish
{
    public static readonly IReadOnlyDictionary<string, string> Texts = new Dictionary<string, string>
    {
        // Tray icon and its menu
        ["Botream Agent"] = "Botream Ajanı",
        ["Open dashboard"] = "Panoyu aç",
        ["View logs"] = "Günlükleri görüntüle",
        ["Settings"] = "Ayarlar",
        ["Reconnect"] = "Yeniden bağlan",
        ["Exit"] = "Çıkış",
        ["Running {task}"] = "{task} çalışıyor",
        ["Connected"] = "Bağlı",
        ["Waiting for administrator approval"] = "Yönetici onayı bekleniyor",
        ["Reconnecting…"] = "Yeniden bağlanıyor…",
        ["Connecting…"] = "Bağlanıyor…",
        ["Disconnected, retrying"] = "Bağlantı kesildi, yeniden deneniyor",
        ["Refused: {reason}"] = "Reddedildi: {reason}",
        ["Not configured"] = "Yapılandırılmadı",
        ["Botream Agent is waiting for approval"] = "Botream Ajanı onay bekliyor",
        ["An administrator has to approve this agent under Administration → Agents before it runs tasks."] =
            "Bu ajanın görev çalıştırabilmesi için bir yöneticinin onu Yönetim → Ajanlar altında onaylaması gerekir.",
        ["Botream Agent cannot connect"] = "Botream Ajanı bağlanamıyor",

        // Advice and status texts of the connection (Botream.Agent.Hosting)
        ["Check the registration token in Settings."] = "Ayarlar'daki kayıt belirtecini kontrol edin.",
        ["Choose another agent name in Settings."] = "Ayarlar'da başka bir ajan adı seçin.",
        ["Ask an administrator to set AGENT_REGISTRATION_TOKEN on the server."] =
            "Bir yöneticiden sunucuda AGENT_REGISTRATION_TOKEN değerini ayarlamasını isteyin.",
        ["Ask a Botream administrator to allow this agent (Administration → Agents)."] =
            "Bir Botream yöneticisinden bu ajana izin vermesini isteyin (Yönetim → Ajanlar).",
        ["Enter the server URL, agent name and registration token in Settings"] =
            "Ayarlar'da sunucu adresini, ajan adını ve kayıt belirtecini girin",

        // Dashboard
        ["Overview"] = "Genel bakış",
        ["Waiting for approval"] = "Onay bekleniyor",
        ["Reconnecting… (attempt {attempt})"] = "Yeniden bağlanıyor… ({attempt}. deneme)",
        ["Disconnected"] = "Bağlantı kesildi",
        ["Disconnected · retrying {when}"] = "Bağlantı kesildi · {when} yeniden denenecek",
        ["Refused by the server"] = "Sunucu tarafından reddedildi",
        ["Ready to run tasks from {server}"] = "{server} sunucusundan gelen görevleri çalıştırmaya hazır",
        ["Connected to {server}, but an administrator has to approve this agent (Administration → Agents in the web app) before it runs tasks."] =
            "{server} sunucusuna bağlanıldı, ancak bu ajanın görev çalıştırabilmesi için bir yöneticinin onu onaylaması gerekir (web uygulamasında Yönetim → Ajanlar).",
        ["Trying again {when}."] = "{when} yeniden denenecek.",
        ["now"] = "şimdi",
        ["in {seconds} s"] = "{seconds} sn içinde",
        ["{seconds} s"] = "{seconds} sn",
        ["{minutes} min {seconds} s"] = "{minutes} dk {seconds} sn",
        ["CURRENT TASK"] = "GEÇERLİ GÖREV",
        ["Idle — waiting for tasks"] = "Boşta — görev bekleniyor",
        ["Running for {0}"] = "{0} süredir çalışıyor",
        ["Stop"] = "Durdur",
        ["THIS AGENT"] = "BU AJAN",
        ["Name"] = "Ad",
        ["Server"] = "Sunucu",
        ["Machine"] = "Makine",
        ["IP address"] = "IP adresi",
        ["Version"] = "Sürüm",
        ["RECENT RUNS"] = "SON ÇALIŞTIRMALAR",
        ["No tasks have run since the agent started."] = "Ajan başladığından beri hiç görev çalışmadı.",
        ["Logs"] = "Günlükler",
        ["Copy"] = "Kopyala",
        ["Clear"] = "Temizle",

        // Progress panel
        ["Starting…"] = "Başlatılıyor…",
        ["Running"] = "Çalışıyor",
        // The pause button of a paused run: continues it.
        ["Run"] = "Devam et",
        ["Pause"] = "Duraklat",
        ["Paused"] = "Duraklatıldı",
        ["Line {line} of {total}"] = "Satır {line} / {total}",
        ["{total} lines"] = "{total} satır",
        ["Completed"] = "Tamamlandı",
        ["Stopped"] = "Durduruldu",
        ["Failed"] = "Başarısız",
        ["All commands finished"] = "Tüm komutlar tamamlandı",
        ["The task was stopped"] = "Görev durduruldu",
        ["{minutes}:{seconds} min"] = "{minutes}:{seconds} dk",
        ["Hide (the task keeps running)"] = "Gizle (görev çalışmaya devam eder)",
        ["Stop task"] = "Görevi durdur",

        // Settings window
        ["Botream Agent Settings"] = "Botream Ajanı Ayarları",
        ["Connect this machine to your Botream server."] = "Bu makineyi Botream sunucunuza bağlayın.",
        ["Machine settings"] = "Makine ayarları",
        ["These settings apply to every user of this machine. It is set up as an unattended robot: Windows signs in automatically and the agent is always kept running."] =
            "Bu ayarlar bu makinenin tüm kullanıcıları için geçerlidir. Makine gözetimsiz bir robot olarak kurulmuştur: Windows otomatik olarak oturum açar ve ajan her zaman çalışır durumda tutulur.",
        ["These settings apply to every user of this machine. The Botream Agent service starts the agent when someone signs in."] =
            "Bu ayarlar bu makinenin tüm kullanıcıları için geçerlidir. Biri oturum açtığında ajanı Botream Agent hizmeti başlatır.",
        ["Server address"] = "Sunucu adresi",
        ["Agent name"] = "Ajan adı",
        ["e.g. FINANCE-PC-01"] = "ör. FINANCE-PC-01",
        ["Shown in the web app when choosing where a task runs."] = "Web uygulamasında bir görevin nerede çalışacağı seçilirken gösterilir.",
        ["Registration token"] = "Kayıt belirteci",
        ["Saved (leave empty to keep it)"] = "Kaydedildi (korumak için boş bırakın)",
        ["Paste the server's AGENT_REGISTRATION_TOKEN"] = "Sunucunun AGENT_REGISTRATION_TOKEN değerini yapıştırın",
        ["Ask your administrator. It is stored encrypted on this machine."] = "Yöneticinize sorun. Bu makinede şifrelenmiş olarak saklanır.",
        ["Ask your administrator. It is stored encrypted for your Windows account."] = "Yöneticinize sorun. Windows hesabınız için şifrelenmiş olarak saklanır.",
        ["Start Botream Agent when I sign in to Windows"] = "Windows'ta oturum açtığımda Botream Ajanı'nı başlat",
        ["Language"] = "Dil",
        ["Automatic (Windows language)"] = "Otomatik (Windows dili)",
        ["The tray app shows the new language after it restarts: choose Exit in its menu and start Botream Agent again."] =
            "Tepsi uygulaması yeni dili yeniden başladıktan sonra gösterir: menüsünden Çıkış'ı seçin ve Botream Agent'ı yeniden başlatın.",
        ["The language could not be saved: {reason}"] = "Dil kaydedilemedi: {reason}",
        ["Check the settings"] = "Ayarları kontrol edin",
        ["Enter the server address, e.g. {example}"] = "Sunucu adresini girin, ör. {example}",
        ["Enter an agent name (at most 100 characters)"] = "Bir ajan adı girin (en fazla 100 karakter)",
        ["Enter the registration token"] = "Kayıt belirtecini girin",
        ["Only an administrator can change this machine's settings."] = "Bu makinenin ayarlarını yalnızca bir yönetici değiştirebilir.",
        ["Cancel"] = "İptal",
        ["Save and connect"] = "Kaydet ve bağlan",
        ["Change as administrator"] = "Yönetici olarak değiştir",

        // Dialogs of the prompt and messagebox commands
        ["OK"] = "Tamam",
        ["Yes"] = "Evet",
        ["No"] = "Hayır",
        ["Browse…"] = "Gözat…",
        ["Enter a number."] = "Bir sayı girin.",
        ["Choose a file."] = "Bir dosya seçin.",
        ["Choose a folder."] = "Bir klasör seçin.",
        ["Closes in 1 second"] = "1 saniye içinde kapanır",
        ["Closes in {seconds} seconds"] = "{seconds} saniye içinde kapanır",

        // Element and area pickers, Browse dialogs
        ["Botream: click an element to capture it"] = "Botream: yakalamak için bir öğeye tıklayın",
        ["Botream: drag a rectangle around the area to watch"] = "Botream: izlenecek alanın çevresine bir dikdörtgen sürükleyin",
        ["Botream: click the point for the mouse action"] = "Botream: fare eylemi için noktaya tıklayın",
        ["Esc or right-click to cancel"] = "İptal için Esc veya sağ tık",
        ["Cancel the capture?"] = "Yakalama iptal edilsin mi?",
        ["Nothing has been captured yet. Are you sure you want to cancel the capture?"] = "Henüz hiçbir şey yakalanmadı. Yakalamayı iptal etmek istediğinizden emin misiniz?",
        ["Cancel capture"] = "Yakalamayı iptal et",
        ["Keep capturing"] = "Yakalamaya devam et",
        ["Choose a folder"] = "Bir klasör seçin",
        ["Choose a file"] = "Bir dosya seçin",
        ["Choose where to save the file"] = "Dosyanın kaydedileceği yeri seçin",
        ["All files"] = "Tüm dosyalar",

        // Desktop recorder
        ["Recording"] = "Kaydediliyor",
        ["1 step"] = "1 adım",
        ["{count} steps"] = "{count} adım",
        ["click and type in your programs"] = "programlarınızda tıklayın ve yazın",
        ["Password typed in {window} (not recorded)"] = "{window} penceresine parola yazıldı (kaydedilmedi)",
        ["Typed {keys} in {window}"] = "{window} penceresine yazıldı: {keys}",
        ["Double-clicked {element}"] = "Çift tıklandı: {element}",
        ["Right-clicked {element}"] = "Sağ tıklandı: {element}",
        ["Clicked {element}"] = "Tıklandı: {element}",
        ["Scrolled up {amount} in {window}"] = "{window} penceresinde {amount} yukarı kaydırıldı",
        ["Scrolled down {amount} in {window}"] = "{window} penceresinde {amount} aşağı kaydırıldı",
        ["Dragged in {window}"] = "{window} penceresinde sürüklendi",
        ["an element"] = "bir öğe",
    };
}
