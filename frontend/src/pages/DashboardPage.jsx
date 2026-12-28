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
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  LoadingState,
  PageHeader,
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

  const handleLeaveAction = async (id, action) => {
    try {
      await api.post(`/leaves/requests/${id}/${action}`, {
        reviewComment: action === 'approve' ? 'Approved from dashboard' : 'Rejected from dashboard',
      });
      toast.success(`Leave request ${action}d`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (loading) return <LoadingState label="Loading workspace overview..." />;
  if (!data) return null;

  const { kpis, policySummary, charts, pendingLeaveRequests, overdrawnQuotas, upcomingHolidays, latestPayroll, me } = data;
  const todayAtt = me?.attendanceToday;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome back, ${user?.employee?.firstName || user?.email}`}
        subtitle={`Live workforce overview · Active weekend policy: ${formatWeekendLabel(policySummary?.weekendDays)}`}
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
        <StatCard
          label="Pending Leaves"
          value={kpis.pendingLeaves}
          sub={`${kpis.pendingRegularizations} attendance regularizations`}
          icon={CalendarOff}
          tone="amber"
        />
        <StatCard
          label="Overdrawn Alerts"
          value={kpis.overdrawnLeaveAlerts}
          sub={policySummary?.allowOverdrawnLeaves ? `Policy cap: ${policySummary.maxOverdrawnDays} days` : 'Overdraw disabled'}
          icon={AlertTriangle}
          tone="rose"
          alert={kpis.overdrawnLeaveAlerts > 0}
        />
        <StatCard
          label="Active Lifecycle"
          value={`${kpis.activeOnboardings} / ${kpis.activeOffboardings}`}
          sub={`Onboarding / Offboarding · ${kpis.openJobs} open roles`}
          icon={UserCheck}
          tone="sky"
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7">
          <CardHeader title="Headcount by Department" subtitle="Active and lifecycle employees per unit" />
          <div className="p-5 h-72">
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
                  <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={48}>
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

        <Card className="lg:col-span-5">
          <CardHeader
            title="Recruitment Funnel"
            subtitle="Candidate distribution by pipeline stage"
            action={
              <Link to="/recruitment" className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1">
                View <ArrowRight className="h-3 w-3" />
              </Link>
            }
          />
          <div className="p-5 h-72">
            {charts.recruitmentFunnel.length > 0 ? (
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
            )}
          </div>
        </Card>
      </div>

      {/* Actionable Queues */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Pending Leaves */}
        <Card className="lg:col-span-6">
          <CardHeader
            title="Pending Leave Approvals"
            subtitle="Review requests awaiting action"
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
                    <div className="flex items-center gap-2">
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
                  {hasPermission('leaves:approve') && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        title="Approve"
                        onClick={() => handleLeaveAction(lr.id, 'approve')}
                        className="h-8 w-8 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center justify-center cursor-pointer"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Reject"
                        onClick={() => handleLeaveAction(lr.id, 'reject')}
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

        {/* Right Side: Overdrawn Leave Alerts + Holidays + Payroll */}
        <div className="lg:col-span-6 space-y-5">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <Card>
              <CardHeader title="Upcoming Holidays" />
              <div className="divide-y divide-slate-100">
                {upcomingHolidays.slice(0, 4).map((h) => (
                  <div key={h.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-800 truncate">{h.name}</p>
                      <p className="text-[11px] text-slate-500">{formatDate(h.date)}</p>
                    </div>
                    <CalendarDays className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                  </div>
                ))}
              </div>
            </Card>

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
          </div>
        </div>
      </div>

      {/* Quick Lifecycle Notice Strip */}
      {(kpis.activeOnboardings > 0 || kpis.activeOffboardings > 0) && (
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
                <p className="text-xs text-amber-700">Clearance checklists & final settlement preview</p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-amber-700" />
          </Link>
        </div>
      )}
    </div>
  );
}
