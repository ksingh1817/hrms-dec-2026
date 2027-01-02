import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeIndianRupee,
  Calculator,
  Check,
  Download,
  Landmark,
  Plus,
  Receipt,
  Trash2,
  X,
} from 'lucide-react';
import { api, downloadAuthenticatedFile } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatCurrency, formatDate, getCurrentPeriod, humanize, statusBadgeVariant } from '../lib/format.js';
import { Pagination } from '../components/Pagination.jsx';
import { FileUploader } from '../components/FileUploader.jsx';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui.jsx';

const STATES = ['MH', 'KA', 'TS', 'TN', 'WB', 'GJ', 'DL'];

export function FinancePage() {
  const { user, hasPermission, policy } = useAuth();
  const canManage = hasPermission('payroll:manage');
  const canReadAll = hasPermission('payroll:read_all') || canManage;
  const currency = policy?.currency || 'INR';
  const toast = useToast();
  const cur = getCurrentPeriod();

  const [tab, setTab] = useState('expenses');
  const [loading, setLoading] = useState(true);

  const [varPay, setVarPay] = useState([]);
  const [varMeta, setVarMeta] = useState(null);
  const [varPage, setVarPage] = useState(1);

  const [expenses, setExpenses] = useState([]);
  const [expMeta, setExpMeta] = useState(null);
  const [expPage, setExpPage] = useState(1);
  const [expCategories, setExpCategories] = useState([]);

  const [loans, setLoans] = useState([]);
  const [loanMeta, setLoanMeta] = useState(null);
  const [loanPage, setLoanPage] = useState(1);

  const [runs, setRuns] = useState([]);
  const [bankExports, setBankExports] = useState([]);
  const [exportMeta, setExportMeta] = useState(null);
  const [exportPage, setExportPage] = useState(1);
  const [neftRunId, setNeftRunId] = useState('');
  const [neftDebitAcct, setNeftDebitAcct] = useState('');

  const [employees, setEmployees] = useState([]);
  const [taxConfigs, setTaxConfigs] = useState([]);
  const [taxRefDefault, setTaxRefDefault] = useState(false);
  const [taxCalcForm, setTaxCalcForm] = useState({
    monthlyBase: 50000,
    monthlyGross: 100000,
    financialYear: '2026-27',
    regime: 'NEW',
    state: 'MH',
    pfOptIn: true,
    esiOptIn: true,
    declared80C: 0,
    declared80D: 0,
    declaredHra: 0,
  });
  const [taxPreview, setTaxPreview] = useState(null);

  const [varModal, setVarModal] = useState(false);
  const [varForm, setVarForm] = useState({ employeeId: '', type: 'BONUS', title: '', amount: '', month: cur.month, year: cur.year, isTaxable: true });
  const [catModal, setCatModal] = useState(false);
  const [catForm, setCatForm] = useState({ name: '', code: '', maxAmount: '', requiresReceipt: true });
  const [expModal, setExpModal] = useState(false);
  const [expForm, setExpForm] = useState({ categoryId: '', title: '', expenseDate: cur.isoDate, amount: '', currency, description: '', receiptFile: null });
  const [loanModal, setLoanModal] = useState(false);
  const [loanForm, setLoanForm] = useState({ type: 'LOAN', principalAmount: '', annualInterestRate: 0, tenureMonths: 12, reason: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const reqs = [
        api.get(`/finance/expenses?page=${expPage}&limit=15`),
        api.get('/finance/expenses/categories'),
        api.get(`/finance/loans?page=${loanPage}&limit=15`),
        api.get('/finance/tax/configs'),
      ];
      if (canReadAll) {
        reqs.push(
          api.get(`/finance/variable-pay?page=${varPage}&limit=15`),
          api.get(`/finance/bank-exports?page=${exportPage}&limit=15`),
          api.get('/payroll/runs?limit=30'),
          api.get('/org/employees?limit=200')
        );
      }
      const [expRes, catRes, loanRes, taxRes, varRes, expBatchRes, runsRes, empRes] = await Promise.all(reqs);
      setExpenses(expRes.data || []);
      setExpMeta(expRes.meta || null);
      const cats = catRes.data || [];
      setExpCategories(cats);
      if (cats.length) setExpForm((p) => (p.categoryId ? p : { ...p, categoryId: cats[0].id }));
      setLoans(loanRes.data || []);
      setLoanMeta(loanRes.meta || null);
      setTaxConfigs(taxRes.data || []);
      setTaxRefDefault(Boolean(taxRes.usingReferenceDefault));
      if (varRes) {
        setVarPay(varRes.data || []);
        setVarMeta(varRes.meta || null);
      }
      if (expBatchRes) {
        setBankExports(expBatchRes.data || []);
        setExportMeta(expBatchRes.meta || null);
      }
      if (runsRes) setRuns((runsRes.data || []).filter((r) => ['APPROVED', 'PAID'].includes(r.status)));
      if (empRes) setEmployees(empRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [canReadAll, varPage, expPage, loanPage, exportPage, toast]);

  useEffect(() => { load(); }, [load]);

  const handleSaveVarPay = async (e) => {
    e.preventDefault();
    try {
      await api.post('/finance/variable-pay', {
        ...varForm,
        amount: Number(varForm.amount),
        month: Number(varForm.month),
        year: Number(varForm.year),
      });
      toast.success('Variable pay item added');
      setVarModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateCategory = async (e) => {
    e.preventDefault();
    try {
      await api.post('/finance/expenses/categories', {
        ...catForm,
        maxAmount: catForm.maxAmount ? Number(catForm.maxAmount) : null,
      });
      toast.success('Expense category created');
      setCatModal(false);
      setCatForm({ name: '', code: '', maxAmount: '', requiresReceipt: true });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSubmitExpense = async (e) => {
    e.preventDefault();
    try {
      await api.post('/finance/expenses', {
        categoryId: expForm.categoryId,
        title: expForm.title,
        description: expForm.description || null,
        expenseDate: expForm.expenseDate,
        amount: Number(expForm.amount),
        currency: expForm.currency || currency,
        receiptFileId: expForm.receiptFile?.id || null,
        receiptUrl: expForm.receiptFile?.secureUrl || null,
      });
      toast.success('Expense claim submitted');
      setExpModal(false);
      setExpForm((p) => ({ ...p, title: '', amount: '', description: '', receiptFile: null }));
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRequestLoan = async (e) => {
    e.preventDefault();
    try {
      await api.post('/finance/loans', {
        ...loanForm,
        principalAmount: Number(loanForm.principalAmount),
        annualInterestRate: Number(loanForm.annualInterestRate || 0),
        tenureMonths: Number(loanForm.tenureMonths),
      });
      toast.success('Loan / advance request submitted');
      setLoanModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleGenerateNeft = async (e) => {
    e.preventDefault();
    if (!neftRunId) return;
    try {
      const res = await downloadAuthenticatedFile('/finance/bank-exports/neft', 'neft-export.csv', {
        method: 'POST',
        body: { payrollRunId: neftRunId, debitAccountNumber: neftDebitAcct || '000000000000' },
      });
      toast.success(`Downloaded ${res.filename}`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleTaxPreview = async () => {
    try {
      const res = await api.post('/finance/tax/preview', {
        ...taxCalcForm,
        monthlyBase: Number(taxCalcForm.monthlyBase),
        monthlyGross: Number(taxCalcForm.monthlyGross),
        declared80C: Number(taxCalcForm.declared80C || 0),
        declared80D: Number(taxCalcForm.declared80D || 0),
        declaredHra: Number(taxCalcForm.declaredHra || 0),
      });
      setTaxPreview(res.data);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSaveMyTaxProfile = async () => {
    if (!user?.employeeId) {
      toast.error('No employee profile linked to save declaration');
      return;
    }
    try {
      await api.put(`/finance/tax/profiles/${user.employeeId}`, {
        financialYear: taxCalcForm.financialYear,
        regime: taxCalcForm.regime,
        state: taxCalcForm.state,
        pfOptIn: taxCalcForm.pfOptIn,
        esiOptIn: taxCalcForm.esiOptIn,
        declared80C: Number(taxCalcForm.declared80C || 0),
        declared80D: Number(taxCalcForm.declared80D || 0),
        declaredHra: Number(taxCalcForm.declaredHra || 0),
      });
      toast.success(`Saved FY ${taxCalcForm.financialYear} tax declaration (${taxCalcForm.regime})`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Finance, Expenses & India Tax"
        subtitle="Manage variable pay, receipt-backed reimbursements, loans/advances, India NEFT disbursement exports, and statutory tax regimes."
        actions={
          <div className="flex flex-wrap gap-2">
            {user?.employeeId && (
              <>
                <Button variant="secondary" onClick={() => setLoanModal(true)}>
                  <Landmark className="h-4 w-4" /> Request Loan
                </Button>
                <Button onClick={() => setExpModal(true)}>
                  <Receipt className="h-4 w-4" /> Submit Expense
                </Button>
              </>
            )}
          </div>
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'expenses', label: 'Expense Claims', count: expMeta?.total ?? expenses.length },
          { id: 'loans', label: 'Loans & Advances', count: loanMeta?.total ?? loans.length },
          ...(canReadAll ? [{ id: 'variable', label: 'Variable Pay', count: varMeta?.total ?? varPay.length }] : []),
          ...(canReadAll ? [{ id: 'neft', label: 'India NEFT Exports', count: exportMeta?.total ?? bankExports.length }] : []),
          { id: 'tax', label: 'India Tax & Statutory' },
        ]}
      />

      {loading ? (
        <LoadingState />
      ) : tab === 'expenses' ? (
        <div className="space-y-3">
          {canManage && (
            <div className="flex justify-end">
              <Button size="sm" variant="secondary" onClick={() => setCatModal(true)}>
                <Plus className="h-4 w-4" /> Expense Category
              </Button>
            </div>
          )}
          <Card className="overflow-hidden">
            {expenses.length === 0 ? (
              <EmptyState icon={Receipt} title="No expense claims yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="px-5 py-3">Claim</th>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Category / Date</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Receipt</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expenses.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3">
                          <p className="text-xs font-semibold text-slate-900">{c.title}</p>
                          <p className="text-[11px] font-mono text-slate-500">{c.claimNumber}</p>
                        </td>
                        <td className="px-4 py-3 text-xs">{c.employee.firstName} {c.employee.lastName}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">{c.category.name} · {formatDate(c.expenseDate)}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900">{formatCurrency(c.amount, c.currency)}</td>
                        <td className="px-4 py-3 text-xs">
                          {(c.receiptFile?.secureUrl || c.receiptUrl) ? (
                            <a href={c.receiptFile?.secureUrl || c.receiptUrl} target="_blank" rel="noreferrer" className="text-teal-700 hover:underline">
                              View receipt
                            </a>
                          ) : '—'}
                        </td>
                        <td className="px-4 py-3"><Badge variant={statusBadgeVariant(c.status)}>{c.status}</Badge></td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1">
                            {canManage && c.status === 'PENDING' && c.employeeId !== user?.employeeId && (
                              <>
                                <Button size="xs" variant="subtle" onClick={async () => { await api.post(`/finance/expenses/${c.id}/review`, { action: 'APPROVE' }); await load(); }}>
                                  <Check className="h-3.5 w-3.5" /> Approve
                                </Button>
                                <Button size="xs" variant="ghost" onClick={async () => { await api.post(`/finance/expenses/${c.id}/review`, { action: 'REJECT' }); await load(); }}>
                                  <X className="h-3.5 w-3.5 text-rose-600" />
                                </Button>
                              </>
                            )}
                            {canManage && c.status === 'APPROVED' && (
                              <Button size="xs" variant="secondary" onClick={async () => { await api.post(`/finance/expenses/${c.id}/mark-paid`); await load(); }}>
                                Mark Paid
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination meta={expMeta} loading={loading} label="claims" onPageChange={setExpPage} />
              </div>
            )}
          </Card>
        </div>
      ) : tab === 'loans' ? (
        <Card className="overflow-hidden">
          {loans.length === 0 ? (
            <EmptyState icon={Landmark} title="No loans or salary advances" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Loan # / Type</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Principal / Tenure</th>
                    <th className="px-4 py-3">EMI</th>
                    <th className="px-4 py-3">Outstanding</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loans.map((ln) => (
                    <tr key={ln.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3">
                        <p className="text-xs font-mono font-semibold text-slate-800">{ln.loanNumber}</p>
                        <p className="text-[11px] text-slate-500">{humanize(ln.type)}</p>
                      </td>
                      <td className="px-4 py-3 text-xs">{ln.employee.firstName} {ln.employee.lastName}</td>
                      <td className="px-4 py-3 text-xs">{formatCurrency(ln.principalAmount, currency)} · {ln.tenureMonths}m</td>
                      <td className="px-4 py-3 text-xs font-medium">{formatCurrency(ln.monthlyInstallment, currency)}</td>
                      <td className="px-4 py-3 text-xs font-semibold text-rose-700">{formatCurrency(ln.outstandingBalance, currency)}</td>
                      <td className="px-4 py-3"><Badge variant={statusBadgeVariant(ln.status)}>{ln.status}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1">
                          {canManage && ln.status === 'PENDING' && ln.employeeId !== user?.employeeId && (
                            <>
                              <Button size="xs" variant="subtle" onClick={async () => { await api.post(`/finance/loans/${ln.id}/review`, { action: 'APPROVE' }); await load(); }}>
                                Approve
                              </Button>
                              <Button size="xs" variant="ghost" onClick={async () => { await api.post(`/finance/loans/${ln.id}/review`, { action: 'REJECT' }); await load(); }}>
                                Reject
                              </Button>
                            </>
                          )}
                          {canManage && ln.status === 'ACTIVE' && ln.outstandingBalance > 0 && (
                            <Button size="xs" variant="secondary" onClick={async () => { await api.post(`/finance/loans/${ln.id}/early-settle`); await load(); }}>
                              Early Settle
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination meta={loanMeta} loading={loading} label="loans" onPageChange={setLoanPage} />
            </div>
          )}
        </Card>
      ) : tab === 'variable' ? (
        <div className="space-y-3">
          {canManage && (
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setVarModal(true)}>
                <Plus className="h-4 w-4" /> Add Variable Pay
              </Button>
            </div>
          )}
          <Card className="overflow-hidden">
            {varPay.length === 0 ? (
              <EmptyState icon={BadgeIndianRupee} title="No variable pay items yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="px-5 py-3">Title / Type</th>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {varPay.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3">
                          <p className="text-xs font-semibold text-slate-900">{v.title}</p>
                          <p className="text-[11px] text-slate-500">{humanize(v.type)} · {v.isTaxable ? 'Taxable' : 'Non-taxable'}</p>
                        </td>
                        <td className="px-4 py-3 text-xs">{v.employee.firstName} {v.employee.lastName}</td>
                        <td className="px-4 py-3 text-xs">{v.month}/{v.year}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900">{formatCurrency(v.amount, currency)}</td>
                        <td className="px-4 py-3"><Badge variant={statusBadgeVariant(v.status)}>{v.status}</Badge></td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1">
                            {canManage && v.status === 'PENDING' && v.employeeId !== user?.employeeId && (
                              <>
                                <Button size="xs" variant="subtle" onClick={async () => { await api.post(`/finance/variable-pay/${v.id}/review`, { action: 'APPROVE' }); await load(); }}>
                                  Approve
                                </Button>
                                <Button size="xs" variant="ghost" onClick={async () => { await api.post(`/finance/variable-pay/${v.id}/review`, { action: 'REJECT' }); await load(); }}>
                                  Reject
                                </Button>
                              </>
                            )}
                            {canManage && v.status !== 'PAID' && (
                              <Button size="xs" variant="ghost" onClick={async () => { await api.del(`/finance/variable-pay/${v.id}`); await load(); }}>
                                <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination meta={varMeta} loading={loading} label="variable pay items" onPageChange={setVarPage} />
              </div>
            )}
          </Card>
        </div>
      ) : tab === 'neft' ? (
        <div className="space-y-4">
          {canManage && (
            <Card className="p-5">
              <form onSubmit={handleGenerateNeft} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-5">
                  <Field label="Approved / Paid Payroll Run" required>
                    <Select value={neftRunId} onChange={(e) => setNeftRunId(e.target.value)} required>
                      <option value="">Select run</option>
                      {runs.map((r) => (
                        <option key={r.id} value={r.id}>{r.runCode} ({r.status} · {r.employeeCount} emp)</option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="md:col-span-4">
                  <Field label="Company Debit Account (masked in logs)">
                    <Input value={neftDebitAcct} onChange={(e) => setNeftDebitAcct(e.target.value)} placeholder="Optional debit acct #" />
                  </Field>
                </div>
                <div className="md:col-span-3">
                  <Button type="submit" className="w-full">
                    <Download className="h-4 w-4" /> Export NEFT CSV
                  </Button>
                </div>
              </form>
            </Card>
          )}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Batch Code</th>
                    <th className="px-4 py-3">Payroll Run</th>
                    <th className="px-4 py-3">Records / Total</th>
                    <th className="px-4 py-3">Reconciliation</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bankExports.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-800">{b.batchCode}</td>
                      <td className="px-4 py-3 text-xs">{b.payrollRun.runCode}</td>
                      <td className="px-4 py-3 text-xs">{b.recordCount} · {formatCurrency(b.totalAmount, 'INR')}</td>
                      <td className="px-4 py-3"><Badge variant={b.reconciliationStatus === 'RECONCILED' ? 'success' : 'warning'}>{b.reconciliationStatus}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        {canManage && b.reconciliationStatus !== 'RECONCILED' && (
                          <Button size="xs" variant="secondary" onClick={async () => { await api.patch(`/finance/bank-exports/${b.id}/reconcile`, { reconciliationStatus: 'RECONCILED' }); await load(); }}>
                            Mark Reconciled
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination meta={exportMeta} loading={loading} label="export batches" onPageChange={setExportPage} />
            </div>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <p className="font-semibold">Legal Notice — Validate Statutory Rates Before Filing</p>
              <p className="mt-0.5">
                {taxRefDefault ? 'Using reference FY 2026-27 defaults until an admin saves a database IndiaTaxConfig. ' : ''}
                Income tax slabs, 87A rebate, surcharge, cess, EPF, ESI, and state PT rates must be verified against official government publications and a qualified CA before live payroll filing.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Card className="lg:col-span-6">
              <CardHeader title="India Tax Declaration & Simulator" subtitle={`Active configs: ${taxConfigs.map((c) => c.financialYear).join(', ')}`} />
              <div className="p-5 grid grid-cols-2 gap-3">
                <Field label="Monthly Basic (INR)"><Input type="number" value={taxCalcForm.monthlyBase} onChange={(e) => setTaxCalcForm({ ...taxCalcForm, monthlyBase: e.target.value })} /></Field>
                <Field label="Monthly Gross (INR)"><Input type="number" value={taxCalcForm.monthlyGross} onChange={(e) => setTaxCalcForm({ ...taxCalcForm, monthlyGross: e.target.value })} /></Field>
                <Field label="Tax Regime">
                  <Select value={taxCalcForm.regime} onChange={(e) => setTaxCalcForm({ ...taxCalcForm, regime: e.target.value })}>
                    <option value="NEW">New Regime</option>
                    <option value="OLD">Old Regime</option>
                  </Select>
                </Field>
                <Field label="State (PT)">
                  <Select value={taxCalcForm.state} onChange={(e) => setTaxCalcForm({ ...taxCalcForm, state: e.target.value })}>
                    {STATES.map((st) => <option key={st} value={st}>{st}</option>)}
                  </Select>
                </Field>
                {taxCalcForm.regime === 'OLD' && (
                  <>
                    <Field label="80C Declared (max 1.5L)"><Input type="number" value={taxCalcForm.declared80C} onChange={(e) => setTaxCalcForm({ ...taxCalcForm, declared80C: e.target.value })} /></Field>
                    <Field label="80D Declared (max 1L)"><Input type="number" value={taxCalcForm.declared80D} onChange={(e) => setTaxCalcForm({ ...taxCalcForm, declared80D: e.target.value })} /></Field>
                    <Field label="HRA Exemption"><Input type="number" value={taxCalcForm.declaredHra} onChange={(e) => setTaxCalcForm({ ...taxCalcForm, declaredHra: e.target.value })} /></Field>
                  </>
                )}
                <div className="col-span-2 flex flex-wrap gap-3 pt-2">
                  <Button variant="secondary" onClick={handleTaxPreview}>
                    <Calculator className="h-4 w-4" /> Simulate Tax
                  </Button>
                  {user?.employeeId && (
                    <Button onClick={handleSaveMyTaxProfile}>Save My Declaration</Button>
                  )}
                </div>
              </div>
            </Card>

            <Card className="lg:col-span-6">
              <CardHeader title="Statutory Breakdown Preview" />
              <div className="p-5 text-xs space-y-2.5">
                {!taxPreview ? (
                  <p className="text-slate-400">Click "Simulate Tax" to compute EPF, ESI, state PT, surcharge, cess, and monthly TDS.</p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-xl p-3">
                      <div><span className="text-slate-500">Annual Taxable Income:</span> <strong className="block text-sm text-slate-900">{formatCurrency(taxPreview.taxableIncome, 'INR')}</strong></div>
                      <div><span className="text-slate-500">Annual Income Tax:</span> <strong className="block text-sm text-rose-700">{formatCurrency(taxPreview.annualTax, 'INR')}</strong></div>
                      <div><span className="text-slate-500">Monthly TDS:</span> <strong className="block text-sm text-slate-900">{formatCurrency(taxPreview.monthlyTds, 'INR')}</strong></div>
                      <div><span className="text-slate-500">Total Employee Statutory/mo:</span> <strong className="block text-sm text-rose-700">{formatCurrency(taxPreview.totalEmployeeStatutory, 'INR')}</strong></div>
                    </div>
                    <div className="divide-y divide-slate-100">
                      <div className="py-1.5 flex justify-between"><span>EPF (Employee / Employer)</span><span className="font-mono">{formatCurrency(taxPreview.epfEmployee, 'INR')} / {formatCurrency(taxPreview.epfEmployer, 'INR')}</span></div>
                      <div className="py-1.5 flex justify-between"><span>ESI ({taxPreview.esiEligible ? 'Eligible' : 'Above ceiling'})</span><span className="font-mono">{formatCurrency(taxPreview.esiEmployee, 'INR')} / {formatCurrency(taxPreview.esiEmployer, 'INR')}</span></div>
                      <div className="py-1.5 flex justify-between"><span>Professional Tax ({taxPreview.state})</span><span className="font-mono">{formatCurrency(taxPreview.professionalTax, 'INR')}</span></div>
                      <div className="py-1.5 flex justify-between"><span>Rebate 87A / Surcharge / Cess</span><span className="font-mono">{formatCurrency(taxPreview.rebate87a, 'INR')} / {formatCurrency(taxPreview.surcharge, 'INR')} / {formatCurrency(taxPreview.cess, 'INR')}</span></div>
                    </div>
                  </>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Variable Pay Modal */}
      <Modal open={varModal} onClose={() => setVarModal(false)} title="Add Variable Pay Item" footer={<><Button variant="secondary" onClick={() => setVarModal(false)}>Cancel</Button><Button type="submit" form="var-form">Save</Button></>}>
        <form id="var-form" onSubmit={handleSaveVarPay} className="space-y-3">
          <Field label="Employee" required>
            <Select value={varForm.employeeId} onChange={(e) => setVarForm({ ...varForm, employeeId: e.target.value })} required>
              <option value="">Select employee</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeCode})</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={varForm.type} onChange={(e) => setVarForm({ ...varForm, type: e.target.value })}>{['BONUS', 'INCENTIVE', 'COMMISSION', 'ARREARS', 'RETROACTIVE', 'ONE_TIME'].map((t) => <option key={t} value={t}>{humanize(t)}</option>)}</Select></Field>
            <Field label="Amount" required><Input type="number" min="1" value={varForm.amount} onChange={(e) => setVarForm({ ...varForm, amount: e.target.value })} required /></Field>
            <Field label="Month"><Input type="number" min="1" max="12" value={varForm.month} onChange={(e) => setVarForm({ ...varForm, month: e.target.value })} /></Field>
            <Field label="Year"><Input type="number" value={varForm.year} onChange={(e) => setVarForm({ ...varForm, year: e.target.value })} /></Field>
          </div>
          <Field label="Title" required><Input value={varForm.title} onChange={(e) => setVarForm({ ...varForm, title: e.target.value })} required /></Field>
        </form>
      </Modal>

      {/* Expense Category Modal */}
      <Modal open={catModal} onClose={() => setCatModal(false)} title="Create Expense Category" footer={<><Button variant="secondary" onClick={() => setCatModal(false)}>Cancel</Button><Button type="submit" form="exp-cat-form">Save</Button></>}>
        <form id="exp-cat-form" onSubmit={handleCreateCategory} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name" required><Input value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="Travel" required /></Field>
            <Field label="Code" required><Input value={catForm.code} onChange={(e) => setCatForm({ ...catForm, code: e.target.value })} placeholder="TRV" required /></Field>
          </div>
          <Field label="Max Amount (optional)"><Input type="number" value={catForm.maxAmount} onChange={(e) => setCatForm({ ...catForm, maxAmount: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={catForm.requiresReceipt} onChange={(e) => setCatForm({ ...catForm, requiresReceipt: e.target.checked })} /> Receipt upload required</label>
        </form>
      </Modal>

      {/* Submit Expense Modal (Cloudinary Receipt Upload!) */}
      <Modal open={expModal} onClose={() => setExpModal(false)} title="Submit Expense Claim" footer={<><Button variant="secondary" onClick={() => setExpModal(false)}>Cancel</Button><Button type="submit" form="exp-form">Submit Claim</Button></>}>
        <form id="exp-form" onSubmit={handleSubmitExpense} className="space-y-3">
          <Field label="Category" required>
            <Select value={expForm.categoryId} onChange={(e) => setExpForm({ ...expForm, categoryId: e.target.value })} required>
              <option value="">Select category</option>
              {expCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Title" required><Input value={expForm.title} onChange={(e) => setExpForm({ ...expForm, title: e.target.value })} required /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount" required><Input type="number" min="1" step="0.01" value={expForm.amount} onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })} required /></Field>
            <Field label="Expense Date" required><Input type="date" value={expForm.expenseDate} onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })} required /></Field>
          </div>
          <Field label="Receipt Upload (Cloudinary)">
            <FileUploader
              category="EXPENSE_RECEIPT"
              entityType="ExpenseClaim"
              value={expForm.receiptFile}
              onUploaded={(file) => setExpForm({ ...expForm, receiptFile: file })}
              onRemoved={() => setExpForm({ ...expForm, receiptFile: null })}
              label="Upload receipt image or PDF"
            />
          </Field>
          <Field label="Description"><Textarea rows={2} value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} /></Field>
        </form>
      </Modal>

      {/* Request Loan Modal */}
      <Modal open={loanModal} onClose={() => setLoanModal(false)} title="Request Loan / Salary Advance" footer={<><Button variant="secondary" onClick={() => setLoanModal(false)}>Cancel</Button><Button type="submit" form="loan-form">Submit Request</Button></>}>
        <form id="loan-form" onSubmit={handleRequestLoan} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={loanForm.type} onChange={(e) => setLoanForm({ ...loanForm, type: e.target.value })}><option value="LOAN">Employee Loan</option><option value="SALARY_ADVANCE">Salary Advance</option></Select></Field>
            <Field label="Principal Amount" required><Input type="number" min="1" value={loanForm.principalAmount} onChange={(e) => setLoanForm({ ...loanForm, principalAmount: e.target.value })} required /></Field>
            <Field label="Tenure (months)" required><Input type="number" min="1" max="60" value={loanForm.tenureMonths} onChange={(e) => setLoanForm({ ...loanForm, tenureMonths: e.target.value })} required /></Field>
            <Field label="Annual Interest (%)"><Input type="number" step="0.1" min="0" value={loanForm.annualInterestRate} onChange={(e) => setLoanForm({ ...loanForm, annualInterestRate: e.target.value })} /></Field>
          </div>
          <Field label="Reason" required><Textarea rows={2} value={loanForm.reason} onChange={(e) => setLoanForm({ ...loanForm, reason: e.target.value })} required /></Field>
        </form>
      </Modal>
    </div>
  );
}
