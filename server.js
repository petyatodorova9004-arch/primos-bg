const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3847;
const ROOT = path.join(__dirname, 'public');
const DB_PATH = path.join(__dirname, 'data', 'db.json');
const TOKENS = new Map();
const TOKEN_MS = 1000 * 60 * 60 * 12;

const BUSINESS = {
  name: 'Примос БГ',
  legal: 'ПРИМОС БГ ООД',
  city: 'Стара Загора',
  address: 'ж.к. Индустриален, бивше АПК, ПИ № 196',
  phones: [
    { label: 'Сервиз и ГТП', tel: '+359888942222', display: '0888 942 222' },
    { label: 'Q-Service', tel: '+359885298222', display: '0885 298 222' },
  ],
  permit: '1939',
  facebook: 'https://www.facebook.com/profile.php?id=61553779211302',
  map: { lat: 42.40749, lng: 25.647327 },
  hours: [
    { days: [1, 2, 3, 4, 5], open: '08:00', close: '18:00', label: 'Понеделник – петък' },
    { days: [6], open: '08:00', close: '17:00', label: 'Събота' },
    { days: [0], open: null, close: null, label: 'Неделя' },
  ],
  leadMin: 60,
  horizonDays: 45,
  vehicles: [
    { ok: true, name: 'Леки коли и бусове до 3,5 т' },
    { ok: true, name: 'Леки ремаркета' },
    { ok: true, name: 'Камиони над 3,5 т и тежки ремаркета' },
    { ok: true, name: 'Автобуси и микробуси' },
    { ok: false, name: 'Мотоциклети, мотопеди и АТВ' },
  ],
};

const SEED = [
  { id: 'gtp-m1', name: 'ГТП — лек автомобил', category: 'gtp', durationMin: 30, price: null, sort: 10, description: 'Годишен технически преглед на лек автомобил. Разрешение № 1939.' },
  { id: 'gtp-n1', name: 'ГТП — лекотоварен до 3,5 т', category: 'gtp', durationMin: 45, price: null, sort: 20, description: 'Годишен технически преглед на бус или лекотоварен автомобил до 3,5 т.' },
  { id: 'gtp-n', name: 'ГТП — камион над 3,5 т', category: 'gtp', durationMin: 60, price: null, sort: 30, description: 'Годишен технически преглед на камион и тежко ремарке.' },
  { id: 'gtp-bus', name: 'ГТП — автобус / микробус', category: 'gtp', durationMin: 60, price: null, sort: 40, description: 'Годишен технически преглед на автобус или микробус.' },
  { id: 'gtp-o', name: 'ГТП — ремарке', category: 'gtp', durationMin: 30, price: null, sort: 50, description: 'Годишен технически преглед на ремарке.' },
  { id: 'q-diag', name: 'Q-Service — диагностика', category: 'qservice', durationMin: 60, price: null, sort: 60, description: 'Компютърна диагностика по стандарта на мрежата Q-Service Truck.' },
  { id: 'q-brake', name: 'Q-Service — спирачна система', category: 'qservice', durationMin: 120, price: null, sort: 70, description: 'Проверка и ремонт на спирачки за тежкотоварен автомобил. Услуга Q-Service.' },
  { id: 'q-maint', name: 'Q-Service — периодично обслужване', category: 'qservice', durationMin: 90, price: null, sort: 80, description: 'Планово обслужване в сервиз от мрежата Q-Service Truck.' },
  { id: 'q-chassis', name: 'Q-Service — ходова част', category: 'qservice', durationMin: 120, price: null, sort: 90, description: 'Окачване, мостове и ходова част. Отбелязана услуга Q-Service.' },
  { id: 'diag-car', name: 'Диагностика — лек автомобил', category: 'other', durationMin: 60, price: null, sort: 100, description: 'Компютърна диагностика на лек автомобил.' },
  { id: 'oil', name: 'Масла и филтри', category: 'other', durationMin: 45, price: null, sort: 110, description: 'Смяна на масло и филтри.' },
];

function hashPw(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function checkPw(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const verify = crypto.scryptSync(password, salt, 32);
  const left = Buffer.from(hash, 'hex');
  if (left.length !== verify.length) return false;
  return crypto.timingSafeEqual(left, verify);
}

function load() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = {
      passwordHash: hashPw(process.env.PRIMOS_ADMIN_PASSWORD || 'primos1939'),
      services: SEED,
      bookings: [],
      notifications: [],
    };
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

let db = load();
let queue = Promise.resolve();

function withDb(fn) {
  const job = queue.then(() => fn());
  queue = job.then(() => {}, () => {});
  return job;
}

function save() {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function sofiaParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Sofia',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: weekdayMap[get('weekday')],
  };
}

function weekdayOf(ymd) {
  return sofiaParts(new Date(`${ymd}T12:00:00Z`)).weekday;
}

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12));
  return dt.toISOString().slice(0, 10);
}

function toMin(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function fromMin(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function bayOf(category) {
  return category === 'gtp' ? 'gtp' : 'workshop';
}

function bayLabel(bay) {
  return bay === 'gtp' ? 'ГТП линия' : 'Сервизен бокс';
}

function hoursFor(weekday) {
  return BUSINESS.hours.find((row) => row.days.includes(weekday)) || null;
}

function overlaps(startA, durA, startB, durB) {
  const a1 = toMin(startA);
  const a2 = a1 + durA;
  const b1 = toMin(startB);
  const b2 = b1 + durB;
  return a1 < b2 && b1 < a2;
}

function activeBookings(bay, date) {
  return db.bookings.filter((b) => b.date === date && b.bay === bay && (b.status === 'pending' || b.status === 'confirmed'));
}

function slotsFor(service, ymd) {
  const weekday = weekdayOf(ymd);
  const hours = hoursFor(weekday);
  const today = sofiaParts();
  if (ymd < today.date) return { closed: true, reason: 'Минала дата.', slots: [] };
  if (ymd > addDays(today.date, BUSINESS.horizonDays)) return { closed: true, reason: 'Записването е до 45 дни напред.', slots: [] };
  if (!hours || !hours.open) return { closed: true, reason: 'В неделя сервизът не работи.', slots: [] };
  const open = toMin(hours.open);
  const close = toMin(hours.close);
  const taken = activeBookings(bayOf(service.category), ymd);
  const slots = [];
  for (let start = open; start + service.durationMin <= close; start += 30) {
    if (ymd === today.date && start < today.minutes + BUSINESS.leadMin) continue;
    const label = fromMin(start);
    const hit = taken.some((b) => overlaps(label, service.durationMin, b.time, b.durationMin));
    if (!hit) slots.push(label);
  }
  return {
    closed: false,
    reason: slots.length ? '' : 'Няма свободен час за тази дата.',
    slots,
  };
}

function publicService(service) {
  return {
    id: service.id,
    name: service.name,
    category: service.category,
    durationMin: service.durationMin,
    price: service.price,
    description: service.description,
    bay: bayOf(service.category),
    bayLabel: bayLabel(bayOf(service.category)),
    sort: service.sort || 0,
    hidden: service.hidden === true,
  };
}

function listedServices(includeHidden) {
  return db.services
    .filter((service) => includeHidden || service.hidden !== true)
    .map(publicService)
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'bg'));
}

function cleanText(value, max) {
  return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function send(res, status, body, type) {
  const payload = type === 'json' || type == null ? JSON.stringify(body) : body;
  res.writeHead(status, {
    'Content-Type': type === 'json' || type == null ? 'application/json; charset=utf-8' : type,
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 100000) {
        reject(new Error('Твърде големи данни.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Невалидни данни.'));
      }
    });
  });
}

function tokenOf(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

function isAdmin(req) {
  const token = tokenOf(req);
  const exp = TOKENS.get(token);
  if (!exp || exp < Date.now()) {
    TOKENS.delete(token);
    return false;
  }
  return true;
}

function newId(prefix) {
  return `${prefix}${crypto.randomBytes(3).toString('hex')}`;
}

function bookingCode() {
  for (let i = 0; i < 8; i += 1) {
    const code = `ПРМ-${crypto.randomInt(1000, 10000)}`;
    if (!db.bookings.some((b) => b.id === code)) return code;
  }
  return `ПРМ-${Date.now().toString().slice(-6)}`;
}

function formatBgDate(ymd) {
  const [y, m, d] = ymd.split('-');
  return `${d}.${m}.${y}`;
}

function validateService(input, currentId) {
  const name = cleanText(input.name, 80);
  const description = cleanText(input.description, 300);
  const category = ['gtp', 'qservice', 'other'].includes(input.category) ? input.category : '';
  const durationMin = Number(input.durationMin);
  const allowed = [30, 45, 60, 90, 120, 180, 240];
  let price = input.price;
  if (price === '' || price == null) price = null;
  else price = Math.round(Number(price) * 100) / 100;
  if (name.length < 2) return { error: 'Името на услугата е твърде кратко.' };
  if (!category) return { error: 'Изберете вид: ГТП, Q-Service или друга.' };
  if (!allowed.includes(durationMin)) return { error: 'Изберете времетраене от списъка.' };
  if (price != null && (!Number.isFinite(price) || price < 0 || price > 9999)) return { error: 'Цената не е валидна.' };
  const duplicate = db.services.some((s) => s.id !== currentId && s.name.toLowerCase() === name.toLowerCase());
  if (duplicate) return { error: 'Вече има услуга с това име.' };
  return { value: { name, description, category, durationMin, price } };
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/bootstrap') {
    return send(res, 200, { business: BUSINESS, services: listedServices(false) });
  }

  if (req.method === 'GET' && pathname === '/api/slots') {
    const url = new URL(req.url, 'http://localhost');
    const date = url.searchParams.get('date') || '';
    const serviceId = url.searchParams.get('serviceId') || '';
    const service = db.services.find((s) => s.id === serviceId && s.hidden !== true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !service) return send(res, 400, { error: 'Изберете услуга и дата.' });
    return send(res, 200, { date, ...slotsFor(service, date) });
  }

  if (req.method === 'POST' && pathname === '/api/bookings') {
    const input = await readBody(req);
    return withDb(() => {
      const service = db.services.find((s) => s.id === input.serviceId && s.hidden !== true);
      const date = String(input.date || '');
      const time = String(input.time || '');
      const name = cleanText(input.name, 80);
      const phone = cleanText(input.phone, 20);
      const vehicle = cleanText(input.vehicle, 60);
      const plate = cleanText(input.plate, 12).toUpperCase();
      const note = cleanText(input.note, 400);
      if (!service) return send(res, 400, { error: 'Услугата вече не се предлага.' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return send(res, 400, { error: 'Изберете дата и час.' });
      if (name.length < 2) return send(res, 400, { error: 'Въведете име.' });
      if (phone.replace(/\D/g, '').length < 8) return send(res, 400, { error: 'Въведете валиден телефон.' });
      const available = slotsFor(service, date);
      if (!available.slots.includes(time)) return send(res, 409, { error: 'Този час вече е зает или е извън работното време. Изберете друг.' });
      const booking = {
        id: bookingCode(),
        serviceId: service.id,
        serviceName: service.name,
        category: service.category,
        bay: bayOf(service.category),
        bayLabel: bayLabel(bayOf(service.category)),
        durationMin: service.durationMin,
        price: service.price,
        date,
        time,
        name,
        phone,
        vehicle,
        plate,
        note,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      db.bookings.push(booking);
      db.notifications.unshift({
        id: newId('ntf_'),
        bookingId: booking.id,
        title: 'Нов запазен час',
        body: `${name} · ${service.name} · ${formatBgDate(date)} в ${time} · ${phone}`,
        createdAt: booking.createdAt,
        read: false,
      });
      db.notifications = db.notifications.slice(0, 200);
      save();
      return send(res, 201, { booking });
    });
  }

  if (req.method === 'POST' && pathname === '/api/admin/login') {
    const input = await readBody(req);
    if (!checkPw(String(input.password || ''), db.passwordHash)) {
      return send(res, 401, { error: 'Грешна парола.' });
    }
    const token = crypto.randomBytes(24).toString('hex');
    TOKENS.set(token, Date.now() + TOKEN_MS);
    return send(res, 200, { token });
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return send(res, 401, { error: 'Влезте отново като собственик.' });
  }

  if (req.method === 'GET' && pathname === '/api/admin/state') {
    const services = listedServices(true);
    const bookings = [...db.bookings].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
    return send(res, 200, {
      services,
      bookings,
      notifications: db.notifications,
      unread: db.notifications.filter((n) => !n.read).length,
    });
  }

  if (req.method === 'POST' && pathname === '/api/admin/services') {
    const input = await readBody(req);
    return withDb(() => {
      const parsed = validateService(input);
      if (parsed.error) return send(res, 400, { error: parsed.error });
      const maxSort = db.services.reduce((max, s) => Math.max(max, s.sort || 0), 0);
      const service = { id: newId('svc_'), ...parsed.value, hidden: false, sort: maxSort + 10 };
      db.services.push(service);
      save();
      return send(res, 201, { service: publicService(service) });
    });
  }

  const serviceMatch = pathname.match(/^\/api\/admin\/services\/([a-zA-Z0-9_-]+)$/);
  if (serviceMatch && req.method === 'PUT') {
    const input = await readBody(req);
    return withDb(() => {
      const service = db.services.find((s) => s.id === serviceMatch[1]);
      if (!service) return send(res, 404, { error: 'Услугата не е намерена.' });
      const parsed = validateService(input, service.id);
      if (parsed.error) return send(res, 400, { error: parsed.error });
      Object.assign(service, parsed.value);
      save();
      return send(res, 200, { service: publicService(service) });
    });
  }

  if (serviceMatch && req.method === 'PATCH') {
    const input = await readBody(req);
    return withDb(() => {
      const service = db.services.find((s) => s.id === serviceMatch[1]);
      if (!service) return send(res, 404, { error: 'Услугата не е намерена.' });
      if (typeof input.hidden !== 'boolean') return send(res, 400, { error: 'Изберете дали услугата да се вижда.' });
      service.hidden = input.hidden;
      save();
      return send(res, 200, { service: publicService(service) });
    });
  }

  if (serviceMatch && req.method === 'DELETE') {
    return withDb(() => {
      const before = db.services.length;
      db.services = db.services.filter((s) => s.id !== serviceMatch[1]);
      if (db.services.length === before) return send(res, 404, { error: 'Услугата не е намерена.' });
      save();
      return send(res, 200, { ok: true });
    });
  }

  const bookingMatch = pathname.match(/^\/api\/admin\/bookings\/([^/]+)$/);
  if (bookingMatch && req.method === 'PATCH') {
    const input = await readBody(req);
    return withDb(() => {
      const booking = db.bookings.find((b) => b.id === decodeURIComponent(bookingMatch[1]));
      if (!booking) return send(res, 404, { error: 'Часът не е намерен.' });
      if (!['pending', 'confirmed', 'done', 'cancelled'].includes(input.status)) {
        return send(res, 400, { error: 'Невалиден статус.' });
      }
      booking.status = input.status;
      save();
      return send(res, 200, { booking });
    });
  }

  if (req.method === 'POST' && pathname === '/api/admin/notifications/read') {
    const input = await readBody(req);
    return withDb(() => {
      const ids = Array.isArray(input.ids) ? input.ids : null;
      db.notifications.forEach((n) => {
        if (input.all || (ids && ids.includes(n.id))) n.read = true;
      });
      save();
      return send(res, 200, { unread: db.notifications.filter((n) => !n.read).length });
    });
  }

  if (req.method === 'POST' && pathname === '/api/admin/password') {
    const input = await readBody(req);
    return withDb(() => {
      if (!checkPw(String(input.current || ''), db.passwordHash)) return send(res, 400, { error: 'Текущата парола не е вярна.' });
      const next = String(input.next || '');
      if (next.length < 6) return send(res, 400, { error: 'Новата парола трябва да е поне 6 знака.' });
      if (next !== String(input.again || '')) return send(res, 400, { error: 'Двете нови пароли не съвпадат.' });
      db.passwordHash = hashPw(next);
      save();
      return send(res, 200, { ok: true });
    });
  }

  return send(res, 404, { error: 'Няма такъв адрес.' });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const safe = path.resolve(ROOT, rel);
  if (!safe.startsWith(path.resolve(ROOT))) return send(res, 403, { error: 'Отказан достъп.' });
  fs.readFile(safe, (err, buf) => {
    if (err) return send(res, 404, { error: 'Страницата не е намерена.' });
    const ext = path.extname(safe).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.svg': 'image/svg+xml',
    };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  try {
    if (pathname.startsWith('/api/')) await handleApi(req, res, pathname);
    else serveStatic(req, res, pathname);
  } catch (error) {
    send(res, 400, { error: error.message || 'Грешка при заявката.' });
  }
});

server.listen(PORT, () => {
  console.log(`Примос БГ: http://localhost:${PORT}`);
});
