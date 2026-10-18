# Lisanslar

Botream lisansı, sunucunun görevleri ne zamana kadar çalıştırabileceğini ve onu kaç kişinin ve makinenin kullanabileceğini belirler. Yöneticiler lisansı **Administration → Licenses** altında yükler; lisans yoksa Botream 30 günlük deneme sürümü olarak çalışır.

## Lisans neyi sayar {#what-a-license-counts}

Bir lisansın bir bitiş tarihi ve üç sayısı vardır:

| Sayı | Kim veya ne bir koltuk kullanır |
|---|---|
| **Administrators** | Kullanıcıları ve rolleri yönetebilen her etkin kullanıcı (rollerinden herhangi biri üzerinden *Manage users and roles* izni). |
| **Bot Creators** | Admin rolünün üyeleri dışında, görevleri düzenleyebilen her etkin kullanıcı (*Edit tasks* izni). |
| **Runners** | Onaylanmış her **gözetimsiz robot** ajan: *Unattended robot* olarak kurulmuş bir makine. İş istasyonu ajanları koltuk kullanmaz. |

Admin rolünün üyeleri görevleri de düzenleyebilseler yalnızca bir Administrator koltuğu kullanır; her iki izne sahip diğer kullanıcılar hem bir Administrator hem de bir Bot Creator koltuğu kullanır. İş istasyonu ajanları (*Workstation* olarak kurulanlar) koltuk kullanmaz: görev yazarlarının görevleri denemesi içindir, bu yüzden yalnızca görev düzenleyen kullanıcıların elle başlattığı çalıştırmaları yürütür, zamanlamaları ve tetikleyicileri asla yürütmez (bkz. [Ajan kurun](install-agent.html)). Nasıl kurulduğunu bildirmeyecek kadar eski bir ajan, güncellenene kadar robot sayılır. Devre dışı bırakılmış kullanıcılar, yalnızca görev çalıştıran veya Gelen kutusunu kullanan kullanıcılar ve onay bekleyen, reddedilen ya da devre dışı bırakılan ajanlar koltuk kullanmaz.

Lisans, bitiş gününün sonuna kadar (UTC) geçerlidir.

## Sunucu anahtarı {#the-server-key}

Her lisans **tek bir sunucu** için düzenlenir. Her Botream sunucusunun, makinenin kimliğinden (Windows makine kimliği) üretilen, `7K3QD-M2XRA-9TV4N-HB8EW-C5GJP` gibi beş gruptan oluşan 25 karakterlik bir **sunucu anahtarı** vardır. Anahtar aynı makinede yeniden başlatma, yükseltme ve yeniden kurulumdan sonra değişmez; her başka makinede farklıdır.

Lisans almak için:

1. **Administration → Licenses** sayfasını açın ve **Server key** değerini kopyalama düğmesiyle kopyalayın.
2. Anahtarı lisanslarınızı düzenleyen kişiye gönderin.
3. Size gönderilen `.lic` dosyasını yükleyin. Dosya yalnızca anahtarını taşıdığı sunucuda çalışır.

Başka bir sunucuya kopyalanan lisans dosyası orada reddedilir. Veritabanı başka bir makineye taşındığında (örneğin yeni donanıma geri yüklenen bir yedek), eski makinede yüklenen lisanslar geçersiz sayılır ve yeni sunucu, kendi anahtarı için bir lisans yüklenene kadar deneme sürümü olarak çalışır. Botream'i başka bir makineye taşımayı planlıyorsanız yeni makinenin anahtarı için önceden lisans isteyin.

## Deneme sürümü {#the-trial}

Lisansı olmayan bir sunucu, ilk başlatıldığı andan itibaren kullanıcı ve ajan sınırı olmadan **30 günlük deneme sürümü** olarak çalışır. Yöneticiler uygulamanın üst kısmında kalan günleri gösteren bir şerit görür. Deneme süresi bittiğinde bir lisans yüklenene kadar görevler çalışmaz; geri kalan her şey çalışmaya devam eder.

Deneme süresinin başlangıcı mühürlenmiş olarak veritabanında ve sunucu makinesinde (`C:\ProgramData\Botream\Server\state.dat` ve kayıt defteri) saklanır ve en erken kopya geçerli sayılır; bu nedenle sunucuyu yeniden kurmak veya bir kopyayı silmek yeni bir deneme süresi başlatmaz. Sunucunun saatini geri almak da süreyi uzatmaz.

## Lisans yükleme {#uploading-a-license}

**Licenses** sayfasını yalnızca **Admin** rolünün üyeleri görür (bu bir izin değil, bir roldür: başka hiçbir role verilemez).

1. **Administration → Licenses** sayfasını açın.
2. **Browse…** düğmesine tıklayın ve size gönderilen `.lic` dosyasını seçin.
3. Botream dosyanın imzasını denetler ve içeriğini gösterir: müşteri, lisans kimliği, sunucu anahtarı, düzenlenme ve bitiş tarihleri ile üç sayı. Yeni lisans kullanımdakinden daha az koltuğa izin veriyorsa onay penceresi bunu belirtir.
4. **Install license** düğmesine tıklayın. Yeni lisans hemen geçerli olur; her yükleme geçmişte saklanır ve [denetim kaydına](monitoring.html) (`LICENSE_UPLOAD`) işlenir.

Dosya Botream lisansı değilse, düzenlendikten sonra değiştirilmişse (imza artık eşleşmez), başka bir Botream kurulumu için düzenlenmişse, başka bir sunucu için düzenlenmişse (sunucu anahtarı bu sunucununki değilse), lisansların tek sunucuya bağlanmasından önce oluşturulmuş eski bir lisanssa veya süresi zaten dolmuşsa reddedilir. İleti her iki sunucu anahtarını da gösterir; böylece doğru lisansı isteyebilirsiniz.

Sayfa, geçerli lisansı bir durumla — **Valid**, **Expires soon** (30 gün veya daha az), **Expired**, **Trial** ya da **Trial expired** —, kullanımdaki koltukları lisansın izin verdikleriyle birlikte ve yüklenen lisansları gösterir. Birden fazla lisans yüklendiyse, süresi dolmamış en yenisi geçerlidir.

## Lisansın süresi dolduğunda {#when-the-license-expires}

- Yöneticiler bitiş tarihinden 30 gün önce bir uyarı şeridi, tarih geçtikten sonra ise kırmızı bir şerit görür.
- Bitiş tarihinden sonra **çalıştırmalar başlamaz**: Run penceresi, hata ayıklama, API, zamanlamalar ve tetikleyiciler *"The Botream license expired on … An administrator can upload a new license under Administration → Licenses."* iletisiyle reddedilir. Herkes bu iletiyi çalıştırmaların başlatıldığı yerlerde görür; zamanlamalar ve tetikleyiciler reddedilen her çalıştırmayı son sonuçlarına kaydeder.
- Oturum açma, görevleri düzenleme ve yeni lisans yükleme çalışmaya devam eder. Yeni bir lisans yüklenir yüklenmez çalıştırmalar yeniden başlar.

## Koltuklar dolduğunda {#when-the-seats-are-used-up}

Kullanımdaki kullanıcılar ve ajanlar, daha küçük bir lisans yüklense bile her zaman çalışmaya devam eder. Yalnızca lisansı aşan **eklemeler** reddedilir; ileti ilgili sayıyı belirtir, örneğin *"The license allows 5 Bot Creators (users outside the Admin role who edit tasks) and 5 are in use."*:

- daha fazla etkin kullanıcının kullanıcıları yönetebileceği (Administrators) veya görevleri düzenleyebileceği (Bot Creators) şekilde bir kullanıcı oluşturmak, etkinleştirmek ya da bir kullanıcıya rol vermek;
- kullanıcıları için daha fazla koltuk gerekecekse bir role *Manage users and roles* veya *Edit tasks* iznini vermek;
- ilk kez ya da yeni gruplarla oturum açan ve bir koltuk gerektirecek bir dizin hesabı (oturum açma reddedilir);
- lisanstaki **Runners** sayısını aşacak şekilde bir robot ajanı onaylamak, onaylı bir robot ajanı yeniden etkinleştirmek, onay gerekmiyorsa yeni bir robot makinenin bağlanması veya onaylı bir iş istasyonunun robot olarak yeniden kurulması (ajan, bir koltuk boşalana kadar bağlanamaz).

Bir koltuğu boşaltmak için bir kullanıcıyı devre dışı bırakın, rollerinden birinden izni kaldırın ya da bir ajanı devre dışı bırakın veya reddedin.

## Lisans düzenleyenler için {#for-whoever-issues-licenses}

Lisanslar, sunucu veya ajan yükleyicilerinin parçası olmayan dahili bir araç olan **Botream License Generator** (`Botream-License-Generator.exe`) ile oluşturulur. Araç her dosyayı, oluşturulduğu bilgisayardan hiç çıkmayan bir özel anahtarla imzalar; sunucu yalnızca eşleşen açık anahtarı tutar.

Her lisans müşterinin **sunucu anahtarını** gerektirir: anahtarı formdaki **Server key** alanına yazın (tire ve boşluk isteğe bağlıdır; O, I ve L harfleri 0, 1 ve 1 olarak okunur) ya da komut satırında `--server-key` ile verin. Anahtar imzalanan içeriğin parçasıdır, bu yüzden dosyada sonradan değiştirilemez. Önerilen dosya adı anahtarın ilk grubunu içerir. Aracın nasıl derleneceği ve anahtarının nasıl yedekleneceği için depo README dosyasına bakın.
