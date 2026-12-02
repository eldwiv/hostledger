import { formatDate } from './dates';
import { amountPaid, balanceDue, displayStatus, invoiceTotal, paymentMethodLabel, STATUS_LABEL } from './invoices';
import { bannerContent, PILL_TONE } from './invoiceView';
import { bookingNights } from './metrics';
import { formatMinor, formatMinorPlain, lineTotal } from './money';
import { A4, hex, PdfDoc, textWidth, wrapText } from './pdf';
import type { Booking, Invoice, InvoicePayment, Property } from './types';

const M = 44; // page margin
const RIGHT = A4.width - M;
const BOTTOM = A4.height - 70;

function header(doc: PdfDoc, inv: Invoice, title: string): number {
  const issuer = inv.issuer ?? { name: '', details: '' };
  doc.text(M, 62, issuer.name || ' ', { size: 16, font: 'bold' });
  doc.text(RIGHT, 62, title, { size: 20, font: 'bold', align: 'right' });
  let y = 80;
  for (const l of wrapText(issuer.details, 9, 260)) {
    doc.text(M, y, l, { size: 9, gray: 0.3 });
    y += 12;
  }
  return Math.max(y, 96);
}

function footer(doc: PdfDoc, text: string) {
  doc.line(M, A4.height - 45, RIGHT, A4.height - 45);
  doc.text(M, A4.height - 32, text, { size: 8, gray: 0.4 });
}

function metaBlock(doc: PdfDoc, rows: [string, string][], y: number): number {
  for (const [k, v] of rows) {
    doc.text(RIGHT - 120, y, k, { size: 9, gray: 0.35, align: 'right' });
    doc.text(RIGHT, y, v, { size: 9, font: 'bold', align: 'right' });
    y += 14;
  }
  return y;
}

function customerBlock(doc: PdfDoc, label: string, inv: Invoice, y: number): number {
  doc.text(M, y, label, { size: 8, font: 'bold', gray: 0.35 });
  y += 14;
  doc.text(M, y, inv.customer.name, { size: 11, font: 'bold' });
  y += 14;
  for (const part of [inv.customer.address, inv.customer.email, inv.customer.phone].filter((x) => x.trim())) {
    for (const l of wrapText(part, 9, 260)) {
      doc.text(M, y, l, { size: 9 });
      y += 12;
    }
  }
  return y;
}

/** Invoice palette, matching the on-screen invoice (light theme). */
const C = {
  navy: hex('#1f2b45'),
  gold: hex('#94700f'),
  goldLine: hex('#b8891f'),
  rust: hex('#b3461e'),
  cream: hex('#fbf4e3'),
  border: hex('#dde1e7'),
  muted: hex('#525a66'),
  surface2: hex('#f0f2f5'),
  good: hex('#0f6b3a'),
  goodBg: hex('#e3f4ea'),
  white: hex('#ffffff'),
} as const;

const PILL_FILL = { muted: C.muted, gold: C.gold, rust: C.rust, good: C.good } as const;

/** Linked booking and property, if any. Shown in the Booking card when present. */
export interface InvoicePdfContext {
  property?: Property;
  booking?: Booking;
  /** Today's date, for unpaid vs overdue wording. Defaults to the issue date. */
  today?: string;
}

/**
 * Invoice PDF in the same layout as the on-screen invoice: status banner, Guest and Booking cards,
 * line items, payment schedule and totals with a balance-due callout. Void invoices say so in the banner.
 */
export function renderInvoicePdf(inv: Invoice, ctx: InvoicePdfContext = {}): Uint8Array {
  const doc = new PdfDoc({ title: `Invoice ${inv.number ?? 'draft'}` });
  const cur = inv.currency;
  const money = (m: number) => formatMinor(m, cur);
  const plain = (m: number) => formatMinorPlain(m, cur);
  const today = ctx.today ?? inv.issueDate;
  const status = displayStatus(inv, today);
  const total = invoiceTotal(inv);
  const paid = amountPaid(inv);
  const balance = balanceDue(inv);
  const W = RIGHT - M;
  const pageFooter = () => footer(doc, `Invoice ${inv.number ?? '(draft)'} · ${inv.customer.name}`);
  const ensure = (y: number, h: number, restartAt = 60): number => {
    if (y + h <= BOTTOM) return y;
    pageFooter();
    doc.addPage();
    return restartAt;
  };

  // Header: issuer on the left, invoice meta on the right.
  const issuer = inv.issuer ?? { name: '', details: '' };
  doc.text(M, 60, issuer.name || ' ', { size: 16, font: 'bold', color: C.navy });
  let hy = 76;
  for (const l of wrapText(issuer.details, 9, 260)) {
    doc.text(M, hy, l, { size: 9, color: C.muted });
    hy += 12;
  }
  let my = 58;
  for (const [k, v] of [
    [inv.status === 'draft' ? 'Draft invoice' : 'Invoice', inv.number ?? 'Not issued yet'],
    ['Issue date', formatDate(inv.issueDate)],
    ['Due date', formatDate(inv.dueDate)],
  ] as const) {
    doc.text(RIGHT - 95, my, k, { size: 9, color: C.muted, align: 'right' });
    doc.text(RIGHT, my, v, { size: 10, font: 'bold', color: C.navy, align: 'right' });
    my += 16;
  }
  let y = Math.max(hy, my) + 14;

  // Status banner.
  const b = bannerContent(inv, today, money);
  const tone =
    status === 'paid'
      ? { bg: C.goodBg, ink: C.good, ring: C.good, ringFill: true }
      : status === 'draft' || status === 'void'
        ? { bg: C.surface2, ink: C.navy, ring: C.goldLine, ringFill: false }
        : { bg: C.cream, ink: C.rust, ring: C.goldLine, ringFill: false };
  const amountText = money(b.amount);
  const amountW = textWidth(amountText, 14, 'bold');
  const textX = M + 40;
  const subLines = b.sub ? wrapText(b.sub, 9, RIGHT - 18 - amountW - 20 - textX) : [];
  const bannerH = Math.max(48, 30 + subLines.length * 12);
  doc.box(M, y, W, bannerH, { fill: tone.bg, radius: 8 });
  doc.circle(M + 22, y + bannerH / 2, 7, { stroke: tone.ring, lineWidth: 2.4, fill: tone.ringFill ? tone.ring : undefined });
  const titleY = y + bannerH / 2 - (subLines.length * 12) / 2 + 3;
  doc.text(textX, titleY, b.title.toUpperCase(), { size: 10, font: 'bold', color: tone.ink });
  subLines.forEach((l, i) => doc.text(textX, titleY + 13 + i * 12, l, { size: 9, color: C.navy }));
  doc.text(RIGHT - 18, y + bannerH / 2 + 5, amountText, { size: 14, font: 'bold', color: tone.ink, align: 'right' });
  y += bannerH + 18;

  // Guest and Booking cards.
  type FieldRow = { label: string; lines: string[] };
  const { property, booking } = ctx;
  const twoCards = Boolean(property || booking);
  const gap = 14;
  const cardW = twoCards ? (W - gap) / 2 : W;
  const valueW = cardW - 28;
  const field = (label: string, value: string): FieldRow => ({ label, lines: value.split(/\r?\n/).flatMap((v) => wrapText(v, 10.5, valueW, 'bold')) });
  const guestRows: FieldRow[] = [field('Name', inv.customer.name || '-')];
  const contact = [inv.customer.email, inv.customer.phone].filter((x) => x.trim());
  if (contact.length) guestRows.push(field('Contact', contact.join('\n')));
  if (inv.customer.address.trim()) guestRows.push(field('Address', inv.customer.address));
  const bookingRows: FieldRow[] = [];
  if (property) bookingRows.push(field('Property', property.name));
  if (property?.location.trim()) bookingRows.push(field('Location', property.location));
  if (booking) {
    const n = bookingNights(booking);
    bookingRows.push(field(`Stay (${n} night${n === 1 ? '' : 's'})`, `${formatDate(booking.checkIn)} to ${formatDate(booking.checkOut)}`));
  }
  const rowsH = (rows: FieldRow[]) => rows.reduce((h, r) => h + 13 + r.lines.length * 13 + 8, 0);
  const cardH = 24 + 14 + Math.max(rowsH(guestRows), twoCards ? rowsH(bookingRows) : 0) + 4;
  y = ensure(y, cardH);
  const drawCard = (x: number, title: string, rows: FieldRow[]) => {
    doc.box(x, y, cardW, cardH, { fill: C.white, stroke: C.border, lineWidth: 0.8, radius: 7 });
    doc.box(x, y, cardW, 24, { fill: C.navy, radius: [7, 7, 0, 0] });
    doc.text(x + 14, y + 15.5, title.toUpperCase(), { size: 8, font: 'bold', color: C.white });
    let fy = y + 24 + 18;
    for (const r of rows) {
      doc.text(x + 14, fy, r.label.toUpperCase(), { size: 7, font: 'bold', color: C.muted });
      fy += 14;
      for (const l of r.lines) {
        doc.text(x + 14, fy, l, { size: 10.5, font: 'bold', color: C.navy });
        fy += 13;
      }
      fy += 8;
    }
  };
  drawCard(M, inv.bookingId ? 'Guest' : 'Bill to', guestRows);
  if (twoCards) drawCard(M + cardW + gap, booking ? 'Booking' : 'Property', bookingRows);
  y += cardH + 20;

  // Line items.
  const cols = { qty: M + 300, unit: M + 405, amount: RIGHT - 14 };
  const tableHead = (yy: number) => {
    doc.box(M, yy, W, 24, { fill: C.gold, radius: 6 });
    const ty = yy + 15.5;
    doc.text(M + 14, ty, 'DESCRIPTION', { size: 7.5, font: 'bold', color: C.white });
    doc.text(cols.qty, ty, 'QTY', { size: 7.5, font: 'bold', color: C.white, align: 'right' });
    doc.text(cols.unit, ty, `UNIT PRICE (${cur})`, { size: 7.5, font: 'bold', color: C.white, align: 'right' });
    doc.text(cols.amount, ty, `AMOUNT (${cur})`, { size: 7.5, font: 'bold', color: C.white, align: 'right' });
    return yy + 24;
  };
  y = ensure(y, 24 + 34);
  y = tableHead(y);
  for (const l of inv.lines) {
    const desc = wrapText(l.description || '-', 11, cols.qty - M - 14 - 50);
    const h = 14 + desc.length * 14 + 6;
    if (y + h > BOTTOM) {
      pageFooter();
      doc.addPage();
      y = tableHead(60);
    }
    const ry = y + 20;
    desc.forEach((d, i) => doc.text(M + 14, ry + i * 14, d, { size: 11, color: C.navy }));
    doc.text(cols.qty, ry, String(l.quantity), { size: 10.5, color: C.navy, align: 'right' });
    doc.text(cols.unit, ry, l.unitPrice >= 0 ? plain(l.unitPrice) : 'Invalid', { size: 10.5, color: C.navy, align: 'right' });
    doc.text(cols.amount, ry, l.unitPrice >= 0 ? plain(lineTotal(l.quantity, l.unitPrice)) : '-', { size: 10.5, color: C.navy, align: 'right' });
    y += h;
    doc.lineRgb(M, y, RIGHT, y, C.border, 0.8);
  }
  y += 22;

  // Payment schedule (left) and totals (right).
  type Step = { title: string; caption: string; done: boolean };
  const steps: Step[] = inv.payments.map((p) => ({
    title: `Payment received ${money(p.amount)}`,
    caption: [formatDate(p.date), paymentMethodLabel(p.method), p.reference, p.receiptNumber].filter((x) => x && x.trim()).join(' · '),
    done: true,
  }));
  if (inv.status === 'void') steps.push({ title: 'Nothing due', caption: 'This invoice is void.', done: false });
  else if (balance > 0)
    steps.push({
      title: `${inv.payments.length ? 'Balance' : 'Amount due'} ${money(balance)}`,
      caption: `${status === 'overdue' ? 'Was due' : 'Due'} ${formatDate(inv.dueDate)}${inv.status === 'draft' ? ', once issued' : ''}`,
      done: false,
    });
  const leftW = W * 0.46;
  const stepLines = steps.map((s) => ({ ...s, t: wrapText(s.title, 10.5, leftW - 22, 'bold'), c: wrapText(s.caption, 8.5, leftW - 22) }));
  const stepH = (s: (typeof stepLines)[number]) => s.t.length * 13 + s.c.length * 11 + 14;
  const scheduleH = 22 + stepLines.reduce((h, s) => h + stepH(s), 0);
  const totalsH = 22 + 30 + 62;
  y = ensure(y, Math.max(scheduleH, totalsH));

  // Schedule.
  doc.text(M, y + 6, 'PAYMENT SCHEDULE', { size: 8, font: 'bold', color: C.navy });
  let sy = y + 26;
  stepLines.forEach((s, i) => {
    const cx = M + 6;
    const cy = sy - 4;
    if (i < stepLines.length - 1) doc.lineRgb(cx, cy + 6, cx, cy + stepH(s), C.goldLine, 1.2);
    doc.circle(cx, cy, 5.5, { stroke: C.goldLine, lineWidth: 2, fill: s.done ? C.goldLine : C.white });
    let ty = sy;
    for (const t of s.t) {
      doc.text(M + 22, ty, t, { size: 10.5, font: 'bold', color: C.navy });
      ty += 13;
    }
    for (const c of s.c) {
      doc.text(M + 22, ty, c, { size: 8.5, color: C.muted });
      ty += 11;
    }
    sy += stepH(s);
  });

  // Totals.
  const tx = M + W * 0.52;
  let ty = y + 6;
  doc.text(tx, ty, 'Total', { size: 11, font: 'bold', color: C.navy });
  doc.text(RIGHT, ty, money(total), { size: 11, font: 'bold', color: C.navy, align: 'right' });
  ty += 12;
  doc.lineRgb(tx, ty, RIGHT, ty, C.border, 0.8);
  ty += 20;
  const owing = balance > 0 && inv.status !== 'void';
  const paidInk = owing ? C.rust : C.navy;
  doc.text(tx, ty, 'Paid so far', { size: 10.5, color: paidInk });
  const paidText = money(paid);
  doc.text(RIGHT, ty, paidText, { size: 10.5, color: paidInk, align: 'right' });
  const pill = STATUS_LABEL[status].toUpperCase();
  const pillW = textWidth(pill, 7, 'bold') + 16;
  const pillX = RIGHT - textWidth(paidText, 10.5) - 10 - pillW;
  doc.box(pillX, ty - 10.5, pillW, 15, { fill: PILL_FILL[PILL_TONE[status]], radius: 7.5 });
  doc.text(pillX + 8, ty, pill, { size: 7, font: 'bold', color: C.white });
  ty += 16;
  const calloutH = 50;
  doc.box(tx, ty, RIGHT - tx, calloutH, { fill: C.cream, stroke: C.goldLine, lineWidth: 1, radius: 8 });
  doc.text(tx + 14, ty + 21, 'Balance due', { size: 11, font: 'bold', color: C.navy });
  doc.text(tx + 14, ty + 35, inv.status === 'void' ? 'Void' : balance > 0 ? `Due ${formatDate(inv.dueDate)}` : 'Nothing left to pay', {
    size: 8.5,
    color: C.muted,
  });
  doc.text(RIGHT - 14, ty + 31, money(balance), { size: 15, font: 'bold', color: owing ? C.rust : C.navy, align: 'right' });
  y += Math.max(scheduleH, totalsH) + 10;

  // How to pay and notes.
  for (const [label, body] of [
    ['HOW TO PAY', inv.paymentInstructions],
    ['NOTES', inv.notes],
  ] as const) {
    if (!body.trim()) continue;
    const lines = wrapText(body, 9.5, W);
    y = ensure(y, 30 + lines.length * 12);
    y += 16;
    doc.text(M, y, label, { size: 8, font: 'bold', color: C.navy });
    y += 14;
    for (const l of lines) {
      doc.text(M, y, l, { size: 9.5, color: C.navy });
      y += 12;
    }
  }
  pageFooter();
  return doc.toBytes();
}

/** Balance left on the invoice right after this payment, following recorded order. */
export function balanceAfter(inv: Invoice, paymentId: string): number {
  let paid = 0;
  for (const p of inv.payments) {
    paid += p.amount;
    if (p.id === paymentId) break;
  }
  return invoiceTotal(inv) - paid;
}

/** Receipt PDF for one payment: proof of payment against an invoice. */
export function renderReceiptPdf(inv: Invoice, p: InvoicePayment): Uint8Array {
  const doc = new PdfDoc({ title: `Receipt ${p.receiptNumber}` });
  const fmt = (m: number) => formatMinor(m, inv.currency);
  const top = header(doc, inv, 'RECEIPT');
  metaBlock(
    doc,
    [
      ['Receipt number', p.receiptNumber],
      ['Payment date', formatDate(p.date)],
      ['For invoice', inv.number ?? ''],
    ],
    top + 20,
  );
  let y = customerBlock(doc, 'RECEIVED FROM', inv, top + 20) + 24;
  doc.rect(M, y - 4, RIGHT - M, 46);
  doc.text(M + 12, y + 14, 'Amount received', { size: 10, gray: 0.3 });
  doc.text(RIGHT - 12, y + 26, fmt(p.amount), { size: 20, font: 'bold', align: 'right' });
  y += 66;
  const rows: [string, string][] = [
    ['Payment method', paymentMethodLabel(p.method)],
    ['Reference', p.reference || '-'],
    ['Invoice total', fmt(invoiceTotal(inv))],
    ['Balance after this payment', fmt(balanceAfter(inv, p.id))],
  ];
  if (p.note) rows.push(['Note', p.note]);
  for (const [k, v] of rows) {
    doc.text(M, y, k, { size: 10, gray: 0.3 });
    const lines = wrapText(v, 10, 280);
    lines.forEach((l, i) => doc.text(RIGHT, y + i * 13, l, { size: 10, font: 'bold', align: 'right' }));
    const h = Math.max(1, lines.length) * 13;
    doc.line(M, y + h - 6, RIGHT, y + h - 6);
    y += h + 9;
  }
  if (inv.status === 'void') doc.text(M, y + 20, `Invoice ${inv.number} has since been voided: ${inv.voidReason ?? ''}`, { size: 10, font: 'bold' });
  footer(doc, `Receipt ${p.receiptNumber} for invoice ${inv.number}`);
  return doc.toBytes();
}
