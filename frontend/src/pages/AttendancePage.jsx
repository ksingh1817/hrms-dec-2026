import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock3, FileEdit, Home, Plus, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import {
  formatDate,
  formatDuration,
  formatTime,
  formatWeekendLabel,
  getCurrentPeriod,
  humanize,
  MONTHS,
  statusBadgeVariant,
} from '../lib/format.js';
import { Pagination } from '../components/Pagination.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  ReasonDialog,
  Select,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function AttendancePage() {
  const { user, hasPermission } = useAuth();
  const canReadAll = hasPermission('attendance:read_all') || hasPermission('attendance:read_team');
  const canManage = hasPermission('attendance:manage');
  const toast = useToast();
  const cur = getCurrentPeriod();

  const [tab, setTab] = useState('logs');
  const [scope, setScope] = useState(canReadAll ? 'all' : 'me');
  const [month, setMonth] = useState(cur.month);
  const [year, setYear] = useState(cur.year);
  const [todayData, setTodayData] = useState(null);
  const [recordsData, setRecordsData] = useState({ records: [], summary: {} });
  const [recordsMeta, setRecordsMeta] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);
  const [regs, setRegs] = useState([]);
  const [wfh, setWfh] = useState(false);
  const [loading, setLoading] = useState(true);
  const [clockBusy, setClockBusy] = useState(false);
  const [regModal, setRegModal] = useState(false);
  const [manualModal, setManualModal] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [reviewDialog, setReviewDialog] = useState(null); // { reg, action }
  const [regForm, setRegForm] = useState({
    date: cur.isoDate,
    requestedClockIn: `${cur.isoDate}T09:00`,
    requestedClockOut: `${cur.isoDate}T18:00`,
    reason: '',
  });
  const [manualForm, setManualForm] = useState({
    employeeId: '',
    date: cur.isoDate,
    clockIn: `${cur.isoDate}T09:00`,
    clockOut: `${cur.isoDate}T18:00`,
    status: '',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reqs = [
        api.get('/attendance/today'),
        api.get(`/attendance/records?year=${year}&month=${month}&scope=${scope}&page=${page}&limit=${pageSize}`),
        api.get('/attendance/regularizations'),
      ];
      if (canManage) reqs.push(api.get('/org/employees?limit=200'));
      const [tRes, rRes, regRes, eRes] = await Promise.all(reqs);
      setTodayData(tRes.data);
      setRecordsData(rRes.data);
      setRecordsMeta(rRes.meta || null);
      setRegs(regRes.data || []);
      if (eRes) setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [year, month, scope, page, pageSize, canManage, toast]);

  useEffect(() => { load(); }, [load]);

  const handleClock = async (dir) => {
    setClockBusy(true);
    try {
      await api.post(dir === 'in' ? '/attendance/clock-in' : '/attendance/clock-out', {
        workFromHome: wfh,
      });
      toast.success(dir === 'in' ? 'Clocked in!' : 'Clocked out!');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setClockBusy(false);
    }
  };

  const submitReg = async (e) => {
    e.preventDefault();
    try {
      await api.post('/attendance/regularizations', {
        date: regForm.date,
        requestedClockIn: new Date(regForm.requestedClockIn).toISOString(),
        requestedClockOut: new Date(regForm.requestedClockOut).toISOString(),
        reason: regForm.reason,
      });
      toast.success('Regularization request submitted');
      setRegModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitManual = async (e) => {
    e.preventDefault();
    try {
      await api.post('/attendance/manual', {
        employeeId: manualForm.employeeId,
        date: manualForm.date,
        clockIn: manualForm.clockIn ? new Date(manualForm.clockIn).toISOString() : null,
        clockOut: manualForm.clockOut ? new Date(manualForm.clockOut).toISOString() : null,
        status: manualForm.status || undefined,
        notes: manualForm.notes || null,
      });
      toast.success('Manual attendance recorded');
      setManualModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const reviewReg = async (comment) => {
    if (!reviewDialog) return;
    try {
      await api.post(`/attendance/regularizations/${reviewDialog.reg.id}/review`, {
        action: reviewDialog.action,
        reviewComment: comment || null,
      });
      toast.success(`Regularization ${reviewDialog.action.toLowerCase()}d`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const todayRec = todayData?.record;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance & Regularizations"
        subtitle="Track daily check-ins, policy-evaluated late/overtime hours, and correction approvals."
        actions={
          <div className="flex flex-wrap gap-2">
            {canManage && (
              <Button variant="secondary" onClick={() => setManualModal(true)}>
                <Plus className="h-4 w-4" /> Manual Entry
              </Button>
            )}
            {hasPermission('attendance:clock') && user?.employeeId && (
              <Button variant="secondary" onClick={() => setRegModal(true)}>
                <FileEdit className="h-4 w-4" /> Request Regularization
              </Button>
            )}
          </div>
        }
      />

      {/* Personal Clock-In Hero */}
      {user?.employeeId && todayData && (
        <Card className="p-5 bg-gradient-to-r from-slate-900 to-teal-950 text-white border-0">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs uppercase tracking-wider text-teal-300 font-semibold">
                Today · {todayData.date}
              </p>
              <h2 className="text-xl font-display font-bold">
                {todayData.shift ? `${todayData.shift.name} (${todayData.shift.startTime}–${todayData.shift.endTime})` : 'Standard Shift'}
              </h2>
              <p className="text-xs text-slate-300">
                Weekend Days: {formatWeekendLabel(todayData.weekendDays)} · Grace: {todayData.shift?.gracePeriodMinutes ?? 15} mins
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-4 text-xs bg-white/10 rounded-xl px-4 py-2.5">
                <div>
                  <p className="text-slate-400">Clock In</p>
                  <p className="font-semibold text-sm">{formatTime(todayRec?.clockIn)}</p>
                </div>
                <div className="h-6 w-px bg-white/20" />
                <div>
                  <p className="text-slate-400">Clock Out</p>
                  <p className="font-semibold text-sm">{formatTime(todayRec?.clockOut)}</p>
                </div>
                <div className="h-6 w-px bg-white/20" />
                <div>
                  <p className="text-slate-400">Effective</p>
                  <p className="font-semibold text-sm">{formatDuration(todayRec?.effectiveMinutes || 0)}</p>
                </div>
              </div>

              {!todayRec?.clockIn ? (
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs text-teal-100 cursor-pointer">
                    <input type="checkbox" checked={wfh} onChange={(e) => setWfh(e.target.checked)} />
                    <Home className="h-3.5 w-3.5" /> WFH
                  </label>
                  <Button loading={clockBusy} onClick={() => handleClock('in')}>
                    <Clock3 className="h-4 w-4" /> Clock In
                  </Button>
                </div>
              ) : !todayRec?.clockOut ? (
                <Button variant="secondary" loading={clockBusy} onClick={() => handleClock('out')}>
                  <Clock3 className="h-4 w-4 text-teal-700" /> Clock Out
                </Button>
              ) : (
                <Badge variant="success">{humanize(todayRec.status)}</Badge>
              )}
            </div>
          </div>
        </Card>
      )}

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'logs', label: 'Attendance Logs', count: recordsData.records?.length || 0 },
          {
            id: 'regularizations',
            label: 'Regularization Requests',
            count: regs.filter((r) => r.status === 'PENDING').length,
          },
        ]}
      />

      {tab === 'logs' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Select className="w-36" value={month} onChange={(e) => { setMonth(Number(e.target.value)); setPage(1); }}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </Select>
              <Select className="w-24" value={year} onChange={(e) => { setYear(Number(e.target.value)); setPage(1); }}>
                {[2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}</option>)}
              </Select>
              {canReadAll && (
                <Select className="w-36" value={scope} onChange={(e) => { setScope(e.target.value); setPage(1); }}>
                  <option value="all">All Employees</option>
                  <option value="me">My Attendance</option>
                </Select>
              )}
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="success">Present: {recordsData.summary?.PRESENT || 0}</Badge>
              <Badge variant="warning">Late: {recordsData.summary?.LATE || 0}</Badge>
              <Badge variant="info">WFH: {recordsData.summary?.WORK_FROM_HOME || 0}</Badge>
              <Badge variant="brand">OT: {formatDuration(recordsData.summary?.totalOvertimeMinutes || 0)}</Badge>
            </div>
          </div>

          <Card className="overflow-hidden">
            {loading ? (
              <LoadingState />
            ) : recordsData.records.length === 0 ? (
              <EmptyState icon={Clock3} title="No attendance records for this period" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="px-5 py-3">Date</th>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Shift</th>
                      <th className="px-4 py-3">Clock In / Out</th>
                      <th className="px-4 py-3">Effective</th>
                      <th className="px-4 py-3">Late / OT</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recordsData.records.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3 text-xs font-medium text-slate-800">{formatDate(r.date)}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{r.employee.firstName} {r.employee.lastName}</p>
                          <p className="text-[11px] text-slate-500">{r.employee.department?.name || '—'}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">{r.shift?.name || '—'}</td>
                        <td className="px-4 py-3 text-xs text-slate-700 font-mono">
                          {formatTime(r.clockIn)} → {formatTime(r.clockOut)}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-slate-800">
                          {r.effectiveMinutes ? formatDuration(r.effectiveMinutes) : '—'}
                        </td>
                        <td className="px-4 py-3 text-xs space-x-1">
                          {r.lateMinutes > 0 && <span className="text-amber-700 font-medium">{r.lateMinutes}m late</span>}
                          {r.overtimeMinutes > 0 && <span className="text-teal-700 font-medium">+{r.overtimeMinutes}m OT</span>}
                          {!r.lateMinutes && !r.overtimeMinutes && <span className="text-slate-400">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <Badge variant={statusBadgeVariant(r.status)}>{humanize(r.status)}</Badge>
                            {r.isRegularized && <Badge variant="neutral">Reg</Badge>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  meta={recordsMeta}
                  loading={loading}
                  label="attendance records"
                  onPageChange={setPage}
                  onPageSizeChange={(sz) => { setPageSize(sz); setPage(1); }}
                />
              </div>
            )}
          </Card>
        </div>
      ) : (
        <Card className="overflow-hidden">
          {regs.length === 0 ? (
            <EmptyState icon={FileEdit} title="No regularization requests" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Employee</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Requested Time</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {regs.map((reg) => (
                    <tr key={reg.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-medium text-slate-900">
                        {reg.employee.firstName} {reg.employee.lastName}
                      </td>
                      <td className="px-4 py-3 text-xs">{formatDate(reg.date)}</td>
                      <td className="px-4 py-3 text-xs font-mono">
                        {formatTime(reg.requestedClockIn)} → {formatTime(reg.requestedClockOut)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-xs truncate">{reg.reason}</td>
                      <td className="px-4 py-3">
                        <Badge variant={statusBadgeVariant(reg.status)}>{reg.status}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canManage && reg.status === 'PENDING' && reg.employeeId !== user?.employeeId && (
                          <div className="inline-flex gap-1.5">
                            <Button size="xs" variant="subtle" onClick={() => setReviewDialog({ reg, action: 'APPROVE' })}>
                              <Check className="h-3.5 w-3.5" /> Approve
                            </Button>
                            <Button size="xs" variant="ghost" aria-label="Reject regularization" onClick={() => setReviewDialog({ reg, action: 'REJECT' })}>
                              <X className="h-3.5 w-3.5 text-rose-600" />
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal
        open={regModal}
        onClose={() => setRegModal(false)}
        title="Request Attendance Regularization"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRegModal(false)}>Cancel</Button>
            <Button type="submit" form="reg-form">Submit Request</Button>
          </>
        }
      >
        <form id="reg-form" onSubmit={submitReg} className="space-y-4">
          <Field label="Date" required>
            <Input type="date" value={regForm.date} onChange={(e) => setRegForm({ ...regForm, date: e.target.value })} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Requested Clock In" required>
              <Input type="datetime-local" value={regForm.requestedClockIn} onChange={(e) => setRegForm({ ...regForm, requestedClockIn: e.target.value })} required />
            </Field>
            <Field label="Requested Clock Out" required>
              <Input type="datetime-local" value={regForm.requestedClockOut} onChange={(e) => setRegForm({ ...regForm, requestedClockOut: e.target.value })} required />
            </Field>
          </div>
          <Field label="Reason" required>
            <Textarea value={regForm.reason} onChange={(e) => setRegForm({ ...regForm, reason: e.target.value })} placeholder="Describe why this attendance entry needs correction..." required />
          </Field>
        </form>
      </Modal>

      <Modal
        open={manualModal}
        onClose={() => setManualModal(false)}
        title="Manual Attendance Entry"
        footer={
          <>
            <Button variant="secondary" onClick={() => setManualModal(false)}>Cancel</Button>
            <Button type="submit" form="manual-att-form">Save Attendance</Button>
          </>
        }
      >
        <form id="manual-att-form" onSubmit={submitManual} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Employee" required>
              <Select value={manualForm.employeeId} onChange={(e) => setManualForm({ ...manualForm, employeeId: e.target.value })} required>
                <option value="">Select employee</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeCode})</option>)}
              </Select>
            </Field>
            <Field label="Date" required>
              <Input type="date" value={manualForm.date} onChange={(e) => setManualForm({ ...manualForm, date: e.target.value })} required />
            </Field>
            <Field label="Clock In">
              <Input type="datetime-local" value={manualForm.clockIn} onChange={(e) => setManualForm({ ...manualForm, clockIn: e.target.value })} />
            </Field>
            <Field label="Clock Out">
              <Input type="datetime-local" value={manualForm.clockOut} onChange={(e) => setManualForm({ ...manualForm, clockOut: e.target.value })} />
            </Field>
          </div>
          <Field label="Override Status (optional)" hint="Leave auto to evaluate from policy & shift rules">
            <Select value={manualForm.status} onChange={(e) => setManualForm({ ...manualForm, status: e.target.value })}>
              <option value="">Auto-evaluate</option>
              {['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'WORK_FROM_HOME'].map((s) => (
                <option key={s} value={s}>{humanize(s)}</option>
              ))}
            </Select>
          </Field>
          <Field label="Notes">
            <Textarea value={manualForm.notes} onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })} />
          </Field>
        </form>
      </Modal>

      <ReasonDialog
        open={Boolean(reviewDialog)}
        onClose={() => setReviewDialog(null)}
        onSubmit={reviewReg}
        title={reviewDialog ? `${humanize(reviewDialog.action)} Regularization` : ''}
        subtitle={reviewDialog ? `${reviewDialog.reg.employee.firstName} ${reviewDialog.reg.employee.lastName} · ${formatDate(reviewDialog.reg.date)}` : ''}
        confirmLabel={reviewDialog ? humanize(reviewDialog.action) : 'Confirm'}
        variant={reviewDialog?.action === 'REJECT' ? 'danger' : 'primary'}
        required={reviewDialog?.action === 'REJECT'}
      />
    </div>
  );
}
