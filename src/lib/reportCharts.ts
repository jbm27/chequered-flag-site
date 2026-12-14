// Charts for the performance report downloads (Homer, 8 Dec 2026), as in the accountant's workbook: cars out each
// day, income each day, days out by vehicle, and month-by-month income, days out and utilisation.
// One drawing routine (drawChart) is used for the PDF and, through a canvas picture, for Word; Excel gets its own
// native charts (chartXml). Bars share one scale with the dashed target line: never two scales on one chart.

export type ChartFmt = "int" | "ksh" | "pct";
export type ChartSeries = { name: string; values: (number | null)[]; color: string };
export type Chart = {
  title: string;
  categories: string[];
  bars: ChartSeries[];
  target?: { name: string; values: (number | null)[] };
  fmt: ChartFmt;
  wide?: boolean; // full width (otherwise two charts side by side)
  overlap?: boolean; // the bar series never share a category (e.g. saloons and SUVs), so draw one bar per category
};

// Validated pair (blue, orange) and the chart inks.
export const CHART_COLORS = { first: "#257de0", second: "#f47230", target: "#666666", ink: "#191919", soft: "#666666", grid: "#e6e6e6" };

// Coordinates are from the top left, in points.
export type Painter = {
  rect(x: number, y: number, w: number, h: number, color: string): void;
  line(points: [number, number][], color: string, width: number, dash?: boolean): void;
  text(s: string, x: number, y: number, size: number, opts?: { bold?: boolean; color?: string; align?: "left" | "center" | "right"; vertical?: boolean }): void;
  measure(s: string, size: number, bold?: boolean): number;
};

export function niceScale(max: number) {
  if (!(max > 0)) return { top: 1, step: 0.25 };
  const rough = max / 4;
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) || 10 * power;
  return { top: Math.ceil(max / step) * step, step };
}

export function axisLabel(n: number, fmt: ChartFmt) {
  if (fmt === "pct") return Math.round(n * 100) + "%";
  const abs = Math.abs(n);
  const short = abs >= 1e6 ? +(n / 1e6).toFixed(abs >= 1e7 ? 0 : 1) + "m" : abs >= 1e3 ? +(n / 1e3).toFixed(abs >= 1e4 ? 0 : 1) + "k" : String(Math.round(n * 10) / 10);
  return fmt === "ksh" ? "KSh " + short : short;
}

export function drawChart(chart: Chart, p: Painter, x: number, y: number, w: number, h: number) {
  const c = CHART_COLORS;
  p.text(chart.title, x, y + 10, 10, { bold: true, color: c.ink });
  // Legend (always, so colour is never the only clue).
  let lx = x;
  const ly = y + 24;
  for (const s of chart.bars) {
    p.rect(lx, ly - 6, 8, 8, s.color);
    p.text(s.name, lx + 11, ly + 1, 7, { color: c.soft });
    lx += 11 + p.measure(s.name, 7) + 12;
  }
  if (chart.target) {
    p.line([[lx, ly - 2], [lx + 14, ly - 2]], c.target, 1.2, true);
    p.text(chart.target.name, lx + 17, ly + 1, 7, { color: c.soft });
  }

  const all = [...chart.bars.flatMap((s) => s.values), ...(chart.target?.values || [])].filter((v): v is number => v !== null && Number.isFinite(v));
  const { top, step } = niceScale(Math.max(0, ...all));
  const labelW = Math.max(...Array.from({ length: Math.round(top / step) + 1 }, (_, i) => p.measure(axisLabel(i * step, chart.fmt), 6.5))) + 6;
  const n = chart.categories.length;
  const plotX = x + labelW;
  const plotW = w - labelW - 4;
  const slot = plotW / Math.max(1, n);
  // Category labels: across when they fit, otherwise upright (e.g. number plates).
  const catSize = 6.5;
  const widest = Math.max(0, ...chart.categories.map((s) => p.measure(s, catSize)));
  const vertical = widest > slot - 2;
  const catH = vertical ? Math.min(widest, 70) + 6 : 12;
  const plotTop = y + 36;
  const plotH = h - 36 - catH;
  const yOf = (v: number) => plotTop + plotH - (v / top) * plotH;

  for (let v = 0; v <= top + step / 2; v += step) {
    const yy = yOf(v);
    p.line([[plotX, yy], [plotX + plotW, yy]], v === 0 ? "#bdbdbd" : c.grid, v === 0 ? 0.8 : 0.5);
    p.text(axisLabel(v, chart.fmt), plotX - 4, yy + 2.3, 6.5, { color: c.soft, align: "right" });
  }
  const groups = chart.overlap ? 1 : chart.bars.length;
  const barW = Math.max(0.8, (slot * 0.72) / groups - (groups > 1 ? 1 : 0));
  chart.bars.forEach((s, si) => {
    s.values.forEach((v, i) => {
      if (v === null || !(v > 0)) return;
      const left = plotX + slot * i + (slot - (barW + 1) * groups + 1) / 2 + (chart.overlap ? 0 : si) * (barW + 1);
      p.rect(left, yOf(v), barW, plotTop + plotH - yOf(v), s.color);
    });
  });
  if (chart.target) {
    const pts: [number, number][] = [];
    chart.target.values.forEach((v, i) => {
      if (v === null) return;
      pts.push([plotX + slot * i, yOf(v)], [plotX + slot * (i + 1), yOf(v)]);
    });
    if (pts.length) p.line(pts, c.target, 1.2, true);
  }
  // Every category label when they fit; otherwise every other one or so.
  const every = vertical ? 1 : Math.max(1, Math.ceil((widest + 4) / slot));
  chart.categories.forEach((label, i) => {
    if (i % every) return;
    const cx = plotX + slot * (i + 0.5);
    if (vertical) p.text(label.length > 14 ? label.slice(0, 13) + "…" : label, cx + 2.3, plotTop + plotH + 4, catSize, { color: c.soft, vertical: true });
    else p.text(label, cx, plotTop + plotH + 9, catSize, { color: c.soft, align: "center" });
  });
}

// A canvas picture of a chart (PNG bytes), for the Word file. Browser only.
export function chartPng(chart: Chart, wPt: number, hPt: number): Uint8Array | null {
  if (typeof document === "undefined") return null;
  const scale = 3;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(wPt * scale);
  canvas.height = Math.round(hPt * scale);
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.scale(scale, scale);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, wPt, hPt);
  const font = (size: number, bold?: boolean) => (bold ? "bold " : "") + size + "px Helvetica, Arial, sans-serif";
  const painter: Painter = {
    rect(x, y, w, h, color) {
      g.fillStyle = color;
      g.fillRect(x, y, w, h);
    },
    line(points, color, width, dash) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.setLineDash(dash ? [4, 3] : []);
      g.beginPath();
      points.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
      g.stroke();
      g.setLineDash([]);
    },
    text(s, x, y, size, opts = {}) {
      g.font = font(size, opts.bold);
      g.fillStyle = opts.color || CHART_COLORS.ink;
      if (opts.vertical) {
        g.save();
        g.translate(x, y);
        g.rotate(Math.PI / 2);
        g.textAlign = "left";
        g.fillText(s, 0, 0);
        g.restore();
        return;
      }
      g.textAlign = opts.align || "left";
      g.fillText(s, x, y);
    },
    measure(s, size, bold) {
      g.font = font(size, bold);
      return g.measureText(s).width;
    },
  };
  drawChart(chart, painter, 6, 4, wPt - 12, hPt - 8);
  const url = canvas.toDataURL("image/png");
  const binary = atob(url.slice(url.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ---------- Excel native chart ----------

function x(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function chartXml(chart: Chart) {
  const cats = `<c:cat><c:strLit><c:ptCount val="${chart.categories.length}"/>${chart.categories
    .map((label, i) => `<c:pt idx="${i}"><c:v>${x(label)}</c:v></c:pt>`)
    .join("")}</c:strLit></c:cat>`;
  const vals = (values: (number | null)[]) =>
    `<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values
      .map((v, i) => (v === null || !Number.isFinite(v) ? "" : `<c:pt idx="${i}"><c:v>${Math.round(v * 10000) / 10000}</c:v></c:pt>`))
      .join("")}</c:numLit></c:val>`;
  const hex = (color: string) => color.replace("#", "").toUpperCase();
  const bars = chart.bars
    .map(
      (s, i) =>
        `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${x(s.name)}</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="${hex(s.color)}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>${cats}${vals(s.values)}</c:ser>`,
    )
    .join("");
  const target = chart.target
    ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/><c:ser><c:idx val="${chart.bars.length}"/><c:order val="${chart.bars.length}"/><c:tx><c:v>${x(chart.target.name)}</c:v></c:tx><c:spPr><a:ln w="19050"><a:solidFill><a:srgbClr val="${hex(CHART_COLORS.target)}"/></a:solidFill><a:prstDash val="dash"/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>${cats}${vals(chart.target.values)}<c:smooth val="0"/></c:ser><c:marker val="1"/><c:axId val="5001"/><c:axId val="5002"/></c:lineChart>`
    : "";
  const numFmt = chart.fmt === "pct" ? "0%" : chart.fmt === "ksh" ? "&quot;KSh &quot;#,##0" : "#,##0";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="en-GB" sz="1200" b="1"/><a:t>${x(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${bars}<c:gapWidth val="50"/>${chart.overlap ? '<c:overlap val="100"/>' : ""}<c:axId val="5001"/><c:axId val="5002"/></c:barChart>${target}<c:catAx><c:axId val="5001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="800"/></a:pPr><a:endParaRPr lang="en-GB"/></a:p></c:txPr><c:crossAx val="5002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="5002"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E6E6E6"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${numFmt}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="800"/></a:pPr><a:endParaRPr lang="en-GB"/></a:p></c:txPr><c:crossAx val="5001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="t"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

// Where the charts sit on a sheet: two-cell anchors, two side by side (a wide chart takes the whole row).
export function drawingXml(anchors: { fromCol: number; fromRow: number; toCol: number; toRow: number }[]) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchors
    .map(
      (an, i) =>
        `<xdr:twoCellAnchor><xdr:from><xdr:col>${an.fromCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${an.fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${an.toCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${an.toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`,
    )
    .join("")}</xdr:wsDr>`;
}
