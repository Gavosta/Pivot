import mammoth from 'mammoth';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extractReadableTextFromLegacyDoc(bytes: Uint8Array): string {
  // Attempt to extract clean UTF-8 / ASCII text chunks from legacy .doc binary
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const raw = decoder.decode(bytes);
  const cleaned = raw
    .replace(/[^\x20-\x7E\xA0-\xFF\n\r\t]/g, ' ')
    .replace(/\s{4,}/g, '\n')
    .trim();
  if (!cleaned) {
    return '<p>Document Word (.doc) importé — vous pouvez éditer le contenu ici et l’enregistrer en .docx.</p>';
  }
  return cleaned
    .split(/\n+/)
    .filter((l) => l.trim().length > 2)
    .slice(0, 200)
    .map((line) => `<p>${escapeHtml(line.trim())}</p>`)
    .join('');
}

export async function parseWordDocumentToHtml(
  bytes: Uint8Array,
  filename: string
): Promise<string> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.docx')) {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const result = await mammoth.convertToHtml({ arrayBuffer: copy.buffer });
      if (result.value && result.value.trim()) {
        return result.value;
      }
    } catch {
      // Fallback below if malformed docx
    }
  }

  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    return new TextDecoder().decode(bytes);
  }

  if (lower.endsWith('.doc')) {
    return extractReadableTextFromLegacyDoc(bytes);
  }

  const plain = new TextDecoder().decode(bytes);
  return plain
    .split('\n')
    .map((line) => `<p>${line.trim() ? escapeHtml(line) : '<br />'}</p>`)
    .join('');
}

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
}

function collectTextRuns(node: Node, style: InlineStyle = {}): TextRun[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent || '';
    if (!text) return [];
    return [
      new TextRun({
        text,
        bold: style.bold,
        italics: style.italics,
        underline: style.underline ? {} : undefined,
      }),
    ];
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') {
    return [new TextRun({ break: 1 })];
  }

  const nextStyle: InlineStyle = {
    bold: style.bold || tag === 'strong' || tag === 'b',
    italics: style.italics || tag === 'em' || tag === 'i',
    underline: style.underline || tag === 'u',
  };

  const runs: TextRun[] = [];
  for (const child of Array.from(el.childNodes)) {
    runs.push(...collectTextRuns(child, nextStyle));
  }
  return runs;
}

function getAlignment(el: HTMLElement) {
  const align = el.style?.textAlign;
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

export async function htmlToDocxBytes(html: string): Promise<Uint8Array> {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(html || '<p></p>', 'text/html');
  const paragraphs: Paragraph[] = [];

  const processBlock = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent?.trim();
      if (txt) {
        paragraphs.push(new Paragraph({ children: [new TextRun(txt)] }));
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.children);
      items.forEach((li, index) => {
        const runs = collectTextRuns(li);
        if (tag === 'ul') {
          paragraphs.push(
            new Paragraph({
              bullet: { level: 0 },
              children: runs.length ? runs : [new TextRun('')],
            })
          );
        } else {
          paragraphs.push(
            new Paragraph({
              children: [new TextRun(`${index + 1}. `), ...runs],
            })
          );
        }
      });
      return;
    }

    const runs = collectTextRuns(el);
    const alignment = getAlignment(el);

    if (tag === 'h1') {
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          alignment,
          children: runs.length ? runs : [new TextRun('')],
        })
      );
    } else if (tag === 'h2') {
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          alignment,
          children: runs.length ? runs : [new TextRun('')],
        })
      );
    } else if (tag === 'h3') {
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_3,
          alignment,
          children: runs.length ? runs : [new TextRun('')],
        })
      );
    } else {
      paragraphs.push(
        new Paragraph({
          alignment,
          children: runs.length ? runs : [new TextRun('')],
        })
      );
    }
  };

  for (const child of Array.from(parsed.body.childNodes)) {
    processBlock(child);
  }

  if (paragraphs.length === 0) {
    paragraphs.push(new Paragraph({ children: [new TextRun('')] }));
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: paragraphs,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

export async function createSampleWordDocument(): Promise<Uint8Array> {
  const sampleHtml = `
    <h1>Compte-Rendu de Réunion — Pivot</h1>
    <p><strong>Date :</strong> 05 décembre 2026 &nbsp;|&nbsp; <strong>Projet :</strong> Déploiement Mobile</p>
    <h2>1. Points validés</h2>
    <ul>
      <li>Lecture et édition de documents Word (.doc / .docx) intégrées.</li>
      <li>Synchronisation directe avec Google Docs et Google Drive.</li>
      <li>Signature électronique et remplissage de formulaires PDF.</li>
    </ul>
    <h2>2. Prochaines actions</h2>
    <p>Complétez ce document directement depuis l’éditeur Pivot puis enregistrez-le localement ou sur votre Google Drive.</p>
  `;
  return htmlToDocxBytes(sampleHtml);
}
