// Export a resume as a PDF or a Word file (.docx), built in the browser and downloaded.
import type { ResumeDoc } from '../types';

const fileName = (name: string, ext: string) => `${name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-') || 'resume'}.${ext}`;

function download(blob: Blob, file: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Builds a real PDF (selectable text, US Letter, 0.5in margins, Times) in the browser and downloads it.
 * Laid out like the on-screen paper. The library loads only when first used.
 */
export async function exportPdf(doc: ResumeDoc, name: string) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(name);
  pdf.setCreator('ResumeLens');
  const [regular, bold, italic] = await Promise.all([
    pdf.embedFont(StandardFonts.TimesRoman),
    pdf.embedFont(StandardFonts.TimesRomanBold),
    pdf.embedFont(StandardFonts.TimesRomanItalic),
  ]);
  // Standard fonts only cover WinAnsi: swap or drop anything else so one odd character can't break the export.
  const supported = new Set(regular.getCharacterSet());
  const clean = (t: string) =>
    [...t.replace(/[\u2010-\u2012]/g, '-').replace(/\u00a0/g, ' ')].filter((c) => supported.has(c.codePointAt(0)!) || c === '\n').join('');

  const W = 612, H = 792, M = 36, INK = rgb(0.1, 0.1, 0.1), GREY = rgb(0.33, 0.33, 0.33);
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const need = (h: number) => {
    if (y - h < M) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };
  const wrap = (text: string, font: typeof regular, size: number, width: number) => {
    const lines: string[] = [];
    let line = '';
    for (const word of clean(text).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    return lines;
  };
  const centered = (text: string, font: typeof regular, size: number, color = INK) => {
    for (const l of wrap(text, font, size, W - 2 * M)) {
      need(size * 1.25);
      y -= size;
      page.drawText(l, { x: (W - font.widthOfTextAtSize(l, size)) / 2, y, size, font, color });
      y -= size * 0.25;
    }
  };

  centered(doc.name, bold, 18);
  if (doc.contact) {
    y -= 2;
    centered(doc.contact, regular, 9.5, GREY);
  }
  y -= 6;
  for (const s of doc.sections) {
    need(34);
    y -= 17;
    page.drawText(clean(s.title.toUpperCase()), { x: M, y, size: 9.5, font: bold, color: INK });
    y -= 3.5;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rgb(0.6, 0.6, 0.6) });
    y -= 4;
    for (const e of s.entries) {
      if (e.title) {
        const meta = clean(e.meta ?? '');
        const metaW = meta ? italic.widthOfTextAtSize(meta, 9.5) : 0;
        const titleLines = wrap(e.title, bold, 11, W - 2 * M - metaW - 12);
        need(14 * titleLines.length + 14);
        y -= 13;
        titleLines.forEach((l, i) => {
          if (i) y -= 13;
          page.drawText(l, { x: M, y, size: 11, font: bold, color: INK });
        });
        if (meta) page.drawText(meta, { x: W - M - metaW, y: y + (titleLines.length - 1) * 13, size: 9.5, font: italic, color: GREY });
      }
      for (const b of e.bullets) {
        const lines = wrap(b.text, regular, 11, W - 2 * M - 12);
        lines.forEach((l, i) => {
          need(14);
          y -= 13.5;
          if (i === 0) page.drawText('•', { x: M + 2, y, size: 11, font: regular, color: INK });
          page.drawText(l, { x: M + 12, y, size: 11, font: regular, color: INK });
        });
      }
      y -= 4;
    }
  }
  const bytes = await pdf.save();
  download(new Blob([bytes as BlobPart], { type: 'application/pdf' }), fileName(name, 'pdf'));
}

/** Builds a Word file in the browser and downloads it. The library loads only when first used. */
export async function exportDocx(doc: ResumeDoc, name: string) {
  const { AlignmentType, BorderStyle, Document, LevelFormat, Packer, Paragraph, TabStopType, TextRun } = await import('docx');
  const font = 'Georgia';
  const RIGHT = 10800; // 7.5in of text width in twips
  const children: InstanceType<typeof Paragraph>[] = [
    new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: doc.name, bold: true, size: 36, font })] }),
  ];
  if (doc.contact) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, children: [new TextRun({ text: doc.contact, size: 19, color: '555555', font })] }));
  for (const s of doc.sections) {
    children.push(
      new Paragraph({
        spacing: { before: 200, after: 80 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '999999', space: 1 } },
        children: [new TextRun({ text: s.title.toUpperCase(), bold: true, size: 19, characterSpacing: 30, font })],
      }),
    );
    for (const e of s.entries) {
      if (e.title)
        children.push(
          new Paragraph({
            spacing: { before: 80 },
            tabStops: [{ type: TabStopType.RIGHT, position: RIGHT }],
            keepNext: true,
            children: [new TextRun({ text: e.title, bold: true, size: 22, font }), ...(e.meta ? [new TextRun({ text: `\t${e.meta}`, italics: true, size: 19, color: '555555', font })] : [])],
          }),
        );
      for (const b of e.bullets) children.push(new Paragraph({ numbering: { reference: 'bullets', level: 0 }, children: [new TextRun({ text: b.text, size: 22, font })] }));
    }
  }
  const file = new Document({
    creator: 'ResumeLens',
    title: name,
    numbering: {
      config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 280, hanging: 200 } } } }] }],
    },
    sections: [{ properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } }, children }],
  });
  download(await Packer.toBlob(file), fileName(name, 'docx'));
}
