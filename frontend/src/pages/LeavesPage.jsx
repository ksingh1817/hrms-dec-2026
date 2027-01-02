import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, CalendarOff, Check, History, Pencil, Plus, RefreshCw, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatDate, formatDateTime, formatWeekendLabel, getCurrentPeriod, humanize, statusBadgeVariant } from '../lib/format.js';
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
  Tabs,
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function LeavesPage() {
  const { user, hasPermission } = useAuth();
  const canReadAll = hasPermission('leaves:read_all') || hasPermission('leaves:read_team');
  const canApprove = hasPermission('leaves:approve');
  const canManageQuotas = hasPermission('leaves:manage_quotas');
  const toast = useToast();
  const currentPeriod = getCurrentPeriod();

  const [tab, setTab] = useState('requests');
  const [year, setYear] = useState(currentPeriod.year);
  const [balancesData, setBalancesData] = useState({ balances: [], policy: null });
  const [requests, setRequests] = useState([]);
  const [reqMeta, setReqMeta] = useState(null);
  const [reqPage, setReqPage] = useState(1);
  const [reqLimit, setReqLimit] = useState(20);
  const [quotas, setQuotas] = useState([]);
  const [leaveTypes, setLeaveTypes] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [actionDialog, setActionDialog] = useState(null); // { lr, action: 'approve'|'reject'|'cancel' }

  const [applyOpen, setApplyOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [applyForm, setApplyForm] = useState({
    leaveTypeId: '',
    startDate: currentPeriod.isoDate,
    endDate: currentPeriod.isoDate,
    isHalfDay: false,
    halfDaySession: 'FIRST_HALF',
    reason: '',
  });

  const [typeModal, setTypeModal] = useState(false);
  const [editingType, setEditingType] = useState(null);
  const [historyReq, setHistoryReq] = useState(null);
  const [typeForm, setTypeForm] = useState({
    name: '',
    code: '',
    isPaid: true,
    defaultAnnualQuota: 12,
    maxCarryForward: 5,
    allowOverdraw: false,
    maxOverdrawDays: 0,
    color: '#0f766e',
  });

  const [adjustModal, setAdjustModal] = useState(null);
  const [adjustForm, setAdjustForm] = useState({ allocatedDays: 0, carriedForwardDays: 0, adjustmentDays: 0, notes: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reqQs = new URLSearchParams({ page: String(reqPage), limit: String(reqLimit) });
      if (statusFilter) reqQs.set('status', statusFilter);
      const reqs = [
        api.get(`/leaves/balances?year=${year}`),
        api.get(`/leaves/requests?${reqQs.toString()}`),
        api.get('/leaves/types'),
      ];
      if (canReadAll) reqs.push(api.get(`/leaves/quotas?year=${year}`));

      const [bRes, rRes, tRes, qRes] = await Promise.all(reqs);
      setBalancesData(bRes.data || { balances: [], policy: null });
      setRequests(rRes.data || []);
      setReqMeta(rRes.meta || null);
      setLeaveTypes(tRes.data || []);
      if (qRes) setQuotas(qRes.data || []);
      if (tRes.data?.length) {
        setApplyForm((prev) => (prev.leaveTypeId ? prev : { ...prev, leaveTypeId: tRes.data[0].id }));
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [year, statusFilter, reqPage, reqLimit, canReadAll, toast]);

  useEffect(() => { load(); }, [load]);

  // Live backend working-day & overdraw preview whenever apply form dates/type change
  useEffect(() => {
    if (!applyOpen || !applyForm.leaveTypeId || !applyForm.startDate || !applyForm.endDate) return;
    let active = true;
    api
      .post('/leaves/preview', {
        leaveTypeId: applyForm.leaveTypeId,
        startDate: applyForm.startDate,
        endDate: applyForm.isHalfDay ? applyForm.startDate : applyForm.endDate,
        isHalfDay: applyForm.isHalfDay,
      })
      .then((res) => { if (active) setPreview(res.data); })
      .catch(() => { if (active) setPreview(null); });
    return () => { active = false; };
  }, [applyOpen, applyForm.leaveTypeId, applyForm.startDate, applyForm.endDate, applyForm.isHalfDay]);

  const handleApply = async () => {
    try {
      await api.post('/leaves/requests', {
        ...applyForm,
        endDate: applyForm.isHalfDay ? applyForm.startDate : applyForm.endDate,
      });
      toast.success('Leave request submitted (Pending approval)');
      setApplyOpen(false);
      setApplyForm((prev) => ({ ...prev, reason: '' }));
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleTransition = async (comment) => {
    if (!actionDialog) return;
    const { lr, action } = actionDialog;
    try {
      const body =
        action === 'cancel'
          ? { cancelReason: comment || 'Cancelled by user' }
          : { reviewComment: comment || `${humanize(action)}d` };
      await api.post(`/leaves/requests/${lr.id}/${action}`, body);
      toast.success(`Leave request ${action === 'cancel' ? 'cancelled' : `${action}d`}`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleInitYear = async () => {
    try {
      const res = await api.post('/leaves/quotas/initialize-year', {
        year: year + 1,
        carryForwardFromYear: year,
      });
      toast.success(`Initialized ${res.data.createdCount} quota records for ${year + 1} with carry-forward`);
      setYear(year + 1);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSaveType = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...typeForm,
        defaultAnnualQuota: Number(typeForm.defaultAnnualQuota),
        maxCarryForward: Number(typeForm.maxCarryForward),
        maxOverdrawDays: Number(typeForm.maxOverdrawDays),
      };
      if (editingType) {
        await api.patch(`/leaves/types/${editingType.id}`, payload);
        toast.success('Leave type updated');
      } else {
        await api.post('/leaves/types', payload);
        toast.success('Leave type created');
      }
      setTypeModal(false);
      setEditingType(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAdjustQuota = async () => {
    try {
      await api.patch(`/leaves/quotas/${adjustModal.id}`, {
        allocatedDays: Number(adjustForm.allocatedDays),
        carriedForwardDays: Number(adjustForm.carriedForwardDays),
        adjustmentDays: Number(adjustForm.adjustmentDays),
        notes: adjustForm.notes,
      });
      toast.success('Quota updated & overdrawn balance recalculated');
      setAdjustModal(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'PENDING').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Management"
        subtitle="Track quotas, overdrawn leaves, balances, and manage apply → pending → approve / reject / cancel workflows."
        actions={
          <div className="flex items-center gap-2">
            <Select className="w-24" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}</option>)}
            </Select>
            {hasPermission('leaves:apply') && user?.employeeId && (
              <Button onClick={() => setApplyOpen(true)}>
                <Plus className="h-4 w-4" /> Apply Leave
              </Button>
            )}
          </div>
        }
      />

      {/* Personal Balance Cards (with Overdrawn Highlight) */}
      {balancesData.balances?.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {balancesData.balances.map((b) => {
            const isOverdrawn = b.overdrawnDays > 0 && b.leaveType.isPaid;
            const pct = b.totalEntitledDays > 0
              ? Math.min(100, Math.round(((b.usedDays + b.pendingDays) / b.totalEntitledDays) * 100))
              : 0;
            return (
              <Card
                key={b.quotaId}
                className={`p-4 flex flex-col justify-between ${isOverdrawn ? 'border-rose-300 ring-1 ring-rose-100' : ''}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 truncate">
                      <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: b.leaveType.color }} />
                      {b.leaveType.name}
                    </span>
                    {!b.leaveType.isPaid && <Badge variant="neutral">LOP</Badge>}
                  </div>
                  <div className="mt-3 flex items-baseline gap-1.5">
                    <span className={`text-2xl font-bold font-display tabular-nums ${isOverdrawn ? 'text-rose-700' : 'text-slate-900'}`}>
                      {b.leaveType.isPaid ? b.availableDays : b.usedDays}
                    </span>
                    <span className="text-xs text-slate-500">
                      {b.leaveType.isPaid ? 'days available' : 'days taken'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Entitled {b.totalEntitledDays} · Used {b.usedDays} · Pending {b.pendingDays}
                  </p>
                </div>

                <div className="mt-3 space-y-1.5">
                  {b.leaveType.isPaid && (
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isOverdrawn ? 'bg-rose-500' : 'bg-teal-600'}`}
                        style={{ width: `${isOverdrawn ? 100 : pct}%` }}
                      />
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[10px]">
                    {isOverdrawn ? (
                      <span className="font-semibold text-rose-700 inline-flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3" /> {b.overdrawnDays}d overdrawn
                      </span>
                    ) : b.allowOverdraw ? (
                      <span className="text-amber-700 font-medium">Overdraw cap: {b.maxOverdrawDays}d</span>
                    ) : (
                      <span className="text-slate-400">No overdraw</span>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'requests', label: 'Leave Requests', count: pendingCount },
          ...(canReadAll ? [{ id: 'quotas', label: 'Quotas & Overdrawn', count: quotas.filter((q) => q.overdrawnDays > 0 && q.leaveType.isPaid).length }] : []),
          { id: 'types', label: 'Leave Types & Rules', count: leaveTypes.length },
        ]}
      />

      {loading ? (
        <LoadingState />
      ) : tab === 'requests' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {['', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].map((st) => (
              <button
                key={st || 'ALL'}
                type="button"
                onClick={() => { setStatusFilter(st); setReqPage(1); }}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer ${
                  statusFilter === st
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {st ? humanize(st) : 'All Statuses'}
              </button>
            ))}
          </div>

          <Card className="overflow-hidden">
            {requests.length === 0 ? (
              <EmptyState icon={CalendarOff} title="No leave requests match this filter" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="px-5 py-3">Request</th>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Dates</th>
                      <th className="px-4 py-3">Days / Overdrawn</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {requests.map((lr) => {
                      const isOwner = lr.employeeId === user?.employeeId;
                      return (
                        <tr key={lr.id} className="hover:bg-slate-50/60">
                          <td className="px-5 py-3">
                            <p className="text-xs font-mono font-semibold text-slate-700">{lr.requestNumber}</p>
                            <p className="text-[11px] text-slate-500 max-w-[200px] truncate">{lr.reason}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-900">{lr.employee.firstName} {lr.employee.lastName}</p>
                            <p className="text-[11px] text-slate-500">{lr.employee.department?.name || '—'}</p>
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800">
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: lr.leaveType.color }} />
                              {lr.leaveType.name}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700">
                            {formatDate(lr.startDate)} → {formatDate(lr.endDate)}
                            {lr.isHalfDay && <span className="ml-1 text-slate-400">({humanize(lr.halfDaySession)})</span>}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span className="font-semibold text-slate-900">{lr.totalDays}d</span>
                            {lr.overdrawnDays > 0 && (
                              <Badge variant="danger" className="ml-1.5">
                                {lr.overdrawnDays}d {lr.leaveType.isPaid ? 'overdrawn' : 'unpaid'}
                              </Badge>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={statusBadgeVariant(lr.status)}>{lr.status}</Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button size="xs" variant="ghost" aria-label="View request history" onClick={() => setHistoryReq(lr)}>
                                <History className="h-3.5 w-3.5 text-slate-500" />
                              </Button>
                              {canApprove && lr.status === 'PENDING' && lr.employeeId !== user?.employeeId && (
                                <>
                                  <Button size="xs" variant="subtle" onClick={() => setActionDialog({ lr, action: 'approve' })}>
                                    <Check className="h-3.5 w-3.5" /> Approve
                                  </Button>
                                  <Button size="xs" variant="ghost" aria-label="Reject leave" onClick={() => setActionDialog({ lr, action: 'reject' })}>
                                    <X className="h-3.5 w-3.5 text-rose-600" />
                                  </Button>
                                </>
                              )}
                              {(isOwner || canApprove) && (lr.status === 'PENDING' || lr.status === 'APPROVED') && (
                                <Button size="xs" variant="ghost" onClick={() => setActionDialog({ lr, action: 'cancel' })}>
                                  <Ban className="h-3.5 w-3.5 text-slate-500" /> Cancel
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
                  meta={reqMeta}
                  loading={loading}
                  label="leave requests"
                  onPageChange={setReqPage}
                  onPageSizeChange={(sz) => { setReqLimit(sz); setReqPage(1); }}
                />
              </div>
            )}
          </Card>
        </div>
      ) : tab === 'quotas' ? (
        <div className="space-y-4">
          {canManageQuotas && (
            <div className="flex justify-end">
              <Button variant="secondary" onClick={handleInitYear}>
                <RefreshCw className="h-4 w-4" /> Initialize {year + 1} Quotas (with Carry-Forward)
              </Button>
            </div>
          )}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Employee</th>
                    <th className="px-4 py-3">Leave Type</th>
                    <th className="px-4 py-3">Allocated</th>
                    <th className="px-4 py-3">Carry Fwd</th>
                    <th className="px-4 py-3">Adj</th>
                    <th className="px-4 py-3">Used / Pending</th>
                    <th className="px-4 py-3">Balance / Overdrawn</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {quotas.map((q) => {
                    const isOver = q.computed.overdrawnDays > 0 && q.leaveType.isPaid;
                    return (
                      <tr key={q.id} className={isOver ? 'bg-rose-50/40' : 'hover:bg-slate-50/60'}>
                        <td className="px-5 py-3 font-medium text-slate-900">
                          {q.employee.firstName} {q.employee.lastName}
                        </td>
                        <td className="px-4 py-3 text-xs">{q.leaveType.name}</td>
                        <td className="px-4 py-3 text-xs">{q.allocatedDays}</td>
                        <td className="px-4 py-3 text-xs">{q.carriedForwardDays}</td>
                        <td className="px-4 py-3 text-xs">{q.adjustmentDays}</td>
                        <td className="px-4 py-3 text-xs">{q.usedDays} / {q.pendingDays}</td>
                        <td className="px-4 py-3 text-xs">
                          {isOver ? (
                            <Badge variant="danger">{q.computed.overdrawnDays}d overdrawn</Badge>
                          ) : (
                            <Badge variant={q.computed.availableDays < 2 && q.leaveType.isPaid ? 'warning' : 'success'}>
                              {q.computed.availableDays}d avail
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canManageQuotas && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                setAdjustModal(q);
                                setAdjustForm({
                                  allocatedDays: q.allocatedDays,
                                  carriedForwardDays: q.carriedForwardDays,
                                  adjustmentDays: q.adjustmentDays,
                                  notes: q.notes || '',
                                });
                              }}
                            >
                              Adjust
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          {canManageQuotas && (
            <div className="flex justify-end">
              <Button onClick={() => setTypeModal(true)}>
                <Plus className="h-4 w-4" /> New Leave Type
              </Button>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {leaveTypes.map((lt) => (
              <Card key={lt.id} className="p-5 space-y-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: lt.color }} />
                    <h3 className="text-sm font-semibold text-slate-900">{lt.name}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={lt.isPaid ? 'success' : 'neutral'}>{lt.isPaid ? 'Paid' : 'Unpaid'}</Badge>
                    {canManageQuotas && (
                      <button
                        type="button"
                        aria-label={`Edit ${lt.name}`}
                        onClick={() => {
                          setEditingType(lt);
                          setTypeForm({
                            name: lt.name,
                            code: lt.code,
                            isPaid: lt.isPaid,
                            defaultAnnualQuota: lt.defaultAnnualQuota,
                            maxCarryForward: lt.maxCarryForward,
                            allowOverdraw: lt.allowOverdraw,
                            maxOverdrawDays: lt.maxOverdrawDays,
                            color: lt.color || '#0f766e',
                          });
                          setTypeModal(true);
                        }}
                        className="text-slate-400 hover:text-teal-700 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-slate-500">{lt.description || '—'}</p>
                <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-lg p-2.5 text-xs">
                  <div>
                    <p className="text-[10px] text-slate-400 uppercase">Quota/Yr</p>
                    <p className="font-semibold">{lt.defaultAnnualQuota}d</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-400 uppercase">Carry Fwd</p>
                    <p className="font-semibold">{lt.maxCarryForward}d</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-400 uppercase">Overdraw</p>
                    <p className="font-semibold">{lt.allowOverdraw ? `Max ${lt.maxOverdrawDays}d` : 'Off'}</p>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Apply Leave Modal with Live Policy Preview */}
      <Modal
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        title="Apply for Leave"
        subtitle="Working days are calculated automatically excluding your active weekend policy and public holidays."
        footer={
          <>
            <Button variant="secondary" onClick={() => setApplyOpen(false)}>Cancel</Button>
            <Button
              disabled={preview && !preview.eligibility?.allowed}
              onClick={handleApply}
            >
              Submit Application
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Leave Type" required>
            <Select value={applyForm.leaveTypeId} onChange={(e) => setApplyForm({ ...applyForm, leaveTypeId: e.target.value })}>
              {leaveTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>{lt.name} ({lt.isPaid ? 'Paid' : 'Unpaid'})</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start Date" required>
              <Input type="date" value={applyForm.startDate} onChange={(e) => setApplyForm({ ...applyForm, startDate: e.target.value })} />
            </Field>
            <Field label="End Date" required>
              <Input
                type="date"
                disabled={applyForm.isHalfDay}
                value={applyForm.isHalfDay ? applyForm.startDate : applyForm.endDate}
                onChange={(e) => setApplyForm({ ...applyForm, endDate: e.target.value })}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={applyForm.isHalfDay}
              onChange={(e) => setApplyForm({ ...applyForm, isHalfDay: e.target.checked })}
            />
            Half-day leave
          </label>

          {preview && (
            <div
              className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
                preview.eligibility.allowed
                  ? preview.eligibility.overdrawnDays > 0
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-teal-50 border-teal-200 text-teal-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <div className="flex items-center justify-between font-semibold">
                <span>Working Days Count: {preview.workingDays} day(s)</span>
                <span>Available: {preview.balance.availableDays}d</span>
              </div>
              <p className="opacity-85">
                Excluded {preview.weekendCount} weekend day(s) ({formatWeekendLabel(preview.weekendDays)}) and {preview.holidayCount} public holiday(s).
              </p>
              {preview.eligibility.overdrawnDays > 0 && preview.eligibility.allowed && (
                <p className="font-semibold text-amber-800">
                  ⚠ Overdrawn split: {preview.eligibility.paidDays}d paid + {preview.eligibility.overdrawnDays}d overdrawn.
                </p>
              )}
              {!preview.eligibility.allowed && (
                <p className="font-semibold">{preview.eligibility.reason}</p>
              )}
            </div>
          )}

          <Field label="Reason" required>
            <Textarea value={applyForm.reason} onChange={(e) => setApplyForm({ ...applyForm, reason: e.target.value })} placeholder="Share brief context for your manager..." />
          </Field>
        </div>
      </Modal>

      {/* Adjust Quota Modal */}
      <Modal
        open={Boolean(adjustModal)}
        onClose={() => setAdjustModal(null)}
        title="Adjust Leave Quota"
        subtitle={adjustModal ? `${adjustModal.employee.firstName} ${adjustModal.employee.lastName} · ${adjustModal.leaveType.name}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjustModal(null)}>Cancel</Button>
            <Button onClick={handleAdjustQuota}>Save Quota</Button>
          </>
        }
      >
        <div className="grid grid-cols-3 gap-3">
          <Field label="Allocated Days">
            <Input type="number" step="0.5" value={adjustForm.allocatedDays} onChange={(e) => setAdjustForm({ ...adjustForm, allocatedDays: e.target.value })} />
          </Field>
          <Field label="Carry Forward">
            <Input type="number" step="0.5" value={adjustForm.carriedForwardDays} onChange={(e) => setAdjustForm({ ...adjustForm, carriedForwardDays: e.target.value })} />
          </Field>
          <Field label="Manual Adjustment">
            <Input type="number" step="0.5" value={adjustForm.adjustmentDays} onChange={(e) => setAdjustForm({ ...adjustForm, adjustmentDays: e.target.value })} />
          </Field>
          <div className="col-span-3">
            <Field label="Audit Note">
              <Textarea value={adjustForm.notes} onChange={(e) => setAdjustForm({ ...adjustForm, notes: e.target.value })} />
            </Field>
          </div>
        </div>
      </Modal>

      <ReasonDialog
        open={Boolean(actionDialog)}
        onClose={() => setActionDialog(null)}
        onSubmit={handleTransition}
        title={actionDialog ? `${humanize(actionDialog.action)} Leave (${actionDialog.lr.requestNumber})` : ''}
        subtitle={
          actionDialog
            ? `${actionDialog.lr.employee.firstName} ${actionDialog.lr.employee.lastName} · ${actionDialog.lr.totalDays}d ${actionDialog.lr.leaveType.name}`
            : ''
        }
        confirmLabel={actionDialog ? humanize(actionDialog.action) : 'Confirm'}
        variant={actionDialog?.action === 'reject' || actionDialog?.action === 'cancel' ? 'danger' : 'primary'}
        required={actionDialog?.action === 'reject'}
      />

      {/* Leave Request Audit History Modal */}
      <Modal
        open={Boolean(historyReq)}
        onClose={() => setHistoryReq(null)}
        title={historyReq ? `History · ${historyReq.requestNumber}` : ''}
        subtitle={historyReq ? `${historyReq.employee.firstName} ${historyReq.employee.lastName} · ${historyReq.leaveType.name}` : ''}
        size="sm"
      >
        {historyReq?.logs?.length ? (
          <div className="space-y-3">
            {historyReq.logs.map((log) => (
              <div key={log.id} className="border-l-2 border-teal-500 pl-3 py-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{humanize(log.action)}</span>
                  <span className="text-[11px] text-slate-400">{formatDateTime(log.createdAt)}</span>
                </div>
                <p className="text-slate-600 mt-0.5">{log.comment || '—'}</p>
                {log.actor?.email && <p className="text-[10px] text-slate-400 mt-0.5">By {log.actor.email}</p>}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500 py-3">No workflow history entries recorded for this request.</p>
        )}
      </Modal>

      {/* Create / Edit Leave Type Modal */}
      <Modal
        open={typeModal}
        onClose={() => { setTypeModal(false); setEditingType(null); }}
        title={editingType ? `Edit Leave Type · ${editingType.name}` : 'Create Leave Type'}
        footer={
          <>
            <Button variant="secondary" onClick={() => { setTypeModal(false); setEditingType(null); }}>Cancel</Button>
            <Button type="submit" form="leave-type-form">{editingType ? 'Save Changes' : 'Create Type'}</Button>
          </>
        }
      >
        <form id="leave-type-form" onSubmit={handleSaveType} className="grid grid-cols-2 gap-4">
          <Field label="Name" required>
            <Input value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} required />
          </Field>
          <Field label="Code" required>
            <Input value={typeForm.code} onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value })} required />
          </Field>
          <Field label="Annual Quota (days)">
            <Input type="number" step="0.5" value={typeForm.defaultAnnualQuota} onChange={(e) => setTypeForm({ ...typeForm, defaultAnnualQuota: e.target.value })} />
          </Field>
          <Field label="Max Carry Forward">
            <Input type="number" step="0.5" value={typeForm.maxCarryForward} onChange={(e) => setTypeForm({ ...typeForm, maxCarryForward: e.target.value })} />
          </Field>
          <Field label="Max Overdraw Days">
            <Input type="number" step="0.5" disabled={!typeForm.allowOverdraw} value={typeForm.maxOverdrawDays} onChange={(e) => setTypeForm({ ...typeForm, maxOverdrawDays: e.target.value })} />
          </Field>
          <Field label="Color">
            <Input type="color" className="h-10 p-1" value={typeForm.color} onChange={(e) => setTypeForm({ ...typeForm, color: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={typeForm.isPaid} onChange={(e) => setTypeForm({ ...typeForm, isPaid: e.target.checked })} />
            Paid leave type
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={typeForm.allowOverdraw} onChange={(e) => setTypeForm({ ...typeForm, allowOverdraw: e.target.checked })} />
            Allow overdrawn leaves
          </label>
        </form>
      </Modal>
    </div>
  );
}
