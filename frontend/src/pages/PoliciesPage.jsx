import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, formatWeekendLabel, getCurrentPeriod, WEEKDAYS } from '../lib/format.js';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Textarea,
  useToast,
} from '../components/ui.jsx';

const TIMEZONES = ['UTC', 'Asia/Kolkata', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Asia/Dubai', 'Asia/Singapore', 'Australia/Sydney'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function PoliciesPage() {
  const { hasPermission, refreshPolicy } = useAuth();
  const canManage = hasPermission('policies:manage');
  const toast = useToast();
  const cur = getCurrentPeriod();

  const [policy, setPolicy] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [optionalHolidays, setOptionalHolidays] = useState([]);
  const [payrollWindow, setPayrollWindow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [holidayModal, setHolidayModal] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState(null);
  const [deleteHoliday, setDeleteHoliday] = useState(null);
  const [holidayForm, setHolidayForm] = useState({
    name: '',
    date: cur.isoDate,
    isOptional: false,
    isRecurring: false,
    description: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, hRes, optRes, winRes] = await Promise.all([
        api.get('/policies/active'),
        api.get('/policies/holidays'),
        api.get('/policies/holidays/optional'),
        api.get('/policies/payroll-window'),
      ]);
      setPolicy(pRes.data);
      setHolidays(hRes.data || []);
      setOptionalHolidays(optRes.data || []);
      setPayrollWindow(winRes.data || null);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const toggleWeekendDay = (dayIdx) => {
    if (!canManage || !policy) return;
    const current = policy.weekendDays || [];
    const exists = current.includes(dayIdx);
    if (exists && current.length === 1) {
      toast.error('At least one weekend day must remain selected');
      return;
    }
    const next = exists ? current.filter((d) => d !== dayIdx) : [...current, dayIdx].sort((a, b) => a - b);
    setPolicy({ ...policy, weekendDays: next });
  };

  const handleSavePolicy = async () => {
    if (!policy) return;
    setSaving(true);
    try {
      await api.patch(`/policies/${policy.id}`, {
        name: policy.name,
        companyName: policy.companyName,
        timezone: policy.timezone || 'UTC',
        currency: policy.currency,
        weekendDays: policy.weekendDays,
        workHoursPerDay: Number(policy.workHoursPerDay),
        halfDayHours: Number(policy.halfDayHours),
        defaultGraceMinutes: Number(policy.defaultGraceMinutes),
        lateMarkThresholdMinutes: Number(policy.lateMarkThresholdMinutes ?? policy.defaultGraceMinutes),
        earlyExitThresholdMinutes: Number(policy.earlyExitThresholdMinutes),
        leaveYearStartMonth: Number(policy.leaveYearStartMonth || 1),
        overtimeEnabled: Boolean(policy.overtimeEnabled),
        overtimeMinMinutes: Number(policy.overtimeMinMinutes),
        overtimeRateMultiplier: Number(policy.overtimeRateMultiplier),
        overtimeWeekendMultiplier: Number(policy.overtimeWeekendMultiplier ?? 2.0),
        overtimeRequireHrApproval: Boolean(policy.overtimeRequireHrApproval),
        allowOverdrawnLeaves: Boolean(policy.allowOverdrawnLeaves),
        maxOverdrawnDays: Number(policy.maxOverdrawnDays),
        autoCarryForward: Boolean(policy.autoCarryForward),
        attendanceRegularizationDays: Number(policy.attendanceRegularizationDays),
        payrollCutoffDay: Number(policy.payrollCutoffDay),
        payrollPayDay: Number(policy.payrollPayDay),
        description: policy.description,
      });
      await refreshPolicy();
      toast.success('Dynamic company policy updated — attendance, leave days & payroll will immediately reflect it!');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleOptionalHoliday = async (holiday) => {
    try {
      if (holiday.optedIn) {
        await api.del(`/policies/holidays/${holiday.id}/opt-in`);
        toast.success(`Opted out of ${holiday.name}`);
      } else {
        await api.post(`/policies/holidays/${holiday.id}/opt-in`);
        toast.success(`Opted into ${holiday.name}`);
      }
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSaveHoliday = async (e) => {
    e.preventDefault();
    try {
      if (editingHoliday) {
        await api.patch(`/policies/holidays/${editingHoliday.id}`, holidayForm);
        toast.success('Public holiday updated');
      } else {
        await api.post('/policies/holidays', { ...holidayForm, policyId: policy?.id });
        toast.success('Public holiday added');
      }
      setHolidayModal(false);
      setEditingHoliday(null);
      setHolidayForm({ name: '', date: getCurrentPeriod().isoDate, isOptional: false, isRecurring: false, description: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDeleteHoliday = async () => {
    if (!deleteHoliday) return;
    try {
      await api.del(`/policies/holidays/${deleteHoliday.id}`);
      toast.success('Holiday removed');
      setDeleteHoliday(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setDeleteHoliday(null);
    }
  };

  if (loading) return <LoadingState label="Loading dynamic company policies..." />;
  if (!policy) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dynamic Company Policies & Holidays"
        subtitle="Configure custom weekends, timing thresholds, overtime rules, overdrawn leave caps, and public holidays."
        actions={
          canManage && (
            <Button loading={saving} onClick={handleSavePolicy}>
              <Save className="h-4 w-4" /> Save Policy Rules
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Policy Editor */}
        <div className="lg:col-span-7 space-y-5">
          {/* Custom Weekend Picker */}
          <Card>
            <CardHeader
              title="Custom Weekend Configuration"
              subtitle={`Currently active: ${formatWeekendLabel(policy.weekendDays)} — drives attendance, leave day counting & payroll working days`}
            />
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-7 gap-2">
                {WEEKDAYS.map((day) => {
                  const isWeekend = policy.weekendDays?.includes(day.idx);
                  return (
                    <button
                      key={day.idx}
                      type="button"
                      disabled={!canManage}
                      onClick={() => toggleWeekendDay(day.idx)}
                      className={`rounded-xl py-3 px-1 text-center border transition-all cursor-pointer disabled:cursor-default ${
                        isWeekend
                          ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-teal-400'
                      }`}
                    >
                      <p className="text-xs font-bold">{day.short}</p>
                      <p className={`text-[10px] mt-0.5 ${isWeekend ? 'text-teal-100' : 'text-slate-400'}`}>
                        {isWeekend ? 'Off' : 'Work'}
                      </p>
                    </button>
                  );
                })}
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500">Quick presets:</span>
                  {[
                    { label: 'Sat & Sun', days: [0, 6] },
                    { label: 'Fri & Sat (ME)', days: [5, 6] },
                    { label: 'Sun Only (6-day)', days: [0] },
                    { label: 'Alt Thu & Fri', days: [4, 5] },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setPolicy({ ...policy, weekendDays: p.days })}
                      className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Timing, Overtime & Leave Overdraw */}
          <Card>
            <CardHeader title="Attendance Timing, Overtime & Leave Rules" />
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Company Name">
                <Input
                  disabled={!canManage}
                  value={policy.companyName}
                  onChange={(e) => setPolicy({ ...policy, companyName: e.target.value })}
                />
              </Field>
              <Field label="Policy Name">
                <Input
                  disabled={!canManage}
                  value={policy.name}
                  onChange={(e) => setPolicy({ ...policy, name: e.target.value })}
                />
              </Field>
              <Field label="Company Timezone (IANA)" hint="Drives attendance day rollover & shift evaluation">
                <Select
                  disabled={!canManage}
                  value={policy.timezone || 'UTC'}
                  onChange={(e) => setPolicy({ ...policy, timezone: e.target.value })}
                >
                  {TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                </Select>
              </Field>
              <Field label="Work Hours / Day">
                <Input
                  type="number"
                  step="0.5"
                  disabled={!canManage}
                  value={policy.workHoursPerDay}
                  onChange={(e) => setPolicy({ ...policy, workHoursPerDay: e.target.value })}
                />
              </Field>
              <Field label="Half-Day Threshold (hrs)">
                <Input
                  type="number"
                  step="0.5"
                  disabled={!canManage}
                  value={policy.halfDayHours}
                  onChange={(e) => setPolicy({ ...policy, halfDayHours: e.target.value })}
                />
              </Field>
              <Field label="Grace Period (minutes)">
                <Input
                  type="number"
                  disabled={!canManage}
                  value={policy.defaultGraceMinutes}
                  onChange={(e) => setPolicy({ ...policy, defaultGraceMinutes: e.target.value })}
                />
              </Field>
              <Field label="Late Mark Threshold (mins)" hint="Minutes late before marking status LATE">
                <Input
                  type="number"
                  disabled={!canManage}
                  value={policy.lateMarkThresholdMinutes ?? policy.defaultGraceMinutes}
                  onChange={(e) => setPolicy({ ...policy, lateMarkThresholdMinutes: e.target.value })}
                />
              </Field>
              <Field label="Leave Year Starts In" hint="Drives fiscal quota & balance year calculations">
                <Select
                  disabled={!canManage}
                  value={policy.leaveYearStartMonth || 1}
                  onChange={(e) => setPolicy({ ...policy, leaveYearStartMonth: Number(e.target.value) })}
                >
                  {MONTHS.map((m, idx) => (
                    <option key={m} value={idx + 1}>{m}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Early Exit Grace (minutes)">
                <Input
                  type="number"
                  disabled={!canManage}
                  value={policy.earlyExitThresholdMinutes}
                  onChange={(e) => setPolicy({ ...policy, earlyExitThresholdMinutes: e.target.value })}
                />
              </Field>
              <Field label="Overtime Rate Multiplier">
                <Input
                  type="number"
                  step="0.1"
                  disabled={!canManage}
                  value={policy.overtimeRateMultiplier}
                  onChange={(e) => setPolicy({ ...policy, overtimeRateMultiplier: e.target.value })}
                />
              </Field>
              <Field label="Min Overtime Threshold (mins)">
                <Input
                  type="number"
                  disabled={!canManage}
                  value={policy.overtimeMinMinutes}
                  onChange={(e) => setPolicy({ ...policy, overtimeMinMinutes: e.target.value })}
                />
              </Field>
              <Field label="Weekend / Holiday OT Multiplier">
                <Input
                  type="number"
                  step="0.1"
                  disabled={!canManage}
                  value={policy.overtimeWeekendMultiplier ?? 2.0}
                  onChange={(e) => setPolicy({ ...policy, overtimeWeekendMultiplier: e.target.value })}
                />
              </Field>
              <Field label="Max Overdrawn Leave Days">
                <Input
                  type="number"
                  step="0.5"
                  disabled={!canManage || !policy.allowOverdrawnLeaves}
                  value={policy.maxOverdrawnDays}
                  onChange={(e) => setPolicy({ ...policy, maxOverdrawnDays: e.target.value })}
                />
              </Field>
              <Field
                label="Payroll Cutoff / Pay Day"
                hint={
                  payrollWindow
                    ? `Current cycle cutoff: ${formatDate(payrollWindow.cutoffDate)} · Pay day: ${formatDate(payrollWindow.payDate)}`
                    : undefined
                }
              >
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="number"
                    min="1"
                    max="28"
                    disabled={!canManage}
                    value={policy.payrollCutoffDay}
                    onChange={(e) => setPolicy({ ...policy, payrollCutoffDay: e.target.value })}
                  />
                  <Input
                    type="number"
                    min="1"
                    max="28"
                    disabled={!canManage}
                    value={policy.payrollPayDay}
                    onChange={(e) => setPolicy({ ...policy, payrollPayDay: e.target.value })}
                  />
                </div>
              </Field>

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                {[
                  { key: 'overtimeEnabled', label: 'Enable Overtime Pay' },
                  { key: 'overtimeRequireHrApproval', label: 'Require HR Approval for OT' },
                  { key: 'allowOverdrawnLeaves', label: 'Allow Overdrawn Leaves' },
                  { key: 'autoCarryForward', label: 'Auto Carry-Forward' },
                ].map((toggle) => (
                  <label key={toggle.key} className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canManage}
                      checked={Boolean(policy[toggle.key])}
                      onChange={(e) => setPolicy({ ...policy, [toggle.key]: e.target.checked })}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    {toggle.label}
                  </label>
                ))}
              </div>
            </div>
          </Card>
        </div>

        {/* Public Holidays Calendar */}
        <div className="lg:col-span-5 space-y-5">
          {optionalHolidays.length > 0 && (
            <Card>
              <CardHeader
                title="Optional / Floating Holidays"
                subtitle="Select the optional holidays you wish to observe this year"
              />
              <div className="divide-y divide-slate-100">
                {optionalHolidays.map((h) => (
                  <div key={h.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">{h.name}</p>
                      <p className="text-xs text-slate-500">{formatDate(h.date)}</p>
                    </div>
                    <Button
                      size="xs"
                      variant={h.optedIn ? 'secondary' : 'primary'}
                      onClick={() => toggleOptionalHoliday(h)}
                    >
                      {h.optedIn ? 'Opted In (Remove)' : 'Opt In'}
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card>
            <CardHeader
              title="Public Holidays Calendar"
              subtitle={`${holidays.length} holidays configured`}
              action={
                canManage && (
                  <Button size="sm" onClick={() => setHolidayModal(true)}>
                    <Plus className="h-3.5 w-3.5" /> Add Holiday
                  </Button>
                )
              }
            />
            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {holidays.map((h) => (
                <div key={h.id} className="px-5 py-3.5 flex items-start justify-between gap-3 hover:bg-slate-50/60">
                  <div className="flex items-start gap-3">
                    <div className="h-9 w-9 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center shrink-0 mt-0.5">
                      <CalendarDays className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-slate-900">{h.name}</p>
                      <p className="text-xs text-slate-500">{formatDate(h.date)}</p>
                      <div className="flex items-center gap-1.5 mt-1">
                        {h.isOptional ? (
                          <Badge variant="warning">Optional</Badge>
                        ) : (
                          <Badge variant="success">Mandatory</Badge>
                        )}
                        {h.isRecurring && <Badge variant="neutral">Recurring</Badge>}
                      </div>
                    </div>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Edit ${h.name}`}
                        onClick={() => {
                          setEditingHoliday(h);
                          setHolidayForm({
                            name: h.name,
                            date: String(h.date).slice(0, 10),
                            isOptional: Boolean(h.isOptional),
                            isRecurring: Boolean(h.isRecurring),
                            description: h.description || '',
                          });
                          setHolidayModal(true);
                        }}
                        className="text-slate-400 hover:text-teal-700 p-1 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${h.name}`}
                        onClick={() => setDeleteHoliday(h)}
                        className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={holidayModal}
        onClose={() => { setHolidayModal(false); setEditingHoliday(null); }}
        title={editingHoliday ? 'Edit Public Holiday' : 'Add Public Holiday'}
        footer={
          <>
            <Button variant="secondary" onClick={() => { setHolidayModal(false); setEditingHoliday(null); }}>Cancel</Button>
            <Button type="submit" form="holiday-form">{editingHoliday ? 'Save Changes' : 'Add Holiday'}</Button>
          </>
        }
      >
        <form id="holiday-form" onSubmit={handleSaveHoliday} className="space-y-4">
          <Field label="Holiday Name" required>
            <Input value={holidayForm.name} onChange={(e) => setHolidayForm({ ...holidayForm, name: e.target.value })} required />
          </Field>
          <Field label="Date" required>
            <Input type="date" value={holidayForm.date} onChange={(e) => setHolidayForm({ ...holidayForm, date: e.target.value })} required />
          </Field>
          <div className="flex items-center gap-6">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={holidayForm.isOptional}
                onChange={(e) => setHolidayForm({ ...holidayForm, isOptional: e.target.checked })}
              />
              Optional / Floating
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={holidayForm.isRecurring}
                onChange={(e) => setHolidayForm({ ...holidayForm, isRecurring: e.target.checked })}
              />
              Repeats Annually
            </label>
          </div>
          <Field label="Description">
            <Textarea value={holidayForm.description} onChange={(e) => setHolidayForm({ ...holidayForm, description: e.target.value })} />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteHoliday)}
        onClose={() => setDeleteHoliday(null)}
        onConfirm={handleDeleteHoliday}
        title="Delete Holiday?"
        message={deleteHoliday ? `Remove public holiday "${deleteHoliday.name}"?` : ''}
        confirmLabel="Delete"
      />
    </div>
  );
}
