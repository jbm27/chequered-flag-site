"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

const card = "rounded-2xl border border-[#dadce0] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]";
const input =
  "w-full rounded-lg border border-[#dadce0] bg-white px-3 py-2 text-[15px] text-[#171717] outline-none focus:border-[#171717]";
const btnDark =
  "inline-flex items-center justify-center rounded-lg bg-[#171717] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60";

export default function HireDeskReset({ token }: { token: string }) {
  const [ok, setOk] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [passwordAgain, setPasswordAgain] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!token) {
        if (!cancelled) setOk(false);
        return;
      }
      const response = await fetch("/api/hire/session/reset?token=" + encodeURIComponent(token), { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!cancelled) setOk(Boolean(response.ok && body.ok));
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (password !== passwordAgain) {
      setError("Type the same password in both boxes.");
      return;
    }
    setSaving(true);
    const response = await fetch("/api/hire/session/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      setError(body.error || "That password could not be saved.");
      return;
    }
    setDone(body.username || "");
    setPassword("");
    setPasswordAgain("");
  }

  return (
    <main className="mx-auto max-w-md px-5 py-14">
      <div className={card + " p-6"}>
        <h1 className="text-[26px] font-bold tracking-[-0.02em]">Choose a new password</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#3f3f3f]">
          This link is from the hire desk reset email. After you save a new password, sign in on the desk as usual.
        </p>

        {ok === null && <p className="mt-5 text-sm text-[#595959]">Checking the link…</p>}

        {ok === false && (
          <p className="mt-5 text-sm font-bold text-[#a50e0e]" role="alert">
            That reset link has expired or was already used.{" "}
            <Link href="/manage" className="underline">
              Request a new one
            </Link>{" "}
            from the sign-in page.
          </p>
        )}

        {ok && !done && (
          <form onSubmit={save} className="mt-5 space-y-4">
            <label className="block text-sm">
              <span className="mb-1.5 block text-[13px] text-[#595959]">New password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                className={input + " h-11"}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1.5 block text-[13px] text-[#595959]">New password again</span>
              <input
                type="password"
                value={passwordAgain}
                onChange={(e) => setPasswordAgain(e.target.value)}
                autoComplete="new-password"
                className={input + " h-11"}
              />
            </label>
            <p className="text-[13px] text-[#595959]">At least 8 characters.</p>
            {error && (
              <p className="text-sm font-bold text-[#a50e0e]" role="alert">
                {error}
              </p>
            )}
            <button type="submit" disabled={saving} className={btnDark + " min-h-[44px] w-full"}>
              {saving ? "Saving…" : "Save new password"}
            </button>
          </form>
        )}

        {done && (
          <div className="mt-5 space-y-3">
            <p className="text-sm font-bold text-[#0d5a2a]" role="status">
              Password updated for {done}. You can sign in now.
            </p>
            <Link href="/manage" className={btnDark + " min-h-[44px] w-full"}>
              Go to sign in
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
