// The car hire invoice (desk → Customer log, Homer 8 Dec 2026), laid out like The Chequered Flag's own invoices
// (e.g. INV-23150) without the Labour line. Built in the browser with the same PDF writer as the booking PDF.
// Prices on the invoice are shown without VAT, then VAT (16%) and the total including VAT, as on the company invoices.

import { assemblePdf, escape, widthOf, wrap } from "./bookingPdf";
import { COMPANY, CONTACT, PAYMENT } from "./contact";
import type { DocImage } from "./documents";
import { daysChargedLabel, insurerAuthorised, invoiceDueDate, ksh, todayNairobi, type StaffBooking } from "./hire";

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 48;
const VAT = 0.16;

export type InvoiceLine = { description: string; qty: string; unit: string; amount: string };

export type InvoiceData = {
  number: number;
  proforma?: boolean; // a pro-forma invoice (numbered from 1000), not the final tax invoice
  date: string; // dd/mm/yyyy
  preparedFor: { s: string; bold?: boolean; big?: boolean }[];
  vehicle: string[];
  lines: InvoiceLine[];
  subtotal: string;
  vat: string;
  total: string;
  paid: string;
  balance: string;
  terms: string[];
  notes: string;
  // Version 2 and up: the invoice was changed after it was first made (same number). revised is dd/mm/yyyy.
  version?: number;
  revised?: string;
  changes?: string;
  logo?: DocImage | null;
};

const exVat = (amount: number) => Math.round(amount / (1 + VAT));

function dmy(iso: string) {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d + "/" + m + "/" + y;
}

function dayMonth(iso: string) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// What goes on the invoice for a booking (a DRAFT if it has no invoice number yet).
// kind "proforma" (Homer, 10 Dec 2026): the pro-forma invoice the customer gets when booking, with its own number
// from 1000. The final invoice (kind "final") is issued when the car is collected.
export function invoiceFromBooking(booking: StaffBooking, make: string, logo?: DocImage | null, kind: "final" | "proforma" = "final"): InvoiceData {
  const proforma = kind === "proforma";
  const lines: InvoiceLine[] = [];
  // Fewer or more days charged than the car was out (Homer, 21 Dec 2026): the charged days are the quantity.
  const charged = (out: number, dc: StaffBooking["daysCharged"]) =>
    dc && dc.days !== out ? ", " + daysChargedLabel(dc.days, out) + (dc.note ? " (" + dc.note + ")" : "") : "";
  const days = Math.max(1, booking.daysCharged?.days || booking.days);
  lines.push({
    description:
      "Car rental, " + make + " (" + dayMonth(booking.pickup) + " " + booking.pickTime + " to " + dayMonth(booking.returnOn) + " " + booking.retTime + ")" +
      charged(booking.days, booking.daysCharged),
    qty: days.toFixed(1),
    unit: ksh(exVat(booking.hireTotal / days)),
    amount: ksh(exVat(booking.hireTotal)),
  });
  // Replacement and extra cars used during the hire (Homer, 10 Dec 2026): one line each, on the same invoice.
  const extras = booking.extraVehicles || [];
  if (extras.length && booking.plate) lines[0].description = lines[0].description.replace("Car rental, " + make, "Car rental, " + make + " " + booking.plate);
  for (const extra of extras) {
    const n = Math.max(1, extra.daysCharged?.days || extra.days);
    lines.push({
      description:
        (extra.kind === "replacement" ? "Replacement car, " : "Extra car, ") + extra.make + (extra.plate ? " " + extra.plate : "") + " (" + dayMonth(extra.pickup) + " " + extra.pickTime + " to " +
        dayMonth(extra.returnOn) + " " + extra.retTime + ")" + charged(extra.days, extra.daysCharged) + (extra.note && !/^Added by /.test(extra.note) ? ", " + extra.note.replace(/ · Added by .*$/, "") : ""),
      qty: n.toFixed(1),
      unit: ksh(exVat(extra.charge / n)),
      amount: ksh(exVat(extra.charge)),
    });
  }
  if (booking.insuranceTotal > 0) {
    lines.push({
      description: "Collision damage waiver",
      qty: days.toFixed(1),
      unit: ksh(exVat(booking.insuranceTotal / days)),
      amount: ksh(exVat(booking.insuranceTotal)),
    });
  }
  if (booking.deliveryFee) {
    lines.push({ description: "Delivery and collection", qty: "1.0", unit: ksh(exVat(booking.deliveryFee)), amount: ksh(exVat(booking.deliveryFee)) });
  }
  if (booking.discount) {
    lines.push({ description: "Discount" + (booking.discountNote ? " (" + booking.discountNote + ")" : ""), qty: "1.0", unit: "", amount: "- " + ksh(exVat(booking.discount)) });
  }
  const total = booking.total;
  const subtotal = exVat(total);
  const paid = Math.min(booking.amountPaid, total);
  const balance = Math.max(0, total - booking.amountPaid);

  const ins = booking.insurer;
  const preparedFor: InvoiceData["preparedFor"] = ins
    ? [
        { s: ins.company.toUpperCase(), bold: true, big: true },
        ...(ins.kraPin ? [{ s: "KRA PIN: " + ins.kraPin }] : []),
        ...(ins.address ? [{ s: ins.address }] : []),
        ...(ins.contactName ? [{ s: "Attn: " + ins.contactName }] : []),
        ...(ins.contactPhone ? [{ s: "Tel: " + ins.contactPhone }] : []),
        ...(ins.contactEmail ? [{ s: "Email: " + ins.contactEmail }] : []),
      ]
    : [
        { s: booking.customerName.toUpperCase(), bold: true, big: true },
        ...(booking.customerPin ? [{ s: "KRA PIN: " + booking.customerPin }] : []),
        ...(booking.phone ? [{ s: "Tel: " + booking.phone }] : []),
        ...(booking.email ? [{ s: "Email: " + booking.email }] : []),
      ];

  // An insurance company's invoice shows the company only, not the driver's details (Homer, 10 Dec 2026): our
  // vehicle, the insured's own vehicle and the claim number.
  const vehicle = [
    (ins ? "Our vehicle: " : "Vehicle: ") + make + (booking.plate ? ", " + booking.plate : ""),
    ...extras.map((x) => (x.kind === "replacement" ? "Replacement car: " : "Extra car: ") + x.make + (x.plate ? ", " + x.plate : "") + " (" + dayMonth(x.pickup) + " to " + dayMonth(x.returnOn) + ")"),
    ...(ins ? [] : ["Hired by: " + booking.customerName]),
    ...(ins && (ins.claimVehicleReg || ins.claimVehicleMake)
      ? ["Insured vehicle: " + [ins.claimVehicleReg, ins.claimVehicleMake].filter(Boolean).join(", ")]
      : []),
    "Booking: " + booking.reference,
  ];
  if (ins?.claimRef) vehicle.push("Claim / ref. no.: " + ins.claimRef);
  if (ins && insurerAuthorised(ins)) {
    // e.g. "(LPO 5521)", "(Email)", or just the reference when it already names how ("LPO 5521")
    const how = ins.authorisedHow && ins.authorisationRef.toLowerCase().startsWith(ins.authorisedHow.toLowerCase()) ? "" : ins.authorisedHow;
    const detail = [how, ins.authorisationRef].filter(Boolean).join(" ");
    vehicle.push("Authorised by " + ins.authorisedBy + " on " + dmy(ins.authorisedOn) + (detail ? " (" + detail + ")" : ""));
  }

  // No number yet (the starting number isn't set, or the booking isn't held): a DRAFT dated today, to look at.
  const number = (proforma ? booking.proformaNumber : booking.invoiceNumber) || 0;
  const invoiceDate = (proforma ? booking.proformaDate : booking.invoiceDate) || todayNairobi();
  const due = invoiceDueDate({ insurer: booking.insurer, invoiceDate });
  const quote = proforma
    ? "Please quote booking " + booking.reference + " when you pay."
    : number
      ? "Please quote invoice #" + number + " when you pay."
      : "Draft: the invoice number is added when it is issued.";
  const terms = [
    ...(proforma ? ["Pro-forma invoice, not a tax invoice. The final invoice is issued when the vehicle is collected."] : []),
    ...(balance === 0
      ? ["Paid in full. Thank you."]
      : ins
        ? ["Payment within " + (ins.paymentDays || 30) + " days of the invoice date, by " + dmy(due) + ".", quote]
        : ["Full payment before collection.", quote]),
  ];

  return {
    number,
    proforma,
    date: dmy(invoiceDate),
    preparedFor,
    vehicle,
    lines,
    subtotal: ksh(subtotal),
    vat: ksh(total - subtotal),
    total: ksh(total),
    paid: ksh(paid),
    balance: ksh(balance),
    terms,
    notes: [booking.plate ? booking.plate.replace(/\s/g, "") : "", ins?.claimRef ? "Claim " + ins.claimRef : ""].filter(Boolean).join(" · "),
    version: proforma ? 1 : booking.invoiceVersion || 1,
    revised: !proforma && booking.invoiceRevisedOn ? dmy(booking.invoiceRevisedOn) : "",
    changes: !proforma && booking.invoiceRevisions?.length ? booking.invoiceRevisions[booking.invoiceRevisions.length - 1].changes : "",
    logo,
  };
}

export function buildInvoicePdf(data: InvoiceData): Uint8Array {
  const images: DocImage[] = [];
  let ops = "";
  const right = PAGE_W - MARGIN;
  const colX = 330;

  const textAt = (str: string, x: number, y: number, size: number, bold = false, grey = false) => {
    ops += (grey ? "0.35 g " : "0 g ") + "BT /" + (bold ? "F2" : "F1") + " " + size + " Tf " + x.toFixed(2) + " " + y.toFixed(2) + " Td (" + escape(str) + ") Tj ET\n";
  };
  const rightAt = (str: string, xr: number, y: number, size: number, bold = false) => textAt(str, xr - widthOf(str, size, bold), y, size, bold);
  const lineAt = (x1: number, y: number, x2: number, grey = 0.8, w = 0.6) => {
    ops += grey + " G " + w + " w " + x1.toFixed(2) + " " + y.toFixed(2) + " m " + x2.toFixed(2) + " " + y.toFixed(2) + " l S\n";
  };
  const box = (x: number, yTop: number, w: number, h: number) => {
    ops += "0 G 0.8 w " + x.toFixed(2) + " " + (yTop - h).toFixed(2) + " " + w.toFixed(2) + " " + h.toFixed(2) + " re S\n";
  };
  const column = (lines: { s: string; size?: number; bold?: boolean; gapAfter?: number }[], x: number, yStart: number, width: number) => {
    let yy = yStart;
    for (const line of lines) {
      const size = line.size || 9;
      for (const part of wrap(line.s, size, width, Boolean(line.bold))) {
        yy -= size * 1.45;
        textAt(part, x, yy, size, line.bold);
      }
      yy -= line.gapAfter || 0;
    }
    return yy;
  };

  // Logo and letterhead
  if (data.logo) {
    images.push(data.logo);
    const lw = 190;
    const lh = (data.logo.h / data.logo.w) * lw;
    ops += "q " + lw + " 0 0 " + lh.toFixed(2) + " " + (MARGIN - 6) + " " + (PAGE_H - MARGIN - 18 - lh).toFixed(2) + " cm /Im1 Do Q\n";
  } else {
    textAt("THE CHEQUERED FLAG LTD", MARGIN, PAGE_H - MARGIN - 50, 18, true);
  }
  let yr = column(
    [
      { s: COMPANY.name },
      { s: COMPANY.postal },
      { s: "VAT Registration No.: " + COMPANY.vat },
      { s: "Licence: PIN: " + COMPANY.pin },
      { s: "Tel: " + CONTACT.phoneDisplay },
      { s: "Email: " + CONTACT.email },
    ],
    colX,
    PAGE_H - MARGIN + 4,
    right - colX,
  );
  yr -= 10;
  box(colX, yr, right - colX, 56);
  textAt(
    data.proforma ? (data.number ? "PRO-FORMA INVOICE #" + data.number : "PRO-FORMA INVOICE") : data.number ? "INVOICE #" + data.number : "INVOICE - DRAFT",
    colX + 10,
    yr - 24,
    data.proforma ? 13 : 16,
    true,
  );
  if (!data.number && !data.proforma) {
    // Large grey DRAFT across the page.
    ops += "q 0.88 g BT /F2 110 Tf 0.819 0.574 -0.574 0.819 130 250 Tm (DRAFT) Tj ET Q\n";
  }
  textAt("Invoice Date: " + data.date, colX + 10, yr - 42, 9);
  const revised = (data.version || 1) > 1;
  if (revised) {
    rightAt("Version " + data.version, right - 10, yr - 24, 10, true);
    rightAt("Revised: " + (data.revised || data.date), right - 10, yr - 42, 9);
  }
  let y = yr - 56 - 26;

  // Prepared for and vehicle
  const top = y;
  const yA = column(
    [{ s: "PREPARED FOR:", size: 9.5, bold: true, gapAfter: 3 }, ...data.preparedFor.map((p) => ({ s: p.s, size: p.big ? 11 : 9, bold: p.bold, gapAfter: p.big ? 2 : 0 }))],
    MARGIN,
    top,
    200,
  );
  const yB = column([{ s: "VEHICLE:", size: 9.5, bold: true, gapAfter: 3 }, ...data.vehicle.map((s) => ({ s, size: 9 }))], MARGIN + 220, top, right - MARGIN - 220);
  y = Math.min(yA, yB) - 22;

  // Lines
  const qtyR = 365;
  const unitR = 460;
  textAt("Description", MARGIN, y, 9, true);
  rightAt("Qty.", qtyR, y, 9, true);
  rightAt("Unit Price", unitR, y, 9, true);
  rightAt("Amount", right, y, 9, true);
  y -= 7;
  lineAt(MARGIN, y, right, 0, 0.9);
  for (const line of data.lines) {
    const parts = wrap(line.description, 9, qtyR - MARGIN - 50, false);
    y -= 16;
    parts.forEach((part, index) => textAt(part, MARGIN, y - index * 12, 9));
    rightAt(line.qty, qtyR, y, 9);
    if (line.unit) rightAt(line.unit, unitR, y, 9);
    rightAt(line.amount, right, y, 9);
    y -= (parts.length - 1) * 12 + 10;
    lineAt(MARGIN, y, right, 0.82, 0.5);
  }
  y -= 22;

  // Payment details, terms and totals
  const blockTop = y;
  const yPay = column(
    [
      { s: "Payment Details:", size: 8.5, bold: true, gapAfter: 3 },
      { s: "Mpesa Till Number: " + PAYMENT.mpesaTill, size: 8, gapAfter: 4 },
      { s: PAYMENT.bankName.toUpperCase(), size: 9, bold: true },
      { s: "Name: " + PAYMENT.accountName.toUpperCase(), size: 8.5 },
      { s: "Branch: " + PAYMENT.branch.toUpperCase(), size: 8.5 },
      { s: "Acc. No: " + PAYMENT.accountNumber, size: 8.5 },
      { s: "Swift Code: " + PAYMENT.swift, size: 8.5 },
    ],
    MARGIN,
    blockTop,
    150,
  );
  const yTerms = column(
    [{ s: "Payment Terms:", size: 8.5, bold: true, gapAfter: 3 }, ...data.terms.map((s) => ({ s, size: 8, gapAfter: 3 }))],
    MARGIN + 168,
    blockTop,
    colX - 16 - (MARGIN + 168),
  );
  const totals: [string, string, boolean][] = [
    ["Subtotal (ex VAT)", data.subtotal, false],
    ["VAT", data.vat, false],
    ["Total Incl. VAT", data.total, true],
    ["Paid to date", data.paid, false],
    ["Balance due", data.balance, true],
  ];
  const boxH = 24 + totals.length * 15;
  box(colX, blockTop + 4, right - colX, boxH);
  let ty = blockTop + 4 - 8;
  for (const [label, amount, bold] of totals) {
    ty -= 15;
    textAt(label, colX + 12, ty, bold ? 10 : 9, bold);
    rightAt(amount, right - 12, ty, bold ? 10 : 9, bold);
  }
  y = Math.min(yPay, yTerms, blockTop - boxH) - 22;

  // Notes
  const changeLines = revised && data.changes ? wrap("Version " + data.version + " (" + (data.revised || "") + "): " + data.changes, 8.5, right - MARGIN - 24, false).slice(0, 4) : [];
  box(MARGIN, y, right - MARGIN, 56 + changeLines.length * 12);
  textAt("Notes:", MARGIN + 12, y - 18, 9, true);
  textAt(data.notes || " ", MARGIN + 12, y - 38, 9);
  changeLines.forEach((line, i) => textAt(line, MARGIN + 12, y - 52 - i * 12, 8.5));

  return assemblePdf([ops], images);
}

export function invoiceFileName(number: number, reference = "", proforma = false) {
  if (proforma) return "PRO-FORMA-" + (number || reference) + ".pdf";
  return number ? "INV-" + number + ".pdf" : "INV-DRAFT" + (reference ? "-" + reference : "") + ".pdf";
}
