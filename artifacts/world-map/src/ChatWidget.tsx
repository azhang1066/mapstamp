import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { MessageCircle, Send, X } from "lucide-react";

import { summarizeTravel } from "./travelSummary";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const base = import.meta.env.BASE_URL.replace(/\/$/, "");

export default function ChatWidget({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    // Braces matter: some browsers return a promise, which React would treat as cleanup.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, open, error]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const question = input.trim();
    if (!question || busy) return;
    const history: Message[] = [...messages, { role: "user", content: question }];
    setMessages(history);
    setInput("");
    setError(null);
    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    let answer = "";
    try {
      // Re-read saved data for every question so answers reflect recent changes.
      // If it fails, still ask; the assistant is told the data is unavailable.
      const travelData = await fetch(`${base}/api/map-data`, { credentials: "include", cache: "no-store", signal: controller.signal })
        .then(async (r) => (r.ok ? summarizeTravel((await r.json()).data) : undefined))
        .catch(() => undefined);
      const response = await fetch(`${base}/api/assistant/chat`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          travelData,
          messages: history.slice(-10).map((m) => ({ ...m, content: m.content.slice(0, 8000) })),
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
          const data = JSON.parse(raw.replace(/^data: /, "")) as { content?: string; done?: boolean; error?: boolean };
          if (data.error) throw new Error("");
          if (data.done) done = true;
          if (data.content) {
            answer += data.content;
            setMessages([...history, { role: "assistant", content: answer }]);
          }
        }
      }
      if (!done || !answer) throw new Error("");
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
                ? "Ask about your travels or how to use this site. I can read your saved places, years and visit counts, but not notes or photos."
                : "Sign in to ask the travel assistant a question."}
            </p>
            {messages.map((m, i) => (
              <p
                key={i}
                className={`w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 ${m.role === "user" ? "ml-auto bg-sky-600 text-white" : "bg-slate-800"}`}
              >
                {m.content}
              </p>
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
              <button type="submit" disabled={busy || !input.trim()} aria-label="Send" className="rounded-lg bg-sky-600 px-3 hover:bg-sky-500 disabled:opacity-50">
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
