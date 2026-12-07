/** Project proposals (freelancers, agencies): requirements, priced features, milestones. */

export interface ProposalFeature {
  name: string;
  description: string;
  /** estimated working days */
  days: number;
  /** proposed price, minor units */
  price: number;
  /** the client may add it; counted only when `included` */
  optional: boolean;
  included: boolean;
}

export interface ProposalSection {
  name: string;
  features: ProposalFeature[];
}

export interface ProposalMilestone {
  name: string;
  /** share of the total, 1–100 */
  percent: number;
  /** when it is due, in words: "On signing", "After design approval" */
  when: string;
}

export const PROPOSAL_STATUSES = ['draft', 'sent', 'accepted', 'rejected'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export const PROPOSAL_STATUS_LABELS: Record<ProposalStatus, string> = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected' };

export interface Proposal {
  id: string;
  number: string;
  businessId: string;
  clientId: string;
  clientName: string;
  title: string;
  summary: string;
  requirements: string;
  sections: ProposalSection[];
  milestones: ProposalMilestone[];
  /** working days; 0 = add up the features */
  timelineDays: number;
  discount: number;
  validUntil: string;
  issueDate: string;
  terms: string;
  notes: string;
  status: ProposalStatus;
  /** draft invoices made when it was accepted */
  invoiceIds: string[];
  currency: string;
  currencyPrecision: number;
  subtotal: number;
  optionalAvailable: number;
  total: number;
  days: number;
  createdAt: string;
}

/** Totals of a proposal: included features only, less the discount. */
export function proposalTotals(sections: ProposalSection[], discount: number, timelineDays = 0) {
  let subtotal = 0;
  let optionalAvailable = 0;
  let days = 0;
  for (const s of sections)
    for (const f of s.features) {
      if (!f.optional || f.included) {
        subtotal += f.price;
        days += f.days;
      } else optionalAvailable += f.price;
    }
  const total = Math.max(0, subtotal - Math.min(discount, subtotal));
  return { subtotal, optionalAvailable, total, days: timelineDays > 0 ? timelineDays : days };
}

/** Split a total over milestones by percent; the last one takes any rounding. */
export function milestoneAmounts(total: number, milestones: ProposalMilestone[]): number[] {
  if (!milestones.length) return [];
  const out = milestones.map((m) => Math.round((total * m.percent) / 100));
  out[out.length - 1] += total - out.reduce((a, b) => a + b, 0);
  return out;
}

const f = (name: string, description: string, days: number, rupees: number, optional = false): ProposalFeature => ({ name, description, days, price: rupees * 100, optional, included: false });

/** Ready-made starting points; every line stays editable. Prices are in rupees ×100 (minor units). */
export const PROPOSAL_TEMPLATES: { id: string; name: string; title: string; summary: string; requirements: string; sections: ProposalSection[]; milestones: ProposalMilestone[]; terms: string }[] = [
  {
    id: 'website',
    name: 'Business website',
    title: 'Business website',
    summary: 'A fast, mobile-friendly website that presents your business, brings in enquiries and is easy for you to update.',
    requirements: '• Up to 5 pages: Home, About, Services, Gallery, Contact\n• English and Urdu content\n• Contact form and WhatsApp button\n• Works well on phones',
    sections: [
      { name: 'Design', features: [f('Home page design', 'Layout, colours and visuals for the home page', 3, 25000), f('Inner page designs', 'About, Services, Gallery and Contact', 3, 20000), f('Logo refresh', 'Clean-up of your existing logo', 2, 10000, true)] },
      { name: 'Development', features: [f('Responsive build', 'Website built to work on phones, tablets and computers', 5, 40000), f('Contact form + WhatsApp', 'Enquiries arrive by email; WhatsApp chat button', 1, 8000), f('Urdu version', 'Right-to-left Urdu pages', 3, 18000, true), f('Blog / news section', 'Post updates yourself', 2, 15000, true)] },
      { name: 'Launch', features: [f('Domain, hosting and SSL setup', 'Live on your domain with a secure padlock', 1, 7000), f('Basic SEO', 'Titles, descriptions, Google Search Console', 1, 10000), f('Training', 'One session on updating your site', 1, 0)] },
    ],
    milestones: [
      { name: 'Advance', percent: 40, when: 'On signing' },
      { name: 'Design approval', percent: 30, when: 'When the designs are approved' },
      { name: 'Launch', percent: 30, when: 'When the site goes live' },
    ],
    terms: 'Two rounds of changes are included per stage. Content (text and photos) is provided by the client. Hosting and domain renewals are billed yearly at cost.',
  },
  {
    id: 'ecommerce',
    name: 'Online store',
    title: 'Online store',
    summary: 'An online shop where customers browse, order and pay, with stock and orders you manage from one place.',
    requirements: '• Product catalogue with categories\n• Cart, checkout and order emails\n• Cash on delivery and online payment\n• Admin panel for products and orders',
    sections: [
      { name: 'Store setup', features: [f('Store design', 'Home, category, product and cart pages', 5, 45000), f('Product upload', 'First 50 products with photos', 3, 15000), f('Payment gateway', 'JazzCash / Easypaisa / card checkout', 2, 20000)] },
      { name: 'Features', features: [f('Order and stock management', 'Admin panel with order status', 4, 30000), f('Delivery rates by city', 'Shipping charges by zone', 1, 8000), f('Discount coupons', 'Codes and sales', 1, 10000, true), f('WhatsApp order alerts', 'New orders on WhatsApp', 1, 8000, true)] },
      { name: 'Launch', features: [f('Testing and go-live', 'Test orders and launch', 2, 10000), f('Training', 'Managing products and orders', 1, 0)] },
    ],
    milestones: [
      { name: 'Advance', percent: 50, when: 'On signing' },
      { name: 'Store ready for review', percent: 30, when: 'When the store is ready to test' },
      { name: 'Go-live', percent: 20, when: 'On launch' },
    ],
    terms: 'Payment gateway approval depends on the provider. Product data is provided by the client in a spreadsheet.',
  },
  {
    id: 'app',
    name: 'Mobile app',
    title: 'Mobile app (Android and iPhone)',
    summary: 'A mobile app for your customers, built once for both Android and iPhone, with an admin panel.',
    requirements: '• Sign up and login\n• Main features agreed in the discovery workshop\n• Push notifications\n• Admin web panel',
    sections: [
      { name: 'Discovery and design', features: [f('Discovery workshop', 'Agree features and screens', 2, 15000), f('UI/UX design', 'All app screens in your brand', 7, 60000)] },
      { name: 'Development', features: [f('App build', 'Android and iPhone from one codebase', 20, 250000), f('Admin panel', 'Web panel to manage data', 8, 90000), f('Push notifications', 'Messages to app users', 2, 20000), f('Payments in app', 'Online payments', 4, 40000, true)] },
      { name: 'Release', features: [f('Store publishing', 'Google Play and App Store listing', 2, 15000), f('3 months support', 'Bug fixes after launch', 0, 45000, true)] },
    ],
    milestones: [
      { name: 'Advance', percent: 30, when: 'On signing' },
      { name: 'Design approval', percent: 20, when: 'When the designs are approved' },
      { name: 'Beta delivery', percent: 30, when: 'When the test app is delivered' },
      { name: 'Store release', percent: 20, when: 'When the app is live' },
    ],
    terms: 'Developer account fees (Google Play, Apple) are paid by the client. Features outside this scope are quoted separately.',
  },
  {
    id: 'branding',
    name: 'Logo and branding',
    title: 'Logo and brand identity',
    summary: 'A memorable logo and a simple brand kit so everything you publish looks like one business.',
    requirements: '• Logo in colour, black and white\n• Colours and fonts\n• Business card and letterhead',
    sections: [
      { name: 'Logo', features: [f('Logo concepts', 'Three different directions', 4, 25000), f('Refinement', 'Two rounds on the chosen concept', 2, 10000)] },
      { name: 'Brand kit', features: [f('Colours and fonts', 'Brand guide PDF', 1, 8000), f('Business card and letterhead', 'Print-ready files', 2, 10000), f('Social media kit', 'Profile pictures and post templates', 2, 12000, true)] },
    ],
    milestones: [
      { name: 'Advance', percent: 50, when: 'On signing' },
      { name: 'Final files', percent: 50, when: 'On delivery of final files' },
    ],
    terms: 'Final files are delivered after full payment. You own the final logo and all rights to it.',
  },
  {
    id: 'social',
    name: 'Social media management',
    title: 'Social media management (monthly)',
    summary: 'Regular, on-brand posts and replies that grow your audience and bring enquiries.',
    requirements: '• Facebook and Instagram\n• Monthly content calendar\n• Monthly report',
    sections: [
      { name: 'Monthly plan', features: [f('12 designed posts', 'Graphics and captions', 0, 30000), f('4 short videos / reels', 'Edited from your footage', 0, 20000, true), f('Community management', 'Replies to comments and messages', 0, 15000), f('Ad campaign management', 'Ad spend billed separately', 0, 15000, true)] },
      { name: 'Reporting', features: [f('Monthly report', 'Reach, followers and enquiries', 0, 5000)] },
    ],
    milestones: [{ name: 'Monthly fee', percent: 100, when: 'At the start of each month' }],
    terms: 'Minimum term 3 months. Advertising budget is paid by the client directly to the platform.',
  },
];
