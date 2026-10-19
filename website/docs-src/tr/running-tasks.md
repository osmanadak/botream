# Görevleri çalıştırma

Bir görevi düzenleyiciden başlatır, web uygulamasında ve ajanın ekranında canlı olarak takip edersiniz; her çalıştırmayı daha sonra **Executions** altında günlüğü, çıktıları ve başarısız olduysa nedenine ilişkin ayrıntılarla birlikte bulursunuz.

## Bir çalıştırma başlatma {#start-a-run}

Görevi düzenleyicide açın ve araç çubuğunda **Run**'a tıklayın. Görevin adını başlık olarak taşıyan **Run** iletişim kutusu açılır.

> **Not:** Ajanlar kaydedilmiş görevi çalıştırır. Kaydedilmemiş değişiklikleriniz varsa önce kaydedin (Ctrl+S): düzenleyici size *Save your changes first* ile hatırlatır.

### Düzenleyici neyi çalıştırır {#what-the-editor-runs}

Düzenleyici, gösterdiği şeyi çalıştırır:

- **local** çalışma alanınızda çalıştırma, yerel kopyanızı kullanır (iletişim kutusunun başlığı *(local copy)* ile biter). `runtask` ile çağrılan görevler de, varsa yerel kopyalarınızı, yoksa genel sürümlerini kullanır.
- **public** çalışma alanında çalıştırma, geçerli genel sürümü kullanır.

Çalıştırmalar hangisinin çalıştığını kaydeder: geçmişte *v3*, *Local copy of v3* veya *Local copy* (hiç gönderilmemiş bir görev için) görünür. Zamanlamalar ve tetikleyiciler her zaman genel sürümü çalıştırır. Bkz. [Sürümler ve çalışma alanları](versions.html).

### Ajanı seçme {#choose-the-agent}

**Agent** listesi şunları sunar:

- **Any available agent (N online)**: çalıştırma ilk boştaki, çevrimiçi ve onaylı robot ajana ya da size ait bir iş istasyonuna gider.
- Belirli bir ajan. Her ajan durumunu gösterir, iş istasyonu ajanları **Workstation** etiketi taşır; çevrimdışı, meşgul veya onaylanmamış (*Not approved*) ajanlar ve başkalarının iş istasyonları seçilemez. Bkz. [Bir ajanı elle kim kullanabilir](agents.html#who-may-use-an-agent-by-hand).

Hiçbir ajan çevrimiçi değilken **Run** devre dışıdır ve iletişim kutusu *No agent is online. Start the Botream Agent on a machine first.* der. Ajanların nasıl seçildiği için bkz. [Ajanlar](agents.html#how-a-run-picks-its-agent).

> **Not:** Ajan grupları [zamanlamalar](schedules.html) ve [tetikleyiciler](triggers.html) tarafından kullanılır. **Run** iletişim kutusundan başlatılan bir çalıştırma tek bir ajana veya herhangi bir uygun ajana gider.

Deneme süresi veya lisans dolduğunda iletişim kutusu bunu belirtir ve bir yönetici **Administration → Licenses** altında yeni bir lisans yükleyene kadar **Run** devre dışı kalır.

### Girdileri doldurma {#fill-in-the-inputs}

Görev girdiler bildiriyorsa (`input --name:... --type:...`), iletişim kutusu bunları türleriyle birlikte **INPUTS** altında listeler. Varsayılan değerler doldurulmuştur; varsayılanı olmayan zorunlu girdiler girilmelidir. Boolean girdiler **Yes (true)** ve **No (false)** seçeneklerini sunar.

```botream
input --name:invoiceDate --type:datetime --required:true
input --name:maxInvoices --type:number --default:50 --required:false
```

Başlatmak için **Run**'a tıklayın.

### Çalışırken {#while-it-runs}

Düzenleyicinin üzerinde önce *Starting the task…* yazan küçük bir kart, ardından hangi görevin hangi ajanda çalıştığı geçen süreyle birlikte görünür:

- **Cancel** görevi ajanda durdurur.
- **Watch the live log** çalıştırma sayfasını açar.

Çalıştırma bittiğinde kart kapanır ve bir bildirim sonucu gösterir. Ajan makinesinde ilerleme penceresi geçerli komutu gösterir ve birinin çalıştırmayı duraklatmasına veya durdurmasına olanak tanır (bkz. [Ajanlar](agents.html#watching-a-run-on-the-machine)).

> **İpucu:** Daha sonraki bir komuttan başlamak için bir bloğun menüsündeki **Run from here**'ı, kesme noktalarında durmak için **Debug**'ı kullanın. Bkz. [Hata ayıklama](debugging.html).

## Çalıştırma geçmişi {#execution-history}

**Executions** her çalıştırmayı en yeniden başlayarak listeler ve canlı olarak güncellenir. Her satır şunları gösterir:

| Sütun | İçerik |
|--------|---------|
| **Task** | Görev adı, çalıştırma numarası ve sürüm (örneğin *#1042 · v3*) |
| **Status** | **Waiting**, **Running**, **Paused**, **Completed**, **Failed** veya **Stopped** |
| **Agent** | Nerede çalıştığı |
| **Started** | Ne zaman başladığı (tam zaman için üzerine gelin) |
| **Duration** | Ne kadar sürdüğü veya *running…* |
| **Started by** | Kullanıcı, zamanlama (saat simgesi) veya tetikleyici |
| **Error** | Başarısız bir çalıştırmanın hata mesajı |

Listeyi **Search tasks** (görev adı), durum listesi (**Any status**) ve ajan listesi (**Any agent**) ile filtreleyin. Çalıştırmayı açmak için bir satıra tıklayın.

**See all runs** yetkisine sahip kullanıcılar (varsayılan olarak Admin ve Developer) tüm çalıştırmaları görür; diğer herkes yalnızca kendi başlattığı çalıştırmaları görür.

## Çalıştırma sayfası {#the-execution-page}

Çalıştırma sayfası tek bir çalıştırmayı gösterir:

- Görev adı (**Edit tasks** yetkisine sahip kullanıcılar için göreve bir bağlantı), durum ve sürüm.
- **Agent**, **Started** (veya *Waiting for the agent*), **Duration** (çalışırken canlı) ve **Started by**.
- **Inputs**: çalıştırmanın aldığı değerler.
- **Outputs**: görev bittikten sonra görevin `output` değişkenlerinin değerleri.
- **Pause** / **Resume**: çalıştırma sürerken gösterilir. Duraklatılan bir çalıştırma bir sonraki komuttan önce bekler; durumu **Paused** olarak görünür, görev kendini duraklattıysa nedeniyle birlikte.
- **Stop**: çalıştırma sürerken gösterilir; çalıştırmayı ajanda durdurur. Çalıştırma **Stopped** olarak sona erer.

## Görevin içinden durdurma ve duraklatma {#stop-and-pause-from-the-task}

`runtask`'ın yanındaki üç komut, bir görevin çalıştırmaları durdurmasını veya duraklatmasını sağlar:

```botream
if --condition:"$orders.Count$ = 0"
    stoptask --message:"No orders today"
endif
pausetask --message:"Check the invoice in the ERP, then press Run" --timeout:600
stoptask --name:"Finance/Import" --output:stopped
pausetask --name:Export
resumetask --name:Export
```

| Komut | Ne yapar |
|---|---|
| `stoptask` | Çalıştırmayı burada **başarıyla** bitirir: sonraki komutlar çalışmaz, `finally` bölümleri yine çalışır ve çıktılar döndürülür. `catch` bunu görmez. `--scope:task` yalnızca içinde bulunduğu görevi bitirir; böylece `runtask` ile çağrılan bir görev çağırana döner. |
| `pausetask` | Çalıştırma, biri devam ettirene kadar bekler: ajan makinesindeki ilerleme penceresinde **Run**, web uygulamasında çalıştırmanın sayfasında **Resume** veya `resumetask`. `--message` beklerken gösterilir; `--timeout` (saniye) süre dolunca kendiliğinden devam etmesini sağlar. |
| `stoptask --name`, `pausetask --name` | Başka bir görevin (adıyla veya birden fazla klasörde bu adda görev varsa klasör yoluyla) her ajandaki tüm çalıştırmalarını durdurur veya duraklatır. Komutu veren çalıştırmaya dokunulmaz. `--output` kaç çalıştırmaya ulaşıldığını alır. |
| `resumetask --name` | Başka bir görevin duraklatılmış çalıştırmalarını devam ettirir. |

Başka bir görevin çalıştırmalarını durdurmak, duraklatmak ve devam ettirmek, web uygulamasındaki **Pause** ve **Resume** gibi [denetim kaydına](monitoring.html#audit-log) yazılır.

## Çalışma süresi sınırı ve uzun çalıştırmalar {#run-time-limit}

Takılan bir robot (yanıt bekleyen bir iletişim kutusu, hiç yüklenmeyen bir sayfa) başka türlü ajanını bütün gece meşgul ederdi. İki önlem bunu yakalar:

- **Çalışma süresi sınırı:** görev listesinde **Edit details**'i seçin; **Task details** içinde, **Run time limit** altında **Stop a run after** değerini girin (dakika, en fazla 7 gün). Sunucu her 30 saniyede bir denetler: bu süreden sonra hâlâ devam eden çalıştırma durdurulur ve *Stopped: the run went past the task's maximum run time of n minutes* mesajıyla **başarısız** olur. Hata e-postası (Settings → Notifications) ve AI hata analizi diğer başarısız çalıştırmalarda olduğu gibi uygulanır; durdurma [denetim kaydına](monitoring.html#audit-log) `EXECUTION_TIMEOUT` olarak yazılır. Boş bırakmak sınır olmadığı anlamına gelir. Hata ayıklama çalıştırmaları hiçbir zaman durdurulmaz.
- **Her zamankinden uzun:** [Ayarlar](settings.html) → Notifications içindeki **Email when a run takes longer than usual** (varsayılan 3 ×), bir çalıştırma görevinin son 30 gündeki ortalama çalışma süresinin bu kadar katını geçtiği hâlde devam ediyorsa **Email when a run fails** adreslerine bir kez e-posta gönderir. Görevin en az 3 tamamlanmış çalıştırması gerekir; 2 dakikadan kısa çalıştırmalar ve editörden başlatılanlar sayılmaz. Çalıştırma devam eder: takıldıysa sayfasından durdurun. 0 e-postayı kapatır.

### Canlı günlük {#live-log}

Görev çalışırken günlük akış hâlinde gelir. Her satır zamanı, düzeyi (**DBG**, **INF**, **WRN**, **ERR**), görevdeki satır numarasını (komutu görmek için üzerine gelin) ve mesajı gösterir.

- Düzeye göre filtreleyin: **All**, **Info +** (bilgi, uyarılar ve hatalar), **Warnings**, **Errors** veya **Debug**.
- **Search in log** yalnızca eşleşen satırları tutar.
- **Follow** en yeni satırı görünür tutar. Yukarı kaydırmak bunu duraklatır; sona geri dönmek için **Follow**'a (veya bitmiş bir çalıştırma için **Latest**'e) tıklayın.

Günlük, yüz binlerce satırlık çok uzun çalıştırmaları da kaldırır.

> **Not:** Bir [kasadan](vaults.html) okunan parolalar günlük satırlarında, hata mesajlarında ve çıktılarda `***` ile değiştirilir. Hata ayıklama satırları yalnızca [Ayarlar](settings.html) bölümünde **Keep debug log lines** açıkken tutulur.

## Hata ayrıntıları {#failure-details}

Hiçbir `catch` tarafından işlenmeyen bir hata bir çalıştırmayı sonlandırdığında, ajan o anda gördüklerini kaydeder. Çalıştırma sayfası şunları gösterir:

- **Line** numarası ve başarısız olan **command** ile birlikte hata mesajı.
- Hata türü: **Business rule** (görev tarafından `throw` ile fırlatılır: verileri veya süreci düzeltin, yeniden deneme işe yaramaz) veya **System error** (uygulama, ağ veya makine başarısız oldu: yeniden deneme işe yarayabilir). Bkz. [Hata yönetimi](error-handling.html).
- **Screen when the task failed**: ajanın tüm ekranının (tüm monitörler) bir görüntüsü. Tam boyutta görmek için üzerine tıklayın.
- **Variables at the failure**: görevin değişkenleri, ağaç biçiminde. Gizli değerler maskelenir, uzun değerler kısaltılır.

Bir `runtask` çağrısı içinde ayrıntılar, hatanın oluştuğu çağrılan göreve aittir.

### Yapay zekâ ile hata analizi {#ai-failure-analysis}

Başarısız bir çalıştırmada **AI failure analysis** ne olduğunu, olası nedeni ve nasıl düzeltileceğini açıklayabilir. **Analyze with AI**'a tıklayın; yanıt çalıştırmayla birlikte saklanır ve **Analyze again** bir kez daha sorar. Model hatayı, başarısız olan komutu, son günlük satırlarını ve değişkenleri, parolalar hariç tutularak alır; ekran görüntüsünü ise yalnızca bir yönetici izin verdiğinde alır. Bkz. [Yapay zekâ özellikleri](ai.html).

> **Uyarı:** Yapay zekâ yanılabilir. Analize göre harekete geçmeden önce onu kontrol edin.

## Gösterge paneline genel bakış {#dashboard-overview}

**Dashboard**, oturum açtıktan sonraki ilk sayfadır ve canlı olarak güncellenir. Sağ üstten dönemi seçin: **7 days**, **14 days** veya **30 days**.

| Kart | Ne gösterir |
|------|---------------|
| **Running now** | Devam eden çalıştırmalar ve kaç tanesinin bir ajan beklediği |
| **Last 24 hours** | Son bir gündeki çalıştırmalar; tamamlanan ve başarısız olanlar |
| **Success rate** | Dönem içinde biten çalıştırmalardan tamamlananların oranı |
| **Average run time** | Tamamlanan çalıştırmaların ortalama süresi |
| **Agents online** | Tüm ajanlar içinden çevrimiçi olanlar ve bir sonraki zamanlamanın ne zaman çalışacağı |
| **Runs per day** | Günlük tamamlanan, başarısız olan ve durdurulan çalıştırmalar |
| **Agents** | Her ajan canlı olarak: boşta, çevrimdışı (son görülme zamanıyla) veya çalıştırdığı görev, çalıştırmaya bağlantılı |
| **Trend** | Günlük başarı oranı ve ortalama süre |
| **Recent runs** | En son çalıştırmalar; **View all** Executions'ı açar |
| **Most failures** | Dönem içinde en sık başarısız olan görevler |
| **Selector health** | Yakalanan öğelerin son çalıştırmalarda nasıl davrandığı (aşağıya bakın) |

### Selector health kartı {#selector-health-card}

Kart, son çalıştırmalardaki öğe komutlarına ne olduğunu sayar:

- **Steps healed**: kendi kendini onarmanın benzer bir öğe kullandığı adımlar.
- **Saved by fallbacks**: bir yedek konumlayıcının bulduğu adımlar.
- **Failures prevented**: yalnızca bir öğe onarıldığı veya bir yedek konumlayıcı tarafından bulunduğu için tamamlanan çalıştırmalar.
- **Drifting**: öğesi yakalamadan bu yana değişmiş seçiciler. Bozulmadan önce onları yeniden yakalayın.
- **Broken**: öğesi en son çalıştırmalarında bulunamayan seçiciler.
- **Healthy**: öğesini yakalandığı gibi bulan öğe komutları.

**Edit tasks** yetkisine sahip kullanıcılar, tam **Selector health** sayfası için **View report**'a tıklayabilir. Bkz. [Öğeleri güvenilir şekilde bulma](finding-elements.html).

**User** rolündeki kullanıcılar gösterge paneli rakamları yerine bir karşılama sayfası görür; bkz. [Kullanıcılar ve roller](users-roles.html).
