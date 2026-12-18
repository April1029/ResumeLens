// Export a resume as PDF (the browser's print dialog, "Save as PDF") or as a Word file (.docx).
import type { ResumeDoc } from '../types';

const fileName = (name: string, ext: string) => `${name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-') || 'resume'}.${ext}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The resume as a standalone print page, laid out like the on-screen paper (Letter, 0.5in margins, serif). */
export function resumeHtml(doc: ResumeDoc, title: string): string {
  const sections = doc.sections
    .map(
      (s) => `<section><h2>${esc(s.title)}</h2>${s.entries
        .map(
          (e) => `<div class="entry">${e.title ? `<div class="head"><strong>${esc(e.title)}</strong><em>${esc(e.meta ?? '')}</em></div>` : ''}${
            e.bullets.length ? `<ul>${e.bullets.map((b) => `<li>${esc(b.text)}</li>`).join('')}</ul>` : ''
          }</div>`,
        )
        .join('')}</section>`,
    )
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: letter; margin: 0.5in; }
* { box-sizing: border-box; }
body { margin: 0; font: 11pt/1.3 Georgia, 'Times New Roman', serif; color: #1a1a1a; }
header { text-align: center; margin-bottom: 10pt; }
h1 { font-size: 18pt; margin: 0; }
.contact { font-size: 9.5pt; color: #555; margin-top: 2pt; }
h2 { font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.12em; border-bottom: 1px solid #999; margin: 10pt 0 4pt; padding-bottom: 2pt; }
.entry { margin-bottom: 6pt; break-inside: avoid; }
.head { display: flex; justify-content: space-between; gap: 12pt; }
.head em { font-size: 9.5pt; color: #555; white-space: nowrap; }
ul { margin: 1pt 0 0; padding-left: 14pt; }
li { margin: 0; }
</style></head><body><header><h1>${esc(doc.name)}</h1>${doc.contact ? `<div class="contact">${esc(doc.contact)}</div>` : ''}</header>${sections}</body></html>`;
}

/** Opens the print dialog for the resume; the user picks "Save as PDF". */
export function exportPdf(doc: ResumeDoc, name: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const w = frame.contentWindow!;
  w.document.open();
  // The print page's title becomes the suggested PDF file name.
  w.document.write(resumeHtml(doc, fileName(name, 'pdf').replace(/\.pdf$/, '')));
  w.document.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  w.addEventListener('afterprint', done);
  setTimeout(() => {
    w.focus();
    w.print();
    // Some browsers don't fire afterprint for an iframe.
    setTimeout(done, 60_000);
  }, 100);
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
  const blob = await Packer.toBlob(file);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(name, 'docx');
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
