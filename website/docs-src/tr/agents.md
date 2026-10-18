# Ajanlar

Ajan, görevlerinizi çalıştıran bir Windows makinesidir: Botream Agent bu makineyi Botream Server'a bağlar, bir çalıştırmanın komutlarını alır ve günlüğü ile sonucu geri bildirir.

## Bir ajan nasıl çalışır {#how-an-agent-works}

Her makinenin tek bir ajan kimliği vardır. Botream Agent iki bölümden oluşur:

| Bölüm | Ne yapar |
|------|--------------|
| **Windows service** (`BotreamAgent`) | Windows ile birlikte başlar ve tepsi uygulamasını denetler: uygulamayı oturum açmış kullanıcının oturumunda başlatır, çöktükten sonra yeniden başlatır ve daha yeni bir sürüm sunulduğunda ajanı günceller. |
| **Tray app** | Görevleri çalıştırır. Masaüstü otomasyonu gerçek bir kullanıcı oturumu gerektirdiğinden komutlar Windows hizmetinde değil, tepsi uygulamasında yürütülür. Ayrıca gösterge panelini, ilerleme penceresini ve ayarları gösterir. |

Bir iş istasyonunda tepsi uygulamasından çıktığınızda, uygulama bir sonraki oturum açılışına kadar kapalı kalır. Gözetimsiz bir robot makinesinde ise Windows hizmeti uygulamayı her zaman yeniden başlatır ve Windows, kurulum sırasında seçilen robot hesabıyla otomatik olarak oturum açar.

Ajan her 30 saniyede bir sinyal (heartbeat) gönderir. Bağlantı koparsa kendiliğinden yeniden bağlanır; başarısız her denemeden sonra biraz daha uzun bekler (en fazla bir dakika).

Bir ajan kurmak için [Ajanı kurma](install-agent.html) sayfasına bakın.

## Tepsi uygulaması {#the-tray-app}

Bildirim alanındaki Botream simgesi bağlantı durumunu gösterir:

| Simge rengi | Anlamı |
|------------|---------|
| Yeşil | Sunucuya bağlı |
| Kehribar | Bağlanıyor veya yönetici onayı bekleniyor |
| Kırmızı | Bağlantı yok; ajan denemeye devam ediyor |
| Gri | Henüz yapılandırılmamış |

Menüsünü açmak için simgeye sağ tıklayın. İlk satır geçerli durumu gösterir (örneğin **Connected**, **Running** *görev adı*, **Waiting for administrator approval** veya **Refused:** *neden*). Altında şunlar bulunur:

- **Open dashboard**: ajanın gösterge paneli penceresini açar (simgeye sol tıklamak da aynı işi yapar).
- **View logs**: gösterge panelini **Logs** sekmesinde açar.
- **Settings**: sunucu adresi, ajan adı ve kayıt belirteci.
- **Reconnect**: sunucuya hemen yeniden bağlanır.
- **Exit**: tepsi uygulamasını kapatır.

Ajan onay beklediğinde veya sunucu onu reddettiğinde (örneğin reddedildiği ya da devre dışı bırakıldığı için veya belirteç yanlış olduğunda), Windows nedeniyle birlikte bir kez bildirim gösterir.

### Gösterge paneli penceresi {#dashboard-window}

**Overview** sekmesi şunları gösterir:

- **Reconnect** ve **Settings** düğmeleriyle birlikte bağlantı durumu.
- **CURRENT TASK**: şu anda çalışan görev ve ne kadar süredir çalıştığı, bir **Stop** düğmesiyle birlikte. Hiçbir şey çalışmıyorsa *Idle — waiting for tasks* yazar.
- **THIS AGENT**: ad, sunucu, makine, IP adresi, Windows sürümü ve ajan sürümü.
- **RECENT RUNS**: ajan başladığından beri yapılan çalıştırmalar; sonuçları, zamanları ve süreleriyle birlikte. Hatasını görmek için başarısız bir çalıştırmanın üzerine gelin.

### Ajan etkinlik günlüğü {#agent-activity-log}

Gösterge panelinin **Logs** sekmesi, ajanın başladığından beri yaptıklarını listeler: bağlantılar, çalıştırmalar ve bunların günlük satırları. Günlüğü panoya kopyalamak için (örneğin desteğe göndermek üzere) **Copy**'yi, listeyi boşaltmak için **Clear**'ı kullanın.

> **İpucu:** Her çalıştırmanın tam günlüğü sunucuda da saklanır. Web uygulamasında **Executions** bölümünden açın; bkz. [Görevleri çalıştırma](running-tasks.html).

### Ajan ayarları {#agent-settings}

**Settings** penceresinde üç alan vardır:

- **Server address**: Botream Server'ın adresi, örneğin `http://rpa-server:3000`.
- **Agent name**: web uygulamasında bir görevin nerede çalışacağını seçerken gösterilir. Her makinenin kendine ait bir adı olmalıdır.
- **Registration token**: **Administration → Agents → Install an agent → Show token** bölümündeki paylaşılan gizli anahtar.

**Save and connect**'e tıklayın. Ajanın Windows hizmeti olarak kurulduğu bir makinede bunlar makine ayarlarıdır: düzenlemek için **Change as administrator**'a tıklayın. Çalışan tepsi uygulaması değişikliği yeniden başlatma gerektirmeden algılar.

Alanların altındaki **Language** (Türkçe arayüzde **Dil**), tepsi uygulamasının dilini belirler (menüsü, pencereleri, ilerleme paneli, iletişim kutuları ve kayıt çubuğu): **Automatic (Windows language)** (**Otomatik (Windows dili)**) Türkçe bir Windows'ta Türkçe, diğerlerinde İngilizce gösterir; isterseniz **English** veya **Türkçe** seçin. Bu seçim oturum açmış Windows kullanıcısına aittir; bu nedenle makine ayarlarının kullanıldığı bir makinede de her kullanıcı kendi dilini değiştirebilir. Seçim hemen kaydedilir ve tepsi uygulaması bir sonraki başlatılışında kullanılır: tepsi menüsünden **Exit** (**Çıkış**) öğesini seçin ve **Botream Agent**'ı yeniden başlatın. Günlük satırları ve sunucunun bildirdiği nedenler İngilizce kalır.

## Bir çalıştırmayı makinede izleme {#watching-a-run-on-the-machine}

Ajanın ekranına bakan herkes bir çalıştırmayı takip edebilir:

- **İlerleme penceresi**: sağ altta, odağı hiçbir zaman almayan küçük bir pencere. Durumu, görev adını, geçen süreyi, geçerli komutu ve bulunulan satırı (örneğin *Line 12 of 40*) bir ilerleme çubuğuyla gösterir. Pencereyi başlığından sürükleyebilirsiniz; kapatma düğmesi, görev çalışmaya devam ederken pencereyi gizler.
- **Öndeki pencere**: her öğe eyleminden önce, eylemin yapıldığı pencere — sayfanın sekmesi seçili tarayıcı ya da masaüstü programı — öne gelir (simge durumundaysa geri getirilir). Arka planda (headless) çalışan tarayıcıların penceresi yoktur.
- **Web eylemleri**: her öğe eyleminden (tıklama, yazma, seçme…) önce bir işaretçi öğeye gider ve eylemin adıyla etiketlenmiş turuncu bir çerçeve (örneğin *Click* veya *Type*) öğeyi yaklaşık bir saniye boyunca işaretler.
- **Masaüstü eylemleri**: her öğe eyleminden önce fare işaretçisi öğeye gider ve turuncu bir çerçeve öğeyi kısa bir süre çevreler.

İlerleme penceresi çalıştırma biter bitmez kapanır. Sonuç, çalıştırmayı başlatan web uygulamasında ve tepsi uygulamasının son çalıştırmalar listesinde görünür.

### Duraklatma, sürdürme ve durdurma {#pause-resume-and-stop}

İlerleme penceresinde iki düğme vardır:

- **Pause**, çalıştırmayı bir sonraki komuttan önce bekletir. Çalışmakta olan komut (örneğin bir bekleme) önce tamamlanır. Ardından düğmede **Run** yazar: devam etmek için ona tıklayın.
- **Stop task** çalıştırmayı iptal eder. Çalıştırma **Stopped** olarak sona erer.

Duraklatma, makineye kısa bir süre ihtiyaç duyduğunuzda veya bir adımı yakından izlemek istediğinizde kullanışlıdır.

## Kayıt ve onay {#registration-and-approval}

Bir ajan, geçerli bir kayıt belirteciyle ilk kez bağlandığında kendini kaydeder. Bundan sonra ne olacağı **Require approval for new agents** ayarına bağlıdır (bkz. [Ayarlar](settings.html)):

- **On** (varsayılan): ajan **Waiting for approval** durumunda kaydedilir ve bir yönetici onaylayana kadar hiçbir şey çalıştırmaz. Tepsi uygulaması kehribar renkli bir simgeyle *Waiting for administrator approval* gösterir.
- **Off**: yeni ajan hemen görev çalıştırabilir. Bu durumda kayıt belirtecine sahip herkes çalıştırma alan bir makine ekleyebilir; bu yüzden çok sayıda ajanı bir kerede kurmuyorsanız ayarı açık bırakın. Ayarı daha önce kaydetmiş sunucular kendi değerlerini korur.

### Ajanları onaylama ve kullanımdan kaldırma {#approving-and-retiring-agents}

Yöneticiler ajanları **Administration → Agents** altında yönetir. Bir başlık kaç ajanın onay beklediğini bildirir ve **Agents** sekmesi bu sayıyı bir rozetle gösterir.

Tablo her ajanı makine adı ve IP adresi, **Status**, **Mode** (**Robot**, **Workstation** ya da bunu bildirmeyen ve robot sayılan eski bir ajan için **Unknown**), **Access**, **Groups**, **Version**, **Runs** (çalıştırma sayısı) ve **Last seen** ile listeler. Satırdaki **Approve** düğmesini veya eylemler menüsünü kullanın:

| Eylem | Etkisi |
|--------|--------|
| **Approve** | Ajan görev çalıştırabilir. |
| **Reject** | Ajanın bağlantısı hemen kesilir ve yeniden bağlanamaz. Çalıştırdığı görev başarısız olur. |
| **Deactivate** | Ajanın bağlantısı hemen kesilir ve artık görev çalıştırmaz. |
| **Activate** | Devre dışı bırakılmış bir ajan yeniden bağlanabilir ve görev çalıştırabilir. |

Her onay, reddetme, etkinleştirme ve devre dışı bırakma [denetim kaydına](monitoring.html#audit-log) işlenir.

### Bir ajanı elle kim kullanabilir {#who-may-use-an-agent-by-hand}

Bir **iş istasyonu** ajanındaki görev orada oturum açmış kişi olarak çalışır: onun masaüstünde, tarayıcısında ve dosyalarıyla. Bu yüzden her iş istasyonunun bir sahibi vardır:

- Sahibini işlemler menüsündeki **Set owner…** ile belirleyin; **Access** sütunu sahibi gösterir.
- Üzerinde yalnızca **sahibi** ve **Manage agents** iznine sahip kişiler elle görev çalıştırır (Run iletişim kutusu, hata ayıklama, buradan çalıştır) ve öğe, pencere, dosya ya da ekran alanı yakalar. **Any available agent** başka birinin iş istasyonunu asla seçmez.
- **Sahibi olmayan** bir iş istasyonu (**No owner** olarak gösterilir) sahibi belirlenene kadar yalnızca ajan yöneticileri içindir.

**Robot** ajanlarda yakalamayı **Manage agents** iznine sahip kişiler yapar; görev düzenleyenler ancak işlemler menüsünde **Allow capture by task editors** seçildikten sonra yakalama yapabilir (**Capture allowed** olarak gösterilir). Robotlarda elle görev çalıştırma bu şekilde sınırlanmaz. Değişiklikler denetim günlüğüne yazılır.

### Ajan kimliği {#agent-identity}

Ortak kayıt belirteci ve makine anahtarının (ikisi de ajan makinesinde saklanır) yanında, güncel her ajan kendini **kendi gizli anahtarıyla** kanıtlar. Sunucu bu anahtarı ajan ilk bağlandığında verir ve yalnızca özetini saklar. Ajanın belirteci ve makine anahtarıyla gelen ama gizli anahtarı olmayan bir bağlantı *This agent's identity does not match* iletisiyle reddedilir ve denetim günlüğüne yazılır; böylece kopyalanmış bir yapılandırma ajanın yerine geçemez.

- Gizli anahtarını aldıktan sonra ajan kayıt belirtecini artık saklamaz: onu yalnızca gizli anahtar kanıtlar ve ajan makinesinde bu anahtarı yalnızca SYSTEM ile yöneticiler okuyabilir (tepsi uygulaması onu Botream Agent hizmetinden alır).
- Bir ajanı yeniden kurduktan sonra (yeni kurulumun gizli anahtarı yoktur) ya da gerçek makine reddedildiğinde işlemler menüsündeki **Reset identity**'yi kullanın: ajanın bağlantısı kesilir, bir sonraki bağlantısına güvenilir ve yeni bir gizli anahtar alır. Belirteci zaten bırakmış bir ajan bu bağlantı için onu yeniden ister: ajanın ayarlarına (yönetici olarak) girin ya da `Botream.Agent.exe configure --token-stdin` komutunu çalıştırın.
- Gizli anahtar için fazla eski ajanlar **Version** sütununda **Unprotected identity** gösterir: onları güncelleyin.

> **Not:** Sunucu daha yeni bir ajan yükleyicisi sunduğunda **Version** sütununda **Update to** *sürüm* gösterilir. Kurulu ajanlar, [Ayarlar](settings.html) bölümünde **Update agents automatically** kapalı olmadığı sürece, hiçbir görev çalışmıyorken kendilerini günceller. Bkz. [Yükseltme ve yedekleme](upgrade-backup.html).

## Ajan durumları {#agent-statuses}

| Durum | Anlamı |
|--------|---------|
| **Idle** (Online) | Bağlı, onaylı ve bir göreve hazır. |
| **Running** *görev* (Busy) | Şu anda bir görev çalıştırıyor. |
| **Offline** | Bağlı değil. **Last seen** son sinyali gösterir. |
| **Waiting for approval** | Kayıtlı, ancak bir yönetici henüz onaylamadı. |
| **Rejected** | Bir yönetici tarafından reddedildi; bağlanamaz. |
| **Deactivated** | Bir yönetici tarafından kullanımdan kaldırıldı; etkinleştirilene kadar hiçbir şey çalıştırmaz. |

[Gösterge paneli](monitoring.html#dashboard), her ajan için aynı canlı durumu, meşgul olduğu çalıştırmaya giden bir bağlantıyla birlikte gösterir.

## Ajan grupları {#agent-groups}

Bir grup, bir zamanlamanın (veya bir webhook ya da iş kuyruğu [tetikleyicisinin](triggers.html)) birkaç ajandan hangisi boştaysa onda çalışmasını sağlar. **Administration → Agents → Groups**'u açın ve **New group**'a tıklayın:

- **Name**, örneğin *Finance robots*.
- **Description**: bu ajanların ne için kullanıldığı.
- **Agents**: üyeler. Bir ajan birden fazla gruba ait olabilir.

Bir grubu hedefleyen zamanlama, grubun ilk boştaki, çevrimiçi ve onaylı üyesinde çalışır. Zamanlamalar hâlâ bir grubu kullanırken o grubu silemezsiniz; bir grubu silmek hiçbir zaman ajanlarını kaldırmaz. Bkz. [Zamanlamalar](schedules.html).

## Aynı anda tek çalıştırma {#one-run-at-a-time}

Bir ajan aynı anda tek bir çalıştırma yürütür. Meşgul bir ajanda başlatılan bir çalıştırma, *Agent 'FINANCE-PC-01' is already running a task* gibi bir mesajla reddedilir.

Bir ajan çalıştırma sırasında bağlantısını kaybederse, sunucu o çalıştırmayı **Failed** olarak işaretler. Ajanın bir [iş kuyruğundan](queues.html) aldığı iş öğeleri kuyruğa geri döner.

## Bir çalıştırma ajanını nasıl seçer {#how-a-run-picks-its-agent}

| Başlatıldığı yer | Nerede çalışır |
|--------------|---------------|
| **Run** iletişim kutusu, belirli bir ajan | Onaylı, çevrimiçi ve boştaysa ve başka birinin iş istasyonu değilse o ajanda; aksi takdirde çalıştırma reddedilir. |
| **Run** iletişim kutusu, **Any available agent** | İlk boştaki, çevrimiçi ve onaylı robot ajanda ya da size ait bir iş istasyonunda (ad sırasına göre). |
| Zamanlama veya tetikleyici, bir ajan | O ajanda; gözetimsiz bir robot ajan olmalıdır. |
| Zamanlama veya tetikleyici, bir grup | Grubun ilk boştaki, çevrimiçi ve onaylı robot üyesinde. |
| Zamanlama veya tetikleyici, **Any available agent** | İlk boştaki, çevrimiçi ve onaylı robot ajanda. |

Elle başlatılan çalıştırmalar kuyruğa alınmaz: uygun bir ajan boşta olmadığında elle başlatılan bir çalıştırma reddedilir (örneğin *All online agents are busy*). Zamanlanmış bir çalıştırma, zamanlaması [bir ajan beklemiyorsa](schedules.html#waiting-for-an-agent) **Skipped** olarak kaydedilip bir sonraki zamanında yeniden denenir; bir tetikleyici olayı ise [sunucuda bekler](triggers.html#when-the-agent-is-busy).
