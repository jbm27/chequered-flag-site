"use client";

import { useEffect, useState } from "react";
import { GOOGLE_REVIEW_URL } from "../lib/contact";
import type { CustomerFeedback } from "../lib/db";

// Desk → Customer reviews (Homer, 3 Dec 2026): two links staff (Ken) can send customers, and the private feedback.
//  - Private feedback link (/feedback): goes only to this desk. Never on the website, never on Google.
//  - Google review link (/google-review): opens our Google review page (GOOGLE_REVIEW_URL in lib/contact.ts).
// Google's rules don't allow asking only happy customers for Google reviews ("review gating"), so the note below
// suggests sending the Google link after every hire, and the private link whenever someone has a problem.

const btn = "inline-flex min-h-[34px] items-center rounded-lg border border-[#dadce0] bg-white px-3 text-[13px] font-bold hover:bg-[#f5f5f3]";

export function LinkRow({ title, help, path, message }: { title: string; help: string; path: string; message: string }) {
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const url = origin + path;
  return (
    <div className="rounded-lg border border-[#e5e5e5] bg-white p-3">
      <strong className="block text-sm">{title}</strong>
      <p className="mt-0.5 text-[13px] text-[#595959]">{help}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all rounded-md bg-[#f5f5f3] px-2 py-1 text-[13px]">{url}</code>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
            } catch {
              /* the link is shown, so it can be copied by hand */
            }
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2500);
          }}
          className={btn}
        >
          {copied ? "Copied ✓" : "Copy link"}
        </button>
        <a href={"https://wa.me/?text=" + encodeURIComponent(message + " " + url)} target="_blank" rel="noopener noreferrer" className={btn}>
          Send by WhatsApp
        </a>
      </div>
    </div>
  );
}

function when(iso: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export default function DeskFeedback() {
  const [items, setItems] = useState<CustomerFeedback[] | null>(null);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [showDone, setShowDone] = useState(false);

  async function load() {
    try {
      const response = await fetch("/api/hire/staff/feedback", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The feedback could not be loaded.");
      setItems(body.feedback || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The feedback could not be loaded.");
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function mark(item: CustomerFeedback, handled: boolean) {
    setError("");
    const response = await fetch("/api/hire/staff/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, handled, note: notes[item.id] || "" }),
    });
    const body = await response.json();
    if (!response.ok) return setError(body.error || "That could not be saved.");
    await load();
  }

  const open = (items || []).filter((i) => !i.handledAt);
  const done = (items || []).filter((i) => i.handledAt);

  return (
    <div className="mb-5 grid gap-3">
      <div className="grid gap-2.5 md:grid-cols-2">
        <LinkRow
          title="Private feedback link (not on Google)"
          help="For a customer who wasn't happy. What they write comes only to this desk, below. It is never shown on the website or Google."
          path="/feedback"
          message="Hello from The Chequered Flag. We're sorry your hire wasn't right. Please tell us what happened here, and we'll put it right:"
        />
        <LinkRow
          title="Google review link"
          help={
            GOOGLE_REVIEW_URL
              ? "Opens our Google page, where customers can press Write a review."
              : "Our Google review page isn't added yet: until it is, this link shows a short note. Send Homer the link from Google Business Profile → Ask for reviews."
          }
          path="/google-review"
          message="Thank you for hiring with The Chequered Flag! If you have a minute, we'd love a review on Google:"
        />
      </div>
      <p className="rounded-lg border border-[#e6c97a] bg-[#fff8e1] px-3 py-2 text-[13px] text-[#5f4b00]">
        Google&apos;s rules don&apos;t allow asking only happy customers for Google reviews. To stay safe, send the Google link
        after every hire, and the private feedback link whenever a customer has a problem.
      </p>

      <div className="rounded-lg border border-[#e5e5e5] bg-[#fafaf8] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-sm">
            Private feedback {items ? "(" + open.length + " to deal with)" : ""}
          </strong>
          {done.length > 0 && (
            <button type="button" onClick={() => setShowDone(!showDone)} className={btn}>
              {showDone ? "Hide dealt with" : "Show dealt with (" + done.length + ")"}
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="mt-2 text-[13px] font-bold text-[#a50e0e]">
            {error}
          </p>
        )}
        {items && open.length === 0 && !showDone && <p className="mt-2 text-[13px] text-[#595959]">Nothing to deal with.</p>}
        <ul className="mt-2 grid list-none gap-2 p-0">
          {(showDone ? [...open, ...done] : open).map((item) => (
            <li key={item.id} className={"rounded-lg border bg-white p-3 " + (item.handledAt ? "border-[#e5e5e5] opacity-75" : "border-[#f1a9a3]")}>
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                <strong className="text-sm">
                  {item.name || "No name given"}
                  {item.rating ? <span className="ml-2 text-[#e8a300]">{"★".repeat(item.rating)}</span> : null}
                </strong>
                <span className="text-[#595959]">{when(item.createdAt)}</span>
              </div>
              <p className="mt-0.5 text-[13px] text-[#595959]">
                {item.contact || "No contact given"}
                {item.reference ? " · " + item.reference : ""}
              </p>
              <p className="mt-1.5 whitespace-pre-line text-sm">{item.message}</p>
              {item.handledAt ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[#0d5a2a]">
                  <span>
                    ✓ Dealt with by {item.handledBy}, {when(item.handledAt)}
                    {item.handledNote ? ": " + item.handledNote : ""}
                  </span>
                  <button type="button" onClick={() => mark(item, false)} className={btn}>
                    Open again
                  </button>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    aria-label="What was done (optional)"
                    value={notes[item.id] || ""}
                    onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                    placeholder="What was done (optional), e.g. Called, refunded fuel"
                    className="h-[34px] min-w-[220px] flex-1 rounded-lg border border-[#c8c8c8] px-2.5 text-[13px]"
                  />
                  <button type="button" onClick={() => mark(item, true)} className={btn}>
                    Mark as dealt with
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
