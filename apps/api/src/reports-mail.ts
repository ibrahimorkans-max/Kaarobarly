import type { Db } from './core';
import { getReportSchedule, markSent, salesSummary } from './customers';
import { sendEmail } from './messaging';
import { HttpError } from './perm';

// Scheduled sales reports by email (server only: phones never send mail).

const day = (d: Date) => d.toISOString().slice(0, 10);
const back = (d: Date, n: number) => day(new Date(d.getTime() - n * 86_400_000));

/** Send the daily (today) or weekly (last 7 days) summary to the saved addresses now. */
export async function sendReportNow(db: Db, tenantId: string, kind: 'daily' | 'weekly' = 'daily'): Promise<{ sent: number }> {
  const s = getReportSchedule(db, tenantId);
  if (!s.emails.length) throw new HttpError(422, 'Add an email address first.');
  const now = new Date();
  const { subject, text } = salesSummary(db, tenantId, kind === 'daily' ? day(now) : back(now, 6), day(now));
  for (const to of s.emails) await sendEmail(db, to, subject, text);
  return { sent: s.emails.length };
}

/** Run every few minutes: sends each business's report once its time has passed today. Weekly goes on Sundays. */
export async function runScheduledReports(db: Db) {
  const now = new Date();
  const today = day(now);
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  for (const t of db.all("select tenant_id from tenant_setting where key = 'report_schedule'")) {
    const tenantId = t.tenant_id as string;
    const s = getReportSchedule(db, tenantId);
    if (!s.emails.length || hm < s.at) continue;
    try {
      if (s.daily && s.lastDaily !== today) {
        markSent(db, tenantId, 'daily', today);
        await sendReportNow(db, tenantId, 'daily');
      }
      if (s.weekly && now.getDay() === 0 && s.lastWeekly !== today) {
        markSent(db, tenantId, 'weekly', today);
        await sendReportNow(db, tenantId, 'weekly');
      }
    } catch (e) {
      console.error(`Scheduled report for ${tenantId} failed:`, e);
    }
  }
}
