import { assertEquals } from "#std/assert";
import {
  cleanNote,
  currentNoteByLang,
  INVOICE_NOTE_MAX,
  invoiceNoteFor,
  noteDraft,
  noteEditField,
  notePatch,
} from "#documents/invoice-note.ts";

// REQ-1177 — "allow me to add a description to any invoice optionally"

const visit = {
  description: "Nov 1 — Mow — 12 Elm St",
  quantity: 1,
  unit: "visit",
  price: 4500,
  date: "2026-11-01",
  service: "Mow",
  address: "12 Elm St",
};

Deno.test("REQ-1177 cleanNote: the typed text trimmed, line breaks kept; blank or not a string is no note", () => {
  assertEquals(
    cleanNote("  Back yard only.\n\nGate code 1234  "),
    "Back yard only.\n\nGate code 1234",
  );
  assertEquals(cleanNote("   \n  "), undefined);
  assertEquals(cleanNote(""), undefined);
  assertEquals(cleanNote(null), undefined);
  assertEquals(cleanNote(undefined), undefined);
  assertEquals(cleanNote(42), undefined);
  assertEquals(INVOICE_NOTE_MAX, 2000);
});

Deno.test("REQ-1177 invoiceNoteFor: the note as typed when there is no translation; nothing when there is no note", () => {
  assertEquals(
    invoiceNoteFor({ note: "Back yard only" }, "en"),
    "Back yard only",
  );
  assertEquals(
    invoiceNoteFor({ note: "Back yard only" }, "es"),
    "Back yard only",
  );
  assertEquals(invoiceNoteFor({ note: "  " }, "en"), undefined);
  assertEquals(invoiceNoteFor({}, "en"), undefined);
  assertEquals(
    invoiceNoteFor({ note: null, noteByLang: { en: "x", es: "y" } }, "es"),
    undefined,
  );
});

Deno.test("REQ-1177 invoiceNoteFor: the other language reads its translation; the typed language reads exactly what was typed", () => {
  const inv = {
    note: "Solo el patio trasero.\n\nGracias",
    noteByLang: {
      es: "Solo el patio trasero.\nGracias",
      en: "Back yard only.\nThank you",
    },
  };
  assertEquals(invoiceNoteFor(inv, "en"), "Back yard only.\nThank you");
  // the typed one keeps its blank line — the cache holds it without
  assertEquals(invoiceNoteFor(inv, "es"), "Solo el patio trasero.\n\nGracias");
});

Deno.test("REQ-1177 a changed note never shows an older translation", () => {
  const inv = {
    note: "Patio delantero",
    noteByLang: { es: "Solo el patio trasero", en: "Back yard only" },
  };
  assertEquals(currentNoteByLang(inv), undefined);
  assertEquals(invoiceNoteFor(inv, "en"), "Patio delantero");
  assertEquals(
    currentNoteByLang({
      note: "Solo el patio trasero",
      noteByLang: inv.noteByLang,
    }),
    inv.noteByLang,
  );
});

Deno.test("REQ-1177 noteEditField: the box edits the note — on a quote-drawn invoice and a visit batch their description is not the business's own words", () => {
  assertEquals(noteEditField({}), "note");
  assertEquals(
    noteEditField({
      lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
    }),
    "note",
  );
  assertEquals(
    noteEditField({ quoteId: "q1", description: "Replace 3 windows" }),
    "note",
  );
  assertEquals(
    noteEditField({ description: visit.description, lineItems: [visit] }),
    "note",
  );
  assertEquals(
    noteDraft({ quoteId: "q1", description: "Replace 3 windows" }),
    "",
  );
  assertEquals(
    noteDraft({ description: visit.description, lineItems: [visit] }),
    "",
  );
  assertEquals(
    noteDraft({
      quoteId: "q1",
      description: "Replace 3 windows",
      note: "Final payment",
    }),
    "Final payment",
  );
});

Deno.test("REQ-1177 noteEditField: a standalone invoice's own typed description keeps its box until the invoice has a note", () => {
  const own = {
    description: "Fridge removal\nWasher removal",
    lineItems: [{ description: "Haul", quantity: 1, price: 20000 }],
  };
  assertEquals(noteEditField(own), "description");
  assertEquals(noteDraft(own), "Fridge removal\nWasher removal");
  assertEquals(noteEditField({ ...own, note: "Thanks" }), "note");
  assertEquals(noteDraft({ ...own, note: "Thanks" }), "Thanks");
  assertEquals(noteEditField({ ...own, description: "  " }), "note");
});

Deno.test("REQ-1177 notePatch: nothing when unchanged, the trimmed text when changed, an empty string to remove it", () => {
  const inv = {
    quoteId: "q1",
    description: "Replace 3 windows",
    note: "Final payment",
  };
  assertEquals(notePatch(inv, "Final payment"), {});
  assertEquals(notePatch(inv, "  Final payment \n"), {});
  assertEquals(notePatch(inv, " Final payment — thank you "), {
    note: "Final payment — thank you",
  });
  assertEquals(notePatch(inv, "   "), { note: "" });
  // no note and nothing typed: nothing to save (the quote's copy is left alone)
  assertEquals(
    notePatch({ quoteId: "q1", description: "Replace 3 windows" }, ""),
    {},
  );
  assertEquals(notePatch({}, "Back yard only"), { note: "Back yard only" });
  // an own typed description is edited and removed in its own field
  const own = { description: "Fridge removal" };
  assertEquals(notePatch(own, "Fridge removal"), {});
  assertEquals(notePatch(own, "Fridge and washer removal"), {
    description: "Fridge and washer removal",
  });
  assertEquals(notePatch(own, ""), { description: "" });
});
