// A minimal .xlsx reader for the server (Homer, 10 Dec 2026: the list of regular companies and their KRA PINs is
// uploaded as a spreadsheet). Reads every sheet's cells as text, without adding a library: an .xlsx file is a zip
// of XML files, unzipped here with Node's zlib.

import zlib from "zlib";

export type SheetRows = { name: string; rows: string[][] };

const MAX_ENTRY = 20 * 1024 * 1024;

function unzip(buf: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  // The end-of-central-directory record is in the last 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("That file isn't an Excel (.xlsx) file.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && n < 2000; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!/^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY }) : null;
    if (data) files.set(name, data);
  }
  return files;
}

function xmlText(s: string) {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&");
}

function colIndex(ref: string) {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(buf: Buffer): SheetRows[] {
  const files = unzip(buf);
  const strings: string[] = [];
  const shared = files.get("xl/sharedStrings.xml")?.toString("utf8") || "";
  for (const si of shared.match(/<si>[\s\S]*?<\/si>/g) || []) {
    strings.push(xmlText((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).join("")));
  }
  const workbook = files.get("xl/workbook.xml")?.toString("utf8") || "";
  const rels = files.get("xl/_rels/workbook.xml.rels")?.toString("utf8") || "";
  const targets = new Map<string, string>();
  for (const rel of rels.match(/<Relationship\b[^>]*>/g) || []) {
    const id = rel.match(/Id="([^"]+)"/)?.[1];
    const target = rel.match(/Target="([^"]+)"/)?.[1];
    if (id && target) targets.set(id, "xl/" + target.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const sheets: SheetRows[] = [];
  for (const tag of workbook.match(/<sheet\b[^>]*>/g) || []) {
    const name = xmlText(tag.match(/name="([^"]*)"/)?.[1] || "");
    const rid = tag.match(/r:id="([^"]+)"/)?.[1] || "";
    const xml = files.get(targets.get(rid) || "")?.toString("utf8");
    if (!xml) continue;
    const rows: string[][] = [];
    for (const row of xml.match(/<row\b[\s\S]*?<\/row>/g) || []) {
      const cells: string[] = [];
      for (const cell of row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
        const ref = cell.match(/\br="([A-Z]+\d+)"/)?.[1];
        const type = cell.match(/\bt="([^"]+)"/)?.[1] || "";
        let value = "";
        if (type === "s") value = strings[Number(xmlText(cell.match(/<v>([\s\S]*?)<\/v>/)?.[1] || ""))] || "";
        else if (type === "inlineStr") value = xmlText((cell.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).join(""));
        else value = xmlText(cell.match(/<v>([\s\S]*?)<\/v>/)?.[1] || "");
        const index = ref ? colIndex(ref) : cells.length;
        if (index >= 0 && index < 200) cells[index] = value.replace(/\s+/g, " ").trim();
      }
      rows.push(Array.from(cells, (c) => c || ""));
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

export const KRA_PIN = /^[A-Z]\d{9}[A-Z]$/;

// The companies in an uploaded list: on each row, a name in the cell just left of a KRA PIN. A column headed
// "Contact person" gives the contact. Names written after their PIN (the list's "fake PIN" suppliers) are left out.
export function companiesFromSheets(sheets: SheetRows[]) {
  const found: { name: string; kraPin: string; contactName: string; sheet: string }[] = [];
  for (const sheet of sheets) {
    let contactCol = -1;
    for (const row of sheet.rows) {
      const header = row.findIndex((cell) => /^(contact|contant)\s*(person)?$/i.test(cell));
      if (header >= 0) {
        contactCol = header;
        continue;
      }
      row.forEach((cell, i) => {
        const pin = cell.toUpperCase().replace(/\s/g, "");
        if (!KRA_PIN.test(pin) || i === 0) return;
        const name = row[i - 1] || "";
        if (!name || KRA_PIN.test(name.toUpperCase().replace(/\s/g, "")) || /^\d+$/.test(name) || name.length < 2) return;
        const contact = contactCol > i ? row[contactCol] || "" : "";
        found.push({ name: name.slice(0, 120), kraPin: pin, contactName: contact.replace(/^\(|\)$/g, "").slice(0, 120), sheet: sheet.name });
      });
    }
  }
  return found;
}

// Insurance companies, picked out of the list by name.
export function looksLikeInsurer(name: string) {
  return /\b(insurance|assurance)\b/i.test(name);
}
