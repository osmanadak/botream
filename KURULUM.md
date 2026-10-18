# Botream Kurulum Kılavuzu

Bu kılavuz Botream RPA platformunun kurum içi (on-premise) kurulumunu anlatır. Kurulum iki paketten oluşur:

| Paket | Nereye kurulur | Ne kurar |
|---|---|---|
| `Botream-Server-<sürüm>.msi` | Sunucu (bir kez) | Web uygulaması, API, zamanlayıcı ve **BotreamServer** Windows servisi |
| `Botream-Agent-<sürüm>.msi` | Görevlerin çalışacağı her Windows makinesi | Agent (tray uygulaması + **BotreamAgent** Windows servisi) ve tarayıcı eklentisi |

Kurulum sihirbazlarının dili İngilizcedir; bu kılavuzda sihirbaz ekranlarındaki adlar aynen verilmiştir. Web arayüzü Türkçe ve İngilizce kullanılabilir (sağ üstteki dil seçimi); ekran görüntüleri Türkçe arayüzdendir.

<div class="flow">
  <div><b>SQL Server</b><span>2019 veya üzeri; Express yeterli</span></div>
  <div><b>Sunucu</b><span>Sunucuya <code>Botream-Server</code> MSI'ı</span></div>
  <div><b>İlk kurulum</b><span>Sunucudaki tarayıcıda: veritabanı, yönetici</span></div>
  <div><b>Agent'lar</b><span>Her makineye <code>Botream-Agent</code> MSI'ı</span></div>
</div>

---

## 1. Gereksinimler

### Sunucu
- Windows 10/11 veya Windows Server, 64 bit
- **SQL Server 2019 veya üzeri** (ücretsiz Express sürümü yeterlidir). Aynı makinede ya da ağdaki başka bir makinede olabilir. Botream'in ihtiyaç duyduğu tek harici bileşen budur.
- Kurulumu yapan kullanıcının yönetici (Administrator) yetkisi
- Boş bir TCP portu (varsayılan **3000**)

Node.js veya .NET kurmanız gerekmez; ikisi de paketin içindedir.

### Agent makineleri
- Windows 10 (sürüm 1809 veya üstü) / Windows 11, 64 bit
- Yönetici yetkisi (kurulum için)
- Sunucuya ağ erişimi (`http://<sunucu>:<port>`)
- Web otomasyonunda element yakalamak ve kayıt (Record) için Google Chrome veya Microsoft Edge
- `ocr` ve `document` komutları Windows'un kendi metin tanımasını kullanır: okunacak dil Ayarlar → Zaman ve dil → Dil altında kurulu olmalıdır (Windows'un görüntü dili zaten kuruludur)

.NET kurmanız gerekmez; paketin içindedir.

---

## 2. Sunucu kurulumu

`Botream-Server-<sürüm>.msi` dosyasını sunucuda çalıştırın. Sihirbaz şu sayfalardan geçer:

1. **Welcome** — *Next*.
2. **Destination Folder** — Kurulum klasörü. Varsayılan: `C:\Program Files\Botream Server`.
3. **Port** — Tarayıcıların ve agent'ların Botream'e ulaşacağı port (varsayılan 3000). Bu port Windows Güvenlik Duvarı'nda otomatik açılır. 3000 başka bir uygulama tarafından kullanılıyorsa farklı bir port seçin.

   ```figure
   server-port
   Port sayfası.
   ```

4. **Database** — SQL Server'ın nerede olduğunu seçin:

   | Seçenek | Ne zaman | Sonraki sayfa |
   |---|---|---|
   | **On this computer** | SQL Server bu makinede kurulu | Örnek (instance) ve oturum açma yöntemi sorulur |
   | **On another computer** | SQL Server ağdaki başka bir makinede | Adres, port ve SQL kullanıcısı sorulur |
   | **Decide later, in the browser** | Bağlantıyı sonra girmek istiyorsanız | Doğrudan kuruluma geçilir |

   ```figure
   server-database
   Database sayfası.
   ```

5. Seçiminize göre veritabanı ayrıntıları (aşağıya bakın).
6. **Ready to install** — *Install*.
7. Son sayfada **Open Botream in the browser to finish the setup** işaretli kalsın ve *Finish* deyin; ilk kurulum sayfası tarayıcıda açılır.

   ```figure
   server-finish
   Kutu işaretli kalsın: ilk kurulum tarayıcıda açılır.
   ```

### SQL Server bu makinede (On this computer)

```figure
server-local-sql
Windows hesabınızla kurulum, veritabanını ve Botream için bir SQL kullanıcısı oluşturur.
```

- **Instance**: Kurulu örnekler listelenir; kullanacağınızı seçin.
- **Database**: Veritabanı adı (varsayılan `Botream`). Yoksa oluşturulur.
- Oturum açma yöntemi:
  - **My Windows account**: Windows hesabınız bu SQL Server'da yönetici (sysadmin) olmalıdır. Kurulum veritabanını ve ona sahip bir `botream` SQL kullanıcısını rastgele bir parolayla oluşturur. TCP/IP veya SQL Server oturum açma kapalıysa açar; bunun için SQL Server bir kez yeniden başlatılır.
  - **A SQL Server login**: Var olan bir SQL kullanıcısının adını ve parolasını girersiniz.
- **Test connection** ile bağlantıyı deneyebilirsiniz; *Next* de aynı kontrolü yapar.

Bu makinede SQL Server yoksa sihirbaz bunu bildirir. Önce SQL Server'ı kurun veya diğer seçeneklerden birini kullanın.

### SQL Server başka bir makinede (On another computer)

```figure
server-remote-sql
Ağdaki SQL Server: adres, veritabanı ve veritabanı oluşturabilen bir SQL kullanıcısı.
```

- **Server**: Makine adı veya IP adresi. **Port**: varsayılan 1433.
  Adlandırılmış bir örnek (named instance) için örnek adı yerine o örneğin sabit TCP portunu girin.
- **Database**: Veritabanı adı (varsayılan `Botream`). Yoksa oluşturulur.
- **SQL login / Password**: Veritabanını oluşturma yetkisi olan bir SQL kullanıcısı.
- **Trust the server's certificate**: Şirket ağındaki SQL Server'lar için genellikle işaretli bırakılır.
- **Test connection** ile bağlantıyı deneyin.

Uzak SQL Server'da TCP/IP açık, SQL Server kimlik doğrulaması etkin ve portu güvenlik duvarında izinli olmalıdır.

---

## 3. Tarayıcıda ilk kurulum

Kurulum bittiğinde tarayıcıda `http://localhost:<port>` açılır. Bu sayfa **yalnızca sunucunun kendi üzerindeki tarayıcıdan** çalışır; ağdan gelen kurulum istekleri reddedilir.

Kurulum üç adımdır: **Database**, **Administrator** ve **Done**.

1. **Database** — Veritabanını sihirbazda seçtiyseniz sayfa hazırlanan bağlantıyı gösterir ve denetler; *Next* deyin. **Decide later** dediyseniz SQL Server bağlantısını girip test edersiniz; veritabanı ve tabloları oluşturulur.

   ![Database adımı](images/tr/setup-database.png "Kurulum paketinin hazırladığı bağlantı denetlenir.")

2. **Administrator** — Tam yetkili ilk hesap: kullanıcı adı (en az 3 karakter), e-posta ve parola (en az 8 karakter). *Finish setup* deyin.

   ![Administrator adımı](images/tr/setup-administrator.png "İlk yönetici hesabı.")

3. **Done** — Sayfa iki anahtarı **yalnızca bir kez** gösterir: agent kurarken gireceğiniz **kayıt belirteci** (sonradan **Administration → Agents → Install an agent** altında da görülür) ve kasa parolalarını şifreleyen **şifreleme anahtarı**. Şifreleme anahtarının bir kopyasını güvenli bir yerde saklayın: yeniden kurulumda kayıtlı parolaları okumak için gerekir.

   ![Done adımı](images/tr/setup-done.png "İki anahtarı da not edin; bir daha gösterilmezler.")

*Open Botream* deyince sunucu yeniden başlatmaya gerek kalmadan normal çalışmaya geçer ve yönetici hesabıyla oturum açabilirsiniz. Diğer bilgisayarlardan adres: `http://<sunucu-adı>:<port>`.

> **Önemli — yedekleyin.** Ayarlar ve gizli anahtarlar `C:\ProgramData\Botream\Server\server.json` dosyasındadır. Bu dosyadaki şifreleme anahtarı olmadan kasalardaki (vault) parolalar çözülemez. Dosyayı SQL veritabanıyla birlikte güvenli bir yere yedekleyin.

### Lisans

Botream ilk açılıştan itibaren sınırsız **30 günlük deneme** olarak çalışır. Lisans yüklemek için:

1. Admin rolünün bir üyesi olarak oturum açın ve **Administration → Licenses** sayfasını açın.
2. Orada gösterilen **sunucu anahtarını** (25 karakter, ör. `ABCDE-FGHIJ-…`) kopyalayıp lisans talebinizle birlikte gönderin. Anahtar bu sunucunun Windows kurulumuna aittir; bir lisans yalnızca verildiği sunucuda çalışır.
3. Size gönderilen `.lic` dosyasını aynı sayfada yükleyin.

Lisans veya deneme süresi bitince çalıştırmalar reddedilir; oturum açma ve düzenleme çalışmaya devam eder. Windows yeniden kurulursa ya da Botream başka bir makineye taşınırsa sunucu anahtarı değişir: yeni anahtar için lisans isteyin.

---

## 4. Agent kurulumu

### Kurulum paketini ve bilgileri alma

Web uygulamasında yönetici olarak **Administration → Agents → Install an agent** sayfasını açın. Burada:

- agent kurulum paketini (`Botream-Agent-<sürüm>.msi`) indirebilir,
- sunucu adresini ve **kayıt belirtecini (registration token)** görebilir,
- sessiz kurulum için hazır komutu kopyalayabilirsiniz.

![Install an agent penceresi](images/tr/agents-install.png "Administration → Agents → Install an agent.")

> **Not.** Web uygulamasını `localhost` ile açtıysanız buradaki sunucu adresi de `localhost` olur; diğer makineler bu adrese ulaşamaz. Sunucunun adını veya IP adresini aynı portla kullanın.

### Sihirbaz

MSI dosyasını agent makinesinde çalıştırın:

1. **Welcome** — *Next*.
2. **Destination Folder** — Varsayılan: `C:\Program Files\Botream Agent`.
3. **Botream server**
   - **Server address**: Web uygulamasının adresi, örneğin `http://rpa-server:3000`.
   - **Registration token**: Yukarıdaki sayfadan aldığınız belirteç.
   - **Test connection** ile deneyin; *Next* de kontrol eder.
   - Aynı sunucuya zaten kayıtlı bir makineye yeniden kuruyorsanız belirteci boş bırakabilirsiniz; kayıtlı olan korunur.

   ```figure
   agent-server
   Botream server sayfası.
   ```

4. **This machine**
   - **Agent name**: Web uygulamasında görevin nerede çalışacağı seçilirken görünen ad.
   - Çalışma biçimi:

     | Seçenek | Davranış |
     |---|---|
     | **Workstation** | Agent, biri Windows'ta oturum açmışken çalışır. Görev yazarlarının bilgisayarları için: lisans koltuğu kullanmaz ve yalnızca görev düzenleyen kullanıcıların elle başlattığı çalıştırmaları yürütür; zamanlamaları ve tetikleyicileri yürütmez. |
     | **Unattended robot** | Windows her açılışta kendiliğinden oturum açar ve agent sürekli çalışır. İş için görev çalıştıran makineler için: bir **Runner** lisans koltuğu kullanır; zamanlamaları ve tetikleyicileri yalnızca bu tür çalıştırır. |

   - **Install the Botream extension in Chrome and Edge**: Web elementlerini yakalamak için gereklidir; işaretli bırakın.

   ```figure
   agent-machine
   This machine sayfası (burada bir robot makinesi).
   ```

5. **Automatic sign-in** (yalnızca *Unattended robot* seçildiyse)
   - **Windows account**: Yerel hesap için `robot`, etki alanı hesabı için `SIRKET\robot` biçiminde. Tercihen yalnızca robotun kullandığı bir hesap olsun.
   - **Password**: Hesap, kurulumdan önce Windows ile doğrulanır. Parola Windows tarafından şifreli saklanır (LSA secret); dosyaya veya kayıt defterine yazılmaz.

   ```figure
   agent-robot
   Automatic sign-in sayfası.
   ```

6. **Ready to install** — *Install*, ardından *Finish*.

Kurulumdan sonra **BotreamAgent** servisi çalışır ve agent, oturum açmış kullanıcının masaüstünde (sistem tepsisinde) başlayıp sunucuya bağlanır. Robot makinelerinde otomatik oturum açmayı denemek için Windows'u yeniden başlatın.

> **Güvenlik.** Robot makinesinin ekranına ulaşabilen herkes robot hesabının masaüstüne erişir. Robot makinelerini kilitli bir yerde tutun veya yalnızca Uzak Masaüstü ile kullanın. Uzak Masaüstü oturumu kapandığında agent masaüstünü konsola geri taşır.

### Agent'ı onaylama

**Administration → Settings → Require approval for new agents** açıksa (varsayılan) yeni makine görev çalıştırmadan önce **Administration → Agents** sayfasından **Approve** ile onaylanmalıdır. Onay bekleyen agent'ın tepsi simgesi **Waiting for administrator approval** gösterir.

![Onay bekleyen bir agent](images/tr/agents-list.png "ROBOT-03 onay bekliyor.")

### Tarayıcı eklentisi

Kurulum, Botream eklentisini Chrome ve Edge'in zorunlu eklenti ilkesine ekler; eklenti Botream sunucusundan (`<sunucu>/extension/update.xml`) yüklenir. Tarayıcılar bu yöntemi yalnızca **etki alanına katılmış veya başka bir yolla yönetilen** makinelerde kabul eder. Yönetilmeyen bir makinede eklenti kendiliğinden yüklenmezse geliştirici kipinde elle yüklenmesi gerekir.

Eklentinin simgesine tıklayınca açılan pencere bağlantı durumunu gösterir:

![Bağlı](images/tr/extension-connected.png "Agent'a bağlı: yakalamaya hazır.") ![Agent çalışmıyor](images/tr/extension-not-running.png "Agent'ı başlatın, sonra Yeniden dene.")

---

## 5. Sessiz (katılımsız) kurulum

Yönetici olarak açılmış bir komut satırında:

### Sunucu

```powershell
# Veritabanı sonra, tarayıcıda seçilecek
msiexec /i Botream-Server-<sürüm>.msi /qn PORT=3000

# SQL Server bu makinede
msiexec /i Botream-Server-<sürüm>.msi /qn SQLMODE=local [SQLINSTANCE=SQLEXPRESS] [SQLDATABASE=Botream] [SQLUSER=.. SQLPASSWORD=..]

# SQL Server başka bir makinede
msiexec /i Botream-Server-<sürüm>.msi /qn SQLMODE=remote SQLSERVER=sql01 [SQLPORT=1433] [SQLDATABASE=Botream] SQLUSER=.. SQLPASSWORD=.. [SQLTRUSTCERT=0]
```

`SQLMODE=local` kullanılıp `SQLUSER` verilmezse kurulumu çalıştıran Windows hesabıyla bağlanılır; bu hesap o örnekte sysadmin olmalıdır. Sessiz kurulumdan sonra ilk yönetici hesabını oluşturmak için sunucuda `http://localhost:<port>` adresini açın.

### Agent

```powershell
msiexec /i Botream-Agent-<sürüm>.msi /qn SERVER=http://rpa-server:3000 TOKEN=<belirteç> [AGENTNAME=<ad>]
        [MODE=robot ROBOTUSER=.\robot ROBOTPASSWORD=<parola>] [EXTENSION=0]
```

`EXTENSION=0` tarayıcı eklentisi ilkesini eklemez.

---

## 6. Güncelleme

- **Sunucu**: Yeni sunucu MSI'ını mevcut kurulumun üzerine çalıştırın. Port, veritabanı bağlantısı ve ayarlar korunur; bekleyen veritabanı güncellemeleri sunucu açılırken kendiliğinden uygulanır.
- **Agent'lar**: Otomatik güncellenir. BotreamAgent servisi 30 dakikada bir sunucuya sorar; sunucuda daha yeni bir agent paketi varsa ve o anda görev çalışmıyorsa paketi indirir, bütünlüğünü ve Botream derlemesinin imzasını doğrular ve sessizce kurar. Ayarlar ve agent kimliği korunur. Yeni sunucu MSI'ı agent paketini de içerir; yalnızca agent'ı güncellemek için yeni agent MSI'ını aynı derlemenin imza dosyasıyla (`Botream-Agent-<sürüm>.msi.sig`) birlikte **Administration → Agents → Install an agent → Upload a newer version** ile yükleyin (ya da iki dosyayı `<sunucu kurulum klasörü>\web\downloads` klasörüne kopyalayın). Geçerli imzası olmayan paketler agent'lara sunulmaz. 0.1.10'dan itibaren tarayıcı eklentisinin kimliği değişti: agent güncellemesi Chrome ve Edge'deki eski eklentiyi yenisiyle değiştirir.
- Otomatik güncellemeyi **Administration → Settings → Update agents automatically** ile kapatabilirsiniz. Agents listesi geride kalan agent'ları işaretler.
- Agent'ı elle güncellemek için yeni MSI'ı makinede çalıştırın; kayıtlı ayarlar korunur.

Aynı sürüm numarasını taşıyan bir paket (yeniden derleme) kurulu olanın üzerine kurulur ve onun yerini alır; ayarlar, veritabanı ve agent kimliği korunur. Agent'lar ise kendilerini yalnızca **daha büyük bir sürüm numarasına** otomatik günceller: aynı numaralı bir paketi agent makinelerinde elle kurun.

---

## 7. Kaldırma

**Ayarlar → Uygulamalar** (veya Denetim Masası → Program Ekle/Kaldır) üzerinden *Botream Server* veya *Botream Agent* kaldırılır.

- **Sunucu** kaldırıldığında servis ve güvenlik duvarı kuralı silinir. `C:\ProgramData\Botream\Server` klasörü (ayarlar ve günlükler) ile SQL veritabanı **silinmez**; yeniden kurulumda ayarlar bulunur. Lisans durumu (`HKLM\SOFTWARE\Botream\Server\License`) da korunur.
- **Agent** kaldırıldığında servis, tarayıcı eklentisi ilkesi ve kurulumun açtığı otomatik oturum açma kaldırılır. Agent ayarları (`C:\ProgramData\Botream\agent.json`) ve makinenin agent kimliği (`C:\ProgramData\Botream\identity.dat`) korunur.

---

## 8. Dosya ve servis konumları

| Ne | Nerede |
|---|---|
| Sunucu programı | `C:\Program Files\Botream Server` |
| Sunucu ayarları ve günlükleri | `C:\ProgramData\Botream\Server` (günlükler günlük döner, 14 gün saklanır) |
| Sunucu servisi | **BotreamServer** (Local Service hesabı, otomatik başlar) |
| Agent programı | `C:\Program Files\Botream Agent` |
| Agent ayarları | `C:\ProgramData\Botream\agent.json` |
| Agent kimliği | `C:\ProgramData\Botream\identity.dat` (yalnızca SYSTEM ve yöneticiler açabilir) |
| Agent servis günlükleri | `C:\ProgramData\Botream\logs\agent-service-*.log` |
| Agent servisi | **BotreamAgent** (Local System hesabı, otomatik başlar) |

---

## 9. Sorun giderme

| Belirti | Olası neden ve çözüm |
|---|---|
| Kurulum sayfası başka bir bilgisayardan açılmıyor | İlk kurulum yalnızca sunucunun kendi tarayıcısından yapılır: sunucuda `http://localhost:<port>` açın. |
| Web uygulamasına ağdan ulaşılamıyor | **BotreamServer** servisinin çalıştığını ve seçilen portun aradaki güvenlik duvarlarında açık olduğunu kontrol edin. |
| Sihirbazda SQL bağlantı testi başarısız | SQL Server'da TCP/IP ve SQL Server kimlik doğrulaması açık mı, port doğru mu, kullanıcının veritabanı oluşturma yetkisi var mı kontrol edin. |
| Sunucu açılıyor ama oturum açılamıyor / hata veriyor | `C:\ProgramData\Botream\Server` altındaki günlüklere bakın; SQL Server henüz ayakta değilse servis kendiliğinden yeniden dener. |
| Agent "No agent is online" / bağlanmıyor | Sunucu adresi veya kayıt belirteci yanlış, ya da agent onay bekliyor. Tepsi simgesinin ipucu ve agent penceresi nedeni gösterir. |
| Agent tepside görünmüyor | **BotreamAgent** servisinin çalıştığını kontrol edin. Kullanıcı agent'ı kapattıysa bir sonraki oturum açışta yeniden başlar; Başlat menüsündeki **Botream Agent** kısayolu ile de açılabilir. |
| Zamanlanmış görevler çalışmıyor | Zamanlayıcı sunucunun içinde çalışır. **Administration → System health** durumunu ve son hatayı gösterir. Hedef makinenin *Unattended robot* olarak kurulduğundan emin olun. |
| Element yakalama çalışmıyor | Tarayıcıda Botream eklentisinin yüklü olduğunu kontrol edin (bkz. *Tarayıcı eklentisi*). |

Agent'lar sunucuya güvenilmeyen ağlar üzerinden ulaşıyorsa Botream'i HTTPS arkasında yayınlayın.
