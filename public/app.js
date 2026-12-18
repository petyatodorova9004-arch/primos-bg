const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const MONTHS = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември'];
const WD_LONG = ['неделя', 'понеделник', 'вторник', 'сряда', 'четвъртък', 'петък', 'събота'];
const WD_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
const STATUS = { pending: 'Нов', confirmed: 'Потвърден', done: 'Приключен', cancelled: 'Отказан' };
const GROUPS = [
  { id: 'gtp', title: 'Годишен технически преглед' },
  { id: 'qservice', title: 'Q-Service' },
  { id: 'other', title: 'Сервиз' },
];

const state = {
  business: null,
  services: [],
  view: 'home',
  book: null,
  ready: null,
  admin: {
    token: sessionStorage.getItem('primos_token') || '',
    tab: 'bookings',
    bookings: [],
    notifications: [],
    unread: 0,
    filter: 'upcoming',
    query: '',
    login: '',
    error: '',
    formError: '',
    editId: '',
    highlight: '',
    pollReady: false,
    password: { current: '', next: '', again: '' },
    draft: emptyDraft(),
    services: [],
  },
};

function emptyDraft() {
  return { name: '', category: 'qservice', durationMin: '60', price: '', description: '' };
}

function sofiaParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Sofia',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: WD[get('weekday')],
  };
}

function weekdayOf(ymd) {
  return sofiaParts(new Date(`${ymd}T12:00:00Z`)).weekday;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function formatDuration(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h && m) return `${h} ч ${m} мин`;
  if (h) return `${h} ч`;
  return `${m} мин`;
}

function formatPrice(price) {
  if (price == null || price === '') return 'по договаряне';
  return `${Number(price).toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

function formatFullDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${WD_LONG[weekdayOf(ymd)]}, ${d} ${MONTHS[m - 1]} ${y}`;
}

function formatShortDate(ymd) {
  const [y, m, d] = ymd.split('-');
  return `${d}.${m}.${y}`;
}

function tagHtml(category) {
  if (category === 'qservice') return '<span class="tag q">Q-SERVICE</span>';
  if (category === 'gtp') return '<span class="tag">ГТП</span>';
  return '';
}

function openStatus() {
  const now = sofiaParts();
  const row = state.business.hours.find((item) => item.days.includes(now.weekday));
  if (!row || !row.open) return { open: false, label: 'Неделя — затворено' };
  const [oh, om] = row.open.split(':').map(Number);
  const [ch, cm] = row.close.split(':').map(Number);
  if (now.minutes >= oh * 60 + om && now.minutes < ch * 60 + cm) return { open: true, label: `Отворено до ${row.close}` };
  if (now.minutes < oh * 60 + om) return { open: false, label: `Отваря в ${row.open}` };
  return { open: false, label: 'Затворено за днес' };
}

function freshBook(serviceId) {
  const today = sofiaParts().date.split('-').map(Number);
  return {
    step: serviceId ? 2 : 1,
    serviceId: serviceId || '',
    date: '',
    time: '',
    slots: [],
    slotsNote: 'Изберете дата, за да видите свободните часове.',
    loadingSlots: false,
    year: today[0],
    month: today[1],
    form: { name: '', phone: '', vehicle: '', plate: '', note: '' },
    error: '',
    sending: false,
  };
}

function selectedService() {
  return state.services.find((service) => service.id === state.book?.serviceId) || null;
}

async function api(url, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (options.auth && state.admin.token) headers.Authorization = `Bearer ${state.admin.token}`;
  const response = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && options.auth) {
    state.admin.token = '';
    sessionStorage.removeItem('primos_token');
  }
  if (!response.ok) throw new Error(data.error || 'Нещо се обърка. Опитайте отново.');
  return data;
}

function toast(text) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = text;
  document.getElementById('toasts').appendChild(node);
  setTimeout(() => node.remove(), 6000);
}

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
    setTimeout(() => ctx.close(), 400);
  } catch { /* звукът не е задължителен */ }
}

function desktopNotify(note) {
  if (localStorage.getItem('primos_notify') !== '1' || !('Notification' in window) || Notification.permission !== 'granted') return;
  new Notification(note.title, { body: note.body, tag: note.id });
}

function paint() {
  const active = document.activeElement;
  const id = active && active.id;
  const start = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
  const end = active && typeof active.selectionEnd === 'number' ? active.selectionEnd : null;
  document.getElementById('app').innerHTML = shell(viewHtml());
  if (!id) return;
  const next = document.getElementById(id);
  if (!next) return;
  next.focus();
  if (start != null && next.setSelectionRange) {
    try { next.setSelectionRange(start, end); } catch { /* някои полета нямат курсор */ }
  }
}

function shell(content) {
  const shop = openStatus();
  const unread = state.admin.token ? state.admin.unread : 0;
  return `
    <header class="top">
      <div class="wrap top-inner">
        <a class="logo" href="#/">
          <span class="logo-mark">П</span>
          <span><strong>Примос <span>БГ</span></strong><small>ГТП · Q-Service</small></span>
        </a>
        <nav class="nav">
          <a class="hide-sm" href="#/">Начало</a>
          <a class="hide-sm" href="#/book">Запази час</a>
          <a href="tel:+359888942222">0888 942 222</a>
          ${state.admin.token ? `<a class="bell" href="#/admin">Известия${unread ? `<em id="unread-badge">${unread}</em>` : ''}</a>` : `<a href="#/admin">За собственика</a>`}
        </nav>
      </div>
    </header>
    <main>${content}</main>
    <footer><div class="wrap"><span>ПРИМОС БГ ООД · Стара Загора · разрешение за ГТП № ${esc(state.business.permit)}</span><span><span class="dot ${shop.open ? 'on' : ''}"></span>${esc(shop.label)}</span></div></footer>`;
}

function viewHtml() {
  if (state.view === 'book') return bookHtml();
  if (state.view === 'ready') return readyHtml();
  if (state.view === 'admin') return adminHtml();
  return homeHtml();
}

function homeHtml() {
  const shop = openStatus();
  const preview = state.services.slice(0, 4);
  return `
    <section class="hero"><div class="wrap hero-grid">
      <div>
        <div class="kicker"><span class="stamp">ГТП № ${esc(state.business.permit)}</span><span class="stamp red">Q-Service Truck</span></div>
        <h1>Примос <span>БГ</span></h1>
        <p class="lead">Автосервиз и пункт за годишен технически преглед в Стара Загора. Часът се запазва онлайн — избирате услуга, ден и свободен час.</p>
        <div class="row">
          <a class="btn red" href="#/book">Запази час</a>
          <a class="btn ghost" href="tel:+359888942222">Обади се</a>
        </div>
        <div class="facts">
          <div class="fact"><b><span class="dot ${shop.open ? 'on' : ''}"></span>${esc(shop.label)}</b><span>понеделник–петък 8:00–18:00, събота 8:00–17:00</span></div>
          <div class="fact"><b>${esc(state.business.address)}</b><span>${esc(state.business.city)}</span></div>
        </div>
      </div>
      <aside class="panel">
        <header><h2 style="font-size:28px">Записване</h2><p>изберете услуга и час</p></header>
        ${preview.map((service) => `
          <button class="mini" data-action="book" data-id="${esc(service.id)}">
            <b>${esc(service.name)} ${tagHtml(service.category)}</b>
            <span>${formatDuration(service.durationMin)} · ${formatPrice(service.price)}</span>
            <em>Избери</em>
          </button>`).join('')}
        <a class="btn dark" href="#/book" style="margin-top:14px">Всички услуги</a>
      </aside>
    </div></section>
    <section class="section" id="uslugi"><div class="wrap">
      <div class="section-head"><div><h2>Услуги</h2><p>Q-Service е отбелязан в червено на всяка услуга от мрежата. ГТП е годишният технически преглед на пункта.</p></div></div>
      ${legend()}
      ${catalog(false)}
    </div></section>
    <section class="section"><div class="wrap">
      <div class="section-head"><div><h2>Как се запазва час</h2></div></div>
      <div class="steps-how">
        <article><span>01</span><h3>Услуга</h3><p>ГТП, Q-Service или друга сервизна работа.</p></article>
        <article><span>02</span><h3>Дата и час</h3><p>Виждате само свободните часове в работното време.</p></article>
        <article><span>03</span><h3>Данни</h3><p>Име, телефон и автомобил. Получавате код на часа.</p></article>
        <article><span>04</span><h3>Известие</h3><p>Собственикът вижда новия час веднага в сайта.</p></article>
      </div>
    </div></section>
    <section class="section" id="gtp"><div class="wrap split">
      <article class="card">
        <h3>ГТП на място</h3>
        <p>Пунктът преглежда автомобили по разрешение № ${esc(state.business.permit)} на ИА „Автомобилна администрация“.</p>
        <ul class="list">
          ${state.business.vehicles.map((item) => `<li><span>${esc(item.name)}</span><b class="${item.ok ? 'ok' : 'no'}">${item.ok ? 'да' : 'не'}</b></li>`).join('')}
        </ul>
        <p>Носете малкия талон, лична карта и платена данъчна оценка на автомобила. За газ кажете предварително.</p>
      </article>
      <article class="card">
        <h3>Q-Service</h3>
        <p>Примос БГ е сервиз от мрежата <b>Q-Service Truck</b>. Тези услуги са маркирани с червен знак Q-SERVICE, за да се различават от обикновения сервиз и от линията за ГТП.</p>
        <p>Телефон за Q-Service: <a href="tel:+359885298222"><b>0885 298 222</b></a></p>
        ${state.services.some((service) => service.id === 'q-diag') ? '<a class="btn red" href="#/book?service=q-diag">Запази Q-Service</a>' : '<a class="btn red" href="#/book">Запази час</a>'}
      </article>
    </div></section>
    <section class="section" id="kontakti"><div class="wrap split">
      <article class="card">
        <h3>Контакти</h3>
        <ul class="list">
          ${state.business.phones.map((phone) => `<li><span>${esc(phone.label)}</span><a href="tel:${esc(phone.tel)}"><b>${esc(phone.display)}</b></a></li>`).join('')}
          ${state.business.hours.map((row) => `<li><span>${esc(row.label)}</span><b>${row.open ? `${esc(row.open)}–${esc(row.close)}` : 'затворено'}</b></li>`).join('')}
          <li><span>Адрес</span><b>${esc(state.business.address)}</b></li>
        </ul>
        <div class="row">
          <a class="btn ghost" href="${esc(mapLink())}" target="_blank" rel="noopener">Отвори картата</a>
          <a class="btn ghost" href="${esc(state.business.facebook)}" target="_blank" rel="noopener">Facebook</a>
        </div>
      </article>
      <article class="card" style="padding:0">
        <iframe class="map-frame" title="Карта на Примос БГ" src="${esc(mapEmbed())}"></iframe>
      </article>
    </div></section>`;
}

function mapLink() {
  const { lat, lng } = state.business.map;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

function mapEmbed() {
  const { lat, lng } = state.business.map;
  const bbox = `${lng - 0.02}%2C${lat - 0.012}%2C${lng + 0.02}%2C${lat + 0.012}`;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat}%2C${lng}`;
}

function legend() {
  return `<div class="legend"><span><span class="tag">ГТП</span> годишен технически преглед</span><span><span class="tag q">Q-SERVICE</span> услуга от мрежата Q-Service Truck</span></div>`;
}

function catalog(selectable) {
  return GROUPS.map((group) => {
    const items = state.services.filter((service) => service.category === group.id);
    if (!items.length) return '';
    return `<p class="group-label">${group.title}</p><div class="catalog">${items.map((service) => serviceRow(service, selectable)).join('')}</div>`;
  }).join('');
}

function serviceRow(service, selectable) {
  const on = selectable && state.book.serviceId === service.id;
  const q = service.category === 'qservice' ? ' q' : '';
  if (!selectable) {
    return `<button class="svc${q}" data-action="book" data-id="${esc(service.id)}">
      <span class="radio"></span>
      <span><b>${esc(service.name)} ${tagHtml(service.category)}</b><p>${esc(service.description)}</p></span>
      <span class="meta">${formatDuration(service.durationMin)}<br>${formatPrice(service.price)}</span>
    </button>`;
  }
  return `<button class="svc${on ? ' on' : ''}${q}" data-action="pick-service" data-id="${esc(service.id)}">
    <span class="radio"></span>
    <span><b>${esc(service.name)} ${tagHtml(service.category)}</b><p>${esc(service.description)} Място: ${esc(service.bayLabel)}.</p></span>
    <span class="meta">${formatDuration(service.durationMin)}<br>${formatPrice(service.price)}</span>
  </button>`;
}

function bookHtml() {
  const service = selectedService();
  const titles = ['Услуга', 'Дата и час', 'Данни', 'Потвърждение'];
  return `
    <section class="book-top"><div class="wrap">
      <div class="crumbs">${titles.map((title, index) => `<button class="${state.book.step === index + 1 ? 'on' : ''}" data-action="goto" data-step="${index + 1}">${index + 1}. ${title}</button>`).join('')}</div>
      <div class="wizard">
        <aside class="card side-card">
          <p>Примос БГ</p>
          <h2>${service ? esc(service.name) : 'Изберете услуга'}</h2>
          ${service ? `<p>${tagHtml(service.category)} ${formatDuration(service.durationMin)} · ${formatPrice(service.price)}<br>${esc(service.bayLabel)}</p>` : '<p>ГТП и Q-Service са отбелязани в списъка.</p>'}
          ${state.book.date ? `<p><b>${esc(formatFullDate(state.book.date))}</b>${state.book.time ? `<br>${esc(state.book.time)}` : ''}</p>` : ''}
        </aside>
        <div class="card">
          ${state.book.error ? `<p class="error">${esc(state.book.error)}</p>` : ''}
          ${state.book.step === 1 ? stepService() : ''}
          ${state.book.step === 2 ? stepWhen() : ''}
          ${state.book.step === 3 ? stepForm() : ''}
          ${state.book.step === 4 ? stepReview() : ''}
        </div>
      </div>
    </div></section>
    <div class="book-bar"><div class="wrap">
      <div><b>${service ? esc(service.name) : 'Няма избрана услуга'}</b><div class="muted">${service ? `${formatDuration(service.durationMin)} · ${formatPrice(service.price)}` : 'Стъпка 1'}</div></div>
      <div class="row">
        ${state.book.step > 1 ? '<button class="btn ghost" data-action="back">Назад</button>' : ''}
        ${state.book.step < 4 ? `<button class="btn red" data-action="next" ${canNext() ? '' : 'disabled'}>Продължи</button>` : `<button class="btn red" data-action="confirm" ${state.book.sending ? 'disabled' : ''}>${state.book.sending ? 'Записва се...' : 'Потвърди часа'}</button>`}
      </div>
    </div></div>`;
}

function stepService() {
  return `<h2>Изберете услуга</h2>${legend()}${catalog(true)}`;
}

function stepWhen() {
  const year = state.book.year;
  const month = state.book.month;
  const firstWd = (weekdayOf(`${year}-${String(month).padStart(2, '0')}-01`) + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const today = sofiaParts().date;
  const max = addDays(today, state.business.horizonDays);
  let cells = '';
  for (let i = 0; i < firstWd; i += 1) cells += '<span></span>';
  for (let day = 1; day <= days; day += 1) {
    const ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const sunday = weekdayOf(ymd) === 0;
    const disabled = sunday || ymd < today || ymd > max;
    cells += `<button class="day${state.book.date === ymd ? ' on' : ''}" data-action="pick-date" data-date="${ymd}" ${disabled ? 'disabled' : ''}>${day}</button>`;
  }
  const times = state.book.loadingSlots
    ? '<p>Зареждане на часовете...</p>'
    : (state.book.slots.length
      ? `<div class="times">${state.book.slots.map((time) => `<button class="time${state.book.time === time ? ' on' : ''}" data-action="pick-time" data-time="${time}">${time}</button>`).join('')}</div>`
      : `<p class="muted">${esc(state.book.slotsNote)}</p>`);
  return `<h2>Изберете дата и час</h2>
    <div class="when">
      <div>
        <div class="cal-head"><b>${MONTHS[month - 1]} ${year}</b><span class="row"><button class="btn small ghost" data-action="month" data-delta="-1">‹</button><button class="btn small ghost" data-action="month" data-delta="1">›</button></span></div>
        <div class="dow">${WD_SHORT.map((day) => `<span>${day}</span>`).join('')}</div>
        <div class="grid-days">${cells}</div>
      </div>
      <div><div class="subhead"><b>Свободни часове</b></div>${times}<p class="muted">За днес час може да се запази най-рано след 1 час. Неделя е почивен ден.</p></div>
    </div>`;
}

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

function stepForm() {
  const form = state.book.form;
  return `<h2>Вашите данни</h2>
    <form class="form" data-action="details">
      <button type="submit" hidden>Продължи</button>
      <div class="two">
        <label>Име<input id="f-name" data-scope="form" data-field="name" value="${esc(form.name)}" autocomplete="name" required></label>
        <label>Телефон<input id="f-phone" data-scope="form" data-field="phone" value="${esc(form.phone)}" autocomplete="tel" inputmode="tel" required></label>
      </div>
      <div class="two">
        <label>Автомобил<input id="f-vehicle" data-scope="form" data-field="vehicle" value="${esc(form.vehicle)}" placeholder="напр. Volvo FH"></label>
        <label>Рег. номер<input id="f-plate" data-scope="form" data-field="plate" value="${esc(form.plate)}" autocomplete="off"></label>
      </div>
      <label>Бележка<textarea id="f-note" data-scope="form" data-field="note">${esc(form.note)}</textarea></label>
    </form>`;
}

function stepReview() {
  const service = selectedService();
  const form = state.book.form;
  return `<h2>Потвърдете часа</h2>
    <div class="review">
      <div><span>Услуга</span><b>${esc(service.name)} ${tagHtml(service.category)}</b></div>
      <div><span>Кога</span><b>${esc(formatFullDate(state.book.date))} · ${esc(state.book.time)}</b></div>
      <div><span>Място</span><b>${esc(service.bayLabel)} · ${formatDuration(service.durationMin)}</b></div>
      <div><span>Цена</span><b>${formatPrice(service.price)}</b></div>
      <div><span>Клиент</span><b>${esc(form.name)} · ${esc(form.phone)}</b></div>
      <div><span>Автомобил</span><b>${esc(form.vehicle || '—')} ${esc(form.plate)}</b></div>
      ${form.note ? `<div><span>Бележка</span><b>${esc(form.note)}</b></div>` : ''}
    </div>
    <p><button data-action="goto" data-step="1">Промени услугата</button> · <button data-action="goto" data-step="2">Промени часа</button></p>`;
}

function canNext() {
  if (state.book.step === 1) return Boolean(state.book.serviceId);
  if (state.book.step === 2) return Boolean(state.book.date && state.book.time);
  if (state.book.step === 3) {
    return state.book.form.name.trim().length >= 2 && state.book.form.phone.replace(/\D/g, '').length >= 8;
  }
  return true;
}

function readyHtml() {
  const booking = state.ready;
  if (!booking) return `<section class="section"><div class="wrap card success"><h2>Няма последен час</h2><a class="btn red" href="#/book">Запази час</a></div></section>`;
  const extra = booking.category === 'gtp'
    ? 'Носете малкия талон, лична карта и платена данъчна оценка.'
    : 'Елате на сервизния бокс и кажете кода на часа.';
  return `<section class="section"><div class="wrap card success">
    <div class="check">✓</div>
    <p>Часът е запазен</p>
    <div class="code">${esc(booking.id)}</div>
    <p><b>${esc(booking.serviceName)}</b> ${tagHtml(booking.category)}<br>${esc(formatFullDate(booking.date))} · ${esc(booking.time)}<br>${esc(booking.bayLabel)}</p>
    <p>${extra}</p>
    <div class="row" style="justify-content:center"><a class="btn red" href="#/">Към началото</a><a class="btn ghost" href="tel:+359888942222">Обади се</a></div>
  </div></section>`;
}

function adminHtml() {
  if (!state.admin.token) {
    return `<section class="login card">
      <h2>Вход за собственика</h2>
      <p class="muted">Тук се виждат часовете, услугите и известията.</p>
      ${state.admin.error ? `<p class="error">${esc(state.admin.error)}</p>` : ''}
      <form class="form" data-action="login">
        <label>Парола<input id="login-pass" data-scope="login" data-field="login" type="password" value="${esc(state.admin.login)}" autocomplete="current-password"></label>
        <button class="btn red" type="submit">Вход</button>
      </form>
    </section>`;
  }
  const tabs = [['bookings', 'Часове'], ['services', 'Услуги'], ['alerts', 'Известия'], ['password', 'Парола']];
  return `<section class="section" style="padding-top:18px"><div class="wrap admin">
    <aside class="menu">
      ${tabs.map(([id, label]) => `<button class="${state.admin.tab === id ? 'on' : ''}" data-action="tab" data-tab="${id}">${label}${id === 'alerts' && state.admin.unread ? ` (${state.admin.unread})` : ''}</button>`).join('')}
      <button data-action="enable-notify">Включи известията</button>
      <button data-action="logout">Изход</button>
    </aside>
    <div>
      ${state.admin.formError ? `<p class="error">${esc(state.admin.formError)}</p>` : ''}
      ${state.admin.tab === 'bookings' ? bookingsHtml() : ''}
      ${state.admin.tab === 'services' ? servicesAdminHtml() : ''}
      ${state.admin.tab === 'alerts' ? alertsHtml() : ''}
      ${state.admin.tab === 'password' ? passwordHtml() : ''}
    </div>
  </div></section>`;
}

function visibleBookings() {
  const now = sofiaParts();
  const q = state.admin.query.trim().toLowerCase();
  return state.admin.bookings.filter((booking) => {
    const upcoming = `${booking.date}T${booking.time}` >= `${now.date}T${fromMin(now.minutes)}` && booking.status !== 'cancelled' && booking.status !== 'done';
    if (state.admin.filter === 'upcoming' && !upcoming) return false;
    if (state.admin.filter === 'new' && booking.status !== 'pending') return false;
    if (state.admin.filter === 'cancelled' && booking.status !== 'cancelled') return false;
    if (!q) return true;
    return `${booking.name} ${booking.phone} ${booking.plate} ${booking.serviceName} ${booking.id}`.toLowerCase().includes(q);
  });
}

function fromMin(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function bookingsHtml() {
  const filters = [['upcoming', 'Предстоящи'], ['new', 'Нови'], ['all', 'Всички'], ['cancelled', 'Отказани']];
  const items = visibleBookings();
  return `<div class="subhead"><h2>Часове</h2></div>
    <div class="filters">
      ${filters.map(([id, label]) => `<button class="btn small ${state.admin.filter === id ? 'dark' : 'ghost'}" data-action="filter" data-filter="${id}">${label}</button>`).join('')}
    </div>
    <label>Търсене<input id="find" data-scope="admin" data-field="query" value="${esc(state.admin.query)}" placeholder="име, телефон, номер, код"></label>
    <div class="stack" style="margin-top:12px">
      ${items.length ? items.map(bookingCard).join('') : '<p class="card">Няма часове в този изглед.</p>'}
    </div>`;
}

function bookingCard(booking) {
  const actions = booking.status === 'cancelled' || booking.status === 'done'
    ? ''
    : `<div class="row">
        ${booking.status === 'pending' ? `<button class="btn small red" data-action="status" data-id="${esc(booking.id)}" data-status="confirmed">Потвърди</button>` : ''}
        <button class="btn small dark" data-action="status" data-id="${esc(booking.id)}" data-status="done">Приключи</button>
        <button class="btn small ghost" data-action="status" data-id="${esc(booking.id)}" data-status="cancelled">Откажи</button>
      </div>`;
  return `<article class="booking ${state.admin.highlight === booking.id ? 'hl' : ''}">
    <div><time>${esc(booking.time)}</time><span class="muted">${esc(formatShortDate(booking.date))}</span></div>
    <div>
      <b>${esc(booking.serviceName)}</b> ${tagHtml(booking.category)}
      <div>${esc(booking.name)} · <a href="tel:${esc(booking.phone)}">${esc(booking.phone)}</a></div>
      <div class="muted">${esc(booking.vehicle || '')} ${esc(booking.plate || '')} · ${esc(booking.bayLabel)} · ${esc(booking.id)}</div>
      ${booking.note ? `<div>${esc(booking.note)}</div>` : ''}
    </div>
    <div><div class="status ${esc(booking.status)}">${STATUS[booking.status]}</div>${actions}</div>
  </article>`;
}

function servicesAdminHtml() {
  const draft = state.admin.draft;
  return `<div class="subhead"><h2>Услуги</h2></div>
    <p class="muted">Оттук добавяте, променяте и премахвате услуги. Скритата услуга остава при вас, но клиентът не я вижда и не може да запази час.</p>
    <form class="card form" data-action="add-service">
      <b>Нова услуга</b>
      <div class="two">
        <label>Име<input id="s-name" data-scope="draft" data-field="name" value="${esc(draft.name)}" required></label>
        <label>Вид<select id="s-cat" data-scope="draft" data-field="category">${options(draft.category)}</select></label>
      </div>
      <div class="two">
        <label>Времетраене<select id="s-dur" data-scope="draft" data-field="durationMin">${durationOptions(draft.durationMin)}</select></label>
        <label>Цена в евро<input id="s-price" data-scope="draft" data-field="price" value="${esc(draft.price)}" inputmode="decimal" placeholder="празно = по договаряне"></label>
      </div>
      <label>Описание<textarea id="s-desc" data-scope="draft" data-field="description">${esc(draft.description)}</textarea></label>
      <button class="btn red" type="submit">Добави услуга</button>
    </form>
    <div class="stack" style="margin-top:12px">${managedServices().map(editCard).join('') || '<p class="card">Няма услуги.</p>'}</div>`;
}

function options(current) {
  return [['gtp', 'ГТП'], ['qservice', 'Q-Service'], ['other', 'Друга']].map(([id, label]) => `<option value="${id}" ${current === id ? 'selected' : ''}>${label}</option>`).join('');
}

function durationOptions(current) {
  return [30, 45, 60, 90, 120, 180, 240].map((min) => `<option value="${min}" ${String(current) === String(min) ? 'selected' : ''}>${formatDuration(min)}</option>`).join('');
}

function managedServices() {
  return state.admin.services.length ? state.admin.services : state.services;
}

function editCard(service) {
  if (state.admin.editId !== service.id) {
    return `<article class="card${service.hidden ? ' is-hidden' : ''}">
      <b>${esc(service.name)}</b> ${tagHtml(service.category)} ${service.hidden ? '<span class="tag">Скрита</span>' : ''}
      <div class="muted">${formatDuration(service.durationMin)} · ${formatPrice(service.price)} · ${esc(service.bayLabel)}</div>
      <p>${esc(service.description)}</p>
      ${service.hidden ? '<p class="muted">Клиентите не я виждат и не могат да запазят час.</p>' : ''}
      <div class="row">
        <button class="btn small ghost" data-action="edit" data-id="${esc(service.id)}">Промени</button>
        <button class="btn small ghost" data-action="hide" data-id="${esc(service.id)}" data-hidden="${service.hidden ? '0' : '1'}">${service.hidden ? 'Покажи' : 'Скрий'}</button>
        <button class="btn small ghost" data-action="remove" data-id="${esc(service.id)}">Премахни</button>
      </div>
    </article>`;
  }
  const edit = state.admin.edit;
  return `<form class="card form" data-action="save-service" data-id="${esc(service.id)}">
    <label>Име<input id="e-name" data-scope="edit" data-field="name" value="${esc(edit.name)}"></label>
    <div class="two">
      <label>Вид<select id="e-cat" data-scope="edit" data-field="category">${options(edit.category)}</select></label>
      <label>Времетраене<select id="e-dur" data-scope="edit" data-field="durationMin">${durationOptions(edit.durationMin)}</select></label>
    </div>
    <label>Цена в евро<input id="e-price" data-scope="edit" data-field="price" value="${edit.price ?? ''}" placeholder="празно = по договаряне"></label>
    <label>Описание<textarea id="e-desc" data-scope="edit" data-field="description">${esc(edit.description)}</textarea></label>
    <div class="row"><button class="btn small red" type="submit">Запази</button><button class="btn small ghost" type="button" data-action="cancel-edit">Отказ</button></div>
  </form>`;
}

function alertsHtml() {
  const notes = state.admin.notifications;
  return `<div class="subhead"><h2>Известия</h2>${notes.length ? '<button class="btn small ghost" data-action="read-all">Маркирай като прочетени</button>' : ''}</div>
    <p class="muted">Нов час влиза тук веднага. Ако включите известията, компютърът също подава сигнал, докато сайтът е отворен и сте влезли.</p>
    <div class="stack">${notes.length ? notes.map((note) => `
      <article class="note ${note.read ? 'read' : 'unread'}">
        <div><b>${esc(note.title)}</b><div>${esc(note.body)}</div><div class="muted">${esc(new Date(note.createdAt).toLocaleString('bg-BG'))}</div></div>
        <button class="btn small dark" data-action="open-note" data-id="${esc(note.id)}" data-booking="${esc(note.bookingId)}">Към часа</button>
      </article>`).join('') : '<p class="card">Няма известия.</p>'}</div>`;
}

function passwordHtml() {
  const pass = state.admin.password;
  return `<form class="card form" data-action="password" style="max-width:480px">
    <h2>Смяна на паролата</h2>
    <label>Текуща<input id="p-current" data-scope="password" data-field="current" type="password" value="${esc(pass.current)}"></label>
    <label>Нова<input id="p-next" data-scope="password" data-field="next" type="password" value="${esc(pass.next)}"></label>
    <label>Повтори новата<input id="p-again" data-scope="password" data-field="again" type="password" value="${esc(pass.again)}"></label>
    <button class="btn red" type="submit">Смени паролата</button>
  </form>`;
}

function syncRoute() {
  const hash = location.hash || '#/';
  const previous = state.view;
  if (hash.startsWith('#/admin')) state.view = 'admin';
  else if (hash.startsWith('#/ready')) state.view = 'ready';
  else if (hash.startsWith('#/book')) {
    state.view = 'book';
    const serviceId = new URLSearchParams(hash.split('?')[1] || '').get('service') || '';
    const known = Boolean(serviceId && state.services.some((service) => service.id === serviceId));
    if (known) {
      if (!state.book || previous !== 'book' || state.book.serviceId !== serviceId) state.book = freshBook(serviceId);
    } else if (!state.book || previous !== 'book' || hash === '#/book') state.book = freshBook('');
  } else state.view = 'home';
}

async function loadSlots() {
  state.book.loadingSlots = true;
  state.book.error = '';
  paint();
  try {
    const data = await api(`/api/slots?date=${state.book.date}&serviceId=${state.book.serviceId}`);
    state.book.slots = data.slots;
    state.book.slotsNote = data.reason || 'Няма свободен час за тази дата.';
    if (!data.slots.includes(state.book.time)) state.book.time = '';
  } catch (error) {
    state.book.slots = [];
    state.book.slotsNote = error.message;
  } finally {
    state.book.loadingSlots = false;
    paint();
  }
}

function rememberInput(event) {
  const field = event.target.dataset.field;
  const scope = event.target.dataset.scope;
  if (!field || !scope) return;
  if (scope === 'form') state.book.form[field] = event.target.value;
  else if (scope === 'draft') state.admin.draft[field] = event.target.value;
  else if (scope === 'edit') state.admin.edit[field] = event.target.value;
  else if (scope === 'password') state.admin.password[field] = event.target.value;
  else if (scope === 'login') state.admin.login = event.target.value;
  else if (scope === 'admin') state.admin[field] = event.target.value;
}

async function onClick(event) {
  const node = event.target.closest('[data-action]');
  if (!node || node.closest('form') && node.type === 'submit') return;
  const action = node.dataset.action;
  if (action === 'book') {
    state.book = freshBook(node.dataset.id);
    const next = `#/book?service=${node.dataset.id}`;
    if (location.hash === next) { syncRoute(); paint(); }
    else location.hash = next;
    return;
  }
  if (action === 'pick-service') {
    state.book.serviceId = node.dataset.id;
    state.book.date = '';
    state.book.time = '';
    state.book.error = '';
    paint();
  }
  if (action === 'goto') {
    const step = Number(node.dataset.step);
    if (step < state.book.step || (step === 2 && state.book.serviceId) || (step === 3 && state.book.time) || step === 1) {
      state.book.step = step;
      paint();
    }
  }
  if (action === 'back') {
    state.book.step -= 1;
    paint();
  }
  if (action === 'next' && canNext()) {
    state.book.step += 1;
    state.book.error = '';
    paint();
  }
  if (action === 'month') {
    let { year, month } = state.book;
    month += Number(node.dataset.delta);
    if (month < 1) { month = 12; year -= 1; }
    if (month > 12) { month = 1; year += 1; }
    const today = sofiaParts().date;
    const current = today.slice(0, 7);
    const target = `${year}-${String(month).padStart(2, '0')}`;
    const maxDate = addDays(today, state.business.horizonDays).slice(0, 7);
    if (target < current || target > maxDate) return;
    state.book.year = year;
    state.book.month = month;
    paint();
  }
  if (action === 'pick-date') {
    state.book.date = node.dataset.date;
    state.book.time = '';
    await loadSlots();
  }
  if (action === 'pick-time') {
    state.book.time = node.dataset.time;
    paint();
  }
  if (action === 'confirm') await confirmBooking();
  if (action === 'tab') {
    state.admin.tab = node.dataset.tab;
    state.admin.formError = '';
    paint();
  }
  if (action === 'filter') {
    state.admin.filter = node.dataset.filter;
    paint();
  }
  if (action === 'logout') {
    state.admin.token = '';
    sessionStorage.removeItem('primos_token');
    paint();
  }
  if (action === 'enable-notify') await enableNotify();
  if (action === 'status') await setStatus(node.dataset.id, node.dataset.status);
  if (action === 'hide') await setHidden(node.dataset.id, node.dataset.hidden === '1');
  if (action === 'edit') {
    const service = managedServices().find((item) => item.id === node.dataset.id);
    state.admin.editId = service.id;
    state.admin.edit = { ...service, price: service.price ?? '', durationMin: String(service.durationMin) };
    paint();
  }
  if (action === 'cancel-edit') {
    state.admin.editId = '';
    paint();
  }
  if (action === 'remove') await removeService(node.dataset.id);
  if (action === 'read-all') {
    await api('/api/admin/notifications/read', { method: 'POST', auth: true, body: { all: true } });
    await poll();
  }
  if (action === 'open-note') {
    await api('/api/admin/notifications/read', { method: 'POST', auth: true, body: { ids: [node.dataset.id] } });
    state.admin.highlight = node.dataset.booking;
    state.admin.tab = 'bookings';
    state.admin.filter = 'all';
    await poll();
  }
}

async function onSubmit(event) {
  const form = event.target.closest('form');
  if (!form) return;
  event.preventDefault();
  const action = form.dataset.action;
  if (action === 'details') {
    if (canNext()) {
      state.book.step = 4;
      state.book.error = '';
    } else state.book.error = 'Въведете име и валиден телефон.';
    paint();
  }
  if (action === 'login') {
    try {
      const data = await api('/api/admin/login', { method: 'POST', body: { password: state.admin.login } });
      state.admin.token = data.token;
      sessionStorage.setItem('primos_token', data.token);
      state.admin.error = '';
      state.admin.login = '';
      state.admin.pollReady = false;
      await poll();
    } catch (error) {
      state.admin.error = error.message;
      paint();
    }
  }
  if (action === 'add-service') await saveService('/api/admin/services', 'POST', state.admin.draft, true);
  if (action === 'save-service') await saveService(`/api/admin/services/${form.dataset.id}`, 'PUT', state.admin.edit, false);
  if (action === 'password') {
    try {
      await api('/api/admin/password', { method: 'POST', auth: true, body: state.admin.password });
      state.admin.password = { current: '', next: '', again: '' };
      state.admin.formError = '';
      toast('Паролата е сменена.');
      paint();
    } catch (error) {
      state.admin.formError = error.message;
      paint();
    }
  }
}

function payloadFrom(source) {
  return {
    name: source.name,
    category: source.category,
    durationMin: Number(source.durationMin),
    price: source.price === '' ? null : Number(String(source.price).replace(',', '.')),
    description: source.description,
  };
}

async function saveService(url, method, source, isNew) {
  try {
    await api(url, { method, auth: true, body: payloadFrom(source) });
    if (isNew) state.admin.draft = emptyDraft();
    state.admin.editId = '';
    state.admin.formError = '';
    toast(isNew ? 'Услугата е добавена.' : 'Услугата е променена.');
    await poll();
  } catch (error) {
    state.admin.formError = error.message;
    paint();
  }
}

function useServiceLists(all) {
  state.admin.services = all;
  state.services = all.filter((service) => !service.hidden);
}

async function setHidden(id, hidden) {
  try {
    await api(`/api/admin/services/${id}`, { method: 'PATCH', auth: true, body: { hidden } });
    state.admin.formError = '';
    toast(hidden ? 'Услугата е скрита от клиентите.' : 'Услугата отново се вижда.');
    await poll();
  } catch (error) {
    state.admin.formError = error.message;
    paint();
  }
}

async function removeService(id) {
  const service = state.services.find((item) => item.id === id);
  if (!service || !confirm(`Да се премахне ли „${service.name}“?`)) return;
  try {
    await api(`/api/admin/services/${id}`, { method: 'DELETE', auth: true });
    toast('Услугата е премахната.');
    await poll();
  } catch (error) {
    state.admin.formError = error.message;
    paint();
  }
}

async function setStatus(id, status) {
  try {
    await api(`/api/admin/bookings/${encodeURIComponent(id)}`, { method: 'PATCH', auth: true, body: { status } });
    await poll();
  } catch (error) {
    state.admin.formError = error.message;
    paint();
  }
}

async function confirmBooking() {
  const service = selectedService();
  state.book.sending = true;
  state.book.error = '';
  paint();
  try {
    const data = await api('/api/bookings', {
      method: 'POST',
      body: { serviceId: service.id, date: state.book.date, time: state.book.time, ...state.book.form },
    });
    state.ready = data.booking;
    sessionStorage.setItem('primos_last', JSON.stringify(data.booking));
    state.book = null;
    location.hash = '#/ready';
  } catch (error) {
    state.book.sending = false;
    state.book.error = error.message;
    if (error.message.includes('зает')) {
      state.book.step = 2;
      await loadSlots();
    } else paint();
  }
}

async function enableNotify() {
  if (!('Notification' in window)) {
    toast('Този браузър не показва системни известия. Те остават в сайта.');
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    localStorage.setItem('primos_notify', '1');
    toast('Известията на компютъра са включени.');
  } else toast('Известията в сайта остават активни.');
}

function adminSnapshot() {
  return JSON.stringify({
    unread: state.admin.unread,
    bookings: state.admin.bookings.map((item) => [item.id, item.status]),
    services: managedServices().map((item) => [item.id, item.name, item.price, item.category, item.durationMin, item.description, item.hidden]),
    notes: state.admin.notifications.map((item) => [item.id, item.read]),
  });
}

async function poll() {
  if (!state.admin.token) return;
  try {
    const before = adminSnapshot();
    const data = await api('/api/admin/state', { auth: true });
    const known = new Set(state.admin.notifications.map((note) => note.id));
    useServiceLists(data.services);
    state.admin.bookings = data.bookings;
    state.admin.notifications = data.notifications;
    state.admin.unread = data.unread;
    const fresh = state.admin.pollReady ? data.notifications.filter((note) => !note.read && !known.has(note.id)) : [];
    state.admin.pollReady = true;
    fresh.forEach((note) => {
      toast(`${note.title}: ${note.body}`);
      beep();
      desktopNotify(note);
    });
    if (adminSnapshot() === before) return;
    const typing = document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if (!typing) paint();
    else {
      const badge = document.getElementById('unread-badge');
      if (badge) badge.textContent = String(state.admin.unread);
    }
  } catch (error) {
    if (!state.admin.token && state.view === 'admin') {
      state.admin.error = error.message;
      paint();
    }
  }
}

document.getElementById('app').addEventListener('click', onClick);
document.getElementById('app').addEventListener('input', (event) => {
  rememberInput(event);
  if (event.target.dataset.scope === 'form' || event.target.dataset.field === 'query') paint();
});
document.getElementById('app').addEventListener('change', rememberInput);
document.getElementById('app').addEventListener('submit', onSubmit);
window.addEventListener('hashchange', () => { syncRoute(); paint(); });

async function boot() {
  const data = await api('/api/bootstrap');
  state.business = data.business;
  state.services = data.services;
  const saved = sessionStorage.getItem('primos_last');
  if (saved) state.ready = JSON.parse(saved);
  syncRoute();
  paint();
  if (state.admin.token) await poll();
  setInterval(poll, 5000);
}

boot().catch((error) => {
  document.getElementById('app').innerHTML = `<p class="card wrap" style="margin-top:24px">${esc(error.message)}</p>`;
});
