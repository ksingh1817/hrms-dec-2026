import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import { api } from '../lib/api.js';
import { formatDuration, formatTime, getCurrentPeriod, humanize, MONTHS, WEEKDAYS } from '../lib/format.js';
import { Badge, Card, CardHeader, LoadingState, Modal, useToast } from './ui.jsx';

const STATUS_STYLE = {
  PRESENT: { cell: 'bg-emerald-50 border-emerald-200 text-emerald-900', dot: 'bg-emerald-500', label: 'Present' },
  LATE: { cell: 'bg-amber-50 border-amber-200 text-amber-900', dot: 'bg-amber-500', label: 'Late' },
  HALF_DAY: { cell: 'bg-orange-50 border-orange-200 text-orange-900', dot: 'bg-orange-500', label: 'Half Day' },
  WORK_FROM_HOME: { cell: 'bg-sky-50 border-sky-200 text-sky-900', dot: 'bg-sky-500', label: 'WFH' },
  ON_LEAVE: { cell: 'bg-violet-50 border-violet-200 text-violet-900', dot: 'bg-violet-500', label: 'On Leave' },
  ABSENT: { cell: 'bg-rose-50 border-rose-200 text-rose-900', dot: 'bg-rose-500', label: 'Absent' },
  HOLIDAY: { cell: 'bg-teal-50 border-teal-200 text-teal-900', dot: 'bg-teal-600', label: 'Holiday' },
  WEEKEND: { cell: 'bg-slate-100/80 border-slate-200/70 text-slate-400', dot: 'bg-slate-300', label: 'Weekend' },
  UPCOMING: { cell: 'bg-white border-slate-200/70 text-slate-500', dot: 'bg-slate-200', label: 'Upcoming' },
  INACTIVE: { cell: 'bg-slate-50 border-slate-100 text-slate-300', dot: 'bg-slate-200', label: 'N/A' },
  TEAM_DAY: { cell: 'bg-white border-slate-200 text-slate-800', dot: 'bg-teal-500', label: 'Working' },
};

export function AttendanceCalendar() {
  const toast = useToast();
  const initial = getCurrentPeriod();
  const [year, setYear] = useState(initial.year);
  const [month, setMonth] = useState(initial.month);
  const [scope, setScope] = useState('me');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedDay, setSelectedDay] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get(`/dashboard/attendance-calendar?year=${year}&month=${month}&scope=${scope}`);
      setData(res.data);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [year, month, scope, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const shiftMonth = (delta) => {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    setYear(d.getUTCFullYear());
    setMonth(d.getUTCMonth() + 1);
  };

  const days = data?.days || [];
  const leadingBlanks = days.length > 0 ? days[0].dayOfWeek : 0;

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-teal-700" />
            Attendance Calendar — {MONTHS[month - 1]} {year}
          </span>
        }
        subtitle={
          scope === 'team'
            ? `Team daily rollup across ${data?.summary?.teamSize || 0} active member(s)`
            : 'Policy-aware view reflecting custom weekends, public holidays & approved leaves'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            {data?.canViewTeam && (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setScope('me')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    scope === 'me' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                  }`}
                >
                  My Calendar
                </button>
                <button
                  type="button"
                  onClick={() => setScope('team')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    scope === 'team' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                  }`}
                >
                  Team View
                </button>
              </div>
            )}
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-l-lg cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const cur = getCurrentPeriod();
                  setYear(cur.year);
                  setMonth(cur.month);
                }}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => shiftMonth(1)}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-50 rounded-r-lg cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        }
      />

      <div className="p-5 space-y-4">
        {loading ? (
          <LoadingState label="Loading calendar..." />
        ) : (
          <>
            {/* Monthly Summary Chips (Personal View) */}
            {scope === 'me' && data?.summary && (
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="neutral">Working Days: {data.summary.workingDays || 0}</Badge>
                <Badge variant="success">Present: {data.summary.present || 0}</Badge>
                <Badge variant="warning">Late: {data.summary.late || 0}</Badge>
                <Badge variant="info">WFH: {data.summary.wfh || 0}</Badge>
                <Badge variant="neutral">Leave: {data.summary.onLeave || 0}</Badge>
                <Badge variant="danger">Absent: {data.summary.absent || 0}</Badge>
                {data.summary.overtimeMinutes > 0 && (
                  <Badge variant="brand">OT: {formatDuration(data.summary.overtimeMinutes)}</Badge>
                )}
              </div>
            )}

            {/* Calendar Grid */}
            <div className="overflow-x-auto">
              <div className="min-w-[560px]">
                <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                  {WEEKDAYS.map((wd) => {
                    const isWeekendCol = data?.weekendDays?.includes(wd.idx);
                    return (
                      <div
                        key={wd.idx}
                        className={`text-center text-[11px] font-semibold uppercase tracking-wide py-1 ${
                          isWeekendCol ? 'text-slate-400' : 'text-slate-600'
                        }`}
                      >
                        {wd.short}
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: leadingBlanks }).map((_, i) => (
                    <div key={`blank-${i}`} className="h-20 rounded-lg bg-slate-50/40" />
                  ))}

                  {days.map((d) => {
                    const style = STATUS_STYLE[d.status] || STATUS_STYLE.UPCOMING;
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => setSelectedDay(d)}
                        className={`h-20 p-2 rounded-lg border text-left flex flex-col justify-between transition-all hover:shadow-sm cursor-pointer ${style.cell} ${
                          d.isToday ? 'ring-2 ring-teal-600 ring-offset-1' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold tabular-nums">{d.day}</span>
                          <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                        </div>

                        {scope === 'team' && d.status === 'TEAM_DAY' && d.counts ? (
                          <div className="text-[10px] leading-tight space-y-0.5 text-slate-600">
                            <p className="font-medium text-emerald-700">{d.counts.PRESENT + d.counts.WORK_FROM_HOME} In · {d.counts.LATE} Late</p>
                            {d.counts.ON_LEAVE > 0 && <p className="text-violet-700">{d.counts.ON_LEAVE} Leave</p>}
                          </div>
                        ) : (
                          <div className="text-[10px] font-medium truncate">
                            {d.holidayName || d.leaveType?.name || style.label}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Color Legend */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
              {['PRESENT', 'LATE', 'HALF_DAY', 'WORK_FROM_HOME', 'ON_LEAVE', 'ABSENT', 'HOLIDAY', 'WEEKEND'].map((key) => (
                <span key={key} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${STATUS_STYLE[key].dot}`} />
                  {STATUS_STYLE[key].label}
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Day Detail Modal */}
      <Modal
        open={Boolean(selectedDay)}
        onClose={() => setSelectedDay(null)}
        title={selectedDay ? `${selectedDay.date}` : ''}
        subtitle={
          selectedDay
            ? selectedDay.holidayName || selectedDay.leaveType?.name || humanize(selectedDay.status)
            : ''
        }
        size="sm"
        footer={
          <div className="flex items-center justify-between w-full">
            <div className="flex gap-3 text-xs">
              <Link to="/attendance" onClick={() => setSelectedDay(null)} className="text-teal-700 font-medium hover:underline">
                Attendance Log
              </Link>
              <Link to="/leaves" onClick={() => setSelectedDay(null)} className="text-teal-700 font-medium hover:underline">
                Apply Leave
              </Link>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDay(null)}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Close
            </button>
          </div>
        }
      >
        {selectedDay && scope === 'team' ? (
          <div className="space-y-3 text-xs">
            {selectedDay.counts && (
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="success">Present: {selectedDay.counts.PRESENT}</Badge>
                <Badge variant="warning">Late: {selectedDay.counts.LATE}</Badge>
                <Badge variant="info">WFH: {selectedDay.counts.WORK_FROM_HOME}</Badge>
                <Badge variant="neutral">Leave: {selectedDay.counts.ON_LEAVE}</Badge>
              </div>
            )}
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {(selectedDay.details || []).length === 0 ? (
                <p className="text-slate-500 py-4 text-center">No attendance entries recorded on this date.</p>
              ) : (
                selectedDay.details.map((item, idx) => (
                  <div key={idx} className="py-2 flex items-center justify-between">
                    <span className="font-medium text-slate-800">{item.name}</span>
                    <span className="text-slate-500">
                      {item.leaveName || humanize(item.status)}
                      {item.lateMinutes > 0 ? ` (${item.lateMinutes}m late)` : ''}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : selectedDay?.record ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl">
              <div>
                <p className="text-slate-400">Clock In</p>
                <p className="font-semibold text-sm text-slate-900 mt-0.5">{formatTime(selectedDay.record.clockIn)}</p>
              </div>
              <div>
                <p className="text-slate-400">Clock Out</p>
                <p className="font-semibold text-sm text-slate-900 mt-0.5">{formatTime(selectedDay.record.clockOut)}</p>
              </div>
              <div>
                <p className="text-slate-400">Effective Hours</p>
                <p className="font-semibold text-slate-800 mt-0.5">{formatDuration(selectedDay.record.effectiveMinutes)}</p>
              </div>
              <div>
                <p className="text-slate-400">Late / Overtime</p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  {selectedDay.record.lateMinutes || 0}m / {selectedDay.record.overtimeMinutes || 0}m
                </p>
              </div>
            </div>
            {selectedDay.record.shift && (
              <p className="text-slate-600 inline-flex items-center gap-1.5">
                <Clock3 className="h-3.5 w-3.5 text-teal-700" />
                {selectedDay.record.shift.name} ({selectedDay.record.shift.startTime}–{selectedDay.record.shift.endTime})
              </p>
            )}
            {selectedDay.record.notes && <p className="text-slate-500">Note: {selectedDay.record.notes}</p>}
          </div>
        ) : (
          <p className="text-sm text-slate-500 py-3">
            No clock-in entry logged for this date ({selectedDay?.holidayName || selectedDay?.leaveType?.name || humanize(selectedDay?.status)}).
          </p>
        )}
      </Modal>
    </Card>
  );
}
