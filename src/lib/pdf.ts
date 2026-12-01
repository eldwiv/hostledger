/**
 * Minimal PDF 1.4 writer: text in the standard Helvetica fonts, lines and filled rectangles,
 * multiple A4 pages. No embedded fonts, so text is limited to the WinAnsi (Latin-1) range;
 * other characters are replaced. Enough for clean invoices and receipts without a dependency.
 */

export const A4 = { width: 595.28, height: 841.89 };
export type Font = 'regular' | 'bold';

// Advance widths (1/1000 em) for ASCII 32..126 of the standard 14 fonts Helvetica and Helvetica-Bold.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584,
  584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667,
  611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500,
  722, 500, 500, 500, 334, 260, 334, 584,
];
const HELV_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584,
  584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667,
  611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556,
  778, 556, 556, 500, 389, 280, 389, 584,
];

const REPLACE: Record<string, string> = {
  '–': '-',
  '—': '-',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '…': '...',
  ' ': ' ',
  '−': '-',
};

/** Maps text into single-byte WinAnsi-safe characters. */
export function toPdfText(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFC')) {
    const r = REPLACE[ch];
    if (r) out += r;
    else {
      const c = ch.codePointAt(0)!;
      out += (c >= 32 && c <= 126) || (c >= 160 && c <= 255) ? ch : '?';
    }
  }
  return out;
}

export function textWidth(s: string, size: number, font: Font = 'regular'): number {
  const table = font === 'bold' ? HELV_BOLD : HELV;
  let w = 0;
  for (const ch of toPdfText(s)) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? table[c - 32] : 556;
  }
  return (w * size) / 1000;
}

/** Splits text into lines that fit `maxWidth`. Long words are broken. */
export function wrapText(s: string, size: number, maxWidth: number, font: Font = 'regular'): string[] {
  const lines: string[] = [];
  for (const para of s.split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, font) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      let w = word;
      while (textWidth(w, size, font) > maxWidth && w.length > 1) {
        let cut = w.length - 1;
        while (cut > 1 && textWidth(w.slice(0, cut), size, font) > maxWidth) cut--;
        lines.push(w.slice(0, cut));
        w = w.slice(cut);
      }
      line = w;
    }
    lines.push(line);
  }
  return lines;
}

const esc = (s: string) => toPdfText(s).replace(/[\\()]/g, (m) => `\\${m}`);
const num = (n: number) => (Math.round(n * 100) / 100).toString();

export class PdfDoc {
  private pages: string[][] = [];
  private cur: string[] = [];
  constructor(private meta: { title: string }) {
    this.addPage();
  }
  addPage() {
    this.cur = [];
    this.pages.push(this.cur);
  }
  get pageCount() {
    return this.pages.length;
  }
  /** y is measured from the top of the page. */
  text(x: number, y: number, s: string, opts: { size?: number; font?: Font; align?: 'left' | 'right'; gray?: number } = {}) {
    const size = opts.size ?? 10;
    const font = opts.font ?? 'regular';
    const w = opts.align === 'right' ? textWidth(s, size, font) : 0;
    const g = opts.gray ?? 0;
    this.cur.push(`BT /${font === 'bold' ? 'F2' : 'F1'} ${num(size)} Tf ${num(g)} g ${num(x - w)} ${num(A4.height - y)} Td (${esc(s)}) Tj ET`);
  }
  line(x1: number, y1: number, x2: number, y2: number, width = 0.5, gray = 0.75) {
    this.cur.push(`${num(gray)} G ${num(width)} w ${num(x1)} ${num(A4.height - y1)} m ${num(x2)} ${num(A4.height - y2)} l S`);
  }
  rect(x: number, y: number, w: number, h: number, gray = 0.94) {
    this.cur.push(`${num(gray)} g ${num(x)} ${num(A4.height - y - h)} ${num(w)} ${num(h)} re f`);
  }
  /** Serialises to PDF bytes. Offsets are byte-exact because every character is a single byte. */
  toBytes(): Uint8Array {
    const objs: string[] = [];
    const add = (body: string) => objs.push(body) && objs.length;
    const catalog = add('');
    const pagesId = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const pageIds: number[] = [];
    for (const ops of this.pages) {
      const content = ops.join('\n');
      const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      pageIds.push(
        add(
          `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`,
        ),
      );
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    const info = add(`<< /Title (${esc(this.meta.title)}) /Producer (Hostledger) >>`);
    let out = '%PDF-1.4\n%âãÏÓ\n';
    const offsets: number[] = [];
    objs.forEach((body, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }
}
