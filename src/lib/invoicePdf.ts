import { formatDate } from './dates';
import { amountPaid, balanceDue, invoiceTotal, paymentMethodLabel } from './invoices';
import { formatMinor, lineTotal } from './money';
import { A4, PdfDoc, wrapText } from './pdf';
import type { Invoice, InvoicePayment } from './types';

const M = 50; // page margin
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

/** Invoice PDF. Void invoices carry a VOID mark and the reason. */
export function renderInvoicePdf(inv: Invoice): Uint8Array {
  const doc = new PdfDoc({ title: `Invoice ${inv.number ?? 'draft'}` });
  const cur = inv.currency;
  const fmt = (m: number) => formatMinor(m, cur);
  const top = header(doc, inv, inv.status === 'draft' ? 'DRAFT' : 'INVOICE');
  const metaEnd = metaBlock(
    doc,
    [
      ['Invoice number', inv.number ?? 'Not issued'],
      ['Issue date', formatDate(inv.issueDate)],
      ['Due date', formatDate(inv.dueDate)],
      ['Balance due', fmt(balanceDue(inv))],
    ],
    top + 20,
  );
  let y = Math.max(customerBlock(doc, 'BILL TO', inv, top + 20), metaEnd) + 18;
  if (inv.status === 'void') {
    doc.text(M, y, `VOID: ${inv.voidReason ?? ''}`, { size: 12, font: 'bold' });
    y += 20;
  }

  const cols = { qty: 360, unit: 450, amount: RIGHT };
  const tableHead = (yy: number) => {
    doc.rect(M, yy - 12, RIGHT - M, 18);
    doc.text(M + 6, yy, 'DESCRIPTION', { size: 8, font: 'bold' });
    doc.text(cols.qty, yy, 'QTY', { size: 8, font: 'bold', align: 'right' });
    doc.text(cols.unit, yy, 'UNIT PRICE', { size: 8, font: 'bold', align: 'right' });
    doc.text(cols.amount - 6, yy, 'AMOUNT', { size: 8, font: 'bold', align: 'right' });
    return yy + 22;
  };
  const pageFooter = () => footer(doc, `Invoice ${inv.number ?? '(draft)'} · ${inv.customer.name}`);
  y = tableHead(y);
  for (const l of inv.lines) {
    const desc = wrapText(l.description, 10, 270);
    const h = desc.length * 13 + 6;
    if (y + h > BOTTOM) {
      pageFooter();
      doc.addPage();
      y = tableHead(70);
    }
    desc.forEach((d, i) => doc.text(M + 6, y + i * 13, d, { size: 10 }));
    doc.text(cols.qty, y, String(l.quantity), { size: 10, align: 'right' });
    doc.text(cols.unit, y, fmt(l.unitPrice), { size: 10, align: 'right' });
    doc.text(cols.amount - 6, y, fmt(lineTotal(l.quantity, l.unitPrice)), { size: 10, align: 'right' });
    y += h;
    doc.line(M, y - 9, RIGHT, y - 9);
  }

  const totals: [string, string, boolean][] = [['Total', fmt(invoiceTotal(inv)), false]];
  if (amountPaid(inv) > 0) totals.push(['Paid', `-${fmt(amountPaid(inv))}`, false]);
  totals.push(['Balance due', fmt(balanceDue(inv)), true]);
  if (y + totals.length * 18 + 10 > BOTTOM) {
    pageFooter();
    doc.addPage();
    y = 70;
  }
  y += 8;
  for (const [k, v, strong] of totals) {
    doc.text(cols.unit, y, k, { size: strong ? 11 : 10, font: strong ? 'bold' : 'regular', align: 'right' });
    doc.text(cols.amount - 6, y, v, { size: strong ? 11 : 10, font: strong ? 'bold' : 'regular', align: 'right' });
    y += 18;
  }

  for (const [label, body] of [
    ['HOW TO PAY', inv.paymentInstructions],
    ['NOTES', inv.notes],
  ] as const) {
    if (!body.trim()) continue;
    const lines = wrapText(body, 9.5, RIGHT - M);
    if (y + 30 + lines.length * 12 > BOTTOM) {
      pageFooter();
      doc.addPage();
      y = 70;
    }
    y += 16;
    doc.text(M, y, label, { size: 8, font: 'bold', gray: 0.35 });
    y += 14;
    for (const l of lines) {
      doc.text(M, y, l, { size: 9.5 });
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
