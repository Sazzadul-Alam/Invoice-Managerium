import type { ApiInvoice, ApiShop } from "../types";

// Receipt is drawn on a canvas (so Bangla renders with the phone's own font) and sent as an
// ESC/POS raster image through RawBT. W = 576 dots = 80mm. Use 384 for a 58mm printer.
const W = 576;
const PAD = 8;
const FONT = "'Noto Sans Bengali','Nirmala UI',sans-serif";
const money = (n: number) => n.toFixed(2);

type Line = { l?: string; r?: string; center?: boolean; bold?: boolean; size?: number; rule?: boolean };

function buildLines(inv: ApiInvoice, shop: ApiShop): Line[] {
  const cur = "৳";
  const L: Line[] = [
    { l: shop.name, center: true, bold: true, size: 34 },
    { l: `${shop.address.address_line1}, ${shop.address.city}`, center: true },
    { l: shop.contactNumber, center: true },
    { rule: true },
    { l: `Invoice: ${inv.invoiceNumber}`, r: new Date(inv.invoiceDate).toLocaleDateString("en-GB") },
    { l: `Name: ${inv.customerName}` },
    { l: `Phone: ${inv.customerPhone}` },
  ];
  if (inv.customerAddress) L.push({ l: `Address: ${inv.customerAddress}` });
  L.push({ rule: true }, { l: "ITEM", r: "TOTAL", bold: true });
  for (const i of inv.items) {
    L.push({ l: i.name });
    L.push({ l: `   ${i.quantity} x ${money(i.unitPrice)}`, r: money(i.total) });
  }
  L.push({ rule: true }, { l: "Subtotal", r: money(inv.subtotal) });
  if (inv.discountAmount > 0) L.push({ l: "Discount", r: `-${money(inv.discountAmount)}` });
  if (inv.tax > 0) L.push({ l: "Tax", r: money(inv.tax) });
  L.push({ l: "Delivery", r: inv.isDeliveryPaid ? "PAID" : money(inv.deliveryCharge) });
  if (inv.advanceAmount > 0) L.push({ l: "Advance", r: `-${money(inv.advanceAmount)}` });
  L.push(
    { l: "Grand Total", r: `${cur}${money(inv.grandTotal)}`, bold: true, size: 32 },
    { rule: true },
    { l: "Thank you for your purchase!", center: true },
  );
  return L;
}

// Word-wrap the left text so it never overlaps the right column.
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(" ")) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && ctx.measureText(next).width > max) { out.push(cur); cur = w; } else cur = next;
  }
  out.push(cur);
  return out;
}

function renderCanvas(lines: Line[]): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  const ctx = c.getContext("2d")!;
  const setFont = (l: Line) => (ctx.font = `${l.bold ? "bold " : ""}${l.size ?? 26}px ${FONT}`);

  // pass 1: wrap + measure height
  const rows: { line: Line; text: string }[] = [];
  let h = PAD;
  for (const line of lines) {
    if (line.rule) { rows.push({ line, text: "" }); h += 16; continue; }
    setFont(line);
    const rw = line.r ? ctx.measureText(line.r).width + 12 : 0;
    wrap(ctx, line.l ?? "", W - 2 * PAD - rw).forEach((t, n) => {
      rows.push({ line: n ? { ...line, r: undefined } : line, text: t }); // right column on first row only
      h += (line.size ?? 26) * 1.35;
    });
  }
  c.height = Math.ceil(h + PAD);

  // pass 2: draw (resizing the canvas reset the context)
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, c.height);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "top";
  let y = PAD;
  for (const { line, text } of rows) {
    if (line.rule) {
      ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(PAD, y + 8); ctx.lineTo(W - PAD, y + 8); ctx.stroke();
      y += 16;
      continue;
    }
    setFont(line);
    if (line.center) { ctx.textAlign = "center"; ctx.fillText(text, W / 2, y); }
    else { ctx.textAlign = "left"; ctx.fillText(text, PAD, y); }
    if (line.r) { ctx.textAlign = "right"; ctx.fillText(line.r, W - PAD, y); }
    y += (line.size ?? 26) * 1.35;
  }
  return c;
}

// ESC/POS: init + raster bands (GS v 0) + feed + partial cut
function toEscPos(c: HTMLCanvasElement): Uint8Array {
  const px = c.getContext("2d")!.getImageData(0, 0, W, c.height).data;
  const rowBytes = W / 8;
  const BAND = 128; // some printers reject one huge raster command
  const out: number[] = [0x1b, 0x40];
  for (let y0 = 0; y0 < c.height; y0 += BAND) {
    const h = Math.min(BAND, c.height - y0);
    out.push(0x1d, 0x76, 0x30, 0, rowBytes & 255, rowBytes >> 8, h & 255, h >> 8);
    for (let y = y0; y < y0 + h; y++)
      for (let b = 0; b < rowBytes; b++) {
        let v = 0;
        for (let k = 0; k < 8; k++) {
          const i = (y * W + b * 8 + k) * 4;
          if (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 < 160) v |= 0x80 >> k;
        }
        out.push(v);
      }
  }
  out.push(0x1b, 0x64, 4, 0x1d, 0x56, 1);
  return Uint8Array.from(out);
}

export const buildReceiptBytes = (inv: ApiInvoice, shop: ApiShop) => toEscPos(renderCanvas(buildLines(inv, shop)));

// Sync on purpose: Chrome only follows app links fired directly from the tap.
export function printViaRawBT(inv: ApiInvoice, shop: ApiShop) {
  const bytes = buildReceiptBytes(inv, shop);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  window.location.href = `intent:base64,${btoa(bin)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
}
