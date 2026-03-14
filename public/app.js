// --- State ---
let currentDate = new Date();
let allCustomers = [];
let allServices = [];
let currentViewMode = 'day';
let customerModalReturnToAppointment = false;
let customerModalReturnToDetail = false;
let customerModalReturnToDetailId = null;
let templateModalReturnToDetail = false;
let templateModalReturnToDetailCustomerId = null;

// --- Helpers ---
function formatDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDateLabel(date) {
  const days = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const months = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  return `${days[date.getDay()]}, ${date.getDate()}. ${months[date.getMonth()]} ${date.getFullYear()}`;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401) {
    showLogin();
    throw new Error('Nicht angemeldet');
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const msg = data.error || 'Ein Fehler ist aufgetreten';
    alert(msg);
    throw new Error(msg);
  }

  return data;
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function debounce(fn, ms) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}

// --- Auth ---
function showLogin() {
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('app-content').style.display = 'none';
}

function showApp() {
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app-content').style.display = 'block';
  updateDateDisplay();
  loadCurrentView();
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = document.getElementById('login-password').value;
  const errorEl = document.getElementById('login-error');
  errorEl.textContent = '';

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();

    if (!res.ok) {
      errorEl.textContent = data.error || 'Anmeldung fehlgeschlagen';
      return;
    }

    if (data.mustChangePassword) {
      document.getElementById('login-screen').style.display = 'none';
      openModal('change-password-modal');
      return;
    }

    showApp();
  } catch {
    errorEl.textContent = 'Verbindungsfehler';
  }
});

document.getElementById('change-password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const newPw = document.getElementById('new-password').value;
  const confirmPw = document.getElementById('confirm-password').value;
  const errorEl = document.getElementById('change-password-error');
  errorEl.textContent = '';

  if (newPw !== confirmPw) {
    errorEl.textContent = 'Passwörter stimmen nicht überein';
    return;
  }
  if (newPw.length < 4) {
    errorEl.textContent = 'Mindestens 4 Zeichen';
    return;
  }

  try {
    const result = await api('/api/auth/change-password', {
      method: 'POST',
      body: { newPassword: newPw },
    });
    if (result.success) {
      closeModal('change-password-modal');
      showApp();
    }
  } catch {
    errorEl.textContent = 'Fehler beim Ändern des Passworts';
  }
});

document.getElementById('logout-btn').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  showLogin();
});

// Check auth on load
(async () => {
  try {
    const res = await fetch('/api/auth/status');
    const data = await res.json();
    if (data.authenticated) {
      showApp();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
})();

// --- Navigation ---
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`view-${btn.dataset.view}`).classList.add('active');

    if (btn.dataset.view === 'customers') loadCustomers();
    if (btn.dataset.view === 'services') loadServices();
  });
});

// --- Modals ---
function openModal(id) {
  document.getElementById(id).classList.add('open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

function handleModalClose(modal) {
  modal.classList.remove('open');
  if (modal.id === 'customer-modal' && customerModalReturnToDetail && customerModalReturnToDetailId) {
    const returnId = customerModalReturnToDetailId;
    customerModalReturnToDetail = false;
    customerModalReturnToDetailId = null;
    showCustomerDetail(returnId);
  }
  if (modal.id === 'template-modal' && templateModalReturnToDetail && templateModalReturnToDetailCustomerId) {
    const returnId = templateModalReturnToDetailCustomerId;
    templateModalReturnToDetail = false;
    templateModalReturnToDetailCustomerId = null;
    showCustomerDetail(returnId);
  }
}

document.querySelectorAll('.modal .close-btn, .modal .cancel-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    handleModalClose(btn.closest('.modal'));
  });
});

document.querySelectorAll('.modal').forEach(modal => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      handleModalClose(modal);
    }
  });
});

// =====================
// VIEW MODE SWITCHING
// =====================
document.querySelectorAll('.view-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.view-mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentViewMode = btn.dataset.mode;
    updateDateDisplay();
    loadCurrentView();
  });
});

function loadCurrentView() {
  document.getElementById('day-timeline').style.display = 'none';
  document.getElementById('week-view').style.display = 'none';
  document.getElementById('month-view').style.display = 'none';
  document.getElementById('year-view').style.display = 'none';

  switch (currentViewMode) {
    case 'day':
      document.getElementById('day-timeline').style.display = '';
      loadDayView();
      break;
    case 'week':
      document.getElementById('week-view').style.display = 'block';
      loadWeekView();
      break;
    case 'month':
      document.getElementById('month-view').style.display = 'block';
      loadMonthView();
      break;
    case 'year':
      document.getElementById('year-view').style.display = 'block';
      loadYearView();
      break;
  }
}

// =====================
// DAY VIEW
// =====================
const dateLabel = document.getElementById('current-date-label');
const datePicker = document.getElementById('date-picker');
const timeline = document.getElementById('day-timeline');

const monthNames = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const dayNamesShort = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

function updateDateDisplay() {
  if (currentViewMode === 'day') {
    dateLabel.textContent = formatDateLabel(currentDate);
  } else if (currentViewMode === 'week') {
    const monday = getMonday(new Date(currentDate));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    dateLabel.textContent = `${monday.getDate()}. ${monthNames[monday.getMonth()]} – ${sunday.getDate()}. ${monthNames[sunday.getMonth()]} ${sunday.getFullYear()}`;
  } else if (currentViewMode === 'month') {
    dateLabel.textContent = `${monthNames[currentDate.getMonth()]} ${currentDate.getFullYear()}`;
  } else if (currentViewMode === 'year') {
    dateLabel.textContent = `${currentDate.getFullYear()}`;
  }
  datePicker.value = formatDate(currentDate);
}

function navigateBy(delta) {
  switch (currentViewMode) {
    case 'day':
      currentDate.setDate(currentDate.getDate() + delta);
      break;
    case 'week':
      currentDate.setDate(currentDate.getDate() + delta * 7);
      break;
    case 'month':
      currentDate.setMonth(currentDate.getMonth() + delta);
      break;
    case 'year':
      currentDate.setFullYear(currentDate.getFullYear() + delta);
      break;
  }
  updateDateDisplay();
  loadCurrentView();
}

document.getElementById('prev-day').addEventListener('click', () => navigateBy(-1));
document.getElementById('next-day').addEventListener('click', () => navigateBy(1));

document.getElementById('today-btn').addEventListener('click', () => {
  currentDate = new Date();
  updateDateDisplay();
  loadCurrentView();
});

datePicker.addEventListener('change', () => {
  currentDate = new Date(datePicker.value + 'T12:00:00');
  updateDateDisplay();
  loadCurrentView();
});

async function loadDayView() {
  const date = formatDate(currentDate);
  let appointments;
  try {
    appointments = await api(`/api/appointments?date=${date}`);
  } catch { return; }

  // Determine hour range: default 8-18, expand if appointments fall outside
  let minHour = 8;
  let maxHour = 18;
  appointments.forEach(apt => {
    const startH = parseInt(apt.start_time.split(':')[0]);
    const endH = parseInt(apt.end_time.split(':')[0]);
    if (startH < minHour) minHour = startH;
    if (endH >= maxHour) maxHour = endH + 1;
  });

  timeline.innerHTML = '';

  // Group appointments by hour
  const byHour = {};
  for (let h = minHour; h < maxHour; h++) {
    byHour[h] = [];
  }

  appointments.forEach(apt => {
    const hour = parseInt(apt.start_time.split(':')[0]);
    if (byHour[hour] !== undefined) {
      byHour[hour].push(apt);
    }
  });

  for (let h = minHour; h < maxHour; h++) {
    const slot = document.createElement('div');
    slot.className = 'time-slot clickable-slot';

    const timeLabel = document.createElement('div');
    timeLabel.className = 'time-label';
    timeLabel.textContent = `${pad(h)}:00`;

    const slotContent = document.createElement('div');
    slotContent.className = 'time-slot-content';

    (byHour[h] || []).forEach(apt => {
      const card = document.createElement('div');
      card.className = 'appointment-card';
      card.dataset.id = apt.id;

      let notesHtml = '';
      if (apt.notes) {
        notesHtml += `
          <div class="apt-notes">
            <span class="apt-notes-label">Terminnotiz:</span>
            ${escapeHtml(apt.notes)}
          </div>`;
      }
      if (apt.customer_notes) {
        notesHtml += `
          <div class="apt-customer-notes">
            <span class="apt-customer-notes-label">Kundeninfo:</span>
            ${escapeHtml(apt.customer_notes)}
          </div>`;
      }

      card.innerHTML = `
        <div class="apt-time">${escapeHtml(apt.start_time)} - ${escapeHtml(apt.end_time)}</div>
        <div class="apt-customer">${escapeHtml(apt.customer_name)}</div>
        ${apt.service ? `<div class="apt-service">${escapeHtml(apt.service)}</div>` : ''}
        ${notesHtml}
      `;
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        editAppointment(apt.id);
      });
      slotContent.appendChild(card);
    });

    slot.appendChild(timeLabel);
    slot.appendChild(slotContent);

    slot.addEventListener('click', (e) => {
      if (!e.target.closest('.appointment-card')) {
        openNewAppointment(`${pad(h)}:00`);
      }
    });

    timeline.appendChild(slot);
  }
}

// =====================
// WEEK VIEW
// =====================
function getMonday(d) {
  const date = new Date(d);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  return date;
}

async function loadWeekView() {
  const monday = getMonday(new Date(currentDate));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  let appointments;
  try {
    appointments = await api(`/api/appointments?from=${formatDate(monday)}&to=${formatDate(sunday)}`);
  } catch { return; }

  const byDate = {};
  appointments.forEach(apt => {
    if (!byDate[apt.date]) byDate[apt.date] = [];
    byDate[apt.date].push(apt);
  });

  const today = formatDate(new Date());
  let html = '<div class="week-grid">';

  for (let i = 0; i < 7; i++) {
    const day = new Date(monday);
    day.setDate(monday.getDate() + i);
    const dateStr = formatDate(day);
    const isToday = dateStr === today;
    const dayApts = byDate[dateStr] || [];

    html += `<div class="week-day-col">
      <div class="week-day-header ${isToday ? 'today' : ''}" data-date="${escapeHtml(dateStr)}" style="cursor:pointer;">
        <span class="week-day-name">${dayNamesShort[i]}</span>
        <span class="week-day-num">${day.getDate()}</span>
      </div>
      <div class="week-day-body">`;

    dayApts.forEach(apt => {
      html += `<div class="week-apt-card" data-date="${escapeHtml(apt.date)}" data-apt-id="${apt.id}">
        <div class="week-apt-time">${escapeHtml(apt.start_time)} - ${escapeHtml(apt.end_time)}</div>
        <div class="week-apt-name">${escapeHtml(apt.customer_name)}</div>
        ${apt.service ? `<div class="week-apt-service">${escapeHtml(apt.service)}</div>` : ''}
      </div>`;
    });

    if (dayApts.length === 0) {
      html += `<div style="text-align:center;color:var(--text-light);font-size:0.75rem;padding:1rem 0;">—</div>`;
    }

    html += '</div></div>';
  }

  html += '</div>';
  document.getElementById('week-view').innerHTML = html;

  document.querySelectorAll('.week-day-header[data-date]').forEach(el => {
    el.addEventListener('click', () => navigateToDay(el.dataset.date));
  });
  document.querySelectorAll('.week-apt-card[data-apt-id]').forEach(el => {
    el.addEventListener('click', () => navigateToDay(el.dataset.date, parseInt(el.dataset.aptId)));
  });
}

function navigateToDay(dateStr, appointmentId) {
  currentDate = new Date(dateStr + 'T12:00:00');
  currentViewMode = 'day';
  document.querySelectorAll('.view-mode-btn').forEach(b => b.classList.remove('active'));
  document.querySelector('.view-mode-btn[data-mode="day"]').classList.add('active');
  updateDateDisplay();
  loadCurrentView();
  if (appointmentId) {
    setTimeout(() => editAppointment(appointmentId), 300);
  }
}

// =====================
// MONTH VIEW
// =====================
async function loadMonthView() {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  const startDate = getMonday(firstDay);
  const endDate = new Date(lastDay);
  const endDow = endDate.getDay();
  if (endDow !== 0) {
    endDate.setDate(endDate.getDate() + (7 - endDow));
  }

  let appointments;
  try {
    appointments = await api(`/api/appointments?from=${formatDate(startDate)}&to=${formatDate(endDate)}`);
  } catch { return; }

  const byDate = {};
  appointments.forEach(apt => {
    if (!byDate[apt.date]) byDate[apt.date] = [];
    byDate[apt.date].push(apt);
  });

  const today = formatDate(new Date());

  let html = '<div class="month-grid">';
  dayNamesShort.forEach(name => {
    html += `<div class="month-grid-header">${name}</div>`;
  });

  const cursor = new Date(startDate);
  while (cursor <= endDate) {
    const dateStr = formatDate(cursor);
    const isCurrentMonth = cursor.getMonth() === month;
    const isToday = dateStr === today;
    const dayApts = byDate[dateStr] || [];

    html += `<div class="month-day-cell ${!isCurrentMonth ? 'other-month' : ''} ${isToday ? 'today' : ''}" data-date="${escapeHtml(dateStr)}">
      <div class="month-day-num">${cursor.getDate()}</div>`;

    if (dayApts.length > 0) {
      html += `<div class="month-apt-count">${dayApts.length} ${dayApts.length === 1 ? 'Termin' : 'Termine'}</div>`;
      html += '<div class="month-apt-preview">';
      dayApts.slice(0, 3).forEach(apt => {
        html += `<div>${escapeHtml(apt.start_time)} ${escapeHtml(apt.customer_name)}</div>`;
      });
      if (dayApts.length > 3) {
        html += `<div>+${dayApts.length - 3} weitere</div>`;
      }
      html += '</div>';
    }

    html += '</div>';
    cursor.setDate(cursor.getDate() + 1);
  }

  html += '</div>';
  document.getElementById('month-view').innerHTML = html;

  document.querySelectorAll('.month-day-cell[data-date]').forEach(el => {
    el.addEventListener('click', () => navigateToDay(el.dataset.date));
  });
}

// =====================
// YEAR VIEW
// =====================
async function loadYearView() {
  const year = currentDate.getFullYear();
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;

  let appointments;
  try {
    appointments = await api(`/api/appointments?from=${from}&to=${to}`);
  } catch { return; }

  const aptDates = new Set();
  appointments.forEach(apt => aptDates.add(apt.date));

  const today = formatDate(new Date());

  let html = '<div class="year-grid">';

  for (let m = 0; m < 12; m++) {
    html += `<div class="year-month-card">
      <div class="year-month-header" data-month="${m}">${monthNames[m]}</div>
      <div class="year-month-grid">`;

    dayNamesShort.forEach(name => {
      html += `<div class="year-weekday">${name}</div>`;
    });

    const firstDay = new Date(year, m, 1);
    const lastDay = new Date(year, m + 1, 0);

    let startDow = firstDay.getDay();
    startDow = startDow === 0 ? 6 : startDow - 1;
    for (let i = 0; i < startDow; i++) {
      html += '<div class="year-day-cell other-month"></div>';
    }

    for (let d = 1; d <= lastDay.getDate(); d++) {
      const dateStr = `${year}-${pad(m + 1)}-${pad(d)}`;
      const isToday = dateStr === today;
      const hasApt = aptDates.has(dateStr);

      html += `<div class="year-day-cell ${isToday ? 'today' : ''} ${hasApt ? 'has-appointments' : ''}" data-date="${dateStr}">${d}</div>`;
    }

    html += '</div></div>';
  }

  html += '</div>';
  document.getElementById('year-view').innerHTML = html;

  document.querySelectorAll('.year-month-header[data-month]').forEach(el => {
    el.addEventListener('click', () => {
      currentDate = new Date(year, parseInt(el.dataset.month), 1);
      currentViewMode = 'month';
      document.querySelectorAll('.view-mode-btn').forEach(b => b.classList.remove('active'));
      document.querySelector('.view-mode-btn[data-mode="month"]').classList.add('active');
      updateDateDisplay();
      loadCurrentView();
    });
  });

  document.querySelectorAll('.year-day-cell[data-date]').forEach(el => {
    el.addEventListener('click', () => navigateToDay(el.dataset.date));
  });
}

// =====================
// APPOINTMENTS
// =====================
document.getElementById('new-appointment-btn').addEventListener('click', () => {
  openNewAppointment();
});

async function openNewAppointment(startTime) {
  document.getElementById('appointment-modal-title').textContent = 'Neuer Termin';
  document.getElementById('apt-id').value = '';
  document.getElementById('apt-customer-search').value = '';
  document.getElementById('apt-customer-id').value = '';
  document.getElementById('apt-date').value = formatDate(currentDate);
  document.getElementById('apt-start').value = startTime || '';
  document.getElementById('apt-end').value = '';
  document.getElementById('apt-service').value = '';
  document.getElementById('apt-notes').value = '';
  document.getElementById('apt-delete-btn').style.display = 'none';
  document.getElementById('apt-customer-info').style.display = 'none';
  document.getElementById('apt-templates-section').style.display = 'none';

  await loadServiceOptions();
  openModal('appointment-modal');
}

async function editAppointment(id) {
  let apt;
  try {
    apt = await api(`/api/appointments/${id}`);
  } catch { return; }
  if (!apt) return;

  document.getElementById('appointment-modal-title').textContent = 'Termin bearbeiten';
  document.getElementById('apt-id').value = apt.id;
  document.getElementById('apt-customer-search').value = apt.customer_name;
  document.getElementById('apt-customer-id').value = apt.customer_id;
  document.getElementById('apt-date').value = apt.date;
  document.getElementById('apt-start').value = apt.start_time;
  document.getElementById('apt-end').value = apt.end_time;
  document.getElementById('apt-notes').value = apt.notes || '';

  if (apt.customer_notes) {
    document.getElementById('apt-customer-info').style.display = 'block';
    document.getElementById('apt-customer-notes-display').textContent = apt.customer_notes;
  } else {
    document.getElementById('apt-customer-info').style.display = 'none';
  }

  document.getElementById('apt-delete-btn').style.display = 'inline-block';

  await loadServiceOptions();
  document.getElementById('apt-service').value = apt.service || '';

  loadCustomerTemplates(apt.customer_id);
  openModal('appointment-modal');
}

async function loadServiceOptions() {
  try {
    allServices = await api('/api/services');
  } catch { return; }
  const select = document.getElementById('apt-service');
  let optionsHtml = '<option value="">-- Auswählen --</option>';
  allServices.forEach(s => {
    optionsHtml += `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)} (${s.default_duration} Min.)</option>`;
  });
  select.innerHTML = optionsHtml;
}

// Customer search in appointment form (with debounce)
const aptCustomerSearch = document.getElementById('apt-customer-search');
const aptCustomerDropdown = document.getElementById('apt-customer-dropdown');

const debouncedCustomerSearch = debounce(async (query) => {
  if (query.length < 1) {
    aptCustomerDropdown.classList.remove('open');
    return;
  }

  let customers;
  try {
    customers = await api(`/api/customers?search=${encodeURIComponent(query)}`);
  } catch { return; }

  aptCustomerDropdown.innerHTML = '';

  if (customers.length === 0) {
    aptCustomerDropdown.innerHTML = '<div class="dropdown-item">Kein Kunde gefunden</div>';
  } else {
    customers.forEach(c => {
      const item = document.createElement('div');
      item.className = 'dropdown-item';
      item.innerHTML = `<div>${escapeHtml(c.name)}</div>${c.phone ? `<div class="dropdown-sub">${escapeHtml(c.phone)}</div>` : ''}`;
      item.addEventListener('click', () => selectCustomer(c));
      aptCustomerDropdown.appendChild(item);
    });
  }
  aptCustomerDropdown.classList.add('open');
}, 250);

aptCustomerSearch.addEventListener('input', () => {
  debouncedCustomerSearch(aptCustomerSearch.value.trim());
});

aptCustomerSearch.addEventListener('blur', () => {
  setTimeout(() => aptCustomerDropdown.classList.remove('open'), 200);
});

function selectCustomer(customer) {
  aptCustomerSearch.value = customer.name;
  document.getElementById('apt-customer-id').value = customer.id;
  aptCustomerDropdown.classList.remove('open');

  if (customer.notes) {
    document.getElementById('apt-customer-info').style.display = 'block';
    document.getElementById('apt-customer-notes-display').textContent = customer.notes;
  } else {
    document.getElementById('apt-customer-info').style.display = 'none';
  }

  loadCustomerTemplates(customer.id);
}

// Quick new customer from appointment form
document.getElementById('apt-new-customer').addEventListener('click', () => {
  openNewCustomer(true);
});

// Auto-calculate end time based on service duration
function autoCalculateEndTime() {
  const serviceName = document.getElementById('apt-service').value;
  const startTime = document.getElementById('apt-start').value;
  if (!serviceName || !startTime) return;

  const service = allServices.find(s => s.name === serviceName);
  if (!service) return;

  const [h, m] = startTime.split(':').map(Number);
  const totalMin = h * 60 + m + service.default_duration;
  const endH = Math.floor(totalMin / 60);
  const endM = totalMin % 60;
  document.getElementById('apt-end').value = `${pad(endH)}:${pad(endM)}`;
}

document.getElementById('apt-service').addEventListener('change', autoCalculateEndTime);
document.getElementById('apt-start').addEventListener('change', autoCalculateEndTime);

// Save appointment
document.getElementById('appointment-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  const id = document.getElementById('apt-id').value;
  const customerId = document.getElementById('apt-customer-id').value;

  if (!customerId) {
    alert('Bitte einen Kunden auswählen.');
    return;
  }

  const startTime = document.getElementById('apt-start').value;
  const endTime = document.getElementById('apt-end').value;

  // Client-side validation: end > start
  if (startTime && endTime) {
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    if (eh * 60 + em <= sh * 60 + sm) {
      alert('Endzeit muss nach Startzeit liegen.');
      return;
    }
  }

  const data = {
    customer_id: parseInt(customerId),
    date: document.getElementById('apt-date').value,
    start_time: startTime,
    end_time: endTime,
    service: document.getElementById('apt-service').value,
    notes: document.getElementById('apt-notes').value,
  };

  try {
    if (id) {
      await api(`/api/appointments/${id}`, { method: 'PUT', body: data });
    } else {
      await api('/api/appointments', { method: 'POST', body: data });
    }
    closeModal('appointment-modal');
    loadCurrentView();
  } catch {
    // Error already shown by api()
  }
});

// Delete appointment
document.getElementById('apt-delete-btn').addEventListener('click', async () => {
  const id = document.getElementById('apt-id').value;
  if (!id) return;
  if (!confirm('Termin wirklich löschen?')) return;

  try {
    await api(`/api/appointments/${id}`, { method: 'DELETE' });
    closeModal('appointment-modal');
    loadCurrentView();
  } catch {}
});

// =====================
// CUSTOMER TEMPLATES
// =====================
async function loadCustomerTemplates(customerId) {
  const section = document.getElementById('apt-templates-section');
  const list = document.getElementById('apt-templates-list');

  let templates;
  try {
    templates = await api(`/api/customers/${customerId}/templates`);
  } catch { return; }

  if (templates.length === 0) {
    section.style.display = 'block';
    list.innerHTML = '<span style="font-size:0.85rem;color:#7f8c8d;">Keine Vorlagen vorhanden</span>';
    return;
  }

  section.style.display = 'block';
  list.innerHTML = '';

  templates.forEach(tpl => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'template-btn';
    btn.innerHTML = `
      <span class="tpl-apply">${escapeHtml(tpl.title)}</span>
      <span class="tpl-edit" title="Vorlage bearbeiten">&#9998;</span>
    `;

    btn.querySelector('.tpl-apply').addEventListener('click', (e) => {
      e.stopPropagation();
      applyTemplate(tpl);
    });

    btn.querySelector('.tpl-edit').addEventListener('click', (e) => {
      e.stopPropagation();
      openEditTemplate(tpl);
    });

    list.appendChild(btn);
  });
}

function applyTemplate(tpl) {
  if (tpl.notes) {
    const currentNotes = document.getElementById('apt-notes').value;
    document.getElementById('apt-notes').value = currentNotes
      ? currentNotes + '\n' + tpl.notes
      : tpl.notes;
  }
  if (tpl.service) {
    document.getElementById('apt-service').value = tpl.service;
  }
  if (tpl.duration && document.getElementById('apt-start').value) {
    const startTime = document.getElementById('apt-start').value;
    const [h, m] = startTime.split(':').map(Number);
    const totalMin = h * 60 + m + tpl.duration;
    const endH = Math.floor(totalMin / 60);
    const endM = totalMin % 60;
    document.getElementById('apt-end').value = `${pad(endH)}:${pad(endM)}`;
  }
}

// Save current appointment notes as template
document.getElementById('apt-save-as-template').addEventListener('click', async () => {
  const customerId = document.getElementById('apt-customer-id').value;
  if (!customerId) {
    alert('Bitte zuerst einen Kunden auswählen.');
    return;
  }
  openNewTemplate(parseInt(customerId));
});

async function openNewTemplate(customerId) {
  document.getElementById('template-modal-title').textContent = 'Vorlage speichern';
  document.getElementById('tpl-id').value = '';
  document.getElementById('tpl-customer-id').value = customerId;
  document.getElementById('tpl-title').value = '';
  document.getElementById('tpl-notes').value = document.getElementById('apt-notes').value || '';
  document.getElementById('tpl-duration').value = 0;
  document.getElementById('tpl-delete-btn').style.display = 'none';

  await loadTemplateServiceOptions();
  document.getElementById('tpl-service').value = document.getElementById('apt-service').value || '';

  openModal('template-modal');
}

async function openEditTemplate(tpl) {
  document.getElementById('template-modal-title').textContent = 'Vorlage bearbeiten';
  document.getElementById('tpl-id').value = tpl.id;
  document.getElementById('tpl-customer-id').value = tpl.customer_id;
  document.getElementById('tpl-title').value = tpl.title;
  document.getElementById('tpl-notes').value = tpl.notes || '';
  document.getElementById('tpl-duration').value = tpl.duration || 0;
  document.getElementById('tpl-delete-btn').style.display = 'inline-block';

  await loadTemplateServiceOptions();
  document.getElementById('tpl-service').value = tpl.service || '';

  openModal('template-modal');
}

async function loadTemplateServiceOptions() {
  if (allServices.length === 0) {
    try {
      allServices = await api('/api/services');
    } catch { return; }
  }
  const select = document.getElementById('tpl-service');
  let optionsHtml = '<option value="">-- Auswählen --</option>';
  allServices.forEach(s => {
    optionsHtml += `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}</option>`;
  });
  select.innerHTML = optionsHtml;
}

document.getElementById('template-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('tpl-id').value;
  const customerId = document.getElementById('tpl-customer-id').value;
  const data = {
    title: document.getElementById('tpl-title').value,
    notes: document.getElementById('tpl-notes').value,
    service: document.getElementById('tpl-service').value,
    duration: parseInt(document.getElementById('tpl-duration').value) || 0,
  };

  try {
    if (id) {
      await api(`/api/templates/${id}`, { method: 'PUT', body: data });
    } else {
      await api(`/api/customers/${customerId}/templates`, { method: 'POST', body: data });
    }

    closeModal('template-modal');

    if (templateModalReturnToDetail && templateModalReturnToDetailCustomerId) {
      const returnId = templateModalReturnToDetailCustomerId;
      templateModalReturnToDetail = false;
      templateModalReturnToDetailCustomerId = null;
      showCustomerDetail(returnId);
    } else {
      const aptCustomerId = document.getElementById('apt-customer-id').value;
      if (aptCustomerId) {
        loadCustomerTemplates(parseInt(aptCustomerId));
      }
    }
  } catch {}
});

document.getElementById('tpl-delete-btn').addEventListener('click', async () => {
  const id = document.getElementById('tpl-id').value;
  if (!id) return;
  if (!confirm('Vorlage wirklich löschen?')) return;

  try {
    await api(`/api/templates/${id}`, { method: 'DELETE' });
    closeModal('template-modal');

    if (templateModalReturnToDetail && templateModalReturnToDetailCustomerId) {
      const returnId = templateModalReturnToDetailCustomerId;
      templateModalReturnToDetail = false;
      templateModalReturnToDetailCustomerId = null;
      showCustomerDetail(returnId);
    } else {
      const aptCustomerId = document.getElementById('apt-customer-id').value;
      if (aptCustomerId) {
        loadCustomerTemplates(parseInt(aptCustomerId));
      }
    }
  } catch {}
});

// =====================
// CUSTOMERS
// =====================
const debouncedLoadCustomers = debounce((search) => {
  loadCustomers(search);
}, 250);

async function loadCustomers(search = '') {
  const url = search ? `/api/customers?search=${encodeURIComponent(search)}` : '/api/customers';
  try {
    allCustomers = await api(url);
  } catch { return; }

  const list = document.getElementById('customer-list');
  list.innerHTML = '';

  if (allCustomers.length === 0) {
    list.innerHTML = '<div class="empty-state">Keine Kunden gefunden.</div>';
    return;
  }

  allCustomers.forEach(c => {
    const card = document.createElement('div');
    card.className = 'list-card';
    card.innerHTML = `
      <div class="card-main">
        <div class="card-name">${escapeHtml(c.name)}</div>
        <div class="card-sub">${c.phone ? escapeHtml(c.phone) : ''}${c.phone && c.email ? ' · ' : ''}${c.email ? escapeHtml(c.email) : ''}</div>
        ${c.notes ? `<div class="card-notes-preview">${escapeHtml(c.notes)}</div>` : ''}
      </div>
      <div class="card-action">Details &rarr;</div>
    `;
    card.addEventListener('click', () => showCustomerDetail(c.id));
    list.appendChild(card);
  });
}

document.getElementById('customer-search').addEventListener('input', (e) => {
  debouncedLoadCustomers(e.target.value);
});

document.getElementById('new-customer-btn').addEventListener('click', () => {
  openNewCustomer(false);
});

function openNewCustomer(fromAppointment) {
  customerModalReturnToAppointment = fromAppointment;
  document.getElementById('customer-modal-title').textContent = 'Neuer Kunde';
  document.getElementById('cust-id').value = '';
  document.getElementById('cust-name').value = '';
  document.getElementById('cust-phone').value = '';
  document.getElementById('cust-email').value = '';
  document.getElementById('cust-notes').value = '';
  document.getElementById('cust-delete-btn').style.display = 'none';
  document.getElementById('customer-history').style.display = 'none';

  if (fromAppointment) {
    const searchVal = document.getElementById('apt-customer-search').value;
    if (searchVal) document.getElementById('cust-name').value = searchVal;
  }

  openModal('customer-modal');
}

async function editCustomer(id) {
  let customer;
  try {
    customer = await api(`/api/customers/${id}`);
  } catch { return; }
  customerModalReturnToAppointment = false;

  document.getElementById('customer-modal-title').textContent = 'Kunde bearbeiten';
  document.getElementById('cust-id').value = customer.id;
  document.getElementById('cust-name').value = customer.name;
  document.getElementById('cust-phone').value = customer.phone || '';
  document.getElementById('cust-email').value = customer.email || '';
  document.getElementById('cust-notes').value = customer.notes || '';
  document.getElementById('cust-delete-btn').style.display = 'inline-block';

  const historyList = document.getElementById('customer-history-list');
  historyList.innerHTML = '';
  if (customer.appointments && customer.appointments.length > 0) {
    document.getElementById('customer-history').style.display = 'block';
    customer.appointments.forEach(apt => {
      const item = document.createElement('div');
      item.className = 'history-item';
      item.innerHTML = `
        <div class="history-date">${escapeHtml(apt.date)} · ${escapeHtml(apt.start_time)} - ${escapeHtml(apt.end_time)}</div>
        ${apt.service ? `<div class="history-service">${escapeHtml(apt.service)}</div>` : ''}
        ${apt.notes ? `<div class="history-notes">${escapeHtml(apt.notes)}</div>` : ''}
      `;
      historyList.appendChild(item);
    });
  } else {
    document.getElementById('customer-history').style.display = 'none';
  }

  openModal('customer-modal');
}

// Save customer
document.getElementById('customer-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  const id = document.getElementById('cust-id').value;
  const data = {
    name: document.getElementById('cust-name').value,
    phone: document.getElementById('cust-phone').value,
    email: document.getElementById('cust-email').value,
    notes: document.getElementById('cust-notes').value,
  };

  try {
    let result;
    if (id) {
      await api(`/api/customers/${id}`, { method: 'PUT', body: data });
      result = { id: parseInt(id), ...data };
    } else {
      result = await api('/api/customers', { method: 'POST', body: data });
    }

    closeModal('customer-modal');

    if (customerModalReturnToAppointment && result) {
      document.getElementById('apt-customer-search').value = data.name;
      document.getElementById('apt-customer-id').value = result.id;
      if (data.notes) {
        document.getElementById('apt-customer-info').style.display = 'block';
        document.getElementById('apt-customer-notes-display').textContent = data.notes;
      }
    } else if (customerModalReturnToDetail && customerModalReturnToDetailId) {
      const returnId = customerModalReturnToDetailId;
      customerModalReturnToDetail = false;
      customerModalReturnToDetailId = null;
      showCustomerDetail(returnId);
    } else {
      loadCustomers();
    }
  } catch {}
});

// Delete customer
document.getElementById('cust-delete-btn').addEventListener('click', async () => {
  const id = document.getElementById('cust-id').value;
  if (!id) return;
  if (!confirm('Kunde und alle zugehörigen Termine wirklich löschen?')) return;

  try {
    await api(`/api/customers/${id}`, { method: 'DELETE' });
    closeModal('customer-modal');
    loadCustomers();
  } catch {}
});

// Customer detail view
async function showCustomerDetail(id) {
  let customer;
  try {
    customer = await api(`/api/customers/${id}`);
  } catch { return; }

  const body = document.getElementById('customer-detail-body');
  document.getElementById('customer-detail-title').textContent = customer.name;

  let infoHtml = `
    <div class="detail-section">
      <h4>Kontakt</h4>
      <dl class="detail-info-grid">
        ${customer.phone ? `<dt>Telefon</dt><dd>${escapeHtml(customer.phone)}</dd>` : ''}
        ${customer.email ? `<dt>E-Mail</dt><dd>${escapeHtml(customer.email)}</dd>` : ''}
      </dl>
    </div>
  `;

  if (customer.notes) {
    infoHtml += `
      <div class="detail-section">
        <h4>Kundennotizen</h4>
        <div class="detail-notes">${escapeHtml(customer.notes)}</div>
      </div>
    `;
  }

  const tplCount = customer.templates ? customer.templates.length : 0;
  infoHtml += `<div class="detail-section"><h4>Vorlagen (${tplCount})</h4>`;
  if (customer.templates && customer.templates.length > 0) {
    customer.templates.forEach(tpl => {
      infoHtml += `
        <div class="detail-template-item">
          <div class="detail-template-header">
            <div class="tpl-name">${escapeHtml(tpl.title)}</div>
            <button type="button" class="tpl-edit-detail-btn" data-tpl-id="${tpl.id}" data-customer-id="${customer.id}" title="Vorlage bearbeiten">&#9998;</button>
          </div>
          <div class="tpl-info">${tpl.service ? escapeHtml(tpl.service) : ''}${tpl.service && tpl.duration ? ' · ' : ''}${tpl.duration ? tpl.duration + ' Min.' : ''}</div>
          ${tpl.notes ? `<div class="tpl-notes-text">${escapeHtml(tpl.notes)}</div>` : ''}
        </div>
      `;
    });
  } else {
    infoHtml += `<div style="font-size:0.85rem;color:#7f8c8d;margin-bottom:0.5rem;">Keine Vorlagen vorhanden</div>`;
  }
  infoHtml += `<button type="button" class="small-btn new-tpl-detail-btn" data-customer-id="${customer.id}" style="margin-top:0.5rem;">+ Neue Vorlage</button>`;
  infoHtml += '</div>';

  if (customer.appointments && customer.appointments.length > 0) {
    infoHtml += `<div class="detail-section"><h4>Terminhistorie (${customer.appointments.length})</h4>`;
    customer.appointments.forEach(apt => {
      infoHtml += `
        <div class="history-item">
          <div class="history-date">${escapeHtml(apt.date)} · ${escapeHtml(apt.start_time)} - ${escapeHtml(apt.end_time)}</div>
          ${apt.service ? `<div class="history-service">${escapeHtml(apt.service)}</div>` : ''}
          ${apt.notes ? `<div class="history-notes">${escapeHtml(apt.notes)}</div>` : ''}
        </div>
      `;
    });
    infoHtml += '</div>';
  }

  infoHtml += `
    <div class="detail-actions">
      <button class="primary-btn edit-customer-detail-btn" data-customer-id="${customer.id}">Bearbeiten</button>
    </div>
  `;

  body.innerHTML = infoHtml;

  // Bind event listeners (no inline onclick)
  body.querySelectorAll('.tpl-edit-detail-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      editTemplateFromDetail(parseInt(btn.dataset.tplId), parseInt(btn.dataset.customerId));
    });
  });
  body.querySelectorAll('.new-tpl-detail-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      newTemplateFromDetail(parseInt(btn.dataset.customerId));
    });
  });
  body.querySelectorAll('.edit-customer-detail-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      editCustomerFromDetail(parseInt(btn.dataset.customerId));
    });
  });

  openModal('customer-detail-modal');
}

function editCustomerFromDetail(id) {
  closeModal('customer-detail-modal');
  customerModalReturnToDetail = true;
  customerModalReturnToDetailId = id;
  editCustomer(id);
}

async function newTemplateFromDetail(customerId) {
  templateModalReturnToDetail = true;
  templateModalReturnToDetailCustomerId = customerId;
  document.getElementById('template-modal-title').textContent = 'Vorlage speichern';
  document.getElementById('tpl-id').value = '';
  document.getElementById('tpl-customer-id').value = customerId;
  document.getElementById('tpl-title').value = '';
  document.getElementById('tpl-notes').value = '';
  document.getElementById('tpl-duration').value = 0;
  document.getElementById('tpl-delete-btn').style.display = 'none';
  await loadTemplateServiceOptions();
  document.getElementById('tpl-service').value = '';
  openModal('template-modal');
}

async function editTemplateFromDetail(templateId, customerId) {
  let templates;
  try {
    templates = await api(`/api/customers/${customerId}/templates`);
  } catch { return; }
  const tpl = templates.find(t => t.id === templateId);
  if (!tpl) return;
  tpl.customer_id = customerId;
  templateModalReturnToDetail = true;
  templateModalReturnToDetailCustomerId = customerId;
  openEditTemplate(tpl);
}

// =====================
// SERVICES
// =====================
async function loadServices() {
  try {
    allServices = await api('/api/services');
  } catch { return; }
  const list = document.getElementById('service-list');
  list.innerHTML = '';

  if (allServices.length === 0) {
    list.innerHTML = '<div class="empty-state">Keine Leistungen vorhanden.</div>';
    return;
  }

  allServices.forEach(s => {
    const card = document.createElement('div');
    card.className = 'list-card';
    card.innerHTML = `
      <div class="card-main">
        <div class="card-name">${escapeHtml(s.name)}</div>
        <div class="card-sub">${s.default_duration} Min.</div>
      </div>
      <div class="card-action">Bearbeiten &rarr;</div>
    `;
    card.addEventListener('click', () => editService(s));
    list.appendChild(card);
  });
}

document.getElementById('new-service-btn').addEventListener('click', () => {
  document.getElementById('service-modal-title').textContent = 'Neue Leistung';
  document.getElementById('svc-id').value = '';
  document.getElementById('svc-name').value = '';
  document.getElementById('svc-duration').value = 30;
  document.getElementById('svc-price').value = 0;
  document.getElementById('svc-delete-btn').style.display = 'none';
  openModal('service-modal');
});

function editService(service) {
  document.getElementById('service-modal-title').textContent = 'Leistung bearbeiten';
  document.getElementById('svc-id').value = service.id;
  document.getElementById('svc-name').value = service.name;
  document.getElementById('svc-duration').value = service.default_duration;
  document.getElementById('svc-price').value = service.price;
  document.getElementById('svc-delete-btn').style.display = 'inline-block';
  openModal('service-modal');
}

document.getElementById('service-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('svc-id').value;
  const data = {
    name: document.getElementById('svc-name').value,
    default_duration: parseInt(document.getElementById('svc-duration').value),
    price: parseFloat(document.getElementById('svc-price').value),
  };

  try {
    if (id) {
      await api(`/api/services/${id}`, { method: 'PUT', body: data });
    } else {
      await api('/api/services', { method: 'POST', body: data });
    }
    closeModal('service-modal');
    loadServices();
  } catch {}
});

document.getElementById('svc-delete-btn').addEventListener('click', async () => {
  const id = document.getElementById('svc-id').value;
  if (!id) return;
  if (!confirm('Leistung wirklich löschen?')) return;

  try {
    await api(`/api/services/${id}`, { method: 'DELETE' });
    closeModal('service-modal');
    loadServices();
  } catch {}
});
