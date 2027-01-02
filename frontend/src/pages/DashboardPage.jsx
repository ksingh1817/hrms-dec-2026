import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  CalendarDays,
  CalendarOff,
  Check,
  Clock3,
  Laptop,
  UserCheck,
  UserMinus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import {
  formatCurrency,
  formatDate,
  formatTime,
  formatWeekendLabel,
  humanize,
  MONTHS,
  statusBadgeVariant,
} from '../lib/format.js';
import { AttendanceCalendar } from '../components/AttendanceCalendar.jsx';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  LoadingState,
  PageHeader,
  ReasonDialog,
  StatCard,
  useToast,
} from '../components/ui.jsx';

const BAR_COLORS = ['#0f766e', '#0284c7', '#6366f1', '#10b981', '#f59e0b'];

export function DashboardPage() {
  const { user, hasPermission } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [clockBusy, setClockBusy] = useState(false);
  const [reviewDialog, setReviewDialog] = useState(null); // { lr, action }

  const load = useCallback(async () => {
    try {
      const res = await api.get('/dashboard/summary');
      setData(res.data);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleQuickClock = async (type) => {
    setClockBusy(true);
    try {
      await api.post(type === 'in' ? '/attendance/clock-in' : '/attendance/clock-out', {});
      toast.success(type === 'in' ? 'Clocked in successfully' : 'Clocked out successfully');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setClockBusy(false);
    }
  };

  const handleLeaveReview = async (comment) => {
    if (!reviewDialog) return;
    try {
      await api.post(`/leaves/requests/${reviewDialog.lr.id}/${reviewDialog.action}`, {
        reviewComment: comment || `${humanize(reviewDialog.action)}d from dashboard`,
      });
      toast.success(`Leave request ${reviewDialog.action}d`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (loading) return <LoadingState label="Loading workspace overview..." />;
  if (!data) return null;

  const {
    visibility = {},
    kpis,
    policySummary,
    charts,
    pendingLeaveRequests,
    overdrawnQuotas,
    upcomingHolidays,
    latestPayroll,
    me,
  } = data;
  const todayAtt = me?.attendanceToday;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome back, ${user?.employee?.firstName || user?.email}`}
        subtitle={`Live workforce overview · Weekend policy: ${formatWeekendLabel(policySummary?.weekendDays)} · TZ: ${policySummary?.timezone || 'UTC'}`}
        actions={
          hasPermission('attendance:clock') && user?.employeeId && (
            <div className="flex items-center gap-2">
              {!todayAtt?.clockIn ? (
                <Button loading={clockBusy} onClick={() => handleQuickClock('in')}>
                  <Clock3 className="h-4 w-4" />
                  Clock In Now
                </Button>
              ) : !todayAtt?.clockOut ? (
                <Button variant="secondary" loading={clockBusy} onClick={() => handleQuickClock('out')}>
                  <Clock3 className="h-4 w-4 text-teal-700" />
                  Clock Out ({formatTime(todayAtt.clockIn)})
                </Button>
              ) : (
                <Badge variant="success">Shift Completed · {formatTime(todayAtt.clockOut)}</Badge>
              )}
            </div>
          )
        }
      />

      {/* Primary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          label="Total Workforce"
          value={kpis.totalEmployees}
          sub={`${kpis.activeEmployees} active · ${kpis.preboardingCount} preboarding`}
          icon={Users}
          tone="teal"
        />
        {visibility.canViewAllLeaves ? (
          <StatCard
            label="Pending Leaves"
            value={kpis.pendingLeaves}
            sub={`${kpis.pendingRegularizations} attendance regularizations`}
            icon={CalendarOff}
            tone="amber"
          />
        ) : (
          <StatCard
            label="My Assigned Assets"
            value={kpis.myAssetsCount || 0}
            sub="Devices in your custody"
            icon={Laptop}
            tone="sky"
          />
        )}
        {visibility.canViewAllLeaves ? (
          <StatCard
            label="Overdrawn Alerts"
            value={kpis.overdrawnLeaveAlerts}
            sub={policySummary?.allowOverdrawnLeaves ? `Policy cap: ${policySummary.maxOverdrawnDays} days` : 'Overdraw disabled'}
            icon={AlertTriangle}
            tone="rose"
            alert={kpis.overdrawnLeaveAlerts > 0}
          />
        ) : (
          <StatCard
            label="Upcoming Holidays"
            value={upcomingHolidays.length}
            sub={upcomingHolidays[0] ? `Next: ${upcomingHolidays[0].name}` : 'None scheduled'}
            icon={CalendarDays}
            tone="emerald"
          />
        )}
        {visibility.canViewOnboarding || visibility.canViewOffboarding ? (
          <StatCard
            label="Active Lifecycle"
            value={`${kpis.activeOnboardings} / ${kpis.activeOffboardings}`}
            sub={`Onboarding / Offboarding · ${kpis.pendingAssetSubmissions || 0} returns`}
            icon={UserCheck}
            tone="sky"
          />
        ) : (
          <StatCard
            label="Work Schedule"
            value={`${policySummary?.workHoursPerDay || 8}h/day`}
            sub={`Weekends: ${formatWeekendLabel(policySummary?.weekendDays)}`}
            icon={Clock3}
            tone="teal"
          />
        )}
      </div>

      {/* NEW: Interactive Monthly Attendance Calendar */}
      <AttendanceCalendar />

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-6">
          <CardHeader title="Headcount by Department" subtitle="Employees per organizational unit" />
          <div className="p-5 h-64">
            {charts.departmentHeadcount.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.departmentHeadcount} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}
                    formatter={(val, _n, p) => [val, p.payload.fullName]}
                  />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={44}>
                    {charts.departmentHeadcount.map((entry, idx) => (
                      <Cell key={entry.name} fill={BAR_COLORS[idx % BAR_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState title="No departments yet" />
            )}
          </div>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader
            title={visibility.canViewRecruitment ? 'Recruitment Funnel' : 'Attendance (Last 7 Days)'}
            subtitle={visibility.canViewRecruitment ? 'Candidates by pipeline stage' : 'Status breakdown'}
            action={
              visibility.canViewRecruitment && (
                <Link to="/recruitment" className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1">
                  View <ArrowRight className="h-3 w-3" />
                </Link>
              )
            }
          />
          <div className="p-5 h-64">
            {visibility.canViewRecruitment ? (
              charts.recruitmentFunnel.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={charts.recruitmentFunnel.map((c) => ({ ...c, label: humanize(c.stage) }))}
                    layout="vertical"
                    margin={{ top: 0, right: 20, left: 10, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="label" width={76} tick={{ fontSize: 11, fill: '#334155' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }} />
                    <Bar dataKey="count" fill="#0284c7" radius={[0, 6, 6, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState icon={Briefcase} title="No candidates in pipeline" />
              )
            ) : charts.attendanceLast7Days?.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.attendanceLast7Days.map((a) => ({ ...a, label: humanize(a.status) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }} />
                  <Bar dataKey="count" fill="#0f766e" radius={[6, 6, 0, 0]} maxBarSize={42} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState icon={Clock3} title="No attendance logged in last 7 days" />
            )}
          </div>
        </Card>
      </div>

      {/* Actionable Queues (Role-Gated!) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {visibility.canViewAllLeaves && (
          <Card className="lg:col-span-6">
            <CardHeader
              title="Pending Leave Approvals"
              subtitle="Scoped to your team or organization"
              action={
                <Link to="/leaves" className="text-xs font-medium text-teal-700 hover:underline">
                  All Leaves
                </Link>
              }
            />
            <div className="divide-y divide-slate-100">
              {pendingLeaveRequests.length === 0 ? (
                <EmptyState icon={CalendarOff} title="All caught up" description="No pending leave requests right now." />
              ) : (
                pendingLeaveRequests.map((lr) => (
                  <div key={lr.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {lr.employee.firstName} {lr.employee.lastName}
                        </p>
                        <Badge variant="info">{lr.leaveType.name}</Badge>
                        {lr.overdrawnDays > 0 && (
                          <Badge variant="danger">+{lr.overdrawnDays}d overdrawn</Badge>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {formatDate(lr.startDate)} – {formatDate(lr.endDate)} · {lr.totalDays} day(s)
                      </p>
                    </div>
                    {hasPermission('leaves:approve') && lr.employeeId !== user?.employeeId && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          aria-label="Approve leave"
                          title="Approve"
                          onClick={() => setReviewDialog({ lr, action: 'approve' })}
                          className="h-8 w-8 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center justify-center cursor-pointer"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="Reject leave"
                          title="Reject"
                          onClick={() => setReviewDialog({ lr, action: 'reject' })}
                          className="h-8 w-8 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 flex items-center justify-center cursor-pointer"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>
        )}

        <div className={`${visibility.canViewAllLeaves ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-5`}>
          {visibility.canViewAllLeaves && (
            <Card>
              <CardHeader
                title="Overdrawn Leave Balances"
                subtitle="Employees whose used paid leaves exceed annual entitlement"
              />
              <div className="divide-y divide-slate-100">
                {overdrawnQuotas.length === 0 ? (
                  <p className="px-5 py-6 text-xs text-slate-500 text-center">No overdrawn paid leave balances.</p>
                ) : (
                  overdrawnQuotas.map((q) => (
                    <div key={q.id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {q.employee.firstName} {q.employee.lastName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {q.leaveType.name} · Used {q.usedDays}d / Entitled {q.allocatedDays + q.carriedForwardDays + q.adjustmentDays}d
                        </p>
                      </div>
                      <Badge variant="danger">{q.overdrawnDays}d overdrawn</Badge>
                    </div>
                  ))
                )}
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <Card>
              <CardHeader title="Upcoming Holidays" />
              <div className="divide-y divide-slate-100">
                {upcomingHolidays.length === 0 ? (
                  <p className="px-4 py-5 text-xs text-slate-500 text-center">No upcoming holidays scheduled.</p>
                ) : (
                  upcomingHolidays.slice(0, 4).map((h) => (
                    <div key={h.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-800 truncate">{h.name}</p>
                        <p className="text-[11px] text-slate-500">{formatDate(h.date)}</p>
                      </div>
                      <CalendarDays className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                    </div>
                  ))
                )}
              </div>
            </Card>

            {visibility.canViewAllPayroll ? (
              <Card>
                <CardHeader title="Latest Payroll Run" />
                <div className="p-4">
                  {latestPayroll ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800">
                          {MONTHS[latestPayroll.month - 1]} {latestPayroll.year}
                        </span>
                        <Badge variant={statusBadgeVariant(latestPayroll.status)}>{latestPayroll.status}</Badge>
                      </div>
                      <p className="text-xl font-bold font-display text-slate-900">
                        {formatCurrency(latestPayroll.totalNet, policySummary?.currency)}
                      </p>
                      <p className="text-xs text-slate-500">
                        {latestPayroll.employeeCount} employees · Gross {formatCurrency(latestPayroll.totalGross, policySummary?.currency)}
                      </p>
                      <Link to="/payroll" className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline pt-1">
                        <Wallet className="h-3.5 w-3.5" /> Open Payroll
                      </Link>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">No payroll run generated yet.</p>
                  )}
                </div>
              </Card>
            ) : (
              <Card>
                <CardHeader title="My Assets" />
                <div className="p-4 space-y-2">
                  <p className="text-xl font-bold font-display text-slate-900">{kpis.myAssetsCount || 0}</p>
                  <p className="text-xs text-slate-500">Active company devices assigned to you</p>
                  <Link to="/assets" className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline pt-1">
                    <Laptop className="h-3.5 w-3.5" /> View My Assets
                  </Link>
                </div>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* Quick Lifecycle Strip */}
      {(visibility.canViewOnboarding || visibility.canViewOffboarding) &&
        (kpis.activeOnboardings > 0 || kpis.activeOffboardings > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Link to="/onboarding" className="bg-sky-50/70 border border-sky-200/80 rounded-xl p-4 flex items-center justify-between hover:bg-sky-50 transition-colors">
              <div className="flex items-center gap-3">
                <UserCheck className="h-5 w-5 text-sky-700" />
                <div>
                  <p className="text-sm font-semibold text-sky-900">{kpis.activeOnboardings} Active Onboarding Plan(s)</p>
                  <p className="text-xs text-sky-700">Track new hire tasks & promote to active</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-sky-700" />
            </Link>
            <Link to="/offboarding" className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-4 flex items-center justify-between hover:bg-amber-50 transition-colors">
              <div className="flex items-center gap-3">
                <UserMinus className="h-5 w-5 text-amber-700" />
                <div>
                  <p className="text-sm font-semibold text-amber-900">{kpis.activeOffboardings} Active Offboarding Case(s)</p>
                  <p className="text-xs text-amber-700">Clearance checklists, asset returns & final settlement</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-amber-700" />
            </Link>
          </div>
        )}

      <ReasonDialog
        open={Boolean(reviewDialog)}
        onClose={() => setReviewDialog(null)}
        onSubmit={handleLeaveReview}
        title={reviewDialog ? `${humanize(reviewDialog.action)} Leave Request` : ''}
        subtitle={
          reviewDialog
            ? `${reviewDialog.lr.employee.firstName} ${reviewDialog.lr.employee.lastName} · ${reviewDialog.lr.totalDays}d ${reviewDialog.lr.leaveType.name}`
            : ''
        }
        confirmLabel={reviewDialog?.action === 'approve' ? 'Approve Request' : 'Reject Request'}
        variant={reviewDialog?.action === 'reject' ? 'danger' : 'primary'}
        required={reviewDialog?.action === 'reject'}
      />
    </div>
  );
}
