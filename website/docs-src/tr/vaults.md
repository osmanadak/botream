# Kasalar ve kimlik bilgileri

Kasalar, görevlerinizin oturum açarken kullandığı kullanıcı adlarını ve parolaları saklar: parolalar şifrelenir, hiç kimseye gösterilmez ve bir ajana yalnızca onlara ihtiyaç duyan bir görevi çalıştırırken verilir.

## Kasalar ve kimlik bilgileri {#vaults-and-credentials}

- Bir **kasa**, kimlik bilgilerini gruplar; örneğin *Production* veya *Test systems*.
- Bir **kimlik bilgisi** bir kasada bulunur ve bir **Name**, bir **Username**, bir **Password** ve bir **Description** değerine sahiptir. Görevler ona kasa adı ve kimlik bilgisi adıyla başvurur.

Kullanabileceğiniz kasaları görmek için **Vaults**'u açın. Bir kasanın kimlik bilgilerini, kullanıcı adları ve son güncellenme zamanlarıyla listelemek için soldan kasayı seçin. Parola sütunu her zaman nokta gösterir.

## Kasa ve kimlik bilgisi oluşturma {#create-vaults-and-credentials}

Kasaları ve kimlik bilgilerini yalnızca yöneticiler oluşturur ve değiştirir.

1. **New vault**'a tıklayın, bir ad ve açıklama girin ve kaydedin.
2. Kasayı seçin ve **New credential**'a tıklayın.
3. **Name** (görevler bunu kullanır; tırnak işaretlerine ve ters tırnaklara izin verilmez), **Username**, **Password** ve isteğe bağlı bir **Description** girin, ardından **Create**'e tıklayın.

Bir kimlik bilgisini değiştirmek için menüsünü açın ve **Edit or replace password**'ü seçin. Kayıtlı parolayı korumak için **Password** alanını boş bırakın. Kasanın kendi menüsü **Rename or describe** ve **Delete vault** seçeneklerini sunar.

> **Uyarı:** Bir kasayı silmek tüm kimlik bilgilerini siler. Bir kimlik bilgisini silmek veya onu ya da kasasını yeniden adlandırmak, onu kullanan görevlerin siz güncelleyene kadar başarısız olmasına yol açar.

## Bir kasayı kimler kullanabilir {#who-can-use-a-vault}

| Yetki | Erişim |
|------|--------|
| **Manage vaults** (varsayılan olarak Admin) | Tüm kasalar: kasa ve kimlik bilgisi oluşturma, değiştirme ve silme ile erişim izni verme. |
| **Use every vault** (varsayılan olarak Developer) | Tüm kasaları kullanma: kimlik bilgisi adlarını ve kullanıcı adlarını görme ve bunları okuyan görevleri çalıştırma. |
| Yukarıdaki ikisi olmadan **Run tasks** (varsayılan olarak Runner) | Yalnızca kendilerine veya rollerinden birine erişim izni verilen kasaları kullanma. |
| Hiçbiri (varsayılan olarak User) | Erişim yok. |

Erişim izni vermek için kasayı seçin ve **Access**'e tıklayın (yalnızca **Manage vaults**). **Access to** *kasa* çekmecesinde **Add role or user**'a tıklayın, bir rol veya kullanıcı seçin ve **Use** işaretli kalsın, ardından **Save**'e tıklayın. Boş bir liste, kasayı yalnızca **Manage vaults** veya **Use every vault** yetkisine sahip kullanıcıların kullanabileceği anlamına gelir. Birden fazla rolü olan bir kullanıcı, bu rollerden herhangi birine izin verilen kasaları kullanabilir.

Bir erişim izni her zaman *kullanım* anlamına gelir: o rol veya kullanıcı tarafından başlatılan görevler kasanın kimlik bilgilerini okuyabilir. Bir yönetici dışında hiç kimse kimlik bilgisi ekleyemez, değiştiremez veya silemez ve hiç kimse kayıtlı bir parolayı görüntüleyemez.

## Bir görevde kimlik bilgisi kullanma {#use-a-credential-in-a-task}

Bir kimlik bilgisini `set --type:credential` ile bir değişkene okuyun, ardından `Username` ve `Password` özelliklerini kullanın:

```botream
set --name:erp --type:credential --vault:"Production" --credential:"ERP Bot"
browser --action:open --url:"https://erp.example.com/login" --output:web
capture --browser:$web$ --action:settext --dompath:"//input[@id='user']" --value:$erp.Username$
capture --browser:$web$ --action:settext --dompath:"//input[@id='password']" --value:$erp.Password$
capture --browser:$web$ --action:click --dompath:"//button[@type='submit']"
```

Özellikler panelinde **vault** ve **credential** alanları, kullanabileceğiniz kasaları ve kimlik bilgilerini içeren seçiciler sunar.

> **İpucu:** **Vaults** sayfasında, bir kimlik bilgisinin yanındaki kopyalama düğmesi ilgili `set --type:credential` satırını panoya kopyalar.

[mail](cmd:mail) gibi bir kimlik bilgisi değişkeni alan komutlar onu doğrudan kabul eder, örneğin `--credential:$mailbox$`.

### E-posta hesapları {#email-accounts}

[mail](cmd:mail) komutu hesabını kendisi sorar: özellikler panelinde **vault** ve **credential** alanlarından kasayı ve kimlik bilgisini seçin (bu alanlar zorunlu alanlarla birlikte gösterilir); komut o kimlik bilgisinin kullanıcı adı ve parolasıyla oturum açar. Ayrı bir `set` satırı gerekmez ve parola görevde hiçbir zaman görünmez:

```botream
mail --action:send --smtp:"smtp.gmail.com" --port:587 --vault:"Mail" --credential:"Robot mailbox" --from:"robot@company.com" --to:"team@company.com" --subject:"Report" --body:"The report is attached" --attachment:"C:\Reports\daily.pdf"
mail --action:read --server:"imap.gmail.com" --vault:"Mail" --credential:"Robot mailbox" --subject:"Invoice" --output:messages
```

Kimlik bilgisinin kullanıcı adı olarak e-posta adresini (veya hesabın kullanıcı adını) kaydedin. Gmail, Outlook.com ve Yahoo, programlardan gelen normal parolayı kabul etmez: hesapta iki adımlı doğrulamayı açın ve bunun yerine bir **uygulama parolası** kaydedin. Parolayla oturum açmanın kapalı olduğu Microsoft 365 posta kutuları, bir uygulama kaydıyla `--authtype:oauth2` kullanır; bkz. [mail](cmd:mail). Oturum açmadan posta kabul eden bir aktarma (relay) sunucusu kimlik bilgisi gerektirmez (`--authtype:none`).

Sunucu oturum açmayı reddederse hata bunu söyler ve komut `--retry` ile tekrarlanmaz, çünkü art arda başarısız denemeler hesabı kilitleyebilir.

### Parola ne zaman okunur {#when-the-password-is-read}

Ajan, `set --type:credential` komutu çalıştığında kimlik bilgisini sunucudan ister. Sunucu onu yalnızca şu koşullarda teslim eder:

- ajan o çalıştırmayı yürütüyor ve çalıştırma devam ediyorsa ve
- çalıştırmayı başlatan kullanıcı kasayı kullanabiliyorsa. Zamanlanmış bir çalıştırma için bu, zamanlamayı oluşturan kullanıcıdır.

Aksi takdirde komut, *The user who started the execution has no access to vault 'Production'* gibi bir mesajla başarısız olur.

## Parolalar nasıl korunur {#how-passwords-are-protected}

- **Bekleme sırasında şifrelenir**: AES-256-GCM ile. Anahtar kurulum sırasında sunucuda belirlenir; sunucuyla birlikte yedekleyin, çünkü kayıtlı parolalar o olmadan okunamaz. Bkz. [Yükseltme ve yedekleme](upgrade-backup.html).
- **Asla gösterilmez**: hiçbir sayfa ve hiçbir API bir parolayı döndürmez, yöneticilere bile. Bir parola yalnızca değiştirilebilir.
- **Günlüklerde maskelenir**: ajan, okuduğu her parolayı günlük satırlarında, hata mesajlarında, catch'in hata değişkeninde ve görev çıktılarında `***` ile değiştirir. [Hata ayrıntılarında](running-tasks.html#failure-details) ve hata ayıklayıcıda gösterilen değişkenler de maskelenir.
- **Yalnızca çalışırken gönderilir**: ajanlar bir parolayı yalnızca onu isteyen çalıştırma sırasında alır.

> **Not:** Kimlik bilgilerinin ağda hiçbir zaman düz metin olarak dolaşmaması için üretim ortamında sunucu, tarayıcılar ve ajanlar arasında HTTPS kullanın. Bkz. [Sunucuyu kurma](install-server.html).

## Denetim {#audit}

Her kasa ve kimlik bilgisi değişikliği, her erişim izni değişikliği ve bir kimlik bilgisini okumaya yönelik her girişim, parola olmadan [denetim kaydına](monitoring.html#audit-log) işlenir:

| Eylem | Ne zaman |
|--------|------|
| Vault create / update / delete | Bir kasa oluşturulduğunda, yeniden adlandırıldığında veya açıklaması değiştirildiğinde ya da silindiğinde. |
| Vault permissions change | Bir kasanın erişim listesi kaydedildiğinde. |
| Credential create / update / delete | Bir kimlik bilgisi oluşturulduğunda, değiştirildiğinde veya silindiğinde. |
| Credential access | Bir ajan bir çalıştırma için kimlik bilgisini okuduğunda. |
| Credential access denied | Bir çalıştırma, kullanmasına izin verilmeyen bir kimlik bilgisini istediğinde. |
