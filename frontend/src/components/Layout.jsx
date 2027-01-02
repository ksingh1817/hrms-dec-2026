import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Briefcase,
  Building2,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  Clock3,
  Laptop,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings2,
  ShieldCheck,
  UserCheck,
  UserCircle2,
  UserMinus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { formatWeekendLabel } from '../lib/format.js';
import { Avatar } from './ui.jsx';

const NAV_GROUPS = [
  {
    title: 'Overview',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard:read' },
    ],
  },
  {
    title: 'People & Time',
    items: [
      { to: '/employees', label: 'Employees', icon: Users, perm: 'employees:read' },
      { to: '/organization', label: 'Organization', icon: Building2, perm: 'departments:read' },
      { to: '/policies', label: 'Policies & Holidays', icon: Settings2, perm: 'policies:read' },
      { to: '/shifts', label: 'Shifts & Rosters', icon: CalendarClock, perm: 'shifts:read' },
      { to: '/attendance', label: 'Attendance', icon: Clock3, anyOf: ['attendance:read_own', 'attendance:read_team', 'attendance:read_all'] },
      { to: '/overtime', label: 'Overtime Approvals', icon: CalendarDays, anyOf: ['attendance:read_own', 'attendance:read_team', 'attendance:read_all', 'payroll:read_all'] },
      { to: '/leaves', label: 'Leave Management', icon: CalendarOff, anyOf: ['leaves:read_own', 'leaves:read_team', 'leaves:read_all'] },
    ],
  },
  {
    title: 'Employee Lifecycle',
    items: [
      { to: '/recruitment', label: 'Recruitment', icon: Briefcase, perm: 'recruitment:read' },
      { to: '/onboarding', label: 'Onboarding', icon: UserCheck, anyOf: ['onboarding:read_own', 'onboarding:read'] },
      { to: '/assets', label: 'Assets & Devices', icon: Laptop, anyOf: ['assets:read_own', 'assets:read_all', 'assets:manage'] },
      { to: '/offboarding', label: 'Offboarding', icon: UserMinus, perm: 'offboarding:read' },
    ],
  },
  {
    title: 'Payroll & Security',
    items: [
      { to: '/payroll', label: 'Payroll', icon: Wallet, anyOf: ['payroll:read_own', 'payroll:read_all'] },
      { to: '/finance', label: 'Finance & India Tax', icon: CalendarDays, anyOf: ['payroll:read_own', 'payroll:read_all', 'payroll:manage'] },
      { to: '/access', label: 'Roles & Audit', icon: ShieldCheck, anyOf: ['roles:read', 'audit:read'] },
    ],
  },
];

export function Layout() {
  const { user, policy, logout, hasPermission, hasAnyPermission } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();

  const fullName = user?.employee
    ? `${user.employee.firstName} ${user.employee.lastName}`
    : user?.email || 'User';
  const primaryRole = user?.roles?.[0]?.name || 'Member';

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const renderNav = () => (
    <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter((item) =>
          item.perm ? hasPermission(item.perm) : item.anyOf ? hasAnyPermission(...item.anyOf) : true
        );
        if (visibleItems.length === 0) return null;
        return (
          <div key={group.title}>
            <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {group.title}
            </p>
            <div className="space-y-0.5">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-teal-600/20 text-teal-200 ring-1 ring-inset ring-teal-500/30'
                          : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#f6f8fa]">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-slate-900 text-slate-100 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 flex items-center justify-between px-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-teal-600 flex items-center justify-center font-display font-extrabold text-white text-sm shadow-sm">
              M
            </div>
            <div className="leading-tight">
              <p className="font-display font-bold text-sm tracking-tight text-white">Meridian HRMS</p>
              <p className="text-[10px] text-slate-400 truncate max-w-[140px]">
                {policy?.companyName || 'Workforce Platform'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {renderNav()}

        <div className="p-3 border-t border-slate-800">
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              navigate('/profile');
            }}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-slate-800 transition-colors text-left cursor-pointer"
          >
            <Avatar name={fullName} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">{fullName}</p>
              <p className="text-[11px] text-slate-400 truncate">{primaryRole}</p>
            </div>
            <UserCircle2 className="h-4 w-4 text-slate-500 shrink-0" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200/80 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            {policy && (
              <div className="hidden sm:flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 text-xs font-medium text-slate-600">
                <CalendarDays className="h-3.5 w-3.5 text-teal-700" />
                <span>Weekends: {formatWeekendLabel(policy.weekendDays)}</span>
                <span className="text-slate-300">|</span>
                <span>{policy.workHoursPerDay}h/day</span>
                {policy.allowOverdrawnLeaves && (
                  <>
                    <span className="text-slate-300">|</span>
                    <span className="text-amber-700">Overdraw max {policy.maxOverdrawnDays}d</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden md:inline-flex items-center rounded-full bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 ring-1 ring-inset ring-teal-600/20">
              {primaryRole}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto animate-fade-in">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
