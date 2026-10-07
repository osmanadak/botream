# Görev testleri

Bir test, bir görevi örnek girdilerle çalıştırır ve sonucu denetler: çalıştırmanın tamamlanıp tamamlanmadığını (veya örneğin hatalı veride olması gerektiği gibi başarısız olup olmadığını) ve çıktılarının değerlerini. Testler görevle birlikte saklanır, her çalıştırma gibi gerçek bir ajanda çalışır ve bir görev yayınlanmadan (push) önce geçmeleri zorunlu tutulabilir.

## Test ekleme {#add-a-test}

Düzenleyicide soldaki **TESTS** sekmesini açın ve **New test**'e tıklayın:

| Alan | Açıklama |
|---|---|
| **Name** | Testin neyi kanıtladığı, ör. *Doubles the amount* veya *Refuses a negative amount*. |
| **Run with** | Görevin tanımladığı her `input` için bir değer. Boş girdiler varsayılan değerlerini alır. |
| **Expect** | **The run completes** veya **The run fails** — bu durumda isteğe bağlı olarak **Error message contains** ve **Error type** (`throw` için *Business*, teknik hatalar için *System*). |
| **Check an output** | Denetlenecek her `output` için: çıktı, bir karşılaştırma (*equals*, *does not equal*, *contains*, *does not contain*, *is empty*, *is not empty*, *is greater than*, *is less than*, *matches (regex)*) ve değer. |
| **The run may take up to** | Testin başarısız sayılmasından önceki saniye (varsayılan 600). |
| **Active** | Etkin olmayan testler saklanır ancak **Run all** tarafından atlanır. |

Karşılaştırmalar: sayılar sayı olarak karşılaştırılır (`42`, `42.0`'a eşittir); *contains* büyük/küçük harfi yok sayar; listeler ve record'lar JSON metni olarak karşılaştırılır, boş bir liste veya record boştur.

## Testleri çalıştırma {#run-the-tests}

**Run all** tüm etkin testleri çalıştırır; bir testin yanındaki ▶ düğmesi yalnızca onu çalıştırır. Testler sırayla, her biri bir ajanda (herhangi bir boştaki ajan) bir çalıştırma olarak çalışır ve sekme her biri bittikçe sonucu gösterir:

- ✔ geçti, ✖ başarısız, ⟳ çalışıyor; test çalıştıktan sonra görev değiştiyse gri (sonuç artık sayılmaz).
- Her denetimi — neyin beklendiğini ve ne geldiğini — ve günlüğü ile hata ayrıntılarına sahip çalıştırmaya bir bağlantıyı görmek için sonucun üzerine gelin.

Testler görevi **kaydedildiği haliyle** çalıştırır: önce değişikliklerinizi kaydedin. Yerel çalışma alanınızda yerel kopyanızı çalıştırırlar; yalnızca genel sürümü görüntülüyorsanız onu çalıştırırlar.

## Yayınlamak için geçen testleri zorunlu kılma {#require-passing-tests}

Görevin ayrıntılarında (görev listesinde **Task details**) **Pushing needs passing tests** seçeneğini açın. Bu durumda yayınlamak (push) için her etkin testin **yerel kopyanızın şu anki haliyle** geçmiş olması gerekir; herhangi bir değişiklikten sonra testleri yeniden çalıştırın. Push iletişim kutusu kaç testin geçtiğini gösterir ve **Run tests** sunar.

## İyi uygulamalar {#good-practice}

- Sürecin kurallarını test edin: normal bir durum için bir test, reddedilmesi gereken her tür hatalı girdi için bir test (iş kuralı hatasıyla başarısız olmasını bekleyin).
- Testleri diğer testlerin yaptıklarından bağımsız tutun: her çalıştırma kendi girdileriyle başlar.
- Testler gerçek sistemler üzerinde çalışır. Onları üretime değil, girdiler veya [global değerler](variables.html#global-values) aracılığıyla bir test ortamına yönlendirin.
- Testleri oluşturmak, değiştirmek, silmek ve çalıştırmak [denetim kaydına](monitoring.html#audit-log) yazılır.
