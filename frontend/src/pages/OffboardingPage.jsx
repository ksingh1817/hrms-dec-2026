import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Plus, ShieldOff, UserMinus } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatCurrency, formatDate, humanize, statusBadgeVariant } from '../lib/format.js';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function OffboardingPage() {
  const { hasPermission, policy } = useAuth();
  const canManage = hasPermission('offboarding:manage');
  const toast = useToast();

  const [cases, setCases] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [settlementPreview, setSettlementPreview] = useState(null);
  const [form, setForm] = useState({
    employeeId: '',
    type: 'RESIGNATION',
    resignationDate: '2026-12-28',
    noticePeriodDays: 30,
    reason: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, eRes] = await Promise.all([
        api.get('/offboarding/cases'),
        api.get('/org/employees'),
      ]);
      setCases(cRes.data || []);
      setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!form.employeeId) {
      setSettlementPreview(null);
      return;
    }
    api.get(`/offboarding/settlement-preview/${form.employeeId}`)
      .then((res) => setSettlementPreview(res.data))
      .catch(() => setSettlementPreview(null));
  }, [form.employeeId]);

  const toggleTask = async (task) => {
    if (!canManage) return;
    const next = task.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED';
    try {
      await api.patch(`/offboarding/tasks/${task.id}`, { status: next });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleComplete = async (c) => {
    try {
      await api.post(`/offboarding/cases/${c.id}/complete`, {});
      toast.success(`Offboarding completed for ${c.employee.firstName}. Account deactivated & JWT refresh tokens revoked.`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreate = async () => {
    try {
      await api.post('/offboarding/cases', {
        ...form,
        noticePeriodDays: Number(form.noticePeriodDays),
      });
      toast.success('Offboarding initiated & employee moved to Notice Period');
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Offboarding & Exit Clearance"
        subtitle="Track notice periods, IT/HR/Finance clearances, leave encashment vs overdrawn deductions, and access revocation."
        actions={
          canManage && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" /> Initiate Offboarding
            </Button>
          )
        }
      />

      {loading ? (
        <LoadingState />
      ) : cases.length === 0 ? (
        <Card><EmptyState icon={UserMinus} title="No active offboarding cases" /></Card>
      ) : (
        <div className="space-y-5">
          {cases.map((c) => (
            <Card key={c.id}>
              <CardHeader
                title={
                  <div className="flex items-center gap-3">
                    <Avatar name={`${c.employee.firstName} ${c.employee.lastName}`} size="sm" />
                    <span>{c.employee.firstName} {c.employee.lastName}</span>
                    <Badge variant={statusBadgeVariant(c.status)}>{humanize(c.status)}</Badge>
                    <Badge variant="neutral">{humanize(c.type)}</Badge>
                  </div>
                }
                subtitle={`Last Working Day: ${formatDate(c.lastWorkingDate)} · Notice: ${c.noticePeriodDays} days · Reason: ${c.reason}`}
                action={
                  canManage && c.status !== 'COMPLETED' && (
                    <Button variant="danger" size="sm" onClick={() => handleComplete(c)}>
                      <ShieldOff className="h-4 w-4" /> Complete Exit & Revoke Access
                    </Button>
                  )
                }
              />
              <div className="p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 rounded-xl p-4 text-xs">
                  <div>
                    <p className="text-slate-500 uppercase text-[10px]">Leave Encashment</p>
                    <p className="text-base font-bold text-emerald-700 mt-0.5">{c.leaveEncashmentDays} days</p>
                  </div>
                  <div>
                    <p className="text-slate-500 uppercase text-[10px]">Overdrawn Deduction</p>
                    <p className="text-base font-bold text-rose-700 mt-0.5">{c.overdrawnLeaveDeductionDays} days</p>
                  </div>
                  <div>
                    <p className="text-slate-500 uppercase text-[10px]">Est. Final Settlement</p>
                    <p className="text-base font-bold text-slate-900 mt-0.5">
                      {formatCurrency(c.pendingSettlementAmount, policy?.currency)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {c.tasks.map((task) => {
                    const done = task.status === 'COMPLETED';
                    return (
                      <button
                        key={task.id}
                        type="button"
                        disabled={!canManage}
                        onClick={() => toggleTask(task)}
                        className={`text-left flex items-start gap-3 p-3 rounded-xl border transition-colors cursor-pointer disabled:cursor-default ${
                          done
                            ? 'bg-emerald-50/50 border-emerald-200/80'
                            : 'bg-white border-slate-200 hover:border-amber-300'
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                        ) : (
                          <Circle className="h-4 w-4 text-slate-300 mt-0.5 shrink-0" />
                        )}
                        <div>
                          <p className={`text-xs font-medium ${done ? 'line-through text-slate-500' : 'text-slate-900'}`}>
                            {task.title}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <Badge variant="neutral">{task.category}</Badge>
                            {task.dueDate && <span className="text-[10px] text-slate-400">Due {formatDate(task.dueDate)}</span>}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Initiate Employee Offboarding"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleCreate}>Start Offboarding</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Employee" required>
            <Select value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
              <option value="">Select employee</option>
              {employees
                .filter((e) => e.status === 'ACTIVE' && !cases.some((c) => c.employeeId === e.id))
                .map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeCode})</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Type">
              <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                <option value="RESIGNATION">Resignation</option>
                <option value="TERMINATION">Termination</option>
                <option value="RETIREMENT">Retirement</option>
                <option value="CONTRACT_END">Contract End</option>
              </Select>
            </Field>
            <Field label="Resignation Date">
              <Input type="date" value={form.resignationDate} onChange={(e) => setForm({ ...form, resignationDate: e.target.value })} />
            </Field>
            <Field label="Notice (days)">
              <Input type="number" min="0" value={form.noticePeriodDays} onChange={(e) => setForm({ ...form, noticePeriodDays: e.target.value })} />
            </Field>
          </div>
          {settlementPreview && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs space-y-1 text-amber-900">
              <p className="font-semibold">Live Final Settlement Preview</p>
              <p>Base Salary: {formatCurrency(settlementPreview.baseSalary)} · Encashment: +{settlementPreview.leaveEncashmentDays}d ({formatCurrency(settlementPreview.encashmentAmount)})</p>
              <p>Overdrawn Leave Deduction: -{settlementPreview.overdrawnLeaveDeductionDays}d (-{formatCurrency(settlementPreview.overdrawnDeduction)})</p>
              <p className="font-bold pt-1">Estimated Net: {formatCurrency(settlementPreview.estimatedFinalSettlement)}</p>
            </div>
          )}
          <Field label="Reason" required>
            <Textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
