import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Eye, History, Pencil, Plus, RotateCcw, Search, UserCheck, Users } from 'lucide-react';
import { api, downloadAuthenticatedFile } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, formatWeekendLabel, humanize, statusBadgeVariant } from '../lib/format.js';
import { Pagination } from '../components/Pagination.jsx';
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  useToast,
} from '../components/ui.jsx';

export function EmployeesPage() {
  const { hasPermission } = useAuth();
  const toast = useToast();
  const canManage = hasPermission('employees:manage');
  const [employees, setEmployees] = useState([]);
  const [meta, setMeta] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [showArchived, setShowArchived] = useState(false);
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [shifts, setShifts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [editEmp, setEditEmp] = useState(null);
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', phone: '', departmentId: '', designationId: '', managerId: '', workLocation: '', employmentType: 'FULL_TIME', status: 'ACTIVE' });
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [rehireEmp, setRehireEmp] = useState(null);
  const [rehireForm, setRehireForm] = useState({ joinDate: new Date().toISOString().slice(0, 10), employmentType: 'FULL_TIME', status: 'PREBOARDING', createOnboardingPlan: true, overrideEligibility: false, notes: '' });
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    joinDate: new Date().toISOString().slice(0, 10),
    employmentType: 'FULL_TIME',
    status: 'PREBOARDING',
    departmentId: '',
    designationId: '',
    managerId: '',
    shiftId: '',
    baseSalary: '',
    workLocation: 'Hybrid',
    createLogin: true,
    password: 'Password@123',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('limit', String(pageSize));
      if (showArchived) qs.set('archived', 'true');
      if (search) qs.set('search', search);
      if (deptFilter) qs.set('departmentId', deptFilter);
      if (statusFilter) qs.set('status', statusFilter);

      const [empRes, deptRes, desigRes, shiftRes] = await Promise.all([
        api.get(`/org/employees?${qs.toString()}`),
        api.get('/org/departments'),
        api.get('/org/designations'),
        api.get('/shifts'),
      ]);
      setEmployees(empRes.data || []);
      setMeta(empRes.meta || null);
      setDepartments(deptRes.data || []);
      setDesignations(desigRes.data || []);
      setShifts(shiftRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, showArchived, search, deptFilter, statusFilter, toast]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const openDetail = async (emp) => {
    setSelected(emp);
    setDetail(null);
    try {
      const res = await api.get(`/org/employees/${emp.id}`);
      setDetail(res.data);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openEdit = (emp) => {
    setEditEmp(emp);
    setEditForm({
      firstName: emp.firstName,
      lastName: emp.lastName,
      phone: emp.phone || '',
      departmentId: emp.departmentId || '',
      designationId: emp.designationId || '',
      managerId: emp.managerId || '',
      workLocation: emp.workLocation || '',
      employmentType: emp.employmentType || 'FULL_TIME',
      status: emp.status,
    });
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.patch(`/org/employees/${editEmp.id}`, {
        ...editForm,
        departmentId: editForm.departmentId || null,
        designationId: editForm.designationId || null,
        managerId: editForm.managerId || null,
      });
      toast.success('Employee updated');
      setEditEmp(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveOrRestore = async () => {
    if (!archiveTarget) return;
    try {
      if (archiveTarget.action === 'restore') {
        await api.post(`/org/employees/${archiveTarget.emp.id}/restore`);
        toast.success(`Restored ${archiveTarget.emp.firstName} ${archiveTarget.emp.lastName}`);
      } else {
        await api.del(`/org/employees/${archiveTarget.emp.id}`);
        toast.success(`Archived ${archiveTarget.emp.firstName} ${archiveTarget.emp.lastName}`);
      }
      setArchiveTarget(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setArchiveTarget(null);
    }
  };

  const handleRehire = async (e) => {
    e.preventDefault();
    if (!rehireEmp) return;
    setSaving(true);
    try {
      await api.post(`/org/employees/${rehireEmp.id}/rehire`, rehireForm);
      toast.success(`${rehireEmp.firstName} ${rehireEmp.lastName} rehired into a new employment cycle`);
      setRehireEmp(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/org/employees', {
        ...form,
        departmentId: form.departmentId || null,
        designationId: form.designationId || null,
        managerId: form.managerId || null,
        shiftId: form.shiftId || null,
        baseSalary: form.baseSalary ? Number(form.baseSalary) : undefined,
      });
      toast.success('Employee created with login, shift & annual leave quotas');
      setAddOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Employee Directory"
        subtitle="Manage people records, lifecycle statuses, assigned shifts, and reporting lines."
        actions={
          hasPermission('employees:manage') && (
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Employee
            </Button>
          )
        }
      />

      <Card className="p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder="Search name, email, or employee code..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <div className="md:col-span-3">
            <Select value={deptFilter} onChange={(e) => { setDeptFilter(e.target.value); setPage(1); }}>
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </Select>
          </div>
          <div className="md:col-span-2">
            <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
              <option value="">All Statuses</option>
              {['PREBOARDING', 'ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD', 'EXITED', 'TERMINATED'].map((s) => (
                <option key={s} value={s}>{humanize(s)}</option>
              ))}
            </Select>
          </div>
          <div className="md:col-span-2 flex items-center justify-end gap-3 text-xs">
            {canManage && (
              <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => { setShowArchived(e.target.checked); setPage(1); }}
                  className="rounded border-slate-300 text-teal-700"
                />
                Archived
              </label>
            )}
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : employees.length === 0 ? (
          <EmptyState icon={Users} title="No employees found" description="Adjust your filters or add your first employee." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="px-5 py-3">Employee</th>
                  <th className="px-4 py-3">Department / Title</th>
                  <th className="px-4 py-3">Shift & Weekend</th>
                  <th className="px-4 py-3">Roles</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Joined</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <Avatar name={`${emp.firstName} ${emp.lastName}`} />
                        <div>
                          <p className="font-medium text-slate-900">
                            {emp.firstName} {emp.lastName}
                          </p>
                          <p className="text-xs text-slate-500">
                            {emp.employeeCode} · {emp.email}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="text-slate-800">{emp.designation?.title || '—'}</p>
                      <p className="text-xs text-slate-500">{emp.department?.name || 'Unassigned'}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      {emp.currentShift ? (
                        <div>
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: emp.currentShift.color }}
                            />
                            {emp.currentShift.name}
                          </span>
                          <p className="text-[11px] text-slate-500">
                            {emp.currentShift.startTime}–{emp.currentShift.endTime}
                            {emp.customWeekendDays?.length > 0 && (
                              <span className="ml-1.5 text-amber-700 font-medium">
                                · Off: {formatWeekendLabel(emp.customWeekendDays)}
                              </span>
                            )}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Default</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1">
                        {emp.roles?.length ? (
                          emp.roles.map((r) => (
                            <Badge key={r.id} variant="brand">{r.name}</Badge>
                          ))
                        ) : (
                          <span className="text-xs text-slate-400">No login</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant={statusBadgeVariant(emp.status)}>{humanize(emp.status)}</Badge>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600">{formatDate(emp.joinDate)}</td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        {canManage && !emp.deletedAt && ['EXITED', 'TERMINATED'].includes(emp.status) && (
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-label={`Rehire ${emp.firstName}`}
                            onClick={() => {
                              setRehireEmp(emp);
                              setRehireForm({
                                joinDate: new Date().toISOString().slice(0, 10),
                                employmentType: emp.employmentType || 'FULL_TIME',
                                status: 'PREBOARDING',
                                createOnboardingPlan: true,
                                overrideEligibility: false,
                                notes: '',
                              });
                            }}
                          >
                            <UserCheck className="h-3.5 w-3.5 text-teal-700" /> Rehire
                          </Button>
                        )}
                        {canManage && !emp.deletedAt && (
                          <Button variant="ghost" size="xs" aria-label={`Edit ${emp.firstName}`} onClick={() => openEdit(emp)}>
                            <Pencil className="h-3.5 w-3.5 text-slate-600" />
                          </Button>
                        )}
                        {canManage && (
                          emp.deletedAt ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              aria-label={`Restore ${emp.firstName}`}
                              onClick={() => setArchiveTarget({ emp, action: 'restore' })}
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-emerald-700" /> Restore
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="xs"
                              aria-label={`Archive ${emp.firstName}`}
                              onClick={() => setArchiveTarget({ emp, action: 'archive' })}
                            >
                              <Archive className="h-3.5 w-3.5 text-slate-500" />
                            </Button>
                          )
                        )}
                        <Button variant="ghost" size="xs" onClick={() => openDetail(emp)}>
                          <Eye className="h-3.5 w-3.5" /> Profile
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              meta={meta}
              loading={loading}
              label="employees"
              onPageChange={setPage}
              onPageSizeChange={(sz) => { setPageSize(sz); setPage(1); }}
            />
          </div>
        )}
      </Card>

      {/* Add Employee Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add New Employee"
        subtitle="Automatically assigns default shift, leave quotas, and optional login account."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit" form="add-emp-form" loading={saving}>Create Employee</Button>
          </>
        }
      >
        <form id="add-emp-form" onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="First Name" required>
            <Input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required />
          </Field>
          <Field label="Last Name" required>
            <Input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required />
          </Field>
          <Field label="Work Email" required>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </Field>
          <Field label="Phone">
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="Join Date" required>
            <Input type="date" value={form.joinDate} onChange={(e) => setForm({ ...form, joinDate: e.target.value })} required />
          </Field>
          <Field label="Lifecycle Status">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="PREBOARDING">Preboarding</option>
              <option value="ACTIVE">Active</option>
            </Select>
          </Field>
          <Field label="Department">
            <Select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}>
              <option value="">Select department</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Designation">
            <Select value={form.designationId} onChange={(e) => setForm({ ...form, designationId: e.target.value })}>
              <option value="">Select designation</option>
              {designations.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </Select>
          </Field>
          <Field label="Reporting Manager">
            <Select value={form.managerId} onChange={(e) => setForm({ ...form, managerId: e.target.value })}>
              <option value="">None</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
            </Select>
          </Field>
          <Field label="Assigned Shift">
            <Select value={form.shiftId} onChange={(e) => setForm({ ...form, shiftId: e.target.value })}>
              <option value="">Default Shift</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>)}
            </Select>
          </Field>
          <Field label="Monthly Base Salary (USD)">
            <Input type="number" min="0" value={form.baseSalary} onChange={(e) => setForm({ ...form, baseSalary: e.target.value })} placeholder="5500" />
          </Field>
          <Field label="Work Location">
            <Input value={form.workLocation} onChange={(e) => setForm({ ...form, workLocation: e.target.value })} />
          </Field>
          <div className="sm:col-span-2 flex items-center gap-3 pt-2 border-t border-slate-100">
            <input
              id="createLogin"
              type="checkbox"
              checked={form.createLogin}
              onChange={(e) => setForm({ ...form, createLogin: e.target.checked })}
              className="rounded border-slate-300 text-teal-700"
            />
            <label htmlFor="createLogin" className="text-xs font-medium text-slate-700">
              Create JWT login account (default Employee role & password: {form.password})
            </label>
          </div>
        </form>
      </Modal>

      {/* Edit Employee Modal */}
      <Modal
        open={Boolean(editEmp)}
        onClose={() => setEditEmp(null)}
        title={editEmp ? `Edit · ${editEmp.firstName} ${editEmp.lastName}` : ''}
        subtitle={editEmp ? `${editEmp.employeeCode} · ${editEmp.email}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditEmp(null)}>Cancel</Button>
            <Button type="submit" form="edit-emp-form" loading={saving}>Save Changes</Button>
          </>
        }
      >
        <form id="edit-emp-form" onSubmit={handleUpdate} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="First Name" required>
            <Input value={editForm.firstName} onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })} required />
          </Field>
          <Field label="Last Name" required>
            <Input value={editForm.lastName} onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })} required />
          </Field>
          <Field label="Phone">
            <Input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
          </Field>
          <Field label="Work Location">
            <Input value={editForm.workLocation} onChange={(e) => setEditForm({ ...editForm, workLocation: e.target.value })} />
          </Field>
          <Field label="Department">
            <Select value={editForm.departmentId} onChange={(e) => setEditForm({ ...editForm, departmentId: e.target.value })}>
              <option value="">Unassigned</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Designation">
            <Select value={editForm.designationId} onChange={(e) => setEditForm({ ...editForm, designationId: e.target.value })}>
              <option value="">Unassigned</option>
              {designations.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </Select>
          </Field>
          <Field label="Reporting Manager">
            <Select value={editForm.managerId} onChange={(e) => setEditForm({ ...editForm, managerId: e.target.value })}>
              <option value="">None</option>
              {employees.filter((e) => e.id !== editEmp?.id).map((e) => (
                <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>
              ))}
            </Select>
          </Field>
          <Field label="Status" hint="Use Offboarding to exit/terminate">
            <Select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}>
              {['PREBOARDING', 'ACTIVE', 'ON_LEAVE', 'NOTICE_PERIOD'].map((s) => (
                <option key={s} value={s}>{humanize(s)}</option>
              ))}
            </Select>
          </Field>
        </form>
      </Modal>

      {/* Profile Detail Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.firstName} ${selected.lastName}` : ''}
        subtitle={selected ? `${selected.employeeCode} · ${selected.email}` : ''}
        size="lg"
      >
        {!detail ? (
          <LoadingState label="Loading employee profile..." />
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl">
              <div>
                <p className="text-[11px] text-slate-500 uppercase">Status</p>
                <Badge variant={statusBadgeVariant(detail.status)} className="mt-1">{humanize(detail.status)}</Badge>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 uppercase">Department</p>
                <p className="text-sm font-medium mt-1">{detail.department?.name || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 uppercase">Manager</p>
                <p className="text-sm font-medium mt-1">
                  {detail.manager ? `${detail.manager.firstName} ${detail.manager.lastName}` : '—'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 uppercase">Join Date</p>
                <p className="text-sm font-medium mt-1">{formatDate(detail.joinDate)}</p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Leave Quotas & Balances ({new Date().getUTCFullYear()})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {detail.leaveQuotas?.map((q) => {
                  const entitled = q.allocatedDays + q.carriedForwardDays + q.adjustmentDays;
                  const avail = entitled - q.usedDays - q.pendingDays;
                  return (
                    <div key={q.id} className="border border-slate-200 rounded-lg p-3 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-semibold text-slate-800">{q.leaveType.name}</p>
                        <p className="text-[11px] text-slate-500">
                          Entitled {entitled}d · Used {q.usedDays}d · Pending {q.pendingDays}d
                        </p>
                      </div>
                      {q.overdrawnDays > 0 && q.leaveType.isPaid ? (
                        <Badge variant="danger">{q.overdrawnDays}d overdrawn</Badge>
                      ) : (
                        <Badge variant="neutral">{avail}d left</Badge>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {detail.onboardingPlan && (
              <div className="border border-sky-200 bg-sky-50/50 rounded-xl p-4">
                <p className="text-xs font-semibold text-sky-900">
                  Onboarding Plan · {humanize(detail.onboardingPlan.status)}
                </p>
                <p className="text-xs text-sky-700 mt-0.5">
                  {detail.onboardingPlan.tasks.filter((t) => t.status === 'COMPLETED').length} / {detail.onboardingPlan.tasks.length} tasks completed
                </p>
              </div>
            )}

            {detail.offboardingCase && (
              <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-4">
                <p className="text-xs font-semibold text-amber-900">
                  Offboarding Case · {humanize(detail.offboardingCase.status)}
                </p>
                <p className="text-xs text-amber-700 mt-0.5">
                  Last Working Day: {formatDate(detail.offboardingCase.lastWorkingDate)} · Overdrawn Deduction: {detail.offboardingCase.overdrawnLeaveDeductionDays}d
                </p>
              </div>
            )}

            {detail.employmentCycles?.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2 flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5" /> Employment Cycles ({detail.employmentCycles.length})
                </h4>
                <div className="space-y-2">
                  {detail.employmentCycles.map((cycle) => (
                    <div key={cycle.id} className="border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-semibold text-slate-800">
                          Cycle #{cycle.cycleNumber} · {humanize(cycle.employmentType)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatDate(cycle.joinDate)} → {cycle.exitDate ? formatDate(cycle.exitDate) : 'Present'}
                          {cycle.onboardingPlans?.length > 0 && ` · ${cycle.onboardingPlans.length} onboarding`}
                          {cycle.offboardingCases?.length > 0 && ` · ${cycle.offboardingCases.length} offboarding`}
                        </p>
                      </div>
                      <Badge variant={statusBadgeVariant(cycle.status)}>{humanize(cycle.status)}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Generate Official HR Letters (PDF)
              </h4>
              <div className="flex flex-wrap gap-2">
                {[
                  { type: 'EMPLOYMENT_VERIFICATION', label: 'Verification Letter' },
                  { type: 'SALARY_CERTIFICATE', label: 'Salary Certificate' },
                  ...(canManage ? [
                    { type: 'OFFER_LETTER', label: 'Offer Letter' },
                    { type: 'EXPERIENCE_LETTER', label: 'Experience Letter' },
                    { type: 'ONBOARDING_SUMMARY', label: 'Onboarding Summary' },
                  ] : []),
                ].map((doc) => (
                  <Button
                    key={doc.type}
                    size="xs"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        const res = await downloadAuthenticatedFile('/documents/generate', `${doc.type}.pdf`, {
                          method: 'POST',
                          body: { type: doc.type, employeeId: detail.id, storeInCloud: true },
                        });
                        toast.success(`Generated ${res.filename}`);
                      } catch (err) {
                        toast.error(err.message);
                      }
                    }}
                  >
                    {doc.label}
                  </Button>
                ))}
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                Assigned Assets ({detail.assetAllocations?.length || 0})
              </h4>
              {detail.assetAllocations?.length ? (
                <div className="space-y-2">
                  {detail.assetAllocations.map((al) => (
                    <div key={al.id} className="border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-semibold text-slate-800">{al.asset.name}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {al.asset.assetTag} · {al.asset.category?.name} · Allocated {formatDate(al.allocatedAt)}
                        </p>
                      </div>
                      <Badge variant={statusBadgeVariant(al.status)}>{humanize(al.status)}</Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400">No company assets allocated.</p>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(rehireEmp)}
        onClose={() => setRehireEmp(null)}
        title={rehireEmp ? `Rehire · ${rehireEmp.firstName} ${rehireEmp.lastName}` : ''}
        subtitle="Starts a new Employment Cycle while preserving previous onboarding, offboarding, and payroll history."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRehireEmp(null)}>Cancel</Button>
            <Button type="submit" form="rehire-emp-form" loading={saving}>Confirm Rehire</Button>
          </>
        }
      >
        <form id="rehire-emp-form" onSubmit={handleRehire} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="New Join Date" required>
              <Input type="date" value={rehireForm.joinDate} onChange={(e) => setRehireForm({ ...rehireForm, joinDate: e.target.value })} required />
            </Field>
            <Field label="Employment Type">
              <Select value={rehireForm.employmentType} onChange={(e) => setRehireForm({ ...rehireForm, employmentType: e.target.value })}>
                {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'].map((t) => (
                  <option key={t} value={t}>{humanize(t)}</option>
                ))}
              </Select>
            </Field>
            <Field label="Initial Status">
              <Select value={rehireForm.status} onChange={(e) => setRehireForm({ ...rehireForm, status: e.target.value })}>
                <option value="PREBOARDING">Preboarding</option>
                <option value="ACTIVE">Active</option>
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={rehireForm.createOnboardingPlan}
              onChange={(e) => setRehireForm({ ...rehireForm, createOnboardingPlan: e.target.checked })}
            />
            Start a new onboarding checklist plan for this cycle
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-amber-800">
            <input
              type="checkbox"
              checked={rehireForm.overrideEligibility}
              onChange={(e) => setRehireForm({ ...rehireForm, overrideEligibility: e.target.checked })}
            />
            Override rehire-ineligible flag (if previously marked ineligible)
          </label>
          <Field label="Notes">
            <Input value={rehireForm.notes} onChange={(e) => setRehireForm({ ...rehireForm, notes: e.target.value })} placeholder="Returning to Engineering team..." />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleArchiveOrRestore}
        title={archiveTarget?.action === 'restore' ? 'Restore Employee' : 'Archive Employee'}
        message={
          archiveTarget?.action === 'restore'
            ? `Restore "${archiveTarget.emp.firstName} ${archiveTarget.emp.lastName}" back into the active directory?`
            : `Archive "${archiveTarget?.emp.firstName} ${archiveTarget?.emp.lastName}"? Login access will be revoked, while historical payroll and lifecycle records remain preserved.`
        }
        confirmLabel={archiveTarget?.action === 'restore' ? 'Restore' : 'Archive'}
      />
    </div>
  );
}
