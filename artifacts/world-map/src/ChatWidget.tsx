import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { MessageCircle, Send, X } from "lucide-react";

import { describeChange, destinationNames, getTravelEditor, mentionedNotes, resolveChanges, snapshotPlaces, undoChanges, type PlaceSnapshot, type TravelChange } from "./travelChanges";
import { summarizeTravel } from "./travelSummary";

interface Undo {
  /** The affected places on either side of Apply. */
  before: PlaceSnapshot[];
  after: PlaceSnapshot[];
}

interface Message {
  role: "user" | "assistant";
  content: string;
  proposal?: {
    changes: TravelChange[];
    rejected: string[];
    status: "pending" | "saving" | "saved" | "unsaved" | "cancelled" | "undoing" | "undone" | "undoUnsaved";
    undo?: Undo;
    /** Places Undo left alone because they were edited after Apply. */
    kept?: string[];
    nothingRestored?: boolean;
  };
}

const STATUS_TEXT = {
  saving: "Saving…",
  saved: "Applied and saved.",
  unsaved: "Applied here, but saving failed. It will be retried with your next change.",
  cancelled: "Not applied.",
  undoing: "Undoing…",
  undone: "Undone and saved.",
  undoUnsaved: "Undone here, but saving failed. It will be retried with your next change.",
};

const FOR_MODEL_STATUS = {
  pending: "not applied",
  cancelled: "not applied",
  saving: "applied",
  saved: "applied",
  unsaved: "applied but not saved",
  undoing: "undone by the user",
  undone: "undone by the user",
  undoUnsaved: "undone by the user but not saved",
};

/** What the model sees of an earlier turn, including what happened to a proposal. */
function forModel({ role, content, proposal }: Message) {
  const note = proposal
    ? `\n[Proposed changes: ${proposal.changes.map(describeChange).join("; ") || "none"}. Status: ${FOR_MODEL_STATUS[proposal.status]}.${proposal.kept?.length ? ` Undo kept later edits to: ${proposal.kept.join("; ")}.` : ""}${proposal.rejected.length ? ` Rejected: ${proposal.rejected.join("; ")}.` : ""}]`
    : "";
  return { role, content: `${content}${note}`.slice(0, 8000) };
}

const base = import.meta.env.BASE_URL.replace(/\/$/, "");

/** Gives the map a moment to render new data before it is read or saved. */
const rendered = () => new Promise((resolve) => setTimeout(resolve, 100));

export default function ChatWidget({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);

  // One Apply or Undo at a time, and no new question until it has finished.
  const working = messages.some((m) => m.proposal?.status === "saving" || m.proposal?.status === "undoing");

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    // Braces matter: some browsers return a promise, which React would treat as cleanup.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, open, error]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const question = input.trim();
    if (!question || busy || working) return;
    // A new question abandons any proposal still waiting for an answer.
    const history: Message[] = [
      ...messages.map((m) => (m.proposal?.status === "pending" ? { ...m, proposal: { ...m.proposal, status: "cancelled" as const } } : m)),
      { role: "user", content: question },
    ];
    setMessages(history);
    setInput("");
    setError(null);
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    let answer = "";
    let proposal: Message["proposal"];
    try {
      // Save recent map edits first so the summary includes them.
      await getTravelEditor()?.save();
      // Re-read saved data for every question so answers reflect recent changes.
      // If it fails, still ask; the assistant is told the data is unavailable.
      const travelData = await fetch(`${base}/api/map-data`, { credentials: "include", cache: "no-store", signal: controller.signal })
        .then(async (r) => (r.ok ? `${summarizeTravel((await r.json()).data)}\n\nExact destination names:\n${destinationNames()}` : undefined))
        .catch(() => undefined);
      const notes = mentionedNotes(history.slice(-10).filter((m) => m.role === "user").map((m) => m.content));
      const response = await fetch(`${base}/api/assistant/chat`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          travelData: travelData && notes ? `${travelData}\n\nSaved notes for places the user named:\n${notes}` : travelData,
          messages: history.slice(-10).map(forModel),
        }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(response.status === 429 ? "Too many questions. Please wait a few minutes." : "");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let done = false;
      while (!done) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const raw of events) {
          const data = JSON.parse(raw.replace(/^data: /, "")) as { content?: string; changes?: unknown[]; done?: boolean; error?: boolean };
          if (data.error) throw new Error("");
          if (data.done) done = true;
          if (data.content) {
            answer += data.content;
            setMessages([...history, { role: "assistant", content: answer }]);
          }
          if (data.changes) proposal = { ...resolveChanges(data.changes), status: "pending" };
        }
      }
      if (!done || (!answer && !proposal)) throw new Error("");
      if (proposal) {
        const content = answer || (proposal.changes.length ? "Here is what I would change." : "I couldn't prepare that change.");
        setMessages([...history, { role: "assistant", content, proposal }]);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      // Drop the failed turn and give the question back so it can be resent.
      setMessages(messages);
      setInput(question);
      setError((err instanceof Error && err.message) || "Couldn't get an answer. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function setStatus(index: number, status: NonNullable<Message["proposal"]>["status"], extra?: Partial<Message["proposal"]>) {
    setMessages((all) => all.map((m, i) => (i === index && m.proposal ? { ...m, proposal: { ...m.proposal, ...extra, status } } : m)));
  }

  async function apply(index: number, changes: TravelChange[]) {
    const editor = getTravelEditor();
    if (!editor) {
      setError("Open your own map to apply changes.");
      return;
    }
    // Never overwrite a note that was edited after this suggestion was made.
    if (changes.some((c) => c.previousNote !== undefined && editor.getNote(c.list, c.id) !== c.previousNote)) {
      setStatus(index, "cancelled");
      setError("A note changed after this was suggested, so nothing was applied. Please ask again.");
      return;
    }
    setError(null);
    setStatus(index, "saving");
    const before = snapshotPlaces(editor, changes);
    editor.apply(changes);
    await rendered();
    const undo = { before, after: snapshotPlaces(editor, changes) };
    setStatus(index, (await getTravelEditor()?.save()) ? "saved" : "unsaved", { undo });
  }

  async function undo(index: number, { before, after }: Undo) {
    const editor = getTravelEditor();
    if (!editor) {
      setError("Open your own map to undo changes.");
      return;
    }
    setError(null);
    setStatus(index, "undoing");
    const { restored, kept } = undoChanges(editor, before, after);
    await rendered();
    setStatus(index, (await getTravelEditor()?.save()) ? "undone" : "undoUnsaved", {
      kept,
      nothingRestored: restored === 0 && kept.length > 0,
    });
  }

  return (
    <>
      {open && (
        <section
          aria-label="Travel assistant"
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
          className="fixed bottom-20 right-4 z-[65] flex h-[min(520px,calc(100dvh-7rem))] w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl"
        >
          <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <h2 className="text-sm font-semibold">Travel assistant</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close chat" className="rounded p-1 hover:bg-slate-800">
              <X className="h-4 w-4" />
            </button>
          </header>
          <div aria-live="polite" aria-busy={busy} className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
            <p className="text-slate-400">
              {signedIn
                ? "Ask about your travels or how to use this site. I can read and update your visited places, bucket list, years, visit counts and trip notes, but not photos. To edit a note, name the place; only notes for places you name are sent to the assistant. Nothing changes until you press Apply."
                : "Sign in to ask the travel assistant a question."}
            </p>
            {messages.map((m, i) => (
              <div
                key={i}
                className={`w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 ${m.role === "user" ? "ml-auto bg-sky-600 text-white" : "bg-slate-800"}`}
              >
                {m.content}
                {m.proposal && (
                  <div className="mt-2 border-t border-slate-700 pt-2">
                    <ul className="max-h-40 list-disc overflow-y-auto pl-4">
                      {m.proposal.changes.map((c, j) => (
                        <li key={j}>
                          {describeChange(c)}
                          {c.previousNote && <span className="block text-amber-300">Replaces current note: “{c.previousNote}”</span>}
                        </li>
                      ))}
                    </ul>
                    {m.proposal.rejected.length > 0 && (
                      <p className="mt-1 text-amber-300">Skipped: {m.proposal.rejected.join("; ")}</p>
                    )}
                    {m.proposal.changes.length > 0 && (m.proposal.status === "pending" ? (
                      <div className="mt-2 flex gap-2">
                        <button type="button" disabled={busy || working} onClick={() => void apply(i, m.proposal!.changes)} className="rounded-lg bg-sky-600 px-3 py-1 font-semibold hover:bg-sky-500 disabled:opacity-50">
                          Apply
                        </button>
                        <button type="button" disabled={busy} onClick={() => setStatus(i, "cancelled")} className="rounded-lg border border-slate-600 px-3 py-1 hover:bg-slate-700 disabled:opacity-50">
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="mt-2 text-slate-400">
                          {m.proposal.status === "undone" && m.proposal.nothingRestored ? "Nothing was undone." : STATUS_TEXT[m.proposal.status]}
                        </p>
                        {m.proposal.kept && m.proposal.kept.length > 0 && (
                          <p className="mt-1 text-amber-300">Kept your later edits to: {m.proposal.kept.join("; ")}</p>
                        )}
                        {m.proposal.undo && (m.proposal.status === "saved" || m.proposal.status === "unsaved") && (
                          <button type="button" disabled={busy || working} onClick={() => void undo(i, m.proposal!.undo!)} className="mt-2 rounded-lg border border-slate-600 px-3 py-1 hover:bg-slate-700 disabled:opacity-50">
                            Undo
                          </button>
                        )}
                      </>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {busy && messages.at(-1)?.role === "user" && <p className="text-slate-400">Thinking…</p>}
            {error && <p role="alert" className="text-red-400">{error}</p>}
            <div ref={end} />
          </div>
          {signedIn ? (
            <form onSubmit={send} className="flex gap-2 border-t border-slate-800 p-3">
              <input
                autoFocus
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={2000}
                aria-label="Your question"
                placeholder="Ask a question"
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
              <button type="submit" disabled={busy || working || !input.trim()} aria-label="Send" className="rounded-lg bg-sky-600 px-3 hover:bg-sky-500 disabled:opacity-50">
                <Send className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <a href={`${base}/sign-in`} className="m-3 rounded-lg bg-sky-600 py-2 text-center text-sm font-semibold hover:bg-sky-500">
              Sign in
            </a>
          )}
        </section>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Close travel assistant" : "Open travel assistant"}
        aria-expanded={open}
        className="fixed bottom-4 right-4 z-[65] flex h-14 w-14 items-center justify-center rounded-full bg-sky-600 text-white shadow-lg hover:bg-sky-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
      </button>
    </>
  );
}
