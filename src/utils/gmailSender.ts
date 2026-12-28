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

function encodeMimeHeader(value: string): string {
  return `=?UTF-8?B?${utf8ToBase64(value)}?=`;
}

export interface SendGmailParams {
  accessToken: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  fromEmail?: string | null;
}

async function sendSingleEmailViaGmailApi(
  params: SendGmailParams
): Promise<{ ok: boolean; status: number; error?: string }> {
  const to = params.to.trim();
  if (!to || !params.accessToken) {
    return { ok: false, status: 400, error: 'Missing recipient or access token.' };
  }

  const altBoundary = `arena_alt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const relBoundary = `arena_rel_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const logoB64 = params.html.includes(`cid:${ARENA_LOGO_CID}`)
    ? await getArenaLogoBase64()
    : null;

  const headers: string[] = [];
  if (params.fromEmail) {
    headers.push(`From: Arena Pro <${params.fromEmail.trim()}>`);
  }
  headers.push(`To: ${to}`);
  headers.push(`Subject: ${encodeMimeHeader(params.subject)}`);
  headers.push('MIME-Version: 1.0');

  const altPart = [
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(utf8ToBase64(params.text || '')),
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(utf8ToBase64(params.html || params.text || '')),
    `--${altBoundary}--`,
  ].join('\r\n');

  let rawMessage: string;
  if (logoB64) {
    headers.push(`Content-Type: multipart/related; boundary="${relBoundary}"`);
    rawMessage = [
      ...headers,
      '',
      `--${relBoundary}`,
      altPart,
      `--${relBoundary}`,
      'Content-Type: image/png; name="arena_pro_logo.png"',
      'Content-Transfer-Encoding: base64',
      `Content-ID: <${ARENA_LOGO_CID}>`,
      'Content-Disposition: inline; filename="arena_pro_logo.png"',
      '',
      logoB64,
      `--${relBoundary}--`,
    ].join('\r\n');
  } else {
    rawMessage = [...headers, altPart].join('\r\n');
  }

  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: toBase64Url(rawMessage) }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: errText || res.statusText };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Network error sending email.',
    };
  }
}

export async function sendEmailViaGmailApi(
  accessToken: string,
  senderEmail: string | null | undefined,
  targets: EmailDispatchTarget[]
): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const target of targets) {
    const res = await sendSingleEmailViaGmailApi({
      accessToken,
      fromEmail: senderEmail,
      to: target.email,
      subject: target.subject,
      text: target.text,
      html: target.html,
    });
    if (res.ok) {
      sent += 1;
    } else {
      failed += 1;
    }
  }
  return { sent, failed };
}
