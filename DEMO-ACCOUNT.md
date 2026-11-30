# The demo account — Xavier’s School for Gifted Youngsters

The shared sales demo Hans asked for on 2026-11-28 ("DocuMonster Demo Account Build Prompt").
Requirements: REQ-1178 to REQ-1182 in `requirements.md`.

## Sign in

1. Open **documonster.com/login-internal**.
2. Email: **hello@documonster.com**
3. The next screen asks for the demo code (four boxes): **1984**

No code is emailed. The first sign-in on a deploy makes the account and fills it; after that
everyone lands on the same account. A bar at the top of every page says **DEMO**.

## What nobody has to worry about

Nothing this account does reaches anyone. Sending a quote, an invoice, a reminder, a change order
or a new-hire packet shows "sent" on screen and sends nothing — whatever email or phone number is
typed in. It cannot buy a phone line, cannot connect a real Stripe or Square account, and is not
in the CRM. Card payments can be shown on the built-in test processor only (Settings → card
payments, keys `pk_test_fake_demo` / `sk_test_fake_demo`; card 4242 4242 4242 4242 pays).

## Reset after a presentation

Press **Reset demo** in the bar at the top, then **Yes, reset**. Everything added during the
presentation is removed, the original records come back, and every date is counted from today, so
there is always recent activity, current work and upcoming work. You stay signed in. It resets
this account only.

## The walkthrough — start with Doctor Doom

Doctor Doom's job is the one built to show the whole flow (the largest job: $41,800, three
phases, the five-person X-Team Renovations crew).

1. **Customers → Doctor Doom** (C-001). The note names the property (Doom’s Castle Annex) and the
   contact (Victor von Doom). His documents are listed on the card.
2. **The quote, Q-004 "Siding and roof"** — the line items, the scope, the terms (30/30/40, nine
   weeks, warranty).
3. **The contract** — the same document, signed: open it as the customer sees it. It reads
   "Signed by Victor von Doom (demo signature)" under the school's logo. In DocuMonster the
   signed quote *is* the contract.
4. **The job and its crew** — Billing → Work orders: WO-003 (done), WO-006 (in progress) and
   WO-008 (upcoming) are its phases, assigned to "X-Team Renovations — Cyclops". Field → Workers
   shows the crew (Cyclops, Iceman, Colossus, Nightcrawler, Kitty Pryde); Field → Tasks shows the
   visits on the schedule, two of them today.
5. **The change order, CO-001** — approved: $3,850 for rot found behind the old siding. It sits
   on the progress invoice.
6. **The invoice, INV-007** — "Invoice 2 of 3", version 2 (revised by the change order):
   $16,390, $8,000 paid, **$8,390 due**. INV-006 (the deposit, $12,540) is paid; INV-008 (the
   final 40%) is scheduled.
7. **Payment history** — Billing → Payments: every payment is there with its method and a
   reference starting `DEMO-`.

## Other things worth showing

| To show | Open |
|---|---|
| An overdue balance | Dashboard, or Billing → Invoices: Rogue (INV-005, $3,590, 12 days past due) and Gambit (INV-009, $2,786 left, 5 days past due). "Send nudge" shows the reminder; nothing is sent. |
| A quote waiting on the customer | Quotes: Black Panther (Q-011, $38,500, version 2, opened three times) and Doctor Strange (Q-012). |
| A declined quote, and drafts | Quotes: Loki declined; Black Widow and Scarlet Witch are drafts ready to finish and send. |
| A change order waiting on the customer | The Quotes page says so in its headline (CO-003 on Storm; the other is on Beast). |
| Spanish | Gambit's agreement (Q-005) flips EN / ES; Gambit, Black Widow and Scarlet Witch have Spanish notes and read Spanish. |
| Adding a customer, a quote or an invoice | The ordinary buttons — New customer, My Assistant, New invoice. Reset removes them afterwards. |
| Assigning workers | Field → Workers (crews, foremen, services) and Field → Tasks. |
| The worker's phone view | "Worker view": cell **914-555-0100**, PIN **1984** signs in as Cyclops. |
| HR documents | HR → Documents: eight short documents ("Jobsite Safety: Powers Are Not PPE", the Employee Handbook, …). |
| New-hire onboarding | HR → New hires: Jubilee (3 of 6), Thor (2 of 6 — already working, paperwork unfinished), Sunspot (not started), and Kitty Pryde and Miles Morales finished. |

## What the brief asked for that DocuMonster does not have

- **Password login.** There are no passwords; 1984 is the demo address's fixed sign-in code. Every
  other account still signs in with its own emailed or texted code.
- **Brand colours** — no field; the logo carries the blue and yellow.
- **Business description** — no field; it opens the Employee Handbook.
- **Property / project name on a customer** — no field; it opens the customer's note and is the
  first part of every service address.
- **Contracts as their own records** — the signed quote is the contract (10 signed, 2 awaiting
  signature).
- **Employment status, start date and skills on a worker** — crews carry the services they do;
  start dates exist for HR hires only.
- **A job record and job photos** — a job is a signed quote with its work orders, visits and
  invoices; there are no photos.
