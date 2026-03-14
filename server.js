const express = require('express');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const session = require('express-session');
const LokiStore = require('connect-loki')(session);
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { db, stmt } = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

// Trust proxy (required for secure cookies behind Railway/reverse proxy)
app.set('trust proxy', 1);

// --- Security middleware ---
const isProduction = process.env.NODE_ENV === 'production';
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
      upgradeInsecureRequests: isProduction ? [] : null,
    },
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  crossOriginEmbedderPolicy: false,
}));

app.use(express.json({ limit: '100kb' }));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Zu viele Anfragen, bitte später erneut versuchen.' },
});
app.use('/api/', apiLimiter);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Zu viele Anmeldeversuche, bitte später erneut versuchen.' },
});

// Session
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
app.use(session({
  store: new LokiStore({ path: path.join(process.env.DATA_DIR || __dirname, 'sessions.db') }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    secure: isProduction,
  },
}));

// Static files (login page must be accessible without auth)
app.use(express.static(path.join(__dirname, 'public')));

// --- Helpers ---
function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated) {
    return next();
  }
  res.status(401).json({ error: 'Nicht angemeldet' });
}

function parseId(req, res) {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id) || id <= 0) {
    res.status(400).json({ error: 'Ungültige ID' });
    return null;
  }
  return id;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function validateDate(str) {
  if (!DATE_RE.test(str)) return false;
  const d = new Date(str + 'T12:00:00');
  return !isNaN(d.getTime());
}

function validateTime(str) {
  if (!TIME_RE.test(str)) return false;
  const [h, m] = str.split(':').map(Number);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

function timeToMinutes(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

// Async route wrapper — catches errors and forwards to global handler
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

// --- AUTH ROUTES ---

app.post('/api/auth/login', loginLimiter, asyncHandler(async (req, res) => {
  const { password } = req.body;
  if (!password || typeof password !== 'string') {
    return res.status(400).json({ error: 'Passwort ist erforderlich' });
  }

  const row = stmt.getSetting.get('password_hash');
  if (!row) {
    return res.status(500).json({ error: 'Kein Passwort konfiguriert' });
  }

  const valid = bcrypt.compareSync(password, row.value);
  if (!valid) {
    return res.status(401).json({ error: 'Falsches Passwort' });
  }

  req.session.authenticated = true;

  const mustChange = stmt.getSetting.get('must_change_password');
  res.json({
    success: true,
    mustChangePassword: mustChange && mustChange.value === '1',
  });
}));

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.json({ success: true });
  });
});

app.get('/api/auth/status', (req, res) => {
  res.json({ authenticated: !!(req.session && req.session.authenticated) });
});

app.post('/api/auth/change-password', requireAuth, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 4) {
    return res.status(400).json({ error: 'Neues Passwort muss mindestens 4 Zeichen lang sein' });
  }

  const row = stmt.getSetting.get('password_hash');
  if (!row) {
    return res.status(500).json({ error: 'Kein Passwort konfiguriert' });
  }

  // If must_change_password is set, skip current password check (first login)
  const mustChange = stmt.getSetting.get('must_change_password');
  if (!(mustChange && mustChange.value === '1')) {
    if (!currentPassword || !bcrypt.compareSync(currentPassword, row.value)) {
      return res.status(401).json({ error: 'Aktuelles Passwort ist falsch' });
    }
  }

  const hash = bcrypt.hashSync(newPassword, 10);
  stmt.setSetting.run('password_hash', hash);
  stmt.setSetting.run('must_change_password', '0');

  res.json({ success: true });
}));

// --- All API routes below require auth ---
app.use('/api', requireAuth);

// --- CUSTOMERS ---

app.get('/api/customers', asyncHandler(async (req, res) => {
  const search = req.query.search;
  let customers;
  if (search && typeof search === 'string') {
    const pattern = `%${search}%`;
    customers = stmt.searchCustomers.all(pattern, pattern);
  } else {
    customers = stmt.allCustomers.all();
  }
  res.json(customers);
}));

app.get('/api/customers/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const customer = stmt.getCustomer.get(id);
  if (!customer) return res.status(404).json({ error: 'Kunde nicht gefunden' });

  const appointments = stmt.appointmentsByCustomer.all(id);
  const templates = stmt.templatesByCustomer.all(id);

  res.json({ ...customer, appointments, templates });
}));

app.post('/api/customers', asyncHandler(async (req, res) => {
  const { name, phone, email, notes } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Name ist erforderlich' });
  }

  const result = stmt.insertCustomer.run(name.trim(), phone || '', email || '', notes || '');
  res.json({ id: Number(result.lastInsertRowid), name: name.trim(), phone, email, notes });
}));

app.put('/api/customers/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getCustomer.get(id);
  if (!existing) return res.status(404).json({ error: 'Kunde nicht gefunden' });

  const { name, phone, email, notes } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Name ist erforderlich' });
  }

  stmt.updateCustomer.run(name.trim(), phone || '', email || '', notes || '', id);
  res.json({ success: true });
}));

app.delete('/api/customers/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getCustomer.get(id);
  if (!existing) return res.status(404).json({ error: 'Kunde nicht gefunden' });

  // CASCADE handles appointments and templates automatically
  stmt.deleteCustomer.run(id);
  res.json({ success: true });
}));

// --- SERVICES ---

app.get('/api/services', asyncHandler(async (req, res) => {
  const services = stmt.activeServices.all();
  res.json(services);
}));

app.post('/api/services', asyncHandler(async (req, res) => {
  const { name, default_duration, price } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Name ist erforderlich' });
  }

  const duration = parseInt(default_duration, 10) || 30;
  const p = parseFloat(price) || 0;
  const result = stmt.insertService.run(name.trim(), duration, p);
  res.json({ id: Number(result.lastInsertRowid), name: name.trim(), default_duration: duration, price: p });
}));

app.put('/api/services/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getService.get(id);
  if (!existing) return res.status(404).json({ error: 'Leistung nicht gefunden' });

  const { name, default_duration, price } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Name ist erforderlich' });
  }

  const duration = parseInt(default_duration, 10) || 30;
  const p = parseFloat(price) || 0;
  stmt.updateService.run(name.trim(), duration, p, id);
  res.json({ success: true });
}));

app.delete('/api/services/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getService.get(id);
  if (!existing) return res.status(404).json({ error: 'Leistung nicht gefunden' });

  stmt.deactivateService.run(id);
  res.json({ success: true });
}));

// --- CUSTOMER TEMPLATES ---

app.get('/api/customers/:id/templates', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const templates = stmt.templatesByCustomer.all(id);
  res.json(templates);
}));

app.post('/api/customers/:id/templates', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const customer = stmt.getCustomer.get(id);
  if (!customer) return res.status(404).json({ error: 'Kunde nicht gefunden' });

  const { title, notes, service, duration } = req.body;
  if (!title || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'Titel ist erforderlich' });
  }

  const dur = parseInt(duration, 10) || 0;
  const result = stmt.insertTemplate.run(id, title.trim(), notes || '', service || '', dur);
  res.json({ id: Number(result.lastInsertRowid), title: title.trim(), notes, service, duration: dur });
}));

app.put('/api/templates/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getTemplate.get(id);
  if (!existing) return res.status(404).json({ error: 'Vorlage nicht gefunden' });

  const { title, notes, service, duration } = req.body;
  if (!title || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'Titel ist erforderlich' });
  }

  const dur = parseInt(duration, 10) || 0;
  stmt.updateTemplate.run(title.trim(), notes || '', service || '', dur, id);
  res.json({ success: true });
}));

app.delete('/api/templates/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getTemplate.get(id);
  if (!existing) return res.status(404).json({ error: 'Vorlage nicht gefunden' });

  stmt.deleteTemplate.run(id);
  res.json({ success: true });
}));

// --- APPOINTMENTS ---

app.get('/api/appointments', asyncHandler(async (req, res) => {
  const { date, from, to } = req.query;

  if (from && to) {
    if (!validateDate(from) || !validateDate(to)) {
      return res.status(400).json({ error: 'Ungültiges Datumsformat (YYYY-MM-DD)' });
    }
    const appointments = stmt.appointmentsByRange.all(from, to);
    return res.json(appointments);
  }

  if (!date) return res.status(400).json({ error: 'Datum ist erforderlich' });
  if (!validateDate(date)) return res.status(400).json({ error: 'Ungültiges Datumsformat (YYYY-MM-DD)' });

  const appointments = stmt.appointmentsByDate.all(date);
  res.json(appointments);
}));

app.get('/api/appointments/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const appointment = stmt.getAppointment.get(id);
  if (!appointment) return res.status(404).json({ error: 'Termin nicht gefunden' });

  res.json(appointment);
}));

app.post('/api/appointments', asyncHandler(async (req, res) => {
  const { customer_id, date, start_time, end_time, service, notes } = req.body;

  if (!customer_id || !date || !start_time || !end_time) {
    return res.status(400).json({ error: 'Pflichtfelder fehlen' });
  }

  const custId = parseInt(customer_id, 10);
  if (isNaN(custId) || custId <= 0) {
    return res.status(400).json({ error: 'Ungültige Kunden-ID' });
  }

  if (!validateDate(date)) return res.status(400).json({ error: 'Ungültiges Datumsformat (YYYY-MM-DD)' });
  if (!validateTime(start_time)) return res.status(400).json({ error: 'Ungültige Startzeit (HH:MM)' });
  if (!validateTime(end_time)) return res.status(400).json({ error: 'Ungültige Endzeit (HH:MM)' });

  if (timeToMinutes(end_time) <= timeToMinutes(start_time)) {
    return res.status(400).json({ error: 'Endzeit muss nach Startzeit liegen' });
  }

  const customer = stmt.getCustomer.get(custId);
  if (!customer) return res.status(400).json({ error: 'Kunde nicht gefunden' });

  // Check for overlapping appointments
  const overlaps = stmt.overlappingAppointments.all(date, 0, end_time, start_time);
  if (overlaps.length > 0) {
    return res.status(409).json({ error: 'Zeitüberschneidung mit einem anderen Termin' });
  }

  const result = stmt.insertAppointment.run(custId, date, start_time, end_time, service || '', notes || '');
  res.json({ id: Number(result.lastInsertRowid) });
}));

app.put('/api/appointments/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getAppointment.get(id);
  if (!existing) return res.status(404).json({ error: 'Termin nicht gefunden' });

  const { customer_id, date, start_time, end_time, service, notes } = req.body;

  if (!customer_id || !date || !start_time || !end_time) {
    return res.status(400).json({ error: 'Pflichtfelder fehlen' });
  }

  const custId = parseInt(customer_id, 10);
  if (isNaN(custId) || custId <= 0) {
    return res.status(400).json({ error: 'Ungültige Kunden-ID' });
  }

  if (!validateDate(date)) return res.status(400).json({ error: 'Ungültiges Datumsformat (YYYY-MM-DD)' });
  if (!validateTime(start_time)) return res.status(400).json({ error: 'Ungültige Startzeit (HH:MM)' });
  if (!validateTime(end_time)) return res.status(400).json({ error: 'Ungültige Endzeit (HH:MM)' });

  if (timeToMinutes(end_time) <= timeToMinutes(start_time)) {
    return res.status(400).json({ error: 'Endzeit muss nach Startzeit liegen' });
  }

  const customer = stmt.getCustomer.get(custId);
  if (!customer) return res.status(400).json({ error: 'Kunde nicht gefunden' });

  // Check for overlapping appointments (excluding this one)
  const overlaps = stmt.overlappingAppointments.all(date, id, end_time, start_time);
  if (overlaps.length > 0) {
    return res.status(409).json({ error: 'Zeitüberschneidung mit einem anderen Termin' });
  }

  stmt.updateAppointment.run(custId, date, start_time, end_time, service || '', notes || '', id);
  res.json({ success: true });
}));

app.delete('/api/appointments/:id', asyncHandler(async (req, res) => {
  const id = parseId(req, res);
  if (id === null) return;

  const existing = stmt.getAppointment.get(id);
  if (!existing) return res.status(404).json({ error: 'Termin nicht gefunden' });

  stmt.deleteAppointment.run(id);
  res.json({ success: true });
}));

// --- 404 catch-all for API (Express v5 syntax) ---
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpunkt nicht gefunden' });
});

// --- Global error handler ---
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: 'Interner Serverfehler' });
});

app.listen(PORT, () => {
  console.log(`Buchung läuft auf http://localhost:${PORT}`);
});
