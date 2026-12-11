import assert from "node:assert/strict";
import test from "node:test";
import { deskOriginFromRequest, staffMailConfigured, staffMailFrom } from "./mail";

test("staffMailConfigured reads RESEND_API_KEY", () => {
  const prev = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  assert.equal(staffMailConfigured(), false);
  process.env.RESEND_API_KEY = " re_test ";
  assert.equal(staffMailConfigured(), true);
  if (prev === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = prev;
});

test("staffMailFrom uses env or Resend onboarding default", () => {
  const prev = process.env.HIRE_STAFF_MAIL_FROM;
  delete process.env.HIRE_STAFF_MAIL_FROM;
  assert.match(staffMailFrom(), /onboarding@resend\.dev/);
  process.env.HIRE_STAFF_MAIL_FROM = "Hire desk <desk@example.com>";
  assert.equal(staffMailFrom(), "Hire desk <desk@example.com>");
  if (prev === undefined) delete process.env.HIRE_STAFF_MAIL_FROM;
  else process.env.HIRE_STAFF_MAIL_FROM = prev;
});

test("deskOriginFromRequest prefers HIRE_DESK_URL then request host", () => {
  const prev = process.env.HIRE_DESK_URL;
  process.env.HIRE_DESK_URL = "https://www.example.com/";
  assert.equal(deskOriginFromRequest(new Request("http://localhost/api")), "https://www.example.com");
  delete process.env.HIRE_DESK_URL;
  const request = new Request("http://localhost/api", {
    headers: { host: "hire.example.com", "x-forwarded-proto": "https" },
  });
  assert.equal(deskOriginFromRequest(request), "https://hire.example.com");
  if (prev === undefined) delete process.env.HIRE_DESK_URL;
  else process.env.HIRE_DESK_URL = prev;
});
