import React, { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, humanize, statusBadgeVariant } from '../lib/format.js';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  PageHeader,
  useToast,
} from '../components/ui.jsx';

export function ProfilePage() {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [saving, setSaving] = useState(false);

  const emp = user?.employee;
  const fullName = emp ? `${emp.firstName} ${emp.lastName}` : user?.email;

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (form.newPassword !== form.confirm) {
      toast.error('New passwords do not match');
      return;
    }
    setSaving(true);
    try {
      await api.post('/auth/change-password', {
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      toast.success('Password updated successfully');
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader title="My Profile & Security" subtitle="Account details, assigned roles, permissions, and password management." />

      <Card className="p-6 flex flex-wrap items-center gap-5">
        <Avatar name={fullName} size="lg" />
        <div className="flex-1 min-w-0">
          <h2 className="text-xl font-display font-bold text-slate-900">{fullName}</h2>
          <p className="text-sm text-slate-500">{user?.email} {emp?.employeeCode ? `· ${emp.employeeCode}` : ''}</p>
          <div className="flex flex-wrap gap-2 mt-2">
            {user?.roles?.map((r) => <Badge key={r.id} variant="brand">{r.name}</Badge>)}
            {emp?.status && <Badge variant={statusBadgeVariant(emp.status)}>{humanize(emp.status)}</Badge>}
          </div>
        </div>
        {emp && (
          <div className="text-xs text-slate-600 space-y-1">
            <p><strong>Department:</strong> {emp.department?.name || '—'}</p>
            <p><strong>Title:</strong> {emp.designation?.title || '—'}</p>
            <p><strong>Joined:</strong> {formatDate(emp.joinDate)}</p>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader title="Change Password" subtitle="Revokes all other active JWT refresh sessions" />
          <form onSubmit={handlePasswordChange} className="p-5 space-y-4">
            <Field label="Current Password" required>
              <Input type="password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} required />
            </Field>
            <Field label="New Password" required hint="Minimum 8 characters">
              <Input type="password" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} required />
            </Field>
            <Field label="Confirm New Password" required>
              <Input type="password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} required />
            </Field>
            <Button type="submit" loading={saving}>
              <KeyRound className="h-4 w-4" /> Update Password
            </Button>
          </form>
        </Card>

        <Card>
          <CardHeader title="Effective Permissions" subtitle={`${user?.permissions?.length || 0} granted via RBAC`} />
          <div className="p-5 flex flex-wrap gap-1.5 max-h-72 overflow-y-auto">
            {(user?.permissions || []).map((code) => (
              <span key={code} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-mono text-slate-700">
                <ShieldCheck className="h-3 w-3 text-teal-700" />
                {code}
              </span>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
