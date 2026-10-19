# Performans ölçümü

Performans ölçümü, robotlarınızın ne kadar iş yaptığını ve ne kadar zaman kazandırdığını gösterir: ölçülen her çalıştırma veya döngü turu, iş birimi, görev ve robot bazında, bir kişinin ihtiyaç duyacağı süreyle karşılaştırılır.

## Nasıl çalışır {#how-it-works}

İşi iki şekilde ölçersiniz ve her biri **kayıtlar** üretir:

| Kaynak | Şunun başına bir kayıt | Ayarlandığı yer |
|--------|----------------|-----------|
| Tüm çalıştırmalar | bir görevin biten her çalıştırması | **Task details → Performance** |
| Döngü turları | `--measure:true` içeren bir döngünün her turu | `loop` komutu |

Her kayıt başlangıç ve bitiş zamanını, robotu (ajanı) ve makinesini, iş **birimlerini**, **insan süresini** (birim başına saniye × birim), **robot süresini** (çalıştırmanın veya turun ne kadar sürdüğü) ve başarılı olup olmadığını tutar. **Kazanılan süre**, insan süresi eksi robot süresidir.

## İş birimleri {#business-units}

İş birimleri, otomasyonlarınızın hizmet ettiği Finans, İK veya Satış gibi departmanlardır. Yöneticiler listeyi **Administration → Performance → Business units** altında tutar:

- **New business unit**: bir **Name** ve isteğe bağlı bir **Description** girin.
- **Active**: etkin olmayan birimler yeni görevler için sunulmaz ancak raporda kalır.
- **Delete**: görevlerin veya kayıtların kullandığı bir birim silinmek yerine devre dışı bırakılır; böylece geçmiş etiketlerini korur.

## Bir görevin her çalıştırmasını ölçme {#measure-every-run-of-a-task}

Geliştiriciler ölçümü görev bazında ayarlar. **Tasks**'ta görevin menüsünü açın ve **Edit details**'i seçin. **Task details** iletişim kutusunda **Performance** altında:

| Alan | Açıklama |
|-------|-------------|
| **Business unit** | Görevin hizmet ettiği departman. Görevin çalıştırmaları ve ölçülen döngüleri bu birim altında raporlanır. |
| **Measure every run** | Bu görev için ölçümü açar. |
| **Units per run** | Bir çalıştırmanın işlediği iş işlemi sayısı (varsayılan 1). |
| **Human seconds per unit** | Bir kişinin bir birim için ne kadar süreye ihtiyaç duyduğu. |

**Measure every run** açıkken, biten her çalıştırma, çalıştırma sona erdiğinde sunucu tarafından yazılan bir kayıt olur. Tamamlanan bir çalıştırma başarılı sayılır; başarısız olan veya durdurulan bir çalıştırma başarısız olarak kaydedilir.

> **İpucu:** **Human seconds per unit** olmadan rapor birimleri ve robot süresini sayar ancak kazancı gösteremez.

## Döngü turlarını ölçme {#measure-loop-rounds}

Bir çalıştırma çok sayıda işlem yaptığında (bir grup fatura, bir sayfanın satırları, bir kuyruğun öğeleri), bunun yerine döngünün her turunu ölçün. `loop`'a `--measure:true` ekleyin:

```botream
loop --type:excelrows --session:Invoices --variable:row --measure:true --unitcount:1 --humanseconds:180 --businessunit:Finance
    runtask --name:"BookInvoice" --invoice:$row$
endloop
```

| Parametre | Açıklama |
|-----------|-------------|
| `--measure` | `true` her turu kaydeder (varsayılan `false`). |
| `--unitcount` | Bir turun işlediği birim sayısı (varsayılan 1). |
| `--humanseconds` | Bir kişinin bir birim için ihtiyaç duyduğu saniye. |
| `--businessunit` | Raporlanacak iş birimi; boşsa görevin birimi. Bilinmeyen bir ad da görevin birimine geri döner. |

Bu değerler her turdan **sonra** okunur; bu nedenle turun hesapladığı değerleri kullanabilirler:

```botream
loop --type:queue --queue:Orders --variable:order --measure:true --unitcount:$order.Data.Lines.Count$ --humanseconds:45
    runtask --name:"EnterOrder" --order:$order.Data$
endloop
```

- Başarısız olan bir tur başarısız olarak kaydedilir ve döngü her zamanki gibi devam eder.
- Çalıştırma durdurulduğu için yarıda kesilen bir tur kaydedilmez.
- Ölçüm, `--type:queue` dahil her döngü türüyle çalışır (bkz. [İş kuyrukları](queues.html)).
- Turlar sunucuya toplu olarak gönderilir; böylece binlerce tur görevi yavaşlatmaz.

Rapor, döngü kayıtlarını görevdeki döngünün satırını belirten *loop · line* *n* ile etiketler.

## Performans raporu {#the-performance-report}

**Administration → Performance**'ı açın. **Report** sekmesinde şunlar bulunur:

### Filtreler {#filters}

- Bir tarih aralığı (varsayılan: son 30 gün).
- **Business unit**, **Robot** ve **Task**.
- **Scope**: **Whole runs** veya **Loop rounds** (boşsa her ikisi).

### Toplamlar {#totals}

İlk satır robotların ne kazandırdığını gösterir:

| Kart | Gösterdiği |
|------|-------|
| **Full-time employees (FTE)** | Robotların işinin kaç tam zamanlı çalışana karşılık geldiği (aşağıya bakın) |
| **Human work taken over** | Başarılı kayıtların insan süresi ve aynı hızla bir yılda devralınacak iş |
| **Labour cost saved** | Devralınan insan işi × bir çalışma saatinin maliyeti ve aynı hızla bir yıllık tutar |
| **Time saved** | İnsan süresi eksi robot süresi ve robotların ne kadar hızlı olduğu |

İkinci satır iş hacmini gösterir:

| Kart | Gösterdiği |
|------|-------|
| **Units of work** | İşlenen birimler; kayıt sayısı ve başarılı olanların oranıyla birlikte |
| **Human time** | Kişilerin ihtiyaç duyacağı süre |
| **Robot time** | Robotların ihtiyaç duyduğu süre |

Kartların altındaki **Work taken over per day** grafiği, devralınan insan işini robot süresiyle gün gün karşılaştırır (92 günden uzun dönemlerde ay ay).

### FTE ve maliyet {#fte-and-cost}

**FTE** (tam zamanlı çalışan eşdeğeri) "bu iş kaç kişiyi tam zamanlı meşgul ederdi" sorusunu yanıtlar:

> FTE = başarılı kayıtların insan saati ÷ dönem boyunca bir FTE'nin çalışma saati

Örneğin 1 FTE = ayda 160 çalışma saati iken, 30 günde 480 saatlik insan işini devralan robotlar yaklaşık 3,04 FTE'ye (30 gün, FTE'nin 157,7 saatini kapsar) karşılık gelir.

- Yalnızca **başarılı** kayıtlar sayılır: başarısız iş kişilere geri döner.
- Robot süresi düşülmez: robotlar gözetimsiz çalışır, kişiler insan süresinin tamamını geri kazanır.
- **Yıllık** rakamlar dönemin hızını 365 güne yayar. Robotların olağan şekilde çalıştığı bir dönem seçin.
- **Day** ve **Month** gruplamalarında her satır kendi gününün veya ayının FTE'sidir.

Bir FTE'nin ve bir çalışma saatinin neye karşılık geldiği **Administration → Settings → Performance** altında ayarlanır:

| Ayar | Varsayılan | Açıklama |
|------|------------|----------|
| **Working hours of one FTE per month** | 160 | Tam zamanlı bir çalışanın izin ve molalar düşüldükten sonra bir ayda çalıştığı saat |
| **Cost of one working hour** | 0 | Bir saatin maaş ve ek giderleri; 0 maliyeti rapordan çıkarır |
| **Currency** | – | Maliyetlerin yanında gösterilir, ör. TRY |

Kartların altındaki satır bu değerleri tekrarlar; ayarları değiştirebilenler orada **Change in Settings** bağlantısını görür.

### Gruplama {#grouping}

**By** tablosu kayıtları gruplar; **Task**, **Business unit**, **Robot**, **Day** ve **Month** arasında geçiş yapın. Her grup **Records**, **Succeeded**, **Units**, **Human time**, **Robot time**, **Saved**, **FTE** ve saatlik maliyet girilmişse **Cost saved** değerlerini gösterir. Negatif bir kazanç kırmızı renkte gösterilir.

### Kayıtlar {#records}

**Records** tablosu dönemin her kaydını listeler: başlangıç zamanı, iş birimi, görev (bağlantılı), robot ve makine, birimler, insan ve robot süresi, sonuç (**OK** veya **Failed**) ve çalıştırmaya bir bağlantı.

## Excel'e aktarma {#export-to-excel}

Geçerli filtreler için bir çalışma kitabı indirmek üzere **Export to Excel**'e tıklayın:

- **Summary** sayfası: dönemin ve bir yılın değeri (devralınan insan işi saati, FTE ve saatlik maliyet girilmişse tasarruf edilen işgücü maliyeti), bunların dayandığı değerler, ardından FTE ve maliyetleriyle toplamlar ve gruplar.
- **Trend** sayfası: gün veya ay başına insan saati, robot saati, devralınan saat ve maliyet tasarrufu.
- **Records** sayfası: otomatik filtre ve dondurulmuş başlıkla birlikte dönemin her kaydı.

## Kimler görebilir {#who-can-see-it}

| Yetki | Erişim |
|------|--------|
| **See performance** (varsayılan olarak Admin) | Performans raporu, Excel'e aktarma ve iş birimleri listesi. |
| **Edit tasks** (varsayılan olarak Developer) | **Task details** içindeki ölçüm ayarları ve görevlerde `loop --measure`. |
| İkisi de yok (varsayılan olarak Runner, User) | Erişim yok. |

Rapor her robotun ve departmanın ne yaptığını gösterdiğinden yalnızca **See performance** yetkisine sahip roller onu görür. İş birimlerinin oluşturulması, değiştirilmesi ve silinmesi [denetim kaydına](monitoring.html#audit-log) işlenir.
