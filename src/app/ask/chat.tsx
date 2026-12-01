"use client";

import { useRef, useState, useTransition } from "react";
import { askQuestion } from "@/app/actions";
import type { Turn } from "@/lib/connect/ask";

const EXAMPLES = ["What was our profit in October?", "When should we place the next mattress order?", "Who owes us money?", "What have we sold to our private-label customers this year?"];

export function Chat({ connected }: { connected: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  const ask = (question: string) => {
    const text = question.trim();
    if (!text || pending) return;
    const next: Turn[] = [...turns, { role: "user", content: text }];
    setTurns(next);
    setDraft("");
    setError(null);
    startTransition(async () => {
      const reply = await askQuestion(next);
      if (reply.ok) setTurns([...next, { role: "assistant", content: reply.answer }]);
      else setError(reply.answer);
      end.current?.scrollIntoView({ behavior: "smooth" });
    });
  };

  return (
    <div className="space-y-4">
      {turns.length === 0 && (
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((example) => <button key={example} className="btn btn-small" onClick={() => ask(example)} disabled={!connected || pending}>{example}</button>)}
        </div>
      )}
      <div className="space-y-3" aria-live="polite">
        {turns.map((turn, i) => (
          <div key={i} className={turn.role === "user" ? "ml-auto w-fit max-w-[85%] rounded-2xl bg-brand px-4 py-2 text-sm text-white" : "card w-fit max-w-[95%] px-4 py-3 text-sm whitespace-pre-wrap"}>{turn.content}</div>
        ))}
        {pending && <p className="text-sm text-stone-500">Looking at the numbers…</p>}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(draft); }} className="flex gap-2">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} className="input" placeholder={connected ? "Ask about sales, profit, stock or orders" : "Not connected yet"} aria-label="Your question" disabled={!connected} />
        <button className="btn btn-primary shrink-0" disabled={!connected || pending || !draft.trim()}>Ask</button>
      </form>
    </div>
  );
}
