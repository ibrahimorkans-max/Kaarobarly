# Tijar: POS spec and business editions — gap analysis and build order

Source: "Advanced POS System — Requirements Specification" (Nov 27, 2026) plus the business-edition,
freelancer, purchases, invoice-versions, switcher and sidebar decisions agreed in chat.

Legend: ✅ in Tijar today · 🟡 partly there · ❌ missing · 🔌 needs an outside service, account or spec first.
Priority from the spec: M = MVP, S = phase 2, C = phase 3.

## Decisions taken (owner did not answer the open questions, so the recommended options are used)

- Business type is an **edition**: chosen at sign-up, then locked. Users request a change or an extra type;
  the SaaS owner approves, rejects and sets the price.
- Plan covers one type; each extra type is a **monthly add-on** the owner prices per type (and per account if needed).
- A second type becomes **its own business profile** in the same account, with its own modules, wording,
  numbering, settings and reports. A **switcher** at the top of the sidebar (top bar on phones) changes business.
- Customers are **separate per business**.
- Sidebar on web follows the chosen **navigation style** (Classic, Dock, Floating, Glass, Soft, Auto).
- Final invoices can be edited by **owners and managers**; every edit keeps the old **version**.
- Accepting a proposal creates **one invoice per milestone** (or one invoice when there are no milestones).
- POS: after a paid sale the slip prints automatically, the **change due shows for 3 seconds**, then back to products.

## Gap analysis by area

### 2. Roles and permissions
| ID | Status | Note |
|---|---|---|
| ROL-01 | 🟡 | 5 fixed roles and ~25 permissions; custom roles missing |
| ROL-02 | 🟡 | password, PIN lock and fingerprint/face unlock; RFID ❌ |
| ROL-03 | 🟡 | cashier discount limit (10%) fixed; per-role limits missing |
| ROL-04 | ❌ | manager PIN override / remote approval |
| ROL-05 | 🟡 | auto-lock exists; quick user switch missing |
| ROL-06 | ❌ | time-based access |

### 3. Sales and checkout
| ID | Status | Note |
|---|---|---|
| SAL-01 | 🟡 | barcode, search, categories ✅; Urdu product name, favourites ❌ |
| SAL-02 | ✅ | keypad qty, scale barcodes (prefix 20–29) |
| SAL-03 | 🟡 | line and bill discount ✅; reason codes ❌ |
| SAL-04 | ✅ | park and recall bills |
| SAL-05 | 🟡 | walk-in, dine-in, takeaway, delivery ✅; pickup, drive-thru ❌ |
| SAL-06 | 🟡 | customer and loyalty lookup ✅; history and credit on the till ❌ |
| SAL-07 | 🟡 | open price ✅; item notes ❌ |
| SAL-08 | ✅ | returns against original sale |
| SAL-09 | 🟡 | void before payment ✅; void after payment with approval ❌ |
| SAL-10 | 🟡 | udhaar tender ✅; credit limit per customer ❌ |
| SAL-11 | ✅ | quotations → invoice |
| SAL-12 | ❌ | layaway / advance booking |
| SAL-13 | ❌ | serial / IMEI and warranty |
| SAL-14 | ❌ | F-key shortcuts, customer display |
| SAL-15 | 🟡 | print, WhatsApp share ✅; "DUPLICATE" on reprint ❌ |
| SAL-16 | ❌ | kiosk (C) |
| SAL-17 | ❌ | upsell prompts |

### 4. Payments and cash
| ID | Status | Note |
|---|---|---|
| PAY-01 | 🟡 | cash, card, wallets, bank, khata, gift card, points ✅; Raast 🔌 |
| PAY-02 | ✅ | split across tenders |
| PAY-03 | 🟡 | split by item (table orders) ✅; by seat / equal share ❌ |
| PAY-04, PAY-05 | 🔌 | card terminals, dynamic QR |
| PAY-06 | ✅ | change, quick-cash buttons |
| PAY-07 | 🟡 | tip on bill ✅; pooling ❌ |
| PAY-08 | 🟡 | service charge ✅; delivery / packaging charge ❌ |
| PAY-09 | 🟡 | refunds ✅; approval limits ❌ |
| PAY-10 | ❌ | multi-currency at till (C) |
| PAY-11 | 🟡 | advances on account ✅ |
| CSH-01–04 | 🟡 | float, cash in/out, variance, Z-report ✅; blind count by denomination, X-report ❌ |
| CSH-05, CSH-06 | ❌ | cash drop, no-sale log |

### 5. Products, pricing, promotions
| ID | Status | Note |
|---|---|---|
| PRD-01 | 🟡 | Urdu name, HS code, image ❌ |
| PRD-02 | ❌ | variants |
| PRD-03 | ❌ | units of measure with conversions |
| PRD-04 | ✅ | label designer, barcodes, QR |
| PRD-05 | 🟡 | import exists for some lists; product bulk import with validation report ❌ |
| PRD-06 | 🟡 | bundle promotions and deals ✅; combo products ❌ |
| PRD-07 | ✅ | service and raw-material items |
| PRD-08 | 🟡 | business-type presets ✅; product templates ❌ |
| PRD-09 | 🟡 | unknown barcode → add (leaves till) |
| PRC-01 | ❌ | price lists (retail, wholesale, member) |
| PRC-02–04 | ❌ | tiered, time-based, scheduled prices |
| PRC-05 | 🟡 | below-cost alert ✅; block at till ❌ |
| PRM-01–02 | ✅ | rule engine, conditions |
| PRM-03 | ✅ | coupons |
| PRM-04–05 | ❌ | stacking rules, promotion report |

### 6. Inventory, purchasing, recipes
| ID | Status | Note |
|---|---|---|
| INV-01 | 🟡 | per business ✅; locations within a branch ❌ |
| INV-02 | 🟡 | weighted average ✅; FIFO, landed cost ❌ |
| INV-03, INV-04 | ✅ | batches, expiry, low-stock and expiry alerts |
| INV-05, INV-06 | ✅ | adjustments, stock counts |
| INV-07 | ❌ | branch transfers with in-transit |
| INV-08 | 🟡 | write-offs ✅; F&B wastage categories ❌ |
| INV-09 | ❌ | negative-stock rule per product |
| INV-10 | ✅ | dead stock |
| PUR-01–03 | ✅ | suppliers, PO → GRN → bill, returns |
| PUR-04–06 | ✅ | reorder slip, WhatsApp PO, last price |
| **Purchases payment status** | 🟡 | paid / installments / unpaid ✅; status badge, part payments, payment history, supplier statement ❌ |
| RCP-01, RCP-02 | 🟡 | recipes and auto-deduct ✅; modifier recipes, theoretical vs actual ❌ |
| RCP-03–06 | ❌ | food cost %, prep items, yield, central kitchen |

### 7. Restaurant and cafe
| ID | Status | Note |
|---|---|---|
| FOH-01, FOH-02 | 🟡 | tables by number ✅; floor plan editor, colour states ❌ |
| FOH-03 | 🟡 | split by item ✅; move / merge tables ❌ |
| FOH-04 | ❌ | covers and seats |
| FOH-05 | 🟡 | waiter ordering on any phone ✅; local network when offline ❌ |
| FOH-06, FOH-07 | ❌ | courses, reservations |
| FOH-08 | ❌ | token number and pickup screen |
| FOH-09, FOH-10 | ❌ | table QR ordering |
| MNU-01 | ✅ | modifiers |
| MNU-02–05 | ❌ | nested modifiers, menus by time, 86 sync, allergens |
| KIT-01, KIT-02 | 🟡 | KOT per section and kitchen screen ✅; ticket age colours, bump, all-day totals ❌ |
| KIT-03–06 | ❌ | expo, cancel KOT, prep timing, printer failover |

### 8. Customers and loyalty
| ID | Status | Note |
|---|---|---|
| CRM-01–03 | 🟡 | profile, history, credit ✅; birthday, tags, groups ❌ |
| CRM-04, CRM-06 | ✅ | points, tiers, gift cards |
| CRM-05 | ❌ | stamp cards |
| CRM-07–11 | ❌ | segments, campaigns, automations, feedback, consent |

### 9. Online, delivery, integrations
| ID | Status | Note |
|---|---|---|
| ONL-01 | 🟡 | online shop page ✅ |
| ONL-02 | 🔌 | Foodpanda, Careem, Daraz |
| ONL-03 | ❌ | riders, COD settlement |
| ONL-04–08 | ❌ | zones, call centre, tracking, click-and-collect, WhatsApp bot |
| INT-01 | ✅ | posts to Tijar accounts |
| INT-02 | 🔌 | FBR / PRA / SRB / KPRA |
| INT-03 | 🔌 | payment gateways |
| INT-04 | ✅ | WhatsApp Cloud API and email (SMS 🔌) |
| INT-06, INT-07 | ✅ | API keys, webhooks, Excel / PDF |

### 10–12. Staff, reports, multi-branch
| Area | Status | Note |
|---|---|---|
| STF-01, STF-04 | ✅ | staff, cashier performance |
| STF-02 | 🟡 | QR attendance ✅; selfie, geo-fence ❌ |
| STF-05 | ✅ | commission |
| RPT-01, RPT-02 | ✅ | filters, owner dashboard |
| RPT-03 | 🟡 | daily push digest ✅; scheduled email/WhatsApp reports ❌ |
| RPT-05 | ❌ | hour × weekday heatmap |
| AI-02, AI-03, AI-05 | ✅ | anomalies, Urdu/English questions, automation rules |
| MBR-01 | 🟡 | many businesses per account; tills and branches as separate concepts ❌ |
| MBR-02–07 | ❌ | central catalog, push changes, league table, warehouse, franchise, device management |
| MBR-08 | ❌ | **business editions per profile — this build** |

### 13–16. Tax, hardware, offline, security
| Area | Status | Note |
|---|---|---|
| TAX-01, TAX-03, TAX-09 | ✅ | rates per line, inclusive/exclusive, tax summary |
| TAX-04, TAX-05 | 🔌 | FBR / provincial e-invoicing need their specs and credentials |
| TAX-07 | 🟡 | sequential numbers ✅; credit notes ✅; per-till blocks ❌ |
| TAX-08 | ✅ | designed receipts and invoices (now 7 designs) |
| Hardware | 🟡 | Bluetooth and Windows printers, scanners, label printers ✅; LAN kitchen printers, scales over USB, customer display, KDS bump bar ❌ |
| OFF-01, OFF-03, OFF-04 | ✅ | offline selling and sync |
| OFF-02 | ❌ | local network hub |
| SEC-02 | 🟡 | 2FA ❌ |
| SEC-04, SEC-07 | ✅ | audit log, backups |

## Build order

**Batch 1 (now)**
1. POS quick sale: automatic slip on any printer, change-due screen, one-tap cash, back to products. ✅ done
2. Purchases: Paid / Unpaid / Partially paid / Installments status, part payments, payment history, supplier statement. ✅ done
3. Invoice versions: edit a final invoice, keep every old version, history and "Revised v2" on the PDF. ✅ done
4. Freelancer project proposals: requirements, feature list with price per feature, optional features, milestones, templates. ✅ done
5. Business editions: lock, requests, owner approval and add-on pricing, per-type modules/wording/fields, switcher. ✅ done
   - Customers and numbering kept apart per type ✅: once a second type is added, existing customers belong to the first type, new ones to the type in use (or "All business types"); an added type numbers its own series (INV-RST-00001) while the first keeps its own. Replacing a type carries its customers across.
6. Sidebar styles that follow the navigation style. ✅ done

**Batch 2** — retail. ✅ done
- Variants (each with its own stock and barcode, shown once at the counter), packs sold as one (carton of 12), wholesale and member price lists per customer, quantity prices, scheduled sale prices (lowest price wins).
- Item notes, serial/IMEI with warranty date on the receipt, favourites, Urdu names, upsell suggestions, F-keys on the web counter.
- Order types (walk-in, takeaway, pickup, drive-thru, delivery with a charge), equal split 2/3/4 ways.
- Counter rules: discount and refund limits per role, reason codes, stop sales below cost; a manager PIN approves anything over the limit, including udhaar over the customer's credit limit.
- Duplicate reprint (marked DUPLICATE), no-sale drawer log, counter log on the shift, X-report while the shift is open, cash count by notes and coins.
- Custom roles: named permission sets with their own counter limits, assigned in Team.
- Known: a pack price that does not divide evenly loses a few paisa on the bill (e.g. Rs 3,400 for 12 bills as Rs 3,399.96).

**Batch 3** — restaurant. ✅ done
- Floor plan in colour (free, seated, in the kitchen, food ready, bill asked) with time seated and guests (covers); move a table or merge two.
- Daily token numbers on takeaway/delivery orders and tickets; cancel tickets to the kitchen (a waiter needs a manager's PIN once the kitchen has the dish).
- Kitchen screen: amber/red timers, bump, recall last, sold-out (86) list that every till and the QR menu follow and that clears itself next day.
- Menu hours per dish (breakfast, dinner past midnight); rider list, delivery charge on counter orders, riders-today summary.
- Table QR ordering: guests order from their table; the order waits as "Not sent" until a waiter sends it. Printable QR sheet.

**Batch 4** — customers and growth. ✅ done
- Customer birthdays and tags (search by tag); campaigns to groups (birthdays soon, not seen lately, bought recently, big spenders, owing, by tag) sent one by one on WhatsApp, with a history.
- Stamp cards (per visit or per chosen item), shown and redeemed at the counter.
- Feedback: optional QR on receipts opens a 1–5 star page; ratings and comments in the app.
- Busy-hours heatmap (weekday × hour); daily/weekly sales summary by email at a chosen time (needs server email set up).
- Branches: the product list is shared by all branches (central catalogue); stock is counted per branch from each sale/purchase, with transfers between branches.
- Not done: bulk SMS (needs an SMS account). Per-branch prices came in Batch 5.

**Batch 5** — the smaller open items. ✅ done
- Per-branch prices: a product can have its own shelf price in each branch; the counter uses the price of the shift's branch (customer lists, sale prices and quantity tiers still apply).
- Stock costing: latest price (as before), average cost, or first in, first out; chosen on the Stock screen, used for each sale's cost and the stock value from then on.
- Landed cost: freight, duty and loading on a purchase bill or goods received are shared over the stock lines by value and added to their cost (not to the supplier bill).
- Restaurant floor plan: tables placed on a grid per area (square, round, or long over two spots), arranged by tap-to-pick, tap-to-place; the card view stays.
- Attendance: optional selfie (front camera, small photo) and "must be at the shop" check (saved spot and allowed distance) at every check-in and check-out; managers see the photos and distance.
- Hardware: network kitchen printers (port 9100) per kitchen section from the Android and Windows apps; USB scales on the web counter and Windows app (Web Serial, scale button on cart lines); customer display (second window on the Windows app's second monitor, a browser window, or another signed-in device); bump bar / keyboard keys on the kitchen screen (1–9, arrows, Enter, R).
- Needs a new APK: expo-location and expo-image-manipulator were added, and the Bluetooth printer module gained network printing.
- Known limits: a USB scale cannot be read by the Android app (shop-scale barcodes still work); bump bars work on the web and Windows kitchen screen, not on Android.

**Needs outside access first** — FBR and provincial e-invoicing, aggregators, card terminals,
payment gateways, SMS gateway.
