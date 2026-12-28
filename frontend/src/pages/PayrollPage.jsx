import React, { useCallback, useEffect, useState } from 'react';
import { Check, DollarSign, FileText, Play } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatCurrency, MONTHS, statusBadgeVariant } from '../lib/format.js';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Tabs,
  useToast,
} from '../components/ui.jsx';

export function PayrollPage() {
  const { hasPermission, policy } = useAuth();
  const canReadAll = hasPermission('payroll:read_all');
  const canManage = hasPermission('payroll:manage');
  const toast = useToast();
  const currency = policy?.currency || 'USD';

  const [tab, setTab] = useState(canReadAll ? 'runs' : 'payslips');
  const [runs, setRuns] = useState([]);
  const [payslips, setPayslips] = useState([]);
  const [salaries, setSalaries] = useState([]);
  const [components, setComponents] = useState([]);
  const [loading, setLoading] = useState(true);

  const [genOpen, setGenOpen] = useState(false);
  const [genForm, setGenForm] = useState({ month: 12, year: 2026 });
  const [selectedSlip, setSelectedSlip] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reqs = [api.get(`/payroll/payslips${canReadAll ? '' : '?scope=me'}`)];
      if (canReadAll) {
        reqs.push(api.get('/payroll/runs'), api.get('/payroll/salaries'), api.get('/payroll/components'));
      }
      const [psRes, rRes, sRes, cRes] = await Promise.all(reqs);
      setPayslips(psRes.data || []);
      if (rRes) setRuns(rRes.data || []);
      if (sRes) setSalaries(sRes.data || []);
      if (cRes) setComponents(cRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [canReadAll, toast]);

  useEffect(() => { load(); }, [load]);

  const handleGenerate = async () => {
    try {
      await api.post('/payroll/runs/generate', {
        month: Number(genForm.month),
        year: Number(genForm.year),
      });
      toast.success(`Payroll generated for ${MONTHS[genForm.month - 1]} ${genForm.year}`);
      setGenOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRunAction = async (id, action) => {
    try {
      await api.post(`/payroll/runs/${id}/${action}`, {});
      toast.success(`Payroll run ${action === 'approve' ? 'approved' : 'marked as paid'}`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Payroll & Payslips"
        subtitle="Automatically integrates attendance overtime, dynamic working days, unpaid LOP, and overdrawn leave deductions."
        actions={
          canManage && (
            <Button onClick={() => setGenOpen(true)}>
              <Play className="h-4 w-4" /> Run Payroll
            </Button>
          )
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          ...(canReadAll ? [{ id: 'runs', label: 'Payroll Runs', count: runs.length }] : []),
          { id: 'payslips', label: 'Payslips', count: payslips.length },
          ...(canReadAll ? [{ id: 'salaries', label: 'Employee Compensation', count: salaries.length }] : []),
          ...(canReadAll ? [{ id: 'components', label: 'Salary Components', count: components.length }] : []),
        ]}
      />

      {loading ? (
        <LoadingState />
      ) : tab === 'runs' ? (
        <Card className="overflow-hidden">
          {runs.length === 0 ? (
            <EmptyState icon={DollarSign} title="No payroll runs yet" />
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Run / Period</th>
                  <th className="px-4 py-3">Employees</th>
                  <th className="px-4 py-3">Gross</th>
                  <th className="px-4 py-3">Deductions</th>
                  <th className="px-4 py-3">Net Pay</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runs.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{MONTHS[r.month - 1]} {r.year}</p>
                      <p className="text-[11px] font-mono text-slate-500">{r.runCode}</p>
                    </td>
                    <td className="px-4 py-3.5 text-xs">{r.employeeCount}</td>
                    <td className="px-4 py-3.5 text-xs font-medium">{formatCurrency(r.totalGross, currency)}</td>
                    <td className="px-4 py-3.5 text-xs text-rose-700">{formatCurrency(r.totalDeductions, currency)}</td>
                    <td className="px-4 py-3.5 font-semibold text-slate-900">{formatCurrency(r.totalNet, currency)}</td>
                    <td className="px-4 py-3.5"><Badge variant={statusBadgeVariant(r.status)}>{r.status}</Badge></td>
                    <td className="px-4 py-3.5 text-right">
                      {canManage && r.status === 'DRAFT' && (
                        <Button size="xs" variant="subtle" onClick={() => handleRunAction(r.id, 'approve')}>
                          <Check className="h-3.5 w-3.5" /> Approve
                        </Button>
                      )}
                      {canManage && r.status === 'APPROVED' && (
                        <Button size="xs" onClick={() => handleRunAction(r.id, 'pay')}>
                          Mark Paid
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ) : tab === 'payslips' ? (
        <Card className="overflow-hidden">
          {payslips.length === 0 ? (
            <EmptyState icon={FileText} title="No payslips generated yet" />
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Payslip</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Period</th>
                  <th className="px-4 py-3">Gross</th>
                  <th className="px-4 py-3">LOP / Overdraw</th>
                  <th className="px-4 py-3">Net Pay</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payslips.map((ps) => (
                  <tr key={ps.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 font-mono text-xs text-slate-700">{ps.payslipNumber}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {ps.employee.firstName} {ps.employee.lastName}
                    </td>
                    <td className="px-4 py-3 text-xs">{MONTHS[ps.payrollRun.month - 1]} {ps.payrollRun.year}</td>
                    <td className="px-4 py-3 text-xs">{formatCurrency(ps.grossEarnings, currency)}</td>
                    <td className="px-4 py-3 text-xs text-rose-700">
                      {ps.lopDeduction + ps.overdrawnLeaveDeduction > 0
                        ? `-${formatCurrency(ps.lopDeduction + ps.overdrawnLeaveDeduction, currency)}`
                        : '—'}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{formatCurrency(ps.netPay, currency)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="xs" variant="ghost" onClick={() => setSelectedSlip(ps)}>
                        <FileText className="h-3.5 w-3.5" /> View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ) : tab === 'salaries' ? (
        <Card className="overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3">Employee</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Monthly Basic</th>
                <th className="px-4 py-3">Components</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {salaries.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-medium text-slate-900">
                    {s.employee.firstName} {s.employee.lastName}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">{s.employee.department?.name || '—'}</td>
                  <td className="px-4 py-3 font-semibold text-slate-900">{formatCurrency(s.baseSalary, s.currency)}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{s.components.length} active components</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {components.map((c) => (
            <Card key={c.id} className="p-5 flex items-start justify-between">
              <div>
                <p className="text-sm font-semibold text-slate-900">{c.name}</p>
                <p className="text-xs font-mono text-slate-500 mt-0.5">{c.code}</p>
                <p className="text-xs text-slate-600 mt-2">
                  {c.calculationType === 'PERCENT_OF_BASIC'
                    ? `${c.defaultValue}% of Basic`
                    : formatCurrency(c.defaultValue, currency)}
                </p>
              </div>
              <Badge variant={c.type === 'EARNING' ? 'success' : 'danger'}>{c.type}</Badge>
            </Card>
          ))}
        </div>
      )}

      {/* Generate Payroll Modal */}
      <Modal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title="Generate Monthly Payroll Run"
        subtitle="Pulls active salaries, working days (excluding custom weekends & holidays), attendance overtime, unpaid LOP & overdrawn leaves."
        footer={
          <>
            <Button variant="secondary" onClick={() => setGenOpen(false)}>Cancel</Button>
            <Button onClick={handleGenerate}>Generate Run</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <Field label="Month">
            <Select value={genForm.month} onChange={(e) => setGenForm({ ...genForm, month: e.target.value })}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </Select>
          </Field>
          <Field label="Year">
            <Select value={genForm.year} onChange={(e) => setGenForm({ ...genForm, year: e.target.value })}>
              {[2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}</option>)}
            </Select>
          </Field>
        </div>
      </Modal>

      {/* Payslip Viewer Modal */}
      <Modal
        open={Boolean(selectedSlip)}
        onClose={() => setSelectedSlip(null)}
        title={selectedSlip ? `Payslip · ${selectedSlip.payslipNumber}` : ''}
        subtitle={
          selectedSlip
            ? `${selectedSlip.employee.firstName} ${selectedSlip.employee.lastName} · ${MONTHS[selectedSlip.payrollRun.month - 1]} ${selectedSlip.payrollRun.year}`
            : ''
        }
        size="lg"
      >
        {selectedSlip && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 rounded-xl p-4 text-xs">
              <div><p className="text-slate-500">Working Days</p><p className="font-semibold text-sm">{selectedSlip.workingDays}</p></div>
              <div><p className="text-slate-500">Present Days</p><p className="font-semibold text-sm">{selectedSlip.presentDays}</p></div>
              <div><p className="text-slate-500">Unpaid / Overdrawn</p><p className="font-semibold text-sm text-rose-700">{selectedSlip.unpaidLeaveDays} / {selectedSlip.overdrawnLeaveDays}d</p></div>
              <div><p className="text-slate-500">Overtime</p><p className="font-semibold text-sm text-teal-700">{selectedSlip.overtimeMinutes} mins</p></div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 uppercase">Earnings</div>
                <div className="divide-y divide-slate-100">
                  {(selectedSlip.earningsBreakdown || []).map((e, i) => (
                    <div key={i} className="px-4 py-2.5 flex justify-between text-xs">
                      <span className="text-slate-700">{e.name}</span>
                      <span className="font-medium text-slate-900">{formatCurrency(e.amount, currency)}</span>
                    </div>
                  ))}
                  <div className="px-4 py-2.5 flex justify-between text-xs font-bold bg-slate-50">
                    <span>Gross Earnings</span>
                    <span>{formatCurrency(selectedSlip.grossEarnings, currency)}</span>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-800 uppercase">Deductions</div>
                <div className="divide-y divide-slate-100">
                  {(selectedSlip.deductionsBreakdown || []).map((d, i) => (
                    <div key={i} className="px-4 py-2.5 flex justify-between text-xs">
                      <span className="text-slate-700">{d.name}</span>
                      <span className="font-medium text-rose-700">{formatCurrency(d.amount, currency)}</span>
                    </div>
                  ))}
                  <div className="px-4 py-2.5 flex justify-between text-xs font-bold bg-slate-50">
                    <span>Total Deductions</span>
                    <span className="text-rose-700">{formatCurrency(selectedSlip.totalDeductions, currency)}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900 text-white p-5 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-300">Net Take-Home Pay</span>
              <span className="text-2xl font-bold font-display">{formatCurrency(selectedSlip.netPay, currency)}</span>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
