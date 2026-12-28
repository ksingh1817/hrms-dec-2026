import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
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
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function OrganizationPage() {
  const { hasPermission } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('departments');
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [deptForm, setDeptForm] = useState({ name: '', code: '', description: '', headId: '' });
  const [desigForm, setDesigForm] = useState({ title: '', code: '', level: 2, description: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dRes, dgRes, eRes] = await Promise.all([
        api.get('/org/departments'),
        api.get('/org/designations'),
        api.get('/org/employees'),
      ]);
      setDepartments(dRes.data || []);
      setDesignations(dgRes.data || []);
      setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      if (tab === 'departments') {
        await api.post('/org/departments', { ...deptForm, headId: deptForm.headId || null });
        toast.success('Department created');
        setDeptForm({ name: '', code: '', description: '', headId: '' });
      } else {
        await api.post('/org/designations', { ...desigForm, level: Number(desigForm.level) });
        toast.success('Designation created');
        setDesigForm({ title: '', code: '', level: 2, description: '' });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDelete = async (kind, id) => {
    try {
      await api.del(`/org/${kind}/${id}`);
      toast.success('Deleted');
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Organization Structure"
        subtitle="Configure departments, reporting heads, and job designation hierarchy."
        actions={
          hasPermission('departments:manage') && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" />
              New {tab === 'departments' ? 'Department' : 'Designation'}
            </Button>
          )
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'departments', label: 'Departments', count: departments.length },
          { id: 'designations', label: 'Designations', count: designations.length },
        ]}
      />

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
                <span className="text-slate-500">
                  Head: <strong className="text-slate-700">{dept.head ? `${dept.head.firstName} ${dept.head.lastName}` : 'Unassigned'}</strong>
                </span>
                {hasPermission('departments:manage') && dept._count.employees === 0 && (
                  <button
                    type="button"
                    onClick={() => handleDelete('departments', dept.id)}
                    className="text-rose-600 hover:text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="overflow-hidden">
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
                    {hasPermission('departments:manage') && dg._count.employees === 0 && (
                      <Button variant="ghost" size="xs" onClick={() => handleDelete('designations', dg.id)}>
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
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={tab === 'departments' ? 'Create Department' : 'Create Designation'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSave}>Save</Button>
          </>
        }
      >
        {tab === 'departments' ? (
          <div className="space-y-4">
            <Field label="Department Name" required>
              <Input value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} />
            </Field>
            <Field label="Short Code" required>
              <Input value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} placeholder="ENG" />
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
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Title" required>
              <Input value={desigForm.title} onChange={(e) => setDesigForm({ ...desigForm, title: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Code" required>
                <Input value={desigForm.code} onChange={(e) => setDesigForm({ ...desigForm, code: e.target.value })} />
              </Field>
              <Field label="Grade Level (1-10)">
                <Input type="number" min="1" max="10" value={desigForm.level} onChange={(e) => setDesigForm({ ...desigForm, level: e.target.value })} />
              </Field>
            </div>
            <Field label="Description">
              <Textarea value={desigForm.description} onChange={(e) => setDesigForm({ ...desigForm, description: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
