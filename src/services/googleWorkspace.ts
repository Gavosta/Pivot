import type { GoogleDriveDocItem } from '../types/files';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/documents',
];

export interface GoogleSessionUser {
  email?: string;
  displayName?: string;
}

let cachedAccessToken: string | null = null;
let cachedUser: GoogleSessionUser | null = null;

type AuthListener = {
  onSuccess?: (user: GoogleSessionUser, token: string) => void;
  onFailure?: () => void;
};

const authListeners = new Set<AuthListener>();

export const initGoogleAuth = (
  onAuthSuccess?: (user: GoogleSessionUser, token: string) => void,
  onAuthFailure?: () => void
) => {
  const entry: AuthListener = { onSuccess: onAuthSuccess, onFailure: onAuthFailure };
  authListeners.add(entry);

  if (cachedAccessToken && cachedUser) {
    onAuthSuccess?.(cachedUser, cachedAccessToken);
  } else {
    onAuthFailure?.();
  }

  return () => {
    authListeners.delete(entry);
  };
};

export async function fetchGoogleDriveProfile(
  accessToken: string
): Promise<GoogleSessionUser> {
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401) {
    throw new Error('Jeton Google refusé ou expiré (401).');
  }
  if (!res.ok) {
    return {};
  }
  const json = (await res.json()) as {
    user?: { emailAddress?: string; displayName?: string };
  };
  return {
    email: json.user?.emailAddress,
    displayName: json.user?.displayName,
  };
}

export async function setGoogleSession(
  accessToken: string,
  knownUser?: GoogleSessionUser
): Promise<{ user: GoogleSessionUser; accessToken: string }> {
  const cleanToken = accessToken.trim();
  if (!cleanToken) {
    throw new Error('Jeton d’accès OAuth Google requis.');
  }
  const profile =
    knownUser && (knownUser.email || knownUser.displayName)
      ? knownUser
      : await fetchGoogleDriveProfile(cleanToken);
  cachedAccessToken = cleanToken;
  cachedUser = profile;
  for (const listener of authListeners) {
    listener.onSuccess?.(profile, cleanToken);
  }
  return { user: profile, accessToken: cleanToken };
}

export const getGoogleAccessToken = (): string | null => cachedAccessToken;
export const getGoogleSessionUser = (): GoogleSessionUser | null => cachedUser;

export const googleLogout = async (): Promise<void> => {
  cachedAccessToken = null;
  cachedUser = null;
  for (const listener of authListeners) {
    listener.onFailure?.();
  }
};

export async function listGoogleDriveDocuments(
  accessToken: string
): Promise<GoogleDriveDocItem[]> {
  const q = encodeURIComponent(
    "trashed = false and (mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' or mimeType = 'application/msword')"
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&pageSize=40&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Erreur Google Drive (${res.status}) : ${errText}`);
  }
  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      modifiedTime?: string;
      size?: string;
      webViewLink?: string;
    }>;
  };

  return (data.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    modifiedTime: f.modifiedTime,
    size: f.size,
    webViewLink: f.webViewLink,
    kind:
      f.mimeType === 'application/vnd.google-apps.document'
        ? 'google-doc'
        : f.name.toLowerCase().endsWith('.docx') ||
          f.mimeType ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ? 'docx'
        : 'doc',
  }));
}

interface GoogleDocParagraphElement {
  textRun?: {
    content?: string;
    textStyle?: {
      bold?: boolean;
      italic?: boolean;
      underline?: boolean;
    };
  };
}

interface GoogleDocStructuralElement {
  endIndex?: number;
  paragraph?: {
    elements?: GoogleDocParagraphElement[];
    paragraphStyle?: {
      namedStyleType?: string;
    };
    bullet?: object;
  };
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function loadGoogleDocContent(
  documentId: string,
  accessToken: string
): Promise<{ title: string; html: string; endIndex: number }> {
  const res = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Erreur Google Docs (${res.status}) : ${errText}`);
  }

  const doc = (await res.json()) as {
    title?: string;
    body?: { content?: GoogleDocStructuralElement[] };
  };

  const content = doc.body?.content || [];
  let maxEndIndex = 1;
  const htmlParts: string[] = [];
  let inList = false;

  for (const elem of content) {
    if (typeof elem.endIndex === 'number' && elem.endIndex > maxEndIndex) {
      maxEndIndex = elem.endIndex;
    }
    if (!elem.paragraph) continue;

    const p = elem.paragraph;
    const styleType = p.paragraphStyle?.namedStyleType || 'NORMAL_TEXT';
    const isBullet = Boolean(p.bullet);

    let inner = '';
    for (const pe of p.elements || []) {
      const txt = pe.textRun?.content || '';
      const clean = txt.replace(/\n$/, '');
      if (!clean) continue;
      let formatted = escapeHtmlText(clean);
      const ts = pe.textRun?.textStyle;
      if (ts?.bold) formatted = `<strong>${formatted}</strong>`;
      if (ts?.italic) formatted = `<em>${formatted}</em>`;
      if (ts?.underline) formatted = `<u>${formatted}</u>`;
      inner += formatted;
    }

    if (isBullet) {
      if (!inList) {
        htmlParts.push('<ul>');
        inList = true;
      }
      htmlParts.push(`<li>${inner || '<br />'}</li>`);
      continue;
    }

    if (inList) {
      htmlParts.push('</ul>');
      inList = false;
    }

    if (styleType === 'HEADING_1' || styleType === 'TITLE') {
      htmlParts.push(`<h1>${inner || '<br />'}</h1>`);
    } else if (styleType === 'HEADING_2' || styleType === 'SUBTITLE') {
      htmlParts.push(`<h2>${inner || '<br />'}</h2>`);
    } else if (styleType === 'HEADING_3') {
      htmlParts.push(`<h3>${inner || '<br />'}</h3>`);
    } else {
      htmlParts.push(`<p>${inner || '<br />'}</p>`);
    }
  }

  if (inList) {
    htmlParts.push('</ul>');
  }

  return {
    title: doc.title || 'Document Google',
    html: htmlParts.join('') || '<p></p>',
    endIndex: maxEndIndex,
  };
}

interface ParsedBlock {
  text: string;
  heading?: 'HEADING_1' | 'HEADING_2' | 'HEADING_3' | 'NORMAL_TEXT';
  bullet?: boolean;
  spans: Array<{ start: number; end: number; bold?: boolean; italic?: boolean; underline?: boolean }>;
}

function htmlToGoogleDocBlocks(html: string): ParsedBlock[] {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(html || '<p></p>', 'text/html');
  const blocks: ParsedBlock[] = [];

  const extractBlock = (
    el: Element,
    heading: ParsedBlock['heading'],
    bullet = false
  ) => {
    let text = '';
    const spans: ParsedBlock['spans'] = [];

    const walk = (
      node: Node,
      active: { bold?: boolean; italic?: boolean; underline?: boolean }
    ) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const val = node.textContent || '';
        if (!val) return;
        const start = text.length;
        text += val;
        const end = text.length;
        if (active.bold || active.italic || active.underline) {
          spans.push({ start, end, ...active });
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const childEl = node as Element;
      const tag = childEl.tagName.toLowerCase();
      if (tag === 'br') {
        return;
      }
      const next = {
        bold: active.bold || tag === 'strong' || tag === 'b',
        italic: active.italic || tag === 'em' || tag === 'i',
        underline: active.underline || tag === 'u',
      };
      for (const c of Array.from(childEl.childNodes)) {
        walk(c, next);
      }
    };

    for (const c of Array.from(el.childNodes)) {
      walk(c, {});
    }

    blocks.push({ text, heading, bullet, spans });
  };

  for (const child of Array.from(parsed.body.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const val = child.textContent?.trim();
      if (val) blocks.push({ text: val, heading: 'NORMAL_TEXT', spans: [] });
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === 'ul' || tag === 'ol') {
      for (const li of Array.from(el.children)) {
        extractBlock(li, 'NORMAL_TEXT', true);
      }
    } else if (tag === 'h1') {
      extractBlock(el, 'HEADING_1');
    } else if (tag === 'h2') {
      extractBlock(el, 'HEADING_2');
    } else if (tag === 'h3') {
      extractBlock(el, 'HEADING_3');
    } else {
      extractBlock(el, 'NORMAL_TEXT');
    }
  }

  return blocks.length > 0 ? blocks : [{ text: '', heading: 'NORMAL_TEXT', spans: [] }];
}

export async function saveGoogleDocContent(
  documentId: string,
  htmlContent: string,
  accessToken: string
): Promise<void> {
  // Fetch latest endIndex to safely clear and rewrite body
  const latest = await loadGoogleDocContent(documentId, accessToken);
  const blocks = htmlToGoogleDocBlocks(htmlContent);
  const fullText = blocks.map((b) => b.text).join('\n');

  const requests: Array<Record<string, unknown>> = [];

  if (latest.endIndex > 2) {
    requests.push({
      deleteContentRange: {
        range: {
          startIndex: 1,
          endIndex: latest.endIndex - 1,
        },
      },
    });
  }

  if (fullText.length > 0) {
    requests.push({
      insertText: {
        location: { index: 1 },
        text: fullText,
      },
    });

    let cursor = 1;
    for (const block of blocks) {
      const start = cursor;
      const end = cursor + block.text.length;

      if (block.heading && block.heading !== 'NORMAL_TEXT' && block.text.length > 0) {
        requests.push({
          updateParagraphStyle: {
            range: { startIndex: start, endIndex: end + 1 },
            paragraphStyle: { namedStyleType: block.heading },
            fields: 'namedStyleType',
          },
        });
      }

      if (block.bullet && block.text.length > 0) {
        requests.push({
          createParagraphBullets: {
            range: { startIndex: start, endIndex: end + 1 },
            bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE',
          },
        });
      }

      for (const span of block.spans) {
        if (span.end > span.start) {
          requests.push({
            updateTextStyle: {
              range: {
                startIndex: start + span.start,
                endIndex: start + span.end,
              },
              textStyle: {
                bold: Boolean(span.bold),
                italic: Boolean(span.italic),
                underline: Boolean(span.underline),
              },
              fields: 'bold,italic,underline',
            },
          });
        }
      }

      cursor = end + 1; // +1 for newline
    }
  }

  if (requests.length === 0) return;

  const res = await fetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Erreur sauvegarde Google Docs (${res.status}) : ${errText}`);
  }
}

export async function createGoogleDoc(
  title: string,
  htmlContent: string,
  accessToken: string
): Promise<{ documentId: string; title: string }> {
  const res = await fetch('https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title: title || 'Nouveau document Pivot' }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Impossible de créer le document Google (${res.status}) : ${errText}`);
  }

  const created = (await res.json()) as { documentId: string; title: string };
  if (htmlContent.trim()) {
    await saveGoogleDocContent(created.documentId, htmlContent, accessToken);
  }
  return created;
}

export async function downloadDriveWordFile(
  fileId: string,
  accessToken: string
): Promise<Uint8Array> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Impossible de télécharger le fichier Drive (${res.status}) : ${errText}`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function exportGoogleDocAsDocx(
  fileId: string,
  accessToken: string
): Promise<Uint8Array> {
  const mime = encodeURIComponent(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=${mime}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Erreur export DOCX (${res.status}) : ${errText}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function uploadDocxToGoogleDrive(
  title: string,
  docxBytes: Uint8Array,
  accessToken: string
): Promise<{ id: string; name: string }> {
  const metadata = {
    name: title.toLowerCase().endsWith('.docx') ? title : `${title}.docx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };

  const boundary = 'pivot_boundary_' + Date.now();
  const encoder = new TextEncoder();
  const part1 = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n--${boundary}\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`
  );
  const part2 = encoder.encode(`\r\n--${boundary}--`);

  const combined = new Uint8Array(part1.length + docxBytes.length + part2.length);
  combined.set(part1, 0);
  combined.set(docxBytes, part1.length);
  combined.set(part2, part1.length + docxBytes.length);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: combined,
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Erreur envoi vers Google Drive (${res.status}) : ${errText}`);
  }
  return (await res.json()) as { id: string; name: string };
}
