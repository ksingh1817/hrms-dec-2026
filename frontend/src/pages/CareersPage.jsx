import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Briefcase, CheckCircle2, MapPin, Search, UploadCloud } from 'lucide-react';
import { getApiBase } from '../lib/api.js';
import { formatCurrency, formatDate, humanize, statusBadgeVariant } from '../lib/format.js';
import { Pagination } from '../components/Pagination.jsx';
import { Badge, Button, Card, EmptyState, Field, Input, LoadingState, Modal, Select, Textarea, useToast } from '../components/ui.jsx';

export function CareersPage() {
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const apiBase = getApiBase();

  const [config, setConfig] = useState({ companyName: 'Meridian HRMS', resumeUploadEnabled: false, captchaRequired: false });
  const [jobs, setJobs] = useState([]);
  const [meta, setMeta] = useState(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const [selectedJob, setSelectedJob] = useState(null);
  const [resumeFile, setResumeFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    resumeUrl: '',
    expectedSalary: '',
    noticePeriodDays: '',
    coverNote: '',
    website: '', // honeypot trap
  });

  const [trackCode, setTrackCode] = useState(searchParams.get('track') || '');
  const [trackResult, setTrackResult] = useState(null);
  const [trackError, setTrackError] = useState('');
  const [tracking, setTracking] = useState(false);

  const loadJobs = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '9' });
      if (search) qs.set('search', search);
      if (typeFilter) qs.set('employmentType', typeFilter);

      const [cfgRes, jobsRes] = await Promise.all([
        fetch(`${apiBase}/careers/config`).then((r) => r.json()),
        fetch(`${apiBase}/careers/jobs?${qs.toString()}`).then((r) => r.json()),
      ]);
      if (cfgRes?.data) setConfig(cfgRes.data);
      setJobs(jobsRes?.data || []);
      setMeta(jobsRes?.meta || null);
    } catch {
      toast.error('Could not load open positions.');
    } finally {
      setLoading(false);
    }
  }, [apiBase, page, search, typeFilter, toast]);

  useEffect(() => {
    const t = setTimeout(loadJobs, 200);
    return () => clearTimeout(t);
  }, [loadJobs]);

  const handleTrack = useCallback(async (codeOverride) => {
    const code = (codeOverride ?? trackCode).trim().toUpperCase();
    if (!code) return;
    setTracking(true);
    setTrackError('');
    setTrackResult(null);
    try {
      const res = await fetch(`${apiBase}/careers/track/${encodeURIComponent(code)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Tracking code not found');
      setTrackResult(json.data);
    } catch (err) {
      setTrackError(err.message);
    } finally {
      setTracking(false);
    }
  }, [apiBase, trackCode]);

  useEffect(() => {
    const initialTrack = searchParams.get('track');
    if (initialTrack) handleTrack(initialTrack);
  }, [searchParams, handleTrack]);

  const handleApply = async (e) => {
    e.preventDefault();
    if (!selectedJob) return;
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('firstName', form.firstName);
      fd.append('lastName', form.lastName);
      fd.append('email', form.email);
      if (form.phone) fd.append('phone', form.phone);
      if (form.resumeUrl) fd.append('resumeUrl', form.resumeUrl);
      if (form.expectedSalary) fd.append('expectedSalary', form.expectedSalary);
      if (form.noticePeriodDays) fd.append('noticePeriodDays', form.noticePeriodDays);
      if (form.coverNote) fd.append('coverNote', form.coverNote);
      fd.append('website', form.website);
      if (resumeFile) fd.append('resume', resumeFile);

      const res = await fetch(`${apiBase}/careers/jobs/${selectedJob.id}/apply`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || 'Application failed');

      setConfirmation(json.data);
      setTrackCode(json.data.trackingToken);
      setSelectedJob(null);
      setResumeFile(null);
      setForm({ firstName: '', lastName: '', email: '', phone: '', resumeUrl: '', expectedSalary: '', noticePeriodDays: '', coverNote: '', website: '' });
      toast.success('Application submitted!');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f8fa]">
      {/* Header */}
      <header className="bg-slate-900 text-white">
        <div className="max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-teal-600 flex items-center justify-center font-display font-extrabold text-sm">M</div>
            <div>
              <p className="font-display font-bold text-base">{config.companyName}</p>
              <p className="text-[11px] text-teal-300">Careers Portal</p>
            </div>
          </div>
          <Link to="/login" className="text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-1">
            Employee Sign In <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="max-w-6xl mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-300">Open Roles</p>
            <h1 className="text-3xl sm:text-4xl font-display font-bold leading-tight">
              Build your next chapter with {config.companyName}.
            </h1>
            <p className="text-sm text-slate-300 max-w-xl">
              Explore open positions across engineering, operations, finance, and people teams. Apply directly and track your status online.
            </p>
          </div>
          <div className="lg:col-span-5">
            <div className="bg-white/10 border border-white/15 backdrop-blur rounded-2xl p-5 space-y-3">
              <p className="text-xs font-semibold text-teal-200 uppercase tracking-wide">Track Your Application</p>
              <div className="flex gap-2">
                <input
                  value={trackCode}
                  onChange={(e) => setTrackCode(e.target.value)}
                  placeholder="APP-XXXXXXXXXX"
                  className="flex-1 rounded-lg bg-slate-950/60 border border-white/20 px-3 py-2 text-xs text-white placeholder:text-slate-400 font-mono focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <Button size="sm" loading={tracking} onClick={() => handleTrack()}>Track</Button>
              </div>
              {trackError && <p className="text-xs text-rose-300">{trackError}</p>}
              {trackResult && (
                <div className="rounded-lg bg-slate-950/60 border border-white/10 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{trackResult.jobTitle}</span>
                    <Badge variant={statusBadgeVariant(trackResult.stage)}>{humanize(trackResult.stage)}</Badge>
                  </div>
                  <p className="text-slate-300">{trackResult.jobCode} · Applied {formatDate(trackResult.submittedAt)}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8 space-y-6">
        {confirmation && (
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-emerald-700 mt-0.5 shrink-0" />
              <div className="text-sm text-emerald-900">
                <p className="font-semibold">Application received for {confirmation.jobTitle}!</p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Save your tracking code: <strong className="font-mono">{confirmation.trackingToken}</strong>
                </p>
              </div>
            </div>
            <Button size="xs" variant="secondary" onClick={() => setConfirmation(null)}>Dismiss</Button>
          </div>
        )}

        <Card className="p-4 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder="Search role, keyword, or location..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <Select className="w-48" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}>
            <option value="">All Employment Types</option>
            {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'].map((t) => (
              <option key={t} value={t}>{humanize(t)}</option>
            ))}
          </Select>
        </Card>

        {loading ? (
          <LoadingState label="Loading open roles..." />
        ) : jobs.length === 0 ? (
          <Card><EmptyState icon={Briefcase} title="No open positions right now" description="Check back soon or adjust your search filters." /></Card>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {jobs.map((job) => (
                <Card key={job.id} className="p-5 flex flex-col justify-between gap-4 hover:border-teal-300 transition-colors">
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-mono text-slate-500">{job.code}</p>
                        <h3 className="text-base font-semibold text-slate-900 mt-0.5">{job.title}</h3>
                      </div>
                      <Badge variant="brand">{humanize(job.employmentType)}</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {job.location}</span>
                      {job.department?.name && <span>· {job.department.name}</span>}
                    </div>
                    <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">{job.description}</p>
                    {(job.salaryMin || job.salaryMax) && (
                      <p className="text-xs font-medium text-teal-800">
                        {job.salaryMin ? formatCurrency(job.salaryMin, job.currency) : ''} – {job.salaryMax ? formatCurrency(job.salaryMax, job.currency) : ''} / yr
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                    <span className="text-[11px] text-slate-500">{job.openPositions} opening(s)</span>
                    <Button size="xs" onClick={() => setSelectedJob(job)}>View & Apply</Button>
                  </div>
                </Card>
              ))}
            </div>
            <Card className="overflow-hidden">
              <Pagination meta={meta} loading={loading} label="open roles" onPageChange={setPage} />
            </Card>
          </>
        )}
      </main>

      <Modal
        open={Boolean(selectedJob)}
        onClose={() => setSelectedJob(null)}
        title={selectedJob ? selectedJob.title : ''}
        subtitle={selectedJob ? `${selectedJob.code} · ${selectedJob.location} · ${humanize(selectedJob.employmentType)}` : ''}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSelectedJob(null)}>Cancel</Button>
            <Button type="submit" form="careers-apply-form" loading={submitting}>Submit Application</Button>
          </>
        }
      >
        {selectedJob && (
          <div className="space-y-5">
            <div className="bg-slate-50 rounded-xl p-4 text-xs text-slate-700 space-y-2">
              <p className="leading-relaxed whitespace-pre-line">{selectedJob.description}</p>
              {selectedJob.requirements && (
                <>
                  <p className="font-semibold text-slate-900 pt-1">Requirements</p>
                  <p className="whitespace-pre-line text-slate-600">{selectedJob.requirements}</p>
                </>
              )}
            </div>

            <form id="careers-apply-form" onSubmit={handleApply} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Hidden honeypot field for bot filtering */}
              <div className="hidden" aria-hidden="true">
                <input tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
              </div>

              <Field label="First Name" required><Input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required /></Field>
              <Field label="Last Name" required><Input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required /></Field>
              <Field label="Email" required><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></Field>
              <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
              <Field label="Expected Annual Salary"><Input type="number" min="0" value={form.expectedSalary} onChange={(e) => setForm({ ...form, expectedSalary: e.target.value })} /></Field>
              <Field label="Notice Period (days)"><Input type="number" min="0" max="180" value={form.noticePeriodDays} onChange={(e) => setForm({ ...form, noticePeriodDays: e.target.value })} /></Field>

              <div className="sm:col-span-2">
                <Field label="Resume (PDF, DOC, DOCX — max 10 MB)">
                  <div className="flex flex-col sm:flex-row gap-3">
                    {config.resumeUploadEnabled && (
                      <label className="flex-1 flex items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-600 cursor-pointer hover:border-teal-500">
                        <UploadCloud className="h-4 w-4 text-slate-400 shrink-0" />
                        <span className="truncate">{resumeFile ? resumeFile.name : 'Upload resume file'}</span>
                        <input
                          type="file"
                          accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                          className="hidden"
                          onChange={(e) => setResumeFile(e.target.files?.[0] || null)}
                        />
                      </label>
                    )}
                    <Input
                      className="flex-1"
                      placeholder="Or paste https:// resume link"
                      value={form.resumeUrl}
                      onChange={(e) => setForm({ ...form, resumeUrl: e.target.value })}
                    />
                  </div>
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Cover Note">
                  <Textarea rows={3} value={form.coverNote} onChange={(e) => setForm({ ...form, coverNote: e.target.value })} placeholder="Share why you're a great fit..." />
                </Field>
              </div>
              {config.captchaRequired && (
                <p className="sm:col-span-2 text-xs text-amber-700">
                  Note: Server CAPTCHA verification is enabled — configure VITE_TURNSTILE_SITE_KEY widget before accepting public traffic.
                </p>
              )}
            </form>
          </div>
        )}
      </Modal>
    </div>
  );
}
