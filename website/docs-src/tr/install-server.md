# Sunucuyu kurun

Botream Server, web uygulamasını, API'yi ve zamanlayıcıyı `BotreamServer` Windows hizmeti olarak kuran tek bir Windows kurulum paketidir; bu sayfa sizi boş bir makineden ilk oturum açmaya kadar götürür.

> Kurulumun tamamı, yazdırılabilir tek bir dosya olarak da indirilebilir: [Kurulum kılavuzu (PDF)](../../downloads/Botream-Kurulum-Kilavuzu.pdf).

## Neleri kurarsınız {#what-you-install}

Bir Botream kurulumu iki paketten oluşur:

| Paket | Nereye kurulur | Neleri kurar |
|---|---|---|
| `Botream-Server-<version>.msi` | Sunucuya, bir kez | Web uygulaması, API, zamanlayıcı ve `BotreamServer` Windows hizmeti |
| `Botream-Agent-<version>.msi` | Görev çalıştıran her Windows makinesine | Botream Agent (tepsi uygulaması ve `BotreamAgent` Windows hizmeti) ve tarayıcı eklentisi |

<div class="arch">
  <div><div class="node"><b>Tarayıcılar</b><small>Web uygulaması: görev oluşturma, çalıştırma ve izleme</small></div></div>
  <div class="link">HTTP<br>port 3000</div>
  <div class="node server"><b>Botream Server</b><small>Web uygulaması · API · zamanlayıcı<br><code>BotreamServer</code> hizmeti</small><div class="db">SQL Server · <code>Botream</code> veritabanı</div></div>
  <div class="link">ajanın açtığı<br>canlı bağlantı</div>
  <div><div class="node"><b>Robot makineler</b><small>Botream Agent, gözetimsiz</small></div><div class="node"><b>İş istasyonları</b><small>Botream Agent + tarayıcı eklentisi</small></div></div>
</div>

Şu sırayla kurun:

<div class="flow">
  <div><b>SQL Server</b><span>2019 veya üzeri; Express yeterli</span></div>
  <div><b>Botream Server</b><span>Sunucuya <code>Botream-Server-&lt;version&gt;.msi</code></span></div>
  <div><b>İlk çalıştırma kurulumu</b><span>Sunucudaki tarayıcıda: veritabanı, yönetici</span></div>
  <div><b><a href="install-agent">Ajanlar</a></b><span>Her makineye <code>Botream-Agent-&lt;version&gt;.msi</code></span></div>
</div>

## Gereksinimler {#requirements}

| Öğe | Gereksinim |
|---|---|
| İşletim sistemi | Windows 10/11 veya Windows Server, 64 bit |
| Veritabanı | SQL Server 2019 veya üzeri. Ücretsiz Express sürümü yeterlidir. Aynı makinede veya ağdaki başka bir makinede çalışabilir. |
| Yetkiler | Kurulumu yapan kullanıcı için yönetici yetkileri |
| Ağ | Web uygulaması ve ajanlar için boş bir TCP portu (varsayılan **3000**) |

SQL Server, Botream'in ihtiyaç duyduğu tek dış bileşendir. Node.js veya .NET kurmanız gerekmez: ikisi de pakete dahildir.

## SQL Server'ı hazırlayın {#prepare-sql-server}

Kuruluşunuzda Botream için bir SQL Server yoksa önce SQL Server'ı kurun. Botream her şeyi tek bir veritabanında (varsayılan adı `Botream`) tutar; kurulum, veritabanı yoksa onu oluşturur.

SQL Server'ın ihtiyaçları nerede çalıştığına bağlıdır:

- **Sunucu makinesinde:** Örnek üzerinde sysadmin olan bir Windows hesabıyla oturum açıyorsanız kurulumun ötesinde hiçbir şey gerekmez. TCP/IP ve SQL Server oturum açmaları kapalıysa kurulum bunları kendisi açar.
- **Başka bir makinede:** TCP/IP açık, SQL Server kimlik doğrulaması etkin ve SQL Server portuna (varsayılan 1433) o makinenin güvenlik duvarında izin verilmiş olmalıdır. Veritabanını oluşturma izni olan bir SQL oturum açma hesabına ihtiyacınız vardır.

## Sunucu kurulum paketini çalıştırın {#run-the-server-installer}

Sunucuda `Botream-Server-<version>.msi` dosyasını çalıştırın. Sihirbazda şu sayfalar bulunur:

1. **Welcome** — **Next** düğmesine tıklayın.
2. **Destination Folder** — kurulum klasörü. Varsayılan: `C:\Program Files\Botream Server`.
3. **Port** — tarayıcıların ve ajanların Botream'e ulaşmak için kullandığı port (varsayılan 3000). Kurulum bu portu Windows Güvenlik Duvarı'nda açar. 3000 başka bir uygulama tarafından kullanılıyorsa başka bir port seçin.

   ```figure
   server-port
   Port sayfası: başka bir uygulama kullanmıyorsa 3000.
   ```

4. **Database** — SQL Server'ın nerede olduğu:

   | Seçenek | Ne zaman | Sonraki sayfa |
   |---|---|---|
   | **On this computer** | SQL Server bu makinede kurulu | Örneği ve oturum açma yöntemini sorar |
   | **On another computer** | SQL Server ağdaki başka bir makinede | Adresi, portu ve SQL oturum açma hesabını sorar |
   | **Decide later, in the browser** | Bağlantıyı daha sonra girmek istiyorsunuz | Doğrudan kuruluma geçer |

   ```figure
   server-database
   Database sayfası.
   ```

5. Seçiminize ait veritabanı ayrıntıları (aşağıya bakın).
6. **Ready to install** — **Install** düğmesine tıklayın.
7. Son sayfada **Open Botream in the browser to finish the setup** seçeneğini işaretli bırakın ve **Finish** düğmesine tıklayın. İlk çalıştırma kurulumu tarayıcıda açılır.

   ```figure
   server-finish
   Kutuyu işaretli bırakın: ilk çalıştırma kurulumu tarayıcıda açılır.
   ```

### Bu bilgisayardaki SQL Server {#sql-server-on-this-computer}

```figure
server-local-sql
Windows hesabınızla kurulum, veritabanını ve Botream için bir SQL oturum açma hesabı oluşturur.
```

- **Instance:** Kurulu örnekler listelenir; kullanılacak olanı seçin.
- **Database:** Veritabanı adı (varsayılan `Botream`). Yoksa oluşturulur.
- Oturum açma yöntemi:
  - **My Windows account:** Windows hesabınız bu SQL Server üzerinde sysadmin olmalıdır. Kurulum veritabanını ve rastgele parolalı, veritabanının sahibi olan bir `botream` SQL oturum açma hesabı oluşturur. Kapalıysa TCP/IP'yi ve SQL Server oturum açmalarını açar; bunun için SQL Server bir kez yeniden başlatılır.
  - **A SQL Server login:** Mevcut bir SQL oturum açma hesabının adını ve parolasını girersiniz.
- **Test connection** bağlantıyı dener; **Next** aynı denetimi çalıştırır.

Bu makinede SQL Server yoksa sihirbaz bunu belirtir. Önce SQL Server'ı kurun veya diğer seçeneklerden birini kullanın.

### Başka bir bilgisayardaki SQL Server {#sql-server-on-another-computer}

```figure
server-remote-sql
Ağdaki bir SQL Server: adresi, veritabanı ve veritabanını oluşturabilen bir SQL oturum açma hesabı.
```

- **Server:** Makine adı veya IP adresi. **Port:** varsayılan 1433. Adlandırılmış bir örnek için örnek adı yerine o örneğin sabit TCP portunu girin.
- **Database:** Veritabanı adı (varsayılan `Botream`). Yoksa oluşturulur.
- **SQL login** / **Password:** Veritabanını oluşturma izni olan bir SQL oturum açma hesabı.
- **Trust the server's certificate:** Şirket ağındaki SQL Server'lar için genellikle işaretli bırakılır.
- **Test connection** bağlantıyı dener.

## Tarayıcıda ilk çalıştırma kurulumu {#first-run-setup-in-the-browser}

Kurulum bittiğinde tarayıcıda `http://localhost:<port>` açılır.

> **Uyarı:** İlk çalıştırma kurulumu yalnızca **sunucunun kendisindeki** bir tarayıcıda çalışır. Ağdan gelen kurulum istekleri reddedilir; kurulum tamamlanana kadar diğer bilgisayarlar **Botream is not set up yet** mesajını görür.

Kurulum üç adımdan oluşur: **Database**, **Administrator** ve **Done**.

1. **Database**
   - Veritabanını kurulum paketinde seçtiyseniz sayfa hazırlanan bağlantıyı (**Server**, **Database**, **SQL login**) gösterir ve denetler; siz de **Next** düğmesine tıklarsınız. **Use a different SQL Server** başka bir sunucu girmenizi sağlar.
   - **Decide later, in the browser** seçeneğini seçtiyseniz **Server**, **Port**, **Database**, **SQL login** ve **Password** bilgilerini girer, **Test connection** ve ardından **Next** düğmesine tıklarsınız. Veritabanı ve tabloları oluşturulur.

   ![Kurulum paketinin hazırladığı bağlantıyla Database adımı](images/tr/setup-database.png "Adım 1: kurulum paketinin hazırladığı bağlantı denetlenir.")

2. **Administrator** — tam erişime sahip ilk hesap: **Username** (en az 3 karakter), **Email**, **Password** (en az 8 karakter) ve **Repeat password**. **Finish setup** düğmesine tıklayın.

   ![Administrator adımı](images/tr/setup-administrator.png "Adım 2: ilk yönetici hesabı.")

3. **Done** — sayfa iki anahtarı **yalnızca bir kez** gösterir:
   - **Agent registration token** — ajanları kurarken girersiniz. Yöneticiler bunu daha sonra **Administration → Agents → Install an agent** altında yeniden görüntüleyebilir.
   - **Encryption key** — kasalardaki parolaları, e-posta parolasını ve yapay zekâ anahtarını şifreler. Bir kopyasını güvenli bir yerde saklayın: yeniden kurulumda saklanan parolaları okumak için gereklidir.

   ![İki anahtarla Done adımı](images/tr/setup-done.png "Adım 3: iki anahtarı da not edin; bir daha gösterilmezler.")

**Open Botream** düğmesine tıklayın. Sunucu yeniden başlatma gerektirmeden normal çalışmaya geçer ve yönetici hesabıyla oturum açabilirsiniz. Diğer kullanıcılar **Administration → Users** altında eklenir ([Kullanıcılar ve roller](users-roles.html)).

Diğer bilgisayarlardan adres `http://<server-name>:<port>` şeklindedir.

> **Not:** Veritabanında zaten Botream verileri varsa (örneğin yeniden kurulumdan sonra), **Administrator** adımı **Keep the existing accounts** seçeneğini ve **Encryption key of the previous installation** için bir alan sunar. Bkz. [Yükseltme, yedekleme ve kaldırma](upgrade-backup.html#move-or-restore-the-server).

## Sessiz kurulum {#silent-installation}

Yazılım dağıtım araçları için kurulum paketini yükseltilmiş bir komut isteminden çalıştırın:

```powershell
# Database chosen later, in the browser
msiexec /i Botream-Server-<version>.msi /qn PORT=3000

# SQL Server on this machine
msiexec /i Botream-Server-<version>.msi /qn SQLMODE=local [SQLINSTANCE=SQLEXPRESS] [SQLDATABASE=Botream] [SQLUSER=.. SQLPASSWORD=..]

# SQL Server on another machine
msiexec /i Botream-Server-<version>.msi /qn SQLMODE=remote SQLSERVER=sql01 [SQLPORT=1433] [SQLDATABASE=Botream] SQLUSER=.. SQLPASSWORD=.. [SQLTRUSTCERT=0]
```

| Özellik | Anlamı |
|---|---|
| `PORT` | Web uygulamasının ve ajanların portu (varsayılan 3000) |
| `SQLMODE` | `local` (bu makine) veya `remote` (başka bir makine); daha sonra tarayıcıda karar vermek için belirtmeyin |
| `SQLINSTANCE` | Yerel örnek adı, ör. `SQLEXPRESS` |
| `SQLSERVER`, `SQLPORT` | Uzak SQL Server'ın adı veya adresi ve portu (varsayılan 1433) |
| `SQLDATABASE` | Veritabanı adı (varsayılan `Botream`) |
| `SQLUSER`, `SQLPASSWORD` | SQL oturum açma hesabı |
| `SQLTRUSTCERT` | SQL Server'ın sertifikasına güvenmeyi bırakmak için `0` (varsayılan `1`) |

`SQLMODE=local` kullanıldığında ve `SQLUSER` verilmediğinde kurulum, kurulumu çalıştıran Windows hesabıyla bağlanır; bu hesap örnek üzerinde sysadmin olmalıdır.

Sessiz kurulumdan sonra ilk yönetici hesabını oluşturmak için sunucuda `http://localhost:<port>` adresini açın.

## Hizmet, dosyalar ve portlar {#service-files-and-ports}

| Ne | Nerede |
|---|---|
| Program | `C:\Program Files\Botream Server` |
| Ayarlar ve gizli bilgiler | `C:\ProgramData\Botream\Server\server.json` |
| Günlükler | `C:\ProgramData\Botream\Server\logs` (her gün için bir dosya, 14 gün saklanır) |
| Windows hizmeti | `BotreamServer`, Local Service olarak çalışır, otomatik başlar |
| Güvenlik duvarı kuralı | **Botream Server**, seçilen portta gelen TCP |

Hizmet, sunucu işlemi beklenmedik şekilde durursa onu kendiliğinden yeniden başlatır. Sunucu başladığında SQL Server henüz hazır değilse sunucu yeniden denemeye devam eder.

### Portlar {#ports}

| Port | Yön | Kullanan |
|---|---|---|
| Botream portu (varsayılan 3000) | Sunucuya gelen | Tarayıcılar (web uygulaması ve API) ve ajanlar (canlı bağlantı) |
| SQL Server portu (varsayılan 1433) | Sunucudan SQL Server'a | Yalnızca SQL Server başka bir makinedeyse |

Bağlantıyı sunucuya ajanlar açar; ajan makinelerine dışarıdan hiçbir şey bağlanmaz.

## Yapılandırma {#configuration}

İlk çalıştırma kurulumu `C:\ProgramData\Botream\Server\server.json` dosyasını yazar. Dosya şunları içerir:

| Anahtar | İçerik |
|---|---|
| `DATABASE_URL` | SQL Server bağlantısı |
| `JWT_ACCESS_SECRET` | Oturum açma belirteçlerini imzalayan gizli anahtar |
| `CREDENTIAL_ENCRYPTION_KEY` | Saklanan parolaların şifreleme anahtarı |
| `AGENT_REGISTRATION_TOKEN` | Ajanların bağlanırken sunduğu belirteç |

Aynı adlara sahip ortam değişkenleri dosyadan önceliklidir. Geri kalan her şey — yeni ajanların onaylanması, geçmişin saklanması, self-healing (kendi kendini onarma), e-posta, yapay zekâ — web uygulamasında **Administration → Settings** altında yapılandırılır ([Ayarlar](settings.html)).

Botream bir ters vekil sunucunun (reverse proxy, örneğin HTTPS için) arkasında yayımlanıyorsa dosyaya şu anahtarları ekleyin:

| Anahtar | İçerik |
|---|---|
| `TRUST_PROXY` | `true` ya da vekil sunucunun virgülle ayrılmış adresleri: sunucu bu durumda istemcinin adresini ve protokolünü vekilin `X-Forwarded-For` / `X-Forwarded-Proto` başlıklarından alır; oturum açma sınırları, denetim kaydı ve güvenli çerezler için. Tarayıcılar doğrudan bağlanıyorsa eklemeyin. |
| `COOKIE_SECURE` | `true`, oturum çerezini yalnızca HTTPS üzerinden gönderir. HTTPS üzerinden gelen isteklerde kendiliğinden ayarlanır. |

Sunucu her yanıtta tarayıcı güvenlik başlıklarını (içerik güvenliği ilkesi, başka sitelerin çerçeve içinde açmasına izin vermeme, HTTPS'te HSTS) gönderir.

> **Uyarı:** `server.json` dosyasını SQL veritabanıyla birlikte yedekleyin. İçindeki şifreleme anahtarı olmadan kasalardaki parolaların şifresi çözülemez. Bkz. [Yükseltme, yedekleme ve kaldırma](upgrade-backup.html).

## HTTPS {#https}

Sunucu, seçilen portta düz HTTP üzerinden dinler. Ajanlar veya kullanıcılar sunucuya güvenmediğiniz ağlar üzerinden ulaşıyorsa Botream'i HTTPS arkasında yayınlayın ve ajanlara `https://` adresini girin. Görevlerin kasalardan okuduğu kimlik bilgileri ajanların bağlantısı üzerinden iletilir; bu nedenle üretim ortamında sunucu ile ajanlar arasında HTTPS kullanın.

## Kurulumu kontrol edin {#check-the-installation}

- **Administration → System health**, veritabanı gidiş-dönüş süresini, zamanlayıcının durumunu ve son hatasını ve bağlı ajanları gösterir.
- `GET /api/system/health`, izleme sisteminiz için en düşük düzeyde, herkese açık bir yoklama uç noktasıdır.

## Sorun giderme {#troubleshooting}

| Belirti | Olası neden ve çözüm |
|---|---|
| Kurulum sayfası başka bir bilgisayardan açılmıyor | İlk çalıştırma kurulumu yalnızca sunucunun kendi tarayıcısında çalışır: sunucuda `http://localhost:<port>` adresini açın. |
| Web uygulamasına ağdan ulaşılamıyor | `BotreamServer` hizmetinin çalıştığını ve portun aradaki her güvenlik duvarında açık olduğunu kontrol edin. |
| Sihirbazdaki SQL bağlantı testi başarısız oluyor | TCP/IP'nin ve SQL Server kimlik doğrulamasının açık olduğunu, portun doğru olduğunu ve oturum açma hesabının veritabanı oluşturabildiğini kontrol edin. |
| Sunucu başlıyor ancak oturum açma başarısız oluyor veya hata gösteriyor | `C:\ProgramData\Botream\Server\logs` altındaki günlüklere bakın. SQL Server henüz hazır değilse hizmet kendiliğinden yeniden dener. |
| Zamanlanmış görevler çalışmıyor | Zamanlayıcı sunucunun içinde çalışır: **Administration → System health** durumunu ve son hatasını gösterir. |

Sonraki adım: [Ajanları kurun](install-agent.html).
