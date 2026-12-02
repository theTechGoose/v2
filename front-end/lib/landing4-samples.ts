/**
 * REQ-1186 — Hans, on the recorded call of 2026-11-28 (12:50 to 15:20), at /landing4's sample
 * ("Pintar 3 habitaciones… $1,800" beside a three-line quote): "we should have it so it's a little
 * bit more detailed, because if they look at that, they're gonna just say, I'll do that myself …
 * Mrs. Johnson, 1600 fake street … baseboards and taping, something that's not as easy to do."
 * Raphael: "maybe I just have like a little text box that gets filled, and then it shows the
 * quote. Like they type half-ass and it turns it into a professional thing." Hans: "the quote
 * should just say, like, from your business here … your client … Mrs. Johnson, this address,
 * phone number, email, and then below, just like our quotes — because that is powerful. That's
 * something that they can't do, but this they could write on a piece of paper or send on a text
 * message … a simple message, and then it should show our real quote."
 *
 * REQ-1201 — Hans, 2026-12-02: "for example 2 likes take example 1 quote and turn it into an invoice
 * for 50% due. For example 3 keep the quote and then add example 4 for the invoice that will be a
 * Final Invoice for quote 3." So: 1 the painting quote, 2 its deposit invoice (half, due on
 * signing), 3 the yard quote, 4 its final invoice (the deposit paid, the balance due). The water
 * heater that was example 2 is gone.
 *
 * The samples: a message typed in a hurry — lower case, no accents, the client, the street, each
 * part of the job with its price — and the quote it became; then a message asking for an invoice
 * and the invoice. Two jobs of two trades, since the page is for every trade (REQ-1183): Hans's own
 * (rooms, baseboards, wall repair) and a yard. Everyone in them is fiction: the phones are from the range kept for it (555-01xx), the
 * emails end in `.example`. Every price in a quote is one its message gave — nothing is made up
 * between the two, and every invoice's figures are its quote's. Pure data: the route renders the
 * first one, the island (Landing4Sample) types each in turn.
 */
export interface L4SampleLine {
  /** what the customer reads */
  d: string;
  /** "$1,150" */
  amount: string;
}

/** a quote: the message, and the quote it became */
export interface L4Quote {
  kind: "quote";
  id: string;
  /** the message as the contractor typed it, in Spanish */
  msg: string;
  /** the quote's number */
  number: string;
  client: {
    name: string;
    street: string;
    /** "Raleigh, NC 27601" */
    city: string;
    phone: string;
    email: string;
  };
  /** the job, as the quote's own line says it */
  job: string;
  lines: L4SampleLine[];
  total: string;
  /** half on signing, the rest when the job is done */
  deposit: string;
  balance: string;
}

/**
 * REQ-1201 — an invoice made from a quote shown before it: the message that asked for it, and the
 * invoice. The client, the job and the lines are the quote's own (`quoteOf`), so nothing differs
 * between the two but what the invoice adds: which payment it is, what was paid, what is due.
 */
export interface L4Invoice {
  kind: "invoice";
  id: string;
  /** the message as the contractor typed it, in Spanish */
  msg: string;
  /** "INV-041" */
  number: string;
  /** the id of the quote example it was made from */
  quote: string;
  /** the first of two (on signing) or the last (on completion) */
  milestone: "deposit" | "final";
  /** what this invoice asks for */
  amount: string;
  /** what has been paid on this invoice so far: "$0" */
  received: string;
  /** the earlier invoices of the job, paid */
  paid: { number: string; amount: string }[];
}

export type L4Sample = L4Quote | L4Invoice;

export const L4_SAMPLES: readonly L4Sample[] = [
  {
    kind: "quote",
    id: "painting",
    msg:
      "sra johnson, 1600 oak st. pintar 3 cuartos 1150, zocalos 350, resanar y lijar paredes 300",
    number: "Q-027",
    client: {
      name: "Sarah Johnson",
      street: "1600 Oak Street",
      city: "Raleigh, NC 27601",
      phone: "(919) 555-0142",
      email: "sarah.johnson@mail.example",
    },
    job: "Interior painting, 3 bedrooms",
    lines: [
      {
        d: "Paint 3 bedrooms: walls and ceilings, two coats",
        amount: "$1,150",
      },
      { d: "Baseboards: sand, caulk and paint", amount: "$350" },
      { d: "Wall repair: patch, tape and sand before paint", amount: "$300" },
    ],
    total: "$1,800",
    deposit: "$900",
    balance: "$900",
  },
  {
    kind: "invoice",
    id: "painting-deposit",
    msg:
      "mandale a la sra johnson la factura del deposito de la cotizacion 027, la mitad: 900",
    number: "INV-041",
    quote: "painting",
    milestone: "deposit",
    amount: "$900",
    received: "$0",
    paid: [],
  },
  {
    kind: "quote",
    id: "landscaping",
    msg:
      "sra davis, 88 maple dr. limpieza de yarda: cortar y orillar 120, podar arbustos 180, mulch al frente 320",
    number: "Q-034",
    client: {
      name: "Karen Davis",
      street: "88 Maple Drive",
      city: "Greenville, SC 29601",
      phone: "(864) 555-0167",
      email: "karen.davis@mail.example",
    },
    job: "Yard cleanup, front and back",
    lines: [
      { d: "Mow and edge, front and back", amount: "$120" },
      { d: "Trim shrubs and hedges", amount: "$180" },
      { d: "Mulch for the front beds, delivered and spread", amount: "$320" },
    ],
    total: "$620",
    deposit: "$310",
    balance: "$310",
  },
  {
    kind: "invoice",
    id: "landscaping-final",
    msg:
      "ya termine donde la sra davis. factura final de la cotizacion 034, lo que falta: 310",
    number: "INV-044",
    quote: "landscaping",
    milestone: "final",
    amount: "$310",
    received: "$0",
    paid: [{ number: "INV-038", amount: "$310" }],
  },
];

/** REQ-1201 — the quote an invoice example was made from */
export function quoteOf(inv: L4Invoice): L4Quote {
  const q = L4_SAMPLES.find((s): s is L4Quote =>
    s.kind === "quote" && s.id === inv.quote
  );
  if (!q) throw new Error(`no quote ${inv.quote} for ${inv.id}`);
  return q;
}
