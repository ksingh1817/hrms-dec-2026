export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function wrapLayout({ title, greeting, bodyLines = [], ctaLabel = null, ctaUrl = null, footerNote = null }) {
  const safeTitle = escapeHtml(title);
  const safeGreeting = escapeHtml(greeting);
  const paragraphsHtml = bodyLines
    .map((line) => `<p style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.55;">${escapeHtml(line)}</p>`)
    .join('\n');
  const ctaHtml =
    ctaLabel && ctaUrl
      ? `<p style="margin:20px 0;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px;">${escapeHtml(ctaLabel)}</a></p>`
      : '';
  const safeFooter = escapeHtml(
    footerNote || 'This is an automated message from Meridian HRMS. Please sign in to the portal for full details.'
  );

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;padding:18px 24px;">
        <p style="margin:0;color:#ffffff;font-size:15px;font-weight:700;">Meridian HRMS</p>
      </div>
      <div style="padding:24px;">
        <h2 style="margin:0 0 14px;color:#0f172a;font-size:18px;">${safeTitle}</h2>
        <p style="margin:0 0 12px;color:#0f172a;font-size:14px;">${safeGreeting}</p>
        ${paragraphsHtml}
        ${ctaHtml}
      </div>
      <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 24px;">
        <p style="margin:0;color:#64748b;font-size:12px;">${safeFooter}</p>
      </div>
    </div>
  </body>
</html>`;

  const text = [
    'Meridian HRMS',
    '=============',
    title,
    '',
    greeting,
    '',
    ...bodyLines,
    ...(ctaLabel && ctaUrl ? ['', `${ctaLabel}: ${ctaUrl}`] : []),
    '',
    footerNote || 'Please sign in to the HRMS portal for full details.',
  ].join('\n');

  return { html, text };
}

export function renderEmailTemplate(templateKey, data = {}) {
  const appUrl = String(data.appUrl || '').replace(/\/$/, '');

  switch (templateKey) {
    case 'leave_applied':
      return {
        subject: `Leave Approval Needed: ${data.employeeName} (${data.leaveTypeName})`,
        ...wrapLayout({
          title: 'New Leave Request',
          greeting: `Hello ${data.recipientName || 'Manager'},`,
          bodyLines: [
            `${data.employeeName} submitted leave request ${data.requestNumber} for ${data.totalDays} day(s) (${data.leaveTypeName}).`,
            `Dates: ${data.startDate} to ${data.endDate}.`,
            'Please review and approve or reject this request in the portal.',
          ],
          ctaLabel: appUrl ? 'Review Leave Requests' : null,
          ctaUrl: appUrl ? `${appUrl}/leaves` : null,
        }),
      };

    case 'leave_decision':
      return {
        subject: `Leave Request ${data.status}: ${data.requestNumber}`,
        ...wrapLayout({
          title: `Leave Request ${data.status}`,
          greeting: `Hello ${data.recipientName || 'Team Member'},`,
          bodyLines: [
            `Your ${data.leaveTypeName} request (${data.requestNumber}) for ${data.startDate} to ${data.endDate} has been ${data.status}.`,
            ...(data.comment ? [`Comment: ${data.comment}`] : []),
          ],
          ctaLabel: appUrl ? 'View Leave Balance' : null,
          ctaUrl: appUrl ? `${appUrl}/leaves` : null,
        }),
      };

    case 'regularization_decision':
      return {
        subject: `Attendance Regularization ${data.status}: ${data.date}`,
        ...wrapLayout({
          title: `Regularization ${data.status}`,
          greeting: `Hello ${data.recipientName || 'Team Member'},`,
          bodyLines: [
            `Your attendance regularization request for ${data.date} has been ${data.status}.`,
            ...(data.comment ? [`Reviewer note: ${data.comment}`] : []),
          ],
          ctaLabel: appUrl ? 'Open Attendance' : null,
          ctaUrl: appUrl ? `${appUrl}/attendance` : null,
        }),
      };

    case 'overtime_requested':
      return {
        subject: `Overtime Approval Needed: ${data.employeeName} (${data.requestNumber})`,
        ...wrapLayout({
          title: 'Overtime Approval Request',
          greeting: `Hello ${data.recipientName || 'Manager'},`,
          bodyLines: [
            `${data.employeeName} logged ${data.overtimeMinutes} minutes of ${data.category} overtime on ${data.date} (${data.requestNumber}).`,
            'Unapproved overtime is excluded from payroll until reviewed.',
          ],
          ctaLabel: appUrl ? 'Review Overtime' : null,
          ctaUrl: appUrl ? `${appUrl}/overtime` : null,
        }),
      };

    case 'overtime_decision':
      return {
        subject: `Overtime Request ${data.status}: ${data.requestNumber}`,
        ...wrapLayout({
          title: `Overtime ${data.status}`,
          greeting: `Hello ${data.recipientName || 'Team Member'},`,
          bodyLines: [
            `Your overtime request ${data.requestNumber} for ${data.date} is now ${data.status}.`,
            ...(data.approvedMinutes ? [`Approved minutes: ${data.approvedMinutes}`] : []),
            ...(data.comment ? [`Comment: ${data.comment}`] : []),
          ],
          ctaLabel: appUrl ? 'View Overtime Status' : null,
          ctaUrl: appUrl ? `${appUrl}/overtime` : null,
        }),
      };

    case 'asset_allocated':
      return {
        subject: `Asset Allocated: ${data.assetTag} (${data.assetName})`,
        ...wrapLayout({
          title: 'New Company Asset Assigned',
          greeting: `Hello ${data.recipientName || 'Team Member'},`,
          bodyLines: [
            `You have been assigned ${data.assetName} (Tag: ${data.assetTag}).`,
            'Please sign in to acknowledge receipt in the Assets module.',
          ],
          ctaLabel: appUrl ? 'View My Assets' : null,
          ctaUrl: appUrl ? `${appUrl}/assets` : null,
        }),
      };

    case 'asset_submission_status':
      return {
        subject: `Asset Return Processed: ${data.assetTag}`,
        ...wrapLayout({
          title: 'Asset Submission Completed',
          greeting: `Hello ${data.recipientName || 'Team Member'},`,
          bodyLines: [
            `Your return of ${data.assetName} (${data.assetTag}) was inspected and marked ${data.status}.`,
            `Recorded condition: ${data.condition}.`,
          ],
        }),
      };

    case 'interview_scheduled':
      return {
        subject: `Interview Scheduled: ${data.roundName} — ${data.jobTitle}`,
        ...wrapLayout({
          title: 'Interview Invitation',
          greeting: `Hello ${data.recipientName || 'Candidate'},`,
          bodyLines: [
            `Your ${data.roundName} interview for ${data.jobTitle} has been scheduled.`,
            `Date & Time: ${data.scheduledAt}`,
            `Mode: ${data.mode} (${data.durationMinutes || 60} mins)`,
            ...(data.meetingLink ? [`Meeting link: ${data.meetingLink}`] : []),
          ],
        }),
      };

    case 'candidate_offer':
      return {
        subject: `Job Offer Update: ${data.jobTitle}`,
        ...wrapLayout({
          title: 'Job Offer Notification',
          greeting: `Hello ${data.recipientName || 'Candidate'},`,
          bodyLines: [
            `We have issued an offer update for the ${data.jobTitle} position (status: ${data.status}).`,
            ...(data.startDate ? [`Proposed start date: ${data.startDate}`] : []),
            'Please respond to our recruiting team with any questions.',
          ],
          footerNote: 'For confidentiality, detailed compensation figures are omitted from automated email notifications.',
        }),
      };

    case 'payslip_published':
      return {
        subject: `Payslip Ready: ${data.periodLabel}`,
        ...wrapLayout({
          title: 'Your Payslip Is Available',
          greeting: `Hello ${data.recipientName || 'Team Member'},`,
          bodyLines: [
            `Your payslip for ${data.periodLabel} (${data.runCode}) is now available in the Meridian HRMS portal.`,
            'Sign in to review and download your payslip securely.',
          ],
          ctaLabel: appUrl ? 'Open Payroll' : null,
          ctaUrl: appUrl ? `${appUrl}/payroll` : null,
          footerNote: 'For your privacy, salary amounts and bank details are never sent in email notifications.',
        }),
      };

    case 'onboarding_started':
      return {
        subject: `Welcome! Your Onboarding Plan Is Ready`,
        ...wrapLayout({
          title: 'Onboarding Checklist Started',
          greeting: `Hello ${data.recipientName || 'New Hire'},`,
          bodyLines: [
            `Your onboarding checklist has been created starting ${data.startDate}.`,
            'Please sign in to review your assigned tasks and target dates.',
          ],
          ctaLabel: appUrl ? 'View Onboarding' : null,
          ctaUrl: appUrl ? `${appUrl}/onboarding` : null,
        }),
      };

    case 'offboarding_initiated':
      return {
        subject: `Offboarding Clearance Initiated`,
        ...wrapLayout({
          title: 'Offboarding Process Started',
          greeting: `Hello ${data.recipientName || 'Team Member'},`,
          bodyLines: [
            `An offboarding clearance case has been initiated with last working day ${data.lastWorkingDate}.`,
            'Please ensure all pending checklist items and company assets are submitted on time.',
          ],
        }),
      };

    case 'application_received':
      return {
        subject: `Application Received: ${data.jobTitle}`,
        ...wrapLayout({
          title: 'Thank You for Applying!',
          greeting: `Hello ${data.recipientName || 'Applicant'},`,
          bodyLines: [
            `We have received your application for the ${data.jobTitle} position.`,
            `Your application tracking code is: ${data.trackingToken}`,
            'You can check your application status anytime on our Careers portal.',
          ],
          ctaLabel: appUrl && data.trackingToken ? 'Track Application Status' : null,
          ctaUrl: appUrl && data.trackingToken ? `${appUrl}/careers?track=${encodeURIComponent(data.trackingToken)}` : null,
        }),
      };

    case 'smtp_test':
    default:
      return {
        subject: data.subject || 'Meridian HRMS — SMTP Test Email',
        ...wrapLayout({
          title: 'SMTP Notification Test',
          greeting: `Hello ${data.recipientName || 'Administrator'},`,
          bodyLines: [
            'This test email confirms that your Nodemailer SMTP settings in Meridian HRMS are working correctly.',
            `Sent at: ${new Date().toISOString()}`,
          ],
        }),
      };
  }
}
