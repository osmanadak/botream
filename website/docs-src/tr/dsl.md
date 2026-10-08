# Görev dili (DSL)

Her Botream görevi metin olarak okunabilir ve yazılabilir: her satırda bir komut ve `--name:value` biçiminde parametreler. Düzenleyicinin **Code** görünümü bu metni gösterir; blok görünümü ise aynı görevin kartlar halinde çizilmiş halidir.

```botream
input --name:folder --type:string --default:"C:\Invoices"
set --name:count --type:number --value:0
loop --type:eachfile --folder:$folder$ --filter:*.pdf --variable:file
    log --message:"Processing $file.Name$"
    variable --action:increment --name:count
endloop
log --message:"$count$ invoices processed"
```

> **Not:** Metin, görevin bir görünümüdür. Botream görevi yapılandırılmış komutlar olarak saklar ve ajanlar bunları çalıştırır; metni ve blokları kendiniz eşitlemek zorunda kalmazsınız.

## Satırlar ve komutlar {#lines-and-commands}

- Her satırda bir komut bulunur: önce komut adı, ardından parametreleri.
- Boş satırlar ve girintiler yok sayılır. Düzenleyici blok içeriklerini dört boşlukla girintiler.
- Komut adları büyük/küçük harfe duyarlı değildir (`Log`, `log` gibi çalışır). Parametre adları, başvuru belgesindeki gibi küçük harfle yazılır; yalnızca `runtask` eşlemeleri çağrılan görevin girdi ve çıktı adlarını kullanır (`--invoiceNo:$no$`, `--totalTo:total`).
- Bir parametre bir satırda yalnızca bir kez yer alabilir.
- Yorum sözdizimi yoktur: satır başındaki `#` veya `//` bir hatadır. Görev çalışırken hiçbir şey yapmayan `comment` komutunu kullanın:

```botream
comment --text:"Log in with the service account"
```

Tüm komutlar ve parametreler için [komut başvurusuna](commands.html) bakın.

## Parametreler {#parameters}

Bir parametre, iki nokta üst üstenin çevresinde boşluk olmadan `--name:value` biçiminde yazılır.

### Tırnaksız değerler {#unquoted-values}

Tırnaksız bir değer satır sonuna veya bir sonraki ` --name:` ifadesine kadar sürer; sonundaki boşluklar atılır. İçinde boşluklara izin verildiğinden koşullar ve JSON için tırnak gerekmez:

```botream
if --condition:$count$ > 5 and $status$ = "ok"
    log --message:Status ok
endif
set --name:items --type:list --value:["a", "b", 3]
```

`--name:` ardından boşluk gelmesi boş bir değerdir.

### Tırnaklı değerler {#quoted-values}

Bir değeri şu durumlarda çift tırnak içine alın:

- boşsa (`--text:""`),
- bir boşluk veya çift tırnakla başlıyorsa,
- başka bir parametreye benzeyen metin içeriyorsa (` --x:`),
- birden fazla satıra yayılıyorsa veya sekme içeriyorsa.

Düzenleyici boşluk içeren değerleri de tırnak içine alır; bu her zaman güvenlidir. Kapanış tırnağından sonra bir boşluk ya da satır sonu gelmelidir.

Tırnak içinde ters tırnak (`` ` ``) bir kaçış karakteri başlatır:

| Yazın | Elde edilen |
|---|---|
| `` `" `` | çift tırnak |
| `` `n `` | satır sonu |
| `` `t `` | sekme |
| `` `r `` | satır başı (carriage return) |
| ` `` ` | ters tırnak |

Başka herhangi bir karakterin izlediği ters tırnak, ters tırnak olarak kalır. Ters eğik çizgiler her zaman olduğu gibi yorumlanır; bu nedenle Windows yolları ve düzenli ifadeler oldukları gibi yazılır. Tırnak dışında hiçbir şey kaçış karakteriyle işlenmez.

```botream
log --message:"Line one`nLine two"
messagebox --message:"Click `"Continue`" when you are ready"
file --action:write --path:C:\Out\report.txt --content:$text$
```

### Bir komutu kapatma {#switching-a-command-off}

Her komut `--disabled:true` taşıyabilir. Komut görevde kalır ancak çalışmaz (devre dışı bir blok içeriğini de kapatır). Düzenleyicide Ctrl+/ tuşunun yazdığı budur.

## Değerlerde değişkenler {#variables-in-values}

Değişkenler dolar işaretleri arasında yazılır. `$` içeren diğer her şey düz metindir; bu nedenle `US$ 5` veya tek başına bir `$` olduğu gibi kalır.

| Başvuru | Okuduğu |
|---|---|
| `$name$` | Değişkenin kendisi |
| `$order.Total$` | Bir kaydın veya sözlüğün alanı (ya da bir pencerenin, dosyanın, yanıtın… özelliği) |
| `$items[0]$` | Bir listenin öğesi (0 ilk öğedir) |
| `$table[2].Name$` | Bir hücre: bir veri tablosunun 2. satırı, Name sütunu |
| `$row.Items[1].Sku$` | Alanların ve dizinlerin herhangi bir birleşimi |
| `$items.Count$`, `$text.Length$` | Öğe (satır, anahtar) sayısı / karakter sayısı |

- Değişken adları bir harf veya `_` ile başlar ve harf, rakam ve `_` içerir. Görev çalışırken büyük/küçük harfe duyarlı değildir.
- Noktadan sonraki alan aynı türden bir ad olmalıdır (boşluksuz); alan adları büyük/küçük harf gözetilmeden eşleştirilir.
- Bir değer **tam olarak tek bir başvuru** olduğunda (`--list:$items$`), komut değişkenin kendisini türüyle birlikte alır: liste liste olarak, sayı sayı olarak kalır. Başvuru daha uzun bir metnin parçası olduğunda (`"Total: $sum$ EUR"`), değeri metnin içine yerleştirilir.
- Yazılacak bir değişkeni adlandıran parametreler (`--output`, `set --name`, döngü `--variable`) yalın adı alır: `--output:$total$` değil, `--output:total`.

Veri tipleri ve sabit değerleri için [Değişkenler ve veri tipleri](variables.html) sayfasına bakın.

### Eski `$name` sözdizimi {#older-name-syntax}

Bu sözdiziminden önce yazılmış görevler açık bir biçim kullanıyordu (kapanış `$` işareti olmadan `$name`). Bunlar açıldıklarında otomatik olarak `$name$` biçimine yükseltilir; değiştirmeniz gerekmez. Görevde bulunan bir değişken için `$name` yazarsanız düzenleyici bir uyarı gösterir, çünkü kapanış `$` olmadan bu düz metindir.

## Önce tanımlar gelir {#declarations-come-first}

`input` ve `output` görevin parametrelerini tanımlar (bkz. [görev girdileri ve çıktıları](variables.html#task-inputs-and-outputs)). Görevin en üstünde yer almalıdırlar; yalnızca `comment` satırları bunlardan önce gelebilir. Bir ad yalnızca bir kez tanımlanabilir.

```botream
comment --text:"Books one invoice"
input --name:invoiceNo --type:string
input --name:retries --type:number --default:3 --required:false
output --name:bookingNo --type:string
```

## Bloklar {#blocks}

Blok komutları başka komutları kapsar ve kendi bitiş satırlarıyla sona erer. Bitiş satırları parametre almaz.

| Blok | Bölümler | Bitiş |
|---|---|---|
| `if` | `elseif` (istenen sayıda), ardından `else` (en fazla bir) | `endif` |
| `loop` | – | `endloop` |
| `try` | `catch` ve/veya `finally` (en az biri, bu sırayla) | `endtry` |
| `step` | – | `endstep` |

### if / elseif / else {#if-elseif-else}

```botream
if --condition:$total$ > 1000
    log --message:"Needs approval"
elseif --condition:$total$ = 0
    throw --message:"Invoice $no$ has no total"
else
    log --message:"Booking directly"
endif
```

`if` ve `elseif`, bir ifade yerine `--type` ile tipli bir koşul alabilir:

| `--type` | Parametreler | Doğru olduğu durum |
|---|---|---|
| `expression` (veya `--type` yok) | `--condition` | İfade doğruysa (aşağıya bakın) |
| `string` | `--left`, `--operator`, `--right`, `--ignorecase` | Metin karşılaştırması: `equals`, `notequals`, `contains`, `notcontains`, `startswith`, `endswith`, `matches` (regex), `isempty`, `isnotempty` |
| `number` | `--left`, `--operator`, `--right` | Sayı karşılaştırması: `=`, `!=`, `>`, `<`, `>=`, `<=` |
| `boolean` | `--value`, `--is` | Değer true ise (veya `--is:false` ile false ise) |
| `fileexists`, `filenotexists` | `--path` | Eşleşen bir dosya var / yok (son parçada `*` ve `?` kullanılabilir) |
| `folderexists`, `foldernotexists` | `--path` | Klasörler için aynısı |
| `windowexists`, `windownotexists` | `--window`, `--timeout` | Pencere açık / kapalı; en fazla `--timeout` saniye beklenir |

```botream
if --type:string --left:$subject$ --operator:contains --right:invoice --ignorecase:true
    log --message:"Invoice mail"
endif
if --type:fileexists --path:C:\In\*.xlsx
    log --message:"New workbooks are waiting"
endif
```

### loop {#loop}

`--type`, döngünün neyin üzerinden geçeceğini seçer: `range`, `list`, `datatable`, `condition` (while), `excelrows`, `eachfile`, `eachfolder` veya `queue`. `condition` dışındaki her tür, `--variable` ile bir döngü değişkeni adlandırır.

```botream
loop --type:range --from:1 --to:10 --variable:i
    log --message:"Round $i$"
endloop
loop --type:list --list:$customers$ --variable:customer
    log --message:"Customer $customer$"
endloop
loop --type:condition --condition:$pending$ > 0
    variable --action:decrement --name:pending
endloop
```

`break` en içteki döngüden çıkar, `continue` bir sonraki turla devam eder. Her ikisine de yalnızca bir döngü içinde izin verilir.

```botream
loop --type:datatable --table:$orders$ --variable:row
    if --condition:$row.Status$ = "cancelled"
        continue
    endif
    if --condition:$row.Id$ = $lastId$
        break
    endif
    log --message:"Order $row.Id$"
endloop
```

### try / catch / finally {#try-catch-finally}

```botream
browser --action:open --url:"https://portal.example.com" --output:portal
try
    capture --browser:$portal$ --action:click --dompath:"#export"
catch --error:err
    log --message:"Export failed at line $err.CommandLine$: $err.Message$" --level:error
finally
    browser --action:close --browser:$portal$
endtry
```

Bkz. [Hata yönetimi ve yeniden denemeler](error-handling.html).

### step {#step}

`step` komutları bir açıklama altında gruplar. Nasıl çalıştıklarına dair hiçbir şeyi değiştirmez.

```botream
step --description:"Read the input file"
    csv --action:read --file:C:\In\orders.csv --output:orders
endstep
```

## Koşul ifadeleri {#condition-expressions}

`if`, `elseif` ve `loop --type:condition` komutlarının `--condition` değeri bir ifadedir:

| Öğe | Yazılışı |
|---|---|
| Karşılaştırma | `=`, `!=`, `>`, `<`, `>=`, `<=` |
| Metin testleri | `contains`, `startswith`, `endswith`, `matches` (düzenli ifade) |
| Birleştirme | `and`, `or` (`and` önce bağlanır), parantezler |
| Olumsuzlama | Bir değerden veya parantezden önce `!` |
| Değerler | `$variable$` başvuruları, sayılar, `"quoted text"`, `true`, `false`, `null` ve yalın sözcükler (metin olarak okunur) |

```botream
if --condition:$amount$ >= 100 and ($country$ = "DE" or $country$ = "AT")
    log --message:"EU invoice above limit"
endif
if --condition:$customer$ != null and $customer.Name$ startswith "ACME"
    log --message:"ACME order"
endif
if --condition:!$isApproved$
    log --message:"Not approved yet"
endif
```

Değerlerin nasıl karşılaştırıldığı:

- İki sayı sayı olarak, iki tarih zamana göre karşılaştırılır; diğer her şey büyük/küçük harfe duyarlı olarak metin şeklinde karşılaştırılır.
- `contains`, `startswith`, `endswith` ve `matches` büyük/küçük harfe duyarlıdır. Büyük/küçük harfi yok saymak için tipli bir koşul (`--type:string --ignorecase:true`) kullanın.
- `null`, eksik bir değere ve boş metne eşittir; yalnızca `=` ve `!=` ile kullanılabilir.
- Tek başına bir değer; `false`, `0`, boş metin, boş liste veya null olmadığı sürece doğrudur.
- `and` ve `or` sonuç belli olur olmaz durur; bu nedenle `$x$ != null and $x.Name$ = "a"` eksik bir değerin alanını asla okumaz.
- Anahtar sözcükler (`and`, `or`, `contains`…) büyük/küçük harfe duyarlı değildir.
- Bir ifadedeki tırnaklı metinde kaçış karakteri yoktur; içindeki başvurular doldurulur (`"INV-$no$"`).

> **İpucu:** Koşulu tırnaksız yazın. `--condition` değerinin tamamını tırnak içine alırsanız, içindeki her çift tırnak `` `" `` olarak yazılmalıdır.

## Düzenleyici metni nasıl denetler {#how-the-editor-checks-the-text}

**Code** görünümü siz yazarken sorunları işaretler; aynı denetimler blok görünümünde de çalışır:

- bilinmeyen komutlar ve parametreler ("bunu mu demek istediniz" ipucuyla), eksik zorunlu parametreler, yanlış türde değerler (bir sayı, `true`/`false`, bir seçenek listesinden biri, bir değişken adı, bir `$variable$` başvurusu);
- kapatılmamış bloklar, eşleşmeyen bitiş satırları, yanlış yerdeki bölümler;
- diğer komutların altındaki `input`/`output`, döngü dışındaki `break`/`continue`, catch bölümü dışında `--message` içermeyen `throw`;
- tipine uymayan tipli değerler (örneğin `set --type:number --value:abc`);
- kapanış `$` işareti olmayan `$name` için ve değişkeni hiçbir zaman `browser --action:open` ile açılmayan bir `--browser:$page$` için uyarılar.

Hata içeren bir görev kaydedilemez. Uyarılar kaydetmeyi engellemez.
