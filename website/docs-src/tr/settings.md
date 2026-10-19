# Ayarlar

Platform genelindeki yapılandırma tek bir sayfada, **Manage settings** izni gerektiren **Administration → Settings** sayfasında bulunur (Directory (LDAP) ayarlarını yalnızca Admin rolünün üyeleri değiştirebilir); değişiklikler kaydettiğiniz anda uygulanır.

## Ayarlar sayfasıyla çalışma {#working-with-the-settings-page}

- Ayarlar kartlar hâlinde gruplanmıştır: Directory (LDAP), Agents, Executions, Self-healing, Notifications, Mail (SMTP), AI, Performance ve Audit. Her ayar ne yaptığını ve değiştirildikten sonra kimin ne zaman değiştirdiğini gösterir.
- Bölümler kapalı başlar: açmak veya kapatmak için bölümün başlığına tıklayın. Değişiklik içeren kapalı bir bölüm, kaç değişikliğin kaydedilmediğini gösterir.
- İhtiyacınız olan kadar ayarı düzenleyin, ardından **Save changes**'e (veya **Discard**'a) tıklayın. **Unsaved** olarak işaretlenen ayarlar henüz kaydedilmemiştir. Her kayıt, nelerin değiştiğiyle birlikte [denetim kaydına](monitoring.html) işlenir.
- Hiç değiştirmediğiniz bir ayar, aşağıdaki başvuruda gösterilen varsayılan değerini kullanır. Robotlar ve sunucu ayarları her ihtiyaç duyduklarında okur; bu nedenle yeniden başlatılması gereken bir şey yoktur.

### Gizli değerler {#secrets}

SMTP parolası, yapay zekâ API anahtarı ve dizin arama hesabının parolası şifrelenmiş olarak (AES-256-GCM) saklanır; bir daha asla gösterilmez ve API tarafından döndürülmez. Alan, bir değerin kayıtlı olduğunu gösterir; yazmak onu değiştirir, **Clear** onu kaldırır, boş bırakmak ise korur. Denetim kaydında değiştirilen bir gizli değer "(changed)" olarak görünür. Kayıtlı bir gizli değerin gönderildiği yeri (SMTP sunucusu veya kullanıcı adı, arama hesabı, yapay zekâ adresi) değiştirmek, gizli değerin yeniden girilmesini gerektirir.

### Görevler için Mail (SMTP) {#mail-smtp-for-tasks}

Mail (SMTP) ayarları görevlerin e-postalarını da gönderir: `--smtp` olmadan `mail --action:send` iletiyi sunucuya verir; böylece bir görevin yalnızca `--to`, `--subject` ve `--body` vermesi yeterlidir. Bu e-postalar, **Tasks may send from any address** açık değilse **Sender address** adresinden gelir (`--from` yanıt adresi olur). Bkz. [mail](cmd:mail).

### Sayfadaki eylemler {#actions-on-the-page}

- **Send test email** (Mail (SMTP)): kaydedilmiş posta ayarlarıyla, girdiğiniz bir adrese mesaj gönderir. Önce değişikliklerinizi kaydedin.
- **Test sign-in** (Directory (LDAP)): kayıtlı ayarlarla bir dizin hesabını dener ve gruplarını ve alacağı rolleri gösterir (dizin grupları her rolde **Administration → Roles** altında belirlenir). Bkz. [Dizin ile oturum açma](users-roles.html#directory-sign-in).
- **Clean up now** (Executions): birkaç saatte bir çalışan bir sonraki otomatik temizliği beklemek yerine saklama süresi ayarlarını hemen uygular.

### FTE ve işgücü maliyeti {#performance-settings}

Performance ayarları bir tam zamanlı çalışanın (FTE) ve bir çalışma saatinin neye karşılık geldiğini belirler: Performans raporu, robotların devraldığı insan işini FTE'ye ve saatlik maliyet girilmişse tasarruf edilen işgücü maliyetine çevirir. Bkz. [FTE ve maliyet](performance.html#fte-and-cost).

> **İpucu:** Kendi kendini onarma görev bazında da ayarlanabilir: görevin ayrıntılarını açın ve **Self-healing** altında seçim yapın. Kendi seçimi olmayan bir görev aşağıdaki ayarları izler. Bkz. [Öğeleri güvenilir şekilde bulma](finding-elements.html).

Aşağıdaki başvuru, sunucunun bildiği ayarlardan, sınırları ve varsayılan değerleriyle birlikte oluşturulur.
