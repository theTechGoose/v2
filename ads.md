# Ads 1 and 4 — shot-by-shot build spec

Source brief: `../creative-nov-2026/DocuMonster Creative Nov 2026.pdf` (the 2026-11-25 download).
The brief lists four assets. This file covers the first and the fourth:

- **Ad 1 — Video 1, product demonstration** (25–30 s, Spanish voice-over, real screen recording).
- **Ad 4 — Static reserve** (one actual sample document, a short service statement, the price).

Every screen named below exists in the product. I walked the whole flow on the local app on
2026-11-25 with the sample job and saved a frame of each step in `../creative-nov-2026/frames/`
(index at the end). Text in `code font` is copied from the screen, character for character.

## Decide before building

| # | Open item | What I found | Default used below |
|---|---|---|---|
| 1 | Price and value statement | The brief still says `$199 (USE WHATEVER VALUE STATEMENT)`. The product's plan list has Monster Assist at $199 a month (`shared/quote-flow/pricing-plans.ts`, `priceCents: 19900`). | `$199 al mes`, no extra value line |
| 2 | The "team-assisted step" (shot 3b) | In the recorded flow the assistant drafts the document; no person touches it. Monster Assist's human help is by phone, text and email. So this step is not a screen: it has to be filmed. | A 2-second insert of a real team member; the screen never claims a person wrote this document |
| 3 | "Estimate" and "contratos" | The document in this flow is titled `Quote + Agreement` / `Cotización + Acuerdo`: the quote and the contract are one document, and it is not called an estimate. The narration says "cotizaciones, contratos y facturas". | Narration kept as the brief wrote it; flag for the Spanish reviewer |
| 4 | Business logo | The customer page shows the business logo above the document. The sample account has a blank one. | Upload a logo for the fictional business before recording |
| 5 | Draft-card heading at phone width | On the first card the assistant returns, the title collapses under the status chip (measured 3 px wide at 390 px, 38 px at 430 px; frames `26-*`). | Framed out in shot 3a; fix it if the heading should be on camera |

## The sample job (one job in every shot)

Fictional, per the brief. Use these values exactly so every shot agrees.

| Field | Value |
|---|---|
| Contractor | Carlos Rivera, `Rivera Painting & Remodeling`, Austin, TX |
| Customer | `Sarah Mitchell`, a person (not a business) |
| Job address | `214 Maple Ave, Austin` |
| Start / duration | `La próxima semana` / `1 semana` |
| Payment / warranty | `50/50` / `1 año` |
| Total | `$2,650.00` — deposit `$1,325.00`, balance `$1,325.00` |

The Spanish message the contractor sends, verbatim:

> Cotización para Sarah Mitchell, 214 Maple Ave, Austin: pintar sala y comedor, 2 manos, $1,850; reparar grietas en drywall, $320; molduras y zócalos, $480.

What the product made of it:

| Spanish (contractor's screen) | English (customer's document) | Amount |
|---|---|---|
| `Pintura de sala y comedor (2 manos)` | `Living Room and Dining Room Painting (2 coats)` | `$1,850.00` |
| `Reparación de grietas en drywall` | `Drywall Crack Repair` | `$320.00` |
| `Molduras y zócalos` | `Moldings and Baseboards` | `$480.00` |

The product named the job `Pintura y reparaciones` / `Painting and Repairs` and numbered it `Q-001`
(first quote on a new account). The wording comes from the assistant, so a re-run can phrase a
line differently: re-check the two tables against your own recording.

## Recording setup

1. Run the app locally: `deno task serve` in this repo, then open `http://localhost:5280`.
2. Sign in at `/login` with a phone number and the code `000000` (local only). Finish the
   `/welcome` questions once, off camera, with the contractor values above.
3. Set the language to Spanish with the `EN | ES` switch at the top right.
4. Before recording, on the sample account:
   - upload the business logo (item 4 above);
   - give the customer a short email address the team owns. A long one is cut off in the
     "sent" card (frame `23`);
   - leave the customer's phone empty, or use a real number the team owns. A 555 number makes
     the send sheet print `Este número no puede recibir mensajes de texto — es un número de
     prueba reservado` on two of its three options (frame `20`).
5. Record the browser at **390 × 844 CSS px, device scale factor 3** (a 1170 × 2532 video), 30 fps.
6. Record the customer page (`/q/<id>`, from `Ver como cliente`) in a private window, so it is
   the customer's view and not the owner's.

Brief's rule on honesty: every wait that is cut must look cut. Use a visible dissolve where the
shot list says so. Never add a timer or a "seconds" claim. On my one local run the assistant's
card was on screen within 10 seconds of sending; I did not time it more finely.

## Frame layout

Scale the recording to the frame's full width (1170 → 1080 px, so 1 CSS px = 2.77 px; body
text lands at about 41 px). Slide it vertically per shot so the **focus** sits in the picture band.

| | 9:16 — 1080 × 1920 | 4:5 — 1080 × 1350 |
|---|---|---|
| Picture band (focus goes here) | y 269–1040 | y 60–900 |
| Caption band | y 1060–1248 | y 930–1290 |
| Keep clear | top 14 % (y < 269), bottom 35 % (y > 1248), 6 % each side | 6 % each side |

The bottom 35 % is the brief's number. The top 14 % and the 6 % sides are the values already used
for Video 2 in `ads-generator`; check all three in Meta's own preview before publishing.

Captions: the narration, verbatim, in Spanish, two lines at most, white on a dark scrim, timed to
the words. The ad must read with the sound off.

## Ad 1 — Video 1, product demonstration

Times are the brief's storyboard. The voice is never sped up, so cut on the **cue words**, not on
the clock; total length must land between 25 and 30 seconds.

### Shot 1 — the finished document (0–3 s)

Narration: **"Cotizaciones para negocios de pintura y remodelación."**

| Beat | Cue | On screen | Action |
|---|---|---|---|
| 1a | "Cotizaciones" | Customer page, English. Focus: chip `QUOTE + AGREEMENT`, chip `AWAITING SIGNATURE`, title `Sarah Mitchell's Painting and Repairs Agreement`, line `Between Rivera Painting & Remodeling ("Contractor") and Sarah Mitchell ("Client")`. | Hold 1 s. No logo animation before it. |
| 1b | "pintura" | Same page, section `02 JOB DETAILS`. Focus: the three English lines with amounts and the green block `AGREEMENT VALUE` / `$2,650.00`. | One smooth scroll down (about 0.8 s), then hold to the end of the line. |

Frames: `24-public-quote-mobile-viewport`, `29-static-jobdetails-crop-mobile@3x`.

### Shot 2 — the Spanish message (3–8 s)

Narration: **"Comparte los detalles de tu trabajo en español."**

| Beat | Cue | On screen | Action |
|---|---|---|---|
| 2a | "Comparte" | `/assistant`, new conversation, Spanish. Heading `Toca una opción o escribe abajo para comenzar.` The composer at the bottom already holds the message (it shows its last five lines). | Tap the green arrow at the right of the composer. |
| 2b | "detalles" | The message as a dark teal bubble at the top right, with the `CR` avatar. Under it a grey pill: `El asistente está pensando...` | Hold until the line ends. The bubble is the readable picture: all five lines must be in the band. |

Frames: `01-assistant-home`, `02-message-typed`, `03-after-send-1500ms`.

### Shot 3 — the team and the English document (8–16 s)

Narration: **"Con Monster Assist, nuestro equipo te ayuda a preparar tus cotizaciones, contratos y facturas."**

| Beat | Cue | On screen | Action |
|---|---|---|---|
| 3a | "Con Monster Assist" | **Dissolve** from the thinking pill (the wait is cut). The assistant's card: `Dirección del trabajo` `214 Maple Ave, Austin`, the three Spanish lines with amounts, `Total` `$2,650.00`, buttons `Confirmar` (green) and `Editar`. Frame from the address row down; keep the card's heading out (item 5). | Tap `Confirmar`. |
| 3b | "nuestro equipo" | **Filmed insert, 2 s.** A real DocuMonster team member at a desk, on the phone or a headset, the same quote on their screen. Lower-left label: `Equipo DocuMonster`. No sync sound. | Cut in, cut out. |
| 3c | "a preparar" | Four answers, one hard cut each (about 0.3 s): tap `La próxima semana` → tap `1 semana` → tap `50/50` → tap `1 año`. After each tap the checklist row appears: `Inicio: La próxima semana`, `Duración del trabajo: 1 semana`, `Pago: 50/50`, `Garantía: 1 año`. | Hard cuts are the visible compression. |
| 3d | "cotizaciones" | The review card, top: title `Cotización + Acuerdo`, pill `LISTA PARA ENVIAR`, row `VISTA PREVIA EN` with `Español` selected and `English` beside it. | Tap `English`. The card turns to English: title `Quote + Agreement`, `DE`/`PARA` become `FROM`/`FOR`, `DETALLES DEL TRABAJO` becomes `JOB DETAILS`, the three lines read in English. Then scroll so the English lines sit in the band. |

Notes for 3c. The real flow asks six things between `Confirmar` and the review; the two not shown
are `¿Es para una empresa o una persona?` (answer `Persona`) and the form `¿Para quién es esto?`
(name and job address arrive filled in from the message; add the email, tap `Siguiente`). Answer
them off camera or cut them.

Notes for 3d. The switch labels and `ENVIAR COMO` stay in Spanish; only the document changes.
Cut the short wait after the tap with a dissolve.

Frames: `04-after-send-10s`, `10`–`13`, `15-review-top-es`, `17-review-top-en`, `18-review-card-en-full`.

### Shot 4 — review and approve before sending (16–23 s)

Narration: **"Revisa los detalles y aprueba el documento antes de enviarlo a tu cliente."**

| Beat | Cue | On screen | Action |
|---|---|---|---|
| 4a | "Revisa" | The English review card, moving down: the three lines → `TERMS` (`START` `Next week`, `TIME TO COMPLETE` `Estimated: 1 week`, `PAYMENT` `50/50`, `WARRANTY` `1 year`, `CANCELLATION` `7 days' notice`) → the green block `TOTAL DUE` `$2,650.00`, `Deposit · 50%` `$1,325.00`, `Balance on completion · 50%` `$1,325.00`. | One slow continuous scroll, ending with the dark `Enviar…` button in the band. |
| 4b | "aprueba" | Tap `Enviar…`. A sheet opens: `¿Cómo quieres enviárselo a Sarah Mitchell?`, option `Solo correo` marked `RECOMENDADO`, row `Se envía en` with `English` selected, buttons `Cancelar` and `Enviar` (green). | Tap the green `Enviar`. |
| 4c | "enviarlo" | A dark card with a check mark: `Cotización + Acuerdo enviada` / `Enviada por correo a <email>`. The conversation header now reads `Q-001 · Enviada para firma`. | Hold to the end of the line. |

Frames: `14-wiz-after-warranty`, `20-send-dialog`, `23-sent`.

### Shot 5 — plan and call to action (23–30 s)

Narration: **"Monster Assist, $199 al mes. Solicita una demostración para tu negocio."**

A designed end card, not a screen. Background `#144852` (the document's own dark teal).

| Beat | Cue | On screen |
|---|---|---|
| 5a | "Monster Assist" | Upper half of the picture band: the document crop from shot 1b (three lines and `$2,650.00`) as a cream card, `#FFFDF7`, rounded, slight shadow. Below it: `Monster Assist` and `$199 al mes`, white, the price the largest text in the ad. |
| 5b | "Solicita" | Under the price: `Atención por teléfono, texto y correo`, then one button, `Solicita una demostración`. DocuMonster logo top left (`front-end/static/logo.svg`, or the one-colour `logo-mono.png` if it reads better on the dark background). |

Hold 1.3 s after the last word. Everything, the button included, stays above y 1248 in 9:16.

### Alternate opening (the brief's "Variants")

Same ad, one change: open on the Spanish message instead of the finished document. Under line 1,
show the composer while the last words of the message are typed (`molduras y zócalos, $480.`),
then continue from beat 2a. Shot 1 is dropped; offer, body and call to action are untouched.

## Ad 4 — static reserve

One image, two sizes: **1080 × 1350 (4:5)** and **1080 × 1080 (1:1)**. Built in four layers.

**Layer 1 — background.** Flat `#144852`.

**Layer 2 — the document (the real one).** Capture the customer page in English at 390 CSS px
wide, device scale factor 3. The document card is 358 CSS px wide (1074 px in the capture). Crop
the card's full width:

- 4:5: from the heading `02 JOB DETAILS` to the bottom edge of the green `AGREEMENT VALUE` block
  (about 405 CSS px tall). It shows `DESCRIPTION` / `AMOUNT`, the three English lines and `$2,650.00`.
- 1:1: from the first line (`Living Room and Dining Room Painting (2 coats)`) to the bottom edge
  of the same block (about 315 CSS px tall).

Do not retype or redraw it: the brief asks for an actual document. Place it as a card with a
28 px corner radius and a soft shadow. My frame `29` stops 20 px short of the block's bottom
edge; recapture it whole.

**Layer 3 — service statement.** White, bold, left-aligned, three lines at most:

> Cotizaciones, contratos y facturas para negocios de pintura y remodelación.

It is the first sentence of the brief's own primary text (page 4).

**Layer 4 — plan and price.** One row under the document: `Monster Assist` at the left,
`$199 al mes` at the right, white. No button: Meta adds the call to action.

| Element | 4:5 (1080 × 1350) | 1:1 (1080 × 1080) |
|---|---|---|
| Logo (same file as shot 5) | x 70, y 50, 56 px tall | x 60, y 45, 52 px tall |
| Statement | x 70–1010, y 135–310, 50 px | x 60–1020, y 115–215, 42 px |
| Document card | 752 × 850 at x 164, y 345 (document text ≈ 31 px) | 760 × 669 at x 160, y 235 (≈ 32 px) |
| Plan and price row | y 1225–1310; name 44 px, price 64 px | y 925–1020; name 40 px, price 58 px |

Check: the three line descriptions and `$2,650.00` are readable on a phone at feed size; the
statement and the price do not touch the card.

## Export checklist

| Asset | Files |
|---|---|
| Ad 1 | `video1-9x16.mp4` 1080 × 1920 and `video1-4x5.mp4` 1080 × 1350; 25–30 s, 30 fps, Spanish voice-over, burned-in Spanish captions, licensed music |
| Ad 1, alternate opening | `video1-alt-9x16.mp4`, `video1-alt-4x5.mp4` |
| Ad 4 | `static-4x5.png` 1080 × 1350, `static-1x1.png` 1080 × 1080 |

Before publishing: a fluent Spanish speaker reviews the narration and captions (the brief), and
anyone on camera has given permission.

## Reference frames

All in `../creative-nov-2026/frames/`, captured at 390 × 844 unless the name says otherwise.

| Frame | Shows |
|---|---|
| `01-assistant-home` | The assistant's start screen in Spanish |
| `02-message-typed` | The message in the composer |
| `03-after-send-1500ms` | The bubble and the thinking pill |
| `04-after-send-10s` | The assistant's card, with `Confirmar` and `Editar` |
| `07`, `09` | The two questions not shown in the ad |
| `10`–`13` | Start, duration, payment and warranty questions |
| `14-wiz-after-warranty` | Review card, lower half: terms, total, `Enviar…` |
| `15`, `16` | Review card in Spanish (top, and whole card) |
| `17`, `18` | Review card in English (top, and whole card) |
| `19`, `20`, `21` | Send menu, send sheet, send sheet with the email preview |
| `23-sent` | The "sent" card |
| `24-*`, `25-*` | The customer page, phone and desktop, first screen and full page |
| `26-draft-card-390`, `26-draft-card-430` | The collapsed card heading (item 5) |
| `28`, `29` | Document crops at 3× for the static |

## Ads 5 and 6 — two more videos built on this spec (as built, 2026-11-25)

> **Not the two videos that were asked for.** The request meant Script 1 and Script 4 of Hans's
> English scripts; those are the next section ("Hans's Script 1 and Script 4"). These two stay as
> spare Spanish cuts.

Built in `../../ads-generator/main` (REQ-005 in its `requirements.md`). Both keep this file's
sample job, Spanish message, frame layout, offer and closing card (shot 5). Both are narrated
with one of the brief's own two primary texts (page 4), word for word.

What is real and what the edit adds: every screen and document is a capture of the product,
taken at 390 CSS px and device scale factor 3 by `video/v3/capture.ts` on a local copy of the
app. It is **not a continuous screen recording** (the brief asks for one): the edit adds the
movement between captures (scrolls; a dissolve wherever a wait is cut), the touch marks, a
highlighter, the captions and the closing card. The English wording is that run's (`Living room
and dining room painting (2 coats)`, `Repair of cracks in drywall`, `Moldings and baseboards`;
title `Sarah Mitchell's Painting and Repair Agreement`). No person is shown and no business logo
was uploaded. Voice: the Video 2 voice (OpenAI `gpt-4o-mini-tts`, `coral`). No music yet.

Files, in `../../ads-generator/main/out/v3/`: `video3-9x16.mp4`, `video3-4x5.mp4`,
`video4-9x16.mp4`, `video4-4x5.mp4`.

### Ad 5 — Video 3, "comparte, revisa, aprueba" (built on Ad 1) — 29.7 s

Narration (the brief's second primary text): **"Cuando tu negocio necesita una cotización, un
contrato o una factura, Monster Assist te ofrece ayuda por teléfono, texto y correo. Comparte
los detalles, revisa el documento y apruébalo antes de enviarlo. Servicio de asistencia por $199
al mes. Conoce cómo funciona."**

| Time | Cue | On screen | Action |
|---|---|---|---|
| 0.0–5.9 | "Cuando tu negocio necesita" | Customer page, English: `QUOTE + AGREEMENT`, `AWAITING SIGNATURE`, the title, the parties | Hold, then one scroll to `02 JOB DETAILS`: the three lines and `AGREEMENT VALUE` `$2,650.00` |
| 5.9–11.0 | "Monster Assist te ofrece ayuda" | The plan step (`Elige tu plan`), card `Monster Assist` `$199 /mes` | Highlighter on `Ayuda de nuestro equipo por teléfono, texto y correo` |
| 11.0–12.1 | (beat) | `/assistant`, the Spanish message in the composer | Tap the green arrow |
| 12.1–14.4 | "Comparte los detalles," | The message as a bubble, `El asistente está pensando...` | Hold |
| 14.4–15.3 | (beat) | **Dissolve** (the wait is cut). Review card in Spanish: `Cotización + Acuerdo`, `LISTA PARA ENVIAR`, `VISTA PREVIA EN` | Tap `English` |
| 15.3–19.2 | "revisa el documento" | The card in English: `Quote + Agreement`, the three lines, `TERMS`, `TOTAL DUE` `$2,650.00` | One scroll down to the total and `Enviar…`; tap `Enviar…` |
| 19.2–21.0 | "y apruébalo antes de enviarlo." | The sheet `¿Cómo quieres enviárselo a Sarah Mitchell?`, `Solo correo` `RECOMENDADO`, `Se envía en` `English` | Tap `Enviar` |
| 21.0–22.1 | (beat) | **Dissolve**. `Cotización + Acuerdo enviada`, `Enlace del cliente` `Q-001` | Hold |
| 22.1–29.7 | "Servicio de asistencia por $199 al mes. Conoce cómo funciona." | Closing card (shot 5): the document crop, `Monster Assist`, `$199 al mes`, `Atención por teléfono, texto y correo`, button `Conoce cómo funciona` | Price on "$199", button on "Conoce" |

### Ad 6 — Video 4, "el documento" (built on Ad 4, the static) — 24.5 s

Narration (the brief's first primary text, whose first sentence is the static's statement):
**"Cotizaciones, contratos y facturas para negocios de pintura y remodelación. Con Monster
Assist, puedes compartir los detalles de tu trabajo en español y recibir ayuda de nuestro equipo
para preparar tus documentos. $199 al mes. Solicita una demostración para tu negocio."**

The static's layers in motion: flat `#144852`, the logo top left, the real document as a card.

| Time | Cue | On screen |
|---|---|---|
| 0.0–8.7 | "Cotizaciones, contratos y facturas…" | The customer's document as a paper card: heading and title → `02 JOB DETAILS` and the three lines (on "contratos") → `AGREEMENT VALUE` `$2,650.00` (on "para negocios") |
| 8.7–12.7 | "puedes compartir los detalles de tu trabajo en español" | The Spanish message (a crop of the conversation) arrives above the three English lines; tags `Español` and `English`, an arrow from one to the other |
| 12.7–17.1 | "y recibir ayuda de nuestro equipo para preparar tus documentos." | The product's own `Monster Assist` plan card; highlighter on its two help lines |
| 17.1–24.5 | "$199 al mes. Solicita una demostración para tu negocio." | Closing card (shot 5), button `Solicita una demostración` |

Still open before publishing, as for Ads 1 and 4: the price line, a fluent Spanish review of
narration and captions, licensed music, and Meta's own preview of the safe zones. In the 4:5 cut
of Ad 5 the send sheet's heading is cut by the top edge (the sheet is taller than the band).

## Hans's Script 1 and Script 4 — English, four pricing lines each (as built, 2026-11-25)

Source: `../creative-nov-2026/DocuMonster_English_Scripts_Pricing_Options.docx`, the last document
Hans attached in Messages (2026-11-24 12:28, sent again 2026-11-25 10:48). It holds four scripts,
"English version · Four pricing options · Target: 30 seconds or less". These are its Script 1
("You Already Do Enough") and Script 4 ("Follow Up Without the Headache"), built in
`../../ads-generator/main` (REQ-006 in its `requirements.md`) the way Ads 5 and 6 were: this
file's sample job, Spanish message and frame layout; every screen a capture of the product.

The words are the document's, word for word. Each script is finished four times, once per pricing
line, as the document asks ("use only ONE per finished video"):

| | Pricing line | Script 1 | Script 4 |
|---|---|---|---|
| 1 | `For $199 per month,` | 29.0 s | 27.6 s |
| 2 | `For a low monthly price,` | 28.1 s | 26.6 s |
| 3 | `For about $6.60 a day—about the cost of a breakfast burrito,` (Script 4: `a convenience-store snack and drink,`) | 29.8 s | 29.8 s |
| 4 | `For about the cost of a breakfast burrito a day,` (Script 4: `a convenience-store snack and drink a day,`) | 28.9 s | 29.0 s |

Files, in `../../ads-generator/main/out/en/`: `script1-price1-9x16.mp4` … `script4-price4-4x5.mp4`
(two scripts × four pricing lines × two sizes = 16).

What is real and what the edit adds:

- **Real:** every screen and document, captured at 390 CSS px and device scale factor 3 by
  `video/en/capture.ts` on a local copy of the app with the mail and text keys blanked. This time
  the app is in **English** (`EN | ES` at the top right), because the scripts are; the message the
  contractor writes is still this file's Spanish one. The customer really signed on the customer
  page (typed name), and the product itself then billed the deposit invoice shown.
- **Sample data beyond this file's one job:** Script 4 speaks of what "still needs attention", so
  the fictional account has one older invoice that is past due — `David Chen`, `Front door and
  trim repaint`, `$640`, sent three weeks before the capture (`video/en/job.ts`). It was created
  through the product's own invoice API with those dates, not by waiting two weeks.
- **Added by the edit:** the movement between captures, the touch marks, the highlighter, the
  captions, and three designed cards on the document's teal: the opening lines set large, the
  "Meet Monster Assist" card with the pricing line, and the closing card. The cards say only the
  script's words — except one small line on the closing card, `Headquartered in South Carolina`,
  added after Hans's text of 2026-11-25 16:24 ("give some legitimacy… we are head quartered in
  South Carolina"). It is one constant (`LEGITIMACY` in `video/en/cards.ts`).
- A cut whose pricing line names no figure (2 and 4) shows no price figure anywhere.
- **Not a continuous screen recording**, as for Ads 5 and 6. No person is shown, no business logo
  was uploaded, no music. Voice: the campaign's voice (OpenAI `gpt-4o-mini-tts`, `coral`),
  directed in English at a 30-second spot's pace; never sped up afterwards.

### Script 1 — "You Already Do Enough" (pricing line 1: 29.0 s)

| Time | Picture | Words |
|---|---|---|
| 0.0–5.3 | **Opening lines**, set large, each as it is spoken (no caption under them) | You do the work, you answer the phone, and somehow run the office too. |
| 5.3–11.4 | **Meet card**: the mascot, `Monster Assist`, `from DocuMonster`, then the pricing line (`$199 per month`) | Meet Monster Assist from DocuMonster. For $199 per month, |
| 11.4–13.6 | **The estimate**: the customer's page (`/q/<id>`), heading, then the three lines and `AGREEMENT VALUE $2,650.00` | our team helps prepare your estimates, |
| 13.6–14.7 | **The contract**: the same page after the customer signed — `SIGNED NOVEMBER 26, 2026`, `Sarah Mitchell's Painting and Repairs Agreement` | contracts, |
| 14.7–16.2 | **The invoice**: the customer's invoice page (`/i/<id>`), `Invoice 1 of 2 — Deposit`, down to `BALANCE DUE $1,325.00` | and invoices. |
| 16.2–17.7 | **The Spanish message** in the message box; touch on send | Tell us the job details |
| 17.7–19.4 | The message in the conversation, `Assistant is thinking…` | in Spanish. |
| 19.4–20.9 | **Review card** (dissolve: the wait is cut), `Quote + Agreement`, down to `TOTAL DUE $2,650.00`; touch on `Send…` | You review and approve |
| 20.9–22.4 | **Send sheet**: `Email only · RECOMMENDED`, `Sends in English`; touch on `Send` | before sending. |
| 22.4–23.3 | **Sent card** (dissolve): `Quote + Agreement sent` | |
| 23.3–29.0 | **Closing card**: `You already do enough.`, `Monster Assist $199 per month`, button `Message DocuMonster for a demo`, small line | You already do enough. Message DocuMonster for a demo. |

### Script 4 — "Follow Up Without the Headache" (pricing line 1: 27.6 s)

| Time | Picture | Words |
|---|---|---|
| 0.0–4.7 | **Opening lines**, set large; under the question, a piece of the real invoices page: `David Chen · INV-001 … $640 … 13d overdue · due Nov 12` | You finished the job. Now you’re playing “Where’s my payment?” |
| 4.7–10.7 | **Meet card** with the pricing line | Meet Monster Assist from DocuMonster. For $199 per month, |
| 10.7–12.5 | **The estimate** (as Script 1) | our team helps with estimates, |
| 12.5–13.3 | **The contract**, signed | contracts, |
| 13.3–14.6 | **The invoice** | and invoices, |
| 14.6–17.6 | **Two pieces of real screens** on the teal: the past-due card with `Send nudge →` marked; then Settings → `Payment reminders`, `Send automatic payment reminders` marked, with its `REMIND ON` days | plus customer follow-ups and payment reminders. |
| 17.6–22.4 | **The invoices page** (`/invoices`): `$1,965 on the way across 2 invoices.` (marked), then the figures `OVERDUE $640` and `OUT FOR PAYMENT $1,325`; then the top bar comes into view over `Overdue · needs a poke` and `ES` is touched | Track what’s been sent and what still needs attention. Get help |
| 22.4–24.0 | **The same page in Spanish**: `Facturas`, `Vencidas · necesitan un empujón`, `13d de retraso · vence 12 nov` | in Spanish. |
| 24.0–27.6 | **Closing card**: `Get help in Spanish.`, `Monster Assist $199 per month`, button, small line | Message DocuMonster for a demo. |

### Found in the product while capturing (not fixed here)

1. **Invoices page, Spanish headline.** With one past-due invoice it reads `1 está vencidas —
   empieza por ahí.` and `$640 en riesgo en 1 vencidas factura.` The strings are plural-only and
   the second has the adjective before the noun (`invoicesPage.sub.pastDue`,
   `invoicesPage.atRisk.overdue` in `lang/es.json`). The Spanish shot is framed below that
   headline.
2. **Invoices page, the past-due card's status chip** is white text on a white chip
   (`.qcard__status` computes to `color: rgb(255, 255, 255)` on `rgba(255, 255, 255, 0.92)`): the
   word `Overdue` cannot be read. `Out` and `Scheduled` are fine.
3. **Dates disagree across pages late in the day.** Captured at 7:46 PM Central on November 25,
   the app's top bar says `Wednesday · November 25` while the signed agreement says `SIGNED
   NOVEMBER 26, 2026` (it prints the UTC date).

### Still open

- Which pricing line to run (all four are finished for both scripts).
- Hans's note of 2026-11-25 16:24 asks for "some legitimacy… sprinkle something into the script".
  Only the small on-screen line was added; the spoken script is unchanged. A founding year or
  "how long we have been around" needs a fact from the team.
- As for Ads 1 and 4: no licensed music, no logo for the fictional business, Meta's own safe-zone
  preview.
