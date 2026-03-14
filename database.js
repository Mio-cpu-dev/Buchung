const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || __dirname;
const db = new Database(path.join(DATA_DIR, 'buchung.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// --- Schema ---
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT DEFAULT '',
    email TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    default_duration INTEGER DEFAULT 30,
    price REAL DEFAULT 0,
    active INTEGER DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    service TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS customer_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    notes TEXT DEFAULT '',
    service TEXT DEFAULT '',
    duration INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(date);
  CREATE INDEX IF NOT EXISTS idx_appointments_customer ON appointments(customer_id);
  CREATE INDEX IF NOT EXISTS idx_templates_customer ON customer_templates(customer_id);
`);

// --- Migration: add ON DELETE CASCADE if missing ---
// SQLite doesn't support ALTER CONSTRAINT, so we check and recreate if needed
const migrateIfNeeded = db.transaction(() => {
  const aptFk = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='appointments'").get();
  if (aptFk && aptFk.sql && !aptFk.sql.includes('ON DELETE CASCADE')) {
    db.exec(`
      CREATE TABLE appointments_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        service TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
      );
      INSERT INTO appointments_new SELECT * FROM appointments;
      DROP TABLE appointments;
      ALTER TABLE appointments_new RENAME TO appointments;
      CREATE INDEX idx_appointments_date ON appointments(date);
      CREATE INDEX idx_appointments_customer ON appointments(customer_id);
    `);
  }

  const tplFk = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='customer_templates'").get();
  if (tplFk && tplFk.sql && !tplFk.sql.includes('ON DELETE CASCADE')) {
    db.exec(`
      CREATE TABLE customer_templates_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        notes TEXT DEFAULT '',
        service TEXT DEFAULT '',
        duration INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
      );
      INSERT INTO customer_templates_new SELECT * FROM customer_templates;
      DROP TABLE customer_templates;
      ALTER TABLE customer_templates_new RENAME TO customer_templates;
      CREATE INDEX idx_templates_customer ON customer_templates(customer_id);
    `);
  }
});
migrateIfNeeded();

// --- Default services ---
const insertDefaults = db.transaction(() => {
  const count = db.prepare('SELECT COUNT(*) as c FROM services').get();
  if (count.c === 0) {
    const insert = db.prepare('INSERT INTO services (name, default_duration, price) VALUES (?, ?, ?)');
    insert.run('Haarschnitt', 30, 25);
    insert.run('Färben', 90, 60);
    insert.run('Strähnen', 120, 80);
    insert.run('Waschen & Föhnen', 30, 15);
    insert.run('Styling', 45, 35);
    insert.run('Bartpflege', 20, 15);
  }
});
insertDefaults();

// --- Default admin password (must be changed on first login) ---
const setupDefaultPassword = db.transaction(() => {
  const existing = db.prepare("SELECT value FROM settings WHERE key = 'password_hash'").get();
  if (!existing) {
    const initialPassword = process.env.INITIAL_PASSWORD || 'admin';
    const hash = bcrypt.hashSync(initialPassword, 10);
    db.prepare("INSERT INTO settings (key, value) VALUES ('password_hash', ?)").run(hash);
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('must_change_password', '1')").run();
  }
});
setupDefaultPassword();

// --- Prepared statements ---
const stmt = {
  // Settings
  getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
  setSetting: db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'),

  // Customers
  allCustomers: db.prepare('SELECT * FROM customers ORDER BY name'),
  searchCustomers: db.prepare('SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? ORDER BY name'),
  getCustomer: db.prepare('SELECT * FROM customers WHERE id = ?'),
  insertCustomer: db.prepare('INSERT INTO customers (name, phone, email, notes) VALUES (?, ?, ?, ?)'),
  updateCustomer: db.prepare('UPDATE customers SET name = ?, phone = ?, email = ?, notes = ? WHERE id = ?'),
  deleteCustomer: db.prepare('DELETE FROM customers WHERE id = ?'),

  // Services
  activeServices: db.prepare('SELECT * FROM services WHERE active = 1 ORDER BY name'),
  insertService: db.prepare('INSERT INTO services (name, default_duration, price) VALUES (?, ?, ?)'),
  updateService: db.prepare('UPDATE services SET name = ?, default_duration = ?, price = ? WHERE id = ?'),
  deactivateService: db.prepare('UPDATE services SET active = 0 WHERE id = ?'),
  getService: db.prepare('SELECT * FROM services WHERE id = ?'),

  // Appointments
  appointmentsByDate: db.prepare(`
    SELECT a.*, c.name as customer_name, c.phone as customer_phone, c.notes as customer_notes
    FROM appointments a JOIN customers c ON a.customer_id = c.id
    WHERE a.date = ? ORDER BY a.start_time
  `),
  appointmentsByRange: db.prepare(`
    SELECT a.*, c.name as customer_name, c.phone as customer_phone, c.notes as customer_notes
    FROM appointments a JOIN customers c ON a.customer_id = c.id
    WHERE a.date >= ? AND a.date <= ? ORDER BY a.date, a.start_time
  `),
  appointmentsByCustomer: db.prepare('SELECT * FROM appointments WHERE customer_id = ? ORDER BY date DESC, start_time DESC'),
  getAppointment: db.prepare(`
    SELECT a.*, c.name as customer_name, c.phone as customer_phone, c.notes as customer_notes
    FROM appointments a JOIN customers c ON a.customer_id = c.id
    WHERE a.id = ?
  `),
  insertAppointment: db.prepare('INSERT INTO appointments (customer_id, date, start_time, end_time, service, notes) VALUES (?, ?, ?, ?, ?, ?)'),
  updateAppointment: db.prepare('UPDATE appointments SET customer_id = ?, date = ?, start_time = ?, end_time = ?, service = ?, notes = ? WHERE id = ?'),
  deleteAppointment: db.prepare('DELETE FROM appointments WHERE id = ?'),
  overlappingAppointments: db.prepare(`
    SELECT id FROM appointments
    WHERE date = ? AND id != ? AND start_time < ? AND end_time > ?
  `),

  // Templates
  templatesByCustomer: db.prepare('SELECT * FROM customer_templates WHERE customer_id = ? ORDER BY title'),
  getTemplate: db.prepare('SELECT * FROM customer_templates WHERE id = ?'),
  insertTemplate: db.prepare('INSERT INTO customer_templates (customer_id, title, notes, service, duration) VALUES (?, ?, ?, ?, ?)'),
  updateTemplate: db.prepare('UPDATE customer_templates SET title = ?, notes = ?, service = ?, duration = ? WHERE id = ?'),
  deleteTemplate: db.prepare('DELETE FROM customer_templates WHERE id = ?'),
};

module.exports = { db, stmt };
