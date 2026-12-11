/**
 * REQ-1277 — a conversation's given name titles its open header too.
 * REQ-1269 let a person name a conversation; the name titled its row in the
 * list, but the header of the open conversation kept the derived title
 * (job · customer), so the same conversation had two names on one screen.
 */
import * as fs from "fs";
import * as path from "path";
import { deriveChatHeader } from "../../shared/quote-flow/chat-header";
import { threadTitle } from "../../shared/quote-flow/thread-title";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const quote = { jobName: "Fence repair" } as never;

describe("REQ-1277 the header's title is the list's title", () => {
  test("a given name comes first, over the job and the customer", () => {
    const h = deriveChatHeader({
      name: "Maria's backyard",
      customerName: "Maria Lopez",
      quote,
      messages: [],
    });
    expect(h.clientName).toBe("Maria's backyard");
    expect(h.clientName).toBe(
      threadTitle({ name: "Maria's backyard", jobName: "Fence repair", customerName: "Maria Lopez" }, "en"),
    );
  });

  test("no name: the job, then the customer — as before", () => {
    expect(deriveChatHeader({ customerName: "Maria Lopez", quote, messages: [] }).clientName)
      .toBe("Fence repair · Maria Lopez");
    expect(deriveChatHeader({ name: "   ", customerName: "Maria Lopez", quote, messages: [] }).clientName)
      .toBe("Fence repair · Maria Lopez");
  });

  test("a name on a conversation with nothing else still titles it", () => {
    const h = deriveChatHeader({ name: "Ideas", messages: [] });
    expect(h.clientName).toBe("Ideas");
    expect(h.clientKey).toBeUndefined();
  });
});

describe("REQ-1277 wiring", () => {
  const route = read("front-end/routes/assistant/[threadId].tsx");
  const chat = read("front-end/islands/AsstChat.tsx");
  const list = read("front-end/islands/AsstThreads.tsx");

  test("the page's first paint reads the name off the conversation", () => {
    expect(route).toMatch(/deriveChatHeader\(\{[\s\S]{0,200}name:\s*detail\.conversation\?\.name/);
    expect(route).toMatch(/initialName=\{detail\?\.conversation\?\.name\}/);
  });

  test("the open chat keeps the name and gives it to the header rule", () => {
    expect(chat).toMatch(/deriveChatHeader\(\{[\s\S]{0,800}name:\s*convName,\s*\}\);/);
    expect(chat).toContain("initialName");
  });

  test("a rename in the list reaches the open conversation at once", () => {
    expect(list).toContain('new CustomEvent("pm:asst-thread-renamed"');
    expect(chat).toContain('"pm:asst-thread-renamed"');
  });
});
