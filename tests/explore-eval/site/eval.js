// Shared by the evaluation pages: reports what the page ended with to the evaluation server, and
// a few widgets back-office applications build with scripts (no real <select>, read-only date fields).
/* global window, document, fetch */
(() => {
  const scenario = document.documentElement.dataset.scenario;

  /** Sends the outcome of the scenario (the evaluation compares it with the expected one). */
  window.report = (data) => {
    fetch(`/__result?scenario=${encodeURIComponent(scenario)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }).catch(() => undefined);
    const toast = document.createElement('div');
    toast.textContent = 'Kaydedildi';
    toast.style.cssText = 'position:fixed;bottom:16px;right:16px;background:#16a34a;color:#fff;padding:8px 14px;border-radius:6px;font:14px Arial';
    document.body.append(toast);
  };

  const pad = (value) => String(value).padStart(2, '0');
  window.formatDate = (date) => `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;

  /** A drop-down made of divs: click to open, click an item (li without a role) to choose. */
  window.makeDropdown = (element, options) => {
    element.classList.add('combo');
    const list = document.createElement('ul');
    list.className = 'combo-list';
    list.hidden = true;
    for (const option of options) {
      const item = document.createElement('li');
      item.textContent = option;
      item.addEventListener('click', (event) => {
        event.stopPropagation();
        element.querySelector('.combo-value').textContent = option;
        element.dataset.value = option;
        list.hidden = true;
      });
      list.append(item);
    }
    element.innerHTML = '<span class="combo-value">Seçiniz</span><span class="combo-arrow">▾</span>';
    element.after(list);
    element.addEventListener('click', () => {
      list.hidden = !list.hidden;
    });
  };

  /** A read-only date field filled by a calendar that opens on click (months change with ‹ ›). */
  window.makeDatePicker = (input) => {
    input.readOnly = true;
    const calendar = document.createElement('div');
    calendar.className = 'calendar';
    calendar.hidden = true;
    input.after(calendar);
    let shown = new Date();
    const months = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
    const draw = () => {
      calendar.innerHTML = '';
      const head = document.createElement('div');
      head.className = 'calendar-head';
      const previous = document.createElement('button');
      previous.type = 'button';
      previous.textContent = '‹';
      previous.title = 'Önceki ay';
      previous.onclick = () => {
        shown = new Date(shown.getFullYear(), shown.getMonth() - 1, 1);
        draw();
      };
      const next = document.createElement('button');
      next.type = 'button';
      next.textContent = '›';
      next.title = 'Sonraki ay';
      next.onclick = () => {
        shown = new Date(shown.getFullYear(), shown.getMonth() + 1, 1);
        draw();
      };
      const title = document.createElement('span');
      title.textContent = `${months[shown.getMonth()]} ${shown.getFullYear()}`;
      head.append(previous, title, next);
      calendar.append(head);
      const grid = document.createElement('div');
      grid.className = 'calendar-days';
      const days = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
      for (let day = 1; day <= days; day++) {
        const cell = document.createElement('span');
        cell.className = 'calendar-day';
        cell.textContent = String(day);
        cell.onclick = () => {
          input.value = window.formatDate(new Date(shown.getFullYear(), shown.getMonth(), day));
          calendar.hidden = true;
        };
        grid.append(cell);
      }
      calendar.append(grid);
    };
    input.addEventListener('click', () => {
      draw();
      calendar.hidden = !calendar.hidden;
    });
  };
})();
