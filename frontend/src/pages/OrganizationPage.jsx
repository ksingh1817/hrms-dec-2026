import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Building2, Pencil, Plus, RotateCcw } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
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

export function OrganizationPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('departments:manage');
  const toast = useToast();
  const [tab, setTab] = useState('departments');
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null); // null = create, obj = edit
  const [deleteTarget, setDeleteTarget] = useState(null); // { kind, id, name }
  const [saving, setSaving] = useState(false);
  const [deptForm, setDeptForm] = useState({ name: '', code: '', description: '', headId: '' });
  const [desigForm, setDesigForm] = useState({ title: '', code: '', level: 2, description: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = showArchived ? '?archived=true' : '';
      const [dRes, dgRes, eRes] = await Promise.all([
        api.get(`/org/departments${q}`),
        api.get(`/org/designations${q}`),
        api.get('/org/employees?limit=200'),
      ]);
      setDepartments(dRes.data || []);
      setDesignations(dgRes.data || []);
      setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [showArchived, toast]);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => {
    setEditing(null);
    setDeptForm({ name: '', code: '', description: '', headId: '' });
    setDesigForm({ title: '', code: '', level: 2, description: '' });
    setModalOpen(true);
  };

  const openEditDept = (dept) => {
    setTab('departments');
    setEditing(dept);
    setDeptForm({
      name: dept.name,
      code: dept.code,
      description: dept.description || '',
      headId: dept.headId || '',
    });
    setModalOpen(true);
  };

  const openEditDesig = (dg) => {
    setTab('designations');
    setEditing(dg);
    setDesigForm({
      title: dg.title,
      code: dg.code,
      level: dg.level,
      description: dg.description || '',
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (tab === 'departments') {
        const payload = { ...deptForm, headId: deptForm.headId || null };
        if (editing) {
          await api.patch(`/org/departments/${editing.id}`, payload);
          toast.success('Department updated');
        } else {
          await api.post('/org/departments', payload);
          toast.success('Department created');
        }
      } else {
        const payload = { ...desigForm, level: Number(desigForm.level) };
        if (editing) {
          await api.patch(`/org/designations/${editing.id}`, payload);
          toast.success('Designation updated');
        } else {
          await api.post('/org/designations', payload);
          toast.success('Designation created');
        }
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.action === 'restore') {
        await api.post(`/org/${deleteTarget.kind}/${deleteTarget.id}/restore`);
        toast.success(`Restored ${deleteTarget.name}`);
      } else {
        await api.del(`/org/${deleteTarget.kind}/${deleteTarget.id}`);
        toast.success(`Archived ${deleteTarget.name}`);
      }
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Organization Structure"
        subtitle="Configure departments, reporting heads, and job designation hierarchy."
        actions={
          canManage && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              New {tab === 'departments' ? 'Department' : 'Designation'}
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'departments', label: 'Departments', count: departments.length },
            { id: 'designations', label: 'Designations', count: designations.length },
          ]}
        />
        {canManage && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            Show Archived
          </label>
        )}
      </div>

      {loading ? (
        <LoadingState />
      ) : tab === 'departments' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {departments.map((dept) => (
            <Card key={dept.id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="h-9 w-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
                      <Building2 className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">{dept.name}</h3>
                      <span className="text-[11px] font-mono text-slate-500">{dept.code}</span>
                    </div>
                  </div>
                  <Badge variant="neutral">{dept._count.employees} staff</Badge>
                </div>
                {dept.description && (
                  <p className="text-xs text-slate-500 mt-3 leading-relaxed">{dept.description}</p>
                )}
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                <span className="text-slate-500 truncate">
                  Head: <strong className="text-slate-700">{dept.head ? `${dept.head.firstName} ${dept.head.lastName}` : 'Unassigned'}</strong>
                </span>
                {canManage && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit ${dept.name}`}
                      onClick={() => openEditDept(dept)}
                      className="text-slate-400 hover:text-teal-700 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {dept.deletedAt ? (
                      <button
                        type="button"
                        aria-label={`Restore ${dept.name}`}
                        onClick={() => setDeleteTarget({ kind: 'departments', id: dept.id, name: dept.name, action: 'restore' })}
                        className="text-emerald-600 hover:text-emerald-800 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    ) : dept._count.employees === 0 && (
                      <button
                        type="button"
                        aria-label={`Archive ${dept.name}`}
                        onClick={() => setDeleteTarget({ kind: 'departments', id: dept.id, name: dept.name, action: 'archive' })}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Title</th>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Level</th>
                  <th className="px-4 py-3">Employees</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {designations.map((dg) => (
                  <tr key={dg.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 font-medium text-slate-900">{dg.title}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{dg.code}</td>
                    <td className="px-4 py-3"><Badge variant="brand">L{dg.level}</Badge></td>
                    <td className="px-4 py-3 text-xs text-slate-600">{dg._count.employees}</td>
                    <td className="px-4 py-3 text-right">
                      {canManage && (
                        <div className="inline-flex items-center gap-1">
                          <Button variant="ghost" size="xs" aria-label={`Edit ${dg.title}`} onClick={() => openEditDesig(dg)}>
                            <Pencil className="h-3.5 w-3.5 text-slate-600" />
                          </Button>
                          {dg.deletedAt ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              aria-label={`Restore ${dg.title}`}
                              onClick={() => setDeleteTarget({ kind: 'designations', id: dg.id, name: dg.title, action: 'restore' })}
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-emerald-700" />
                            </Button>
                          ) : dg._count.employees === 0 && (
                            <Button
                              variant="ghost"
                              size="xs"
                              aria-label={`Archive ${dg.title}`}
                              onClick={() => setDeleteTarget({ kind: 'designations', id: dg.id, name: dg.title, action: 'archive' })}
                            >
                              <Archive className="h-3.5 w-3.5 text-rose-600" />
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={`${editing ? 'Edit' : 'Create'} ${tab === 'departments' ? 'Department' : 'Designation'}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" form="org-form" loading={saving}>Save</Button>
          </>
        }
      >
        <form id="org-form" onSubmit={handleSave} className="space-y-4">
          {tab === 'departments' ? (
            <>
              <Field label="Department Name" required>
                <Input value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} required />
              </Field>
              <Field label="Short Code" required>
                <Input value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} placeholder="ENG" required />
              </Field>
              <Field label="Department Head">
                <Select value={deptForm.headId} onChange={(e) => setDeptForm({ ...deptForm, headId: e.target.value })}>
                  <option value="">None</option>
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
                </Select>
              </Field>
              <Field label="Description">
                <Textarea value={deptForm.description} onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Title" required>
                <Input value={desigForm.title} onChange={(e) => setDesigForm({ ...desigForm, title: e.target.value })} required />
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Code" required>
                  <Input value={desigForm.code} onChange={(e) => setDesigForm({ ...desigForm, code: e.target.value })} required />
                </Field>
                <Field label="Grade Level (1-10)">
                  <Input type="number" min="1" max="10" value={desigForm.level} onChange={(e) => setDesigForm({ ...desigForm, level: e.target.value })} required />
                </Field>
              </div>
              <Field label="Description">
                <Textarea value={desigForm.description} onChange={(e) => setDesigForm({ ...desigForm, description: e.target.value })} />
              </Field>
            </>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={deleteTarget?.action === 'restore' ? 'Confirm Restore' : 'Confirm Archive'}
        message={
          deleteTarget?.action === 'restore'
            ? `Restore "${deleteTarget.name}"?`
            : deleteTarget
              ? `Archive "${deleteTarget.name}"? You can restore it later from Show Archived.`
              : ''
        }
        confirmLabel={deleteTarget?.action === 'restore' ? 'Restore' : 'Archive'}
      />
    </div>
  );
}
