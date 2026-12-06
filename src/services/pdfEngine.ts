import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import type { AcroFieldDescriptor, PdfEditsState } from '../types/files';

function hexToRgb(hex: string) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(Number.isFinite(r) ? r : 0.1, Number.isFinite(g) ? g : 0.1, Number.isFinite(b) ? b : 0.1);
}

export async function inspectAcroFields(pdfBytes: Uint8Array): Promise<{
  pageCount: number;
  fields: AcroFieldDescriptor[];
}> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const fields: AcroFieldDescriptor[] = [];

  try {
    const form = pdfDoc.getForm();
    const rawFields = form.getFields();

    for (const field of rawFields) {
      const name = field.getName();
      const widgets = field.acroField.getWidgets();

      for (const widget of widgets) {
        const pageRef = widget.P();
        let pageIndex = 0;
        if (pageRef) {
          const foundIdx = pages.findIndex((p) => p.ref === pageRef);
          if (foundIdx >= 0) pageIndex = foundIdx;
        }

        const page = pages[pageIndex] || pages[0];
        if (!page) continue;

        const { width: pageW, height: pageH } = page.getSize();
        const rect = widget.getRectangle();

        const xRatio = Math.max(0, Math.min(1, rect.x / pageW));
        const yRatio = Math.max(0, Math.min(1, (pageH - (rect.y + rect.height)) / pageH));
        const wRatio = Math.max(0.015, Math.min(1, rect.width / pageW));
        const hRatio = Math.max(0.015, Math.min(1, rect.height / pageH));

        if (field instanceof PDFTextField) {
          fields.push({
            name,
            kind: 'text',
            pageIndex,
            xRatio,
            yRatio,
            wRatio,
            hRatio,
            value: field.getText() || '',
          });
        } else if (field instanceof PDFCheckBox) {
          fields.push({
            name,
            kind: 'checkbox',
            pageIndex,
            xRatio,
            yRatio,
            wRatio,
            hRatio,
            value: field.isChecked(),
          });
        } else if (field instanceof PDFDropdown) {
          fields.push({
            name,
            kind: 'dropdown',
            pageIndex,
            xRatio,
            yRatio,
            wRatio,
            hRatio,
            value: field.getSelected()[0] || '',
            options: field.getOptions(),
          });
        } else if (field instanceof PDFRadioGroup) {
          fields.push({
            name,
            kind: 'radio',
            pageIndex,
            xRatio,
            yRatio,
            wRatio,
            hRatio,
            value: field.getSelected() || '',
            options: field.getOptions(),
          });
        }
      }
    }
  } catch {
    // PDF may not contain an AcroForm; gracefully return empty fields
  }

  return { pageCount: pages.length, fields };
}

export async function exportAnnotatedPdf(
  pdfBytes: Uint8Array,
  edits: PdfEditsState,
  flattenForms = false
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // 1. Apply AcroForm values
  try {
    const form = pdfDoc.getForm();
    for (const [fieldName, val] of Object.entries(edits.acroValues)) {
      try {
        const field = form.getField(fieldName);
        if (field instanceof PDFTextField && typeof val === 'string') {
          field.setText(val);
        } else if (field instanceof PDFCheckBox && typeof val === 'boolean') {
          if (val) field.check();
          else field.uncheck();
        } else if (field instanceof PDFDropdown && typeof val === 'string' && val) {
          field.select(val);
        } else if (field instanceof PDFRadioGroup && typeof val === 'string' && val) {
          field.select(val);
        }
      } catch {
        // Ignore individual field mismatch
      }
    }
    if (flattenForms) {
      form.flatten();
    }
  } catch {
    // No form to update
  }

  // 2. Apply freehand strokes & highlights
  for (const stroke of edits.strokes) {
    const page = pages[stroke.pageIndex];
    if (!page || stroke.points.length < 2) continue;
    const { width, height } = page.getSize();
    const color = hexToRgb(stroke.color);
    const thickness = Math.max(1, stroke.width * (width / 600));
    const opacity = stroke.isHighlight ? 0.35 : 0.95;

    for (let i = 1; i < stroke.points.length; i++) {
      const p1 = stroke.points[i - 1];
      const p2 = stroke.points[i];
      page.drawLine({
        start: { x: p1.xRatio * width, y: height - p1.yRatio * height },
        end: { x: p2.xRatio * width, y: height - p2.yRatio * height },
        thickness,
        color,
        opacity,
      });
    }
  }

  // 3. Apply free-form text boxes
  for (const t of edits.texts) {
    const page = pages[t.pageIndex];
    if (!page || !t.text.trim()) continue;
    const { width, height } = page.getSize();
    const lines = t.text.split('\n');
    const fontSize = Math.max(8, t.fontSize);
    const x = t.xRatio * width;
    const baseTopY = height - t.yRatio * height;
    const color = hexToRgb(t.color);

    lines.forEach((line, idx) => {
      page.drawText(line, {
        x,
        y: baseTopY - fontSize - idx * (fontSize * 1.28),
        size: fontSize,
        font: helvetica,
        color,
      });
    });
  }

  // 4. Apply stamps (check, cross, date, approved)
  for (const stamp of edits.stamps) {
    const page = pages[stamp.pageIndex];
    if (!page) continue;
    const { width, height } = page.getSize();
    const x = stamp.xRatio * width;
    const y = height - stamp.yRatio * height;
    const color = hexToRgb(stamp.color);

    if (stamp.kind === 'check') {
      // Draw crisp vector checkmark
      page.drawLine({
        start: { x: x + 2, y: y - 9 },
        end: { x: x + 6, y: y - 14 },
        thickness: 2.2,
        color,
      });
      page.drawLine({
        start: { x: x + 6, y: y - 14 },
        end: { x: x + 15, y: y - 3 },
        thickness: 2.2,
        color,
      });
    } else if (stamp.kind === 'cross') {
      page.drawLine({
        start: { x: x + 2, y: y - 2 },
        end: { x: x + 14, y: y - 14 },
        thickness: 2.2,
        color,
      });
      page.drawLine({
        start: { x: x + 14, y: y - 2 },
        end: { x: x + 2, y: y - 14 },
        thickness: 2.2,
        color,
      });
    } else if (stamp.kind === 'approved') {
      page.drawRectangle({
        x,
        y: y - 26,
        width: 96,
        height: 24,
        borderWidth: 1.6,
        borderColor: color,
      });
      page.drawText(stamp.label, {
        x: x + 8,
        y: y - 18,
        size: 10.5,
        font: helveticaBold,
        color,
      });
    } else {
      page.drawText(stamp.label, {
        x,
        y: y - 13,
        size: 11,
        font: helveticaBold,
        color,
      });
    }
  }

  // 5. Apply placed signatures
  for (const sig of edits.signatures) {
    const page = pages[sig.pageIndex];
    if (!page || !sig.dataUrl) continue;
    const { width, height } = page.getSize();

    const base64 = sig.dataUrl.split(',')[1];
    if (!base64) continue;
    const binaryString = atob(base64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }

    const embeddedImg = sig.dataUrl.includes('image/png')
      ? await pdfDoc.embedPng(bytes)
      : await pdfDoc.embedJpg(bytes);

    const drawW = sig.wRatio * width;
    const drawH = sig.hRatio * height;
    const x = sig.xRatio * width;
    const y = height - sig.yRatio * height - drawH;

    page.drawImage(embeddedImg, {
      x,
      y,
      width: drawW,
      height: drawH,
    });
  }

  return pdfDoc.save();
}
