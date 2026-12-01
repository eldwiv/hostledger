/** Saves bytes as a file via a temporary object URL. */
export function downloadBytes(bytes: Uint8Array, filename: string, type = 'application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** True when the browser can share a PDF file (mostly mobile). */
export function canSharePdf(): boolean {
  try {
    const f = new File([new Uint8Array([37])], 'x.pdf', { type: 'application/pdf' });
    return typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files: [f] });
  } catch {
    return false;
  }
}

export async function sharePdf(bytes: Uint8Array, filename: string, title: string, text: string): Promise<boolean> {
  try {
    await navigator.share({ files: [new File([bytes as BlobPart], filename, { type: 'application/pdf' })], title, text });
    return true;
  } catch {
    return false;
  }
}
