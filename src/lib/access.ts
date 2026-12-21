// Who can see what on the hire desk.
// Performance analysis (income, utilisation): only these desk usernames, as Homer asked (Nov 2026).
// Checked on the server in /api/hire/staff/performance; the desk only hides the section for everyone else.
// When James adds roles to staff logins, this list can move to a role instead.
// Joyce (the accountant) added 9 Dec 2026.
export const PERFORMANCE_USERS = ["homer.johnstone", "james.boyd.moss", "joyce.wanjiru"];

export function canSeePerformance(username: string | null | undefined) {
  return Boolean(username) && PERFORMANCE_USERS.includes(String(username).trim().toLowerCase());
}

// Calendar link (subscribe to the bookings from Google Calendar): only Homer for now (Nov 2026).
// Checked on the server when the link is made and every time the calendar is read.
export const CALENDAR_LINK_USERS = ["homer.johnstone"];

export function canUseCalendarLink(username: string | null | undefined) {
  return Boolean(username) && CALENDAR_LINK_USERS.includes(String(username).trim().toLowerCase());
}

// Discount codes (made on the desk, typed in by customers at checkout): only Homer and James (Nov 2026).
// Checked on the server when codes are listed, made or removed.
// Joyce added 10 Dec 2026 (Homer: "the same power as James and I").
export const DISCOUNT_CODE_USERS = ["homer.johnstone", "james.boyd.moss", "joyce.wanjiru"];

export function canManageDiscountCodes(username: string | null | undefined) {
  return Boolean(username) && DISCOUNT_CODE_USERS.includes(String(username).trim().toLowerCase());
}

// Adding and removing vehicles in Vehicle records: only Homer and James (Dec 2026). Checked on the server.
// Joyce added 10 Dec 2026 (Homer: "the same power as James and I").
export const FLEET_USERS = ["homer.johnstone", "james.boyd.moss", "joyce.wanjiru"];

export function canManageFleet(username: string | null | undefined) {
  return Boolean(username) && FLEET_USERS.includes(String(username).trim().toLowerCase());
}

// Setting the starting invoice number (Customer log): only Homer and James (Dec 2026). Any desk user can download
// invoices. Checked on the server.
// Joyce added 10 Dec 2026 (Homer: "the same power as James and I").
export const INVOICE_NUMBER_USERS = ["homer.johnstone", "james.boyd.moss", "joyce.wanjiru"];

export function canSetInvoiceNumbers(username: string | null | undefined) {
  return Boolean(username) && INVOICE_NUMBER_USERS.includes(String(username).trim().toLowerCase());
}

// The accountant's sheet (Performance → Joyce's corrections): Joyce and James can correct the figures
// (9 Dec 2026; Homer asked to be left off, 10 Dec). Checked on the server.
export const CORRECTION_USERS = ["joyce.wanjiru", "james.boyd.moss"];

export function canCorrectReport(username: string | null | undefined) {
  return Boolean(username) && CORRECTION_USERS.includes(String(username).trim().toLowerCase());
}

// The company list (Customer log → Companies): uploading the spreadsheet and moving companies in or out of the
// insurance company list. Homer, James and Joyce (10 Dec 2026). Any desk user can search it. Checked on the server.
export const COMPANY_LIST_USERS = ["homer.johnstone", "james.boyd.moss", "joyce.wanjiru"];

export function canManageCompanies(username: string | null | undefined) {
  return Boolean(username) && COMPANY_LIST_USERS.includes(String(username).trim().toLowerCase());
}

// Using a car the workshop app still shows as in the workshop (its job card is open): only Homer, James and Joyce,
// with a reason (Homer, 14 Dec 2026). Checked on the server.
export const WORKSHOP_OVERRIDE_USERS = ["homer.johnstone", "james.boyd.moss", "joyce.wanjiru"];

export function canOverrideWorkshop(username: string | null | undefined) {
  return Boolean(username) && WORKSHOP_OVERRIDE_USERS.includes(String(username).trim().toLowerCase());
}
