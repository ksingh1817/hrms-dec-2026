import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Check, CheckCircle2, Clock3, Plus, ShieldCheck, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, formatDuration, getCurrentPeriod, humanize, statusBadgeVariant } from '../lib/format.js';
import { Pagination } from '../components/Pagination.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  ReasonDialog,
  Select,
  StatCard,
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function OvertimePage() {
  const { user, hasPermission } = useAuth();
  const canReadAll = hasPermission('attendance:read_all') || hasPermission('attendance:read_team') || hasPermission('payroll:read_all');
  const canReview = hasPermission('attendance:manage') || hasPermission('leaves:approve');
  const canHrReview = hasPermission('payroll:manage') || hasPermission('policies:manage');
  const toast = useToast();
  const cur = getCurrentPeriod();

  const [scope, setScope] = useState(canReadAll ? 'all' : 'me');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [requests, setRequests] = useState([]);
  const [summary, setSummary] = useState({ pendingMinutes: 0, approvedMinutes: 0, rejectedMinutes: 0 });
  const [meta, setMeta] = useState(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [loading, setLoading] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ date: cur.isoDate, overtimeMinutes: 60, category: '', reason: '' });
  const [reviewDialog, setReviewDialog] = useState(null); // { ot, mode: 'review'|'hr-review', action: 'APPROVE'|'REJECT', isExceptionOverride?: boolean }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ scope, page: String(page), limit: String(limit) });
      if (statusFilter) qs.set('status', statusFilter);
      if (categoryFilter) qs.set('category', categoryFilter);
      const res = await api.get(`/overtime/requests?${qs.toString()}`);
      setRequests(res.data || []);
      setSummary(res.summary || { pendingMinutes: 0, approvedMinutes: 0, rejectedMinutes: 0 });
      setMeta(res.meta || null);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [scope, statusFilter, categoryFilter, page, limit, toast]);

  useEffect(() => { load(); }, [load]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/overtime/requests', {
        date: form.date,
        overtimeMinutes: Number(form.overtimeMinutes),
        category: form.category || undefined,
        reason: form.reason,
      });
      toast.success('Overtime request submitted for approval');
      setAddOpen(false);
      setForm({ date: cur.isoDate, overtimeMinutes: 60, category: '', reason: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleReviewConfirm = async (comment) => {
    if (!reviewDialog) return;
    const { ot, mode, action, isExceptionOverride } = reviewDialog;
    try {
      const endpoint = mode === 'hr-review' ? `/overtime/requests/${ot.id}/hr-review` : `/overtime/requests/${ot.id}/review`;
      await api.post(endpoint, {
        action,
        comment: comment || null,
        ...(mode === 'hr-review' ? { isExceptionOverride: Boolean(isExceptionOverride) } : {}),
      });
      toast.success(`Overtime ${ot.requestNumber} ${action === 'APPROVE' ? 'approved' : 'rejected'}`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCancel = async (ot) => {
    try {
      await api.post(`/overtime/requests/${ot.id}/cancel`);
      toast.success(`Cancelled ${ot.requestNumber}`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Overtime Approvals"
        subtitle="Only APPROVED overtime enters payable payroll. Weekend and holiday overtime uses your configured policy multiplier."
        actions={
          user?.employeeId && (
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" /> Submit Overtime
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Pending Review"
          value={formatDuration(summary.pendingMinutes)}
          sub="Excluded from payroll until approved"
          icon={Clock3}
          tone="amber"
          alert={summary.pendingMinutes > 0}
        />
        <StatCard
          label="Approved Payable"
          value={formatDuration(summary.approvedMinutes)}
          sub="Eligible for next payroll run"
          icon={CheckCircle2}
          tone="emerald"
        />
        <StatCard
          label="Rejected"
          value={formatDuration(summary.rejectedMinutes)}
          sub="Will not enter payroll"
          icon={Ban}
          tone="slate"
        />
      </div>

      <Card className="p-4 flex flex-wrap items-center gap-3">
        {canReadAll && (
          <Select className="w-40" value={scope} onChange={(e) => { setScope(e.target.value); setPage(1); }}>
            <option value="all">Team / All</option>
            <option value="me">My Overtime</option>
          </Select>
        )}
        <Select className="w-44" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All Statuses</option>
          {['PENDING', 'MANAGER_APPROVED', 'APPROVED', 'REJECTED', 'CANCELLED'].map((s) => (
            <option key={s} value={s}>{humanize(s)}</option>
          ))}
        </Select>
        <Select className="w-40" value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }}>
          <option value="">All Categories</option>
          {['REGULAR', 'WEEKEND', 'HOLIDAY'].map((c) => (
            <option key={c} value={c}>{humanize(c)}</option>
          ))}
        </Select>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <LoadingState />
        ) : requests.length === 0 ? (
          <EmptyState icon={Clock3} title="No overtime requests found" description="Overtime is auto-detected on clock-out or submitted manually here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Request</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Date / Category</th>
                  <th className="px-4 py-3">Duration / Rate</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requests.map((ot) => {
                  const isOwner = ot.employeeId === user?.employeeId;
                  return (
                    <tr key={ot.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3">
                        <p className="text-xs font-mono font-semibold text-slate-700">{ot.requestNumber}</p>
                        <p className="text-[11px] text-slate-500 max-w-[200px] truncate">{ot.reason || 'Auto-detected'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{ot.employee.firstName} {ot.employee.lastName}</p>
                        <p className="text-[11px] text-slate-500">{ot.employee.department?.name || '—'}</p>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-medium text-slate-800">{formatDate(ot.date)}</p>
                        <Badge variant={ot.category === 'REGULAR' ? 'neutral' : 'info'}>{humanize(ot.category)}</Badge>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="font-semibold text-slate-900">{formatDuration(ot.approvedMinutes || ot.overtimeMinutes)}</p>
                        <p className="text-slate-500">{ot.rateMultiplier}× rate</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant={statusBadgeVariant(ot.status)}>{humanize(ot.status)}</Badge>
                          {ot.isExceptionOverride && <Badge variant="warning">Exception</Badge>}
                          {ot.requiresHrApproval && ot.status === 'PENDING' && <Badge variant="neutral">2-level</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canReview && ot.status === 'PENDING' && !isOwner && (
                            <>
                              <Button size="xs" variant="subtle" onClick={() => setReviewDialog({ ot, mode: 'review', action: 'APPROVE' })}>
                                <Check className="h-3.5 w-3.5" /> Approve
                              </Button>
                              <Button size="xs" variant="ghost" aria-label="Reject overtime" onClick={() => setReviewDialog({ ot, mode: 'review', action: 'REJECT' })}>
                                <X className="h-3.5 w-3.5 text-rose-600" />
                              </Button>
                            </>
                          )}
                          {canHrReview && ot.status === 'MANAGER_APPROVED' && !isOwner && (
                            <>
                              <Button size="xs" onClick={() => setReviewDialog({ ot, mode: 'hr-review', action: 'APPROVE' })}>
                                <ShieldCheck className="h-3.5 w-3.5" /> HR Approve
                              </Button>
                              <Button size="xs" variant="ghost" aria-label="HR reject overtime" onClick={() => setReviewDialog({ ot, mode: 'hr-review', action: 'REJECT' })}>
                                <X className="h-3.5 w-3.5 text-rose-600" />
                              </Button>
                            </>
                          )}
                          {canHrReview && ot.status === 'REJECTED' && !isOwner && (
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() => setReviewDialog({ ot, mode: 'hr-review', action: 'APPROVE', isExceptionOverride: true })}
                            >
                              Override
                            </Button>
                          )}
                          {(isOwner || canReview) && ['PENDING', 'MANAGER_APPROVED'].includes(ot.status) && (
                            <Button size="xs" variant="ghost" onClick={() => handleCancel(ot)}>
                              Cancel
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pagination
              meta={meta}
              loading={loading}
              label="overtime requests"
              onPageChange={setPage}
              onPageSizeChange={(sz) => { setLimit(sz); setPage(1); }}
            />
          </div>
        )}
      </Card>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Submit Overtime Request"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit" form="ot-form">Submit Request</Button>
          </>
        }
      >
        <form id="ot-form" onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date" required>
              <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
            </Field>
            <Field label="Overtime Minutes" required>
              <Input type="number" min="15" max="960" value={form.overtimeMinutes} onChange={(e) => setForm({ ...form, overtimeMinutes: e.target.value })} required />
            </Field>
          </div>
          <Field label="Category" hint="Leave auto to detect from weekend/holiday calendar">
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              <option value="">Auto-detect</option>
              <option value="REGULAR">Regular Weekday</option>
              <option value="WEEKEND">Weekend</option>
              <option value="HOLIDAY">Public Holiday</option>
            </Select>
          </Field>
          <Field label="Reason" required>
            <Textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Describe the extra work performed..." required />
          </Field>
        </form>
      </Modal>

      <ReasonDialog
        open={Boolean(reviewDialog)}
        onClose={() => setReviewDialog(null)}
        onConfirm={handleReviewConfirm}
        title={
          reviewDialog?.action === 'APPROVE'
            ? reviewDialog?.isExceptionOverride
              ? 'Approve Overtime Exception Override?'
              : 'Approve Overtime Request'
            : 'Reject Overtime Request'
        }
        message={
          reviewDialog
            ? `${reviewDialog.ot.requestNumber} · ${reviewDialog.ot.employee.firstName} ${reviewDialog.ot.employee.lastName} · ${formatDuration(reviewDialog.ot.overtimeMinutes)} (${reviewDialog.ot.rateMultiplier}×)`
            : ''
        }
        confirmLabel={reviewDialog?.action === 'APPROVE' ? 'Approve' : 'Reject'}
        required={reviewDialog?.action === 'REJECT' || Boolean(reviewDialog?.isExceptionOverride)}
      />
    </div>
  );
}
