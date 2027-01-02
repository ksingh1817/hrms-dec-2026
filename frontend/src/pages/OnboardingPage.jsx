import React, { useCallback, useEffect, useState } from 'react';
import { Archive, CheckCircle2, Circle, Plus, RotateCcw, Trash2, UserCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, getCurrentPeriod, humanize, statusBadgeVariant } from '../lib/format.js';
import { Pagination } from '../components/Pagination.jsx';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function OnboardingPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('onboarding:manage');
  const toast = useToast();
  const cur = getCurrentPeriod();

  const [tab, setTab] = useState('plans');
  const [plans, setPlans] = useState([]);
  const [plansMeta, setPlansMeta] = useState(null);
  const [plansPage, setPlansPage] = useState(1);
  const [plansLimit, setPlansLimit] = useState(10);
  const [templates, setTemplates] = useState([]);
  const [showArchivedTemplates, setShowArchivedTemplates] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [templateModal, setTemplateModal] = useState(false);
  const [confirmComplete, setConfirmComplete] = useState(null);
  const [deleteTemplate, setDeleteTemplate] = useState(null);

  const [form, setForm] = useState({ employeeId: '', templateId: '', startDate: cur.isoDate, buddyId: '' });
  const [tplForm, setTplForm] = useState({
    name: '',
    type: 'ONBOARDING',
    description: '',
    items: [
      { title: 'Collect signed documents & ID verification', category: 'HR', ownerRole: 'hr', dueOffsetDays: 0, isMandatory: true },
      { title: 'Provision laptop & corporate email', category: 'IT', ownerRole: 'it', dueOffsetDays: 0, isMandatory: true },
    ],
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, tRes, eRes] = await Promise.all([
        api.get(`/onboarding/plans?page=${plansPage}&limit=${plansLimit}`),
        api.get(`/onboarding/templates${showArchivedTemplates ? '?archived=true' : ''}`),
        api.get('/org/employees?limit=200'),
      ]);
      setPlans(pRes.data || []);
      setPlansMeta(pRes.meta || null);
      setTemplates(tRes.data || []);
      setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [plansPage, plansLimit, showArchivedTemplates, toast]);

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

  const completePlan = async () => {
    if (!confirmComplete) return;
    try {
      await api.post(`/onboarding/plans/${confirmComplete.id}/complete`, {});
      toast.success(`${confirmComplete.employee.firstName} ${confirmComplete.employee.lastName} is now ACTIVE!`);
      setConfirmComplete(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setConfirmComplete(null);
    }
  };

  const handleStartPlan = async (e) => {
    e.preventDefault();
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

  const handleCreateTemplate = async (e) => {
    e.preventDefault();
    try {
      await api.post('/onboarding/templates', {
        ...tplForm,
        items: tplForm.items.map((it, idx) => ({
          ...it,
          dueOffsetDays: Number(it.dueOffsetDays || 0),
          sortOrder: idx + 1,
        })),
      });
      toast.success('Checklist template created');
      setTemplateModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDeleteTemplate = async () => {
    if (!deleteTemplate) return;
    try {
      if (deleteTemplate.action === 'restore') {
        await api.post(`/onboarding/templates/${deleteTemplate.id}/restore`);
        toast.success('Template restored');
      } else {
        await api.del(`/onboarding/templates/${deleteTemplate.id}`);
        toast.success('Template archived');
      }
      setDeleteTemplate(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setDeleteTemplate(null);
    }
  };

  const addTplItem = () => {
    setTplForm((p) => ({
      ...p,
      items: [...p.items, { title: '', category: 'HR', ownerRole: 'hr', dueOffsetDays: 0, isMandatory: true }],
    }));
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Onboarding Checklists"
        subtitle="Coordinate IT, HR, Finance, and Manager tasks and activate new hires upon completion."
        actions={
          canManage && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setTemplateModal(true)}>
                <Plus className="h-4 w-4" /> New Template
              </Button>
              <Button onClick={() => setModalOpen(true)}>
                <Plus className="h-4 w-4" /> Start Onboarding
              </Button>
            </div>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'plans', label: 'Onboarding Plans', count: plansMeta?.total ?? plans.length },
            { id: 'templates', label: 'Checklist Templates', count: templates.length },
          ]}
        />
        {canManage && tab === 'templates' && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchivedTemplates}
              onChange={(e) => setShowArchivedTemplates(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            Show Archived
          </label>
        )}
      </div>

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
                    <div className="flex flex-wrap items-center gap-3">
                      <Avatar name={`${plan.employee.firstName} ${plan.employee.lastName}`} size="sm" />
                      <span>{plan.employee.firstName} {plan.employee.lastName}</span>
                      {plan.employmentCycle && <Badge variant="neutral">Cycle #{plan.employmentCycle.cycleNumber}</Badge>}
                      <Badge variant={statusBadgeVariant(plan.status)}>{humanize(plan.status)}</Badge>
                    </div>
                  }
                  subtitle={`${plan.employee.designation?.title || 'New Hire'} · Start ${formatDate(plan.startDate)} · Target ${formatDate(plan.targetCompletionDate)}`}
                  action={
                    canManage && plan.status !== 'COMPLETED' && (
                      <Button size="sm" onClick={() => setConfirmComplete(plan)}>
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
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              <Badge variant="neutral">{task.category}</Badge>
                              {task.assignedTo && (
                                <span className="text-[10px] text-slate-500">
                                  Owner: {task.assignedTo.firstName}
                                </span>
                              )}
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
            <Card className="overflow-hidden">
              <Pagination
                meta={plansMeta}
                loading={loading}
                label="onboarding plans"
                onPageChange={setPlansPage}
                onPageSizeChange={(sz) => { setPlansLimit(sz); setPlansPage(1); }}
              />
            </Card>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {templates.map((tpl) => (
            <Card key={tpl.id} className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">{tpl.name}</h3>
                  <Badge variant={tpl.type === 'ONBOARDING' ? 'info' : 'warning'}>{tpl.type}</Badge>
                </div>
                <div className="flex items-center gap-2">
                  {tpl.isDefault && <Badge variant="brand">Default</Badge>}
                  {canManage && tpl.deletedAt ? (
                    <button
                      type="button"
                      aria-label={`Restore ${tpl.name}`}
                      onClick={() => setDeleteTemplate({ ...tpl, action: 'restore' })}
                      className="text-emerald-600 hover:text-emerald-800 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  ) : canManage && !tpl.isDefault && (
                    <button
                      type="button"
                      aria-label={`Archive ${tpl.name}`}
                      onClick={() => setDeleteTemplate({ ...tpl, action: 'archive' })}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-500">{tpl.description}</p>
              <ul className="space-y-1.5 pt-2 border-t border-slate-100">
                {tpl.items.map((item) => (
                  <li key={item.id} className="text-xs text-slate-700 flex items-center justify-between gap-2">
                    <span>• {item.title}</span>
                    <Badge variant="neutral">{item.category}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      {/* Start Onboarding Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Start Onboarding Plan"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="start-onb-form">Create Plan</Button>
          </>
        }
      >
        <form id="start-onb-form" onSubmit={handleStartPlan} className="space-y-4">
          <Field label="Employee" required>
            <Select value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} required>
              <option value="">Select employee</option>
              {employees
                .filter((e) => !plans.some((p) => p.employeeId === e.id && ['NOT_STARTED', 'IN_PROGRESS'].includes(p.status)))
                .map((e) => (
                <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.status})</option>
              ))}
            </Select>
          </Field>
          <Field label="Template">
            <Select value={form.templateId} onChange={(e) => setForm({ ...form, templateId: e.target.value })}>
              <option value="">Default template</option>
              {templates.filter((t) => t.type === 'ONBOARDING').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Start Date" required>
            <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required />
          </Field>
          <Field label="Onboarding Buddy">
            <Select value={form.buddyId} onChange={(e) => setForm({ ...form, buddyId: e.target.value })}>
              <option value="">None</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
            </Select>
          </Field>
        </form>
      </Modal>

      {/* Template Builder Modal */}
      <Modal
        open={templateModal}
        onClose={() => setTemplateModal(false)}
        title="Create Checklist Template"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTemplateModal(false)}>Cancel</Button>
            <Button type="submit" form="tpl-form">Save Template</Button>
          </>
        }
      >
        <form id="tpl-form" onSubmit={handleCreateTemplate} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Template Name" required>
              <Input value={tplForm.name} onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })} required />
            </Field>
            <Field label="Type">
              <Select value={tplForm.type} onChange={(e) => setTplForm({ ...tplForm, type: e.target.value })}>
                <option value="ONBOARDING">Onboarding</option>
                <option value="OFFBOARDING">Offboarding</option>
              </Select>
            </Field>
          </div>
          <Field label="Description">
            <Textarea rows={2} value={tplForm.description} onChange={(e) => setTplForm({ ...tplForm, description: e.target.value })} />
          </Field>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-700 uppercase">Checklist Tasks</p>
              <Button size="xs" variant="subtle" onClick={addTplItem}>
                <Plus className="h-3.5 w-3.5" /> Add Task
              </Button>
            </div>
            {tplForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 rounded-lg">
                <Input
                  className="col-span-6"
                  placeholder="Task title"
                  value={item.title}
                  onChange={(e) => {
                    const items = [...tplForm.items];
                    items[idx] = { ...items[idx], title: e.target.value };
                    setTplForm({ ...tplForm, items });
                  }}
                  required
                />
                <Select
                  className="col-span-3"
                  value={item.category}
                  onChange={(e) => {
                    const items = [...tplForm.items];
                    items[idx] = { ...items[idx], category: e.target.value };
                    setTplForm({ ...tplForm, items });
                  }}
                >
                  {['HR', 'IT', 'FINANCE', 'MANAGER', 'EMPLOYEE', 'ADMIN'].map((c) => <option key={c} value={c}>{c}</option>)}
                </Select>
                <Input
                  type="number"
                  className="col-span-2"
                  placeholder="Day offset"
                  value={item.dueOffsetDays}
                  onChange={(e) => {
                    const items = [...tplForm.items];
                    items[idx] = { ...items[idx], dueOffsetDays: e.target.value };
                    setTplForm({ ...tplForm, items });
                  }}
                />
                <button
                  type="button"
                  disabled={tplForm.items.length === 1}
                  aria-label="Remove task row"
                  onClick={() => setTplForm({ ...tplForm, items: tplForm.items.filter((_, i) => i !== idx) })}
                  className="col-span-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer flex justify-center"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmComplete)}
        onClose={() => setConfirmComplete(null)}
        onConfirm={completePlan}
        title="Complete Onboarding & Activate?"
        message={
          confirmComplete
            ? `Mark onboarding complete for ${confirmComplete.employee.firstName} ${confirmComplete.employee.lastName} and promote them to ACTIVE status?`
            : ''
        }
        confirmLabel="Complete & Activate"
        variant="primary"
      />

      <ConfirmDialog
        open={Boolean(deleteTemplate)}
        onClose={() => setDeleteTemplate(null)}
        onConfirm={handleDeleteTemplate}
        title={deleteTemplate?.action === 'restore' ? 'Restore Template?' : 'Archive Template?'}
        message={
          deleteTemplate?.action === 'restore'
            ? `Restore checklist template "${deleteTemplate.name}"?`
            : deleteTemplate
              ? `Archive template "${deleteTemplate.name}"? Existing plans created from it will not be affected.`
              : ''
        }
        confirmLabel={deleteTemplate?.action === 'restore' ? 'Restore' : 'Archive'}
      />
    </div>
  );
}
