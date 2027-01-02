export const WEEKDAYS = [
  { idx: 0, short: 'Sun', label: 'Sunday' },
  { idx: 1, short: 'Mon', label: 'Monday' },
  { idx: 2, short: 'Tue', label: 'Tuesday' },
  { idx: 3, short: 'Wed', label: 'Wednesday' },
  { idx: 4, short: 'Thu', label: 'Thursday' },
  { idx: 5, short: 'Fri', label: 'Friday' },
  { idx: 6, short: 'Sat', label: 'Saturday' },
];

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function formatWeekendLabel(days = [0, 6]) {
  if (!Array.isArray(days) || days.length === 0) return 'Sat · Sun';
  return days
    .slice()
    .sort((a, b) => a - b)
    .map((i) => WEEKDAYS[i]?.short || i)
    .join(' · ');
}

export function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDuration(minutes = 0) {
  const m = Math.max(0, Math.round(Number(minutes || 0)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}h ${String(rem).padStart(2, '0')}m`;
}

export function formatCurrency(amount, currency = 'USD') {
  const num = Number(amount || 0);
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `$${num.toFixed(2)}`;
  }
}

export function toInputDate(value) {
  if (!value) return '';
  return String(value).slice(0, 10);
}

export function humanize(str) {
  return String(str || '')
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function initials(firstName = '', lastName = '') {
  return `${firstName?.[0] || ''}${lastName?.[0] || ''}`.toUpperCase() || 'U';
}

export function getCurrentPeriod() {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    isoDate: now.toISOString().slice(0, 10),
  };
}

export function statusBadgeVariant(status) {
  switch (String(status || '').toUpperCase()) {
    case 'ACTIVE':
    case 'APPROVED':
    case 'PRESENT':
    case 'COMPLETED':
    case 'PAID':
    case 'ACCEPTED':
    case 'HIRED':
    case 'OPEN':
    case 'AVAILABLE':
    case 'ACKNOWLEDGED':
    case 'SUBMITTED':
    case 'NEW':
    case 'GOOD':
      return 'success';
    case 'PENDING':
    case 'LATE':
    case 'HALF_DAY':
    case 'IN_PROGRESS':
    case 'CLEARANCE_PENDING':
    case 'NOTICE_PERIOD':
    case 'ON_HOLD':
    case 'SCREENING':
    case 'SENT':
    case 'FINALIZED':
    case 'RETURN_PENDING':
    case 'SUBMISSION_PENDING':
    case 'UNDER_MAINTENANCE':
    case 'FAIR':
      return 'warning';
    case 'REJECTED':
    case 'TERMINATED':
    case 'ABSENT':
    case 'DECLINED':
    case 'NO_SHOW':
    case 'OVERDRAWN':
    case 'EXITED':
    case 'DAMAGED':
    case 'LOST':
    case 'LOST_REPORTED':
      return 'danger';
    case 'PREBOARDING':
    case 'WORK_FROM_HOME':
    case 'INTERVIEW':
    case 'OFFER':
    case 'ON_LEAVE':
    case 'HOLIDAY':
    case 'SCHEDULED':
    case 'ALLOCATED':
      return 'info';
    default:
      return 'neutral';
  }
}
