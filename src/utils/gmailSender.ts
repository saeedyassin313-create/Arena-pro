export interface EmailDispatchTarget {
  name: string;
  email: string;
  subject: string;
  text: string;
  html: string;
}

function utf8ToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function toBase64Url(input: string): string {
  return utf8ToBase64(input)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const ARENA_LOGO_CID = 'arena-pro-logo@arenapro';
const ARENA_LOGO_PATH = '/assets/aistudio/arena_pro_bottom_logo.png';
let cachedLogoBase64Promise: Promise<string | null> | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function wrapBase64(b64: string): string {
  return b64.replace(/(.{76})/g, '$1\r\n');
}

async function getArenaLogoBase64(): Promise<string | null> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return null;
  if (!cachedLogoBase64Promise) {
    cachedLogoBase64Promise = (async () => {
      try {
        const res = await fetch(ARENA_LOGO_PATH);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        return wrapBase64(arrayBufferToBase64(buf));
      } catch {
        return null;
      }
    })();
  }
  return cachedLogoBase64Promise;
}

export async function sendEmailViaGmailApi(opts: {
  accessToken: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  fromEmail?: string | null;
  replyToEmail?: string | null;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const seed = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const altBoundary = `arena_pro_alt_${seed}`;
  const relBoundary = `arena_pro_rel_${seed}`;
  const encodedSubject = `=?UTF-8?B?${utf8ToBase64(opts.subject)}?=`;

  const wantsLogo =
    opts.html.includes('arena_pro_bottom_logo.png') || opts.html.includes(ARENA_LOGO_CID);
  const logoBase64 = wantsLogo ? await getArenaLogoBase64() : null;
  const preparedHtml = logoBase64
    ? opts.html.replace(
        /(src=["'])(?:https?:\/\/[^"']*)?\/assets\/aistudio\/arena_pro_bottom_logo\.png(["'])/gi,
        `$1cid:${ARENA_LOGO_CID}$2`
      )
    : opts.html;

  const headers: string[] = [];
  const cleanFrom = opts.fromEmail && opts.fromEmail.includes('@') ? opts.fromEmail.trim() : '';
  const cleanReplyTo =
    opts.replyToEmail && opts.replyToEmail.includes('@')
      ? opts.replyToEmail.trim()
      : cleanFrom;

  if (cleanFrom) {
    headers.push(`From: Arena Pro <${cleanFrom}>`);
  }
  if (cleanReplyTo) {
    headers.push(`Reply-To: ${cleanReplyTo}`);
  }

  headers.push(`To: ${opts.to}`, `Subject: ${encodedSubject}`, `MIME-Version: 1.0`);

  if (logoBase64) {
    headers.push(
      `Content-Type: multipart/related; boundary="${relBoundary}"`,
      ``,
      `--${relBoundary}`,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      ``,
      `--${altBoundary}`,
      `Content-Type: text/plain; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(utf8ToBase64(opts.text)),
      ``,
      `--${altBoundary}`,
      `Content-Type: text/html; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(utf8ToBase64(preparedHtml)),
      ``,
      `--${altBoundary}--`,
      ``,
      `--${relBoundary}`,
      `Content-Type: image/png; name="arena-pro-logo.png"`,
      `Content-Transfer-Encoding: base64`,
      `Content-ID: <${ARENA_LOGO_CID}>`,
      `Content-Disposition: inline; filename="arena-pro-logo.png"`,
      ``,
      logoBase64,
      ``,
      `--${relBoundary}--`
    );
  } else {
    headers.push(
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      ``,
      `--${altBoundary}`,
      `Content-Type: text/plain; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(utf8ToBase64(opts.text)),
      ``,
      `--${altBoundary}`,
      `Content-Type: text/html; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      wrapBase64(utf8ToBase64(preparedHtml)),
      ``,
      `--${altBoundary}--`
    );
  }

  const raw = toBase64Url(headers.join('\r\n'));

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  if (!res.ok) {
    let errText = '';
    try {
      const errJson = (await res.json()) as { error?: { message?: string } };
      errText = errJson.error?.message || '';
    } catch {
      // ignore
    }
    return {
      ok: false,
      status: res.status,
      error: errText || `Gmail API error (${res.status})`,
    };
  }

  return { ok: true, status: res.status };
}
