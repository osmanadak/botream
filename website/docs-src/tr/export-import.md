# Dışa ve içe aktarma

Görevler Botream sunucuları arasında bir **görev paketi** olarak taşınır: her görev için Botream'in [görev dilinde](dsl.html) bir metin dosyası içeren bir ZIP dosyası.

Dışa ve içe aktarma için **Görevleri düzenle** yetkisi gerekir. İkisi de denetim kaydına yazılır.

## Dışa aktarma {#export}

**Görevler** sayfasında:

- Bir görevin menüsündeki **Dışa aktar** o görevi indirir.
- **Klasörü dışa aktar** (bir klasör seçiliyken başlıkta) klasördeki ve alt klasörlerindeki bütün görevleri indirir.

Paket, bu görevlerin `runtask`, `stoptask`, `pausetask` ve `resumetask` ile doğrudan ya da birbirleri üzerinden çağırdığı görevleri de alır; böylece diğer sunucuda bir bütün olarak çalışır. Her görev güncel genel sürümüyle dışa aktarılır; hiç gönderilmemiş bir görev yerel kopyanızdan alınır. Yalnızca görebildiğiniz görevler pakete girer.

Dosyanın adı görevden ya da klasörden ve tarihten oluşur, örneğin `botream-Invoices-2026-12-11.zip`. İçinde:

| Girdi | İçerik |
|---|---|
| `botream-package.json` | Görevlerin listesi: klasör, ad, açıklama |
| `tasks/<klasör>/<ad>.txt` | Her görev metin olarak |

Paketteki görevler arasındaki çağrılar paket yolu olarak yazılır (`Finance/Login`); böylece paket nereye aktarılırsa aktarılsın çalışmaya devam eder.

## İçe aktarma {#import}

1. **Görevler** sayfasında **İçe aktar**'ı seçin.
2. ZIP dosyasını pencereye bırakın ya da tıklayıp seçin.
3. **İçe aktarılacak klasör**: paketin klasörlerinin altında oluşturulacağı klasör ya da **Klasör yok (en üst düzey)**.
4. **Aynı adda bir görev zaten varsa**: **Yeni bir adla içe aktar** (`Login (2)`) ya da **Atla** (o göreve yapılan çağrılar mevcut göreve gider).
5. **İçe aktar**'ı seçin.

Görevler **yerel çalışma alanınıza** gelir, gönderilmemiş olarak: başkaları görmez, zamanlamalar henüz kullanmaz. Düzenleyicide kontrol edin, sonra [gönderin](versions.html#push).

Sonuç şunları listeler:

| Liste | Anlamı |
|---|---|
| **İçe aktarılanlar** | Eklenen görevler; yeniden adlandırılan varsa yeni adıyla |
| **Atlandı** | Adı dolu olan görevler (**Atla** seçiliyken) |
| **İçe aktarılamayanlar (hatalı)** | Metninde hata olan görevler, satır ve mesajla; diğerleri aktarılır |
| **Çağrılan ama bulunmayan görevler** | Ne pakette ne de bu sunucuda olan görevlere yapılan çağrılar: bu görevleri oluşturun ya da çağrıyı değiştirin |

Eksik klasörler oluşturulur, var olanlar kullanılır. Aktarılan görevler arasındaki çağrılar yeni yerlerine ve adlarına göre değiştirilir.
