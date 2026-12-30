import { z } from 'zod';
import type { Db } from './core';
import { need, type Req, type Res } from './perm';
import * as press from './press';
import type { AppLike } from './routes';
import { assertLimit } from './saas';

/** Printing press routes; the phone answers them too, except /press/roles and /press/files. */
export function registerPressRoutes(app: AppLike, db: Db) {
  const T = (req: Req) => req.auth.tenantId;
  const q = (req: Req, k: string) => String(req.query[k] ?? '');
  const id = (req: Req) => String(req.params.id);
  const floor = press.needAny('press.operate', 'press.vendors', 'invoices.view');
  const work = need('press.operate');
  const money = need('invoices.view');
  const sell = need('invoices.create');
  const manage = need('approvals.decide');
  const vendors = need('press.vendors');
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

  type Handler = (req: Req) => unknown;
  const get = (path: string, guard: unknown, h: Handler) => app.get(path, guard, (req: Req, res: Res) => res.json(h(req)));
  const put = (path: string, guard: unknown, h: Handler) => app.put(path, guard, (req: Req, res: Res) => res.json(h(req)));
  const post = (path: string, guard: unknown, h: Handler, status = 200) => app.post(path, guard, (req: Req, res: Res) => res.status(status).json(h(req)));

  get('/press/settings', floor, (r) => press.viewSettings(db, r.auth));
  put('/press/settings', need('businesses.manage'), (r) => press.saveSettings(db, r.auth, press.settingsSchema.parse(r.body)));
  post('/press/roles', need('users.manage'), (r) => press.addRoles(db, r.auth));
  get('/press/dashboard', floor, (r) => press.dashboard(db, r.auth));
  get('/press/report', need('reports.view'), (r) => press.report(db, r.auth, day.parse(q(r, 'from')), day.parse(q(r, 'to'))));
  get('/press/files/:id', floor, (r) => press.getFile(db, T(r), id(r)));

  get('/press/products', floor, (r) => press.listProducts(db, r.auth, q(r, 'status')));
  post('/press/products/starter', manage, (r) => press.addStarter(db, r.auth), 201);
  post('/press/products/bulk', manage, (r) => press.bulkPrices(db, r.auth, press.bulkSchema.parse(r.body)));
  get('/press/products/:id', floor, (r) => press.getProduct(db, r.auth, id(r)));
  post('/press/products', manage, (r) => press.saveProduct(db, r.auth, press.productSchema.parse(r.body)), 201);
  put('/press/products/:id', manage, (r) => press.saveProduct(db, r.auth, press.productSchema.parse(r.body), id(r)));
  post('/press/products/:id/prices', manage, (r) => press.addPrice(db, r.auth, id(r), press.priceBookSchema.parse(r.body)), 201);
  post('/press/products/:id/copy', manage, (r) => press.copyProduct(db, r.auth, id(r)), 201);
  post('/press/products/:id/archive', manage, (r) => press.archiveProduct(db, r.auth, id(r)));
  get('/press/price', money, (r) => {
    const n = (k: string) => (q(r, k) === '' ? undefined : Number(q(r, k)));
    return press.quotePrice(db, r.auth, press.priceSchema.parse({ productId: q(r, 'productId'), variant: q(r, 'variant'), clientId: q(r, 'clientId') || null, qty: n('qty') ?? 0, width: n('width'), height: n('height'), sizeUnit: q(r, 'sizeUnit') || undefined, finishing: q(r, 'finishing') ? q(r, 'finishing').split('|') : [], amount: n('amount') }));
  });

  get('/press/inquiries', money, (r) => press.listInquiries(db, T(r), q(r, 'status'), q(r, 'q')));
  get('/press/inquiries/:id', money, (r) => press.getInquiry(db, T(r), id(r)));
  post('/press/inquiries', sell, (r) => press.saveInquiry(db, r.auth, press.inquirySchema.parse(r.body)), 201);
  put('/press/inquiries/:id', sell, (r) => press.saveInquiry(db, r.auth, press.inquirySchema.parse(r.body), id(r)));
  post('/press/inquiries/:id/lost', sell, (r) => press.loseInquiry(db, r.auth, id(r), press.loseSchema.parse(r.body).reason));

  get('/press/quotes', money, (r) => press.listQuotes(db, r.auth, q(r, 'status'), q(r, 'q')));
  get('/press/quotes/:id', money, (r) => press.getQuote(db, r.auth, id(r)));
  post('/press/quotes', sell, (r) => press.saveQuote(db, r.auth, press.quoteSchema.parse(r.body)), 201);
  put('/press/quotes/:id', sell, (r) => press.saveQuote(db, r.auth, press.quoteSchema.parse(r.body), id(r)));
  post('/press/quotes/:id/status', sell, (r) => press.setQuoteStatus(db, r.auth, id(r), press.quoteStatusSchema.parse(r.body)));
  post('/press/quotes/:id/offers', sell, (r) => press.quoteOffer(db, r.auth, id(r), press.offerSchema.parse(r.body)), 201);

  get('/press/customers/:id', money, (r) => press.clientPress(db, r.auth, id(r)));
  put('/press/customers/:id', need('clients.manage'), (r) => press.saveTerms(db, r.auth, id(r), press.termsSchema.parse(r.body)));
  get('/press/orders', money, (r) => press.listOrders(db, r.auth, { status: q(r, 'status'), q: q(r, 'q'), clientId: q(r, 'clientId') }));
  get('/press/orders/:id', floor, (r) => press.getOrder(db, r.auth, id(r)));
  post('/press/orders', sell, (r) => press.createOrder(db, r.auth, press.orderSchema.parse(r.body)), 201);
  put('/press/orders/:id', sell, (r) => press.updateOrder(db, r.auth, id(r), press.orderUpdateSchema.parse(r.body)));
  post('/press/orders/:id/pay', need('payments.record'), (r) => press.payOrder(db, r.auth, id(r), press.paySchema.parse(r.body)));
  post('/press/orders/:id/cancel', sell, (r) => press.cancelOrder(db, r.auth, id(r), press.cancelSchema.parse(r.body)));
  post('/press/bills', need('invoices.finalize'), (r) => (assertLimit(db, T(r), 'invoice'), press.billOrders(db, r.auth, press.invoiceSchema.parse(r.body))), 201);

  get('/press/jobs', floor, (r) => press.listJobs(db, r.auth, { status: q(r, 'status'), q: q(r, 'q'), due: q(r, 'due') }));
  get('/press/jobs/:id', floor, (r) => press.getJob(db, r.auth, id(r)));
  get('/press/jobs/:id/card', floor, (r) => press.jobCard(db, r.auth, id(r)));
  put('/press/jobs/:id', sell, (r) => press.changeJob(db, r.auth, id(r), press.changeSchema.parse(r.body)));
  post('/press/jobs/:id/hold', work, (r) => press.holdJob(db, r.auth, id(r), press.holdSchema.parse(r.body)));
  post('/press/jobs/:id/repeat', sell, (r) => press.repeatJob(db, r.auth, id(r), press.repeatSchema.parse(r.body)), 201);
  post('/press/jobs/:id/art', work, (r) => press.addArt(db, r.auth, id(r), press.artSchema.parse(r.body)), 201);
  post('/press/jobs/:id/approve', work, (r) => press.quickApprove(db, r.auth, id(r), press.proofSchema.parse({ ...r.body, decision: 'approved' })));
  post('/press/art/:id/send', work, (r) => press.sendProof(db, r.auth, id(r)));
  post('/press/art/:id/decide', work, (r) => press.decideProof(db, r.auth, id(r), press.proofSchema.parse(r.body)));
  put('/press/jobs/:id/plan', work, (r) => press.planJob(db, r.auth, id(r), press.planSchema.parse(r.body)));
  post('/press/jobs/:id/ready', work, (r) => press.setReady(db, r.auth, id(r), press.readySchema.parse(r.body)));
  post('/press/steps/:id/action', work, (r) => press.stepAction(db, r.auth, id(r), press.stepActionSchema.parse(r.body)));
  put('/press/steps/:id', work, (r) => press.moveStep(db, r.auth, id(r), press.moveStepSchema.parse(r.body)));
  get('/press/schedule', floor, (r) => press.schedule(db, r.auth, q(r, 'mine') === '1'));
  // paper goes out through the storekeeper's permission or a job's own operator
  post('/press/jobs/:id/issue', press.needAny('stock.manage', 'press.operate'), (r) => press.issueStock(db, r.auth, id(r), press.issueSchema.parse(r.body)));
  post('/press/jobs/:id/return', press.needAny('stock.manage', 'press.operate'), (r) => press.returnStock(db, r.auth, id(r), press.issueSchema.parse(r.body)));
  get('/press/materials', floor, (r) => press.materials(db, T(r)));
  post('/press/jobs/:id/costs', need('press.costs'), (r) => press.addCost(db, r.auth, id(r), press.costSchema.parse(r.body)), 201);
  post('/press/jobs/:id/qc', work, (r) => press.inspect(db, r.auth, id(r), press.qcSchema.parse(r.body)));
  post('/press/jobs/:id/short', work, (r) => press.settleShort(db, r.auth, id(r), press.shortSchema.parse(r.body)));
  post('/press/jobs/:id/pack', work, (r) => press.packJob(db, r.auth, id(r), press.packSchema.parse(r.body)));
  post('/press/jobs/:id/complaint', sell, (r) => press.complain(db, r.auth, id(r), press.complaintSchema.parse(r.body)));

  get('/press/plates', floor, (r) => press.listPlates(db, r.auth, q(r, 'q')));
  post('/press/plates', work, (r) => press.savePlate(db, r.auth, press.plateSchema.parse(r.body)), 201);
  put('/press/plates/:id', work, (r) => press.savePlate(db, r.auth, press.plateSchema.parse(r.body), id(r)));

  get('/press/vendors', floor, (r) => press.listVendors(db, r.auth, q(r, 'q'), q(r, 'service')));
  put('/press/vendors/:id', vendors, (r) => press.saveVendor(db, r.auth, id(r), press.vendorProfileSchema.parse(r.body)));
  get('/press/rates', vendors, (r) => press.listRates(db, T(r), q(r, 'supplierId'), q(r, 'process')));
  post('/press/rates', vendors, (r) => press.addRate(db, r.auth, press.rateSchema.parse(r.body)), 201);
  get('/press/compare', vendors, (r) => press.compare(db, T(r), q(r, 'jobId')));
  post('/press/asks', vendors, (r) => press.askVendors(db, r.auth, press.askSchema.parse(r.body)), 201);
  post('/press/asks/:id/offers', vendors, (r) => press.askOffer(db, r.auth, id(r), press.askOfferSchema.parse(r.body)), 201);
  get('/press/vendor-orders', floor, (r) => press.listVendorOrders(db, r.auth, { status: q(r, 'status'), supplierId: q(r, 'supplierId') }));
  get('/press/vendor-orders/:id', floor, (r) => press.getVendorOrder(db, r.auth, id(r)));
  post('/press/vendor-orders', vendors, (r) => press.createVendorOrder(db, r.auth, press.vendorOrderSchema.parse(r.body)), 201);
  put('/press/vendor-orders/:id', vendors, (r) => press.vendorTerms(db, r.auth, id(r), press.vendorTermsSchema.parse(r.body)));
  post('/press/vendor-orders/:id/status', vendors, (r) => press.setVendorStatus(db, r.auth, id(r), press.vendorStatusSchema.parse(r.body)));
  post('/press/vendor-orders/:id/offers', vendors, (r) => press.vendorOffer(db, r.auth, id(r), press.offerSchema.parse(r.body)), 201);
  post('/press/vendor-orders/:id/receive', press.needAny('press.vendors', 'press.operate'), (r) => press.receiveVendor(db, r.auth, id(r), press.receiveSchema.parse(r.body)));
  post('/press/vendor-orders/:id/advance', need('finance.manage'), (r) => press.vendorAdvance(db, r.auth, id(r), press.advanceSchema.parse(r.body)));
  post('/press/vendor-orders/:id/bill', need('finance.manage'), (r) => press.billVendor(db, r.auth, id(r), press.billSchema.parse(r.body)));

  get('/press/challans', floor, (r) => press.listChallans(db, r.auth, { status: q(r, 'status'), kind: q(r, 'kind') }));
  get('/press/challans/:id', floor, (r) => press.getChallan(db, r.auth, id(r)));
  post('/press/challans', work, (r) => press.createChallan(db, r.auth, press.challanSchema.parse(r.body)), 201);
  post('/press/challans/:id/status', work, (r) => press.setChallanStatus(db, r.auth, id(r), press.challanStatusSchema.parse(r.body)));

  get('/press/approvals', floor, (r) => press.listApprovals(db, r.auth, q(r, 'status') || 'open'));
  post('/press/approvals/:id/decide', floor, (r) => press.decide(db, r.auth, id(r), press.decideSchema.parse(r.body)));
}
