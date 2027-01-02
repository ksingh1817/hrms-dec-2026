import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArrowDownToLine,
  CheckCircle2,
  Laptop,
  Package,
  Plus,
  RotateCcw,
  Send,
  Tag,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatCurrency, formatDate, humanize, statusBadgeVariant } from '../lib/format.js';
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
  Select,
  StatCard,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui.jsx';

export function AssetsPage() {
  const { hasPermission, policy } = useAuth();
  const canReadAll = hasPermission('assets:read_all') || hasPermission('assets:manage');
  const canManage = hasPermission('assets:manage');
  const currency = policy?.currency || 'USD';
  const toast = useToast();

  const [tab, setTab] = useState(canReadAll ? 'inventory' : 'my');
  const [summary, setSummary] = useState(null);
  const [assets, setAssets] = useState([]);
  const [assetsMeta, setAssetsMeta] = useState(null);
  const [assetsPage, setAssetsPage] = useState(1);
  const [assetsLimit, setAssetsLimit] = useState(20);
  const [showArchived, setShowArchived] = useState(false);
  const [allocations, setAllocations] = useState([]);
  const [allocMeta, setAllocMeta] = useState(null);
  const [allocPage, setAllocPage] = useState(1);
  const [allocLimit, setAllocLimit] = useState(20);
  const [myAllocations, setMyAllocations] = useState([]);
  const [categories, setCategories] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [assetModal, setAssetModal] = useState(false);
  const [catModal, setCatModal] = useState(false);
  const [allocModal, setAllocModal] = useState(null); // asset to allocate
  const [submitModal, setSubmitModal] = useState(null); // allocation to inspect & accept submission
  const [requestReturnModal, setRequestReturnModal] = useState(null); // employee's own allocation to initiate return

  const [assetForm, setAssetForm] = useState({
    assetTag: '',
    name: '',
    brand: '',
    model: '',
    serialNumber: '',
    categoryId: '',
    purchaseDate: '',
    purchaseCost: '',
    condition: 'NEW',
    location: 'HQ IT Store',
  });
  const [catForm, setCatForm] = useState({ name: '', code: '', requiresSerial: true, depreciationMonths: 36, description: '' });
  const [allocForm, setAllocForm] = useState({ employeeId: '', expectedReturnDate: '', allocationCondition: 'GOOD', accessories: '', allocationNotes: '' });
  const [submitForm, setSubmitForm] = useState({ returnCondition: 'GOOD', damageFee: 0, returnNotes: '', nextAssetStatus: '' });
  const [returnNote, setReturnNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(assetsPage), limit: String(assetsLimit) });
      if (statusFilter) qs.set('status', statusFilter);
      if (search) qs.set('search', search);
      if (showArchived) qs.set('archived', 'true');

      const reqs = [
        api.get('/assets/allocations?scope=me&limit=50'),
        api.get(`/assets/categories${showArchived ? '?archived=true' : ''}`),
      ];
      if (canReadAll) {
        reqs.push(
          api.get('/assets/summary'),
          api.get(`/assets?${qs.toString()}`),
          api.get(`/assets/allocations?page=${allocPage}&limit=${allocLimit}`),
          api.get('/org/employees?limit=200')
        );
      }
      const [myRes, catRes, sumRes, astRes, allAllocRes, empRes] = await Promise.all(reqs);
      setMyAllocations(myRes.data || []);
      const catList = catRes.data || [];
      setCategories(catList);
      if (catList.length) {
        setAssetForm((prev) => (prev.categoryId ? prev : { ...prev, categoryId: catList[0].id }));
      }
      if (sumRes) setSummary(sumRes.data);
      if (astRes) {
        setAssets(astRes.data || []);
        setAssetsMeta(astRes.meta || null);
      }
      if (allAllocRes) {
        setAllocations(allAllocRes.data || []);
        setAllocMeta(allAllocRes.meta || null);
      }
      if (empRes) setEmployees(empRes.data || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [canReadAll, statusFilter, search, assetsPage, assetsLimit, allocPage, allocLimit, showArchived, toast]);

  useEffect(() => {
    const t = setTimeout(load, 150);
    return () => clearTimeout(t);
  }, [load]);

  const handleCreateAsset = async (e) => {
    e.preventDefault();
    try {
      await api.post('/assets', {
        ...assetForm,
        serialNumber: assetForm.serialNumber || null,
        purchaseDate: assetForm.purchaseDate || null,
        purchaseCost: Number(assetForm.purchaseCost || 0),
      });
      toast.success('Asset added to inventory');
      setAssetModal(false);
      setAssetForm((p) => ({ ...p, assetTag: '', name: '', brand: '', model: '', serialNumber: '', purchaseCost: '' }));
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateCategory = async (e) => {
    e.preventDefault();
    try {
      await api.post('/assets/categories', {
        ...catForm,
        depreciationMonths: catForm.depreciationMonths ? Number(catForm.depreciationMonths) : null,
      });
      toast.success('Category created');
      setCatModal(false);
      setCatForm({ name: '', code: '', requiresSerial: true, depreciationMonths: 36, description: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAllocate = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/assets/${allocModal.id}/allocate`, {
        ...allocForm,
        expectedReturnDate: allocForm.expectedReturnDate || null,
      });
      toast.success(`Allocated ${allocModal.assetTag} successfully`);
      setAllocModal(null);
      setAllocForm({ employeeId: '', expectedReturnDate: '', allocationCondition: 'GOOD', accessories: '', allocationNotes: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAcknowledge = async (allocId) => {
    try {
      await api.post(`/assets/allocations/${allocId}/acknowledge`, {});
      toast.success('Receipt acknowledged');
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRequestReturn = async () => {
    try {
      await api.post(`/assets/allocations/${requestReturnModal.id}/request-submission`, {
        submissionNote: returnNote,
      });
      toast.success('Return submission requested — IT/HR will inspect and clear it');
      setRequestReturnModal(null);
      setReturnNote('');
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAcceptSubmission = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/assets/allocations/${submitModal.id}/submit`, {
        returnCondition: submitForm.returnCondition,
        damageFee: Number(submitForm.damageFee || 0),
        returnNotes: submitForm.returnNotes || null,
        nextAssetStatus: submitForm.nextAssetStatus || undefined,
      });
      toast.success(`Submission completed for ${submitModal.asset.assetTag}`);
      setSubmitModal(null);
      setSubmitForm({ returnCondition: 'GOOD', damageFee: 0, returnNotes: '', nextAssetStatus: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Asset Management"
        subtitle="Track hardware inventory, allocate devices to employees, capture receipt acknowledgments, and process submissions/returns."
        actions={
          canManage && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setCatModal(true)}>
                <Tag className="h-4 w-4" /> Category
              </Button>
              <Button onClick={() => setAssetModal(true)}>
                <Plus className="h-4 w-4" /> Add Asset
              </Button>
            </div>
          )
        }
      />

      {canReadAll && summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Total Assets" value={summary.total} sub={`${summary.categories} categories`} icon={Package} tone="slate" />
          <StatCard label="Available Stock" value={summary.available} sub="Ready to allocate" icon={Laptop} tone="emerald" />
          <StatCard label="Allocated" value={summary.allocated} sub={`${summary.returnPending} return pending`} icon={Send} tone="sky" />
          <StatCard
            label="Pending Submissions"
            value={summary.pendingSubmissions}
            sub={`${summary.maintenance} in maintenance`}
            icon={Wrench}
            tone="amber"
            alert={summary.pendingSubmissions > 0}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            ...(canReadAll
              ? [
                  { id: 'inventory', label: 'Inventory', count: assetsMeta?.total ?? assets.length },
                  {
                    id: 'allocations',
                    label: 'Allocations & Submissions',
                    count: allocMeta?.total ?? allocations.length,
                  },
                ]
              : []),
            { id: 'my', label: 'My Assets', count: myAllocations.filter((a) => a.status !== 'SUBMITTED').length },
            ...(canReadAll ? [{ id: 'categories', label: 'Categories', count: categories.length }] : []),
          ]}
        />
        {canManage && (tab === 'inventory' || tab === 'categories') && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => { setShowArchived(e.target.checked); setAssetsPage(1); }}
              className="rounded border-slate-300 text-teal-700"
            />
            Show Archived
          </label>
        )}
      </div>

      {loading ? (
        <LoadingState />
      ) : tab === 'inventory' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Input
              className="max-w-xs"
              placeholder="Search tag, name, brand, serial..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setAssetsPage(1); }}
            />
            <Select className="w-48" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setAssetsPage(1); }}>
              <option value="">All Statuses</option>
              {['AVAILABLE', 'ALLOCATED', 'RETURN_PENDING', 'UNDER_MAINTENANCE', 'LOST', 'RETIRED'].map((s) => (
                <option key={s} value={s}>{humanize(s)}</option>
              ))}
            </Select>
          </div>
          <Card className="overflow-hidden">
            {assets.length === 0 ? (
              <EmptyState icon={Laptop} title="No assets found" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                    <tr>
                      <th className="px-5 py-3">Asset</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Serial / Value</th>
                      <th className="px-4 py-3">Custodian</th>
                      <th className="px-4 py-3">Condition</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {assets.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3.5">
                          <p className="font-medium text-slate-900">{a.name}</p>
                          <p className="text-xs font-mono text-slate-500">{a.assetTag} {a.brand ? `· ${a.brand}` : ''}</p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-600">{a.category.name}</td>
                        <td className="px-4 py-3.5 text-xs">
                          <p className="font-mono text-slate-700">{a.serialNumber || '—'}</p>
                          <p className="text-slate-400">{formatCurrency(a.purchaseCost, a.currency)}</p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-700">
                          {a.activeAllocation
                            ? `${a.activeAllocation.employee.firstName} ${a.activeAllocation.employee.lastName}`
                            : <span className="text-slate-400">In store</span>}
                        </td>
                        <td className="px-4 py-3.5"><Badge variant={statusBadgeVariant(a.condition)}>{a.condition}</Badge></td>
                        <td className="px-4 py-3.5"><Badge variant={statusBadgeVariant(a.status)}>{humanize(a.status)}</Badge></td>
                        <td className="px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                          {canManage && !a.deletedAt && a.status === 'AVAILABLE' && (
                            <Button size="xs" onClick={() => setAllocModal(a)}>
                              <Send className="h-3.5 w-3.5" /> Allocate
                            </Button>
                          )}
                          {canManage && !a.deletedAt && a.activeAllocation && (
                            <Button
                              size="xs"
                              variant="subtle"
                              onClick={() => {
                                setSubmitModal({ ...a.activeAllocation, asset: a });
                                setSubmitForm({ returnCondition: a.condition === 'NEW' ? 'GOOD' : a.condition, damageFee: 0, returnNotes: '', nextAssetStatus: '' });
                              }}
                            >
                              <ArrowDownToLine className="h-3.5 w-3.5" /> Accept Return
                            </Button>
                          )}
                          {canManage && (a.deletedAt ? (
                            <Button
                              size="xs"
                              variant="ghost"
                              aria-label={`Restore ${a.assetTag}`}
                              onClick={async () => {
                                try {
                                  await api.post(`/assets/${a.id}/restore`);
                                  toast.success(`Restored ${a.assetTag}`);
                                  await load();
                                } catch (err) {
                                  toast.error(err.message);
                                }
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5 text-emerald-700" /> Restore
                            </Button>
                          ) : !a.activeAllocation && (
                            <Button
                              size="xs"
                              variant="ghost"
                              aria-label={`Archive ${a.assetTag}`}
                              onClick={async () => {
                                try {
                                  await api.del(`/assets/${a.id}`);
                                  toast.success(`Archived ${a.assetTag}`);
                                  await load();
                                } catch (err) {
                                  toast.error(err.message);
                                }
                              }}
                            >
                              <Archive className="h-3.5 w-3.5 text-slate-500" />
                            </Button>
                          ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pagination
                  meta={assetsMeta}
                  loading={loading}
                  label="assets"
                  onPageChange={setAssetsPage}
                  onPageSizeChange={(sz) => { setAssetsLimit(sz); setAssetsPage(1); }}
                />
              </div>
            )}
          </Card>
        </div>
      ) : tab === 'allocations' ? (
        <Card className="overflow-hidden">
          {allocations.length === 0 ? (
            <EmptyState icon={Send} title="No allocations yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Asset</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Allocated</th>
                    <th className="px-4 py-3">Submitted</th>
                    <th className="px-4 py-3">Damage Fee</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allocations.map((al) => (
                    <tr key={al.id} className={al.status === 'SUBMISSION_PENDING' ? 'bg-amber-50/40' : 'hover:bg-slate-50/60'}>
                      <td className="px-5 py-3">
                        <p className="font-medium text-slate-900">{al.asset.name}</p>
                        <p className="text-[11px] font-mono text-slate-500">{al.asset.assetTag}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{al.employee.firstName} {al.employee.lastName}</p>
                        <p className="text-[11px] text-slate-500">{al.employee.department?.name || '—'}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatDate(al.allocatedAt)}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{al.submittedAt ? formatDate(al.submittedAt) : '—'}</td>
                      <td className="px-4 py-3 text-xs font-medium text-rose-700">
                        {al.damageFee > 0 ? formatCurrency(al.damageFee, currency) : '—'}
                      </td>
                      <td className="px-4 py-3"><Badge variant={statusBadgeVariant(al.status)}>{humanize(al.status)}</Badge></td>
                      <td className="px-4 py-3 text-right">
                        {canManage && ['ALLOCATED', 'ACKNOWLEDGED', 'SUBMISSION_PENDING'].includes(al.status) && (
                          <Button
                            size="xs"
                            variant={al.status === 'SUBMISSION_PENDING' ? 'primary' : 'secondary'}
                            onClick={() => {
                              setSubmitModal(al);
                              setSubmitForm({ returnCondition: 'GOOD', damageFee: 0, returnNotes: '', nextAssetStatus: '' });
                            }}
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5" /> Inspect & Submit
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                meta={allocMeta}
                loading={loading}
                label="allocations"
                onPageChange={setAllocPage}
                onPageSizeChange={(sz) => { setAllocLimit(sz); setAllocPage(1); }}
              />
            </div>
          )}
        </Card>
      ) : tab === 'my' ? (
        myAllocations.length === 0 ? (
          <Card><EmptyState icon={Laptop} title="No assets allocated to you yet" /></Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {myAllocations.map((al) => (
              <Card key={al.id} className="p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-mono text-slate-500">{al.asset.assetTag}</p>
                      <h3 className="text-sm font-semibold text-slate-900">{al.asset.name}</h3>
                    </div>
                    <Badge variant={statusBadgeVariant(al.status)}>{humanize(al.status)}</Badge>
                  </div>
                  <p className="text-xs text-slate-500">
                    {al.asset.category.name} · Allocated {formatDate(al.allocatedAt)}
                  </p>
                  {al.accessories && (
                    <p className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2">
                      Accessories: {al.accessories}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-100">
                  {al.status === 'ALLOCATED' && (
                    <Button size="xs" onClick={() => handleAcknowledge(al.id)}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Acknowledge Receipt
                    </Button>
                  )}
                  {['ALLOCATED', 'ACKNOWLEDGED'].includes(al.status) && (
                    <Button size="xs" variant="secondary" onClick={() => setRequestReturnModal(al)}>
                      <ArrowDownToLine className="h-3.5 w-3.5" /> Request Submission
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {categories.map((cat) => (
            <Card key={cat.id} className="p-5 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{cat.name}</h3>
                <p className="text-[11px] font-mono text-slate-500">{cat.code} · {cat.requiresSerial ? 'Serial required' : 'No serial req.'}</p>
                {cat.description && <p className="text-xs text-slate-500 mt-1.5">{cat.description}</p>}
              </div>
              <div className="flex flex-col items-end gap-2">
                <Badge variant="neutral">{cat._count.assets} items</Badge>
                {canManage && cat.deletedAt ? (
                  <button
                    type="button"
                    aria-label={`Restore ${cat.name}`}
                    onClick={async () => {
                      try {
                        await api.post(`/assets/categories/${cat.id}/restore`);
                        toast.success('Category restored');
                        await load();
                      } catch (err) {
                        toast.error(err.message);
                      }
                    }}
                    className="text-emerald-600 hover:text-emerald-800 cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                ) : canManage && cat._count.assets === 0 && (
                  <button
                    type="button"
                    aria-label={`Archive ${cat.name}`}
                    onClick={async () => {
                      try {
                        await api.del(`/assets/categories/${cat.id}`);
                        toast.success('Category archived');
                        await load();
                      } catch (err) {
                        toast.error(err.message);
                      }
                    }}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Archive className="h-4 w-4" />
                  </button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Add Asset Modal */}
      <Modal
        open={assetModal}
        onClose={() => setAssetModal(false)}
        title="Register New Asset"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssetModal(false)}>Cancel</Button>
            <Button type="submit" form="add-asset-form">Register Asset</Button>
          </>
        }
      >
        <form id="add-asset-form" onSubmit={handleCreateAsset} className="grid grid-cols-2 gap-4">
          <Field label="Asset Tag" required><Input value={assetForm.assetTag} onChange={(e) => setAssetForm({ ...assetForm, assetTag: e.target.value })} placeholder="AST-LAP-009" required /></Field>
          <Field label="Category" required>
            <Select value={assetForm.categoryId} onChange={(e) => setAssetForm({ ...assetForm, categoryId: e.target.value })} required>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <div className="col-span-2">
            <Field label="Asset Name" required><Input value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} placeholder="MacBook Pro 14 M4" required /></Field>
          </div>
          <Field label="Brand"><Input value={assetForm.brand} onChange={(e) => setAssetForm({ ...assetForm, brand: e.target.value })} /></Field>
          <Field label="Model"><Input value={assetForm.model} onChange={(e) => setAssetForm({ ...assetForm, model: e.target.value })} /></Field>
          <Field label="Serial Number"><Input value={assetForm.serialNumber} onChange={(e) => setAssetForm({ ...assetForm, serialNumber: e.target.value })} /></Field>
          <Field label="Purchase Cost"><Input type="number" min="0" value={assetForm.purchaseCost} onChange={(e) => setAssetForm({ ...assetForm, purchaseCost: e.target.value })} /></Field>
          <Field label="Purchase Date"><Input type="date" value={assetForm.purchaseDate} onChange={(e) => setAssetForm({ ...assetForm, purchaseDate: e.target.value })} /></Field>
          <Field label="Condition">
            <Select value={assetForm.condition} onChange={(e) => setAssetForm({ ...assetForm, condition: e.target.value })}>
              {['NEW', 'GOOD', 'FAIR'].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </form>
      </Modal>

      {/* Add Category Modal */}
      <Modal
        open={catModal}
        onClose={() => setCatModal(false)}
        title="New Asset Category"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCatModal(false)}>Cancel</Button>
            <Button type="submit" form="add-cat-form">Save Category</Button>
          </>
        }
      >
        <form id="add-cat-form" onSubmit={handleCreateCategory} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name" required><Input value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} required /></Field>
            <Field label="Code" required><Input value={catForm.code} onChange={(e) => setCatForm({ ...catForm, code: e.target.value })} placeholder="TABLET" required /></Field>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={catForm.requiresSerial} onChange={(e) => setCatForm({ ...catForm, requiresSerial: e.target.checked })} />
            Require serial number on registration
          </label>
          <Field label="Description"><Textarea value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} /></Field>
        </form>
      </Modal>

      {/* Allocate Asset Modal */}
      <Modal
        open={Boolean(allocModal)}
        onClose={() => setAllocModal(null)}
        title={allocModal ? `Allocate ${allocModal.assetTag}` : ''}
        subtitle={allocModal ? allocModal.name : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAllocModal(null)}>Cancel</Button>
            <Button type="submit" form="alloc-form">Allocate Asset</Button>
          </>
        }
      >
        <form id="alloc-form" onSubmit={handleAllocate} className="space-y-4">
          <Field label="Employee" required>
            <Select value={allocForm.employeeId} onChange={(e) => setAllocForm({ ...allocForm, employeeId: e.target.value })} required>
              <option value="">Select employee</option>
              {employees.filter((e) => !['EXITED', 'TERMINATED'].includes(e.status)).map((e) => (
                <option key={e.id} value={e.id}>{e.firstName} {e.lastName} ({e.employeeCode})</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Handover Condition">
              <Select value={allocForm.allocationCondition} onChange={(e) => setAllocForm({ ...allocForm, allocationCondition: e.target.value })}>
                {['NEW', 'GOOD', 'FAIR', 'DAMAGED'].map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
            <Field label="Expected Return Date"><Input type="date" value={allocForm.expectedReturnDate} onChange={(e) => setAllocForm({ ...allocForm, expectedReturnDate: e.target.value })} /></Field>
          </div>
          <Field label="Accessories Included"><Input value={allocForm.accessories} onChange={(e) => setAllocForm({ ...allocForm, accessories: e.target.value })} placeholder="Charger, bag, dongle..." /></Field>
          <Field label="Notes"><Textarea value={allocForm.allocationNotes} onChange={(e) => setAllocForm({ ...allocForm, allocationNotes: e.target.value })} /></Field>
        </form>
      </Modal>

      {/* Inspect & Accept Submission Modal */}
      <Modal
        open={Boolean(submitModal)}
        onClose={() => setSubmitModal(null)}
        title={submitModal ? `Accept Submission · ${submitModal.asset.assetTag}` : ''}
        subtitle={submitModal ? `${submitModal.asset.name} — returned by ${submitModal.employee?.firstName || ''} ${submitModal.employee?.lastName || ''}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setSubmitModal(null)}>Cancel</Button>
            <Button type="submit" form="submit-asset-form">Confirm Submission</Button>
          </>
        }
      >
        <form id="submit-asset-form" onSubmit={handleAcceptSubmission} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Return Condition" required>
              <Select value={submitForm.returnCondition} onChange={(e) => setSubmitForm({ ...submitForm, returnCondition: e.target.value })}>
                {['NEW', 'GOOD', 'FAIR', 'DAMAGED', 'LOST'].map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
            <Field label={`Damage / Loss Fee (${currency})`} hint="Deducted automatically in payroll / FnF settlement">
              <Input type="number" min="0" step="0.01" value={submitForm.damageFee} onChange={(e) => setSubmitForm({ ...submitForm, damageFee: e.target.value })} />
            </Field>
          </div>
          <Field label="Next Inventory Status" hint="Leave auto to derive from condition">
            <Select value={submitForm.nextAssetStatus} onChange={(e) => setSubmitForm({ ...submitForm, nextAssetStatus: e.target.value })}>
              <option value="">Auto ({submitForm.returnCondition === 'LOST' ? 'LOST' : submitForm.returnCondition === 'DAMAGED' ? 'UNDER_MAINTENANCE' : 'AVAILABLE'})</option>
              <option value="AVAILABLE">Available</option>
              <option value="UNDER_MAINTENANCE">Under Maintenance</option>
              <option value="LOST">Lost</option>
              <option value="RETIRED">Retired</option>
            </Select>
          </Field>
          <Field label="Inspection Notes"><Textarea value={submitForm.returnNotes} onChange={(e) => setSubmitForm({ ...submitForm, returnNotes: e.target.value })} placeholder="Checked charger, screen, and reset device..." /></Field>
        </form>
      </Modal>

      {/* Request Submission (Employee) Modal */}
      <Modal
        open={Boolean(requestReturnModal)}
        onClose={() => setRequestReturnModal(null)}
        title="Request Asset Submission"
        subtitle={requestReturnModal ? `${requestReturnModal.asset.assetTag} — ${requestReturnModal.asset.name}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRequestReturnModal(null)}>Cancel</Button>
            <Button onClick={handleRequestReturn}>Submit Return Request</Button>
          </>
        }
      >
        <Field label="Handover Note">
          <Textarea value={returnNote} onChange={(e) => setReturnNote(e.target.value)} placeholder="Where/when you will drop off the asset..." />
        </Field>
      </Modal>
    </div>
  );
}
