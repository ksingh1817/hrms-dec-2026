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

/**
 * Compute calendar date (Y-M-D) & clock minutes (HH*60+MM) of an instant in an IANA timezone.
 * Safely falls back to UTC if the timezone string is invalid.
 */
export function getZonedParts(dateInput = new Date(), timeZone = 'UTC') {
  const date = new Date(dateInput);
  let tz = timeZone || 'UTC';
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    tz = 'UTC';
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }

  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === '24' ? 0 : parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second || 0);

  return {
    timeZone: tz,
    year,
    month,
    day,
    hour,
    minute,
    second,
    isoDate: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    utcDateOnly: new Date(Date.UTC(year, month - 1, day)),
  };
}

/**
 * Return UTC midnight Date representing the local calendar date in `timeZone`.
 */
export function toDateOnlyInTimezone(dateInput = new Date(), timeZone = 'UTC') {
  return getZonedParts(dateInput, timeZone).utcDateOnly;
}

/**
 * Convert a local wall-clock date/time in an IANA timezone to the exact UTC Date instant.
 */
export function zonedWallTimeToUtc(utcDateOnly, hhmm, timeZone = 'UTC') {
  const d = toUtcDateOnly(utcDateOnly);
  const mins = parseTimeToMinutes(hhmm);
  const hour = Math.floor(mins / 60);
  const minute = mins % 60;
  const guessUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute, 0);

  if (!timeZone || timeZone === 'UTC') return new Date(guessUtc);

  const zoned = getZonedParts(new Date(guessUtc), timeZone);
  const asUtcMs = Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, 0);
  const offsetMs = asUtcMs - guessUtc;
  return new Date(guessUtc - offsetMs);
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
  if (!start || !end || end < start) return [];
  const dates = [];
  for (let cur = new Date(start.getTime()); cur <= end; cur.setUTCDate(cur.getUTCDate() + 1)) {
    dates.push(new Date(cur.getTime()));
  }
  return dates;
}

/**
 * Calculate working days in a date range excluding dynamic weekends and public holidays.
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
 * Compute working days of a leave request that fall strictly inside [windowStart, windowEnd].
 * Prevents cross-month and cross-year double counting!
 */
export function calculateClippedWorkingDays({
  startDate,
  endDate,
  windowStart,
  windowEnd,
  weekendDays = [0, 6],
  holidays = [],
  isHalfDay = false,
}) {
  const s = toUtcDateOnly(startDate);
  const e = toUtcDateOnly(endDate);
  const ws = toUtcDateOnly(windowStart);
  const we = toUtcDateOnly(windowEnd);
  const clippedStart = s > ws ? s : ws;
  const clippedEnd = e < we ? e : we;
  if (clippedEnd < clippedStart) return 0;

  return calculateWorkingDays({
    startDate: clippedStart,
    endDate: clippedEnd,
    weekendDays,
    holidays,
    isHalfDay: isHalfDay && formatIsoDate(s) === formatIsoDate(e),
  }).workingDays;
}

/**
 * Compute fiscal/leave year date range based on CompanyPolicy.leaveYearStartMonth (1-12).
 */
export function getLeaveYearRange(year, startMonth = 1) {
  const m = Math.min(12, Math.max(1, Number(startMonth || 1)));
  const start = new Date(Date.UTC(year, m - 1, 1));
  const end = new Date(Date.UTC(year + 1, m - 1, 0));
  return { start, end };
}

/**
 * Determine which leave year integer a given date belongs to under a configured start month.
 * Example: with leaveYearStartMonth = 4 (April), 2026-02-15 belongs to leave year 2025.
 */
export function getLeaveYearForDate(date, startMonth = 1) {
  const d = toUtcDateOnly(date);
  const m = Math.min(12, Math.max(1, Number(startMonth || 1)));
  if (!d) return new Date().getUTCFullYear();
  const calMonth = d.getUTCMonth() + 1;
  return calMonth < m ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
}

/**
 * Compute payroll period dates, cutoff date, and pay date using CompanyPolicy.payrollCutoffDay & payrollPayDay.
 * Standard calendar-month window is preserved when cutoffDay is 28 or unset; otherwise cutoff marks the cycle end.
 */
export function computePayrollPeriod(month, year, policy = null) {
  const m = Math.min(12, Math.max(1, Number(month)));
  const y = Number(year);
  const cutoffDay = Math.min(28, Math.max(1, Number(policy?.payrollCutoffDay || 28)));
  const payDay = Math.min(28, Math.max(1, Number(policy?.payrollPayDay || 1)));

  const monthRange = getMonthRangeUtc(y, m);
  const cutoffDate = new Date(Date.UTC(y, m - 1, cutoffDay));
  // If payDay <= cutoffDay, pay date falls in the following month (common 25th cutoff -> 1st payday pattern)
  const payDate =
    payDay <= cutoffDay ? new Date(Date.UTC(y, m, payDay)) : new Date(Date.UTC(y, m - 1, payDay));

  return {
    month: m,
    year: y,
    periodStart: monthRange.periodStart,
    periodEnd: monthRange.periodEnd,
    cutoffDay,
    payDay,
    cutoffDate,
    payDate,
  };
}

/**
 * Compute scheduled shift start & end DateTime (UTC instant) for a given attendance date,
 * properly handling overnight shifts and optional IANA timezone.
 */
export function buildShiftWindow(date, shift, timeZone = 'UTC') {
  const d = toUtcDateOnly(date);
  const startStr = shift?.startTime || '09:00';
  const endStr = shift?.endTime || '18:00';
  const startMinutes = parseTimeToMinutes(startStr);
  const endMinutes = parseTimeToMinutes(endStr);
  const isOvernight = Boolean(shift?.isOvernight) || endMinutes <= startMinutes;

  const scheduledStart = zonedWallTimeToUtc(d, startStr, timeZone);
  const endDate = isOvernight ? addUtcDays(d, 1) : d;
  const scheduledEnd = zonedWallTimeToUtc(endDate, endStr, timeZone);

  return { scheduledStart, scheduledEnd, isOvernight };
}

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function isValidHttpUrl(url) {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
