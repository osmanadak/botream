# Kullanıcılar ve roller

Botream'de oturum açan her kişinin tam olarak bir role sahip bir kullanıcı hesabı vardır; rol, kişinin hangi sayfaları göreceğini ve sunucunun ona neler yapma izni vereceğini belirler.

## Roller {#roles}

Botream'in dört yerleşik rolü vardır. Rol ekleyemez veya rollerin yetkilerini değiştiremezsiniz; her kullanıcıya bir rol atarsınız.

| Rol | Tipik kullanıcı | Kısaca |
|------|--------------|----------|
| **Admin** | Platform yöneticisi | Kullanıcılar, ajanlar, kasalar, ayarlar ve denetim kaydı dahil her şey. |
| **Developer** | RPA geliştiricisi | Görev oluşturur, çalıştırır, hata ayıklar ve zamanlar; tüm kasaları kullanır. |
| **Runner** | Operatör | Görev çalıştırır ve kendi çalıştırmalarını takip eder; kendisine erişim izni verilen kasaları kullanır. |
| **User** | İş kullanıcısı | Oturum açabilir ve gösterge panelinin karşılama sayfasını görebilir; görevlere veya çalıştırmalara erişimi yoktur. |

### Her rol neler yapabilir {#what-each-role-can-do}

Bunlar sunucunun uyguladığı yetkilerdir. **Administration → Roles** sayfası aynı tabloyu gösterir.

| Yetenek | Admin | Developer | Runner | User |
|------------|:-----:|:---------:|:------:|:----:|
| Görev ve klasör oluşturma, düzenleme ve silme | Evet | Evet | – | – |
| Web ve masaüstü öğelerini yakalama | Evet | Evet | – | – |
| Görev çalıştırmalarını başlatma ve durdurma | Evet | Evet | Evet | – |
| Tüm çalıştırmaları ve canlı günlüklerini görme | Evet | Evet | – | – |
| Kendi başlattığı çalıştırmaları görme | Evet | Evet | Evet | – |
| Zamanlama oluşturma, değiştirme ve çalıştırma (API) | Evet | Evet | Evet | – |
| Web uygulamasındaki Schedules sayfası | Evet | Evet | – | – |
| Kasa oluşturma ve kasalara erişim izni verme | Evet | – | – | – |
| Kimlik bilgilerini kullanma | Tüm kasalar | Tüm kasalar | İzin verilen kasalar | – |
| Kimlik bilgisi ekleme, değiştirme ve silme | Evet | – | – | – |
| Kullanıcıları ve rolleri yönetme | Evet | – | – | – |
| Ajanları onaylama ve ajan gruplarını yönetme | Evet | – | – | – |
| Ayarlar, denetim kaydı, sistem sağlığı, performans raporu | Evet | – | – | – |
| Oturum açma ve gösterge panelini görme | Evet | Evet | Evet | Evet |

### Role göre sayfalar {#pages-per-role}

Menü yalnızca bir rolün açabileceği sayfaları gösterir:

| Sayfa | Roller |
|------|-------|
| **Dashboard** | Tümü (**User** rolü, çalıştırma rakamları olmayan bir karşılama sayfası görür) |
| **Tasks**, **Selector health**, **Schedules** | Admin, Developer |
| **Executions**, **Queues**, **Vaults**, **Command reference** | Admin, Developer, Runner |
| **Administration**: **Users**, **Roles**, **Agents**, **Settings**, **Performance**, **Audit log**, **System health** | Admin |

Runner rolündekiler görevleri başlatır ve zamanlamaları [API](api.html) üzerinden yönetir; web uygulamasında çalıştırmalarını **Executions** altında takip eder, kuyrukları görür ve kendilerine erişim izni verilen kasaları kullanır. Bkz. [Görevleri çalıştırma](running-tasks.html) ve [Kasalar ve kimlik bilgileri](vaults.html).

### Rol açıklamaları {#role-descriptions}

**Administration → Roles** sayfasında her rol kartı etkin kullanıcı sayısını ve bir açıklamayı gösterir. Açıklamayı değiştirmek için, örneğin şirketinizde rolü kimin aldığını belirtmek üzere, karttaki düzenleme düğmesine tıklayın.

## Kullanıcıları yönetme {#manage-users}

**Administration → Users**'ı açın. Liste her kullanıcının adını, kullanıcı adını ve e-postasını, **Role**, **Status** (**Active** veya **Inactive**) ve **Last login** değerlerini gösterir. Ada, kullanıcı adına veya e-postaya göre arama yapın.

### Kullanıcı ekleme {#add-a-user}

**Add user**'a tıklayın ve **New user** iletişim kutusunu doldurun:

| Alan | Kurallar |
|-------|-------|
| **Username** | En az 3 karakter: harfler, rakamlar, `.`, `_` ve `-`. Daha sonra değiştirilemez. |
| **Email** | Geçerli bir adres; her adres yalnızca bir kullanıcıya ait olabilir. |
| **First name**, **Last name** | İsteğe bağlı. |
| **Password** | Aşağıdaki parola ilkesine bakın. |
| **Role** | Dört rolden biri (varsayılan **Developer**). |
| **Active** | Kullanıcının oturum açıp açamayacağı. |

### Kullanıcıyı düzenleme {#edit-a-user}

Satırın menüsünde **Edit**'i seçin veya satıra çift tıklayın. Geçerli parolayı korumak için **New password** alanını boş bırakın.

Bir kullanıcının parolasını veya rolünü değiştirmek ya da onu devre dışı bırakmak, kullanıcının tüm cihazlardaki oturumunu anında kapatır.

> **Not:** Kendi rolünüzü değiştiremez veya kendi hesabınızı devre dışı bırakamazsınız; ayrıca her zaman en az bir etkin Admin kalmalıdır.

### Kullanıcıyı devre dışı bırakma {#deactivate-a-user}

Satırın menüsünde **Deactivate**'i seçin. Kullanıcının oturumu hemen kapatılır ve artık oturum açamaz. Kullanıcılar hiçbir zaman silinmez: başlattıkları çalıştırmalar ve denetim kayıtları gibi geçmişleri olduğu gibi kalır. Yeniden giriş yapabilmelerini sağlamak için kullanıcıyı düzenleyin ve **Active**'i açın.

## Dizin ile oturum açma (Active Directory / LDAP) {#directory-sign-in}

Kullanıcılar, Botream'in tuttuğu bir parola yerine Active Directory (veya başka bir LDAP dizini) kullanıcı adı ve parolalarıyla oturum açabilir. Bunu **Administration → Settings → Directory (LDAP)** altında ayarlayın:

| Ayar | Örnek | Notlar |
|---|---|---|
| **Sign in with directory accounts** | açık | Yerel hesaplar çalışmaya devam eder. |
| **Directory server** | `ldaps://dc01.company.local:636` | `ldaps://` (şifreli) önerilir. Boşlukla ayrılmış birden fazla sunucu: biri çalışmazsa sonraki denenir. |
| **Search base** | `DC=company,DC=local` | Kullanıcıların arandığı yer. |
| **Sign-in domain** | `company.local` | Active Directory: `ali`, `ali@company.local` olarak oturum açar. |
| **Lookup account** ve parolası | `CN=svc-botream,OU=Service,DC=company,DC=local` | Active Directory'de isteğe bağlı; diğer dizinler için gereklidir. |
| **User name attribute** | `sAMAccountName` | Diğer dizinlerin çoğunda `uid`. |
| **Admin / Developer / Runner / User groups** | `Botream Admins` | Virgülle ayrılmış grup adları veya noktalı virgülle ayrılmış tam DN'ler. **User groups** içinde `*`, her dizin kullanıcısının User olarak girmesine izin verir. |

- Kullanıcılar `ali`, `COMPANY\ali` veya `ali@company.local` olarak oturum açar. Parolayı dizin denetler; Botream onu asla saklamaz.
- İlk oturum açma Botream hesabını oluşturur (ad ve e-posta dizinden gelir). Her oturum açmada rol, gruplardan yeniden belirlenir: kişinin bulunduğu grupların en yüksek rolü (Active Directory'de iç içe gruplar dahil). Hiçbir grupta olmayan biri oturum açamaz.
- **Users** sayfasında dizin hesapları **Directory** etiketi taşır. Parolaları ve rolleri Botream'de değiştirilemez; **Deactivate** onları dışarıda tutar.
- Yerel bir hesap, aynı adlı bir dizin hesabı tarafından asla ele geçirilmez.
- Ayar kartındaki **Test sign-in**, kayıtlı ayarlarla bir hesabı dener ve hiçbir şey oluşturmadan gruplarını ve alacağı rolü gösterir.

> **İpucu:** Dizine ulaşılamadığında da oturum açabilmek için bir yerel Admin hesabı tutun.
## Parola ilkesi {#password-policy}

Parolalar:

- 8 ile 128 karakter uzunluğunda olmalı,
- en az bir harf içermeli,
- en az bir rakam içermelidir.

Parolalar yalnızca bcrypt özetleri olarak saklanır; yöneticiler dahil hiç kimse bunları okuyamaz.

## Oturum açma ve oturumlar {#signing-in-and-sessions}

- Kullanıcı adınız ve parolanızla oturum açın. Başarısız bir oturum açma denemesi, kullanıcı adının var olup olmadığını belirtmez.
- Oturum açma denemeleri dakika başına sınırlandırılır (varsayılan olarak 10); böylece parolalar hızlıca tahmin edilemez.
- Oturum açtıktan sonra tarayıcı kısa ömürlü bir erişim belirteci (varsayılan olarak 15 dakika) ve bunu arka planda yenileyen bir yenileme çerezi (varsayılan olarak 7 gün) tutar. Botream'i kullandığınız sürece, sekmeler arasında da oturumunuz açık kalır.
- Kullanıcı menüsündeki (sağ üst) **Sign out** oturumu sonlandırır.
- Daha önce kullanılmış bir yenileme belirteci yeniden sunulursa Botream onu çalınmış kabul eder: o kullanıcının tüm oturumlarını sonlandırır ve olayı denetim kaydına işler.

Belirteç ömürleri ve oturum açma hız sınırı, sunucunun yapılandırma dosyasının bir parçasıdır; bkz. [Sunucuyu kurma](install-server.html).

## Denetim {#audit}

Oturum açmalar (başarılı ve başarısız), oturum kapatmalar, yenileme belirtecinin yeniden kullanımı, kullanıcı oluşturma, değiştirme ve devre dışı bırakma ile rol açıklaması değişiklikleri [denetim kaydına](monitoring.html#audit-log) işlenir. Başarısız oturum açmalar nedeni içerir; örneğin bilinmeyen bir kullanıcı, yanlış bir parola, hiçbir grupta olmayan bir dizin hesabı veya ulaşılamayan bir dizin. Ayarlar sayfasındaki **Test sign-in** de kaydedilir.
