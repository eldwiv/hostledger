import { describe, expect, it } from 'vitest';
import { renderInvoicePdf, renderReceiptPdf, balanceAfter } from './invoicePdf';
import { PdfDoc, textWidth, toPdfText, wrapText } from './pdf';
import { emptyDb, type Invoice } from './types';
import { newDraft } from './invoices';

const str = (b: Uint8Array) => String.fromCharCode(...b);

describe('pdf writer', () => {
  it('writes a structurally valid PDF with correct xref offsets', () => {
    const d = new PdfDoc({ title: 'T (1)' });
    d.text(50, 50, 'Hello (world) \\ é – “x”');
    d.addPage();
    d.text(50, 50, 'Page 2');
    const s = str(d.toBytes());
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(s.slice(o).startsWith(`${i + 1} 0 obj\n`)).toBe(true));
    expect(s).toContain('/Count 2');
    expect(s).toContain('(Hello \\(world\\) \\\\ é - "x") Tj');
  });
  it('maps unsupported characters and measures text', () => {
    expect(toPdfText('M-Pesa ✓ 日本')).toBe('M-Pesa ? ??');
    expect(textWidth('0000', 10)).toBeCloseTo(22.24);
    expect(wrapText('aaa bbb ccc', 10, textWidth('aaa bbb', 10))).toEqual(['aaa bbb', 'ccc']);
    expect(wrapText('x'.repeat(50), 10, 50).length).toBeGreaterThan(1);
  });
});

describe('invoice and receipt PDFs', () => {
  const base = newDraft(emptyDb(), 'i', '2026-12-01', 'now', 'l');
  const inv: Invoice = {
    ...base,
    status: 'issued',
    number: 'INV-0007',
    issuer: { name: 'Test Homes', details: 'Nairobi' },
    customer: { name: 'Jane', email: 'j@example.test', phone: '', address: '' },
    lines: Array.from({ length: 60 }, (_, i) => ({ id: `l${i}`, description: `Item ${i}`, quantity: 1, unitPrice: 1000 })),
    payments: [
      { id: 'p1', receiptNumber: 'RCT-0001', date: '2026-12-01', amount: 20000, method: 'mpesa', reference: 'ABC', note: '', recordedAt: '' },
      { id: 'p2', receiptNumber: 'RCT-0002', date: '2026-12-01', amount: 10000, method: 'cash', reference: '', note: '', recordedAt: '' },
    ],
  };
  it('paginates long invoices', () => {
    const s = str(renderInvoicePdf(inv));
    expect(Number(/\/Count (\d+)/.exec(s)![1])).toBeGreaterThan(1);
    expect(s).toContain('(INV-0007) Tj');
  });
  it('computes balance after each payment for receipts', () => {
    expect(balanceAfter(inv, 'p1')).toBe(40000);
    expect(balanceAfter(inv, 'p2')).toBe(30000);
    expect(str(renderReceiptPdf(inv, inv.payments[0]))).toContain('(RCT-0001) Tj');
  });
  it('draws the reference layout: banner, booking card, schedule and coloured boxes', () => {
    const one: Invoice = { ...inv, lines: [{ id: 'a', description: 'Accommodation charges', quantity: 18, unitPrice: 700000 }], payments: [] };
    const s = str(
      renderInvoicePdf(one, {
        property: { id: 'p', name: 'House B15-11', location: 'Kilimani', listedSince: null, source: 'manual' },
        booking: { id: 'b', propertyId: 'p', guestName: 'Jane', checkIn: '2027-03-07', checkOut: '2027-03-25', amount: 0, channel: 'direct', status: 'confirmed', payoutReceived: false, cleanerId: null, notes: '', source: 'manual' },
        today: '2026-12-01',
      }),
    );
    expect(s).toContain('(PAYMENT DUE, NOT YET RECEIVED) Tj');
    expect(s).toContain('(STAY \\(18 NIGHTS\\)) Tj');
    expect(s).toContain('(PAYMENT SCHEDULE) Tj');
    expect(s).toContain('(Balance due) Tj');
    expect(s).toMatch(/ rg /);
    expect(s).toMatch(/ c /);
  });
});
