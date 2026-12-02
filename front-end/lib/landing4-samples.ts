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
 * The samples: a message typed in a hurry — lower case, no accents, the client, the street, each
 * part of the job with its price — and the quote it became. Three jobs of three trades, since the
 * page is for every trade (REQ-1183): Hans's own (rooms, baseboards, wall repair), a water heater,
 * a yard. Everyone in them is fiction: the phones are from the range kept for it (555-01xx), the
 * emails end in `.example`. Every price in a quote is one its message gave — nothing is made up
 * between the two. Pure data: the route renders the first one, the island (Landing4Sample) types
 * each in turn.
 */
export interface L4SampleLine {
  /** what the customer reads */
  d: string;
  /** "$1,150" */
  amount: string;
}

export interface L4Sample {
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

export const L4_SAMPLES: readonly L4Sample[] = [
  {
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
    id: "plumbing",
    msg:
      "sr miller, 245 pine ave. cambiar boiler de 50 gal: boiler y material 950, mano de obra 450, llevarme el viejo 50",
    number: "Q-031",
    client: {
      name: "David Miller",
      street: "245 Pine Avenue",
      city: "Charlotte, NC 28205",
      phone: "(704) 555-0118",
      email: "david.miller@mail.example",
    },
    job: "Water heater replacement, 50 gallons",
    lines: [
      { d: "50-gallon water heater, fittings and materials", amount: "$950" },
      { d: "Labor: remove the old unit, install and test", amount: "$450" },
      { d: "Haul away the old water heater", amount: "$50" },
    ],
    total: "$1,450",
    deposit: "$725",
    balance: "$725",
  },
  {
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
];
