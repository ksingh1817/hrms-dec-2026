import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Power, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDateTime, humanize } from '../lib/format.js';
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
  Tabs,
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function AccessControlPage() {
  const { user: currentUser, hasPermission } = useAuth();
  const canManage = hasPermission('roles:manage');
  const canAudit = hasPermission('audit:read');
  const toast = useToast();

  const [tab, setTab] = useState('matrix');
  const [roles, setRoles] = useState([]);
  const [permGroups, setPermGroups] = useState({});
  const [users, setUsers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [draftPermIds, setDraftPermIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [roleModal, setRoleModal] = useState(false);
  const [roleForm, setRoleForm] = useState({ name: '', description: '' });
  const [toggleUserTarget, setToggleUserTarget] = useState(null);
  const [deleteRoleTarget, setDeleteRoleTarget] = useState(null);
  const [auditFilter, setAuditFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reqs = [api.get('/rbac/roles'), api.get('/rbac/permissions'), api.get('/rbac/users')];
      if (canAudit) reqs.push(api.get('/audit?limit=40'));
      const [rRes, pRes, uRes, aRes] = await Promise.all(reqs);
      const roleList = rRes.data || [];
      setRoles(roleList);
      setPermGroups(pRes.data?.grouped || {});
      setUsers(uRes.data || []);
      if (aRes) setLogs(aRes.data || []);

      setSelectedRoleId((prevId) => {
        const nextId = prevId || roleList[0]?.id || '';
        const activeRole = roleList.find((r) => r.id === nextId);
        if (activeRole) setDraftPermIds(new Set(activeRole.permissionIds));
        return nextId;
      });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [canAudit, toast]);

  useEffect(() => { load(); }, [load]);

  const selectRole = (role) => {
    setSelectedRoleId(role.id);
    setDraftPermIds(new Set(role.permissionIds));
  };

  const togglePerm = (id) => {
    if (!canManage) return;
    setDraftPermIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const savePermissions = async () => {
    setSaving(true);
    try {
      await api.put(`/rbac/roles/${selectedRoleId}/permissions`, {
        permissionIds: [...draftPermIds],
      });
      toast.success('Role permissions updated immediately');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const createRole = async () => {
    try {
      await api.post('/rbac/roles', { ...roleForm, permissionIds: [] });
      toast.success('Custom role created');
      setRoleModal(false);
      setRoleForm({ name: '', description: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const toggleUserRole = async (u, roleId) => {
    const cur = u.roles.map((r) => r.id);
    const next = cur.includes(roleId) ? cur.filter((id) => id !== roleId) : [...cur, roleId];
    if (next.length === 0) {
      toast.error('User must retain at least one role');
      return;
    }
    try {
      await api.put(`/rbac/users/${u.id}/roles`, { roleIds: next });
      toast.success(`Updated roles for ${u.email}`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleToggleUserStatus = async () => {
    if (!toggleUserTarget) return;
    try {
      await api.patch(`/rbac/users/${toggleUserTarget.id}/status`, {
        isActive: !toggleUserTarget.isActive,
      });
      toast.success(`${toggleUserTarget.email} ${toggleUserTarget.isActive ? 'deactivated' : 'activated'}`);
      setToggleUserTarget(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setToggleUserTarget(null);
    }
  };

  const handleDeleteRole = async () => {
    if (!deleteRoleTarget) return;
    try {
      await api.del(`/rbac/roles/${deleteRoleTarget.id}`);
      toast.success(`Deleted role "${deleteRoleTarget.name}"`);
      setDeleteRoleTarget(null);
      setSelectedRoleId('');
      await load();
    } catch (err) {
      toast.error(err.message);
      setDeleteRoleTarget(null);
    }
  };

  const selectedRole = roles.find((r) => r.id === selectedRoleId);

  return (
    <div className="space-y-5">
      <PageHeader
        title="RBAC Access Control & Audit Trail"
        subtitle="Manage dynamic roles, granular permission controls, user assignments, and system security logs."
        actions={
          canManage && (
            <Button onClick={() => setRoleModal(true)}>
              <Plus className="h-4 w-4" /> New Custom Role
            </Button>
          )
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'matrix', label: 'Role Permission Matrix', count: roles.length },
          { id: 'users', label: 'User Role Assignments', count: users.length },
          ...(canAudit ? [{ id: 'audit', label: 'Audit Logs', count: logs.length }] : []),
        ]}
      />

      {loading ? (
        <LoadingState />
      ) : tab === 'matrix' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 space-y-2.5">
            {roles.map((role) => (
              <button
                key={role.id}
                type="button"
                onClick={() => selectRole(role)}
                className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer ${
                  role.id === selectedRoleId
                    ? 'bg-teal-50/70 border-teal-600 ring-1 ring-teal-500/20'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-teal-700" />
                    {role.name}
                  </span>
                  {role.isSystem ? (
                    <Badge variant="neutral">System</Badge>
                  ) : (
                    canManage && role.userCount === 0 && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={`Delete ${role.name}`}
                        onClick={(e) => { e.stopPropagation(); setDeleteRoleTarget(role); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setDeleteRoleTarget(role); } }}
                        className="text-slate-400 hover:text-rose-600 p-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </span>
                    )
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">{role.description}</p>
                <p className="text-[11px] font-medium text-teal-800 mt-2">
                  {role.permissionIds.length} permissions · {role.userCount} user(s)
                </p>
              </button>
            ))}
          </div>

          <Card className="lg:col-span-8">
            <CardHeader
              title={selectedRole ? `${selectedRole.name} Permissions` : 'Permissions'}
              subtitle={`${draftPermIds.size} selected`}
              action={
                canManage && selectedRole && selectedRole.slug !== 'super-admin' && (
                  <Button size="sm" loading={saving} onClick={savePermissions}>
                    <Save className="h-3.5 w-3.5" /> Save Permissions
                  </Button>
                )
              }
            />
            <div className="p-5 space-y-5 max-h-[650px] overflow-y-auto">
              {Object.entries(permGroups).map(([moduleName, perms]) => (
                <div key={moduleName} className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    {humanize(moduleName)}
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {perms.map((p) => {
                      const checked = draftPermIds.has(p.id);
                      return (
                        <label
                          key={p.id}
                          className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition-colors ${
                            checked ? 'bg-teal-50/50 border-teal-300' : 'bg-white border-slate-200'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={!canManage || selectedRole?.slug === 'super-admin'}
                            checked={selectedRole?.slug === 'super-admin' ? true : checked}
                            onChange={() => togglePerm(p.id)}
                            className="mt-0.5 rounded border-slate-300 text-teal-700"
                          />
                          <div>
                            <p className="text-xs font-semibold text-slate-800">{p.name}</p>
                            <p className="text-[10px] font-mono text-slate-500">{p.code}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      ) : tab === 'users' ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">User</th>
                  <th className="px-4 py-3">Account</th>
                  <th className="px-4 py-3">Assigned Roles (click to toggle)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900">
                        {u.employee ? `${u.employee.firstName} ${u.employee.lastName}` : u.email}
                      </p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <Badge variant={u.isActive ? 'success' : 'danger'}>{u.isActive ? 'Active' : 'Disabled'}</Badge>
                        {canManage && u.id !== currentUser?.id && (
                          <button
                            type="button"
                            aria-label={u.isActive ? `Deactivate ${u.email}` : `Activate ${u.email}`}
                            title={u.isActive ? 'Disable account' : 'Enable account'}
                            onClick={() => setToggleUserTarget(u)}
                            className="text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            <Power className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {roles.map((role) => {
                          const assigned = u.roles.some((r) => r.id === role.id);
                          return (
                            <button
                              key={role.id}
                              type="button"
                              disabled={!canManage}
                              onClick={() => toggleUserRole(u, role.id)}
                              className={`px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer disabled:cursor-default ${
                                assigned
                                  ? 'bg-teal-700 text-white border-teal-700'
                                  : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              {role.name}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          <Input
            className="max-w-sm"
            placeholder="Filter logs by action, actor, or summary..."
            value={auditFilter}
            onChange={(e) => setAuditFilter(e.target.value)}
          />
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Timestamp</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs
                    .filter((log) => {
                      const q = auditFilter.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        String(log.action || '').toLowerCase().includes(q) ||
                        String(log.actorEmail || '').toLowerCase().includes(q) ||
                        String(log.summary || '').toLowerCase().includes(q)
                      );
                    })
                    .map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3 text-xs text-slate-500 whitespace-nowrap">{formatDateTime(log.createdAt)}</td>
                        <td className="px-4 py-3 text-xs font-medium text-slate-800">{log.actorEmail || 'system'}</td>
                        <td className="px-4 py-3"><Badge variant="neutral">{log.action}</Badge></td>
                        <td className="px-4 py-3 text-xs text-slate-700">{log.summary}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toggleUserTarget)}
        onClose={() => setToggleUserTarget(null)}
        onConfirm={handleToggleUserStatus}
        title={toggleUserTarget?.isActive ? 'Disable User Account?' : 'Enable User Account?'}
        message={
          toggleUserTarget
            ? toggleUserTarget.isActive
              ? `Disable ${toggleUserTarget.email} and revoke all active refresh sessions immediately?`
              : `Re-enable login access for ${toggleUserTarget.email}?`
            : ''
        }
        confirmLabel={toggleUserTarget?.isActive ? 'Disable Account' : 'Enable Account'}
        variant={toggleUserTarget?.isActive ? 'danger' : 'primary'}
      />

      <ConfirmDialog
        open={Boolean(deleteRoleTarget)}
        onClose={() => setDeleteRoleTarget(null)}
        onConfirm={handleDeleteRole}
        title="Delete Custom Role?"
        message={deleteRoleTarget ? `Permanently delete custom role "${deleteRoleTarget.name}"?` : ''}
        confirmLabel="Delete Role"
      />

      <Modal
        open={roleModal}
        onClose={() => setRoleModal(false)}
        title="Create Custom Role"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRoleModal(false)}>Cancel</Button>
            <Button onClick={createRole}>Create Role</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Role Name" required>
            <Input value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} placeholder="e.g. IT Support" />
          </Field>
          <Field label="Description">
            <Textarea value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
