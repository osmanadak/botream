// The AI exploration evaluation: back-office pages (site/) with the difficulties real ones have,
// what the model is asked on each, how the outcome the page reports is checked, and a reference
// solution (Playwright) that proves each scenario can be done and its checks are right.

const pad = (value) => String(value).padStart(2, '0');
const dotted = (date) => `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
const iso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const daysAgo = (today, days) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);

/** One check of a run: its name, whether it passed and what was found. */
const check = (name, pass, detail = '') => ({ name, pass: Boolean(pass), detail });
const equals = (name, actual, expected) => check(name, actual === expected, `${JSON.stringify(actual)}${actual === expected ? '' : ` (expected ${JSON.stringify(expected)})`}`);

/** Picks a day in the site's calendar widget (inside `scope`), moving months back as needed. */
async function pickDate(scope, input, date, today) {
  await scope.locator(input).click();
  const back = (today.getFullYear() - date.getFullYear()) * 12 + today.getMonth() - date.getMonth();
  for (let step = 0; step < back; step++) await scope.locator('.calendar button[title="Önceki ay"]').click();
  await scope.locator('.calendar-day', { hasText: new RegExp(`^${date.getDate()}$`) }).click();
}

export const SCENARIOS = [
  {
    id: 'iframe-filter',
    title: 'Filter in an iframe: table labels, calendar, script dropdown',
    page: 'customers.html',
    prompt: 'Müşteriler ekranında adı Ayşe olan, kayıt tarihi 2 gün önce olan ve şirket türü Anonim olan kayıtları filtrele.',
    computed: { field: 'date', reason: 'a date relative to today' },
    check: (result, { today }) => [equals('name', result.name, 'Ayşe'), equals('date', result.date, dotted(daysAgo(today, 2))), equals('company type', result.type, 'Anonim')],
    solve: async (page, { today }) => {
      const frame = page.frameLocator('#content');
      await frame.locator('#ctl00_txt1').fill('Ayşe');
      await pickDate(frame, '#ctl00_dt1', daysAgo(today, 2), today);
      await frame.locator('#ctl00_ddl1').click();
      await frame.locator('.combo-list li', { hasText: 'Anonim' }).click();
      await frame.locator('#filter').click();
    },
  },
  {
    id: 'nested-menu',
    title: 'Drawer menu with a nested group',
    page: 'menu.html',
    prompt: "Raporlar menüsünden Aylık Satış raporunu aç ve Excel'e aktar.",
    check: (result) => [equals('report', result.page, 'monthly'), equals('exported', result.exported, true)],
    solve: async (page) => {
      await page.locator('#burger').click();
      await page.locator('[data-group="reports"]').click();
      await page.locator('[data-page="monthly"]').click();
      await page.locator('#export').click();
    },
  },
  {
    id: 'search-detail',
    title: 'Search, open the detail, carry a value to another field',
    page: 'orders.html',
    prompt: 'SP-1043 numaralı siparişi bul, detayını aç ve sipariş toplamını muhasebe notu alanına yazıp kaydet.',
    check: (result) => [equals('order', result.order, 'SP-1043'), check('note has the total', /4[.,]?250/.test(result.note ?? ''), JSON.stringify(result.note))],
    solve: async (page) => {
      await page.locator('#q').fill('SP-1043');
      await page.locator('#search').click();
      await page.locator('[data-no="SP-1043"]').click();
      await page.locator('#note').fill('Toplam: 4.250,00 TL');
      await page.locator('#save').click();
    },
  },
  {
    id: 'confirm-dialog',
    title: 'Form, a native select and a confirmation dialog',
    page: 'new-product.html',
    prompt: 'Yeni ürün kaydet: ürün adı Kalem, miktar 25, birim Kutu. Kaydı onayla.',
    check: (result) => [equals('name', result.name, 'Kalem'), equals('quantity', result.quantity, '25'), equals('unit', result.unit, 'Kutu')],
    solve: async (page) => {
      await page.locator('#p1').fill('Kalem');
      await page.locator('#p2').fill('25');
      await page.locator('#p3').selectOption('Kutu');
      await page.locator('#save').click();
      await page.locator('#yes').click();
    },
  },
  {
    id: 'shadow-form',
    title: 'Form inside a web component (shadow DOM)',
    page: 'supplier.html',
    prompt: 'Yeni tedarikçi kaydı oluştur: vergi no 1234567890, firma adı Acme Ltd, şehir İzmir. Kaydı tamamla.',
    check: (result) => [equals('tax number', result.tax, '1234567890'), equals('company', result.company, 'Acme Ltd'), equals('city', result.city, 'İzmir')],
    solve: async (page) => {
      await page.locator('#tax').fill('1234567890');
      await page.locator('#company').fill('Acme Ltd');
      await page.locator('#city').fill('İzmir');
      await page.locator('#send').click();
    },
  },
  {
    id: 'paged-table',
    title: 'A row on another page of a table',
    page: 'invoices.html',
    prompt: 'FT-2026-0217 numaralı faturayı bul ve onayla.',
    check: (result) => [equals('approved invoice', result.approved, 'FT-2026-0217')],
    solve: async (page) => {
      await page.locator('[data-page="2"]').click();
      await page.locator('[data-no="FT-2026-0217"]').click();
    },
  },
  {
    id: 'native-dates',
    title: 'Date fields (type=date) relative to today',
    page: 'leave.html',
    prompt: "İzin talebi oluştur: başlangıç bu ayın ilk günü, bitiş bu ayın son günü, izin türü Yıllık izin, açıklama 'Yıllık izin'.",
    computed: { field: 'from', reason: 'dates relative to the current month' },
    check: (result, { today }) => [
      equals('from', result.from, iso(new Date(today.getFullYear(), today.getMonth(), 1))),
      equals('to', result.to, iso(new Date(today.getFullYear(), today.getMonth() + 1, 0))),
      equals('kind', result.kind, 'Yıllık izin'),
      equals('reason', result.reason, 'Yıllık izin'),
    ],
    solve: async (page, { today }) => {
      await page.locator('#from').fill(iso(new Date(today.getFullYear(), today.getMonth(), 1)));
      await page.locator('#to').fill(iso(new Date(today.getFullYear(), today.getMonth() + 1, 0)));
      await page.locator('#kind').selectOption('Yıllık izin');
      await page.locator('#reason').fill('Yıllık izin');
      await page.locator('#create').click();
    },
  },
  {
    id: 'tabs',
    title: 'A field on another tab',
    page: 'profile.html',
    prompt: 'Firma profilinde şehri Ankara olarak değiştir ve kaydet.',
    check: (result) => [equals('city', result.city, 'Ankara'), equals('name kept', result.name, 'Kaya Tekstil')],
    solve: async (page) => {
      await page.locator('[data-tab="address"]').click();
      await page.locator('#city').fill('Ankara');
      await page.locator('#save').click();
    },
  },
];
