# Yükseltme, yedekleme ve kaldırma

Robira'yı, daha yeni MSI'ı kurulu olanın üzerine çalıştırarak yükseltirsiniz; ajanlar ardından kendilerini günceller. Bu sayfa ayrıca neleri yedeklemeniz gerektiğini, bir sunucuyu nasıl geri yükleyeceğinizi veya taşıyacağınızı ve kaldırmanın geride neler bıraktığını da ele alır.

## Yükseltmeden önce {#before-you-upgrade}

1. SQL Server veritabanını ve `C:\ProgramData\Robira\Server\server.json` dosyasını yedekleyin (bkz. [Yedekleme](#back-up)). Yükseltme veritabanını günceller; yedek, geri dönüş yolunuzdur.
2. Önemli bir görevin veya zamanlamanın vadesinin gelmediği bir anı seçin: kurulum paketi çalışırken `RobiraServer` hizmetini durdurur ve sunucu yeniden çalışana kadar ajanlar sunucuya ulaşamaz.

## Sunucuyu yükseltin {#upgrade-the-server}

Yeni `Robira-Server-<version>.msi` dosyasını sunucuda, mevcut kurulumun üzerine çalıştırın.

- Port, veritabanı bağlantısı ve ayarlar korunur.
- Bekleyen veritabanı güncellemeleri sunucu başladığında otomatik olarak uygulanır. Ayrı bir geçiş adımı yoktur.
- Yeni sunucu MSI'ı uyumlu ajan kurulum paketini de içerir; bu nedenle sunucu çalışmaya başladığında ajanlar güncellenmeye başlar (aşağıya bakın).

Ardından **Administration → System health** sayfasını kontrol edin: veritabanının ve zamanlayıcının çalışıp çalışmadığını gösterir.

> **Not:** Yükseltme yalnızca **daha düşük** bir sürüm numarasının üzerine kurulur. Daha yeni bir sürümün üzerine daha eski bir paket kurmak reddedilir ("A newer version of Robira Server is already installed."). Daha eski bir sürüme dönmek için kaldırın, yükseltmeden önce aldığınız veritabanı yedeğini geri yükleyin ve eski paketi kurun.

## Ajanları güncelleyin {#update-agents}

Ajanlar otomatik olarak güncellenir:

- `RobiraAgent` hizmeti her 30 dakikada bir sunucuya daha yeni bir ajan kurulum paketi sunup sunmadığını sorar.
- Sunuyorsa ve çalışan bir görev yoksa ajan paketi indirir, bütünlüğünü doğrular ve sessizce kurar. Kurulumu başarısız olan bir sürüm 6 saat sonra yeniden denenir.
- Ayarlar ve ajan kimliği korunur.

**Administration → Agents** altındaki **Version** sütunu her ajanın sürümünü gösterir ve geride kalan ajanları **Update to** *sürüm* ile işaretler.

### Sunucuyu yükseltmeden daha yeni bir ajan sunun {#offer-a-newer-agent-without-upgrading-the-server}

Yalnızca ajanları güncellemek için **Administration → Agents → Install an agent** öğesini açın ve yeni `Robira-Agent-<version>.msi` dosyasını yüklemek için **Upload a newer version** düğmesine tıklayın. Bundan sonra sunucu bu paketi sunar ve ajanlar boşta olduklarında kurar. Alternatif olarak MSI'ı `<server installation folder>\web\downloads` klasörüne kopyalayın.

### Otomatik güncellemeleri kapatın {#turn-automatic-updates-off}

**Administration → Settings** altında **Update agents automatically** seçeneğini kapatın ([Ajan ayarları](settings.html#agents)). Ajanlar bu durumda siz güncelleyene kadar kendi sürümlerinde kalır.

### Bir ajanı elle güncelleyin {#update-an-agent-by-hand}

Yeni ajan MSI'ını makinede çalıştırın. Kaydedilmiş ayarlar korunur.

### Aynı sürüm numarası {#same-version-number}

Güncellemeler yalnızca **daha yüksek sürüm numarasına** sahip paketlerle çalışır. Aynı sürüm numarasına sahip yeni bir paket ne mevcut kurulumun üzerine kurulur ne de ajanlara otomatik olarak dağıtılır. Önce kurulu olanı kaldırın (bkz. [Kaldırma](#uninstall)), ardından yeni paketi kurun. Kaldırma sırasında ayarlar, veritabanı ve ajan kimliği korunur; bu nedenle yeniden kurulum bunları değişmemiş olarak bulur.

## Yedekleme {#back-up}

Robira verilerini iki yerde tutar. İkisini birlikte yedekleyin:

| Ne | Nerede | İçerir |
|---|---|---|
| SQL Server veritabanı | Varsayılan adı `Robira` | Görevler ve sürümleri, çalıştırmalar ve günlükler, zamanlamalar, kuyruklar, kullanıcılar ve roller, ajanlar, ayarlar, kasalar (parolalar şifrelenmiş), denetim kaydı |
| Sunucu ayarları dosyası | `C:\ProgramData\Robira\Server\server.json` | Veritabanı bağlantısı, şifreleme anahtarı, ajan kayıt belirteci, oturum açma gizli anahtarı |

> **Uyarı:** `server.json` içindeki şifreleme anahtarı olmadan kasalarda saklanan parolaların, e-posta parolasının ve yapay zekâ anahtarının şifresi çözülemez. Anahtar olmadan alınan bir veritabanı yedeği bu gizli bilgiler dışında her şeyi geri yükler. Anahtarın bir kopyasını (ilk çalıştırma kurulumunun sonunda da bir kez gösterilmişti) veritabanı yedeklerinden ayrı, güvenli bir yerde saklayın.

`server.json` gizli bilgiler içerir: yedeklerini yalnızca yöneticilerin okuyabileceği bir yerde saklayın.

### Veritabanını yedekleyin {#back-up-the-database}

Her zamanki SQL Server yedekleme yönteminizi kullanın; örneğin T-SQL ile tam yedekleme:

```sql
BACKUP DATABASE [Robira] TO DISK = N'D:\Backup\Robira.bak' WITH INIT;
```

SQL Server Express'te yedeklemeleri zamanlamak için SQL Server Agent yoktur; bunun yerine ifadeyi Windows Görev Zamanlayıcı'dan `sqlcmd` ile çalıştırın.

Veritabanının ne kadar büyüyeceği çoğunlukla çalıştırma geçmişine ve günlüklere bağlıdır. **Administration → Settings** altındaki **Keep execution history for** ve **Keep audit log for** bunu sınırlar ([Ayarlar](settings.html)).

### Ajan makineleri {#agent-machines}

Ajanlar görev verisi tutmaz. `C:\ProgramData\Robira\agent.json`, makinenin ajan kimliğini ve ayarlarını saklar; o makineye özel olarak korunur ve ajan kaldırıldığında da silinmez.

## Sunucuyu taşıyın veya geri yükleyin {#move-or-restore-the-server}

**Aynı makine:** Veritabanını geri yükleyin, `server.json` dosyasını `C:\ProgramData\Robira\Server` klasörüne geri koyun ve `RobiraServer` hizmetini başlatın.

**Yeni makine** (veya `server.json` kaybolduysa):

1. Veritabanı yedeğini SQL Server'a geri yükleyin.
2. Yeni sunucuya `Robira-Server-<version>.msi` paketini kurun ve o SQL Server'ı ve veritabanını seçin.
3. İlk çalıştırma kurulumunda veritabanı denetimi, veritabanında zaten Robira verileri bulunduğunu ve bunların korunduğunu bildirir.
4. **Administrator** adımında **Keep the existing accounts** seçeneğini işaretli bırakın ve **Encryption key of the previous installation** değerini girin. Bu anahtar olmadan saklanan parolalar (kasalar, e-posta, yapay zekâ anahtarı) okunamaz ve yeniden girilmeleri gerekir.
5. **Finish setup** düğmesine tıklayın. Kullanıcılar mevcut hesaplarıyla oturum açar.

Kurulum yeni bir **Agent registration token** oluşturur. Bu nedenle ajanların yeni belirtece ve değiştiyse yeni sunucu adresine ihtiyacı vardır: her ajanın tepsi simgesinden **Settings** öğesini açın, **Change as administrator** düğmesine tıklayın ve bunları girin ([Ajanları kurun](install-agent.html#change-the-server-address-or-token)).

## Kaldırma {#uninstall}

**Robira Server** veya **Robira Agent** uygulamasını Windows'ta **Settings → Apps** (veya **Control Panel → Programs and Features**) altından kaldırın.

| Kaldırılan | Sildikleri | Korudukları |
|---|---|---|
| **Robira Server** | Program, `RobiraServer` hizmeti ve güvenlik duvarı kuralı | `C:\ProgramData\Robira\Server` (ayarlar ve günlükler) ve SQL Server veritabanı |
| **Robira Agent** | Program, `RobiraAgent` hizmeti, tarayıcı eklentisi ilkesi ve kurulumun ayarladığı otomatik oturum açma | Makinenin ajan kimliği, `C:\ProgramData\Robira\agent.json` |

Ayarlar, veritabanı ve ajan kimliği yerinde kaldığı için yeniden kurulum bunları değişmemiş olarak bulur.

Robira'yı tamamen kaldırmak için sunucuda ve ajan makinelerinde `C:\ProgramData\Robira` klasörünü de silin ve veritabanını SQL Server'da kaldırın. Yeniden ihtiyaç duyabilirseniz önce bunları yedekleyin.
