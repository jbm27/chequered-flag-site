"use client";

import { useState } from "react";
import { CONTACT } from "../lib/contact";

// Private feedback form (/feedback). What the customer writes goes only to the hire desk: it is never shown on the
// website or sent to Google. Staff give this link to a customer who has had a problem, so it can be put right.

const input = "h-12 w-full rounded-lg border border-[#c8c8c8] bg-white px-3.5 text-[15px] text-[#171717]";
const label = "mb-1.5 block text-sm font-semibold text-[#171717]";

export default function FeedbackForm() {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [reference, setReference] = useState("");
  const [rating, setRating] = useState(0);
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState(""); // hidden: only automated senders fill it in
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function send(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (message.trim().length < 3) return setError("Please tell us what happened.");
    setSending(true);
    try {
      const response = await fetch("/api/hire/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, contact, reference, rating: rating || null, message, website }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Your message could not be sent. Please call or WhatsApp us.");
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your message could not be sent. Please call or WhatsApp us.");
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <div role="status" className="rounded-xl border border-[#e5e5e5] bg-white p-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em]">Thank you</h1>
        <p className="mt-2 text-[15px] text-[#3f3f3f]">
          Your message has gone straight to our hire team. {contact.trim() ? "We'll be in touch to put things right." : "If you'd like us to get back to you, please call or WhatsApp us."}
        </p>
        <p className="mt-3 text-[15px]">
          Call or WhatsApp:{" "}
          <a href={"tel:" + CONTACT.phoneE164} className="font-bold underline">
            {CONTACT.phoneDisplay}
          </a>
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={send} className="grid gap-4 rounded-xl border border-[#e5e5e5] bg-white p-6">
      <div>
        <h1 className="text-[28px] font-bold tracking-[-0.02em]">Tell us how we did</h1>
        <p className="mt-1.5 text-[15px] text-[#3f3f3f]">
          We&apos;re sorry if something wasn&apos;t right. This goes <strong>privately to our hire team</strong>, not onto our
          website, so we can look into it and put it right.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="fbName" className={label}>
            Your name
          </label>
          <input id="fbName" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className={input} />
        </div>
        <div>
          <label htmlFor="fbContact" className={label}>
            Phone or email, so we can reply
          </label>
          <input id="fbContact" value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="tel" className={input} />
        </div>
      </div>
      <div className="max-w-[260px]">
        <label htmlFor="fbRef" className={label}>
          Booking reference (if you have it)
        </label>
        <input id="fbRef" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="CF-123456" className={input + " uppercase"} />
      </div>
      <fieldset>
        <legend className={label}>How was your hire overall? (optional)</legend>
        <div className="flex gap-1.5" role="radiogroup">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={rating === n}
              aria-label={n + (n === 1 ? " star" : " stars")}
              onClick={() => setRating(rating === n ? 0 : n)}
              className={"h-11 w-11 rounded-lg border text-2xl leading-none " + (n <= rating ? "border-[#e8a300] bg-[#fff8e1] text-[#e8a300]" : "border-[#c8c8c8] bg-white text-[#c8c8c8]")}
            >
              ★
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="fbMessage" className={label}>
          What happened?
        </label>
        <textarea
          id="fbMessage"
          rows={6}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="w-full rounded-lg border border-[#c8c8c8] bg-white px-3.5 py-3 text-[15px] text-[#171717]"
        />
      </div>
      <div aria-hidden="true" className="absolute left-[-9999px] top-auto h-px w-px overflow-hidden">
        <label htmlFor="fbWebsite">Leave this empty</label>
        <input id="fbWebsite" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>
      {error && (
        <p role="alert" className="text-sm font-bold text-[#9b1c1c]">
          {error}
        </p>
      )}
      <div>
        <button type="submit" disabled={sending} className="inline-flex min-h-[48px] items-center rounded-lg bg-[#171717] px-6 text-[15px] font-bold text-white disabled:opacity-50">
          {sending ? "Sending…" : "Send to the hire team"}
        </button>
        <p className="mt-2 text-xs text-[#595959]">
          We only use this to look into your hire and reply to you. It is never published.
        </p>
      </div>
    </form>
  );
}
