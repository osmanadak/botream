/**
 * Turkish texts of the task editor: toolbar, blocks and code views, Ctrl+K quick add, command
 * palette, command help, recorder, AI task generator, version history and comparison.
 * Command names, actions, parameters and their descriptions stay in English on purpose.
 */
const tr: Record<string, string> = {
  // Toolbar
  'Public · v{version}': 'Genel · v{version}',
  'Read-only': 'Salt okunur',
  'Local clone of v{version}': 'v{version} sürümünün yerel klonu',
  'Local · pulled from v{version}': 'Yerel · v{version} sürümünden alındı',
  'Local · never pushed': 'Yerel · hiç gönderilmedi',
  'Fix the problems before saving': 'Kaydetmeden önce sorunları düzeltin',
  'No unsaved changes': 'Kaydedilmemiş değişiklik yok',
  'Runs your local copy': 'Yerel kopyanızı çalıştırır',
  'Runs public version {version}': '{version} genel sürümünü çalıştırır',
  'Not pushed': 'Gönderilmedi',
  'Unsaved changes': 'Kaydedilmemiş değişiklikler',
  'Fields to complete': 'Doldurulacak alanlar',
  '1 problem': '1 sorun',
  '{count} problems': '{count} sorun',
  'To complete': 'Tamamlanacak',
  Problems: 'Sorunlar',
  'No problems': 'Sorun yok',
  'Undo (Ctrl+Z)': 'Geri al (Ctrl+Z)',
  Undo: 'Geri al',
  'Redo (Ctrl+Y)': 'Yinele (Ctrl+Y)',
  Redo: 'Yinele',
  'Record what you do in Chrome and in Windows programs, and add it as commands':
    'Chrome’da ve Windows programlarında yaptıklarınızı kaydedin ve komut olarak ekleyin',
  History: 'Geçmiş',
  'Compare versions, or your local copy with a version': 'Sürümleri veya yerel kopyanızı bir sürümle karşılaştırın',
  'Run with the debugger: stop at breakpoints (F9), step, look at variables':
    'Hata ayıklayıcıyla çalıştırın: kesme noktalarında (F9) durun, adım adım ilerleyin, değişkenlere bakın',
  'Save to your local copy (Ctrl+S). Push to publish it.': 'Yerel kopyanıza kaydedin (Ctrl+S). Yayınlamak için gönderin.',

  // Layout
  '+{count} more': '+{count} tane daha',
  'blocks editor': 'blok düzenleyici',
  'code editor': 'kod düzenleyici',
  Commands: 'Komutlar',
  'command palette': 'komut paleti',
  'variables panel': 'değişkenler paneli',
  'Read-only. Pull the task to add or change commands.': 'Salt okunur. Komut eklemek veya değiştirmek için görevi alın.',
  Blocks: 'Bloklar',
  Code: 'Kod',
  'Add command': 'Komut ekle',
  'Read-only · F9 breakpoint': 'Salt okunur · F9 kesme noktası',
  'Del to delete · Ctrl+D to duplicate · Ctrl+/ to disable · F9 breakpoint':
    'Silmek için Del · çoğaltmak için Ctrl+D · devre dışı bırakmak için Ctrl+/ · F9 kesme noktası',
  'Ctrl+Space for suggestions · F2 to insert a variable · F9 breakpoint':
    'Öneriler için Ctrl+Space · değişken eklemek için F2 · F9 kesme noktası',
  Properties: 'Özellikler',
  'properties panel': 'özellikler paneli',

  // Blocks editor
  'Start building your task': 'Görevinizi oluşturmaya başlayın',
  'Drag a command from the left panel, or click one to add it here. Or start from a ready-made task:':
    'Sol panelden bir komut sürükleyin veya buraya eklemek için birine tıklayın. Ya da hazır bir görevle başlayın:',
  'This task has no commands yet.': 'Bu görevde henüz komut yok.',
  'Start from a template': 'Şablonla başla',
  'Generate with AI': 'Yapay zekâ ile oluştur',
  'Drag commands from the palette on the left, or press Ctrl+K and type what you need.':
    'Komutları soldaki paletten sürükleyin ya da Ctrl+K tuşlarına basıp ihtiyacınız olanı yazın.',
  'Web and desktop elements: select the block and click Capture in its properties, then click the element.':
    'Web ve masaüstü elementleri: bloğu seçin, özelliklerinde Yakala düğmesine tıklayın, sonra elemente tıklayın.',
  'Debug runs the task step by step: F9 sets a breakpoint on the selected block.':
    'Hata ayıklama görevi adım adım çalıştırır: F9 seçili bloğa kesme noktası koyar.',

  // Template gallery (editor and New task dialog)
  'Templates': 'Şablonlar',
  'To fill in before the first run': 'İlk çalıştırmadan önce doldurulacaklar',
  'Pick a template to see its blocks': 'Bloklarını görmek için bir şablon seçin',
  'Use template': 'Şablonu kullan',
  'The template could not be added': 'Şablon eklenemedi',
  'Template added: fill in the marked fields, then save · Ctrl+Z to undo': 'Şablon eklendi: işaretli alanları doldurun, sonra kaydedin · Geri almak için Ctrl+Z',
  'The template is added after the current commands.': 'Şablon mevcut komutların sonuna eklenir.',
  'Double-click a template to use it.': 'Kullanmak için bir şablona çift tıklayın.',
  'Excel & data': 'Excel ve veri',
  Web: 'Web',
  'Documents & AI': 'Belgeler ve yapay zekâ',
  'Work queues': 'İş kuyrukları',
  Approvals: 'Onaylar',
  // Templates (titles, descriptions, what to fill in); the DSL itself stays English.
  'Save PDF attachments of unread e-mails': 'Okunmamış e-postaların PDF eklerini kaydet',
  'Reads the unread e-mails with attachments, saves their PDF files into a folder and marks the e-mails as read.':
    'Ekli okunmamış e-postaları okur, PDF dosyalarını bir klasöre kaydeder ve e-postaları okundu olarak işaretler.',
  'The mail account (vault and credential) and the IMAP server on the mail blocks': 'Posta bloklarında posta hesabı (kasa ve kimlik bilgisi) ve IMAP sunucusu',
  'The folder for the attachments': 'Eklerin kaydedileceği klasör',
  'The subject to look for': 'Aranacak konu',
  'Type Excel rows into a web form': 'Excel satırlarını bir web formuna gir',
  'Reads the rows of an Excel sheet and fills in a web form for each row, then saves it.':
    'Bir Excel sayfasının satırlarını okur, her satır için bir web formunu doldurur ve kaydeder.',
  'The Excel file (a header row with Name, Email, Phone)': 'Excel dosyası (Name, Email, Phone sütunlu bir başlık satırı)',
  'The address of the form': 'Formun adresi',
  'The form fields and the Save button (Capture)': 'Form alanları ve Kaydet düğmesi (Yakala)',
  'Extract invoice fields from PDFs with AI': 'PDF faturalardan alanları yapay zekâ ile çıkar',
  'Reads every PDF invoice in a folder with AI (invoice number, date, supplier, total) and writes them into an Excel report.':
    'Bir klasördeki her PDF faturayı yapay zekâ ile okur (fatura no, tarih, tedarikçi, toplam) ve bir Excel raporuna yazar.',
  'The folder with the PDF invoices': 'PDF faturaların bulunduğu klasör',
  'The Excel report file': 'Excel rapor dosyası',
  'An AI model in Settings → AI': 'Ayarlar → Yapay zekâ altında bir model',
  'Copy a web page table into Excel': 'Bir web sayfasındaki tabloyu Excel’e kopyala',
  'Opens a web page, reads an HTML table on it and writes the rows into an Excel file.':
    'Bir web sayfası açar, sayfadaki bir HTML tablosunu okur ve satırları bir Excel dosyasına yazar.',
  'The address of the page': 'Sayfanın adresi',
  'The table on the page (Capture)': 'Sayfadaki tablo (Yakala)',
  'The Excel file to write': 'Yazılacak Excel dosyası',
  'Monthly sales summary from Excel': 'Excel’den aylık satış özeti',
  'Reads the sales of a month from Excel, calculates the revenue of every row, totals it per region and writes a summary report with the grand total.':
    'Bir ayın satışlarını Excel’den okur, her satırın cirosunu hesaplar, bölge bazında toplar ve genel toplamla birlikte bir özet rapor yazar.',
  'The Excel file with the sales (a header row with Region, Product, Quantity, UnitPrice)':
    'Satışların bulunduğu Excel dosyası (Region, Product, Quantity, UnitPrice sütunlarından oluşan bir başlık satırı)',
  'The report file to write': 'Yazılacak rapor dosyası',
  // Extract data in the palette and Ctrl+K
  'Extract data': 'Veri çıkar',
  'Extract data from a web page': 'Bir web sayfasından veri çıkar',
  'Reads repeating items (product cards, search results, list rows) into a table, page after page: click two items, then the values you want.':
    'Tekrarlanan öğeleri (ürün kartları, arama sonuçları, liste satırları) sayfa sayfa bir tabloya okur: iki öğeye, sonra istediğiniz değerlere tıklayın.',
  'Collect search results from several pages into Excel': 'Birkaç sayfadaki arama sonuçlarını Excel’e topla',
  'Opens a search page, reads every result (title, link, text) page after page with Extract data and writes them into an Excel file.':
    'Bir arama sayfası açar, Veri çıkar ile her sonucu (başlık, bağlantı, metin) sayfa sayfa okur ve bir Excel dosyasına yazar.',
  'The address of the search results': 'Arama sonuçlarının adresi',
  'The results, their values and the Next button (Extract data wizard)': 'Sonuçlar, değerleri ve Sonraki düğmesi (Veri çıkarma sihirbazı)',
  'The number of pages and the Excel file': 'Sayfa sayısı ve Excel dosyası',
  'Process work queue items': 'İş kuyruğu öğelerini işle',
  'Takes the items of a work queue one at a time; a finished item is completed, an item that fails is marked failed with the reason (and retried by the queue).':
    'Bir iş kuyruğunun öğelerini teker teker alır; biten öğe tamamlanır, başarısız olan öğe nedeniyle birlikte başarısız olarak işaretlenir (ve kuyruk tarafından yeniden denenir).',
  'The work queue (Queues page)': 'İş kuyruğu (Kuyruklar sayfası)',
  'The work for one item': 'Bir öğe için yapılacak iş',
  'Daily report e-mail about yesterday': 'Dün için günlük rapor e-postası',
  "Finds yesterday's report files in a folder and sends a summary e-mail with yesterday's date. Schedule it to run every morning.":
    'Bir klasörde dünün rapor dosyalarını bulur ve dünün tarihiyle bir özet e-postası gönderir. Her sabah çalışacak şekilde zamanlayın.',
  'The mail account (vault and credential) and the SMTP server': 'Posta hesabı (kasa ve kimlik bilgisi) ve SMTP sunucusu',
  'The sender and the recipients': 'Gönderen ve alıcılar',
  'The report folder': 'Rapor klasörü',
  'Archive files older than N days': 'N günden eski dosyaları arşivle',
  'Moves the files of a folder that have not changed for a number of days into an archive folder.':
    'Bir klasörde belirli bir gün sayısından beri değişmemiş dosyaları bir arşiv klasörüne taşır.',
  'The folder to clean up': 'Temizlenecek klasör',
  'The archive folder': 'Arşiv klasörü',
  'The number of days': 'Gün sayısı',
  'Ask for approval of a large amount': 'Yüksek bir tutar için onay iste',
  "Asks a person in the web app's Inbox to approve a payment above a limit and goes on with the answer.":
    'Bir limitin üzerindeki ödemeyi onaylaması için web uygulamasının Gelen kutusunda bir kişiye sorar ve yanıtla devam eder.',
  'The amount and the supplier (inputs of the task)': 'Tutar ve tedarikçi (görevin girdileri)',
  'The approval limit': 'Onay limiti',
  'Who approves (Admin by default)': 'Kimin onaylayacağı (varsayılan: Admin)',
  'Add a comment': 'Yorum ekle',
  'The clipboard does not contain Botream commands.': 'Pano Botream komutları içermiyor.',
  'The code has syntax errors, so blocks show the last valid version.': 'Kodda söz dizimi hataları var; bu yüzden bloklar son geçerli sürümü gösteriyor.',
  'Fix in code': 'Kodda düzelt',
  Expand: 'Genişlet',
  Collapse: 'Daralt',
  'Expand block': 'Bloğu genişlet',
  'Collapse block': 'Bloğu daralt',
  'Remove breakpoint (F9)': 'Kesme noktasını kaldır (F9)',
  'Add breakpoint (F9): a debug run stops before this block': 'Kesme noktası ekle (F9): hata ayıklama çalıştırması bu bloktan önce durur',
  'Remove breakpoint': 'Kesme noktasını kaldır',
  'Add breakpoint': 'Kesme noktası ekle',
  'Drop commands here': 'Komutları buraya bırakın',
  'End {command}': '{command} sonu',
  '{action} {count} blocks': '{action} ({count} blok)',
  'Only for commands on the main level (not inside if, loop or try)': 'Yalnızca ana düzeydeki komutlar için (if, loop veya try içinde değil)',
  'Run from here': 'Buradan çalıştır',
  'Run from here (main level only)': 'Buradan çalıştır (yalnızca ana düzey)',
  'Debug from here': 'Buradan hata ayıkla',
  'Debug from here (main level only)': 'Buradan hata ayıkla (yalnızca ana düzey)',
  'Debugs the task and stops before this block: then try blocks with Run this block now':
    'Görevde hata ayıklar ve bu bloktan önce durur: ardından blokları Bu bloğu şimdi çalıştır ile deneyin',
  'Run to here': 'Buraya kadar çalıştır',
  'Runs it in the stopped debug run, as it is now (saved or not); the run stays stopped':
    'Durdurulmuş hata ayıklama çalıştırmasında, şu anki hâliyle (kaydedilmiş olsun ya da olmasın) çalıştırır; çalıştırma durdurulmuş kalır',
  'Needs a debug run stopped at a breakpoint (Run to here)': 'Bir kesme noktasında durmuş bir hata ayıklama çalıştırması gerekir (Buraya kadar çalıştır)',
  'Run this block now': 'Bu bloğu şimdi çalıştır',
  'Add {clause}': '{clause} ekle',
  '1 command': '1 komut',
  '{count} commands': '{count} komut',
  'Problems inside this folded block': 'Bu daraltılmış bloğun içindeki sorunlar',
  '{count} inside': 'içeride {count}',
  'Failed here': 'Burada başarısız oldu',
  'Stopped here': 'Burada durdu',
  'Self-healed during a run: the element was not found and a similar one was used. Select the block to apply or dismiss the suggestion.':
    'Bir çalıştırma sırasında self-healing ile onarıldı: öğe bulunamadı ve benzer bir öğe kullanıldı. Öneriyi uygulamak veya yok saymak için bloğu seçin.',
  Disabled: 'Devre dışı',
  Check: 'Kontrol edin',
  'Needs setup': 'Ayar gerekli',
  '1 issue': '1 sorun',
  '{count} issues': '{count} sorun',
  'More actions for {command}': '{command} için diğer işlemler',
  'Select an If block first: an else if is added to it': 'Önce bir If bloğu seçin: else if ona eklenir',
  'Select an If block first: an else is added to it': 'Önce bir If bloğu seçin: else ona eklenir',
  'This if block already has an else': 'Bu if bloğunda zaten bir else var',
  'Select a Try block first: a catch is added to it': 'Önce bir Try bloğu seçin: catch ona eklenir',
  'This try block already has a catch': 'Bu try bloğunda zaten bir catch var',
  'Select a Try block first: a finally is added to it': 'Önce bir Try bloğu seçin: finally ona eklenir',
  'This try block already has a finally': 'Bu try bloğunda zaten bir finally var',
  'Select a Switch block first: a case is added to it': 'Önce bir Switch bloğu seçin: case ona eklenir',
  'Select a Switch block first: a default is added to it': 'Önce bir Switch bloğu seçin: default ona eklenir',
  'This switch block already has a default': 'Bu switch bloğunda zaten bir default var',

  // Code editor
  'Breakpoint (F9 to remove)': 'Kesme noktası (kaldırmak için F9)',
  'This section is empty: add a command to it to stop there': 'Bu bölüm boş: orada durmak için içine bir komut ekleyin',
  'Breakpoints go on lines with a command (not on end lines, empty lines or lines with errors)':
    'Kesme noktaları komut olan satırlara konur (bitiş satırlarına, boş satırlara veya hatalı satırlara konmaz)',
  'A disabled block does not run, so a debug run does not stop here (F9)': 'Devre dışı blok çalışmaz, bu yüzden hata ayıklama burada durmaz (F9)',
  'Toggle breakpoint': 'Kesme noktasını aç/kapat',
  'Read-only: pull the task to change it': 'Salt okunur: değiştirmek için görevi alın',

  // Ctrl+K quick add
  'What should the task do? e.g. excel read, click, send email, loop': 'Görev ne yapmalı? ör. excel read, click, send email, loop',
  'Recent and frequent': 'Son kullanılan ve sık kullanılan',
  Frequent: 'Sık kullanılan',
  'Nothing matches “{query}”. Try another word, e.g. read, write, click, send.':
    '“{query}” ile eşleşen bir şey yok. Başka bir sözcük deneyin, ör. read, write, click, send.',
  choose: 'seç',
  'add after the selected block': 'seçili bloktan sonra ekle',
  'add and keep adding': 'ekle ve eklemeye devam et',
  close: 'kapat',
  '{clause} (section of {block})': '{clause} ({block} bölümü)',
  'Adds {clause} to the selected {block} block': 'Seçili {block} bloğuna {clause} ekler',

  // Command palette
  'Adds an else if section to the selected If block (or drag it onto one): checked when the conditions above did not match.':
    'Seçili If bloğuna bir else if bölümü ekler (veya bir bloğun üzerine sürükleyin): yukarıdaki koşullar eşleşmediğinde denetlenir.',
  'Adds an else section to the selected If block (or drag it onto one): runs when no condition matched.':
    'Seçili If bloğuna bir else bölümü ekler (veya bir bloğun üzerine sürükleyin): hiçbir koşul eşleşmediğinde çalışır.',
  'Adds a catch section to the selected Try block (or drag it onto one): runs when a command in the try section fails.':
    'Seçili Try bloğuna bir catch bölümü ekler (veya bir bloğun üzerine sürükleyin): try bölümündeki bir komut başarısız olduğunda çalışır.',
  'Adds a finally section to the selected Try block (or drag it onto one): always runs at the end, error or not.':
    'Seçili Try bloğuna bir finally bölümü ekler (veya bir bloğun üzerine sürükleyin): hata olsun olmasın her zaman sonda çalışır.',
  'Adds a case section to the selected Switch block (or drag it onto one): runs when the switch value equals its value.':
    'Seçili Switch bloğuna bir case bölümü ekler (veya bir bloğun üzerine sürükleyin): switch değeri bu değere eşit olduğunda çalışır.',
  'Adds a default section to the selected Switch block (or drag it onto one): runs when no case matched.':
    'Seçili Switch bloğuna bir default bölümü ekler (veya bir bloğun üzerine sürükleyin): hiçbir case eşleşmediğinde çalışır.',
  'Search commands': 'Komut ara',
  'No commands match “{query}”': '“{query}” ile eşleşen komut yok',

  // Command help
  text: 'metin',
  number: 'sayı',
  'one of': 'şunlardan biri',
  'variable name': 'değişken adı',
  condition: 'koşul',
  'value or $variable$': 'değer veya $variable$',
  keys: 'tuşlar',
  required: 'zorunlu',
  'default {value}': 'varsayılan {value}',
  'No parameters': 'Parametre yok',
  '(may repeat)': '(tekrarlanabilir)',
  Examples: 'Örnekler',
  'block · {end}': 'blok · {end}',
  'For every {param}': 'Her {param} için',
  '(optional, default: {value})': '(isteğe bağlı, varsayılan: {value})',
  '(optional)': '(isteğe bağlı)',
  'used here': 'burada kullanılıyor',
  'Does not use: {params}': 'Kullanılmayan parametreler: {params}',
  'Other --name:value parameters are accepted.': 'Diğer --name:value parametreleri de kabul edilir.',

  // Version history and comparison
  'Version {version}': 'Sürüm {version}',
  'Compare versions': 'Sürümleri karşılaştır',
  Older: 'Eski',
  'Swap sides': 'Tarafları değiştir',
  Newer: 'Yeni',
  'No differences': 'Fark yok',
  'There is nothing to compare yet: the task has fewer than two versions': 'Henüz karşılaştırılacak bir şey yok: görevin ikiden az sürümü var',
  'Version {version} loaded into your local copy. Save, then push to publish it.':
    'Sürüm {version} yerel kopyanıza yüklendi. Kaydedin, ardından yayınlamak için gönderin.',
  'Discard unsaved changes?': 'Kaydedilmemiş değişiklikler atılsın mı?',
  'Loading version {version} replaces what is in the editor now.': 'Sürüm {version} yüklenirse düzenleyicide şu an bulunanın yerini alır.',
  'Load version': 'Sürümü yükle',
  'Version history': 'Sürüm geçmişi',
  'Nothing pushed yet': 'Henüz hiçbir şey gönderilmedi',
  Shown: 'Gösterilen',
  Base: 'Temel',
  Compare: 'Karşılaştır',
  Load: 'Yükle',

  // Recorder
  'Nothing was recorded': 'Hiçbir şey kaydedilmedi',
  'Recording cancelled': 'Kayıt iptal edildi',
  'The recording failed': 'Kayıt başarısız oldu',
  'The recording could not start': 'Kayıt başlatılamadı',
  'No recording is running': 'Devam eden bir kayıt yok',
  'Could not stop the recording': 'Kayıt durdurulamadı',
  'Start recording': 'Kaydı başlat',
  'Stop and add the steps': 'Durdur ve adımları ekle',
  'Recording: do the steps in Chrome or in your Windows programs': 'Kaydediliyor: adımları Chrome’da veya Windows programlarınızda yapın',
  'Clicks, text, choices, keys and shortcuts, and the pages you open are noted. A dashed red frame shows the element under the mouse and each recorded step flashes green; the red bar shows the last step. Passwords are not recorded.':
    'Tıklamalar, metinler, seçimler, tuşlar ve kısayollar ile açtığınız sayfalar not edilir. Kesikli kırmızı bir çerçeve farenin altındaki öğeyi gösterir ve kaydedilen her adım yeşil yanıp söner; kırmızı çubuk son adımı gösterir. Parolalar kaydedilmez.',
  'When you are done, click': 'İşiniz bittiğinde bir çubuktaki veya buradaki',
  'in a bar or here; the steps are added after the selected block and use its browser or window variable when it has one (otherwise the recording declares its own).':
    'düğmesine tıklayın; adımlar seçili bloktan sonra eklenir ve varsa onun tarayıcı veya pencere değişkenini kullanır (yoksa kayıt kendi değişkenini tanımlar).',
  'Recorded: {description}': 'Kaydedildi: {description}',
  'Added {count} commands, refined by AI': 'Yapay zekânın iyileştirdiği {count} komut eklendi',
  'The Botream Agent tray app must run on this computer. To record in Chrome, the Botream Element Capture extension must be installed there too.':
    'Bu bilgisayarda Botream Agent tepsi uygulaması çalışıyor olmalıdır. Chrome’da kayıt için Botream Element Capture uzantısının da orada yüklü olması gerekir.',

  // Recording review
  'The AI model could not refine the recording': 'Yapay zekâ modeli kaydı iyileştiremedi',
  'Insert as recorded': 'Kaydedildiği gibi ekle',
  'Insert the {count} commands as they were recorded, or let AI turn them into a clean task first: steps with names, typed values as inputs, repeated steps as a loop, waits after page changes. Elements stay exactly as recorded, and you compare both versions before choosing.':
    '{count} komutu kaydedildikleri gibi ekleyin veya önce yapay zekânın onları düzenli bir göreve dönüştürmesine izin verin: adları olan adımlar, girdi olarak yazılan değerler, döngü olarak tekrarlanan adımlar, sayfa değişikliklerinden sonra beklemeler. Öğeler tam olarak kaydedildiği gibi kalır ve seçmeden önce iki sürümü karşılaştırırsınız.',
  'Improve with AI': 'Yapay zekâ ile iyileştir',
  'The AI model is refining {count} commands…': 'Yapay zekâ modeli {count} komutu iyileştiriyor…',
  'As recorded': 'Kaydedildiği gibi',
  'Refined by {model}': '{model} tarafından iyileştirildi',
  'The refined version cannot be used as it is': 'İyileştirilmiş sürüm bu hâliyle kullanılamaz',
  'Refine again': 'Yeniden iyileştir',
  'Use the AI version': 'Yapay zekâ sürümünü kullan',

  // AI task generator
  'AI Task Generator': 'Yapay Zekâ Görev Oluşturucu',
  'e.g. Open https://shop.example.com, search for the customer given as input, read the first 5 order numbers into a list and write them to C:\\Reports\\orders.txt':
    'ör. https://shop.example.com adresini aç, girdi olarak verilen müşteriyi ara, ilk 5 sipariş numarasını bir listeye oku ve C:\\Reports\\orders.txt dosyasına yaz',
  'Task replaced with 1 command · Ctrl+Z to undo': 'Görev 1 komutla değiştirildi · geri almak için Ctrl+Z',
  'Task replaced with {count} commands · Ctrl+Z to undo': 'Görev {count} komutla değiştirildi · geri almak için Ctrl+Z',
  'Added 1 command · Ctrl+Z to undo': '1 komut eklendi · geri almak için Ctrl+Z',
  'Added {count} commands · Ctrl+Z to undo': '{count} komut eklendi · geri almak için Ctrl+Z',
  'Added {count} commands': '{count} komut eklendi',
  'Inserted into the code tab: fix the marked lines': 'Kod sekmesine eklendi: işaretli satırları düzeltin',
  'The task could not be generated': 'Görev oluşturulamadı',
  'Insert into code anyway': 'Yine de koda ekle',
  Generate: 'Oluştur',
  'Write the task': 'Görevi yaz',
  'Explore in a browser (captures the elements)': 'Tarayıcıda keşfet (öğeleri yakalar)',
  'The generated code still has problems': 'Oluşturulan kodda hâlâ sorunlar var',
  'Describe what the task should do. The AI writes the commands; you can review and edit them afterwards.':
    'Görevin ne yapması gerektiğini anlatın. Komutları yapay zekâ yazar; sonrasında onları gözden geçirip düzenleyebilirsiniz.',
  'Append to the task': 'Görevin sonuna ekle',
  'Replace the task': 'Görevin yerine koy',
  'The current command is replaced (Ctrl+Z brings it back).': 'Mevcut komut değiştirilir (Ctrl+Z geri getirir).',
  'The current {count} commands are replaced (Ctrl+Z brings them back).': 'Mevcut {count} komut değiştirilir (Ctrl+Z geri getirir).',
  'Generating…': 'Oluşturuluyor…',
  'the AI service may be busy; Cancel stops waiting': 'yapay zekâ hizmeti meşgul olabilir; İptal beklemeyi durdurur',
  'The refined code is not valid DSL': 'İyileştirilmiş kod geçerli DSL değil',

  // AI exploration
  'The exploration could not start': 'Keşif başlatılamadı',
  'Describe the task and where it starts. The AI works in a browser on the agent like a person would, and every click and entry is captured with its real element — then the steps are turned into the task. You watch, approve clicks that cannot be undone and log in yourself.':
    'Görevi ve nereden başladığını anlatın. Yapay zekâ, ajandaki bir tarayıcıda bir insan gibi çalışır ve her tıklama ve giriş gerçek öğesiyle yakalanır; ardından adımlar göreve dönüştürülür. Siz izlersiniz, geri alınamayan tıklamaları onaylarsınız ve oturumu kendiniz açarsınız.',
  'e.g. Search for the customer, open their last order and note the order number and the total':
    'ör. Müşteriyi ara, son siparişini aç ve sipariş numarasını ve toplamı not et',
  'Start at': 'Başlangıç',
  'Agent whose browser the AI uses': 'Yapay zekânın tarayıcısını kullandığı ajan',
  'Start exploring': 'Keşfetmeye başla',
  '{count} steps recorded': '{count} adım kaydedildi',
  'Opening the page…': 'Sayfa açılıyor…',
  step: 'adım',
  'Your answer (optional; or do it in the browser)': 'Yanıtınız (isteğe bağlı; ya da tarayıcıda yapın)',
  'Allow the click': 'Tıklamaya izin ver',
  'Record it without clicking': 'Tıklamadan kaydet',
  'Stop here': 'Burada dur',
  'The exploration failed': 'Keşif başarısız oldu',
  // The toolbar's recorder button ("Kaydet" is Save).
  Record: 'Kayıt',
  'Stop and use the steps so far':'Durdur ve şimdiye kadarki adımları kullan',
  // Task error handler block and the "continues on error" marker
  'Runs only when an error that no catch handled is about to fail the task; it does not run in the normal flow.':
    'Yalnızca hiçbir catch bloğunun ele almadığı bir hata görevi başarısız kılmak üzereyken çalışır; normal akışta çalışmaz.',
  'Only when the task fails': 'Yalnızca görev başarısız olursa',
  'On error: continue. When this command fails (after its retries), the failure is logged and the task goes on with the next command.':
    'Hata olursa: devam et. Bu komut (yeniden denemelerinden sonra da) başarısız olursa hata günlüğe yazılır ve görev bir sonraki komutla devam eder.',
  'Continues on error': 'Hatada devam eder',
};

export default tr;
