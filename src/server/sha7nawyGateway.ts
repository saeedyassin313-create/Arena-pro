/**
 * Modular Sha7nawy (شحناوي) Egyptian E-Wallet Payment Gateway Client — API v2
 *
 * Only requires SHA7NAWY_API_KEY (Public Key) and SHA7NAWY_API_SECRET (Secret Key) in env.
 *
 * Automatic Domain Discovery & 404 Fallback (in exact order):
 *   1) https://sha7nawy.com
 *   2) https://gate.sha7nawy.com
 *   3) https://api.sha7nawy.com
 *   4) https://pay.sha7nawy.com
 * Caches whichever base origin responds without 404/HTML error so subsequent requests are instant.
 *
 * Documented Paths:
 *   - Create Payment: POST /api/v2/payment/create
 *   - Check Status:   POST /api/v2/payment/confirm (plus GET /api/v2/payment/{reference} fallback)
 */

export type Sha7nawyWalletMethod = 'vf_cash' | 'or_cash' | 'et_cash';

export interface Sha7nawyGatewayConfig {
  publicKey: string;
  secretKey: string;
  appName: string;
  candidateOrigins: string[];
  createPath: string;
  confirmPath: string;
}

export interface CreateSha7nawyPaymentInput {
  orderId: string;
  walletNumber: string;
  method: Sha7nawyWalletMethod;
  amountEgp: number;
  customerName?: string;
  customerEmail?: string;
  description?: string;
  metadata?: Record<string, string | number | boolean | undefined>;
}

export interface CreateSha7nawyPaymentResult {
  reference: string;
  orderId: string;
  status: string;
  method: Sha7nawyWalletMethod;
  walletNumber: string;
  amount: number;
  message: string;
  resolvedOrigin?: string;
}

export interface CheckSha7nawyStatusInput {
  orderId?: string;
  reference?: string;
}

export interface CheckSha7nawyStatusResult {
  isPaid: boolean;
  isPending: boolean;
  isCancelled: boolean;
  isFailed: boolean;
  status: string;
  reference?: string;
  orderId?: string;
  paymentMethod?: string;
  referenceNumber?: string;
  returnedAmount?: number;
  returnedCurrency?: string;
  message?: string;
  resolvedOrigin?: string;
  rawJson?: Record<string, unknown> | null;
}

export class Sha7nawyApiError extends Error {
  httpStatus: number;
  rawJson: Record<string, unknown> | null;
  resolvedOrigin?: string;

  constructor(
    message: string,
    httpStatus = 422,
    rawJson: Record<string, unknown> | null = null,
    resolvedOrigin?: string
  ) {
    super(message);
    this.name = 'Sha7nawyApiError';
    this.httpStatus = httpStatus;
    this.rawJson = rawJson;
    this.resolvedOrigin = resolvedOrigin;
  }
}

const PRIVATE_OR_LOCAL_IP_RE =
  /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.|0\.0\.0\.0|localhost$|\[?::1\]?$)/i;

const SHA7NAWY_OFFICIAL_ORIGINS = [
  'https://sha7nawy.com',
  'https://gate.sha7nawy.com',
  'https://api.sha7nawy.com',
  'https://pay.sha7nawy.com',
] as const;

const CREATE_PATH = '/api/v2/payment/create';
const CONFIRM_PATH = '/api/v2/payment/confirm';

// In-memory cache of the first base origin that responds without 404/non-JSON
let cachedWorkingOrigin: string | null = null;

function cleanEnvSecret(raw: string): string {
  let s = String(raw || '').trim();
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function resolveOptionalOrigin(rawUrl: string): string | null {
  const cleaned = cleanEnvSecret(rawUrl).replace(/\/+$/, '');
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (PRIVATE_OR_LOCAL_IP_RE.test(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getSha7nawyConfig(): Sha7nawyGatewayConfig {
  const publicKey = cleanEnvSecret(
    process.env.SHA7NAWY_API_KEY || process.env.SHA7NAWY_PUBLIC_KEY || ''
  );
  const secretKey = cleanEnvSecret(
    process.env.SHA7NAWY_API_SECRET || process.env.SHA7NAWY_SECRET_KEY || ''
  );
  const appName = cleanEnvSecret(process.env.SHA7NAWY_APP_NAME || '') || 'ArenaPro';

  const envOrigin = resolveOptionalOrigin(process.env.SHA7NAWY_BASE_URL || '');
  const ordered = [
    ...(cachedWorkingOrigin ? [cachedWorkingOrigin] : []),
    ...SHA7NAWY_OFFICIAL_ORIGINS,
    ...(envOrigin ? [envOrigin] : []),
  ];

  return {
    publicKey,
    secretKey,
    appName,
    candidateOrigins: Array.from(new Set(ordered)),
    createPath: CREATE_PATH,
    confirmPath: CONFIRM_PATH,
  };
}

export function isSha7nawyConfigured(): boolean {
  const cfg = getSha7nawyConfig();
  return Boolean(cfg.publicKey || cfg.secretKey);
}

export function inferSha7nawyMethodFromNumber(walletNumber: string): Sha7nawyWalletMethod {
  const clean = String(walletNumber || '').replace(/\D/g, '');
  if (clean.startsWith('012')) return 'or_cash';
  if (clean.startsWith('011') || clean.startsWith('015')) return 'et_cash';
  return 'vf_cash';
}

export function isValidEgyptianWalletNumber(walletNumber: string): boolean {
  return /^01[0125]\d{8}$/.test(String(walletNumber || '').trim());
}

function buildAuthHeaderVariants(
  cfg: Sha7nawyGatewayConfig,
  preferSecret = false
): Record<string, string>[] {
  const { publicKey, secretKey, appName } = cfg;
  const sharedIdentityHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
    'X-App-Name': appName,
    ...(publicKey ? { 'X-Public-Key': publicKey } : {}),
    ...(secretKey ? { 'X-Secret-Key': secretKey } : {}),
  };

  const variants: Record<string, string>[] = [];

  if (preferSecret && secretKey) {
    // Variant A (Secret raw - e.g. GET /api/v2/payment/{id})
    variants.push({
      ...sharedIdentityHeaders,
      Authorization: secretKey,
    });
    // Variant B (Bearer Secret + X-Public-Key / X-Secret-Key)
    variants.push({
      ...sharedIdentityHeaders,
      Authorization: `Bearer ${secretKey}`,
    });
  }

  // Variant 1: Official Sha7nawy API v2 documented raw Public Key header + X-Public-Key/X-Secret-Key
  if (publicKey) {
    variants.push({
      ...sharedIdentityHeaders,
      Authorization: publicKey,
    });
  }

  // Variant 2: Bearer Secret Key + X-Public-Key + X-Secret-Key headers
  if (secretKey || publicKey) {
    variants.push({
      ...sharedIdentityHeaders,
      Authorization: `Bearer ${secretKey || publicKey}`,
    });
  }

  // Variant 3: Raw Secret Key fallback if not already added
  if (!preferSecret && secretKey && secretKey !== publicKey) {
    variants.push({
      ...sharedIdentityHeaders,
      Authorization: secretKey,
    });
  }

  return variants;
}

function formatSha7nawyError(
  status: number,
  rawText: string,
  json: Record<string, unknown> | null
): string {
  if (json) {
    const code = typeof json.code === 'string' ? json.code.trim() : '';
    const message = typeof json.message === 'string' ? json.message.trim() : '';
    const errorField = typeof json.error === 'string' ? json.error.trim() : '';
    const errorsObj = json.errors;
    let errorDetail = '';
    if (errorsObj && typeof errorsObj === 'object') {
      const firstErr = Object.values(errorsObj as Record<string, unknown>).flat()[0];
      if (typeof firstErr === 'string') errorDetail = firstErr;
    }
    const text = [code, message || errorField, errorDetail].filter(Boolean).join(' · ');
    if (text) return text;
  }
  return `HTTP ${status}: ${rawText.slice(0, 220)}`;
}

async function requestWithSha7nawyFallback(opts: {
  method: 'GET' | 'POST';
  path: string;
  body?: Record<string, unknown>;
  preferSecret?: boolean;
}): Promise<{
  status: number;
  rawText: string;
  json: Record<string, unknown> | null;
  origin: string;
}> {
  const cfg = getSha7nawyConfig();
  const authVariants = buildAuthHeaderVariants(cfg, opts.preferSecret);
  if (authVariants.length === 0) {
    throw new Sha7nawyApiError(
      'SHA7NAWY_API_KEY أو SHA7NAWY_API_SECRET غير مضافين في إعدادات البيئة.',
      503
    );
  }

  let lastAttempt: {
    status: number;
    rawText: string;
    json: Record<string, unknown> | null;
    origin: string;
  } | null = null;
  let lastNetworkError: Error | null = null;

  for (const origin of cfg.candidateOrigins) {
    const url = `${origin}${opts.path}`;

    for (let vIdx = 0; vIdx < authVariants.length; vIdx++) {
      const headers = authVariants[vIdx];
      let bodyToSend = opts.body;

      // On retry if endpoint specifically requires public_key / secret_key in JSON body
      if (
        vIdx > 0 &&
        opts.method === 'POST' &&
        opts.body &&
        (lastAttempt?.status === 401 ||
          lastAttempt?.status === 403 ||
          lastAttempt?.status === 422)
      ) {
        bodyToSend = {
          ...opts.body,
          ...(cfg.publicKey ? { public_key: cfg.publicKey } : {}),
          ...(cfg.secretKey ? { secret_key: cfg.secretKey } : {}),
        };
      }

      let response: Response;
      try {
        response = await fetch(url, {
          method: opts.method,
          headers,
          ...(opts.method === 'POST' && bodyToSend ? { body: JSON.stringify(bodyToSend) } : {}),
        });
      } catch (err) {
        lastNetworkError = err instanceof Error ? err : new Error('Network error');
        // Domain unreachable / DNS failure -> move to next candidate domain
        if (cachedWorkingOrigin === origin) {
          cachedWorkingOrigin = null;
        }
        break;
      }

      const rawText = await response.text();
      let json: Record<string, unknown> | null = null;
      try {
        json = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        json = null;
      }

      lastAttempt = { status: response.status, rawText, json, origin };

      // If 404 / 405 or non-JSON (HTML 404/redirect page), fall back to next domain immediately
      if (response.status === 404 || response.status === 405 || json === null) {
        if (cachedWorkingOrigin === origin) {
          cachedWorkingOrigin = null;
        }
        break;
      }

      // This domain returned a genuine Sha7nawy JSON response -> cache it!
      cachedWorkingOrigin = origin;

      if (response.ok && json.success !== false) {
        return lastAttempt;
      }

      // If 401 / 403, try next auth header variant on this same domain before failing
      if (response.status === 401 || response.status === 403) {
        continue;
      }

      // Any other non-404 API error (400, 422, 500, etc.) -> return immediately with exact JSON
      return lastAttempt;
    }
  }

  if (lastAttempt) {
    return lastAttempt;
  }

  throw new Sha7nawyApiError(
    `تعذر الاتصال بخوادم شحناوي: ${lastNetworkError?.message || 'خطأ في الشبكة'}`,
    502
  );
}

export async function createSha7nawyWalletPayment(
  input: CreateSha7nawyPaymentInput
): Promise<CreateSha7nawyPaymentResult> {
  const cleanNumber = String(input.walletNumber || '').trim();
  if (!isValidEgyptianWalletNumber(cleanNumber)) {
    throw new Sha7nawyApiError(
      'رقم المحفظة يجب أن يكون 11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015.',
      400
    );
  }

  const integerAmount = Math.round(Number(input.amountEgp));
  if (!Number.isFinite(integerAmount) || integerAmount < 5 || integerAmount > 10000) {
    throw new Sha7nawyApiError(
      'مبلغ الدفع عبر شحناوي يجب أن يكون رقماً صحيحاً بين 5 و 10,000 ج.م.',
      400
    );
  }

  const cleanMeta: Record<string, string | number | boolean> = {};
  if (input.metadata) {
    for (const [k, v] of Object.entries(input.metadata).slice(0, 10)) {
      if (v !== undefined && v !== null) {
        cleanMeta[k] = v;
      }
    }
  }

  const requestBody: Record<string, unknown> = {
    order_id: input.orderId,
    number: cleanNumber,
    phone: cleanNumber,
    wallet_number: cleanNumber,
    amount: integerAmount,
    method: input.method,
    ...(input.customerName?.trim()
      ? { customer_name: input.customerName.trim().slice(0, 100) }
      : {}),
    ...(input.customerEmail?.trim()
      ? { customer_email: input.customerEmail.trim().slice(0, 120) }
      : {}),
    ...(input.description?.trim()
      ? { description: input.description.trim().slice(0, 160) }
      : {}),
    ...(Object.keys(cleanMeta).length > 0 ? { metadata: cleanMeta } : {}),
  };

  const attempt = await requestWithSha7nawyFallback({
    method: 'POST',
    path: CREATE_PATH,
    body: requestBody,
  });

  if (
    attempt.status < 200 ||
    attempt.status >= 300 ||
    !attempt.json ||
    attempt.json.success === false
  ) {
    throw new Sha7nawyApiError(
      formatSha7nawyError(attempt.status, attempt.rawText, attempt.json),
      attempt.status >= 400 ? attempt.status : 422,
      attempt.json,
      attempt.origin
    );
  }

  const dataNode =
    (attempt.json.data as Record<string, unknown> | undefined) || attempt.json;
  const reference = String(
    dataNode.reference || dataNode.transaction_id || attempt.json.reference || ''
  ).trim();
  if (!reference) {
    throw new Sha7nawyApiError(
      'لم تُرجع بوابة شحناوي رقم مرجع للعملية (reference).',
      422,
      attempt.json,
      attempt.origin
    );
  }

  const cleanMessage =
    'تم إرسال طلب الدفع إلى محفظتك — أكمل الموافقة ليتم التأكيد تلقائياً.';

  return {
    reference,
    orderId: String(dataNode.order_id || input.orderId),
    status: String(dataNode.status || 'pending').trim().toLowerCase(),
    method: (String(dataNode.method || input.method) as Sha7nawyWalletMethod) || input.method,
    walletNumber: String(dataNode.number || dataNode.phone || cleanNumber),
    amount: Number(dataNode.amount || integerAmount),
    message: cleanMessage,
    resolvedOrigin: attempt.origin,
  };
}

export async function checkSha7nawyTransactionStatus(
  input: CheckSha7nawyStatusInput
): Promise<CheckSha7nawyStatusResult> {
  if (!input.orderId && !input.reference) {
    throw new Sha7nawyApiError(
      'Missing order_id or reference to check Sha7nawy payment status.',
      400
    );
  }

  // Primary: POST /api/v2/payment/confirm across auto-discovered domain fallback
  let attempt = await requestWithSha7nawyFallback({
    method: 'POST',
    path: CONFIRM_PATH,
    body: {
      ...(input.reference ? { reference: input.reference } : {}),
      ...(input.orderId ? { order_id: input.orderId } : {}),
    },
  });

  // Fallback: GET /api/v2/payment/{reference} (with Secret Key preferred) if confirm failed with 404/405/401
  if (
    (attempt.status < 200 ||
      attempt.status >= 300 ||
      !attempt.json ||
      attempt.json.success === false) &&
    input.reference
  ) {
    const getAttempt = await requestWithSha7nawyFallback({
      method: 'GET',
      path: `/api/v2/payment/${encodeURIComponent(input.reference)}`,
      preferSecret: true,
    });
    if (getAttempt.status >= 200 && getAttempt.status < 300 && getAttempt.json?.success !== false) {
      attempt = getAttempt;
    }
  }

  if (
    attempt.status < 200 ||
    attempt.status >= 300 ||
    !attempt.json ||
    attempt.json.success === false
  ) {
    throw new Sha7nawyApiError(
      formatSha7nawyError(attempt.status, attempt.rawText, attempt.json),
      attempt.status >= 400 ? attempt.status : 422,
      attempt.json,
      attempt.origin
    );
  }

  const dataNode =
    (attempt.json.data as Record<string, unknown> | undefined) || attempt.json;

  const rawStatus = String(
    dataNode.status ?? dataNode.payment_status ?? attempt.json.status ?? 'pending'
  )
    .trim()
    .toLowerCase();

  const isPaid = ['completed', 'paid', 'success', 'succeeded', 'approved'].includes(rawStatus);
  const isCancelled = !isPaid && ['cancelled', 'canceled', 'voided'].includes(rawStatus);
  const isFailed =
    !isPaid && !isCancelled && ['rejected', 'failed', 'declined', 'expired', 'error'].includes(rawStatus);
  const isPending = !isPaid && !isCancelled && !isFailed;

  const parsedAmount = Number(dataNode.amount ?? attempt.json.amount);
  const returnedAmount =
    Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : undefined;
  const returnedCurrency = dataNode.currency
    ? String(dataNode.currency).trim().toUpperCase()
    : 'EGP';

  const resolvedRef = String(dataNode.reference || input.reference || '').trim() || undefined;
  const resolvedOrderId = String(dataNode.order_id || input.orderId || '').trim() || undefined;
  const paymentMethod = String(dataNode.method || dataNode.payment_method || '').trim() || undefined;

  return {
    isPaid,
    isPending,
    isCancelled,
    isFailed,
    status: isPaid ? 'completed' : rawStatus || 'pending',
    reference: resolvedRef,
    orderId: resolvedOrderId,
    paymentMethod,
    referenceNumber: resolvedRef,
    returnedAmount,
    returnedCurrency,
    message: typeof attempt.json.message === 'string' ? attempt.json.message : undefined,
    resolvedOrigin: attempt.origin,
    rawJson: attempt.json,
  };
}
