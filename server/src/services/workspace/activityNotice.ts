import { z } from 'zod';

export const activityKind = 'workspace.activity_report';

const linkShape = z.object({
  app: z.literal('admin'), screen: z.literal('audit'), params: z.object({ activity: z.string() }),
});
const period = z.object({
  org: z.string(), branchId: z.string().min(1), span: z.literal('custom'), from: z.iso.date(), to: z.iso.date(),
});
const calendar = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

export function activityNotice(from: string, to: string) {
  const start = calendar.format(new Date(from));
  const dates = from === to ? start : start + ' to ' + calendar.format(new Date(to));
  return { title: 'Review company activity · ' + dates, body: 'Open this report in Admin Centre. Access is checked when you open it.' };
}

// Snoozing moves createdAt to the next morning. The original reporting
// period lives in the link, including on notices created before dated titles.
export function describeActivityLink(orgId: string, linkJson: string | null) {
  if (linkJson) {
    try {
      const link = linkShape.parse(JSON.parse(linkJson));
      const view = period.parse(JSON.parse(link.params.activity));
      if (view.org === orgId && view.from <= view.to) return activityNotice(view.from, view.to);
    } catch { /* Leave the rest of the person's inbox available. */ }
  }
  return {
    title: 'Check company activity dates',
    body: 'This report link could not be verified. In Admin Centre, open Scheduled activity links and check the dates.',
    linkJson: null,
  };
}
