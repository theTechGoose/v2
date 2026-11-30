/** REQ-1178 — the eight HR documents (the brief's titles, in its order), the two departments and the five hires. */
import type {
  DemoDepartment,
  DemoHire,
  DemoHrDocument,
} from "../../../dto/dataset.ts";
import { BUSINESS } from "./customers.ts";

export const HR_DOCUMENTS: DemoHrDocument[] = [
  {
    key: "better-mutant",
    name: "How to Be a Better Mutant",
    label: "Being a Better Teammate",
    category: "Training",
    kind: "ack",
    html: `<h2>How to Be a Better Mutant</h2>
<p>Everyone here has a gift. What makes a great teammate is how you use it alongside everyone else’s. This guide covers what we expect from every member of the school, in the field and in the office.</p>
<h2>Teamwork</h2>
<ul>
<li>Know the day’s plan before you start, and check in with your team leader if anything changes.</li>
<li>Offer help when your part is done. A job is finished when the whole crew is finished.</li>
<li>Share credit freely. Nobody saves the day alone.</li>
</ul>
<h2>Accountability</h2>
<ul>
<li>Own your mistakes early. A scratched floor reported today is a small fix; found by the customer, it is a lost referral.</li>
<li>Do what you said you would do, when you said you would do it.</li>
</ul>
<h2>Learning new skills</h2>
<p>Ask to shadow a teammate on a trade you have not done before. Your team leader will sign you off once you can do it safely on your own. <strong>Powers can be learned; so can tiling.</strong></p>`,
  },
  {
    key: "nice-to-supervillains",
    name: "Being Nice to Supervillains",
    label: "Customer Service Standards",
    category: "Training",
    kind: "ack",
    html: `<h2>Being Nice to Supervillains</h2>
<p>Some of our customers are delightful. Some of them have tried to take over the world. Both get the same professional service, because both pay invoices and both talk to their neighbours.</p>
<h2>On every call and visit</h2>
<ul>
<li>Greet the customer by name, introduce yourself and say what you are there to do today.</li>
<li>Listen to the whole complaint before answering. Write it down.</li>
<li>Never argue about scope on site. Note it and pass it to the office; a change order is the right tool, not a debate.</li>
<li>Stay calm, even if the customer refers to themselves in the third person.</li>
</ul>
<h2>When it gets difficult</h2>
<p>If a customer becomes abusive or unsafe, politely end the visit, leave the site and call your team leader. You never have to put up with threats, whatever their power level.</p>
<p><strong>Remember:</strong> a calm reply and a clear next step turn most difficult customers into repeat customers.</p>`,
  },
  {
    key: "powers-not-ppe",
    name: "Jobsite Safety: Powers Are Not PPE",
    label: "Jobsite Safety and PPE",
    category: "Safety",
    kind: "ack",
    html: `<h2>Jobsite Safety: Powers Are Not PPE</h2>
<p>Healing factors, steel skin and force fields do not replace personal protective equipment. Our insurer, our customers and the law all expect the same safety gear from every worker, every day.</p>
<h2>Required on every site</h2>
<ul>
<li><strong>Eye protection</strong> whenever you cut, grind, drill or work overhead.</li>
<li><strong>Hearing protection</strong> around saws, compressors and breakers.</li>
<li><strong>Gloves and safety boots</strong> on all demolition and material handling.</li>
<li><strong>Fall protection</strong> above six feet, even if you can fly.</li>
<li>Respirators for silica dust, old paint and insulation.</li>
</ul>
<h2>Safe work practices</h2>
<ul>
<li>Walk the site before starting and flag hazards: wiring, gas, weak decking.</li>
<li>Keep walkways clear and tools put away at the end of the day.</li>
<li>Report every injury and near miss to your team leader the same day.</li>
</ul>
<p>If something feels unsafe, stop the work. Nobody will ever be disciplined for stopping a job over safety.</p>`,
  },
  {
    key: "laser-vision",
    name: "No Laser Vision Without Supervisor Approval",
    label: "Preventing Property Damage",
    category: "Safety",
    kind: "ack",
    html: `<h2>No Laser Vision Without Supervisor Approval</h2>
<p>Our job is to improve a customer’s property, not to add new holes in it. This policy covers how we prevent damage, and what to do when it happens anyway.</p>
<h2>Before you start</h2>
<ul>
<li>Photograph the work area, including existing damage, and upload the photos to the job.</li>
<li>Cover floors, furniture and landscaping with drop cloths or boards.</li>
<li>Locate utilities before cutting into walls, floors or the ground.</li>
</ul>
<h2>Using special abilities</h2>
<p>Any power that cuts, burns, freezes, phases or lifts must be <strong>approved by your team leader before use</strong>, and only when it is safer than the standard tool. A circular saw is almost always the right answer.</p>
<h2>If something gets damaged</h2>
<ul>
<li>Stop, make the area safe and take photos.</li>
<li>Tell your team leader right away; they will tell the customer.</li>
<li>Never hide or patch damage without telling anyone.</li>
</ul>`,
  },
  {
    key: "handbook",
    name: "The Xavier School Employee Handbook",
    label: "Employee Handbook",
    category: "Policy",
    kind: "sign",
    html: `<h2>The Xavier School Employee Handbook</h2>
<p>Welcome to Xavier’s School for Gifted Youngsters. ${BUSINESS.description}</p>
<p>This handbook explains what you can expect from us and what we expect from you. Please read it and sign it before your first day.</p>
<h2>Attendance</h2>
<ul>
<li>Crews meet at the job site at the start time on your work order. Be ready to work at that time.</li>
<li>If you will be late or absent, tell your team leader before your shift starts.</li>
</ul>
<h2>Communication</h2>
<ul>
<li>Your team leader is your first contact for schedules, questions and problems.</li>
<li>Update the job with notes and photos at the end of each day.</li>
<li>Customers get clear, polite answers. Pricing questions go to the office.</li>
</ul>
<h2>Conduct</h2>
<p>Treat customers, their property and each other with respect. Harassment, theft and working under the influence are grounds for dismissal.</p>
<h2>Responsibilities</h2>
<p>Follow the safety rules, look after company equipment and do work you would be proud to show the Professor.</p>`,
  },
  {
    key: "onboarding-checklist",
    name: "New Hero Onboarding Checklist",
    label: "Onboarding Checklist",
    category: "Onboarding",
    kind: "ack",
    html: `<h2>New Hero Onboarding Checklist</h2>
<p>Welcome aboard. Work through this list during your first two weeks. Your team leader will review it with you at the end of your first week and help with anything that is still open.</p>
<ul>
<li><strong>Complete your profile:</strong> legal name, emergency contact, mailing address and the trades you already know.</li>
<li><strong>Review your documents:</strong> read, acknowledge or sign every document in your onboarding packet.</li>
<li><strong>Finish your training:</strong> jobsite safety, protective equipment and customer service basics.</li>
<li><strong>Get your crew assignment:</strong> meet your team leader and crew, and learn how your first job is scheduled.</li>
<li><strong>Collect your equipment:</strong> sign out your PPE and any tools you are issued, and learn the return process.</li>
<li><strong>Shadow a full workday:</strong> spend one day with an experienced crew member before working on your own.</li>
</ul>
<p>Questions at any point go to your team leader or the office. Nobody expects you to know everything on day one, not even if you can read minds.</p>`,
  },
  {
    key: "equipment-signout",
    name: "Company Equipment Sign-Out Policy",
    label: "Equipment Sign-Out Policy",
    category: "Policy",
    kind: "sign",
    html: `<h2>Company Equipment Sign-Out Policy</h2>
<p>Our tools and vehicles are how we get the work done. This policy keeps them safe, accounted for and ready for the next crew.</p>
<h2>Tools</h2>
<ul>
<li>Sign out every power tool, ladder and specialty tool on the equipment log before it leaves the shop.</li>
<li>Inspect tools before use. Tag and return anything damaged; never use a broken tool.</li>
<li>You are responsible for the tools signed out to you until they are signed back in.</li>
</ul>
<h2>Vehicles</h2>
<ul>
<li>Only approved drivers with a valid licence may drive company vehicles.</li>
<li>Log mileage and fuel at the end of each day, and report any damage right away.</li>
<li>No personal use, and no flying the van, however tempting.</li>
</ul>
<h2>Returning equipment</h2>
<p>Return equipment clean, charged and complete by the end of the job. When you leave the company, <strong>all equipment must be returned</strong> before your final paycheck is processed.</p>`,
  },
  {
    key: "secret-identities",
    name: "Customer Privacy and Secret Identities",
    label: "Customer Privacy",
    category: "Policy",
    kind: "ack",
    html: `<h2>Customer Privacy and Secret Identities</h2>
<p>Customers let us into their homes and trust us with their information. Some of them also have secret identities. We protect both.</p>
<h2>Customer information</h2>
<ul>
<li>Use customer names, addresses and contact details only for the job you are working on.</li>
<li>Never share a customer’s details, schedule or photos of their property on social media or with other customers.</li>
<li>Keep paperwork in the app, not in your truck or your personal notes.</li>
</ul>
<h2>In the customer’s home</h2>
<ul>
<li>Stay in the work area. Do not open closets, drawers or mysterious doors that are not part of the job.</li>
<li>What you see inside a customer’s home stays there, including capes, costumes and lairs.</li>
</ul>
<h2>If information is exposed</h2>
<p>If you lose a document, a device or a key, or think customer information was shared by mistake, <strong>tell the office the same day</strong> so we can protect the customer.</p>`,
  },
];

export const DEPARTMENTS: DemoDepartment[] = [
  {
    key: "field-crews",
    name: "Field Crews",
    division: "outbound",
    documents: [
      "handbook",
      "onboarding-checklist",
      "powers-not-ppe",
      "laser-vision",
      "equipment-signout",
      "secret-identities",
    ],
  },
  {
    key: "office",
    name: "Office & Customer Care",
    division: "inbound",
    documents: [
      "handbook",
      "onboarding-checklist",
      "nice-to-supervillains",
      "secret-identities",
      "better-mutant",
    ],
  },
];

export const HIRES: DemoHire[] = [
  {
    key: "jubilee",
    firstName: "Jubilation",
    lastName: "Lee",
    email: "jubilee@xaviersschool.example",
    department: "field-crews",
    start: 5,
    status: "signing",
    invited: -6,
    opened: -5,
    done: [
      { document: "handbook", day: -5 },
      { document: "onboarding-checklist", day: -4 },
      { document: "powers-not-ppe", day: -3 },
    ],
    note:
      "New field hire, halfway through her packet — the best example of onboarding in progress.",
  },
  {
    key: "sunspot",
    firstName: "Roberto",
    lastName: "da Costa",
    email: "sunspot@xaviersschool.example",
    department: "office",
    start: 12,
    status: "opened",
    invited: -2,
    opened: -1,
    done: [],
    note:
      "New office hire who opened his packet but has not signed anything yet.",
  },
  {
    key: "thor",
    firstName: "Thor",
    lastName: "Odinson",
    email: "thor@xaviersschool.example",
    department: "field-crews",
    start: -9,
    status: "signing",
    invited: -14,
    opened: -12,
    done: [
      { document: "handbook", day: -12 },
      { document: "onboarding-checklist", day: -10 },
    ],
    note:
      "Experienced hire already swinging a hammer on site, but his paperwork is still unfinished.",
  },
  {
    key: "kitty",
    firstName: "Kitty",
    lastName: "Pryde",
    email: "kitty@xaviersschool.example",
    department: "field-crews",
    start: -60,
    status: "active",
    invited: -70,
    opened: -69,
    done: [
      { document: "handbook", day: -69 },
      { document: "onboarding-checklist", day: -68 },
      { document: "powers-not-ppe", day: -67 },
      { document: "laser-vision", day: -66 },
      { document: "equipment-signout", day: -65 },
      { document: "secret-identities", day: -64 },
    ],
    note:
      "Fully onboarded X-Team crew member: every document acknowledged or signed.",
  },
  {
    key: "miles",
    firstName: "Miles",
    lastName: "Morales",
    email: "miles@xaviersschool.example",
    department: "field-crews",
    start: -35,
    status: "active",
    invited: -45,
    opened: -44,
    done: [
      { document: "handbook", day: -44 },
      { document: "onboarding-checklist", day: -43 },
      { document: "powers-not-ppe", day: -42 },
      { document: "laser-vision", day: -41 },
      { document: "equipment-signout", day: -40 },
      { document: "secret-identities", day: -39 },
    ],
    note:
      "Fully onboarded Neighborhood Repairs crew member, finished his packet before his first day.",
  },
];
