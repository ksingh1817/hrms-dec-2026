import React, { useCallback, useEffect, useState } from 'react';
import { Check, DollarSign, Download, FileText, Play, Plus, Trash2 } from 'lucide-react';
import { api, downloadAuthenticatedFile } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatCurrency, formatDate, getCurrentPeriod, MONTHS, statusBadgeVariant } from '../lib/format.js';
import { Pagination } from '../components/Pagination.jsx';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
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
  const cur = getCurrentPeriod();

  const [tab, setTab] = useState(canReadAll ? 'runs' : 'payslips');
  const [runs, setRuns] = useState([]);
  const [runsMeta, setRunsMeta] = useState(null);
  const [runsPage, setRunsPage] = useState(1);
  const [runsLimit, setRunsLimit] = useState(20);
  const [currentWindow, setCurrentWindow] = useState(null);
  const [payslips, setPayslips] = useState([]);
  const [salaries, setSalaries] = useState([]);
  const [components, setComponents] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);

  const [genOpen, setGenOpen] = useState(false);
  const [compModal, setCompModal] = useState(false);
  const [salModal, setSalModal] = useState(false);
  const [runConfirm, setRunConfirm] = useState(null); // { r, action: 'approve'|'pay' }
  const [genForm, setGenForm] = useState({ month: cur.month, year: cur.year });
  const [compForm, setCompForm] = useState({ name: '', code: '', type: 'EARNING', calculationType: 'FIXED', defaultValue: 0 });
  const [salForm, setSalForm] = useState({ employeeId: '', baseSalary: '', effectiveFrom: cur.isoDate, currency });
  const [selectedSlip, setSelectedSlip] = useState(null);
  const [deleteRun, setDeleteRun] = useState(null);

  const exportPayslipsCsv = () => {
    const header = ['Payslip', 'Employee', 'Period', 'WorkingDays', 'PresentDays', 'Gross', 'LOP', 'Overdrawn', 'TotalDeductions', 'NetPay', 'Status'];
    const rows = payslips.map((p) => [
      p.payslipNumber,
      `${p.employee.firstName} ${p.employee.lastName}`,
      `${MONTHS[p.payrollRun.month - 1]} ${p.payrollRun.year}`,
      p.workingDays,
      p.presentDays,
      p.grossEarnings,
      p.lopDeduction,
      p.overdrawnLeaveDeduction,
      p.totalDeductions,
      p.netPay,
      p.status,
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payslips-${cur.isoDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteDraft = async () => {
    if (!deleteRun) return;
    try {
      await api.del(`/payroll/runs/${deleteRun.id}`);
      toast.success(`Deleted draft run ${deleteRun.runCode}`);
      setDeleteRun(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reqs = [api.get(`/payroll/payslips${canReadAll ? '' : '?scope=me'}`)];
      if (canReadAll) {
        reqs.push(api.get(`/payroll/runs?page=${runsPage}&limit=${runsLimit}`), api.get('/payroll/salaries'), api.get('/payroll/components'), api.get('/org/employees?limit=200'));
      }
      const [psRes, rRes, sRes, cRes, eRes] = await Promise.all(reqs);
      setPayslips(psRes.data || []);
      if (rRes) {
        setRuns(rRes.data || []);
        setRunsMeta(rRes.meta || null);
        setCurrentWindow(rRes.currentWindow || null);
      }
      if (sRes) setSalaries(sRes.data || []);
      if (cRes) setComponents(cRes.data || []);
      if (eRes) setEmployees(eRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [canReadAll, runsPage, runsLimit, toast]);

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

  const handleRunAction = async () => {
    if (!runConfirm) return;
    try {
      await api.post(`/payroll/runs/${runConfirm.r.id}/${runConfirm.action}`, {});
      toast.success(`Payroll run ${runConfirm.action === 'approve' ? 'approved' : 'marked as paid'}`);
      setRunConfirm(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setRunConfirm(null);
    }
  };

  const handleCreateComponent = async (e) => {
    e.preventDefault();
    try {
      await api.post('/payroll/components', { ...compForm, defaultValue: Number(compForm.defaultValue) });
      toast.success('Salary component created');
      setCompModal(false);
      setCompForm({ name: '', code: '', type: 'EARNING', calculationType: 'FIXED', defaultValue: 0 });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAssignSalary = async (e) => {
    e.preventDefault();
    try {
      await api.post('/payroll/salaries', {
        ...salForm,
        baseSalary: Number(salForm.baseSalary),
      });
      toast.success('Employee compensation updated');
      setSalModal(false);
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
          <div className="flex gap-2">
            {payslips.length > 0 && (
              <Button variant="secondary" onClick={exportPayslipsCsv}>
                <Download className="h-4 w-4" /> Export CSV
              </Button>
            )}
            {canManage && (
              <Button onClick={() => setGenOpen(true)}>
                <Play className="h-4 w-4" /> Run Payroll
              </Button>
            )}
          </div>
        }
      />

      {canReadAll && currentWindow && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs text-teal-900 flex flex-wrap items-center gap-4">
          <span>
            <strong>Policy Schedule:</strong> Cutoff day {currentWindow.cutoffDay} ({formatDate(currentWindow.cutoffDate)})
          </span>
          <span>
            <strong>Scheduled Pay Date:</strong> {formatDate(currentWindow.payDate)}
          </span>
        </div>
      )}

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          ...(canReadAll ? [{ id: 'runs', label: 'Payroll Runs', count: runsMeta?.total ?? runs.length }] : []),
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
            <div className="overflow-x-auto">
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
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="xs" variant="subtle" onClick={() => setRunConfirm({ r, action: 'approve' })}>
                            <Check className="h-3.5 w-3.5" /> Approve
                          </Button>
                          <Button size="xs" variant="ghost" aria-label="Delete draft run" onClick={() => setDeleteRun(r)}>
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        </div>
                      )}
                      {canManage && r.status === 'APPROVED' && (
                        <Button size="xs" onClick={() => setRunConfirm({ r, action: 'pay' })}>
                          Mark Paid
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              meta={runsMeta}
              loading={loading}
              label="payroll runs"
              onPageChange={setRunsPage}
              onPageSizeChange={(sz) => { setRunsLimit(sz); setRunsPage(1); }}
            />
            </div>
          )}
        </Card>
      ) : tab === 'payslips' ? (
        <Card className="overflow-hidden">
          {payslips.length === 0 ? (
            <EmptyState icon={FileText} title="No payslips generated yet" />
          ) : (
            <div className="overflow-x-auto">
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
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={`Download ${ps.payslipNumber} PDF`}
                          onClick={async () => {
                            try {
                              await downloadAuthenticatedFile(`/documents/payslips/${ps.id}/pdf`, `${ps.payslipNumber}.pdf`);
                              toast.success(`Downloaded ${ps.payslipNumber}.pdf`);
                            } catch (err) {
                              toast.error(err.message);
                            }
                          }}
                        >
                          <Download className="h-3.5 w-3.5 text-teal-700" /> PDF
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => setSelectedSlip(ps)}>
                          <FileText className="h-3.5 w-3.5" /> View
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              meta={runsMeta}
              loading={loading}
              label="payroll runs"
              onPageChange={setRunsPage}
              onPageSizeChange={(sz) => { setRunsLimit(sz); setRunsPage(1); }}
            />
            </div>
          )}
        </Card>
      ) : tab === 'salaries' ? (
        <div className="space-y-4">
          {canManage && (
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setSalModal(true)}>
                <Plus className="h-4 w-4" /> Assign / Update Salary
              </Button>
            </div>
          )}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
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
            </div>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          {canManage && (
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setCompModal(true)}>
                <Plus className="h-4 w-4" /> New Component
              </Button>
            </div>
          )}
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
        </div>
      )}

      <ConfirmDialog
        open={Boolean(runConfirm)}
        onClose={() => setRunConfirm(null)}
        onConfirm={handleRunAction}
        title={runConfirm?.action === 'approve' ? 'Approve Payroll Run?' : 'Mark Payroll as Paid?'}
        message={
          runConfirm
            ? runConfirm.action === 'approve'
              ? `Finalize ${runConfirm.r.runCode} (${formatCurrency(runConfirm.r.totalNet, currency)}) for ${runConfirm.r.employeeCount} employee(s)? Draft runs cannot be deleted after approval.`
              : `Mark ${runConfirm.r.runCode} as PAID and record any deducted asset damage fees as settled?`
            : ''
        }
        confirmLabel={runConfirm?.action === 'approve' ? 'Approve Run' : 'Mark Paid'}
        variant="primary"
      />

      <Modal
        open={compModal}
        onClose={() => setCompModal(false)}
        title="New Salary Component"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCompModal(false)}>Cancel</Button>
            <Button type="submit" form="comp-form">Save Component</Button>
          </>
        }
      >
        <form id="comp-form" onSubmit={handleCreateComponent} className="grid grid-cols-2 gap-4">
          <Field label="Name" required><Input value={compForm.name} onChange={(e) => setCompForm({ ...compForm, name: e.target.value })} required /></Field>
          <Field label="Code" required><Input value={compForm.code} onChange={(e) => setCompForm({ ...compForm, code: e.target.value })} placeholder="BONUS" required /></Field>
          <Field label="Type">
            <Select value={compForm.type} onChange={(e) => setCompForm({ ...compForm, type: e.target.value })}>
              <option value="EARNING">Earning</option>
              <option value="DEDUCTION">Deduction</option>
            </Select>
          </Field>
          <Field label="Calculation">
            <Select value={compForm.calculationType} onChange={(e) => setCompForm({ ...compForm, calculationType: e.target.value })}>
              <option value="FIXED">Fixed Amount</option>
              <option value="PERCENT_OF_BASIC">% of Basic</option>
            </Select>
          </Field>
          <div className="col-span-2">
            <Field label={compForm.calculationType === 'PERCENT_OF_BASIC' ? 'Default Percentage (%)' : `Default Amount (${currency})`} required>
              <Input type="number" step="0.01" min="0" value={compForm.defaultValue} onChange={(e) => setCompForm({ ...compForm, defaultValue: e.target.value })} required />
            </Field>
          </div>
        </form>
      </Modal>

      <Modal
        open={salModal}
        onClose={() => setSalModal(false)}
        title="Assign / Update Employee Salary"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSalModal(false)}>Cancel</Button>
            <Button type="submit" form="sal-form">Save Compensation</Button>
          </>
        }
      >
        <form id="sal-form" onSubmit={handleAssignSalary} className="space-y-4">
          <Field label="Employee" required>
            <Select value={salForm.employeeId} onChange={(e) => setSalForm({ ...salForm, employeeId: e.target.value })} required>
              <option value="">Select employee</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeCode})</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Monthly Basic (${currency})`} required>
              <Input type="number" step="0.01" min="0" value={salForm.baseSalary} onChange={(e) => setSalForm({ ...salForm, baseSalary: e.target.value })} required />
            </Field>
            <Field label="Effective From" required>
              <Input type="date" value={salForm.effectiveFrom} onChange={(e) => setSalForm({ ...salForm, effectiveFrom: e.target.value })} required />
            </Field>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteRun)}
        onClose={() => setDeleteRun(null)}
        onConfirm={handleDeleteDraft}
        title="Delete Draft Payroll Run?"
        message={deleteRun ? `Remove draft run ${deleteRun.runCode} so you can regenerate after updating attendance or leaves?` : ''}
        confirmLabel="Delete Draft"
        variant="danger"
      />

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
