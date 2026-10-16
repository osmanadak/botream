/**
 * Turkish texts of the server's fixed error messages. They are looked up dynamically by
 * getErrorMessage() (utils/apiError.ts), so the checker lists them as unused.
 */
const tr: Record<string, string> = {
  // General (utils/errors.ts, error handler, authentication)
  'Authentication required': 'Kimlik doğrulaması gerekli',
  'You do not have permission to perform this action': 'Bu işlemi yapma izniniz yok',
  'Resource not found': 'Kaynak bulunamadı',
  'Request validation failed': 'İstek doğrulanamadı',
  'Internal server error': 'Sunucu hatası',
  'A record with the same unique value already exists': 'Aynı benzersiz değere sahip bir kayıt zaten var',
  'Invalid or expired access token': 'Erişim belirteci geçersiz veya süresi dolmuş',
  'Invalid or expired refresh token': 'Yenileme belirteci geçersiz veya süresi dolmuş',
  'No refresh token': 'Yenileme belirteci yok',
  'Invalid username or password': 'Kullanıcı adı veya parola geçersiz',
  'Too many failed sign-ins. Try again in a minute.': 'Çok fazla başarısız giriş denemesi. Bir dakika sonra yeniden deneyin.',
  'Too many failed sign-ins. Try again in a few minutes.': 'Çok fazla başarısız giriş denemesi. Birkaç dakika sonra yeniden deneyin.',
  'Only members of the Admin role can give the Admin role': 'Admin rolünü yalnızca Admin rolünün üyeleri verebilir',
  'Only members of the Admin role can change Admin accounts': 'Admin hesaplarını yalnızca Admin rolünün üyeleri değiştirebilir',
  'Only members of the Admin role can deactivate Admin accounts': 'Admin hesaplarını yalnızca Admin rolünün üyeleri devre dışı bırakabilir',
  'Only members of the Admin role can change the Admin role': 'Admin rolünü yalnızca Admin rolünün üyeleri değiştirebilir',
  'Only members of the Admin role can change the directory (LDAP) settings': 'Dizin (LDAP) ayarlarını yalnızca Admin rolünün üyeleri değiştirebilir',
  'Only members of the Admin role can upload agent installers': 'Ajan kurulum paketlerini yalnızca Admin rolünün üyeleri yükleyebilir',
  'Enter the bind password again when changing the directory server or the bind account':
    'Dizin sunucusunu veya bağlanma hesabını değiştirirken bağlanma parolasını yeniden girin',
  'Enter the SMTP password again when changing the mail server or the user name': 'Posta sunucusunu veya kullanıcı adını değiştirirken SMTP parolasını yeniden girin',
  'Enter the API key again when changing the AI address': 'Yapay zekâ adresini değiştirirken API anahtarını yeniden girin',
  'The directory server cannot be reached. Try again later or ask your administrator.':
    'Dizin sunucusuna ulaşılamıyor. Daha sonra yeniden deneyin veya yöneticinize başvurun.',
  'Your directory account has no access to Botream. Ask your administrator to add you to a Botream group.':
    'Dizin hesabınızın Botream erişimi yok. Yöneticinizden sizi bir Botream grubuna eklemesini isteyin.',

  // Agents and agent groups
  'This server serves no web app, so it cannot offer installers': 'Bu sunucu web uygulaması sunmuyor, bu yüzden yükleyici sunamaz',
  'Send the MSI as the request body (application/octet-stream)': 'MSI dosyasını istek gövdesi olarak gönderin (application/octet-stream)',
  'The file must be named Botream-Agent-<major>.<minor>.<patch>.msi': 'Dosyanın adı Botream-Agent-<major>.<minor>.<patch>.msi olmalı',
  'The file is not a Windows Installer package (.msi)': 'Dosya bir Windows Installer paketi (.msi) değil',
  "The installer's signature is missing or not valid: upload the .msi together with its .sig file from the same build":
    'Yükleyicinin imzası yok ya da geçerli değil: .msi dosyasını aynı derlemeden gelen .sig dosyasıyla birlikte yükleyin',
  'Agent not found': 'Ajan bulunamadı',
  'Agent group not found': 'Ajan grubu bulunamadı',
  'One or more agents do not exist': 'Bir veya daha fazla ajan mevcut değil',
  'No agent is online': 'Çevrimiçi ajan yok',
  'No approved agent is online': 'Çevrimiçi onaylı ajan yok',
  'All online agents are busy': 'Çevrimiçi ajanların tümü meşgul',
  'No agent of the group is online': 'Gruptaki ajanların hiçbiri çevrimiçi değil',
  'All online agents of the group are busy': 'Gruptaki çevrimiçi ajanların tümü meşgul',
  'Several agents are online: choose the one on your computer': 'Birden fazla ajan çevrimiçi: bilgisayarınızdakini seçin',
  'No agent you may capture on is online': 'Yakalama yapabileceğiniz çevrimiçi bir ajan yok',

  // Capture and screen pictures
  'The agent sent an invalid window list': 'Ajan geçersiz bir pencere listesi gönderdi',
  'The agent sent an invalid folder listing': 'Ajan geçersiz bir klasör listesi gönderdi',
  'The agent sent an invalid answer': 'Ajan geçersiz bir yanıt gönderdi',
  'The agent did not respond': 'Ajan yanıt vermedi',
  'Screenshot not found': 'Ekran görüntüsü bulunamadı',
  'This run has no screen picture': 'Bu çalıştırmanın ekran görüntüsü yok',

  // AI
  'The exploration is not waiting for an answer': 'Keşif bir yanıt beklemiyor',
  'Exploration not found': 'Keşif bulunamadı',
  'The model did not answer with an action': 'Model bir eylemle yanıt vermedi',
  'The agent could not do the step': 'Ajan adımı gerçekleştiremedi',
  'Only failed runs can be analyzed': 'Yalnızca başarısız çalıştırmalar analiz edilebilir',

  // Executions and debugging
  'Only Admins and Developers can debug tasks': 'Yalnızca Admin ve Developer kullanıcıları görevlerde hata ayıklayabilir',
  'Only Admins and Developers can run local copies': 'Yalnızca Admin ve Developer kullanıcıları yerel kopyaları çalıştırabilir',
  'This task is not in your local workspace. Pull or clone it first.': 'Bu görev yerel çalışma alanınızda değil. Önce alın veya kopyalayın.',
  'Push the task before running it': 'Çalıştırmadan önce görevi gönderin',
  'Run from here starts at a command of the main level: not inside if, loop or try, and not a disabled one':
    'Buradan çalıştır, ana düzeydeki bir komutla başlar: if, loop veya try içinde olmayan ve devre dışı olmayan bir komut',
  'Execution not found': 'Çalıştırma bulunamadı',
  'A debug run is paused and resumed in the editor': 'Hata ayıklama çalıştırması düzenleyicide duraklatılır ve sürdürülür',
  'The execution is already paused': 'Çalıştırma zaten duraklatıldı',
  'The execution is not paused': 'Çalıştırma duraklatılmadı',
  'The agent did not accept the request (the run may have moved on)': 'Ajan isteği kabul etmedi (çalıştırma ilerlemiş olabilir)',
  'The execution is not being debugged (it may have finished)': 'Çalıştırmada hata ayıklanmıyor (bitmiş olabilir)',

  // Folders, tasks and versions
  'Folder is not empty. Move or delete its tasks and subfolders first.': 'Klasör boş değil. Önce içindeki görevleri ve alt klasörleri taşıyın veya silin.',
  'Folder not found': 'Klasör bulunamadı',
  'A folder cannot be moved into itself or its subfolders': 'Bir klasör kendi içine veya alt klasörlerine taşınamaz',
  'Task not found': 'Görev bulunamadı',
  'This task has not been pushed yet': 'Bu görev henüz gönderilmedi',
  'This task has execution history or schedules and cannot be deleted': 'Bu görevin çalıştırma geçmişi veya zamanlamaları olduğu için silinemez',
  'This task is not cloned in your local workspace': 'Bu görev yerel çalışma alanınıza kopyalanmamış',
  'This task has schedules and cannot be removed': 'Bu görevin zamanlamaları olduğu için kaldırılamaz',
  'This task is not pulled': 'Bu görev alınmamış',
  "This task was never pushed: it exists only in its creator's local workspace":
    'Bu görev hiç gönderilmedi: yalnızca oluşturan kişinin yerel çalışma alanında var',
  'Version not found': 'Sürüm bulunamadı',
  'You have pulled this task: your local copy is already the editable one': 'Bu görevi aldınız: yerel kopyanız zaten düzenlenebilir olan',
  'Pull the task before changing it': 'Değiştirmeden önce görevi alın',

  // Global values
  'Global value not found': 'Genel değer bulunamadı',

  // Inbox (human tasks)
  'This task has no file': 'Bu görevin dosyası yok',
  'Someone else completed this task a moment ago': 'Bu görevi az önce başka biri tamamladı',

  // Mail
  'Mail is not configured: set the SMTP server and the sender address': 'Posta yapılandırılmamış: SMTP sunucusunu ve gönderen adresini ayarlayın',

  // Performance
  'Business unit not found': 'İş birimi bulunamadı',
  'The period is empty: "from" must be before "to"': 'Dönem boş: "from", "to" değerinden önce olmalı',

  // Queues
  'Queue not found': 'Kuyruk bulunamadı',
  'Only failed items can be retried': 'Yalnızca başarısız öğeler yeniden denenebilir',
  'The item does not exist or is being processed': 'Öğe mevcut değil veya işleniyor',
  'Only Admins and Developers can change queues': 'Yalnızca Admin ve Developer kullanıcıları kuyrukları değiştirebilir',
  'Item not found': 'Öğe bulunamadı',
  'The queue is busy, try again': 'Kuyruk meşgul, yeniden deneyin',

  // Schedules
  'Schedule not found': 'Zamanlama bulunamadı',
  'Choose an agent or an agent group, not both': 'Bir ajan veya bir ajan grubu seçin, ikisini birden değil',
  'Push the task before scheduling it: schedules run its public version': 'Zamanlamadan önce görevi gönderin: zamanlamalar görevin yayımlanmış sürümünü çalıştırır',
  'Choose an agent or an agent group to wake: "Any available agent" cannot be woken':
    'Uyandırılacak bir ajan veya ajan grubu seçin: "Any available agent" uyandırılamaz',

  // Triggers
  'Only webhook triggers have a token': 'Yalnızca webhook tetikleyicilerinin belirteci vardır',
  'Trigger not found': 'Tetikleyici bulunamadı',
  'The trigger is turned off': 'Tetikleyici kapalı',
  'Push the task first: triggers run its public version': 'Önce görevi gönderin: tetikleyiciler görevin yayımlanmış sürümünü çalıştırır',
  'Choose the agent that watches for the event (it also runs the task)': 'Olayı izleyecek ajanı seçin (görevi de o çalıştırır)',
  'This trigger runs on the agent that watches; it cannot use a group': 'Bu tetikleyici izleyen ajanda çalışır; grup kullanamaz',
  'Enter a key combination, e.g. Ctrl+Shift+F9': 'Bir tuş birleşimi girin, örn. Ctrl+Shift+F9',
  'A modifier is repeated': 'Bir değiştirici tuş tekrarlanıyor',
  'Add Ctrl, Alt, Shift or Win (only F-keys, Pause and Print Screen work alone)':
    'Ctrl, Alt, Shift veya Win ekleyin (yalnızca F tuşları, Pause ve Print Screen tek başına çalışır)',
  'Enter the folder to watch': 'İzlenecek klasörü girin',
  'Enter the IMAP server': 'IMAP sunucusunu girin',
  'Choose the vault': 'Kasayı seçin',
  'Choose the credential': 'Kimlik bilgisini seçin',
  'Enter a key combination': 'Bir tuş birleşimi girin',
  "Unknown modifier '{modifier}': use Ctrl, Alt, Shift or Win": "Bilinmeyen değiştirici tuş '{modifier}': Ctrl, Alt, Shift veya Win kullanın",
  "Unknown key '{key}': use a letter, a digit, F1–F24 or a named key such as Space or PageDown":
    "Bilinmeyen tuş '{key}': bir harf, rakam, F1–F24 ya da Space veya PageDown gibi adlı bir tuş kullanın",
  'Use 5 fields: minute hour day-of-month month day-of-week': '5 alan kullanın: dakika saat ayın-günü ay haftanın-günü',
  'Not a valid cron expression': 'Geçerli bir cron ifadesi değil',
  'server time, {zone}': 'sunucu saati, {zone}',

  // Users and roles
  'User not found': 'Kullanıcı bulunamadı',
  'Role not found': 'Rol bulunamadı',
  'Directory accounts sign in with their directory password; change it in the directory':
    'Dizin hesapları dizin parolalarıyla oturum açar; parolayı dizinde değiştirin',
  "The role of a directory account follows its groups (Settings → Directory); change the person's groups instead":
    'Dizin hesabının rolü gruplarına göre belirlenir (Ayarlar → Dizin); bunun yerine kişinin gruplarını değiştirin',
  'You cannot deactivate your own account': 'Kendi hesabınızı devre dışı bırakamazsınız',
  'You cannot change your own role': 'Kendi rolünüzü değiştiremezsiniz',
  'Username is already taken': 'Bu kullanıcı adı zaten alınmış',
  'Email is already in use': 'Bu e-posta zaten kullanılıyor',
  'At least one active Admin must remain': 'En az bir etkin Admin kalmalı',

  // Vaults and credentials
  'Each role and user can be listed only once': 'Her rol ve kullanıcı yalnızca bir kez listelenebilir',
  'Vault not found': 'Kasa bulunamadı',
  'Credential not found': 'Kimlik bilgisi bulunamadı',
  'You can use the credentials of this vault but not change them': 'Bu kasanın kimlik bilgilerini kullanabilirsiniz ancak değiştiremezsiniz',
  'The type of a vault cannot change while it has credentials': 'Kasada kimlik bilgileri varken kasanın türü değiştirilemez',
  'Only CyberArk vaults have connection settings': 'Bağlantı ayarları yalnızca CyberArk kasalarında olur',
  'A CyberArk vault needs its connection settings': 'Bir CyberArk kasası bağlantı ayarlarına ihtiyaç duyar',
  'Credentials of a CyberArk vault have no password: CyberArk keeps it': 'CyberArk kasasındaki kimlik bilgilerinin parolası yoktur: parolayı CyberArk saklar',
  'Enter where CyberArk finds the account (safe and object, or a query)': 'CyberArk’ın hesabı nerede bulacağını girin (safe ve nesne ya da bir sorgu)',
  'Only credentials of a CyberArk vault have a CyberArk lookup': 'CyberArk araması yalnızca CyberArk kasasındaki kimlik bilgilerinde olur',
  'Only credentials of a CyberArk vault can be tested': 'Yalnızca CyberArk kasasındaki kimlik bilgileri test edilebilir',
  'The client certificate cannot be opened: wrong password, or not a PFX (.pfx/.p12) file with its private key':
    'İstemci sertifikası açılamıyor: parola yanlış ya da dosya özel anahtarını içeren bir PFX (.pfx/.p12) dosyası değil',
  'The CA certificate cannot be read: paste a certificate in PEM format (-----BEGIN CERTIFICATE-----)':
    'CA sertifikası okunamıyor: PEM biçiminde bir sertifika yapıştırın (-----BEGIN CERTIFICATE-----)',

  // Setup
  'Finish the setup in a browser on the server itself (http://localhost)': 'Kurulumu sunucunun kendisindeki bir tarayıcıda tamamlayın (http://localhost)',
  'Setup is already running': 'Kurulum zaten çalışıyor',
  'Botream is not set up yet: open it in a browser on the server to finish the setup':
    'Botream henüz kurulmadı: kurulumu tamamlamak için sunucudaki bir tarayıcıda açın',
  'The installer did not prepare a database connection': 'Yükleyici bir veritabanı bağlantısı hazırlamadı',
  'Enter the SQL Server connection': 'SQL Server bağlantısını girin',
  'Create the administrator account': 'Yönetici hesabını oluşturun',
  'Letters, digits and _ only; cannot start with a digit': 'Yalnızca harf, rakam ve _; rakamla başlayamaz',
  'Enter the SQL login': 'SQL oturum açma adını girin',
  'The login cannot contain { or }': 'Oturum açma adı { veya } içeremez',
  'The password cannot contain { or }': 'Parola { veya } içeremez',

  // Field validation (issues of "Request validation failed")
  'Quotes and backticks are not allowed (the name is written in the DSL)': 'Tırnak ve ters tırnak kullanılamaz (ad DSL içinde yazılır)',
  'Password is required': 'Parola gerekli',
  'Use letters, digits and underscores, not starting with a digit (it is written $Global.Name$)':
    'Harf, rakam ve alt çizgi kullanın, rakamla başlamasın ($Global.Name$ olarak yazılır)',
  'Give the value when changing the type': 'Türü değiştirirken değeri de verin',
  'Enter a name': 'Bir ad girin',
  'Folder name is required': 'Klasör adı gerekli',
  'Task name is required': 'Görev adı gerekli',
  'Task name cannot contain \\ / : * ? " < > |': 'Görev adı \\ / : * ? " < > | içeremez',
  'Password must be at least 8 characters': 'Parola en az 8 karakter olmalı',
  'Password must be at most 128 characters': 'Parola en fazla 128 karakter olabilir',
  'Password must contain a letter': 'Parola bir harf içermeli',
  'Password must contain a digit': 'Parola bir rakam içermeli',
  'Username may only contain letters, digits, ".", "_" and "-"': 'Kullanıcı adı yalnızca harf, rakam, ".", "_" ve "-" içerebilir',
  'Username is required': 'Kullanıcı adı gerekli',
  'Describe what the task should do': 'Görevin ne yapması gerektiğini açıklayın',
  'Enter a schedule': 'Bir zamanlama girin',

  // License (messages with dates or numbers in them stay as the server wrote them)
  'Only members of the Admin role can see and change the license': 'Lisansı yalnızca Admin rolünün üyeleri görebilir ve değiştirebilir',
  'This is not a Botream license file (it is not JSON). Choose the .lic file you received.': 'Bu bir Botream lisans dosyası değil (JSON değil). Size gönderilen .lic dosyasını seçin.',
  'This is not a valid Botream license file.': 'Bu geçerli bir Botream lisans dosyası değil.',
  'The license signature is not valid: the file was changed or it was not issued for this Botream version. Upload the original .lic file.':
    'Lisans imzası geçersiz: dosya değiştirilmiş ya da bu Botream sürümü için düzenlenmemiş. Özgün .lic dosyasını yükleyin.',
  'The license file is empty': 'Lisans dosyası boş',
  'This is not a Botream license file (too large)': 'Bu bir Botream lisans dosyası değil (çok büyük)',
};

export default tr;
