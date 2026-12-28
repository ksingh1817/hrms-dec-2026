import React, { useCallback, useEffect, useState } from 'react';
import { Briefcase, CalendarPlus, Plus, UserCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatCurrency, formatDate, humanize, statusBadgeVariant } from '../lib/format.js';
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
  Tabs,
  Textarea,
  useToast,
} from '../components/ui.jsx';

const STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED'];

export function RecruitmentPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('recruitment:manage');
  const toast = useToast();

  const [tab, setTab] = useState('pipeline');
  const [jobs, setJobs] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);

  const [jobModal, setJobModal] = useState(false);
  const [candModal, setCandModal] = useState(false);
  const [offerModal, setOfferModal] = useState(null);

  const [jobForm, setJobForm] = useState({
    title: '',
    departmentId: '',
    location: 'Hybrid',
    openPositions: 1,
    salaryMin: 90000,
    salaryMax: 120000,
    description: '',
  });
  const [candForm, setCandForm] = useState({
    jobPostingId: '',
    firstName: '',
    lastName: '',
    email: '',
    source: 'LinkedIn',
    expectedSalary: '',
  });
  const [offerForm, setOfferForm] = useState({
    offeredSalary: 120000,
    startDate: '2027-01-18',
    status: 'SENT',
    terms: 'Full-time with benefits',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [jRes, cRes, dRes] = await Promise.all([
        api.get('/recruitment/jobs'),
        api.get('/recruitment/candidates'),
        api.get('/org/departments'),
      ]);
      setJobs(jRes.data || []);
      setCandidates(cRes.data || []);
      setDepartments(dRes.data || []);
      if (jRes.data?.length) {
        setCandForm((prev) => (prev.jobPostingId ? prev : { ...prev, jobPostingId: jRes.data[0].id }));
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const handleStageChange = async (id, stage) => {
    try {
      await api.patch(`/recruitment/candidates/${id}`, { stage });
      toast.success(`Moved candidate to ${humanize(stage)}`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleHire = async (cand) => {
    try {
      const res = await api.post(`/recruitment/candidates/${cand.id}/hire`, {});
      toast.success(`Hired ${cand.firstName}! Created ${res.data.employee.employeeCode} & started Onboarding plan.`);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateJob = async () => {
    try {
      await api.post('/recruitment/jobs', {
        ...jobForm,
        departmentId: jobForm.departmentId || null,
        openPositions: Number(jobForm.openPositions),
        salaryMin: Number(jobForm.salaryMin),
        salaryMax: Number(jobForm.salaryMax),
      });
      toast.success('Job posting created');
      setJobModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateCand = async () => {
    try {
      await api.post('/recruitment/candidates', {
        ...candForm,
        expectedSalary: candForm.expectedSalary ? Number(candForm.expectedSalary) : null,
      });
      toast.success('Candidate added to pipeline');
      setCandModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSendOffer = async () => {
    try {
      await api.post(`/recruitment/candidates/${offerModal.id}/offer`, {
        ...offerForm,
        offeredSalary: Number(offerForm.offeredSalary),
      });
      toast.success('Offer recorded');
      setOfferModal(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Recruitment & Hiring Pipeline"
        subtitle="Manage job requisitions, track candidates through stages, send offers, and convert hires directly into onboarding."
        actions={
          canManage && (
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setCandModal(true)}>
                <Plus className="h-4 w-4" /> Add Candidate
              </Button>
              <Button onClick={() => setJobModal(true)}>
                <Briefcase className="h-4 w-4" /> New Job Posting
              </Button>
            </div>
          )
        }
      />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'pipeline', label: 'Candidate Pipeline', count: candidates.length },
          { id: 'jobs', label: 'Job Postings', count: jobs.length },
        ]}
      />

      {loading ? (
        <LoadingState />
      ) : tab === 'pipeline' ? (
        <Card className="overflow-hidden">
          {candidates.length === 0 ? (
            <EmptyState icon={Briefcase} title="No candidates yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Candidate</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Stage</th>
                    <th className="px-4 py-3">Offer</th>
                    <th className="px-4 py-3">Next Interview</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {candidates.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-slate-900">{c.firstName} {c.lastName}</p>
                        <p className="text-xs text-slate-500">{c.email} · {c.source}</p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">
                        {c.jobPosting.title}
                      </td>
                      <td className="px-4 py-3.5">
                        {canManage && !c.convertedEmployeeId ? (
                          <Select
                            className="w-36 py-1 text-xs"
                            value={c.stage}
                            onChange={(e) => handleStageChange(c.id, e.target.value)}
                          >
                            {STAGES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                          </Select>
                        ) : (
                          <Badge variant={statusBadgeVariant(c.stage)}>{humanize(c.stage)}</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        {c.offer ? (
                          <div>
                            <p className="font-semibold text-slate-800">{formatCurrency(c.offer.offeredSalary, c.offer.currency)}/yr</p>
                            <Badge variant={statusBadgeVariant(c.offer.status)}>{c.offer.status}</Badge>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600">
                        {c.interviews?.[0] ? `${c.interviews[0].roundName} · ${formatDate(c.interviews[0].scheduledAt)}` : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        {c.convertedEmployee ? (
                          <Badge variant="success">Hired · {c.convertedEmployee.employeeCode}</Badge>
                        ) : canManage ? (
                          <div className="inline-flex gap-1.5">
                            {!c.offer && c.stage !== 'REJECTED' && (
                              <Button size="xs" variant="secondary" onClick={() => setOfferModal(c)}>
                                Offer
                              </Button>
                            )}
                            {(c.stage === 'OFFER' || c.offer?.status === 'ACCEPTED') && (
                              <Button size="xs" onClick={() => handleHire(c)}>
                                <UserCheck className="h-3.5 w-3.5" /> Hire & Onboard
                              </Button>
                            )}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {jobs.map((j) => (
            <Card key={j.id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-mono text-slate-500">{j.code}</p>
                    <h3 className="text-base font-semibold text-slate-900 mt-0.5">{j.title}</h3>
                  </div>
                  <Badge variant={statusBadgeVariant(j.status)}>{j.status}</Badge>
                </div>
                <p className="text-xs text-slate-500 mt-2 line-clamp-2">{j.description}</p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-600">
                <span>{j.department?.name || 'General'} · {j.location}</span>
                <span className="font-semibold text-teal-800">{j._count.candidates} applicants</span>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* New Job Modal */}
      <Modal
        open={jobModal}
        onClose={() => setJobModal(false)}
        title="Create Job Posting"
        footer={
          <>
            <Button variant="secondary" onClick={() => setJobModal(false)}>Cancel</Button>
            <Button onClick={handleCreateJob}>Publish Job</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <Field label="Job Title" required>
            <Input value={jobForm.title} onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })} />
          </Field>
          <Field label="Department">
            <Select value={jobForm.departmentId} onChange={(e) => setJobForm({ ...jobForm, departmentId: e.target.value })}>
              <option value="">Select</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Location">
            <Input value={jobForm.location} onChange={(e) => setJobForm({ ...jobForm, location: e.target.value })} />
          </Field>
          <Field label="Open Positions">
            <Input type="number" min="1" value={jobForm.openPositions} onChange={(e) => setJobForm({ ...jobForm, openPositions: e.target.value })} />
          </Field>
          <div className="col-span-2">
            <Field label="Description" required>
              <Textarea value={jobForm.description} onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })} />
            </Field>
          </div>
        </div>
      </Modal>

      {/* Add Candidate Modal */}
      <Modal
        open={candModal}
        onClose={() => setCandModal(false)}
        title="Add Candidate"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCandModal(false)}>Cancel</Button>
            <Button onClick={handleCreateCand}>Add Candidate</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Field label="Job Posting" required>
              <Select value={candForm.jobPostingId} onChange={(e) => setCandForm({ ...candForm, jobPostingId: e.target.value })}>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.title} ({j.code})</option>)}
              </Select>
            </Field>
          </div>
          <Field label="First Name" required>
            <Input value={candForm.firstName} onChange={(e) => setCandForm({ ...candForm, firstName: e.target.value })} />
          </Field>
          <Field label="Last Name" required>
            <Input value={candForm.lastName} onChange={(e) => setCandForm({ ...candForm, lastName: e.target.value })} />
          </Field>
          <Field label="Email" required>
            <Input type="email" value={candForm.email} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} />
          </Field>
          <Field label="Expected Salary">
            <Input type="number" value={candForm.expectedSalary} onChange={(e) => setCandForm({ ...candForm, expectedSalary: e.target.value })} />
          </Field>
        </div>
      </Modal>

      {/* Offer Modal */}
      <Modal
        open={Boolean(offerModal)}
        onClose={() => setOfferModal(null)}
        title={offerModal ? `Create Offer · ${offerModal.firstName} ${offerModal.lastName}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOfferModal(null)}>Cancel</Button>
            <Button onClick={handleSendOffer}>Save Offer</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Annual Offered Salary (USD)" required>
            <Input type="number" value={offerForm.offeredSalary} onChange={(e) => setOfferForm({ ...offerForm, offeredSalary: e.target.value })} />
          </Field>
          <Field label="Proposed Start Date" required>
            <Input type="date" value={offerForm.startDate} onChange={(e) => setOfferForm({ ...offerForm, startDate: e.target.value })} />
          </Field>
          <Field label="Offer Status">
            <Select value={offerForm.status} onChange={(e) => setOfferForm({ ...offerForm, status: e.target.value })}>
              <option value="DRAFT">Draft</option>
              <option value="SENT">Sent</option>
              <option value="ACCEPTED">Accepted</option>
            </Select>
          </Field>
          <Field label="Terms">
            <Textarea value={offerForm.terms} onChange={(e) => setOfferForm({ ...offerForm, terms: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
