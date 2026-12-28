import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShiftWindow,
  calculateWorkingDays,
  isPublicHoliday,
  isWeekendDay,
  toUtcDateOnly,
} from '../src/utils/dates.js';

describe('dates & dynamic policy calendar', () => {
  it('supports default Sat/Sun and custom Fri/Sat weekends', () => {
    const friday = toUtcDateOnly('2026-12-25'); // Friday
    const saturday = toUtcDateOnly('2026-12-26'); // Saturday
    const sunday = toUtcDateOnly('2026-12-27'); // Sunday

    assert.equal(isWeekendDay(friday, [0, 6]), false);
    assert.equal(isWeekendDay(saturday, [0, 6]), true);
    assert.equal(isWeekendDay(sunday, [0, 6]), true);

    assert.equal(isWeekendDay(friday, [5, 6]), true);
    assert.equal(isWeekendDay(saturday, [5, 6]), true);
    assert.equal(isWeekendDay(sunday, [5, 6]), false);
  });

  it('detects exact and recurring mandatory public holidays', () => {
    const holidays = [
      { name: 'Christmas', date: toUtcDateOnly('2026-12-25'), isOptional: false, isRecurring: true },
      { name: 'Spring Break', date: toUtcDateOnly('2026-03-20'), isOptional: true, isRecurring: false },
    ];
    assert.equal(isPublicHoliday('2026-12-25', holidays), true);
    assert.equal(isPublicHoliday('2027-12-25', holidays), true);
    assert.equal(isPublicHoliday('2026-03-20', holidays), false);
    assert.equal(isPublicHoliday('2026-03-20', holidays, { includeOptional: true }), true);
  });

  it('calculates working days excluding custom weekends and holidays', () => {
    const holidays = [{ name: 'Christmas', date: toUtcDateOnly('2026-12-25'), isOptional: false }];
    // Dec 21 (Mon) to Dec 27 (Sun)
    const satSun = calculateWorkingDays({
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      weekendDays: [0, 6],
      holidays,
    });
    assert.equal(satSun.calendarDays, 7);
    assert.equal(satSun.workingDays, 4); // Mon-Thu (Fri holiday, Sat/Sun weekend)
    assert.equal(satSun.holidayCount, 1);
    assert.equal(satSun.weekendCount, 2);

    // Same week with Fri/Sat weekend -> Sun is working, Fri holiday overrides Fri
    const friSat = calculateWorkingDays({
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      weekendDays: [5, 6],
      holidays,
    });
    assert.equal(friSat.workingDays, 5); // Mon-Thu + Sun
    assert.equal(friSat.holidayCount, 1);
    assert.equal(friSat.weekendCount, 1);
  });

  it('handles half-day working calculation accurately', () => {
    const res = calculateWorkingDays({
      startDate: '2026-12-28',
      endDate: '2026-12-28',
      weekendDays: [0, 6],
      isHalfDay: true,
    });
    assert.equal(res.workingDays, 0.5);
  });

  it('computes overnight shift end time on the next UTC day', () => {
    const win = buildShiftWindow('2026-12-28', { startTime: '22:00', endTime: '06:00', isOvernight: true });
    assert.equal(win.isOvernight, true);
    assert.equal(win.scheduledStart.toISOString(), '2026-12-28T22:00:00.000Z');
    assert.equal(win.scheduledEnd.toISOString(), '2026-12-29T06:00:00.000Z');
  });
});
