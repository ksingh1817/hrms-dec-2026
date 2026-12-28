/**
 * Normalize a Date or ISO date string (YYYY-MM-DD or timestamp) to UTC midnight.
 */
export function toUtcDateOnly(input) {
  if (!input) return null;
  if (typeof input === 'string') {
    const match = input.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    }
  }
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function formatIsoDate(date) {
  const d = toUtcDateOnly(date);
  if (!d) return '';
  return d.toISOString().slice(0, 10);
}

export function addUtcDays(date, days) {
  const d = toUtcDateOnly(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function parseTimeToMinutes(hhmm) {
  const match = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 0;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h * 60 + m;
}

export function getMonthRangeUtc(year, month) {
  const periodStart = new Date(Date.UTC(year, month - 1, 1));
  const periodEnd = new Date(Date.UTC(year, month, 0));
  return { periodStart, periodEnd };
}

/**
 * Determine if a UTC date is a weekend according to dynamic weekendDays array (0=Sun..6=Sat).
 */
export function isWeekendDay(date, weekendDays = [0, 6]) {
  const d = toUtcDateOnly(date);
  const effectiveWeekends = Array.isArray(weekendDays) && weekendDays.length > 0 ? weekendDays : [0, 6];
  return effectiveWeekends.includes(d.getUTCDay());
}

/**
 * Build a Set of ISO date strings (YYYY-MM-DD) for mandatory public holidays.
 */
export function buildHolidayDateSet(holidays = [], { includeOptional = false } = {}) {
  const set = new Set();
  for (const h of holidays) {
    if (!includeOptional && h.isOptional) continue;
    set.add(formatIsoDate(h.date));
  }
  return set;
}

/**
 * Check if a date matches a public holiday (handling optional recurring month-day match).
 */
export function isPublicHoliday(date, holidays = [], { includeOptional = false } = {}) {
  const d = toUtcDateOnly(date);
  const iso = formatIsoDate(d);
  const month = d.getUTCMonth();
  const day = d.getUTCDate();

  return holidays.some((h) => {
    if (!includeOptional && h.isOptional) return false;
    const hDate = toUtcDateOnly(h.date);
    if (!hDate) return false;
    if (formatIsoDate(hDate) === iso) return true;
    if (h.isRecurring && hDate.getUTCMonth() === month && hDate.getUTCDate() === day) {
      return true;
    }
    return false;
  });
}

/**
 * Enumerate every UTC day between startDate and endDate (inclusive).
 */
export function eachUtcDate(startDate, endDate) {
  const start = toUtcDateOnly(startDate);
  const end = toUtcDateOnly(endDate);
  const dates = [];
  for (let cur = new Date(start.getTime()); cur <= end; cur.setUTCDate(cur.getUTCDate() + 1)) {
    dates.push(new Date(cur.getTime()));
  }
  return dates;
}

/**
 * Calculate working days in a date range excluding dynamic weekends and public holidays.
 * Returns both total day count and detailed breakdown so the UI can preview excluded dates.
 */
export function calculateWorkingDays({
  startDate,
  endDate,
  weekendDays = [0, 6],
  holidays = [],
  isHalfDay = false,
}) {
  const dates = eachUtcDate(startDate, endDate);
  let workingDays = 0;
  let weekendCount = 0;
  let holidayCount = 0;
  const breakdown = [];

  for (const d of dates) {
    const iso = formatIsoDate(d);
    const weekend = isWeekendDay(d, weekendDays);
    const holiday = isPublicHoliday(d, holidays);

    if (holiday) {
      holidayCount += 1;
      breakdown.push({ date: iso, type: 'HOLIDAY' });
    } else if (weekend) {
      weekendCount += 1;
      breakdown.push({ date: iso, type: 'WEEKEND' });
    } else {
      workingDays += 1;
      breakdown.push({ date: iso, type: 'WORKING' });
    }
  }

  if (isHalfDay && dates.length === 1 && workingDays === 1) {
    workingDays = 0.5;
  }

  return {
    calendarDays: dates.length,
    workingDays,
    weekendCount,
    holidayCount,
    breakdown,
  };
}

/**
 * Compute scheduled shift start & end DateTime (UTC) for a given attendance date,
 * properly handling overnight shifts (e.g. 22:00 -> 06:00 next day).
 */
export function buildShiftWindow(date, shift) {
  const d = toUtcDateOnly(date);
  const startMinutes = parseTimeToMinutes(shift?.startTime || '09:00');
  const endMinutes = parseTimeToMinutes(shift?.endTime || '18:00');

  const scheduledStart = new Date(d.getTime() + startMinutes * 60000);
  const isOvernight = Boolean(shift?.isOvernight) || endMinutes <= startMinutes;
  const scheduledEnd = new Date(
    d.getTime() + (endMinutes + (isOvernight ? 1440 : 0)) * 60000
  );

  return { scheduledStart, scheduledEnd, isOvernight };
}

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
