import { z } from 'zod';
import { milestoneAmounts, proposalTotals, type Proposal } from '../../../packages/shared/src/index';
import { now, today, uid, type Db, type Row } from './core';
import { createInvoice, ownedRow } from './domain';
import { HttpError, type AuthContext } from './perm';

/**
 * Project proposals for freelancers and agencies: requirements, features priced one by one
 * (some optional for the client to add), milestones. Accepting one makes a draft invoice per milestone.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const text = (max: number) => z.string().trim().max(max).default('');
const price = z.number().int().min(0).max(1e13);

export const proposalSchema = z.object({
  businessId: z.string().min(1, 'Choose the business'),
  clientId: z.string().min(1, 'Choose the client'),
  title: z.string().trim().min(2, 'Give the project a title').max(200),
  summary: text(3000),
  requirements: text(6000),
  sections: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Name each section').max(120),
        features: z
          .array(
            z.object({
              name: z.string().trim().min(1, 'Name each feature').max(200),
              description: text(1000),
              days: z.number().min(0).max(3650).default(0),
              price,
              optional: z.boolean().default(false),
              included: z.boolean().default(false),
            }),
          )
          .max(100),
      }),
    )
    .min(1, 'Add at least one section')
    .max(30),
  milestones: z.array(z.object({ name: z.string().trim().min(1).max(120), percent: z.number().min(1).max(100), when: text(200) })).max(20).default([]),
  timelineDays: z.number().int().min(0).max(3650).default(0),
  discount: price.default(0),
  issueDate: isoDate.optional(),
  validUntil: isoDate,
  terms: text(4000),
  notes: text(4000),
});
export type ProposalBody = z.infer<typeof proposalSchema>;

const SELECT = `select p.*, c.name as client_name from proposal p join client c on c.id = p.client_id`;

function map(r: Row): Proposal {
  const sections = JSON.parse(r.sections);
  const t = proposalTotals(sections, r.discount, r.timeline_days);
  return {
    id: r.id,
    number: r.number,
    businessId: r.business_id,
    clientId: r.client_id,
    clientName: r.client_name,
    title: r.title,
    summary: r.summary,
    requirements: r.requirements,
    sections,
    milestones: JSON.parse(r.milestones),
    timelineDays: r.timeline_days,
    discount: r.discount,
    validUntil: r.valid_until,
    issueDate: r.issue_date,
    terms: r.terms,
    notes: r.notes,
    status: r.status,
    invoiceIds: JSON.parse(r.invoice_ids || '[]'),
    currency: r.currency,
    currencyPrecision: r.currency_precision,
    ...t,
    createdAt: r.created_at,
  };
}

export function getProposal(db: Db, tenantId: string, id: string): Proposal {
  const r = db.get(`${SELECT} where p.id = ? and p.tenant_id = ?`, id, tenantId);
  if (!r) throw new HttpError(404, 'Proposal not found.');
  return map(r);
}

export function listProposals(db: Db, tenantId: string, status?: string): Proposal[] {
  return db.all(`${SELECT} where p.tenant_id = ? ${status ? 'and p.status = ?' : ''} order by p.created_at desc limit 300`, tenantId, ...(status ? [status] : [])).map(map);
}

function ownProposal(db: Db, tenantId: string, id: string): Row {
  const r = db.get('select * from proposal where id = ? and tenant_id = ?', id, tenantId);
  if (!r) throw new HttpError(404, 'Proposal not found.');
  return r;
}

function checkMilestones(m: ProposalBody['milestones']) {
  if (!m.length) return;
  const sum = m.reduce((a, x) => a + x.percent, 0);
  if (Math.abs(sum - 100) > 0.001) throw new HttpError(422, `Milestones add up to ${sum}%; they must add up to 100%.`);
}

function nextNumber(db: Db, tenantId: string): string {
  const n = db.get("select count(*) as n from proposal where tenant_id = ?", tenantId)!.n;
  for (let i = n + 1; ; i++) {
    const num = `PRP-${String(i).padStart(4, '0')}`;
    if (!db.get('select 1 from proposal where tenant_id = ? and number = ?', tenantId, num)) return num;
  }
}

export function saveProposal(db: Db, auth: AuthContext, body: ProposalBody, id?: string): Proposal {
  return db.tx(() => {
    checkMilestones(body.milestones);
    const biz = ownedRow(db, 'business', auth.tenantId, body.businessId);
    ownedRow(db, 'client', auth.tenantId, body.clientId);
    const issue = body.issueDate ?? today();
    if (body.validUntil < issue) throw new HttpError(422, 'The proposal cannot expire before it is issued.');
    const values = [body.businessId, body.clientId, body.title, body.summary, body.requirements, JSON.stringify(body.sections), JSON.stringify(body.milestones), body.timelineDays, body.discount, issue, body.validUntil, body.terms, body.notes];
    if (id) {
      const ex = ownProposal(db, auth.tenantId, id);
      if (ex.status === 'accepted') throw new HttpError(409, 'An accepted proposal cannot be changed. Its invoices are already made.');
      db.run(
        'update proposal set business_id=?, client_id=?, title=?, summary=?, requirements=?, sections=?, milestones=?, timeline_days=?, discount=?, issue_date=?, valid_until=?, terms=?, notes=?, currency=?, currency_precision=?, updated_at=? where id=? and tenant_id=?',
        ...values, biz.currency, biz.currency_precision, now(), id, auth.tenantId,
      );
      db.audit(auth.tenantId, auth.userId, 'proposal.update', 'proposal', id, { title: body.title });
      return getProposal(db, auth.tenantId, id);
    }
    const newId = uid();
    db.run(
      `insert into proposal (id, tenant_id, business_id, client_id, title, summary, requirements, sections, milestones, timeline_days, discount, issue_date, valid_until, terms, notes, currency, currency_precision, number, status, invoice_ids, created_by, created_at, updated_at)
       values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      newId, auth.tenantId, ...values, biz.currency, biz.currency_precision, nextNumber(db, auth.tenantId), 'draft', '[]', auth.userId, now(), now(),
    );
    db.audit(auth.tenantId, auth.userId, 'proposal.create', 'proposal', newId, { title: body.title });
    return getProposal(db, auth.tenantId, newId);
  });
}

export const statusSchema = z.object({ status: z.enum(['draft', 'sent', 'rejected']) });

export function setProposalStatus(db: Db, auth: AuthContext, id: string, status: 'draft' | 'sent' | 'rejected'): Proposal {
  const ex = ownProposal(db, auth.tenantId, id);
  if (ex.status === 'accepted') throw new HttpError(409, 'This proposal is already accepted.');
  db.run('update proposal set status = ?, updated_at = ? where id = ?', status, now(), id);
  db.audit(auth.tenantId, auth.userId, `proposal.${status}`, 'proposal', id, {});
  return getProposal(db, auth.tenantId, id);
}

/**
 * The client said yes: one draft invoice per milestone (or one invoice listing the included features
 * when there are no milestones). Drafts, so each one is issued when its milestone is reached.
 */
export function acceptProposal(db: Db, auth: AuthContext, id: string, canVerify: boolean): { proposal: Proposal; invoiceIds: string[] } {
  return db.tx(() => {
    const p = getProposal(db, auth.tenantId, id);
    if (p.status === 'accepted') return { proposal: p, invoiceIds: p.invoiceIds };
    if (p.total <= 0) throw new HttpError(422, 'Add at least one priced feature before accepting.');
    const t = today();
    const make = (lines: { name: string; description: string; price: number }[], ref: string, n: number, discount = 0) =>
      createInvoice(
        db,
        auth,
        {
          businessId: p.businessId,
          clientId: p.clientId,
          issueDate: t,
          dueDate: t,
          reference: ref,
          billingAddress: '',
          lines: lines.map((l) => ({ serviceId: null, name: l.name.slice(0, 200), description: l.description.slice(0, 2000), qty: 1000, unit: '', unitPrice: l.price, discountType: 'percent' as const, discountValue: 0, taxRateBp: 0 })),
          overallDiscountType: 'fixed',
          overallDiscountValue: discount,
          charges: [],
          notes: `${p.number} · ${p.title}`,
          paymentTerms: p.terms.slice(0, 2000),
          installments: [],
          clientRequestId: `prp-${p.id}-${n}`.slice(0, 64),
          overrideCreditLimit: false,
          finalize: false,
        },
        canVerify,
      ).id;
    let invoiceIds: string[];
    if (p.milestones.length) {
      const amounts = milestoneAmounts(p.total, p.milestones);
      invoiceIds = p.milestones.map((m, i) => make([{ name: `${p.title}: ${m.name} (${m.percent}%)`, description: m.when, price: amounts[i] }], `${p.number} · milestone ${i + 1}`, i));
    } else {
      const lines = p.sections.flatMap((s) => s.features.filter((f) => !f.optional || f.included).map((f) => ({ name: f.name, description: [s.name, f.description].filter(Boolean).join(' · '), price: f.price })));
      invoiceIds = [make(lines.filter((l) => l.price > 0), p.number, 0, Math.min(p.discount, p.subtotal))];
    }
    db.run("update proposal set status = 'accepted', invoice_ids = ?, accepted_at = ?, updated_at = ? where id = ?", JSON.stringify(invoiceIds), now(), now(), id);
    db.audit(auth.tenantId, auth.userId, 'proposal.accept', 'proposal', id, { invoices: invoiceIds.length, total: p.total });
    return { proposal: getProposal(db, auth.tenantId, id), invoiceIds };
  });
}

export function deleteProposal(db: Db, auth: AuthContext, id: string) {
  const ex = ownProposal(db, auth.tenantId, id);
  if (ex.status === 'accepted') throw new HttpError(409, 'An accepted proposal cannot be deleted.');
  db.run('delete from proposal where id = ?', id);
  db.audit(auth.tenantId, auth.userId, 'proposal.delete', 'proposal', id, {});
  return { ok: true };
}
