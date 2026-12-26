import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

export interface AuthedRequest extends Request {
  caller?: VerifiedCaller | null;
}

function readProjectIdFromConfig(): string {
  const fromEnv = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
        projectId?: string;
      };
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        return parsed.projectId.trim();
      }
    }
  } catch {
    // ignore malformed config file
  }
  return '';
}

let cachedAdminApp: App | null = null;
let cachedProjectId = '';

export function getFirebaseAdminProjectId(): string {
  if (!cachedProjectId) {
    cachedProjectId = readProjectIdFromConfig();
  }
  return cachedProjectId;
}

export function getFirebaseAdminApp(): App | null {
  if (cachedAdminApp) return cachedAdminApp;
  const projectId = getFirebaseAdminProjectId();
  if (!projectId) {
    console.warn(
      '[Arena Pro Auth] Missing FIREBASE_PROJECT_ID and firebase-applet-config.json projectId; ID token verification will reject protected requests.'
    );
    return null;
  }
  try {
    // Initialize with projectId only: verifying ID tokens via verifyIdToken() needs no IAM or service account key.
    cachedAdminApp = getApps().length ? getApp() : initializeApp({ projectId });
    return cachedAdminApp;
  } catch (err) {
    console.error('[Arena Pro Auth] Failed to initialize firebase-admin:', err);
    return null;
  }
}

function normalizeEmailValue(email?: string): string {
  return String(email || '').trim().toLowerCase();
}

function mapDecodedToken(decoded: DecodedIdToken): VerifiedCaller {
  return {
    uid: decoded.uid,
    email: normalizeEmailValue(decoded.email),
    emailVerified: decoded.email_verified === true,
    name: typeof decoded.name === 'string' ? decoded.name : undefined,
    picture: typeof decoded.picture === 'string' ? decoded.picture : undefined,
  };
}

export async function verifyRawIdToken(rawToken: string): Promise<VerifiedCaller | null> {
  const token = String(rawToken || '').trim();
  if (!token || token.length < 20 || token.length > 8192) return null;
  const app = getFirebaseAdminApp();
  if (!app) return null;
  try {
    const decoded = await getAuth(app).verifyIdToken(token);
    if (!decoded || !decoded.uid) return null;
    return mapDecodedToken(decoded);
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token || null;
}

export async function verifyRequestAuth(req: Request): Promise<VerifiedCaller | null> {
  const authedReq = req as AuthedRequest;
  if (authedReq.caller !== undefined) {
    return authedReq.caller;
  }
  const token = extractBearerToken(req);
  if (!token) {
    authedReq.caller = null;
    return null;
  }
  const verified = await verifyRawIdToken(token);
  authedReq.caller = verified;
  return verified;
}

export async function attachOptionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  await verifyRequestAuth(req);
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  void verifyRequestAuth(req).then((caller) => {
    if (!caller) {
      res.status(401).json({
        error: 'يجب تسجيل الدخول بحساب Google أولاً (رمز التحقق غير موجود أو منتهي الصلاحية).',
      });
      return;
    }
    next();
  });
}

export function requireVerifiedAuth(req: Request, res: Response, next: NextFunction): void {
  void verifyRequestAuth(req).then((caller) => {
    if (!caller) {
      res.status(401).json({
        error: 'يجب تسجيل الدخول بحساب Google أولاً (رمز التحقق غير موجود أو منتهي الصلاحية).',
      });
      return;
    }
    if (!caller.emailVerified || !caller.email) {
      res.status(403).json({
        error: 'يجب توثيق البريد الإلكتروني (email_verified) لتنفيذ هذا الإجراء.',
      });
      return;
    }
    next();
  });
}

export function getCallerFromRequest(req: Request): VerifiedCaller | null {
  return (req as AuthedRequest).caller ?? null;
}

export function parseEnvAdminEmails(): string[] {
  const raw = String(process.env.ADMIN_EMAILS || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => normalizeEmailValue(item))
    .filter((item) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item));
}
