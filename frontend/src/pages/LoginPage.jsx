import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, Clock3, ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';
import { Button, Field, Input, useToast } from '../components/ui.jsx';

const DEMO_ACCOUNTS = [
  { label: 'Super Admin', email: 'admin@acme.com', desc: 'Full unrestricted access' },
  { label: 'HR Manager', email: 'hr@acme.com', desc: 'People, policies, leaves, exits' },
  { label: 'Manager', email: 'manager@acme.com', desc: 'Team approvals & attendance' },
  { label: 'Payroll Officer', email: 'payroll@acme.com', desc: 'Salary runs & payslips' },
  { label: 'Recruiter', email: 'recruiter@acme.com', desc: 'Hiring pipeline & onboarding' },
  { label: 'Employee', email: 'employee@acme.com', desc: 'Clock-in, leaves & payslips' },
];

const SHOW_DEMO_ACCOUNTS = import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === 'true';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [email, setEmail] = useState(SHOW_DEMO_ACCOUNTS ? 'admin@acme.com' : '');
  const [password, setPassword] = useState(SHOW_DEMO_ACCOUNTS ? 'Password@123' : '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
      toast.success('Welcome back to Meridian HRMS');
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-white">
      {/* Left Brand Showcase */}
      <div className="hidden lg:flex lg:col-span-6 bg-slate-900 text-white p-12 flex-col justify-between relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, #14b8a6 0%, transparent 45%), radial-gradient(circle at 80% 80%, #0284c7 0%, transparent 40%)',
          }}
        />
        <div className="relative flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-teal-600 flex items-center justify-center font-display font-extrabold text-lg">
            M
          </div>
          <div>
            <p className="font-display font-bold text-lg leading-tight">Meridian HRMS</p>
            <p className="text-xs text-slate-400">Enterprise Employee Lifecycle Platform</p>
          </div>
        </div>

        <div className="relative max-w-md space-y-6">
          <h1 className="text-4xl font-display font-bold tracking-tight leading-[1.15]">
            Run every stage of your workforce from one clean control plane.
          </h1>
          <p className="text-slate-300 text-sm leading-relaxed">
            Powered by Express.js, Prisma ORM, PostgreSQL, and JWT RBAC — built to adapt dynamically to custom weekends, holiday calendars, shift rosters, overdrawn leave quotas, and automated payroll runs.
          </p>
          <div className="grid grid-cols-2 gap-4 pt-2">
            {[
              { icon: ShieldCheck, title: 'Granular RBAC', sub: 'Roles & permission matrix' },
              { icon: CalendarDays, title: 'Dynamic Policies', sub: 'Custom weekends & holidays' },
              { icon: Clock3, title: 'Smart Attendance', sub: 'Overnight shifts & OT rules' },
              { icon: Users, title: 'Full Lifecycle', sub: 'Hire to exit & payroll' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="rounded-xl bg-white/5 border border-white/10 p-3.5">
                  <Icon className="h-4 w-4 text-teal-400 mb-2" />
                  <p className="text-xs font-semibold text-white">{item.title}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{item.sub}</p>
                </div>
              );
            })}
          </div>
        </div>

        <p className="relative text-xs text-slate-500">
          PostgreSQL · Prisma ORM · JWT Access & Refresh Rotation
        </p>
      </div>

      {/* Right Login Form */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-12 bg-slate-50">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden flex items-center gap-2.5 mb-2">
            <div className="h-9 w-9 rounded-lg bg-teal-700 text-white font-display font-extrabold flex items-center justify-center">
              M
            </div>
            <span className="font-display font-bold text-slate-900 text-lg">Meridian HRMS</span>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-sm">
            <h2 className="text-2xl font-display font-bold text-slate-900">Sign in</h2>
            <p className="text-sm text-slate-500 mt-1">
              Enter your corporate credentials to access the workspace.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {error && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                  {error}
                </div>
              )}
              <Field label="Work Email" required>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  required
                />
              </Field>
              <Field label="Password" required>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
              </Field>
              <Button type="submit" loading={submitting} className="w-full" size="lg">
                Sign in to Workspace
              </Button>
            </form>
            <div className="mt-5 pt-4 border-t border-slate-100 text-center">
              <Link to="/careers" className="text-xs font-medium text-teal-700 hover:underline">
                Looking for a job? View Open Positions →
              </Link>
            </div>
          </div>

          {SHOW_DEMO_ACCOUNTS && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Seeded Demo Roles
              </p>
              <span className="text-[11px] font-mono text-slate-500">Password@123</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword('Password@123');
                  }}
                  className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                    email === acc.email
                      ? 'border-teal-600 bg-teal-50/70'
                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-800">{acc.label}</p>
                  <p className="text-[10px] text-slate-500 truncate">{acc.desc}</p>
                </button>
              ))}
            </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
