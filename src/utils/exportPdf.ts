export interface PdfJpegPageInput {
  widthPt: number;
  heightPt: number;
  widthPx: number;
  heightPx: number;
  jpegBytes: Uint8Array;
}

export interface PdfReportOptions {
  title: string;
  subtitle?: string;
  summaryLines?: string[];
  headers: string[];
  rows: (string | number)[][];
}

/**
 * Pure, dependency-free PDF 1.4 binary builder with exact byte-offset xref table.
 * Embeds DCTDecode (JPEG) pages directly so Arabic RTL shaping stays lossless.
 */
export function buildPdfFromJpegPages(pages: PdfJpegPageInput[]): Uint8Array {
  if (pages.length === 0) {
    throw new Error('Cannot build an empty PDF');
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    totalBytes += b.length;
  };
  const pushText = (s: string) => {
    pushBytes(encoder.encode(s));
  };

  pushText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const totalObjects = 2 + pages.length * 3;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);

  const startObj = (id: number) => {
    offsets[id] = totalBytes;
    pushText(`${id} 0 obj\n`);
  };
  const endObj = () => pushText('\nendobj\n');

  // 1: Catalog
  startObj(1);
  pushText('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  // 2: Pages root
  const pageRefs = pages.map((_, idx) => `${3 + idx * 3} 0 R`).join(' ');
  startObj(2);
  pushText(`<< /Type /Pages /Kids [ ${pageRefs} ] /Count ${pages.length} >>`);
  endObj();

  pages.forEach((page, idx) => {
    const pageId = 3 + idx * 3;
    const imgId = pageId + 1;
    const contentId = pageId + 2;

    startObj(pageId);
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.widthPt.toFixed(2)} ${page.heightPt.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    endObj();

    startObj(imgId);
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${page.widthPx} /Height ${page.heightPx} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(page.jpegBytes);
    pushText('\nendstream');
    endObj();

    const contentStream = `q\n${page.widthPt.toFixed(2)} 0 0 ${page.heightPt.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = encoder.encode(contentStream);
    startObj(contentId);
    pushText(`<< /Length ${contentBytes.length} >>\nstream\n`);
    pushBytes(contentBytes);
    pushText('endstream');
    endObj();
  });

  const xrefStart = totalBytes;
  pushText(`xref\n0 ${totalObjects + 1}\n`);
  pushText('0000000000 65535 f \n');
  for (let i = 1; i <= totalObjects; i += 1) {
    pushText(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushText(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(totalBytes);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const b64 = dataUrl.split(',')[1] ?? '';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * Renders an RTL Arabic tabular report onto crisp A4 canvases and packs them into a binary PDF.
 */
export function renderRtlReportPagesToJpeg(options: PdfReportOptions): PdfJpegPageInput[] {
  const widthPx = 1240;
  const heightPx = 1754;
  const widthPt = 595.28;
  const heightPt = 841.89;
  const margin = 64;
  const rowHeight = 42;
  const rowsPerFirstPage = 24;
  const rowsPerNextPage = 31;

  const chunks: (string | number)[][][] = [];
  const rows = options.rows.length > 0 ? options.rows : [['—']];
  chunks.push(rows.slice(0, rowsPerFirstPage));
  for (let i = rowsPerFirstPage; i < rows.length; i += rowsPerNextPage) {
    chunks.push(rows.slice(i, i + rowsPerNextPage));
  }

  const pages: PdfJpegPageInput[] = [];
  chunks.forEach((pageRows, pageIndex) => {
    const canvas = document.createElement('canvas');
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    // Page background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, widthPx, heightPx);

    // Header band
    ctx.fillStyle = '#0F766E';
    ctx.fillRect(0, 0, widthPx, 18);

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';

    let y = 78;
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 30px "IBM Plex Sans Arabic", "Cairo", sans-serif';
    ctx.fillText(options.title, widthPx - margin, y);

    y += 34;
    if (options.subtitle) {
      ctx.fillStyle = '#475569';
      ctx.font = '18px "IBM Plex Sans Arabic", "Cairo", sans-serif';
      ctx.fillText(options.subtitle, widthPx - margin, y);
      y += 28;
    }

    if (pageIndex === 0 && options.summaryLines && options.summaryLines.length > 0) {
      y += 6;
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.5;
      const boxH = options.summaryLines.length * 28 + 20;
      ctx.fillRect(margin, y, widthPx - margin * 2, boxH);
      ctx.strokeRect(margin, y, widthPx - margin * 2, boxH);
      ctx.fillStyle = '#1E293B';
      ctx.font = '16px "IBM Plex Sans Arabic", "Cairo", sans-serif';
      options.summaryLines.forEach((line, idx) => {
        ctx.fillText(line, widthPx - margin - 18, y + 30 + idx * 28);
      });
      y += boxH + 24;
    } else {
      y += 18;
    }

    // Table header
    const tableW = widthPx - margin * 2;
    const colCount = Math.max(1, options.headers.length);
    const colW = tableW / colCount;

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(margin, y, tableW, rowHeight);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 16px "IBM Plex Sans Arabic", "Cairo", sans-serif';
    options.headers.forEach((h, cIdx) => {
      const cellRight = widthPx - margin - cIdx * colW - 10;
      ctx.fillText(String(h).slice(0, 26), cellRight, y + 27);
    });
    y += rowHeight;

    // Table rows (RTL columns right-to-left)
    ctx.font = '15px "IBM Plex Sans Arabic", "Cairo", sans-serif';
    pageRows.forEach((r, rIdx) => {
      ctx.fillStyle = rIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      ctx.fillRect(margin, y, tableW, rowHeight);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(margin, y + rowHeight);
      ctx.lineTo(widthPx - margin, y + rowHeight);
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      for (let cIdx = 0; cIdx < colCount; cIdx += 1) {
        const val = r[cIdx] !== undefined ? String(r[cIdx]) : '';
        const cellRight = widthPx - margin - cIdx * colW - 10;
        ctx.fillText(val.slice(0, 28), cellRight, y + 27);
      }
      y += rowHeight;
    });

    // Footer
    ctx.fillStyle = '#64748B';
    ctx.font = '14px "IBM Plex Sans Arabic", "Cairo", sans-serif';
    ctx.fillText(
      `مِدار OMS · صفحة ${pageIndex + 1} من ${chunks.length} · ${new Date().toISOString().slice(0, 10)}`,
      widthPx - margin,
      heightPx - 36
    );

    const jpegBytes = dataUrlToUint8Array(canvas.toDataURL('image/jpeg', 0.9));
    pages.push({ widthPt, heightPt, widthPx, heightPx, jpegBytes });
  });

  return pages;
}

export function downloadPdfReport(filename: string, options: PdfReportOptions): void {
  const pages = renderRtlReportPagesToJpeg(options);
  const bytes = buildPdfFromJpegPages(pages);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
