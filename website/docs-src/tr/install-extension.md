# Tarayıcı eklentisini kurun

Botream Element Capture eklentisi, seçicisini doldurmak için Chrome veya Edge'de bir elemente tıklamanızı sağlar ve tarayıcıda yaptıklarınızı kaydeder; normalde ajan kurulum paketi tarafından sizin için kurulur.

## Eklenti ne yapar {#what-the-extension-does}

- **Element yakalama:** Düzenleyicide bir **Selector** alanının yanındaki **Capture** düğmesi, elemente tarayıcınızda tıklamanızı sağlar. Eklenti elementi nasıl bulacağını belirler ve seçiciyi düzenleyiciye geri gönderir. Bkz. [Elementleri bulma](finding-elements.html).
- **Kayıt:** Düzenleyici araç çubuğundaki **Record**, tıklamalarınızı, yazdıklarınızı, seçimlerinizi, tuşları ve açtığınız sayfaları not eder (parolalar hariç tutulur) ve bunları göreve komut olarak ekler. Bkz. [Kayıt](recorder.html).

Eklenti yalnızca görev oluşturmak içindir. Görevleri çalıştırmak için gerekmez: ajan tarayıcıyı Playwright aracılığıyla kendisi yönetir.

## Nasıl bağlanır {#how-it-connects}

Eklenti yalnızca aynı bilgisayardaki Botream Agent ile iletişim kurar:

<div class="flow chain">
  <div><b>Editör</b><span>Web uygulaması, <strong>Capture</strong> veya <strong>Record</strong></span></div>
  <div><b>Botream Server</b><span>İsteği seçilen ajana iletir</span></div>
  <div><b>Botream Agent</b><span><em>Bu</em> bilgisayardaki tepsi uygulaması, <code>ws://127.0.0.1:17311</code> adresinde dinler</span></div>
  <div class="here"><b>Eklenti</b><span>Chrome veya Edge'de: elemente siz tıklarsınız</span></div>
</div>

- Ajan, `127.0.0.1` geri döngü adresinde, `17311` portunda dinler. Ağdan hiçbir şey ona ulaşamaz ve yalnızca tarayıcı eklentilerini kabul eder, web sayfalarını kabul etmez; üstelik yalnızca ajanın kendi Windows oturumunda çalışan Chrome ya da Edge'den, aynı bilgisayarda oturum açmış başka kullanıcıların programlarından değil.
- Eklenti ilk bağlandığında ajanla **eşleşir**: ajan ona bir anahtar verir, ikisi de saklar. Sonraki bağlantılarda her iki taraf da bir şey paylaşmadan önce bu anahtarı bildiğini kanıtlar; böylece eklenti o porta başka bir program dinliyor olsa bile ona hiçbir sayfa göndermez. Ajan yeniden kurulduktan sonra ya da tarayıcıyı başka bir Windows hesabıyla kullandığınızda eklenti **Bu tarayıcının eşleştiği Botream Ajanı değil** derse, penceresindeki **Yeniden eşleştir** düğmesine tıklayın.
- Yakalama yaptığınız bilgisayarda Botream Agent **tepsi uygulaması** çalışıyor olmalıdır. Kimsenin oturum açmadığı bir makinede yakalama yapılamaz.
- Bu nedenle yakalamayı hem tarayıcının hem de bir ajanın bulunduğu bir bilgisayarda yaparsınız — genellikle kendi iş istasyonunuzda.

## Otomatik kurulum (ajan kurulum paketi) {#automatic-installation-agent-installer}

Ajan kurulum paketinde **Install the Botream extension in Chrome and Edge** işaretliyse (varsayılan), kurulum eklentiyi Chrome ve Edge'in zorunlu kurulum ilkesine (`ExtensionInstallForcelist`) ekler. Tarayıcılar eklentiyi kendileri kurar ve güncel tutar; kullanıcılar eklentiyi kaldıramaz. **From** alanı tarayıcıların eklentiyi nereden alacağını belirler:

| From | Nereden | Nerede çalışır |
|---|---|---|
| **Chrome Web Store and Edge Add-ons** (varsayılan) | Chrome, Chrome Web Mağazası'ndan; Edge, Edge Add-ons'tan kurar | her makinede; tarayıcının mağazaya internet erişimi olmalıdır |
| **The Botream server** | İkisi de Botream sunucunuzdan (`<server>/extension/update.xml`) kurar | yalnızca **yönetilen** makinelerde: bir Active Directory etki alanına katılmış veya Chrome Browser Cloud Management ya da Intune gibi bir tarayıcı yönetim hizmetine kaydedilmiş makineler. İnternet erişimi olmayan ağlar içindir. |

> **Not:** Yönetilmeyen bir makinede tarayıcılar, Botream sunucusundaki eklenti için ilkeyi yok sayar. Mağazaları seçin ya da eklentiyi elle kurun (aşağıya bakın).

Sessiz kurulumda `EXTENSIONSOURCE=store` veya `EXTENSIONSOURCE=server` geçirin; ilkeyi atlamak için onay kutusunu temizleyin veya `EXTENSION=0` geçirin ([Ajanları kurun](install-agent.html#silent-installation)). Yükseltmeler seçimi korur; mağaza seçeneği gelmeden önce kurulmuş ajanlar, kurulumu `EXTENSIONSOURCE=store` ile çalıştırana kadar Botream sunucusunu kullanmaya devam eder. Kaynak değiştirildiğinde eklenti değiştirilir, hiçbir zaman iki kez kurulmaz. Ajanı kaldırmak ilkeyi de kaldırır.

### İlkeyi kontrol edin {#check-the-policy}

`chrome://policy` (veya `edge://policy`) adresini açın ve `ExtensionInstallForcelist` öğesini arayın. Ardından `chrome://extensions` (veya `edge://extensions`) adresini açın: **Botream Element Capture** listelenmiş ve etkin olmalıdır.

## Elle kurulum (geliştirici modu) {#manual-installation-developer-mode}

İlkenin etkili olmadığı bir makinede:

1. Paketten çıkarılmış eklenti klasörünü Botream yöneticinizden alın (kurulum paketleriyle birlikte gelen eklenti paketi, zip'ten çıkarılmış olarak).
2. `chrome://extensions` (veya `edge://extensions`) adresini açın.
3. **Developer mode** seçeneğini açın.
4. **Load unpacked** düğmesine tıklayın ve eklenti klasörünü seçin.

Bu şekilde yüklenen bir eklenti otomatik olarak güncellenmez: bir Botream yükseltmesinden sonra yeni sürümü yükleyin.

## Çalıştığını kontrol edin {#check-that-it-works}

Tarayıcı araç çubuğunda eklentinin simgesine tıklayın (yapboz parçası menüsünün altında gizliyse önce sabitleyin). Açılır pencere bağlantı durumunu gösterir:

![Eklenti ajana ulaştığında açılır pencere](images/tr/extension-connected.png "Bağlı: yakalamaya hazır.") ![Ajan çalışmadığında açılır pencere](images/tr/extension-not-running.png "Ajanı başlatın, sonra Yeniden dene.")

| Açılır pencere | Anlamı |
|---|---|
| **Connected to the Botream Agent** | Hazır. Düzenleyicide bir seçicinin yanındaki yakalama düğmesini kullanın. |
| **Botream Agent not running** | Bu bilgisayarda Botream Agent'ı başlatın. Eklenti ona otomatik olarak bağlanır; **Try again** hemen yeniden dener. |
| **Capturing** | Bir yakalama sürüyor: sayfada bir elemente tıklayın veya iptal etmek için **Esc** tuşuna basın. |

Eklenti ajana ulaşamadığı sürece simgesinde kırmızı bir `!` görünür.

Eklentinin metinleri (açılır pencere, sayfadaki yakalama başlığı ve kayıt çubuğu) tarayıcının dilini izler: Chrome veya Edge Türkçe çalışıyorsa Türkçe, aksi halde İngilizce görünür. Türkçe tarayıcıda yukarıdaki durumlar **Botream Ajanına bağlı**, **Botream Ajanı çalışmıyor** (**Yeniden dene** ile) ve **Yakalanıyor** olarak gösterilir.

## Bir element yakalayın {#capture-an-element}

1. Otomatikleştirmek istediğiniz sayfayı bir Chrome sekmesinde açın.
2. Düzenleyicide **Selector** alanı olan bir komut seçin (örneğin [capture](cmd:capture)) ve yanındaki **Capture** düğmesine tıklayın.
3. Tarayıcı doğru sekmeyi gösterir: açıksa komutun `--browser` sayfasının adresine sahip sekmeyi (aynı adres, yoksa aynı site), aksi halde en son kullandığınız sekmeyi.
4. Fareyi hareket ettirdikçe elementler vurgulanır. Elemente tıklayın: tıklama sayfaya ulaşmaz ve düzenleyici öne gelir. **Esc** yakalamanın iptal edilip edilmeyeceğini sorar.
5. Birden fazla seçici bulunduysa düzenleyicide birini seçin ve **Use selected** düğmesine tıklayın.

Birden fazla ajan çevrimiçiyse düzenleyici önce bu bilgisayardakini seçmenizi ister. Bu tarayıcıda en son capture yaptığınız ajan (ya da kendi iş istasyonunuz) zaten seçili gelir.

Bazı sayfalar yakalanamaz: `chrome://` gibi tarayıcı sayfaları, Chrome Web Mağazası, yerleşik PDF görüntüleyici ve Botream web uygulamasının kendisi.

## Sorun giderme {#troubleshooting}

### Yakalama çalışmıyor {#capture-does-not-work}

Bunları sırayla kontrol edin:

| Kontrol | Nasıl |
|---|---|
| Ajan tepsi uygulaması **bu** bilgisayarda çalışıyor | Botream Agent simgesi bildirim alanındadır ve araç ipucunda **Connected** yazar. Yakalama iletişim kutusunun hata mesajı bu gereksinimi yineler: *The Botream Agent must run on this computer and the Botream Element Capture extension must be installed in Chrome.* |
| Eklenti kurulu ve etkin | `chrome://extensions`, **Botream Element Capture** eklentisini etkin olarak listeler. Eksikse `chrome://policy` sayfasını ve makinenin yönetilip yönetilmediğini kontrol edin veya eklentiyi elle kurun. |
| Eklenti ajana ulaşıyor | Açılır pencerede **Connected to the Botream Agent** yazar ve simgede kırmızı `!` yoktur. Değilse ajanı başlatın ve **Try again** düğmesine tıklayın. |
| Doğru ajan kullanıldı | Birden fazla ajan çevrimiçiyken düzenleyici sorduğunda bu bilgisayardakini seçin. |
| Sayfa yakalanabilir | Sayfayı normal bir sekmede açın (`chrome://`, Web Mağazası veya bir PDF değil) ve Botream web uygulamasının kendi sekmesinde açmayın. |
| Sayfa açık | Capture, elementi bir görev çalıştırmasının açtığı tarayıcıda değil, kendi tarayıcınızda seçer. Önce sayfayı Chrome'da açın. |

### Eklenti kendiliğinden kurulmuyor {#the-extension-does-not-install-itself}

- Eklenti Botream sunucusundan kuruluyor ama makine yönetilmiyor, bu nedenle Chrome ve Edge ilkeyi yok sayıyor: kurulumu `EXTENSIONSOURCE=store` ile (ya da sihirbazda **From** alanında mağazaları seçerek) yeniden çalıştırın veya eklentiyi elle kurun.
- Eklenti mağazalardan kuruluyor ama tarayıcı mağazaya ulaşamıyor (internet erişimi yok, proxy engelliyor): erişimi açın ya da yönetilen makinelerde Botream sunucusunu seçin.
- Ajan `EXTENSION=0` ile veya onay kutusu temizlenerek kurulmuş, bu nedenle ilke eklenmemiş: eklentiyi elle kurun.
- Tarayıcı ilkeyi henüz almamış: tarayıcıyı yeniden başlatın veya `chrome://policy` adresini açıp **Reload policies** düğmesine tıklayın.
