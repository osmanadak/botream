# Ajanları kurun

Botream Agent, görevleri bir Windows makinesinde çalıştıran robottur; görev çalıştıran veya üzerinde görev oluşturduğunuz her makineye tek bir MSI ile kurarsınız.

<div class="flow">
  <div><b>Install an agent</b><span>Web uygulaması, <strong>Administration → Agents</strong>: paket, adres, belirteç</span></div>
  <div><b>MSI'ı çalıştırın</b><span>Makinede, yönetici olarak</span></div>
  <div><b>Onaylayın</b><span>Yalnızca yeni ajanlar onay gerektiriyorsa</span></div>
  <div><b>Bağlandı</b><span>Tepsi simgesi durumu gösterir</span></div>
</div>

## Gereksinimler {#requirements}

| Öğe | Gereksinim |
|---|---|
| İşletim sistemi | Windows 10 (sürüm 1809 veya üzeri) veya Windows 11, 64 bit |
| Yetkiler | Kurulum için yönetici yetkileri |
| Ağ | `http://<server>:<port>` adresindeki sunucuya erişim |
| Tarayıcı | Web elementlerini yakalamak ve kayıt yapmak için Google Chrome veya Microsoft Edge |
| OCR | `ocr` komutu Windows'un yerleşik metin tanıma özelliğini kullanır: okunacak dil Windows'ta **Settings → Time & language → Language** altında yüklü olmalıdır (Windows görüntüleme dili her zaman yüklüdür) |

.NET kurmanız gerekmez: pakete dahildir.

## Ajan nasıl çalışır {#how-the-agent-runs}

Ajan iki bölümden oluşur:

| Bölüm | Ne yapar |
|---|---|
| **Botream Agent** tepsi uygulaması | Oturum açmış kullanıcının Windows oturumunda çalışır ve görevleri yürütür: tarayıcılar, masaüstü programları, element yakalama, kayıt, mesaj kutuları. Bildirim alanındaki simgesi bağlantı durumunu gösterir. |
| `BotreamAgent` Windows hizmeti | Local System olarak çalışır ve otomatik başlar. Tepsi uygulamasını etkin kullanıcı oturumunda başlatır, çökme sonrasında yeniden başlatır ve ajan güncellemelerini kurar. |

Görevler tepsi uygulamasında çalışır, çünkü Windows hizmetleri masaüstü olmayan Session 0'da çalışır: bir hizmet pencereleri göremez ve kullanamaz; bu nedenle masaüstü otomasyonu, element yakalama ve kayıt, oturum açılmış bir oturum gerektirir. Aynısı [AI Task Generator](ai.html)'ın tarayıcıdaki keşfi için de geçerlidir: bunu yalnızca tepsi uygulaması çalışan bir ajan yapabilir.

Pratikte bunun anlamı şudur:

- **Bir makine yalnızca Windows'ta oturum açmış bir kullanıcı varken görev çalıştırır.** Kesintisiz çalışması gereken robotlar için ajanı *Unattended robot* olarak kurun: Windows bu durumda her başlangıçta otomatik olarak oturum açar.
- Bir iş istasyonunda kullanıcı tepsi uygulamasından çıkarsa uygulama bir sonraki oturum açmaya kadar kapalı kalır. Başlat menüsündeki **Botream Agent** kısayoluyla da başlatılabilir. Robot makinelerinde her zaman yeniden başlatılır.

Her makine için, makinenin tüm kullanıcıları tarafından paylaşılan tek bir ajan kimliği vardır.

## Kurulum paketini ve bilgileri edinin {#get-the-installer-and-the-details}

Yönetici olarak web uygulamasında **Administration → Agents** sayfasını açın ve **Install an agent** düğmesine tıklayın. İletişim kutusu şunları sunar:

1. **Download the installer** — bu sunucunun sunduğu `Botream-Agent-<version>.msi`.
2. **Run it on the machine and enter** — **Server address** ve **Registration token** (**Show token** düğmesine tıklayın).
3. **Or install silently (software deployment)** — **Workstation** veya **Unattended robot** için hazır bir `msiexec` komutu.

![Ajan yükle iletişim kutusu](images/tr/agents-install.png "Administration → Agents → Install an agent: kurulum paketi, sunucu adresi ve kayıt belirteci.")

> **Uyarı:** Web uygulamasını `localhost` olarak açtıysanız iletişim kutusundaki sunucu adresi de `localhost` olur. Diğer makineler bu adrese ulaşamaz: aynı portla sunucunun adını veya IP adresini kullanın.

## Ajan kurulum paketini çalıştırın {#run-the-agent-installer}

MSI dosyasını ajan makinesinde çalıştırın:

1. **Welcome** — **Next** düğmesine tıklayın.
2. **Destination Folder** — varsayılan `C:\Program Files\Botream Agent`.
3. **Botream server**
   - **Server address:** Web uygulamasının adresi, örneğin `http://rpa-server:3000`.
   - **Registration token:** **Install an agent** iletişim kutusundaki belirteç. Aynı sunucuya zaten kayıtlı bir makineye yeniden kurarken saklanan belirteci korumak için boş bırakın.
   - **Test connection** bağlantıyı dener; **Next** de bunu denetler.

   ```figure
   agent-server
   Botream server sayfası: Install an agent iletişim kutusundaki iki değer.
   ```

4. **This machine**
   - **Agent name:** Bir görevin nerede çalışacağını seçerken web uygulamasında gösterilen ad.
   - Ajanın çalışma biçimi:

     | Seçenek | Davranış | Kimin için |
     |---|---|---|
     | **Workstation** | Ajan, Windows'ta oturum açmış biri varken çalışır. Lisans koltuğu kullanmaz ve yalnızca görev düzenleyen kullanıcıların elle başlattığı çalıştırmaları (görev denemelerini) yürütür; zamanlamaları ve tetikleyicileri asla yürütmez. | Görev yazarlarının bilgisayarları |
     | **Unattended robot** | Windows her başlangıçta otomatik olarak oturum açar ve ajan sürekli çalışır. Bir **Runner** lisans koltuğu kullanır; zamanlamaları, tetikleyicileri ve diğer kullanıcıların çalıştırmalarını yalnızca bu tür yürütür. | İş için görev çalıştıran makineler |

   - **Install the Botream extension in Chrome and Edge:** Web elementlerini yakalamak için gereklidir; işaretli bırakın. Bkz. [Tarayıcı eklentisini kurun](install-extension.html).

   ```figure
   agent-machine
   This machine sayfası, burada bir robot makinesi için.
   ```

5. **Automatic sign-in** (yalnızca **Unattended robot** için)
   - **Windows account:** Yerel hesap için `robot`, etki alanı hesabı için `COMPANY\robot`. Tercihen yalnızca robotun kullandığı bir hesap.
   - **Password:** Hesap, kurulumdan önce Windows ile doğrulanır. Windows parolayı şifrelenmiş olarak (LSA gizli bilgisi olarak) saklar; parola bir dosyaya veya kayıt defterine yazılmaz. Yeniden kurarken mevcut otomatik oturum açmayı korumak için boş bırakın.

   ```figure
   agent-robot
   Gözetimsiz bir robotun Automatic sign-in sayfası.
   ```

6. **Ready to install** — **Install**, ardından **Finish** düğmesine tıklayın.

Kurulumdan sonra `BotreamAgent` hizmeti çalışır; ajan, oturum açmış kullanıcının masaüstünde (bildirim alanında) başlar ve sunucuya bağlanır. Robot makinelerinde otomatik oturum açmayı test etmek için Windows'u yeniden başlatın.

> **Uyarı:** Bir robot makinesinin ekranına erişebilen herkes, robot hesabının masaüstüne ulaşır. Robot makinelerini kilitli bir yerde tutun veya yalnızca Uzak Masaüstü üzerinden kullanın. Bir Uzak Masaüstü oturumu sona erdiğinde ajan, masaüstünü konsola geri taşır.

## Sessiz kurulum {#silent-installation}

Yükseltilmiş bir komut isteminden:

```powershell
msiexec /i Botream-Agent-<version>.msi /qn SERVER=http://rpa-server:3000 TOKEN=<token> [AGENTNAME=<name>]
        [MODE=robot ROBOTUSER=.\robot ROBOTPASSWORD=<password>] [EXTENSION=0] [EXTENSIONSOURCE=store|server]
```

| Özellik | Anlamı |
|---|---|
| `SERVER` | Sunucu adresi |
| `TOKEN` | Kayıt belirteci |
| `AGENTNAME` | Ajan adı (varsayılan: bilgisayar adı) |
| `MODE=robot` | Gözetimsiz robot olarak kurar; `ROBOTUSER` ve `ROBOTPASSWORD` gerektirir |
| `ROBOTUSER`, `ROBOTPASSWORD` | Otomatik olarak oturum açan Windows hesabı |
| `EXTENSION=0` | Tarayıcı eklentisi ilkesini eklemez |
| `UPDATEOVERHTTP=0` | Otomatik güncelleme yalnızca `https://` sunucu adresinden yapılır (varsayılan `1`: düz `http://` da olur, hizmet günlüğüne uyarı yazılır) |

Kurulu bir ajanın onarımı veya değiştirilmesi ayarları yalnızca bir yönetici başlattığında yeniden yazar; standart bir kullanıcının onarımı sunucu adresini, belirteci, otomatik oturum açmayı ve eklenti ilkesini olduğu gibi bırakır.

## Ajanın makinede koruduğu şeyler {#what-the-agent-protects-on-the-machine}

- `%ProgramData%\Botream` (ayarlar, günlükler, indirilen güncellemeler) yalnızca SYSTEM ve yöneticiler tarafından değiştirilebilir; kullanıcılar tepsi uygulamasının ihtiyaç duyduğu ayarları okuyabilir. Daha önce standart bir kullanıcının orada oluşturduğu ayar dosyaları hizmet başlarken kenara alınır (`agent.json.untrusted-…`): böyle olursa ajanı yeniden yapılandırın.
- Ajanın kimliği (makine anahtarı, kayıt belirteci ve sunucunun verdiği gizli anahtar) yalnızca SYSTEM ve yöneticilerin açabildiği `%ProgramData%\Botream\identity.dat` dosyasındadır. Tepsi uygulaması onu Botream Agent hizmetinden alır; hizmet de onu yalnızca ajanın kendi Windows oturumunda, o oturumun kullanıcısı olarak çalışan kurulu tepsi uygulamasına verir. Makinenin diğer kullanıcıları onu okuyamaz, bu yüzden ajanın yerine geçemez. Ajan kendi gizli anahtarını aldığında belirteç bırakılır.
- Otomatik güncellemeler yalnızca ajanın kendi sunucusundan gelir ve SHA-256 denetiminden ve Botream derlemesinin imzası denetlendikten sonra çalışır: yolda değiştirilmiş ya da sunucuya başkası tarafından konmuş bir paket reddedilir. Kod imzalı bir ajan, paketin de aynı yayımcı tarafından imzalanmış olmasını ister. Yine de `https://` sunucu adresi önerilir.
- Tarayıcı eklentisinin kullandığı yerel uç nokta yalnızca ajanla birlikte kurulan, ajanın kendi Windows oturumunda çalışan Chrome ya da Edge içindeki ve ajanla eşleşmiş Botream eklentisini kabul eder (bkz. [Tarayıcı eklentisini kurma](install-extension.html#how-it-connects)). Paketlenmemiş bir geliştirme sürümü için bir yönetici onun kimliğini `HKLM\SOFTWARE\Botream\Agent\AllowedExtensionIds` değerine ekler (`;` ile ayrılır).

## Ajanı onaylayın {#approve-the-agent}

**Administration → Settings** altında **Require approval for new agents** açıksa ([Ajan ayarları](settings.html#agents)), yeni bir makine bir yönetici onaylayana kadar bekler ve o zamana kadar üzerinde hiçbir görev çalışmaz.

- Tepsi simgesi **Waiting for administrator approval** gösterir ve Windows bununla ilgili bir bildirim görüntüler.
- **Administration → Agents** altında ajanın **Waiting for approval** etiketi vardır. **Approve** düğmesine tıklayın.

![Onay bekleyen bir ajanla Ajanlar sayfası](images/tr/agents-list.png "Administration → Agents: ROBOT-03 onay bekliyor; diğerleri çevrimiçi.")

Bir ajanın işlemler menüsü ayrıca **Reject** (bağlantısını keser ve bundan sonra reddeder), **Deactivate** ve **Activate** seçeneklerini sunar. Bkz. [Ajanlar](agents.html).

## Bağlantıyı kontrol edin {#check-the-connection}

Tepsi simgesinin rengi ve araç ipucu durumu gösterir:

| Araç ipucu | Anlamı |
|---|---|
| **Connected** | Görev çalıştırmaya hazır |
| **Running** *görev* | Bir görev çalışıyor |
| **Connecting…** / **Reconnecting…** | Sunucuya ulaşmaya çalışıyor |
| **Disconnected, retrying** | Bağlantı koptu; ajan kendiliğinden yeniden dener |
| **Waiting for administrator approval** | Bkz. *Ajanı onaylayın* |
| **Refused:** *neden* | Sunucu ajanı reddetti; örneğin yanlış bir belirteç nedeniyle ya da ajan reddedildiği veya devre dışı bırakıldığı için |
| **Not configured** | Henüz sunucu adresi veya belirteç yok |

**Open dashboard**, **View logs**, **Settings**, **Reconnect** ve **Exit** için simgeye sağ tıklayın. Gösterge paneli o anki görevi (**Stop** ile birlikte), ajanın adını, sunucuyu, makineyi, IP adresini, Windows sürümünü ve ajan sürümünü ve son çalıştırmaları gösterir.

Web uygulamasında **Dashboard** ve **Administration → Agents**, hangi ajanların çevrimiçi olduğunu gösterir.

## Sunucu adresini veya belirteci değiştirin {#change-the-server-address-or-token}

Tepsi simgesinden **Settings** öğesini açın. Ayarlar makineye aittir; bu nedenle standart bir kullanıcı bunları salt okunur görür ve düzenlemek için **Change as administrator** düğmesine tıklar. **Server address**, **Agent name** veya **Registration token** değerini değiştirin (saklanan belirteci korumak için belirteç kutusunu boş bırakın) ve **Save and connect** düğmesine tıklayın. Çalışan ajan yeniden başlatma gerektirmeden yeniden bağlanır.

## Ajan grupları {#agent-groups}

**Administration → Agents → Groups** altında ajanları gruplayabilirsiniz, örneğin "Finance robots". Bir grubu hedefleyen [zamanlama](schedules.html), grubun boştaki ve çevrimiçi ilk üyesinde çalışır. Bkz. [Ajanlar](agents.html).

## Robot makinelerini hazır tutun {#keep-robot-machines-available}

Bir zamanlama yalnızca açık, uyanık ve oturumu açık, ajanı bağlı bir makinede çalışır. Gözetimsiz bir robot makinesinde ajan, çalıştığı sürece makinenin uykuya geçmesini ve ekranın kilitlenmesini engeller, yeniden başlatmadan sonra (Windows güncellemeleri, elektrik kesintileri) oturumu kendisi açar ve kapatılan bir Uzak Masaüstü oturumunu konsola geri taşır. Yapamadığı şey, kapalı veya uykudaki bir makineyi başlatmaktır. Bunun için:

- Mümkünse robot makinelerini 7/24 açık tutun (en kolayı sanal makinelerdir) ve güç planını hiç uyumayacak ve hazırda beklemeyecek şekilde ayarlayın.
- Fiziksel makinelerde, elektrik geldiğinde makineyi başlatan ürün yazılımı (BIOS/UEFI) ayarını açın.
- Bir grup ilkesi boştaki oturumları kilitliyorsa robot hesabını bu ilkeden muaf tutun: kilitli bir masaüstü otomatikleştirilemez.
- Ya da zamanlamaların [bir ajan beklemesine](schedules.html#waiting-for-an-agent) ve makineyi Wake-on-LAN ile [uyandırmasına](schedules.html#waking-agent-machines) izin verin.

## Makineleri Wake-on-LAN ile uyandırma {#waking-machines-with-wake-on-lan}

Her ajan bağlandığında kablolu ağ kartlarını (MAC adresi ve ağı) bildirir. Sunucu bundan sonra makineyi uyandırabilir: bir [zamanlamadan](schedules.html#waking-agent-machines) ya da elle **Administration → Agents** altından (satır menüsü → **Wake (Wake-on-LAN)**, çevrimdışı ajanlar için). Paketler sunucudan ve aynı ağdaki en fazla iki çevrimiçi ajan üzerinden gönderilir; çünkü yönlendiriciler bu paketleri ağlar arasında nadiren geçirir.

Makinenin ihtiyaç duydukları:

| Nerede | Ayar |
|---|---|
| Ürün yazılımı (BIOS/UEFI) | *Wake on LAN* veya *Power on by PCI-E* açık. Kapalı bir makineyi uyandırmak için ayrıca *Deep sleep* (veya *ErP*) kapalı. |
| Ağ kartı (Aygıt Yöneticisi → kart → **Güç Yönetimi** ve **Gelişmiş**) | **Bu aygıtın bilgisayarı uyandırmasına izin ver** ve **Bilgisayarı yalnızca sihirli paket uyandırabilsin** işaretli; **Wake on Magic Packet** açık. |
| Windows | Hızlı başlatma kapalı (Denetim Masası → Güç Seçenekleri → *Güç düğmelerinin yapacaklarını seçin*); böylece kapatılan makine uyandırılabilir kalır. |
| Ağ | Kablolu bağlantı. Wi-Fi kartları ve sanal makineler bildirilmez (sanal makineler kendi sunucularından başlatılır). |

Uyandırılan makine Windows'u başlatır; gözetimsiz bir robot makinesi oturumu kendisi açar ve ajanı birkaç dakika sonra bağlanır. Otomatik oturum açması olmayan bir iş istasyonu oturum açma ekranında bekler; bu yüzden biri oturum açana kadar ajanı bağlanmaz.

## Güncellemeler {#updates}

Kurulu ajanlar, sunucu daha yeni bir ajan kurulum paketi sunduğunda ve çalışan bir görev olmadığında kendilerini günceller. Bkz. [Yükseltme, yedekleme ve kaldırma](upgrade-backup.html#update-agents).

## Dosyalar ve hizmet {#files-and-service}

| Ne | Nerede |
|---|---|
| Program | `C:\Program Files\Botream Agent` |
| Ajan ayarları ve kimliği | `C:\ProgramData\Botream\agent.json` |
| Hizmet günlükleri | `C:\ProgramData\Botream\logs\agent-service-*.log` |
| Windows hizmeti | `BotreamAgent`, Local System olarak çalışır, otomatik başlar |

## Sorun giderme {#troubleshooting}

| Belirti | Olası neden ve çözüm |
|---|---|
| Çalıştırma iletişim kutusunda **No agent is online** görünüyor veya ajan bağlanmıyor | Sunucu adresi veya kayıt belirteci yanlış ya da ajan onay bekliyor. Tepsi simgesinin araç ipucu ve ajan gösterge paneli nedeni gösterir. |
| Ajan bildirim alanında görünmüyor | `BotreamAgent` hizmetinin çalıştığını kontrol edin. Kullanıcı ajandan çıktıysa ajan bir sonraki oturum açmada yeniden başlar; Başlat menüsündeki **Botream Agent** kısayolu da onu başlatır. |
| Zamanlanmış görevler bir makinede çalışmıyor | Oturum açmış kimse yok: makineyi *Unattended robot* olarak kurun. Zamanlayıcının durumu için **Administration → System health** sayfasını da kontrol edin. |
| Masaüstü yakalama veya AI Task Generator'ın keşfi başarısız oluyor | Bunları yalnızca oturum açılmış bir oturumdaki tepsi uygulaması yapabilir: o makinede çalıştığını kontrol edin. |
| Element yakalama çalışmıyor | Bkz. [Tarayıcı eklentisini kurun](install-extension.html#troubleshooting). |
