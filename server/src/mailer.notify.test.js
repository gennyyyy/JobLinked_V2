import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// mailer.js builds its transport lazily on the first real send, so mocking
// nodemailer before the import is enough; each case gets a fresh module and a
// fresh sendMail spy, as ba.test.js does for the auth mails.
const previousSmtpHost = process.env.SMTP_HOST;

const jsonLines = (spy) => spy.mock.calls.map(([line]) => JSON.parse(line));
const sentKind = (info) => jsonLines(info).find((line) => line.event === 'mail_sent')?.kind;

const loadMailer = async () => {
  const sendMail = vi.fn().mockResolvedValue({});
  vi.resetModules();
  vi.doMock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const mailer = await import('./mailer.js');
  return { ...mailer, sendMail, info };
};

beforeEach(() => {
  process.env.SMTP_HOST = 'smtp.test';
});

afterEach(() => {
  vi.doUnmock('nodemailer');
  vi.restoreAllMocks();
  if (previousSmtpHost === undefined) delete process.env.SMTP_HOST;
  else process.env.SMTP_HOST = previousSmtpHost;
});

describe('sendApplicationStatusEmail', () => {
  it('sends the status update with the exact subject, CTA and footer', async () => {
    const { sendApplicationStatusEmail, sendMail, info } = await loadMailer();
    const url = 'https://jobs.example.com/seeker/applications';

    const sent = await sendApplicationStatusEmail({
      to: 'seeker@example.com',
      name: 'Nova',
      status: 'shortlisted',
      jobTitle: 'Senior Dev',
      url,
    });

    expect(sent).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const [mail] = sendMail.mock.calls[0];
    expect(mail.to).toBe('seeker@example.com');
    expect(mail.subject).toBe('Application shortlisted: Senior Dev');
    expect(sentKind(info)).toBe('application_status');
    expect(mail.html).toContain('Hi Nova,');
    expect(mail.html).toContain('Your application for “Senior Dev” is now shortlisted.');
    expect(mail.html).toContain(`href="${url}"`);
    expect(mail.html).toContain('>View my applications</a>');
    expect(mail.text).toContain('Your application for “Senior Dev” is now shortlisted.');
    expect(mail.text).toContain(url);
    expect(mail.html).toContain('You’re receiving this because of an update to one of your JobLinked applications.');
  });

  it('escapes user data in the html part but keeps it intact in the text part', async () => {
    const { sendApplicationStatusEmail, sendMail } = await loadMailer();

    await sendApplicationStatusEmail({
      to: 'seeker@example.com',
      name: 'Nova',
      status: 'shortlisted',
      jobTitle: "O'Brien & Sons",
      url: 'https://jobs.example.com/seeker/applications',
    });

    const [mail] = sendMail.mock.calls[0];
    expect(mail.html).toContain('O&#39;Brien &amp; Sons');
    expect(mail.html).not.toContain("O'Brien & Sons");
    expect(mail.text).toContain("O'Brien & Sons");
  });
});

describe('sendNewApplicationEmail', () => {
  it('sends the new-applicant notice without any applicant name (ADR-060)', async () => {
    const { sendNewApplicationEmail, sendMail, info } = await loadMailer();
    const url = 'https://jobs.example.com/employer/applicants';

    const sent = await sendNewApplicationEmail({
      to: 'employer@example.com',
      name: 'Acme HR',
      jobTitle: 'Senior Dev',
      url,
    });

    expect(sent).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const [mail] = sendMail.mock.calls[0];
    expect(mail.to).toBe('employer@example.com');
    expect(mail.subject).toBe('New applicant: Senior Dev');
    expect(sentKind(info)).toBe('new_application');
    expect(mail.html).toContain('Hi Acme HR,');
    expect(mail.html).toContain('A new applicant applied for “Senior Dev”.');
    expect(mail.html).toContain(`href="${url}"`);
    expect(mail.html).toContain('>Review applicants</a>');
    expect(mail.html).toContain('You’re receiving this because someone applied to one of your JobLinked job posts.');
    // Exact text part: any applicant name would add a line and fail this.
    expect(mail.text).toBe(
      ['Hi Acme HR,', '', 'A new applicant applied for “Senior Dev”.', '', url, '', '— The JobLinked team'].join('\n')
    );
  });

  it('caps the subject at 80 characters with an ellipsis for a 200-character title', async () => {
    const { sendNewApplicationEmail, sendMail } = await loadMailer();

    await sendNewApplicationEmail({
      to: 'employer@example.com',
      name: 'Acme HR',
      jobTitle: 'x'.repeat(200),
      url: 'https://jobs.example.com/employer/applicants',
    });

    const [mail] = sendMail.mock.calls[0];
    expect(mail.subject.length).toBeLessThanOrEqual(80);
    expect(mail.subject.startsWith('New applicant: ')).toBe(true);
    expect(mail.subject.endsWith('…')).toBe(true);
  });
});

describe('sendSystemAnnouncementEmail', () => {
  it('sends the announcement and omits every CTA and url line when url is null', async () => {
    const { sendSystemAnnouncementEmail, sendMail, info } = await loadMailer();

    const sent = await sendSystemAnnouncementEmail({
      to: 'member@example.com',
      name: 'Nova',
      title: 'Scheduled maintenance',
      message: 'The portal will be down tonight.',
      url: null,
    });

    expect(sent).toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const [mail] = sendMail.mock.calls[0];
    expect(mail.to).toBe('member@example.com');
    expect(mail.subject).toBe('Scheduled maintenance');
    expect(sentKind(info)).toBe('system_announcement');
    expect(mail.html).toContain('Hi Nova,');
    expect(mail.html).toContain('Scheduled maintenance');
    expect(mail.html).toContain('The portal will be down tonight.');
    expect(mail.html).not.toContain('href=');
    expect(mail.html).not.toContain('Open JobLinked');
    expect(mail.text).toBe(
      [
        'Hi Nova,',
        '',
        'Scheduled maintenance',
        '',
        'The portal will be down tonight.',
        '',
        '— The JobLinked team',
      ].join('\n')
    );
    expect(mail.html).toContain('You’re receiving this because an announcement was sent to JobLinked members.');
  });

  it('adds the "Open JobLinked" CTA when url is present', async () => {
    const { sendSystemAnnouncementEmail, sendMail } = await loadMailer();
    const url = 'https://jobs.example.com/notifications';

    await sendSystemAnnouncementEmail({
      to: 'member@example.com',
      name: 'Nova',
      title: 'Scheduled maintenance',
      message: 'The portal will be down tonight.',
      url,
    });

    const [mail] = sendMail.mock.calls[0];
    expect(mail.html).toContain(`href="${url}"`);
    expect(mail.html).toContain('>Open JobLinked</a>');
    expect(mail.text).toContain(url);
  });

  it('caps the subject for a long announcement title', async () => {
    const { sendSystemAnnouncementEmail, sendMail } = await loadMailer();

    await sendSystemAnnouncementEmail({
      to: 'member@example.com',
      name: 'Nova',
      title: 'y'.repeat(200),
      message: 'Body.',
      url: null,
    });

    const [mail] = sendMail.mock.calls[0];
    expect(mail.subject.length).toBeLessThanOrEqual(80);
    expect(mail.subject.endsWith('…')).toBe(true);
  });
});
