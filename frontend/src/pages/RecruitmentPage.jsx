import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, CalendarPlus, ExternalLink, Pencil, Plus, UserCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { formatCurrency, formatDate, getCurrentPeriod, humanize, statusBadgeVariant } from '../lib/format.js';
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
  Textarea,
  useToast,
} from '../components/ui.jsx';

const STAGES = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER', 'HIRED', 'REJECTED'];

export function RecruitmentPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('recruitment:manage');
  const toast = useToast();
  const cur = getCurrentPeriod();

  const [tab, setTab] = useState('pipeline');
  const [jobs, setJobs] = useState([]);
  const [jobsMeta, setJobsMeta] = useState(null);
  const [jobsPage, setJobsPage] = useState(1);
  const [jobsLimit, setJobsLimit] = useState(12);
  const [candidates, setCandidates] = useState([]);
  const [candsMeta, setCandsMeta] = useState(null);
  const [candsPage, setCandsPage] = useState(1);
  const [candsLimit, setCandsLimit] = useState(20);
  const [departments, setDepartments] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);

  const [jobModal, setJobModal] = useState(false);
  const [editingJob, setEditingJob] = useState(null);
  const [candModal, setCandModal] = useState(false);
  const [offerModal, setOfferModal] = useState(null);
  const [interviewModal, setInterviewModal] = useState(null);
  const [hireConfirm, setHireConfirm] = useState(null);
  const [feedbackModal, setFeedbackModal] = useState(null); // { interview, candidate }

  const [jobForm, setJobForm] = useState({
    title: '',
    departmentId: '',
    location: 'Hybrid',
    openPositions: 1,
    salaryMin: 90000,
    salaryMax: 120000,
    status: 'OPEN',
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
    startDate: cur.isoDate,
    status: 'SENT',
    terms: 'Full-time with benefits',
  });
  const [interviewForm, setInterviewForm] = useState({
    roundName: 'Technical Round',
    interviewerId: '',
    scheduledAt: `${cur.isoDate}T11:00`,
    durationMinutes: 60,
    mode: 'VIDEO',
    meetingLink: '',
  });
  const [feedbackForm, setFeedbackForm] = useState({
    status: 'COMPLETED',
    score: 8,
    recommendation: 'HIRE',
    feedback: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [jRes, cRes, dRes, eRes] = await Promise.all([
        api.get(`/recruitment/jobs?page=${jobsPage}&limit=${jobsLimit}`),
        api.get(`/recruitment/candidates?page=${candsPage}&limit=${candsLimit}`),
        api.get('/org/departments'),
        api.get('/org/employees?limit=200'),
      ]);
      setJobs(jRes.data || []);
      setJobsMeta(jRes.meta || null);
      setCandidates(cRes.data || []);
      setCandsMeta(cRes.meta || null);
      setDepartments(dRes.data || []);
      setEmployees(eRes.data || []);
      if (jRes.data?.length) {
        setCandForm((prev) => (prev.jobPostingId ? prev : { ...prev, jobPostingId: jRes.data[0].id }));
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [jobsPage, jobsLimit, candsPage, candsLimit, toast]);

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

  const handleHire = async () => {
    if (!hireConfirm) return;
    try {
      const res = await api.post(`/recruitment/candidates/${hireConfirm.id}/hire`, {});
      toast.success(`Hired ${hireConfirm.firstName}! Created ${res.data.employee.employeeCode} & started Onboarding plan.`);
      setHireConfirm(null);
      await load();
    } catch (err) {
      toast.error(err.message);
      setHireConfirm(null);
    }
  };

  const openCreateJob = () => {
    setEditingJob(null);
    setJobForm({
      title: '',
      departmentId: '',
      location: 'Hybrid',
      openPositions: 1,
      salaryMin: 90000,
      salaryMax: 120000,
      status: 'OPEN',
      description: '',
    });
    setJobModal(true);
  };

  const openEditJob = (j) => {
    setEditingJob(j);
    setJobForm({
      title: j.title,
      departmentId: j.departmentId || '',
      location: j.location || '',
      openPositions: j.openPositions,
      salaryMin: j.salaryMin || 0,
      salaryMax: j.salaryMax || 0,
      status: j.status,
      description: j.description || '',
    });
    setJobModal(true);
  };

  const handleSaveJob = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...jobForm,
        departmentId: jobForm.departmentId || null,
        openPositions: Number(jobForm.openPositions),
        salaryMin: Number(jobForm.salaryMin),
        salaryMax: Number(jobForm.salaryMax),
      };
      if (editingJob) {
        await api.patch(`/recruitment/jobs/${editingJob.id}`, payload);
        toast.success('Job posting updated');
      } else {
        await api.post('/recruitment/jobs', payload);
        toast.success('Job posting created');
      }
      setJobModal(false);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateCand = async (e) => {
    e.preventDefault();
    try {
      await api.post('/recruitment/candidates', {
        ...candForm,
        expectedSalary: candForm.expectedSalary ? Number(candForm.expectedSalary) : null,
      });
      toast.success('Candidate added to pipeline');
      setCandModal(false);
      setCandForm((prev) => ({ ...prev, firstName: '', lastName: '', email: '', expectedSalary: '' }));
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSendOffer = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/recruitment/candidates/${offerModal.id}/offer`, {
        ...offerForm,
        offeredSalary: Number(offerForm.offeredSalary),
      });
      toast.success('Offer saved');
      setOfferModal(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleScheduleInterview = async (e) => {
    e.preventDefault();
    try {
      await api.post('/recruitment/interviews', {
        candidateId: interviewModal.id,
        interviewerId: interviewForm.interviewerId || null,
        roundName: interviewForm.roundName,
        scheduledAt: new Date(interviewForm.scheduledAt).toISOString(),
        durationMinutes: Number(interviewForm.durationMinutes),
        mode: interviewForm.mode,
        meetingLink: interviewForm.meetingLink || null,
      });
      toast.success('Interview scheduled & candidate moved to Interview stage');
      setInterviewModal(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSaveFeedback = async (e) => {
    e.preventDefault();
    try {
      await api.patch(`/recruitment/interviews/${feedbackModal.interview.id}`, {
        status: feedbackForm.status,
        score: Number(feedbackForm.score),
        recommendation: feedbackForm.recommendation,
        feedback: feedbackForm.feedback,
      });
      toast.success('Interview feedback saved');
      setFeedbackModal(null);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Recruitment & Hiring Pipeline"
        subtitle="Manage job requisitions, schedule interviews with scorecards, issue offers, and convert hires directly into onboarding."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/careers"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Public Careers <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            {canManage && (
              <>
                <Button variant="secondary" onClick={() => setCandModal(true)}>
                  <Plus className="h-4 w-4" /> Add Candidate
                </Button>
                <Button onClick={openCreateJob}>
                  <Briefcase className="h-4 w-4" /> New Job Posting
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
          { id: 'pipeline', label: 'Candidate Pipeline', count: candsMeta?.total ?? candidates.length },
          { id: 'jobs', label: 'Job Postings', count: jobsMeta?.total ?? jobs.length },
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
                    <th className="px-4 py-3">Interview</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {candidates.map((c) => {
                    const latestInt = c.interviews?.[0];
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3.5">
                          <p className="font-medium text-slate-900">{c.firstName} {c.lastName}</p>
                          <p className="text-xs text-slate-500">{c.email} · {c.source}</p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-700">{c.jobPosting.title}</td>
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
                          {latestInt ? (
                            <div>
                              <p className="font-medium text-slate-800">{latestInt.roundName}</p>
                              <p className="text-[11px] text-slate-500">
                                {formatDate(latestInt.scheduledAt)} · {latestInt.status}
                                {latestInt.score ? ` · ${latestInt.score}/10` : ''}
                              </p>
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFeedbackModal({ interview: latestInt, candidate: c });
                                    setFeedbackForm({
                                      status: latestInt.status === 'SCHEDULED' ? 'COMPLETED' : latestInt.status,
                                      score: latestInt.score || 8,
                                      recommendation: latestInt.recommendation || 'HIRE',
                                      feedback: latestInt.feedback || '',
                                    });
                                  }}
                                  className="text-teal-700 font-medium hover:underline mt-0.5 cursor-pointer"
                                >
                                  {latestInt.feedback ? 'Edit feedback' : 'Add feedback'}
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          {c.convertedEmployee ? (
                            <Badge variant="success">Hired · {c.convertedEmployee.employeeCode}</Badge>
                          ) : canManage ? (
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              {c.stage !== 'REJECTED' && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  aria-label="Schedule interview"
                                  onClick={() => setInterviewModal(c)}
                                >
                                  <CalendarPlus className="h-3.5 w-3.5 text-sky-700" /> Interview
                                </Button>
                              )}
                              {!c.offer && c.stage !== 'REJECTED' && (
                                <Button size="xs" variant="secondary" onClick={() => setOfferModal(c)}>
                                  Offer
                                </Button>
                              )}
                              {(c.stage === 'OFFER' || c.offer?.status === 'ACCEPTED') && (
                                <Button size="xs" onClick={() => setHireConfirm(c)}>
                                  <UserCheck className="h-3.5 w-3.5" /> Hire & Onboard
                                </Button>
                              )}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Pagination
                meta={candsMeta}
                loading={loading}
                label="candidates"
                onPageChange={setCandsPage}
                onPageSizeChange={(sz) => { setCandsLimit(sz); setCandsPage(1); }}
              />
            </div>
          )}
        </Card>
      ) : (
        <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {jobs.map((j) => (
            <Card key={j.id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-mono text-slate-500">{j.code}</p>
                    <h3 className="text-base font-semibold text-slate-900 mt-0.5">{j.title}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={statusBadgeVariant(j.status)}>{j.status}</Badge>
                    {canManage && (
                      <button
                        type="button"
                        aria-label={`Edit ${j.title}`}
                        onClick={() => openEditJob(j)}
                        className="text-slate-400 hover:text-teal-700 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-slate-500 mt-2 line-clamp-2">{j.description}</p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs text-slate-600">
                <span>{j.department?.name || 'General'} · {j.openPositions} open</span>
                <span className="font-semibold text-teal-800">{j._count.candidates} applicants</span>
              </div>
            </Card>
          ))}
        </div>
        <Card className="overflow-hidden">
          <Pagination
            meta={jobsMeta}
            loading={loading}
            label="job postings"
            onPageChange={setJobsPage}
            onPageSizeChange={(sz) => { setJobsLimit(sz); setJobsPage(1); }}
          />
        </Card>
        </div>
      )}

      {/* Job Modal */}
      <Modal
        open={jobModal}
        onClose={() => setJobModal(false)}
        title={editingJob ? `Edit Job · ${editingJob.code}` : 'Create Job Posting'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setJobModal(false)}>Cancel</Button>
            <Button type="submit" form="job-form">{editingJob ? 'Save Changes' : 'Publish Job'}</Button>
          </>
        }
      >
        <form id="job-form" onSubmit={handleSaveJob} className="grid grid-cols-2 gap-4">
          <Field label="Job Title" required>
            <Input value={jobForm.title} onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })} required />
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
            <Input type="number" min="0" value={jobForm.openPositions} onChange={(e) => setJobForm({ ...jobForm, openPositions: e.target.value })} />
          </Field>
          {editingJob && (
            <div className="col-span-2">
              <Field label="Status">
                <Select value={jobForm.status} onChange={(e) => setJobForm({ ...jobForm, status: e.target.value })}>
                  {['DRAFT', 'OPEN', 'ON_HOLD', 'CLOSED'].map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
                </Select>
              </Field>
            </div>
          )}
          <div className="col-span-2">
            <Field label="Description" required>
              <Textarea value={jobForm.description} onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })} required />
            </Field>
          </div>
        </form>
      </Modal>

      {/* Add Candidate Modal */}
      <Modal
        open={candModal}
        onClose={() => setCandModal(false)}
        title="Add Candidate"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCandModal(false)}>Cancel</Button>
            <Button type="submit" form="cand-form">Add Candidate</Button>
          </>
        }
      >
        <form id="cand-form" onSubmit={handleCreateCand} className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <Field label="Job Posting" required>
              <Select value={candForm.jobPostingId} onChange={(e) => setCandForm({ ...candForm, jobPostingId: e.target.value })} required>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.title} ({j.code})</option>)}
              </Select>
            </Field>
          </div>
          <Field label="First Name" required>
            <Input value={candForm.firstName} onChange={(e) => setCandForm({ ...candForm, firstName: e.target.value })} required />
          </Field>
          <Field label="Last Name" required>
            <Input value={candForm.lastName} onChange={(e) => setCandForm({ ...candForm, lastName: e.target.value })} required />
          </Field>
          <Field label="Email" required>
            <Input type="email" value={candForm.email} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} required />
          </Field>
          <Field label="Expected Salary">
            <Input type="number" min="0" value={candForm.expectedSalary} onChange={(e) => setCandForm({ ...candForm, expectedSalary: e.target.value })} />
          </Field>
        </form>
      </Modal>

      {/* Schedule Interview Modal */}
      <Modal
        open={Boolean(interviewModal)}
        onClose={() => setInterviewModal(null)}
        title={interviewModal ? `Schedule Interview · ${interviewModal.firstName} ${interviewModal.lastName}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setInterviewModal(null)}>Cancel</Button>
            <Button type="submit" form="interview-form">Schedule Interview</Button>
          </>
        }
      >
        <form id="interview-form" onSubmit={handleScheduleInterview} className="grid grid-cols-2 gap-4">
          <Field label="Round Name" required>
            <Input value={interviewForm.roundName} onChange={(e) => setInterviewForm({ ...interviewForm, roundName: e.target.value })} required />
          </Field>
          <Field label="Interviewer">
            <Select value={interviewForm.interviewerId} onChange={(e) => setInterviewForm({ ...interviewForm, interviewerId: e.target.value })}>
              <option value="">Unassigned</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
            </Select>
          </Field>
          <Field label="Scheduled Date & Time" required>
            <Input type="datetime-local" value={interviewForm.scheduledAt} onChange={(e) => setInterviewForm({ ...interviewForm, scheduledAt: e.target.value })} required />
          </Field>
          <Field label="Mode">
            <Select value={interviewForm.mode} onChange={(e) => setInterviewForm({ ...interviewForm, mode: e.target.value })}>
              <option value="VIDEO">Video</option>
              <option value="PHONE">Phone</option>
              <option value="IN_PERSON">In Person</option>
            </Select>
          </Field>
          <div className="col-span-2">
            <Field label="Meeting Link (https://...)">
              <Input type="url" value={interviewForm.meetingLink} onChange={(e) => setInterviewForm({ ...interviewForm, meetingLink: e.target.value })} placeholder="https://meet.google.com/..." />
            </Field>
          </div>
        </form>
      </Modal>

      {/* Interview Feedback Modal */}
      <Modal
        open={Boolean(feedbackModal)}
        onClose={() => setFeedbackModal(null)}
        title={feedbackModal ? `Feedback · ${feedbackModal.interview.roundName}` : ''}
        subtitle={feedbackModal ? `${feedbackModal.candidate.firstName} ${feedbackModal.candidate.lastName}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFeedbackModal(null)}>Cancel</Button>
            <Button type="submit" form="feedback-form">Save Feedback</Button>
          </>
        }
      >
        <form id="feedback-form" onSubmit={handleSaveFeedback} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <Field label="Status">
              <Select value={feedbackForm.status} onChange={(e) => setFeedbackForm({ ...feedbackForm, status: e.target.value })}>
                <option value="COMPLETED">Completed</option>
                <option value="NO_SHOW">No Show</option>
                <option value="CANCELLED">Cancelled</option>
              </Select>
            </Field>
            <Field label="Score (1–10)">
              <Input type="number" min="1" max="10" value={feedbackForm.score} onChange={(e) => setFeedbackForm({ ...feedbackForm, score: e.target.value })} />
            </Field>
            <Field label="Recommendation">
              <Select value={feedbackForm.recommendation} onChange={(e) => setFeedbackForm({ ...feedbackForm, recommendation: e.target.value })}>
                <option value="STRONG_HIRE">Strong Hire</option>
                <option value="HIRE">Hire</option>
                <option value="HOLD">Hold</option>
                <option value="NO_HIRE">No Hire</option>
              </Select>
            </Field>
          </div>
          <Field label="Feedback Notes">
            <Textarea rows={4} value={feedbackForm.feedback} onChange={(e) => setFeedbackForm({ ...feedbackForm, feedback: e.target.value })} />
          </Field>
        </form>
      </Modal>

      {/* Offer Modal */}
      <Modal
        open={Boolean(offerModal)}
        onClose={() => setOfferModal(null)}
        title={offerModal ? `Create Offer · ${offerModal.firstName} ${offerModal.lastName}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOfferModal(null)}>Cancel</Button>
            <Button type="submit" form="offer-form">Save Offer</Button>
          </>
        }
      >
        <form id="offer-form" onSubmit={handleSendOffer} className="space-y-4">
          <Field label="Annual Offered Salary (USD)" required>
            <Input type="number" min="0" value={offerForm.offeredSalary} onChange={(e) => setOfferForm({ ...offerForm, offeredSalary: e.target.value })} required />
          </Field>
          <Field label="Proposed Start Date" required>
            <Input type="date" value={offerForm.startDate} onChange={(e) => setOfferForm({ ...offerForm, startDate: e.target.value })} required />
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
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(hireConfirm)}
        onClose={() => setHireConfirm(null)}
        onConfirm={handleHire}
        title="Hire & Start Onboarding?"
        message={
          hireConfirm
            ? `Convert ${hireConfirm.firstName} ${hireConfirm.lastName} into a PREBOARDING employee with login account, default shift, leave quotas, salary structure, and onboarding checklist?`
            : ''
        }
        confirmLabel="Hire & Start Onboarding"
        variant="primary"
      />
    </div>
  );
}
