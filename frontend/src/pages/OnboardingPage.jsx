import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Plus, UserCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, humanize, statusBadgeVariant } from '../lib/format.js';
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
  Tabs,
  useToast,
} from '../components/ui.jsx';

export function OnboardingPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('onboarding:manage');
  const toast = useToast();

  const [tab, setTab] = useState('plans');
  const [plans, setPlans] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ employeeId: '', templateId: '', startDate: '2027-01-04', buddyId: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, tRes, eRes] = await Promise.all([
        api.get('/onboarding/plans'),
        api.get('/onboarding/templates?type=ONBOARDING'),
        api.get('/org/employees'),
      ]);
      setPlans(pRes.data || []);
      setTemplates(tRes.data || []);
      setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const toggleTask = async (task) => {
    if (!canManage) return;
    const next = task.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED';
    try {
      await api.patch(`/onboarding/tasks/${task.id}`, { status: next });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const completePlan = async (plan) => {
    try {
      await api.post(`/onboarding/plans/${plan.id}/complete`, {});
      toast.success(`${plan.employee.firstName} ${plan.employee.lastName} is now ACTIVE!`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleStartPlan = async () => {
    try {
      await api.post('/onboarding/plans', {
        employeeId: form.employeeId,
        templateId: form.templateId || null,
        startDate: form.startDate,
        buddyId: form.buddyId || null,
      });
      toast.success('Onboarding plan created');
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Onboarding Checklists"
        subtitle="Coordinate IT, HR, Finance, and Manager tasks and activate new hires upon completion."
        actions={
          canManage && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" /> Start Onboarding
            </Button>
          )
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'plans', label: 'Active Plans', count: plans.length },
          { id: 'templates', label: 'Checklist Templates', count: templates.length },
        ]}
      />

      {loading ? (
        <LoadingState />
      ) : tab === 'plans' ? (
        plans.length === 0 ? (
          <Card><EmptyState icon={UserCheck} title="No onboarding plans yet" /></Card>
        ) : (
          <div className="space-y-5">
            {plans.map((plan) => (
              <Card key={plan.id}>
                <CardHeader
                  title={
                    <div className="flex items-center gap-3">
                      <Avatar name={`${plan.employee.firstName} ${plan.employee.lastName}`} size="sm" />
                      <span>{plan.employee.firstName} {plan.employee.lastName}</span>
                      <Badge variant={statusBadgeVariant(plan.status)}>{humanize(plan.status)}</Badge>
                    </div>
                  }
                  subtitle={`${plan.employee.designation?.title || 'New Hire'} · Start ${formatDate(plan.startDate)} · Target ${formatDate(plan.targetCompletionDate)}`}
                  action={
                    canManage && plan.status !== 'COMPLETED' && (
                      <Button size="sm" onClick={() => completePlan(plan)}>
                        <UserCheck className="h-4 w-4" /> Complete & Activate
                      </Button>
                    )
                  }
                />
                <div className="p-5 space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-medium text-slate-600">
                      <span>Progress ({plan.progress.done} of {plan.progress.total} tasks)</span>
                      <span className="font-semibold text-teal-800">{plan.progress.percent}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-teal-600 transition-all duration-300"
                        style={{ width: `${plan.progress.percent}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {plan.tasks.map((task) => {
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
                              : 'bg-white border-slate-200 hover:border-teal-300'
                          }`}
                        >
                          {done ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                          ) : (
                            <Circle className="h-4 w-4 text-slate-300 mt-0.5 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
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
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {templates.map((tpl) => (
            <Card key={tpl.id} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">{tpl.name}</h3>
                {tpl.isDefault && <Badge variant="brand">Default</Badge>}
              </div>
              <p className="text-xs text-slate-500">{tpl.description}</p>
              <ul className="space-y-1.5 pt-2 border-t border-slate-100">
                {tpl.items.map((item) => (
                  <li key={item.id} className="text-xs text-slate-700 flex items-center justify-between">
                    <span>• {item.title}</span>
                    <Badge variant="neutral">{item.category}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Start Onboarding Plan"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleStartPlan}>Create Plan</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Employee" required>
            <Select value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
              <option value="">Select employee</option>
              {employees.filter((e) => !plans.some((p) => p.employeeId === e.id)).map((e) => (
                <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.status})</option>
              ))}
            </Select>
          </Field>
          <Field label="Template">
            <Select value={form.templateId} onChange={(e) => setForm({ ...form, templateId: e.target.value })}>
              <option value="">Default template</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Start Date" required>
            <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </Field>
          <Field label="Onboarding Buddy">
            <Select value={form.buddyId} onChange={(e) => setForm({ ...form, buddyId: e.target.value })}>
              <option value="">None</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
            </Select>
          </Field>
        </div>
      </Modal>
    </div>
  );
}
