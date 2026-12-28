import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Moon, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, formatWeekendLabel, WEEKDAYS } from '../lib/format.js';
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Tabs,
  useToast,
} from '../components/ui.jsx';

function toMinutes(hhmm = '09:00') {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function ShiftTimeline({ startTime, endTime, isOvernight, color }) {
  const s = (toMinutes(startTime) / 1440) * 100;
  const e = (toMinutes(endTime) / 1440) * 100;
  return (
    <div className="space-y-1">
      <div className="h-3 rounded-full bg-slate-100 relative overflow-hidden">
        {isOvernight || e <= s ? (
          <>
            <div className="absolute top-0 bottom-0 rounded-l-full" style={{ left: `${s}%`, right: 0, backgroundColor: color }} />
            <div className="absolute top-0 bottom-0 rounded-r-full" style={{ left: 0, width: `${e}%`, backgroundColor: color }} />
          </>
        ) : (
          <div className="absolute top-0 bottom-0 rounded-full" style={{ left: `${s}%`, width: `${Math.max(4, e - s)}%`, backgroundColor: color }} />
        )}
      </div>
      <div className="flex justify-between text-[10px] text-slate-400 font-mono">
        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
      </div>
    </div>
  );
}

export function ShiftsPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('shifts:manage');
  const toast = useToast();

  const [tab, setTab] = useState('shifts');
  const [shifts, setShifts] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [shiftModal, setShiftModal] = useState(false);
  const [assignModal, setAssignModal] = useState(false);

  const [shiftForm, setShiftForm] = useState({
    name: '',
    code: '',
    startTime: '09:00',
    endTime: '18:00',
    isOvernight: false,
    breakMinutes: 60,
    gracePeriodMinutes: 15,
    fullDayHours: 8,
    halfDayHours: 4,
    color: '#0f766e',
  });

  const [assignForm, setAssignForm] = useState({
    employeeId: '',
    shiftId: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    customWeekendDays: [],
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, aRes, eRes] = await Promise.all([
        api.get('/shifts'),
        api.get('/shifts/assignments'),
        api.get('/org/employees'),
      ]);
      setShifts(sRes.data || []);
      setAssignments(aRes.data || []);
      setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const handleCreateShift = async () => {
    try {
      await api.post('/shifts', {
        ...shiftForm,
        breakMinutes: Number(shiftForm.breakMinutes),
        gracePeriodMinutes: Number(shiftForm.gracePeriodMinutes),
        fullDayHours: Number(shiftForm.fullDayHours),
        halfDayHours: Number(shiftForm.halfDayHours),
      });
      toast.success('Shift created');
      setShiftModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAssign = async () => {
    try {
      await api.post('/shifts/assignments', assignForm);
      toast.success('Shift assigned to employee roster');
      setAssignModal(false);
      setAssignForm({
        employeeId: '',
        shiftId: '',
        effectiveFrom: new Date().toISOString().slice(0, 10),
        customWeekendDays: [],
        notes: '',
      });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggleOverrideDay = (idx) => {
    const cur = assignForm.customWeekendDays;
    setAssignForm({
      ...assignForm,
      customWeekendDays: cur.includes(idx) ? cur.filter((d) => d !== idx) : [...cur, idx].sort(),
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Shifts & Roster Assignments"
        subtitle="Define daytime or overnight shifts and assign employees with optional custom weekend overrides."
        actions={
          canManage && (
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={() => setAssignModal(true)}>Assign Employee</Button>
              <Button onClick={() => setShiftModal(true)}>
                <Plus className="h-4 w-4" /> New Shift
              </Button>
            </div>
          )
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'shifts', label: 'Shift Definitions', count: shifts.length },
          { id: 'roster', label: 'Employee Roster', count: assignments.length },
        ]}
      />

      {loading ? (
        <LoadingState />
      ) : tab === 'shifts' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {shifts.map((s) => (
            <Card key={s.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-lg flex items-center justify-center text-white" style={{ backgroundColor: s.color }}>
                    {s.isOvernight ? <Moon className="h-4 w-4" /> : <CalendarClock className="h-4 w-4" />}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{s.name}</h3>
                    <p className="text-xs font-mono text-slate-500">{s.code} · {s.startTime} – {s.endTime}</p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {s.isDefault && <Badge variant="brand">Default</Badge>}
                  {s.isOvernight && <Badge variant="info">Overnight</Badge>}
                </div>
              </div>

              <ShiftTimeline startTime={s.startTime} endTime={s.endTime} isOvernight={s.isOvernight} color={s.color} />

              <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-lg p-2.5 text-xs">
                <div>
                  <p className="text-slate-400 text-[10px] uppercase">Full Day</p>
                  <p className="font-semibold text-slate-800">{s.fullDayHours}h</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[10px] uppercase">Break</p>
                  <p className="font-semibold text-slate-800">{s.breakMinutes}m</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[10px] uppercase">Grace</p>
                  <p className="font-semibold text-slate-800">{s.gracePeriodMinutes}m</p>
                </div>
              </div>
              <p className="text-xs text-slate-500">{s._count.assignments} roster assignment(s)</p>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3">Employee</th>
                <th className="px-4 py-3">Shift</th>
                <th className="px-4 py-3">Effective From</th>
                <th className="px-4 py-3">Weekend Override</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {assignments.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3">
                    <p className="font-medium text-slate-900">{a.employee.firstName} {a.employee.lastName}</p>
                    <p className="text-xs text-slate-500">{a.employee.department?.name || '—'}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: a.shift.color }} />
                      {a.shift.name}
                    </span>
                    <p className="text-xs text-slate-500">{a.shift.startTime}–{a.shift.endTime}</p>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">{formatDate(a.effectiveFrom)}</td>
                  <td className="px-4 py-3">
                    {a.customWeekendDays?.length ? (
                      <Badge variant="warning">{formatWeekendLabel(a.customWeekendDays)}</Badge>
                    ) : (
                      <span className="text-xs text-slate-400">Uses company policy</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canManage && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={async () => {
                          await api.del(`/shifts/assignments/${a.id}`);
                          toast.success('Assignment removed');
                          await load();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal
        open={shiftModal}
        onClose={() => setShiftModal(false)}
        title="Create Shift"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShiftModal(false)}>Cancel</Button>
            <Button onClick={handleCreateShift}>Create Shift</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <Field label="Shift Name" required>
            <Input value={shiftForm.name} onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} />
          </Field>
          <Field label="Code" required>
            <Input value={shiftForm.code} onChange={(e) => setShiftForm({ ...shiftForm, code: e.target.value })} />
          </Field>
          <Field label="Start Time (HH:mm)" required>
            <Input type="time" value={shiftForm.startTime} onChange={(e) => setShiftForm({ ...shiftForm, startTime: e.target.value })} />
          </Field>
          <Field label="End Time (HH:mm)" required>
            <Input type="time" value={shiftForm.endTime} onChange={(e) => setShiftForm({ ...shiftForm, endTime: e.target.value })} />
          </Field>
          <Field label="Break (minutes)">
            <Input type="number" value={shiftForm.breakMinutes} onChange={(e) => setShiftForm({ ...shiftForm, breakMinutes: e.target.value })} />
          </Field>
          <Field label="Grace Period (minutes)">
            <Input type="number" value={shiftForm.gracePeriodMinutes} onChange={(e) => setShiftForm({ ...shiftForm, gracePeriodMinutes: e.target.value })} />
          </Field>
          <Field label="Full Day Hours">
            <Input type="number" step="0.5" value={shiftForm.fullDayHours} onChange={(e) => setShiftForm({ ...shiftForm, fullDayHours: e.target.value })} />
          </Field>
          <Field label="Color">
            <Input type="color" className="h-10 p-1" value={shiftForm.color} onChange={(e) => setShiftForm({ ...shiftForm, color: e.target.value })} />
          </Field>
          <div className="col-span-2">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={shiftForm.isOvernight}
                onChange={(e) => setShiftForm({ ...shiftForm, isOvernight: e.target.checked })}
              />
              Overnight shift (ends on next calendar day)
            </label>
          </div>
        </div>
      </Modal>

      <Modal
        open={assignModal}
        onClose={() => setAssignModal(false)}
        title="Assign Shift to Employee"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssignModal(false)}>Cancel</Button>
            <Button onClick={handleAssign}>Assign Shift</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Employee" required>
            <Select value={assignForm.employeeId} onChange={(e) => setAssignForm({ ...assignForm, employeeId: e.target.value })}>
              <option value="">Select employee</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeCode})</option>)}
            </Select>
          </Field>
          <Field label="Shift" required>
            <Select value={assignForm.shiftId} onChange={(e) => setAssignForm({ ...assignForm, shiftId: e.target.value })}>
              <option value="">Select shift</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>)}
            </Select>
          </Field>
          <Field label="Effective From" required>
            <Input type="date" value={assignForm.effectiveFrom} onChange={(e) => setAssignForm({ ...assignForm, effectiveFrom: e.target.value })} />
          </Field>
          <Field label="Custom Weekend Override (optional)" hint="Leave empty to inherit dynamic company weekend policy.">
            <div className="grid grid-cols-7 gap-1.5 mt-1">
              {WEEKDAYS.map((d) => {
                const active = assignForm.customWeekendDays.includes(d.idx);
                return (
                  <button
                    key={d.idx}
                    type="button"
                    onClick={() => toggleOverrideDay(d.idx)}
                    className={`py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                      active ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {d.short}
                  </button>
                );
              })}
            </div>
          </Field>
        </div>
      </Modal>
    </div>
  );
}
