import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import express, { type NextFunction, type Request, type Response } from 'express';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

const GEMINI_MODEL = 'gemini-helium';
const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
const aiClient = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;
import {
  autoAdvanceCompletedGroupsToKnockout,
  buildGroupStageMatches,
  computeGroupStandings,
  createInitialState,
  generateBracketRounds,
  getGroupStageLabel,
  getGroupsForTournament,
  normalizeFinalRoundSingleMatch,
  resolveKnockoutProgression,
  simulateDummyGroupResults,
  syncTournamentScheduledStatuses,
} from './src/data/seed.ts';
import type {
  AdminPlayerSummary,
  BracketMatch,
  BracketParticipant,
  ConfirmedBookingRecord,
  DiscountCodeRecord,
  FeeStatus,
  FeeVerificationState,
  FriendChatMessage,
  FriendFeeDue,
  FriendRequest,
  GameInfo,
  GameSlug,
  InvoiceDetails,
  LiveFeedItem,
  MatchFormatTag,
  PaymentCoverageMode,
  PaymentLogRecord,
  PaymentMethod,
  PaymentProofVerificationResult,
  PlatformState,
  PlayerNotification,
  PlayerProfile,
  ResultSubmission,
  ScheduledFixtureMatchItem,
  TeamMember,
  TeamRosterMember,
  Tournament,
} from './src/types.ts';
import {
  extractScannedIdentifier,
  getRequiredTeamSize,
  getTeamCheckInSummary,
  normalizeCheckInKey,
} from './src/utils/checkin.ts';
import {
  DUMMY_PLAYER_NAME_POOL,
  filterOutDummyLiveFeed,
  isDummyLiveFeedItem,
} from './src/utils/dummyFeed.ts';
import {
  buildPlayerEmailTemplate,
  buildTeamScheduleEmailTemplate,
} from './src/utils/emailTemplate.ts';
import {
  applyPercentageDiscount,
  computeFullTeamFeeAmount,
  computeTeamMemberShareAmount,
  formatEntryFeeLabel,
  formatTeamEntryFeeBreakdown,
  isFreeEntryFee,
  normalizeDigits,
  OFFICIAL_TRANSFER_NUMBER,
  parseFeeNumericAmount,
  resolvePaymentCoverageMode,
} from './src/utils/fees.ts';
import {
  suggestMatchStatusFromSchedule,
  type MatchPeriod,
} from './src/utils/scheduling.ts';
import {
  isValidEmailAddress,
  normalizeEmail,
  sanitizeWhatsappInput,
} from './src/utils/validation.ts';
import {
  checkSha7nawyTransactionStatus,
  createSha7nawyWalletPayment,
  inferSha7nawyMethodFromNumber,
  isSha7nawyConfigured,
  isValidEgyptianWalletNumber,
  Sha7nawyApiError,
  type Sha7nawyWalletMethod,
} from './src/server/sha7nawyGateway.ts';
import {
  attachOptionalAuth,
  getCallerFromRequest,
  parseEnvAdminEmails,
  requireAuth,
  requireVerifiedAuth,
  verifyRawIdToken,
  verifyRequestAuth,
  type VerifiedCaller,
} from './src/server/firebaseAuth.ts';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.join(DATA_DIR, 'arena-state.json');
const LEDGER_FILE = path.join(DATA_DIR, 'payment-ledger.json');
const FAWATERAK_BOOKINGS_FILE = path.join(DATA_DIR, 'fawaterak-bookings.json');
const SHA7NAWY_BOOKINGS_FILE = path.join(DATA_DIR, 'sha7nawy-bookings.json');
const OFFICIAL_SENDER_EMAIL = 'saeedyassin313@gmail.com';
const BOOTSTRAPPED_ADMINS = ['saeedyassin313@gmail.com', 'arenapro185@gmail.com'];
// External AI API calls are intentionally disabled — app runs in 100% free local fallback mode.

function normalizeKey(val?: string): string {
  return String(val || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

function isPlaceholderHandle(handle?: string): boolean {
  const k = normalizeKey(handle);
  return !k || k === 'player_guest' || k === 'player';
}

function isPlaceholderCode(code?: string): boolean {
  const k = normalizeKey(code);
  return !k || k === 'arena-1042' || k === 'arena-player' || k === 'guest';
}

function generatePlayerCodeFromUid(uid: string): string {
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = (hash * 31 + uid.charCodeAt(i)) % 9000;
  }
  const num = 1000 + Math.abs(hash);
  return `ARENA-${num}`;
}

function sanitizeAdminEmailList(rawList?: unknown[]): string[] {
  const validEmails = (Array.isArray(rawList) ? rawList : [])
    .map((item) => normalizeEmail(String(item || '')))
    .filter((email) => isValidEmailAddress(email));
  return Array.from(new Set([...BOOTSTRAPPED_ADMINS, ...parseEnvAdminEmails(), ...validEmails]));
}

function extractEmailAddress(raw: string, fallback: string): string {
  const bracketMatch = /<([^>\s]+@[^>\s]+)>/.exec(raw);
  if (bracketMatch && isValidEmailAddress(bracketMatch[1])) {
    return normalizeEmail(bracketMatch[1]);
  }
  const clean = normalizeEmail(raw);
  if (isValidEmailAddress(clean)) return clean;
  return fallback;
}

function getActiveSenderDetails(): {
  smtpUser: string;
  senderEmail: string;
  fromDisplay: string;
  resendFrom: string;
  resendReplyTo: string;
} {
  const smtpUser = process.env.SMTP_USER
    ? normalizeEmail(process.env.SMTP_USER)
    : OFFICIAL_SENDER_EMAIL;
  const activeSenderEmail = isValidEmailAddress(smtpUser)
    ? smtpUser
    : OFFICIAL_SENDER_EMAIL;
  const fromDisplay = process.env.SMTP_FROM || `Arena Pro <${activeSenderEmail}>`;
  const resendFrom = process.env.RESEND_FROM || fromDisplay;
  const resendReplyTo = extractEmailAddress(resendFrom, activeSenderEmail);
  return {
    smtpUser,
    senderEmail: extractEmailAddress(fromDisplay, activeSenderEmail),
    fromDisplay,
    resendFrom,
    resendReplyTo,
  };
}

function isEmailServiceConfigured(): boolean {
  const smtpUser = process.env.SMTP_USER || OFFICIAL_SENDER_EMAIL;
  return Boolean(
    process.env.RESEND_API_KEY || (smtpUser && process.env.SMTP_PASS)
  );
}

const ARENA_LOGO_CID = 'arena-pro-logo@arenapro';
const ARENA_LOGO_FILE_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/arena_pro_bottom_logo.png'
);

async function sendEmailIfConfigured(opts: {
  to?: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{
  deliveryStatus: PlayerNotification['deliveryStatus'];
  deliveryNote: string;
}> {
  const to = (opts.to || '').trim();
  if (!to || !isValidEmailAddress(to)) {
    return {
      deliveryStatus: 'no_email',
      deliveryNote: 'تم حفظ التنبيه داخل حساب اللاعب (لا يوجد بريد إلكتروني مسجل).',
    };
  }

  const wantsLogo =
    opts.html.includes('arena_pro_bottom_logo.png') || opts.html.includes(ARENA_LOGO_CID);
  const hasLogoOnDisk = wantsLogo && fs.existsSync(ARENA_LOGO_FILE_PATH);
  const preparedHtml = hasLogoOnDisk
    ? opts.html.replace(
        /(src=["'])(?:https?:\/\/[^"']*)?\/assets\/aistudio\/arena_pro_bottom_logo\.png(["'])/gi,
        `$1cid:${ARENA_LOGO_CID}$2`
      )
    : opts.html;

  const sender = getActiveSenderDetails();

  if (process.env.RESEND_API_KEY) {
    try {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const { error } = await resend.emails.send({
        from: sender.resendFrom,
        replyTo: sender.resendReplyTo,
        to: [to],
        subject: opts.subject,
        text: opts.text,
        html: preparedHtml,
        ...(hasLogoOnDisk
          ? {
              attachments: [
                {
                  filename: 'arena-pro-logo.png',
                  content: fs.readFileSync(ARENA_LOGO_FILE_PATH),
                  contentId: ARENA_LOGO_CID,
                },
              ],
            }
          : {}),
      });
      if (!error) {
        return {
          deliveryStatus: 'sent',
          deliveryNote: `تم إرسال البريد الإلكتروني من ${sender.resendReplyTo} إلى ${to} عبر Resend.`,
        };
      }
      return {
        deliveryStatus: 'failed',
        deliveryNote: `تم حفظ التنبيه بالمنصة، وتعذر الإرسال عبر Resend (${error.message || 'error'}).`,
      };
    } catch {
      return {
        deliveryStatus: 'failed',
        deliveryNote: 'تم حفظ التنبيه بالمنصة، وتعذر الاتصال بخدمة Resend.',
      };
    }
  }

  const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
  if (smtpHost && sender.smtpUser && process.env.SMTP_PASS) {
    try {
      const port = Number(process.env.SMTP_PORT) || 587;
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure: port === 465,
        auth: {
          user: sender.smtpUser,
          pass: process.env.SMTP_PASS,
        },
      });
      await transporter.sendMail({
        from: sender.fromDisplay,
        replyTo: sender.senderEmail,
        to,
        subject: opts.subject,
        text: opts.text,
        html: preparedHtml,
        ...(hasLogoOnDisk
          ? {
              attachments: [
                {
                  filename: 'arena-pro-logo.png',
                  path: ARENA_LOGO_FILE_PATH,
                  cid: ARENA_LOGO_CID,
                  contentDisposition: 'inline',
                },
              ],
            }
          : {}),
      });
      return {
        deliveryStatus: 'sent',
        deliveryNote: `تم إرسال البريد الإلكتروني من ${sender.senderEmail} إلى ${to} عبر Gmail SMTP.`,
      };
    } catch {
      return {
        deliveryStatus: 'failed',
        deliveryNote: 'تم حفظ التنبيه بالمنصة، وتعذر الإرسال عبر خادم Gmail SMTP.',
      };
    }
  }

  return {
    deliveryStatus: 'not_configured',
    deliveryNote: `تم حفظ التنبيه داخل حساب اللاعب مع رابط إرسال يدوي من ${sender.senderEmail}.`,
  };
}

function loadServerState(): PlatformState {
  const seed = createInitialState();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PlatformState>;
      const crashSeed = seed.games.find((g) => g.slug === 'ctr');
      const rawGames = Array.isArray(parsed.games) && parsed.games.length > 0 ? parsed.games : seed.games;
      const migratedGames = rawGames.filter((g) => (g.slug as string) !== 'pool8');
      if (crashSeed && !migratedGames.some((g) => g.slug === 'ctr')) {
        migratedGames.unshift(crashSeed);
      }
      const loadedTournaments = (
        Array.isArray(parsed.tournaments) ? parsed.tournaments : seed.tournaments
      ).map((t) => normalizeFinalRoundSingleMatch(t).tournament);

      return {
        ...seed,
        ...parsed,
        games: migratedGames.length > 0 ? migratedGames : seed.games,
        tournaments: loadedTournaments,
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : seed.submissions,
        liveFeed: filterOutDummyLiveFeed(
          Array.isArray(parsed.liveFeed) ? parsed.liveFeed : seed.liveFeed,
          loadedTournaments
        ),
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        friendMessages: Array.isArray(parsed.friendMessages) ? parsed.friendMessages : [],
        friendRequests: Array.isArray(parsed.friendRequests) ? parsed.friendRequests : [],
        friendsByUid: parsed.friendsByUid || {},
        profilesByUid: parsed.profilesByUid || {},
        activityByHandle: parsed.activityByHandle || {},
        adminHandles: sanitizeAdminEmailList(parsed.adminHandles),
        profile: parsed.profile ? { ...seed.profile, ...parsed.profile } : seed.profile,
        team: parsed.team ? { ...seed.team, ...parsed.team } : seed.team,
        emailServiceConfigured: isEmailServiceConfigured(),
        confirmedBookings: Array.isArray(parsed.confirmedBookings) ? parsed.confirmedBookings : [],
        paymentLogs: Array.isArray(parsed.paymentLogs) ? parsed.paymentLogs : [],
        friendDues: Array.isArray(parsed.friendDues) ? parsed.friendDues : [],
        discountCodes: Array.isArray(parsed.discountCodes) ? parsed.discountCodes : [],
        maintenanceMode: Boolean(parsed.maintenanceMode),
        maintenanceUpdatedAtMs: Number(parsed.maintenanceUpdatedAtMs) || 0,
        maintenanceEndsAtMs: Math.max(0, Number(parsed.maintenanceEndsAtMs) || 0),
        maintenanceDurationMs: Math.max(0, Number(parsed.maintenanceDurationMs) || 0),
        maintenanceShowPacman: parsed.maintenanceShowPacman !== false,
      };
    }
  } catch (err) {
    console.warn('[Arena Pro] Failed to read persisted state file, using seed:', err);
  }
  return {
    ...seed,
    adminHandles: [...BOOTSTRAPPED_ADMINS],
    emailServiceConfigured: isEmailServiceConfigured(),
    confirmedBookings: [],
    paymentLogs: [],
    friendDues: [],
    discountCodes: [],
    maintenanceMode: false,
    maintenanceUpdatedAtMs: 0,
    maintenanceEndsAtMs: 0,
    maintenanceDurationMs: 0,
    maintenanceShowPacman: true,
  };
}

let serverState: PlatformState = loadServerState();

function persistServerState(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    serverState.adminHandles = sanitizeAdminEmailList(serverState.adminHandles);
    serverState.emailServiceConfigured = isEmailServiceConfigured();
    fs.writeFileSync(STATE_FILE, JSON.stringify(serverState, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[Arena Pro] Unable to persist state to disk:', err);
  }
}

function isUserAdminIdentity(identity: { email?: string }): boolean {
  const email = normalizeEmail(identity.email);
  if (!email || !isValidEmailAddress(email)) return false;
  const allowed = new Set<string>(sanitizeAdminEmailList(serverState.adminHandles));
  return allowed.has(email);
}

function isRequestFromVerifiedAdmin(req: Request): string | null {
  const caller = getCallerFromRequest(req);
  if (!caller || !caller.emailVerified || !caller.email) {
    return null;
  }
  if (!isUserAdminIdentity({ email: caller.email })) {
    return null;
  }
  return caller.email;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  void verifyRequestAuth(req).then((caller) => {
    if (!caller) {
      res.status(401).json({
        error: 'يجب تسجيل الدخول بحساب الإدارة أولاً.',
      });
      return;
    }
    if (!caller.emailVerified || !caller.email || !isUserAdminIdentity({ email: caller.email })) {
      res.status(403).json({
        error: 'صلاحيات الإدارة مطلوبة لتنفيذ هذا الإجراء.',
      });
      return;
    }
    next();
  });
}

function isCallerAdmin(caller: VerifiedCaller | null): boolean {
  return Boolean(caller && caller.emailVerified && caller.email && isUserAdminIdentity({ email: caller.email }));
}

function hasValidInvoiceCapability(
  invoiceId?: unknown,
  invoiceRef?: unknown,
  expectedId?: string,
  expectedRef?: string
): boolean {
  const id = String(invoiceId || '').trim();
  const ref = String(invoiceRef || '').trim();
  if (!id || !ref) return false;
  if (expectedId && expectedRef) {
    return id === expectedId && ref === expectedRef;
  }
  return Boolean(findParticipantByInvoice(id, ref));
}

function maskPhoneNumber(raw?: string): string | undefined {
  const clean = String(raw || '').replace(/\D/g, '');
  if (!clean || clean.length < 4) return undefined;
  return `${clean.slice(0, 3)}****${clean.slice(-2)}`;
}

// Track live WebSocket connections:
// - wsPublicClients: unauthenticated sockets (only receive non-sensitive public events like maintenance updates)
// - wsClients: verified Firebase ID token sockets (receive chat & friend events)
const wsPublicClients = new Set<WebSocket>();
const wsClients = new Map<WebSocket, { uid: string; handle: string; emailVerified: boolean }>();

function isUidOnline(uid?: string): boolean {
  if (!uid) return false;
  for (const info of wsClients.values()) {
    if (info.uid === uid) return true;
  }
  return false;
}

function broadcastToUids(targetUids: string[], event: unknown): void {
  const uidSet = new Set(targetUids.filter(Boolean));
  const payload = JSON.stringify(event);
  for (const [sock, info] of wsClients.entries()) {
    if (sock.readyState === WebSocket.OPEN && uidSet.has(info.uid)) {
      try {
        sock.send(payload);
      } catch {
        // ignore socket send errors
      }
    }
  }
}

function broadcastToAuthenticated(event: unknown, requireVerifiedEmail = false): void {
  const payload = JSON.stringify(event);
  for (const [sock, info] of wsClients.entries()) {
    if (sock.readyState !== WebSocket.OPEN) continue;
    if (requireVerifiedEmail && !info.emailVerified) continue;
    try {
      sock.send(payload);
    } catch {
      // ignore socket send errors
    }
  }
}

function broadcastAll(event: unknown): void {
  const payload = JSON.stringify(event);
  const targets = new Set<WebSocket>([...wsPublicClients, ...wsClients.keys()]);
  for (const sock of targets) {
    if (sock.readyState === WebSocket.OPEN) {
      try {
        sock.send(payload);
      } catch {
        // ignore socket send errors
      }
    }
  }
}

function syncExpiredMaintenanceIfNeeded(): boolean {
  const endsAt = Number(serverState.maintenanceEndsAtMs) || 0;
  if (serverState.maintenanceMode && endsAt > 0 && Date.now() >= endsAt) {
    const nowMs = Date.now();
    serverState.maintenanceMode = false;
    serverState.maintenanceEndsAtMs = 0;
    serverState.maintenanceDurationMs = 0;
    serverState.maintenanceUpdatedAtMs = nowMs;
    persistServerState();
    broadcastAll({
      type: 'maintenance:updated',
      maintenanceMode: false,
      maintenanceEndsAtMs: 0,
      maintenanceDurationMs: 0,
      updatedAtMs: nowMs,
    });
    return true;
  }
  return false;
}

setInterval(() => {
  if (serverState.maintenanceMode && (serverState.maintenanceEndsAtMs || 0) > 0) {
    syncExpiredMaintenanceIfNeeded();
  }
}, 1000);

function getViewerFromRequest(req: Request): {
  uid?: string;
  handle?: string;
  email?: string;
  emailVerified: boolean;
} {
  const caller = getCallerFromRequest(req);
  if (!caller) {
    return { emailVerified: false };
  }
  const stored = serverState.profilesByUid?.[caller.uid];
  return {
    uid: caller.uid,
    handle: stored?.handle,
    email: caller.email || undefined,
    emailVerified: caller.emailVerified,
  };
}

function buildPublicGuestProfile(): PlayerProfile {
  return {
    id: 'guest',
    playerCode: 'ARENA-GUEST',
    displayName: 'لاعب ضيف',
    handle: 'Player_Guest',
    city: '',
    phoneOrDiscord: '',
    gameIds: { ctr: '', pool8: '', fc27: '' },
    registeredTournamentIds: [],
  };
}

function buildViewerState(viewer: {
  uid?: string;
  handle?: string;
  email?: string;
  emailVerified?: boolean;
}): PlatformState {
  syncExpiredMaintenanceIfNeeded();

  let scheduleStatusChanged = false;
  serverState.tournaments = (serverState.tournaments || []).map((t) => {
    const synced = syncTournamentScheduledStatuses(t);
    if (synced.changed) scheduleStatusChanged = true;
    return synced.tournament;
  });
  if (scheduleStatusChanged) {
    persistServerState();
  }

  const uid = (viewer.uid || '').trim();
  const isAuthenticated = Boolean(uid);
  const stored = isAuthenticated ? serverState.profilesByUid?.[uid] : undefined;
  const baseProfile: PlayerProfile = isAuthenticated
    ? {
        ...(stored || {
          id: uid,
          playerCode: generatePlayerCodeFromUid(uid),
          displayName: viewer.handle || 'لاعب',
          handle: viewer.handle || 'player',
          city: '',
          phoneOrDiscord: '',
          gameIds: { ctr: '', pool8: '', fc27: '' },
          registeredTournamentIds: [],
        }),
        id: uid,
      }
    : buildPublicGuestProfile();

  if (isAuthenticated && viewer.handle && !isPlaceholderHandle(viewer.handle) && !stored?.handle) {
    baseProfile.handle = viewer.handle.trim();
  }
  if (isAuthenticated && viewer.email && viewer.email.trim()) {
    baseProfile.email = viewer.email.trim();
  }
  if (isAuthenticated && !baseProfile.whatsappNumber && baseProfile.phoneOrDiscord) {
    const cleanPhone = sanitizeWhatsappInput(baseProfile.phoneOrDiscord);
    if (/\d{8,}/.test(cleanPhone)) {
      baseProfile.whatsappNumber = cleanPhone;
    }
  }
  if (isAuthenticated && isPlaceholderCode(baseProfile.playerCode)) {
    baseProfile.playerCode = generatePlayerCodeFromUid(uid);
  }

  // Strictly trust verified email token claims for admin privileges
  const isViewerAdmin =
    isAuthenticated &&
    Boolean(viewer.emailVerified) &&
    isUserAdminIdentity({
      email: viewer.email,
    });

  const viewerHandleKeys = new Set(
    isAuthenticated
      ? [
          normalizeKey(viewer.handle),
          normalizeKey(baseProfile.handle),
          normalizeKey(baseProfile.playerCode),
        ].filter(Boolean)
      : []
  );

  const sanitizedTournaments = (serverState.tournaments || []).map((t) => {
    const isFreeTourney = isFreeEntryFee(t.entryFee);
    const projectParticipant = (p: BracketParticipant | null): BracketParticipant | null => {
      if (!p) return null;
      const isOwner = isAuthenticated && Boolean(p.registeredByUid && p.registeredByUid === uid);
      const pendingTeamCount = !isFreeTourney ? getPendingTeamDuesCount(t.id, p.id) : 0;
      const base: BracketParticipant =
        isViewerAdmin || isOwner
          ? p
          : {
              ...p,
              email: undefined,
              payerPhone: undefined,
              paymentRef: undefined,
              feeVerificationNote: undefined,
              feeRejectionReason: undefined,
              paymentProofUrl: undefined,
              invoiceId: undefined,
              invoiceRef: undefined,
              invoiceCreatedAt: undefined,
              invoiceExpiresAt: undefined,
              appliedDiscountCode: undefined,
              appliedDiscountPercent: undefined,
              rosterMembers: p.rosterMembers
                ? p.rosterMembers.map((rm) => ({
                    ...rm,
                    email: undefined,
                    phone: undefined,
                    whatsappNumber: undefined,
                  }))
                : undefined,
            };
      if (pendingTeamCount > 0 && (isViewerAdmin || isOwner)) {
        return {
          ...base,
          feeStatus: 'pending' as FeeStatus,
          feeVerificationNote: `بانتظار سداد باقي أعضاء الفريق (${pendingTeamCount} حصة متبقية)`,
        };
      }
      if (pendingTeamCount > 0) {
        return {
          ...base,
          feeStatus: 'pending' as FeeStatus,
        };
      }
      return base;
    };

    return {
      ...t,
      rounds: (t.rounds || []).map((r) => ({
        ...r,
        matches: (r.matches || []).map((m) => ({
          ...m,
          participantA: projectParticipant(m.participantA),
          participantB: projectParticipant(m.participantB),
        })),
      })),
    };
  });

  if (!isAuthenticated) {
    return {
      games: serverState.games || [],
      tournaments: sanitizedTournaments,
      liveFeed: serverState.liveFeed || [],
      submissions: [],
      notifications: [],
      adminHandles: [],
      emailServiceConfigured: isEmailServiceConfigured(),
      fawaterakConfigured: isFawaterakConfigured(),
      sha7nawyConfigured: isSha7nawyConfigured(),
      confirmedBookings: [],
      paymentLogs: [],
      pendingDues: [],
      discountCodes: [],
      maintenanceMode: Boolean(serverState.maintenanceMode),
      maintenanceUpdatedAtMs: Number(serverState.maintenanceUpdatedAtMs) || 0,
      maintenanceEndsAtMs: Number(serverState.maintenanceEndsAtMs) || 0,
      maintenanceDurationMs: Number(serverState.maintenanceDurationMs) || 0,
      maintenanceShowPacman: serverState.maintenanceShowPacman !== false,
      isViewerAdmin: false,
      profile: baseProfile,
      friendMessages: [],
      friendRequests: [],
      team: {
        id: serverState.team?.id || 'team-main',
        name: serverState.team?.name || 'Arena Pro Squad',
        tag: serverState.team?.tag || 'ARP',
        captainName: '',
        inviteCode: '',
        members: [],
      },
    };
  }

  const rawFriends = serverState.friendsByUid?.[uid] || [];
  const enrichedFriends: TeamMember[] = rawFriends.map((f) => {
    const friendProfile = f.uid ? serverState.profilesByUid?.[f.uid] : undefined;
    const online = isUidOnline(f.uid);
    return {
      ...f,
      isOnline: online,
      lastActiveAt:
        friendProfile?.lastActiveAt ||
        serverState.activityByHandle?.[normalizeKey(f.handle)] ||
        f.lastActiveAt,
    };
  });

  const scopedMessages = (serverState.friendMessages || []).filter(
    (m) =>
      (Boolean(viewer.emailVerified) && m.channelId === 'team-group') ||
      m.senderUid === uid ||
      m.recipientUid === uid
  );

  const scopedRequests = (serverState.friendRequests || []).filter(
    (r) => r.fromUid === uid || r.toUid === uid
  );

  const pendingDues = findViewerPendingDues({
    uid,
    handle: baseProfile.handle,
    email: viewer.email,
  });

  const scopedPaymentLogs = isViewerAdmin
    ? serverState.paymentLogs || []
    : (serverState.paymentLogs || []).filter((log) => {
        if (log.uid && log.uid === uid) return true;
        if (Array.isArray(log.beneficiaryUids) && log.beneficiaryUids.includes(uid)) return true;
        if (log.payerUsername && viewerHandleKeys.has(normalizeKey(log.payerUsername))) return true;
        if (
          Array.isArray(log.beneficiaryHandles) &&
          log.beneficiaryHandles.some((h) => viewerHandleKeys.has(normalizeKey(h)))
        ) {
          return true;
        }
        return false;
      });

  const viewerEmailNorm = normalizeEmail(viewer.email || '');
  const viewerParticipantIds = new Set<string>();
  for (const t of serverState.tournaments || []) {
    for (const r of t.rounds || []) {
      for (const m of r.matches || []) {
        for (const side of [m.participantA, m.participantB]) {
          if (!side) continue;
          const isMember =
            (side.registeredByUid && side.registeredByUid === uid) ||
            (side.username && viewerHandleKeys.has(normalizeKey(side.username))) ||
            (side.teammateUsername && viewerHandleKeys.has(normalizeKey(side.teammateUsername))) ||
            (side.email && viewerEmailNorm && normalizeEmail(side.email) === viewerEmailNorm) ||
            (side.rosterMembers || []).some(
              (rm) =>
                (rm.username && viewerHandleKeys.has(normalizeKey(rm.username))) ||
                (rm.name && viewerHandleKeys.has(normalizeKey(rm.name)))
            );
          if (isMember) viewerParticipantIds.add(side.id);
        }
      }
    }
  }

  const scopedConfirmedBookings = isViewerAdmin
    ? serverState.confirmedBookings || []
    : (serverState.confirmedBookings || []).filter(
        (b) =>
          (b.participantId && viewerParticipantIds.has(b.participantId)) ||
          (b.username && viewerHandleKeys.has(normalizeKey(b.username)))
      );

  const scopedSubmissions = isViewerAdmin
    ? serverState.submissions || []
    : (serverState.submissions || []).filter((s) => {
        if (s.submittedByUid) return s.submittedByUid === uid;
        return Boolean(s.submittedBy && viewerHandleKeys.has(normalizeKey(s.submittedBy)));
      });

  const scopedNotifications = isViewerAdmin
    ? serverState.notifications || []
    : (serverState.notifications || []).filter((n) => {
        if (n.recipientUid && n.recipientUid === uid) return true;
        if (n.recipientEmail && viewerEmailNorm && normalizeEmail(n.recipientEmail) === viewerEmailNorm) {
          return true;
        }
        if (n.recipientHandle && viewerHandleKeys.has(normalizeKey(n.recipientHandle))) {
          return true;
        }
        if (n.participantId && viewerParticipantIds.has(n.participantId)) {
          return true;
        }
        return false;
      });

  // Explicitly construct response — never spread serverState (avoids leaking profilesByUid, friendsByUid, activityByHandle, friendDues)
  return {
    games: serverState.games || [],
    tournaments: sanitizedTournaments,
    liveFeed: serverState.liveFeed || [],
    submissions: scopedSubmissions,
    notifications: scopedNotifications,
    adminHandles: isViewerAdmin ? sanitizeAdminEmailList(serverState.adminHandles) : [],
    emailServiceConfigured: isEmailServiceConfigured(),
    fawaterakConfigured: isFawaterakConfigured(),
    sha7nawyConfigured: isSha7nawyConfigured(),
    confirmedBookings: scopedConfirmedBookings,
    paymentLogs: scopedPaymentLogs,
    pendingDues,
    discountCodes: isViewerAdmin ? serverState.discountCodes || [] : [],
    maintenanceMode: Boolean(serverState.maintenanceMode),
    maintenanceUpdatedAtMs: Number(serverState.maintenanceUpdatedAtMs) || 0,
    maintenanceEndsAtMs: Number(serverState.maintenanceEndsAtMs) || 0,
    maintenanceDurationMs: Number(serverState.maintenanceDurationMs) || 0,
    maintenanceShowPacman: serverState.maintenanceShowPacman !== false,
    isViewerAdmin,
    profile: baseProfile,
    friendMessages: scopedMessages,
    friendRequests: scopedRequests,
    team: {
      id: serverState.team?.id || 'team-main',
      name: serverState.team?.name || 'Arena Pro Squad',
      tag: serverState.team?.tag || 'ARP',
      inviteCode: serverState.team?.inviteCode || '',
      captainName: baseProfile.displayName || serverState.team?.captainName || '',
      members: enrichedFriends,
    },
  };
}

function extractCleanPayerPhone(raw?: unknown, fallbackRef?: string, profilePhone?: string): string {
  const candidates = [raw, fallbackRef, profilePhone];
  for (const c of candidates) {
    const clean = normalizeDigits(String(c || '')).replace(/[\s\-()]/g, '').trim();
    if (/^(010|011|012|015)\d{8}$/.test(clean)) {
      return clean;
    }
    if (/^(\+?20)?1[0125]\d{8}$/.test(clean)) {
      return '0' + clean.replace(/^\+?20/, '');
    }
  }
  const direct = normalizeDigits(String(raw || '')).replace(/[\s\-()]/g, '').trim();
  if (direct.length >= 6) return direct.slice(0, 24);
  const prof = normalizeDigits(String(profilePhone || '')).replace(/[\s\-()]/g, '').trim();
  if (prof.length >= 6) return prof.slice(0, 24);
  return 'غير محدد';
}

function resolveDirectoryProfileMatch(identifier: string): {
  uid?: string;
  handle: string;
  displayName: string;
  playerCode?: string;
} {
  const clean = String(identifier || '').trim().replace(/^@+/, '');
  const key = normalizeKey(clean);
  if (!key) {
    return { handle: '', displayName: '' };
  }
  const profiles = Object.values(serverState.profilesByUid || {});
  const matched =
    profiles.find(
      (p) =>
        p.id === clean ||
        normalizeKey(p.handle) === key ||
        normalizeKey(p.playerCode) === key ||
        (p.email && normalizeKey(p.email) === key)
    ) ||
    (serverState.profile.id === clean ||
    normalizeKey(serverState.profile.handle) === key ||
    normalizeKey(serverState.profile.playerCode) === key
      ? serverState.profile
      : undefined);

  if (matched) {
    return {
      uid: matched.id,
      handle: matched.handle || clean,
      displayName: matched.displayName || matched.handle || clean,
      playerCode: matched.playerCode,
    };
  }
  return {
    handle: clean,
    displayName: clean,
  };
}

function findViewerPendingDues(viewer: {
  uid?: string;
  handle?: string;
  email?: string;
}): FriendFeeDue[] {
  const uid = String(viewer.uid || '').trim();
  const profile = uid ? serverState.profilesByUid?.[uid] : undefined;
  const keys = new Set(
    [
      normalizeKey(viewer.handle),
      normalizeKey(profile?.handle),
      normalizeKey(profile?.playerCode),
      normalizeKey(viewer.email || profile?.email),
    ].filter((k) => Boolean(k) && !isPlaceholderHandle(k) && !isPlaceholderCode(k))
  );

  return (serverState.friendDues || []).filter((due) => {
    if (due.status !== 'pending') return false;
    if (uid && due.debtorUid && due.debtorUid === uid) return true;
    if (keys.size > 0 && keys.has(normalizeKey(due.debtorHandle))) return true;
    return false;
  });
}

function getPendingTeamDuesCount(tournamentId: string, participantId: string): number {
  return (serverState.friendDues || []).filter(
    (d) =>
      d.tournamentId === tournamentId &&
      d.participantId === participantId &&
      d.status !== 'paid'
  ).length;
}

function hasPendingTeamDues(tournamentId: string, participantId: string): boolean {
  return getPendingTeamDuesCount(tournamentId, participantId) > 0;
}

function assertFullTeamCoverageForNewRegistration(
  rawCoverage: unknown,
  modeTag: MatchFormatTag,
  entryFee?: string
): string | null {
  if (modeTag !== '1v1' && !isFreeEntryFee(entryFee) && rawCoverage === 'self_only') {
    return 'التسجيل في بطولات الفرق يتطلب سداد رسوم الفريق بالكامل دفعة واحدة لضمان دفع جميع الأعضاء (غير متاح الدفع فردياً واحد و واحد).';
  }
  return null;
}

function ensureConfirmedBookingForParticipant(opts: {
  bookingId?: string;
  tournament: Tournament;
  participant: BracketParticipant;
  amountNumeric: number;
  paymentMethod: PaymentMethod;
  fawaterakInvoiceId?: string | number;
  fawaterakInvoiceKey?: string;
  sha7nawyTransactionId?: string;
  referenceNumber?: string;
  confirmedAt: string;
}): ConfirmedBookingRecord {
  const bookingId =
    opts.bookingId || `bk_${opts.tournament.id}_${opts.participant.id}`;
  const record: ConfirmedBookingRecord = {
    bookingId,
    tournamentId: opts.tournament.id,
    tournamentTitle: opts.tournament.title,
    participantId: opts.participant.id,
    customerName:
      opts.participant.teamName || opts.participant.name || opts.participant.username,
    username: opts.participant.username,
    groupName: opts.participant.groupName,
    amountNumeric: opts.amountNumeric,
    currency: 'EGP',
    paymentMethod: opts.paymentMethod,
    ...(opts.fawaterakInvoiceId !== undefined
      ? { fawaterakInvoiceId: opts.fawaterakInvoiceId }
      : {}),
    ...(opts.fawaterakInvoiceKey ? { fawaterakInvoiceKey: opts.fawaterakInvoiceKey } : {}),
    ...(opts.sha7nawyTransactionId ? { sha7nawyTransactionId: opts.sha7nawyTransactionId } : {}),
    ...(opts.referenceNumber ? { referenceNumber: opts.referenceNumber } : {}),
    confirmedAt: opts.confirmedAt,
  };
  serverState.confirmedBookings = [
    record,
    ...(serverState.confirmedBookings || []).filter(
      (b) =>
        b.bookingId !== bookingId &&
        !(
          b.tournamentId === opts.tournament.id &&
          b.participantId === opts.participant.id &&
          b.referenceNumber === opts.referenceNumber
        )
    ),
  ].slice(0, 500);
  return record;
}

function recordPaymentLog(
  entry: Omit<PaymentLogRecord, 'id' | 'invoiceTitle'> & { id?: string; invoiceTitle?: string }
): PaymentLogRecord {
  const existing = (serverState.paymentLogs || []).find(
    (item) =>
      (entry.orderId && item.orderId === entry.orderId) ||
      (entry.reference && item.reference === entry.reference && item.coverageMode === entry.coverageMode) ||
      (entry.participantId &&
        entry.coverageMode !== 'friend_due' &&
        item.participantId === entry.participantId &&
        item.coverageMode !== 'friend_due' &&
        item.uid === entry.uid)
  );

  const record: PaymentLogRecord = {
    ...(existing || {}),
    ...entry,
    id: existing?.id || entry.id || `pay_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    invoiceTitle: entry.invoiceTitle || `Arena Pro لبطولة ${entry.tournamentTitle}`,
  };

  serverState.paymentLogs = [
    record,
    ...(serverState.paymentLogs || []).filter((item) => item.id !== record.id),
  ].slice(0, 500);
  return record;
}

function createFriendDuesForParticipant(opts: {
  tournament: Tournament;
  participant: BracketParticipant;
  captainUid: string;
  captainName: string;
  captainHandle: string;
  roster: TeamRosterMember[];
  splitShareAmount: number;
}): FriendFeeDue[] {
  const friends = opts.roster.slice(1);
  if (friends.length === 0 || opts.splitShareAmount <= 0) return [];
  const created: FriendFeeDue[] = [];
  const nowIso = new Date().toISOString();

  for (const friend of friends) {
    const identifier = String(friend.username || friend.name || '').trim();
    if (!identifier) continue;
    const match = resolveDirectoryProfileMatch(identifier);
    if (
      (match.uid && match.uid === opts.captainUid) ||
      normalizeKey(match.handle) === normalizeKey(opts.captainHandle)
    ) {
      continue;
    }

    const alreadyExists = (serverState.friendDues || []).some(
      (d) =>
        d.participantId === opts.participant.id &&
        d.tournamentId === opts.tournament.id &&
        ((match.uid && d.debtorUid === match.uid) ||
          normalizeKey(d.debtorHandle) === normalizeKey(match.handle))
    );
    if (alreadyExists) continue;

    const due: FriendFeeDue = {
      id: `due_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      tournamentId: opts.tournament.id,
      tournamentTitle: opts.tournament.title,
      participantId: opts.participant.id,
      invoiceId: opts.participant.invoiceId,
      invoiceRef: opts.participant.invoiceRef,
      captainUid: opts.captainUid,
      captainName: opts.captainName,
      captainHandle: opts.captainHandle,
      debtorUid: match.uid,
      debtorHandle: match.handle,
      debtorName: match.displayName || friend.name || match.handle,
      amountNumeric: opts.splitShareAmount,
      currency: 'EGP',
      status: 'pending',
      createdAt: nowIso,
    };
    created.push(due);
  }

  if (created.length > 0) {
    serverState.friendDues = [...created, ...(serverState.friendDues || [])].slice(0, 500);
    const targetUids = created.map((d) => d.debtorUid).filter((x): x is string => Boolean(x));
    if (targetUids.length > 0) {
      broadcastToUids(targetUids, {
        type: 'friend_due_created',
        dues: created,
      });
    } else {
      broadcastAll({ type: 'friend_due_created' });
    }
  }
  return created;
}

function settleFriendDue(opts: {
  dueId: string;
  payerName: string;
  payerPhone: string;
  paymentMethod: PaymentMethod;
  paymentRef?: string;
  walletSubMethod?: 'vf_cash' | 'or_cash' | 'et_cash';
  orderId?: string;
  amountOverride?: number;
}): { due: FriendFeeDue; paymentLog: PaymentLogRecord; confirmedBooking?: ConfirmedBookingRecord } {
  const dues = serverState.friendDues || [];
  const idx = dues.findIndex((d) => d.id === opts.dueId);
  if (idx === -1) {
    throw new Error('المستحق المالي غير موجود.');
  }
  const existing = dues[idx];
  const nowIso = new Date().toISOString();
  const effectiveAmount =
    typeof opts.amountOverride === 'number' && opts.amountOverride >= 0
      ? opts.amountOverride
      : existing.amountNumeric;
  const updatedDue: FriendFeeDue = {
    ...existing,
    status: 'paid',
    paidAt: nowIso,
    paidByName: opts.payerName,
    paidByPhone: opts.payerPhone,
    paymentMethod: opts.paymentMethod,
    paymentRef: opts.paymentRef,
  };
  serverState.friendDues = dues.map((d, i) => (i === idx ? updatedDue : d));

  let confirmedBooking: ConfirmedBookingRecord | undefined;
  const tIdx = serverState.tournaments.findIndex((t) => t.id === updatedDue.tournamentId);
  if (tIdx !== -1) {
    const t = serverState.tournaments[tIdx];
    const p = getAllParticipantsFromTournament(t).find((item) => item.id === updatedDue.participantId);
    if (p) {
      confirmedBooking = ensureConfirmedBookingForParticipant({
        bookingId: opts.orderId || `bk_due_${updatedDue.id}`,
        tournament: t,
        participant: p,
        amountNumeric: effectiveAmount,
        paymentMethod: opts.paymentMethod,
        referenceNumber: opts.paymentRef,
        confirmedAt: nowIso,
      });
      const remainingForTeam = (serverState.friendDues || []).filter(
        (d) =>
          d.participantId === updatedDue.participantId &&
          d.tournamentId === updatedDue.tournamentId &&
          d.status !== 'paid'
      );
      if (remainingForTeam.length === 0) {
        serverState.tournaments[tIdx] = updateParticipantEverywhere(t, {
          ...p,
          feeStatus: p.feeStatus === 'waived' ? 'waived' : 'paid',
          feeVerificationState: p.feeVerificationState || 'auto_verified',
          feeConfirmedAt: p.feeConfirmedAt || nowIso,
          feeVerificationNote: 'تم سداد حصص جميع أعضاء الفريق بالكامل ✓',
        });
      }

      if (updatedDue.debtorUid) {
        const dp = serverState.profilesByUid?.[updatedDue.debtorUid];
        if (dp) {
          serverState.profilesByUid = {
            ...(serverState.profilesByUid || {}),
            [updatedDue.debtorUid]: {
              ...dp,
              registeredTournamentIds: Array.from(
                new Set([...(dp.registeredTournamentIds || []), t.id])
              ),
            },
          };
        }
      }
    }
  }

  const paymentLog = recordPaymentLog({
    orderId: opts.orderId,
    reference: opts.paymentRef,
    invoiceId: updatedDue.invoiceId,
    invoiceRef: updatedDue.invoiceRef,
    tournamentId: updatedDue.tournamentId,
    tournamentTitle: updatedDue.tournamentTitle,
    participantId: updatedDue.participantId,
    uid: updatedDue.debtorUid,
    payerName: opts.payerName || updatedDue.debtorName,
    payerUsername: updatedDue.debtorHandle,
    payerPhone: opts.payerPhone,
    beneficiaryHandles: [updatedDue.debtorHandle],
    beneficiaryUids: updatedDue.debtorUid ? [updatedDue.debtorUid] : [],
    amountNumeric: effectiveAmount,
    currency: updatedDue.currency || 'EGP',
    paymentMethod: opts.paymentMethod,
    walletSubMethod: opts.walletSubMethod,
    coverageMode: 'friend_due',
    status: 'paid',
    invoiceTitle: `Arena Pro لبطولة ${updatedDue.tournamentTitle}`,
    bookingConfirmed: true,
    createdAt: nowIso,
    confirmedAt: nowIso,
  });

  if (updatedDue.debtorUid) {
    broadcastToUids([updatedDue.debtorUid], {
      type: 'friend_due_settled',
      dueId: updatedDue.id,
    });
  }

  return { due: updatedDue, paymentLog, confirmedBooking };
}

function getChatContactsForUid(viewerUid: string) {
  const map = new Map<
    string,
    {
      uid: string;
      handle: string;
      displayName: string;
      isOnline?: boolean;
      lastActiveAt?: string;
      isFriend?: boolean;
    }
  >();

  const friends = serverState.friendsByUid?.[viewerUid] || [];
  for (const f of friends) {
    if (!f.uid || f.uid === viewerUid) continue;
    const fp = serverState.profilesByUid?.[f.uid];
    map.set(f.uid, {
      uid: f.uid,
      handle: f.handle,
      displayName: f.name || f.handle,
      isOnline: isUidOnline(f.uid),
      lastActiveAt:
        fp?.lastActiveAt || serverState.activityByHandle?.[normalizeKey(f.handle)] || f.lastActiveAt,
      isFriend: true,
    });
  }

  for (const m of serverState.friendMessages || []) {
    if (m.channelId === 'team-group') continue;
    const peerUid =
      m.senderUid === viewerUid
        ? m.recipientUid
        : m.recipientUid === viewerUid
        ? m.senderUid
        : '';
    const peerHandle = m.senderUid === viewerUid ? m.recipientHandle : m.senderHandle;
    const peerName = m.senderUid === viewerUid ? m.recipientHandle : m.senderName;
    if (peerUid && peerUid !== viewerUid && !map.has(peerUid)) {
      map.set(peerUid, {
        uid: peerUid,
        handle: peerHandle || peerUid,
        displayName: peerName || peerHandle || peerUid,
        isOnline: isUidOnline(peerUid),
        isFriend: false,
      });
    }
  }

  return Array.from(map.values());
}

function lookupPlayerOnServer(rawQuery: string): {
  uid: string;
  handle: string;
  playerCode: string;
  displayName: string;
  isOnline: boolean;
  lastActiveAt?: string;
} | null {
  const q = normalizeKey(extractScannedIdentifier(rawQuery));
  if (!q || isPlaceholderHandle(q) || isPlaceholderCode(q)) return null;

  const candidates: PlayerProfile[] = [
    ...Object.values(serverState.profilesByUid || {}),
    serverState.profile,
  ].filter(Boolean);

  for (const p of candidates) {
    if (isPlaceholderHandle(p.handle)) continue;
    if (
      normalizeKey(p.handle) === q ||
      normalizeKey(p.playerCode) === q ||
      normalizeKey(p.displayName) === q
    ) {
      return {
        uid: p.id,
        handle: p.handle,
        playerCode: p.playerCode || generatePlayerCodeFromUid(p.id),
        displayName: p.displayName || p.handle,
        isOnline: isUidOnline(p.id),
        lastActiveAt: p.lastActiveAt,
      };
    }
  }

  for (const t of serverState.tournaments || []) {
    const candidateParticipants: BracketParticipant[] = [];
    for (const r of t.rounds || []) {
      for (const m of r.matches || []) {
        if (m.participantA) candidateParticipants.push(m.participantA);
        if (m.participantB) candidateParticipants.push(m.participantB);
      }
    }

    for (const p of candidateParticipants) {
      if (!p || p.isDummy) continue;
      if (normalizeKey(p.username) === q || normalizeKey(p.name) === q) {
        const uid = p.registeredByUid || p.id;
        return {
          uid,
          handle: p.username,
          playerCode: generatePlayerCodeFromUid(uid),
          displayName: p.name || p.username,
          isOnline: isUidOnline(uid),
        };
      }
      if (p.teammateUsername && normalizeKey(p.teammateUsername) === q) {
        const mateHandle = p.teammateUsername.trim().replace(/^@+/, '');
        const mateUid = `p-${normalizeKey(mateHandle)}`;
        return {
          uid: mateUid,
          handle: mateHandle,
          playerCode: generatePlayerCodeFromUid(mateUid),
          displayName: mateHandle,
          isOnline: isUidOnline(mateUid),
        };
      }
      for (const rm of p.rosterMembers || []) {
        const rmHandle = (rm.username || '').trim().replace(/^@+/, '');
        if (
          (rmHandle && normalizeKey(rmHandle) === q) ||
          (rm.name && normalizeKey(rm.name) === q)
        ) {
          const resolvedHandle = rmHandle || p.username;
          const rmUid = `p-${normalizeKey(resolvedHandle)}`;
          return {
            uid: rmUid,
            handle: resolvedHandle,
            playerCode: generatePlayerCodeFromUid(rmUid),
            displayName: rm.name || resolvedHandle,
            isOnline: isUidOnline(rmUid),
          };
        }
      }
    }
  }

  return null;
}

function validateAndNormalizeTeamRoster(opts: {
  members?: TeamRosterMember[];
  requiredSize: number;
  modeTag: MatchFormatTag;
  captainUid: string;
  cleanCaptainUsername: string;
  captainDisplayName?: string;
}): { ok: true; roster: TeamRosterMember[] } | { ok: false; error: string } {
  const { requiredSize, modeTag, captainUid, cleanCaptainUsername, captainDisplayName } = opts;
  const rawMembers = Array.isArray(opts.members) ? opts.members : [];
  const captainEntry: TeamRosterMember = {
    name: (rawMembers[0]?.name || captainDisplayName || cleanCaptainUsername).trim(),
    username: cleanCaptainUsername,
    role: rawMembers[0]?.role || 'قائد الفريق',
  };

  if (requiredSize <= 1) {
    return { ok: true, roster: [captainEntry] };
  }

  const trimmed = rawMembers
    .slice(0, requiredSize)
    .map((m) => ({
      name: String(m?.name || '').trim(),
      username: String(m?.username || '').trim().replace(/^@+/, ''),
      role: m?.role,
    }))
    .filter((m) => Boolean(m.username || m.name));

  if (trimmed.length < requiredSize) {
    return {
      ok: false,
      error: `لا يمكن الدخول منفرداً في بطولات ${modeTag} — يجب إدخال ${requiredSize} لاعبين مسجلين لاكتمال الفريق.`,
    };
  }

  const captainDirectory = lookupPlayerOnServer(cleanCaptainUsername);
  const seenUids = new Set<string>(
    [captainUid, captainDirectory?.uid].filter((x): x is string => Boolean(x))
  );
  const seenHandles = new Set<string>(
    [normalizeKey(cleanCaptainUsername), normalizeKey(captainDirectory?.handle)].filter(Boolean)
  );

  const normalizedRoster: TeamRosterMember[] = [captainEntry];
  for (let i = 1; i < requiredSize; i++) {
    const member = trimmed[i];
    const identifier = member.username || member.name;
    if (!identifier || isPlaceholderHandle(identifier) || isPlaceholderCode(identifier)) {
      return {
        ok: false,
        error: `ممنوع الدخول مع لاعب عشوائي أو غير معروف — يرجى إدخال يوزر نيم أو ID صحيح للاعب #${i + 1}.`,
      };
    }

    const match = lookupPlayerOnServer(identifier);
    if (!match || !match.handle || isPlaceholderHandle(match.handle)) {
      return {
        ok: false,
        error: `ممنوع الدخول مع لاعب عشوائي أو غير مسجل — "${identifier}" غير مسجل في المنصة. يجب اختيار لاعب مسجل ومعروف.`,
      };
    }

    const matchKey = normalizeKey(match.handle);
    if (seenUids.has(match.uid) || seenHandles.has(matchKey)) {
      return {
        ok: false,
        error: 'لا يمكن تكرار نفس اللاعب أو إدخال نفسك كشريك في الفريق — يجب اختيار لاعبين مختلفين مسجلين.',
      };
    }

    seenUids.add(match.uid);
    seenHandles.add(matchKey);
    normalizedRoster.push({
      name: match.displayName || member.name || match.handle,
      username: match.handle,
      role: member.role || (modeTag === '2v2' ? 'شريك 2v2' : `لاعب #${i + 1}`),
    });
  }

  return { ok: true, roster: normalizedRoster };
}

function normalizeDiscountCode(raw?: unknown): string {
  return normalizeDigits(String(raw || ''))
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

function generateUniqueDiscountCode(discountPercent: number, prefix?: string): string {
  const existing = new Set(
    (serverState.discountCodes || []).map((c) => normalizeDiscountCode(c.code))
  );
  const cleanPrefix = normalizeDiscountCode(prefix || 'ARENA').slice(0, 10) || 'ARENA';
  for (let i = 0; i < 20; i++) {
    const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `${cleanPrefix}-${discountPercent}-${rand}`;
    if (!existing.has(candidate)) return candidate;
  }
  return `${cleanPrefix}-${discountPercent}-${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

function resolveDiscountForBaseAmount(opts: {
  rawCode?: unknown;
  tournamentId?: string;
  baseAmount: number;
}):
  | {
      used: false;
      originalAmount: number;
      discountPercent: 0;
      discountAmount: 0;
      finalAmount: number;
    }
  | {
      used: true;
      record: DiscountCodeRecord;
      originalAmount: number;
      discountPercent: number;
      discountAmount: number;
      finalAmount: number;
    }
  | { error: string } {
  const code = normalizeDiscountCode(opts.rawCode);
  if (!code) {
    return {
      used: false,
      originalAmount: opts.baseAmount,
      discountPercent: 0,
      discountAmount: 0,
      finalAmount: opts.baseAmount,
    };
  }

  const record = (serverState.discountCodes || []).find(
    (item) => normalizeDiscountCode(item.code) === code
  );
  if (!record) {
    return { error: 'كود الخصم غير صحيح أو غير موجود.' };
  }
  if (!record.active) {
    return { error: 'هذا الكود معطّل حالياً من قبل الإدارة.' };
  }
  if (
    typeof record.maxUses === 'number' &&
    record.maxUses > 0 &&
    record.usedCount >= record.maxUses
  ) {
    return { error: 'تم استنفاد الحد الأقصى لاستخدام هذا الكود.' };
  }
  if (
    record.tournamentId &&
    opts.tournamentId &&
    record.tournamentId !== opts.tournamentId
  ) {
    return { error: 'هذا الكود مخصص لبطولة أخرى ولا ينطبق على هذه البطولة.' };
  }

  const calc = applyPercentageDiscount(opts.baseAmount, record.discountPercent);
  return {
    used: true,
    record,
    ...calc,
  };
}

function consumeDiscountCodeUsage(rawCode?: string): void {
  const code = normalizeDiscountCode(rawCode);
  if (!code) return;
  const list = serverState.discountCodes || [];
  const idx = list.findIndex((c) => normalizeDiscountCode(c.code) === code);
  if (idx === -1) return;
  const current = list[idx];
  const nextCount = (current.usedCount || 0) + 1;
  const shouldRemainActive =
    typeof current.maxUses === 'number' && current.maxUses > 0
      ? nextCount < current.maxUses
      : current.active;
  serverState.discountCodes = list.map((item, i) =>
    i === idx ? { ...item, usedCount: nextCount, active: shouldRemainActive } : item
  );
}

function getGroupSeatsMapFromTournament(t: Tournament) {
  const groupsOrder = getGroupsForTournament(t);
  const groupSeatsMap = new Map<string, (BracketParticipant | null)[]>();
  for (const gn of groupsOrder) {
    groupSeatsMap.set(gn, [null, null, null, null]);
  }
  const round0 = t.rounds[0];
  if (round0) {
    for (const m of round0.matches) {
      const gn = groupsOrder.includes(m.groupName) ? m.groupName : groupsOrder[0];
      const seats = groupSeatsMap.get(gn) || [null, null, null, null];
      if (m.participantA && typeof m.seatA === 'number' && m.seatA >= 0 && m.seatA < 4) {
        seats[m.seatA] = m.participantA;
      } else if (m.participantA && !seats.some((s) => s?.id === m.participantA?.id)) {
        const freeIdx = seats.findIndex((s) => s === null);
        if (freeIdx !== -1) seats[freeIdx] = m.participantA;
      }
      if (m.participantB && typeof m.seatB === 'number' && m.seatB >= 0 && m.seatB < 4) {
        seats[m.seatB] = m.participantB;
      } else if (m.participantB && !seats.some((s) => s?.id === m.participantB?.id)) {
        const freeIdx = seats.findIndex((s) => s === null);
        if (freeIdx !== -1) seats[freeIdx] = m.participantB;
      }
      groupSeatsMap.set(gn, seats);
    }
  }
  return { groupsOrder, groupSeatsMap };
}

function getAllParticipantsFromTournament(t: Tournament): BracketParticipant[] {
  const seen = new Map<string, BracketParticipant>();
  for (const r of t.rounds || []) {
    for (const m of r.matches || []) {
      if (m.participantA && !seen.has(m.participantA.id)) {
        seen.set(m.participantA.id, m.participantA);
      }
      if (m.participantB && !seen.has(m.participantB.id)) {
        seen.set(m.participantB.id, m.participantB);
      }
    }
  }
  return Array.from(seen.values());
}

function updateParticipantEverywhere(
  t: Tournament,
  updatedParticipant: BracketParticipant
): Tournament {
  const nextRounds = t.rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => ({
      ...m,
      participantA:
        m.participantA?.id === updatedParticipant.id ? updatedParticipant : m.participantA,
      participantB:
        m.participantB?.id === updatedParticipant.id ? updatedParticipant : m.participantB,
    })),
  }));
  return { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
}

function resolveProfileByIdentifier(identifier?: string): PlayerProfile | null {
  const key = normalizeKey(identifier);
  if (!key) return null;
  if (serverState.profilesByUid?.[identifier || '']) {
    return serverState.profilesByUid[identifier || ''];
  }
  const emailKey = normalizeEmail(identifier || '');
  for (const prof of Object.values(serverState.profilesByUid || {})) {
    if (!prof) continue;
    if (
      normalizeKey(prof.id) === key ||
      normalizeKey(prof.handle) === key ||
      normalizeKey(prof.playerCode) === key ||
      normalizeKey(prof.displayName) === key ||
      (emailKey && prof.email && normalizeEmail(prof.email) === emailKey)
    ) {
      return prof;
    }
  }
  return null;
}

function resolveParticipantEmail(player: BracketParticipant | null): string {
  if (!player) return '';
  if (player.email && isValidEmailAddress(player.email)) return player.email.trim();
  if (player.registeredByUid) {
    const byUid = serverState.profilesByUid?.[player.registeredByUid]?.email;
    if (byUid && isValidEmailAddress(byUid)) return byUid.trim();
  }
  if (player.username) {
    const prof = resolveProfileByIdentifier(player.username);
    if (prof?.email && isValidEmailAddress(prof.email)) {
      return prof.email.trim();
    }
  }
  return '';
}

interface ResolvedTeamRecipient {
  name: string;
  username?: string;
  uid?: string;
  email: string;
}

function resolveParticipantMemberRecipients(
  player: BracketParticipant | null
): ResolvedTeamRecipient[] {
  if (!player || player.isDummy) return [];
  const recipients: ResolvedTeamRecipient[] = [];
  const seenEmails = new Set<string>();
  const seenHandles = new Set<string>();

  const pushRecipient = (candidate: {
    name?: string;
    username?: string;
    uid?: string;
    email?: string;
  }) => {
    const cleanEmail =
      candidate.email && isValidEmailAddress(candidate.email) ? candidate.email.trim() : '';
    const emailNorm = cleanEmail ? normalizeEmail(cleanEmail) : '';
    const handleNorm = normalizeKey(candidate.username || candidate.name);
    if (emailNorm && seenEmails.has(emailNorm)) return;
    if (!emailNorm && handleNorm && seenHandles.has(handleNorm)) return;
    if (!candidate.name && !candidate.username && !cleanEmail) return;
    if (emailNorm) seenEmails.add(emailNorm);
    if (handleNorm) seenHandles.add(handleNorm);
    recipients.push({
      name: (candidate.name || candidate.username || player.name).trim(),
      username: candidate.username?.trim() || undefined,
      uid: candidate.uid?.trim() || undefined,
      email: cleanEmail,
    });
  };

  // 1. Captain / primary registrant
  const captainProf =
    (player.registeredByUid && serverState.profilesByUid?.[player.registeredByUid]) ||
    resolveProfileByIdentifier(player.username) ||
    resolveProfileByIdentifier(player.email);
  pushRecipient({
    name: captainProf?.displayName || player.name,
    username: player.username || captainProf?.handle,
    uid: player.registeredByUid || captainProf?.id,
    email:
      (player.email && isValidEmailAddress(player.email) ? player.email : '') ||
      captainProf?.email ||
      resolveParticipantEmail(player),
  });

  // 2. Teammate username (2v2 / quick invite)
  if (player.teammateUsername) {
    const mateProf = resolveProfileByIdentifier(player.teammateUsername);
    pushRecipient({
      name: mateProf?.displayName || player.teammateUsername,
      username: mateProf?.handle || player.teammateUsername,
      uid: mateProf?.id,
      email: mateProf?.email,
    });
  }

  // 3. Full roster members (2v2 / 4v4)
  for (const rm of player.rosterMembers || []) {
    if (!rm) continue;
    const rmProf =
      resolveProfileByIdentifier(rm.username) || resolveProfileByIdentifier(rm.name);
    pushRecipient({
      name: rmProf?.displayName || rm.name || rm.username,
      username: rm.username || rmProf?.handle,
      uid: rmProf?.id,
      email: rmProf?.email,
    });
  }

  return recipients;
}

function collectTeamScheduledFixtures(
  tournament: Tournament,
  participantId: string,
  includeMatchIds?: Set<string>
): { participant: BracketParticipant | null; fixtures: ScheduledFixtureMatchItem[] } {
  let foundParticipant: BracketParticipant | null = null;
  const seenMatchIds = new Set<string>();
  const collected: { item: ScheduledFixtureMatchItem; sortRound: number; sortMatch: number }[] = [];

  for (const r of tournament.rounds || []) {
    for (const m of r.matches || []) {
      const isA = m.participantA?.id === participantId;
      const isB = m.participantB?.id === participantId;
      if (!isA && !isB) continue;
      if (!foundParticipant) {
        foundParticipant = isA ? m.participantA : m.participantB;
      }
      if (seenMatchIds.has(m.id)) continue;

      const hasSchedule = Boolean(m.scheduledAt && m.scheduledAt !== 'لم يتحدد');
      if (!hasSchedule && !includeMatchIds?.has(m.id)) continue;

      seenMatchIds.add(m.id);
      const selfSide = isA ? m.participantA : m.participantB;
      const oppSide = isA ? m.participantB : m.participantA;
      const teamAName = m.participantA?.name || 'بانتظار المتأهل';
      const teamBName = m.participantB?.name || 'بانتظار المتأهل';
      const opponentName = oppSide?.name || 'بانتظار المتأهل';

      const computedMs =
        typeof m.scheduledAtMs === 'number' && Number.isFinite(m.scheduledAtMs)
          ? m.scheduledAtMs
          : m.scheduledDate
          ? new Date(`${m.scheduledDate}T12:00:00`).getTime()
          : undefined;

      collected.push({
        item: {
          matchId: m.id,
          matchNumber: m.matchNumber,
          roundName: r.nameAr,
          groupName: m.groupName || selfSide?.groupName || 'عام',
          leg: m.leg,
          teamAName,
          teamBName,
          opponentName,
          scheduledAt: m.scheduledAt || 'لم يتحدد',
          scheduledDate: m.scheduledDate,
          scheduledTime: m.scheduledTime,
          scheduledPeriod: m.scheduledPeriod,
          scheduledDay: m.scheduledDay,
          scheduledAtMs: Number.isFinite(computedMs) ? computedMs : undefined,
          status: m.status,
          isNextUpcoming: false,
        },
        sortRound: r.roundIndex,
        sortMatch: m.matchNumber,
      });
    }
  }

  collected.sort((a, b) => {
    const aMs = a.item.scheduledAtMs ?? Number.MAX_SAFE_INTEGER;
    const bMs = b.item.scheduledAtMs ?? Number.MAX_SAFE_INTEGER;
    if (aMs !== bMs) return aMs - bMs;
    const aDate = a.item.scheduledDate || '9999-99-99';
    const bDate = b.item.scheduledDate || '9999-99-99';
    if (aDate !== bDate) return aDate.localeCompare(bDate);
    if (a.sortRound !== b.sortRound) return a.sortRound - b.sortRound;
    return a.sortMatch - b.sortMatch;
  });

  const fixtures = collected.map((entry) => entry.item);
  const nextIdx = fixtures.findIndex((fx) => fx.status !== 'completed');
  if (nextIdx !== -1) {
    fixtures[nextIdx] = { ...fixtures[nextIdx], isNextUpcoming: true };
  }

  return { participant: foundParticipant, fixtures };
}

async function dispatchTeamFixtureSchedules(opts: {
  tournament: Tournament;
  gameName: string;
  participantIds: string[];
  includeMatchIds?: Set<string>;
  appUrl?: string;
}): Promise<{
  sentCount: number;
  recipientsCount: number;
  teamsCount: number;
  mailtoLinks: { name: string; email: string; url: string }[];
  emailTargets: { name: string; email: string; subject: string; text: string; html: string }[];
  notifications: PlayerNotification[];
}> {
  const uniqueIds = Array.from(new Set(opts.participantIds.filter(Boolean)));
  const mailtoLinks: { name: string; email: string; url: string }[] = [];
  const emailTargets: {
    name: string;
    email: string;
    subject: string;
    text: string;
    html: string;
  }[] = [];
  const notifications: PlayerNotification[] = [];
  const seenTargetEmails = new Set<string>();
  const sender = getActiveSenderDetails();
  const senderEmailForFooter = process.env.RESEND_API_KEY
    ? sender.resendReplyTo
    : sender.senderEmail;

  let sentCount = 0;
  let recipientsCount = 0;
  let teamsCount = 0;

  for (const participantId of uniqueIds) {
    const { participant, fixtures } = collectTeamScheduledFixtures(
      opts.tournament,
      participantId,
      opts.includeMatchIds
    );
    if (!participant || participant.isDummy || fixtures.length === 0) continue;

    teamsCount += 1;
    const teamDisplayName = (participant.teamName || participant.name).trim();
    const members = resolveParticipantMemberRecipients(participant);
    const primaryFixture = fixtures.find((fx) => fx.isNextUpcoming) || fixtures[0];

    for (const member of members) {
      recipientsCount += 1;
      const tpl = buildTeamScheduleEmailTemplate({
        recipientName: member.name,
        teamDisplayName,
        tournamentTitle: opts.tournament.title,
        gameName: opts.gameName,
        venueName: opts.tournament.venueName,
        prizePool: opts.tournament.prizePool,
        fixtures,
        appUrl: opts.appUrl || getAppBaseUrl(),
        senderEmail: senderEmailForFooter,
      });

      const delivery = await sendEmailIfConfigured({
        to: member.email,
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
      });
      if (delivery.deliveryStatus === 'sent') sentCount += 1;

      if (member.email) {
        const emNorm = normalizeEmail(member.email);
        if (!seenTargetEmails.has(emNorm)) {
          seenTargetEmails.add(emNorm);
          mailtoLinks.push({
            name: member.name,
            email: member.email,
            url: `mailto:${encodeURIComponent(member.email)}?subject=${encodeURIComponent(
              tpl.subject
            )}&body=${encodeURIComponent(tpl.text)}`,
          });
          emailTargets.push({
            name: member.name,
            email: member.email,
            subject: tpl.subject,
            text: tpl.text,
            html: tpl.html,
          });
        }
      }

      notifications.push({
        id: `notif_${Date.now().toString(36)}_${participant.id}_${Math.random().toString(36).slice(2, 6)}`,
        tournamentId: opts.tournament.id,
        tournamentTitle: opts.tournament.title,
        participantId: participant.id,
        recipientName: member.name,
        recipientEmail: member.email || undefined,
        recipientHandle: member.username,
        recipientUid: member.uid,
        groupName: primaryFixture.groupName,
        matchId: primaryFixture.matchId,
        matchLabel:
          fixtures.length > 1
            ? `جدول ${fixtures.length} مباريات`
            : `مباراة #${primaryFixture.matchNumber}`,
        opponentName: primaryFixture.opponentName,
        scheduledAt: primaryFixture.scheduledAt,
        subject: tpl.subject,
        message: tpl.text,
        fixtures,
        deliveryStatus: delivery.deliveryStatus,
        deliveryNote: delivery.deliveryNote,
        createdAt: new Date().toISOString(),
      });
    }
  }

  return {
    sentCount,
    recipientsCount,
    teamsCount,
    mailtoLinks,
    emailTargets,
    notifications,
  };
}

function applyMatchResultOnServer(
  tournamentId: string,
  matchId: string,
  scoreA: number,
  scoreB: number,
  winnerId?: string | null,
  autoAiRank = true,
  tieWinnerId?: string | null,
  penaltyA?: number | null,
  penaltyB?: number | null,
  decidedByPenalties?: boolean
): { ok: true; tournament: Tournament; aiSummaryAr?: string } | { ok: false; error: string } {
  const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
  if (tIdx === -1) return { ok: false, error: 'البطولة غير موجودة.' };

  const t = serverState.tournaments[tIdx];
  const sA = Number(scoreA) || 0;
  const sB = Number(scoreB) || 0;
  const hasPenScores =
    penaltyA !== undefined &&
    penaltyA !== null &&
    penaltyB !== undefined &&
    penaltyB !== null &&
    !Number.isNaN(Number(penaltyA)) &&
    !Number.isNaN(Number(penaltyB));
  const pA = hasPenScores ? Math.max(0, Math.floor(Number(penaltyA))) : null;
  const pB = hasPenScores ? Math.max(0, Math.floor(Number(penaltyB))) : null;

  let completedMatch: BracketMatch | null = null;
  let completedRoundName = '';
  let winningParticipant: BracketParticipant | null = null;

  let nextRounds = t.rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => {
      if (m.id !== matchId) return m;
      let resolvedWinnerId: string | null = winnerId ?? null;
      if (!resolvedWinnerId && m.participantA && m.participantB) {
        if (sA > sB) resolvedWinnerId = m.participantA.id;
        else if (sB > sA) resolvedWinnerId = m.participantB.id;
        else if (pA !== null && pB !== null && pA !== pB) {
          resolvedWinnerId = pA > pB ? m.participantA.id : m.participantB.id;
        }
      }
      let resolvedTieWinnerId = tieWinnerId;
      if (
        resolvedTieWinnerId === undefined &&
        m.roundIndex >= 1 &&
        pA !== null &&
        pB !== null &&
        pA !== pB &&
        m.participantA &&
        m.participantB
      ) {
        resolvedTieWinnerId = pA > pB ? m.participantA.id : m.participantB.id;
      }
      const isPenDecided = Boolean(
        m.roundIndex >= 1 &&
          (decidedByPenalties ||
            (pA !== null && pB !== null && pA !== pB) ||
            (sA === sB && resolvedTieWinnerId))
      );
      winningParticipant =
        resolvedWinnerId && m.participantA?.id === resolvedWinnerId
          ? m.participantA
          : resolvedWinnerId && m.participantB?.id === resolvedWinnerId
          ? m.participantB
          : resolvedTieWinnerId && m.participantA?.id === resolvedTieWinnerId
          ? m.participantA
          : resolvedTieWinnerId && m.participantB?.id === resolvedTieWinnerId
          ? m.participantB
          : null;
      completedRoundName = r.nameAr;
      completedMatch = {
        ...m,
        scoreA: sA,
        scoreB: sB,
        penaltyA: m.roundIndex >= 1 ? pA : null,
        penaltyB: m.roundIndex >= 1 ? pB : null,
        decidedByPenalties: isPenDecided,
        winnerId: resolvedWinnerId,
        ...(resolvedTieWinnerId !== undefined ? { tieWinnerId: resolvedTieWinnerId } : {}),
        status: 'completed',
      };
      return completedMatch;
    }),
  }));

  if (!completedMatch) return { ok: false, error: 'المباراة غير موجودة.' };
  const cm = completedMatch as BracketMatch;

  let aiSummaryAr: string | undefined;
  let nextWinnerName = t.winnerName;
  let nextTournamentStatus: Tournament['status'] = t.status === 'open' ? 'ongoing' : t.status;

  if (cm.roundIndex >= 1) {
    const prog = resolveKnockoutProgression(
      nextRounds,
      cm,
      tieWinnerId ?? cm.tieWinnerId ?? null
    );
    nextRounds = prog.rounds;
    if (prog.tieSummaryAr) {
      aiSummaryAr = prog.tieSummaryAr;
    }
    if (prog.championParticipant) {
      nextWinnerName = prog.championParticipant.teamName || prog.championParticipant.name;
      nextTournamentStatus = 'completed';
    }
  }

  let updatedTournament: Tournament = {
    ...t,
    rounds: nextRounds,
    winnerName: nextWinnerName,
    status: nextTournamentStatus,
    ...(aiSummaryAr ? { lastAiMatchupSummary: aiSummaryAr } : {}),
    updatedAtMs: Date.now(),
  };

  if (cm.roundIndex === 0) {
    const adv = autoAdvanceCompletedGroupsToKnockout(updatedTournament);
    updatedTournament = adv.tournament;
    const standings = computeGroupStandings(updatedTournament);
    const groupRows = standings[cm.groupName] || [];
    const round1Name = updatedTournament.rounds[1]?.nameAr || 'الدور الإقصائي';

    if (adv.completedGroups.includes(cm.groupName) && groupRows.length >= 2) {
      const leader = groupRows[0];
      const runnerUp = groupRows[1];
      aiSummaryAr = adv.allGroupsCompleted
        ? `اكتمل دور المجموعات بالكامل (${adv.completedGroups.length} مجموعات) وتأهل أول فريقين من كل مجموعة مباشرة إلى ${round1Name}!`
        : `اكتملت مباريات ${cm.groupName}: تأهل الأول «${leader.participant.name}» والوصيف «${runnerUp.participant.name}» مباشرة إلى ${round1Name}!`;
      updatedTournament = {
        ...updatedTournament,
        lastAiMatchupSummary: aiSummaryAr,
      };
    } else if (autoAiRank && groupRows.length > 0) {
      const leader = groupRows[0];
      const runnerUp = groupRows[1];
      const gd = leader.goalsFor - leader.goalsAgainst;
      aiSummaryAr = runnerUp
        ? `ترتيب ${cm.groupName}: المتصدر «${leader.participant.name}» (${leader.points} نقاط، فارق ${gd >= 0 ? `+${gd}` : gd}) والوصيف «${runnerUp.participant.name}» (${runnerUp.points} نقاط).`
        : `ترتيب ${cm.groupName}: المتصدر «${leader.participant.name}» (${leader.points} نقاط).`;
      updatedTournament = {
        ...updatedTournament,
        lastAiMatchupSummary: aiSummaryAr,
      };
    }
  }

  const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
  const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
  const feedItem: LiveFeedItem = {
    id: `feed_${cm.id}`,
    tournamentId: t.id,
    tournamentTitle: t.title,
    gameName,
    roundName: completedRoundName,
    matchNumber: cm.matchNumber,
    groupName: cm.groupName,
    participantAName: cm.participantA?.name || 'لاعب 1',
    participantBName: cm.participantB?.name || 'لاعب 2',
    scoreA: sA,
    scoreB: sB,
    winnerName: winningParticipant ? (winningParticipant as BracketParticipant).name : 'تعادل',
    approvedAt: new Date().toISOString(),
  };

  serverState.tournaments[tIdx] = updatedTournament;
  const skipDummyFeed =
    Boolean(cm.participantA?.isDummy || cm.participantB?.isDummy) ||
    isDummyLiveFeedItem(feedItem, [updatedTournament]);
  const cleanFeed = filterOutDummyLiveFeed(serverState.liveFeed || [], serverState.tournaments);
  serverState.liveFeed = skipDummyFeed
    ? cleanFeed
    : [feedItem, ...cleanFeed.filter((f) => f.id !== feedItem.id)].slice(0, 30);
  persistServerState();

  return { ok: true, tournament: updatedTournament, aiSummaryAr };
}

async function generateGeminiSummary(prompt: string, fallback: string): Promise<string> {
  if (!aiClient) return fallback;
  try {
    const interaction = await aiClient.interactions.create({
      model: GEMINI_MODEL,
      input: prompt,
      store: false,
    });
    const text = interaction.output_text?.trim();
    return text || fallback;
  } catch (err) {
    console.warn('[Arena Pro] Gemini summary fallback used:', err instanceof Error ? err.message : err);
    return fallback;
  }
}

interface PaymentLedger {
  usedProofHashes: string[];
  usedTxRefs: string[];
  usedTournamentRefs: string[];
}

function loadPaymentLedger(): PaymentLedger {
  try {
    if (fs.existsSync(LEDGER_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf-8')) as Partial<PaymentLedger>;
      return {
        usedProofHashes: Array.isArray(parsed.usedProofHashes) ? parsed.usedProofHashes : [],
        usedTxRefs: Array.isArray(parsed.usedTxRefs) ? parsed.usedTxRefs : [],
        usedTournamentRefs: Array.isArray(parsed.usedTournamentRefs)
          ? parsed.usedTournamentRefs
          : [],
      };
    }
  } catch {
    // ignore corrupted ledger
  }
  return { usedProofHashes: [], usedTxRefs: [], usedTournamentRefs: [] };
}

const paymentLedger: PaymentLedger = loadPaymentLedger();

function persistPaymentLedger(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(LEDGER_FILE, JSON.stringify(paymentLedger, null, 2), 'utf-8');
  } catch {
    // non-fatal
  }
}

interface VerifiedProofTokenRecord {
  tokenId: string;
  tournamentId: string;
  method: PaymentMethod;
  paymentRef?: string;
  extractedRef?: string;
  proofHash?: string;
  proofImageUrl?: string;
  detectedAmount?: number;
  reasonAr: string;
  createdAtMs: number;
}

const verifiedProofTokens = new Map<string, VerifiedProofTokenRecord>();

function normalizeRefString(raw?: string): string {
  return normalizeDigits(String(raw || ''))
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

function isEgyptianMobileRef(normRef: string): boolean {
  return /^(?:\+?2)?01\d{9}$/.test(normRef);
}

function hashProofDataUrl(dataUrl?: string): string {
  if (!dataUrl) return '';
  return crypto.createHash('sha256').update(dataUrl).digest('hex');
}

function parseProofImageDataUrl(raw?: string): { mimeType: string; base64: string } | null {
  const s = String(raw || '').trim();
  const match = s.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  if (s.length > 350000) return null;
  return {
    mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
    base64: match[2],
  };
}

function recordUsedProofInLedger(opts: {
  tournamentId: string;
  proofHash?: string;
  paymentRef?: string;
  extractedRef?: string;
}): void {
  let changed = false;
  if (opts.proofHash && !paymentLedger.usedProofHashes.includes(opts.proofHash)) {
    paymentLedger.usedProofHashes.push(opts.proofHash);
    changed = true;
  }
  const normEx = normalizeRefString(opts.extractedRef);
  if (normEx && normEx.length >= 4 && !isEgyptianMobileRef(normEx)) {
    if (!paymentLedger.usedTxRefs.includes(normEx)) {
      paymentLedger.usedTxRefs.push(normEx);
      changed = true;
    }
  }
  const normRef = normalizeRefString(opts.paymentRef);
  if (normRef && normRef.length >= 4) {
    if (isEgyptianMobileRef(normRef)) {
      const scoped = `${opts.tournamentId}::${normRef}`;
      if (!paymentLedger.usedTournamentRefs.includes(scoped)) {
        paymentLedger.usedTournamentRefs.push(scoped);
        changed = true;
      }
    } else if (!paymentLedger.usedTxRefs.includes(normRef)) {
      paymentLedger.usedTxRefs.push(normRef);
      changed = true;
    }
  }
  if (changed) persistPaymentLedger();
}

function checkDuplicateProof(opts: {
  tournamentId: string;
  proofHash?: string;
  paymentRef?: string;
  excludeParticipantId?: string;
  tournament?: Tournament;
}): string | null {
  if (opts.proofHash && paymentLedger.usedProofHashes.includes(opts.proofHash)) {
    const ownMatch = opts.excludeParticipantId && opts.tournament
      ? getAllParticipantsFromTournament(opts.tournament).find(
          (p) => p.id === opts.excludeParticipantId && hashProofDataUrl(p.paymentProofUrl) === opts.proofHash
        )
      : undefined;
    if (!ownMatch) {
      return 'تم استخدام صورة إيصال التحويل هذه من قبل بالفعل ولا يمكن تكرارها.';
    }
  }
  const normRef = normalizeRefString(opts.paymentRef);
  if (normRef && normRef.length >= 4) {
    if (isEgyptianMobileRef(normRef)) {
      const scoped = `${opts.tournamentId}::${normRef}`;
      if (paymentLedger.usedTournamentRefs.includes(scoped)) {
        const ownMatch = opts.excludeParticipantId && opts.tournament
          ? getAllParticipantsFromTournament(opts.tournament).find(
              (p) =>
                p.id === opts.excludeParticipantId &&
                normalizeRefString(p.paymentRef) === normRef
            )
          : undefined;
        if (!ownMatch) {
          return 'تم تسجيل تحويل بنفس الرقم المحوّل منه داخل هذه البطولة بالفعل.';
        }
      }
    } else if (paymentLedger.usedTxRefs.includes(normRef)) {
      const ownMatch = opts.excludeParticipantId && opts.tournament
        ? getAllParticipantsFromTournament(opts.tournament).find(
            (p) =>
              p.id === opts.excludeParticipantId &&
              normalizeRefString(p.paymentRef) === normRef
          )
        : undefined;
      if (!ownMatch) {
        return 'رقم العملية المرجعي هذا مستخدم من قبل بالفعل ولا يمكن استخدامه مرتين.';
      }
    }
  }
  return null;
}

async function inspectPaymentProof(opts: {
  tournament: Tournament;
  method: PaymentMethod;
  paymentRef?: string;
  smsText?: string;
  proofImageUrl?: string;
  excludeParticipantId?: string;
  requiredAmountOverride?: number;
}): Promise<PaymentProofVerificationResult & { proofHash?: string; cleanImageUrl?: string }> {
  const parsedImg = opts.proofImageUrl ? parseProofImageDataUrl(opts.proofImageUrl) : null;
  if (opts.proofImageUrl && !parsedImg) {
    return {
      verdict: 'mismatch',
      reasonAr: 'صيغة صورة الإيصال غير صالحة أو حجمها كبير جداً (يرجى اختيار صورة JPG أو PNG).',
    };
  }
  const cleanImageUrl = parsedImg ? opts.proofImageUrl!.trim() : undefined;
  const proofHash = cleanImageUrl ? hashProofDataUrl(cleanImageUrl) : '';

  const dupErr = checkDuplicateProof({
    tournamentId: opts.tournament.id,
    proofHash,
    paymentRef: opts.paymentRef,
    excludeParticipantId: opts.excludeParticipantId,
    tournament: opts.tournament,
  });
  if (dupErr) {
    return {
      verdict: 'duplicate',
      reasonAr: dupErr,
      proofHash,
      cleanImageUrl,
    };
  }

  const requiredAmount =
    typeof opts.requiredAmountOverride === 'number' && opts.requiredAmountOverride > 0
      ? opts.requiredAmountOverride
      : computeFullTeamFeeAmount(opts.tournament.entryFee, opts.tournament.modeTag);
  const cleanSms = normalizeDigits(String(opts.smsText || '')).trim().slice(0, 600);
  const cleanRef = String(opts.paymentRef || '').trim().slice(0, 80);

  if (!cleanImageUrl && !cleanSms) {
    return {
      verdict: 'needs_review',
      reasonAr: cleanRef
        ? 'تم تسجيل رقم العملية / المحوّل منه بانتظار رفع صورة الإيصال أو مراجعة الإدارة.'
        : 'يرجى إرفاق صورة إيصال التحويل أو نص رسالة التأكيد للتحقق من الدفع.',
      proofHash,
    };
  }

  if (!aiClient) {
    return {
      verdict: 'needs_review',
      reasonAr: 'تم استلام إثبات التحويل بنجاح وهو الآن قيد المراجعة والتأكيد من الإدارة.',
      proofHash,
      cleanImageUrl,
    };
  }

  try {
    const methodLabel =
      opts.method === 'instapay'
        ? 'InstaPay'
        : opts.method === 'vodafone_cash'
        ? 'Vodafone Cash / المحفظة الإلكترونية'
        : opts.method;
    const promptText = [
      `افحص إثبات الدفع التالي لبطولة "${opts.tournament.title}".`,
      `الوسيلة المختارة: ${methodLabel}`,
      `المبلغ المطلوب (جنيه مصري): ${requiredAmount}`,
      `رقم/حساب الاستلام الرسمي للمنصة: ${OFFICIAL_TRANSFER_NUMBER}`,
      cleanRef ? `الرقم المرجعي/المحول منه المدخل من اللاعب: ${cleanRef}` : 'لم يُدخل رقم مرجعي يدوي.',
      cleanSms ? `نص رسالة التأكيد المرسلة من اللاعب:\n${cleanSms}` : 'لا يوجد نص رسالة إضافي.',
      'أرجع النتيجة بصيغة JSON فقط حسب المخطط المحدد.',
    ].join('\n');

    const inputBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];
    if (parsedImg) {
      inputBlocks.push({
        type: 'image',
        mime_type: parsedImg.mimeType,
        data: parsedImg.base64,
      });
    }
    inputBlocks.push({ type: 'text', text: promptText });

    const interaction = await aiClient.interactions.create({
      model: GEMINI_MODEL,
      system_instruction:
        'أنت مدقق إيصالات دفع صارم لمنصة بطولات Arena Pro في مصر. تحقق بدقة هل الصورة/الرسالة هي إثبات تحويل حقيقي ومكتمل (وليس صورة عشوائية أو شاشة خطأ أو طلب معلق)، وهل المبلغ يطابق أو يزيد عن المطلوب، وهل رقم/جهة الاستلام تطابق الرقم الرسمي للمنصة. استخرج رقم العملية المرجعي إن وجد، واجعل reasonAr جملة عربية واضحة ومختصرة.',
      input: inputBlocks,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            isReceipt: { type: 'boolean' },
            detectedMethod: { type: 'string' },
            detectedAmount: { type: 'number' },
            extractedRef: { type: 'string' },
            recipientMatched: { type: 'boolean' },
            amountMatched: { type: 'boolean' },
            confidence: { type: 'number' },
            reasonAr: { type: 'string' },
          },
          required: ['isReceipt', 'recipientMatched', 'amountMatched', 'confidence', 'reasonAr'],
        },
      },
    });

    const rawText = (interaction.output_text || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(rawText) as {
      isReceipt?: boolean;
      detectedMethod?: string;
      detectedAmount?: number;
      extractedRef?: string;
      recipientMatched?: boolean;
      amountMatched?: boolean;
      confidence?: number;
      reasonAr?: string;
    };

    const extractedRef = String(parsed.extractedRef || '').trim().slice(0, 80);
    const detectedAmount =
      typeof parsed.detectedAmount === 'number' && Number.isFinite(parsed.detectedAmount)
        ? parsed.detectedAmount
        : undefined;
    const detectedMethod: PaymentMethod | undefined =
      parsed.detectedMethod === 'instapay'
        ? 'instapay'
        : parsed.detectedMethod === 'vodafone_cash'
        ? 'vodafone_cash'
        : undefined;

    if (extractedRef) {
      const refDupErr = checkDuplicateProof({
        tournamentId: opts.tournament.id,
        proofHash: '',
        paymentRef: extractedRef,
        excludeParticipantId: opts.excludeParticipantId,
        tournament: opts.tournament,
      });
      if (refDupErr) {
        return {
          verdict: 'duplicate',
          reasonAr: refDupErr,
          proofHash,
          cleanImageUrl,
          extractedRef,
          detectedAmount,
          detectedMethod,
        };
      }
    }

    const reasonAr =
      (parsed.reasonAr && parsed.reasonAr.trim()) ||
      'تم فحص إثبات التحويل وهو قيد المراجعة من الإدارة.';
    const confidence = typeof parsed.confidence === 'number' ? parsed.confidence : 0;

    if (parsed.isReceipt === false) {
      return {
        verdict: 'mismatch',
        reasonAr,
        proofHash,
        cleanImageUrl,
        extractedRef: extractedRef || undefined,
        detectedAmount,
        detectedMethod,
        recipientMatched: false,
        amountMatched: false,
      };
    }

    if (parsed.amountMatched === false && typeof detectedAmount === 'number' && detectedAmount > 0 && detectedAmount < requiredAmount) {
      return {
        verdict: 'mismatch',
        reasonAr,
        proofHash,
        cleanImageUrl,
        extractedRef: extractedRef || undefined,
        detectedAmount,
        detectedMethod,
        recipientMatched: parsed.recipientMatched,
        amountMatched: false,
      };
    }

    if (
      parsed.isReceipt === true &&
      parsed.recipientMatched === true &&
      parsed.amountMatched === true &&
      confidence >= 0.7
    ) {
      const tokenId = `vpt_${crypto.randomBytes(12).toString('hex')}`;
      verifiedProofTokens.set(tokenId, {
        tokenId,
        tournamentId: opts.tournament.id,
        method: detectedMethod || opts.method,
        paymentRef: cleanRef || undefined,
        extractedRef: extractedRef || undefined,
        proofHash: proofHash || undefined,
        proofImageUrl: cleanImageUrl,
        detectedAmount,
        reasonAr,
        createdAtMs: Date.now(),
      });
      return {
        verdict: 'auto_verified',
        reasonAr,
        verifiedTokenId: tokenId,
        detectedMethod,
        detectedAmount,
        extractedRef: extractedRef || undefined,
        recipientMatched: true,
        amountMatched: true,
        proofHash,
        cleanImageUrl,
      };
    }

    return {
      verdict: 'needs_review',
      reasonAr,
      detectedMethod,
      detectedAmount,
      extractedRef: extractedRef || undefined,
      recipientMatched: parsed.recipientMatched,
      amountMatched: parsed.amountMatched,
      proofHash,
      cleanImageUrl,
    };
  } catch (err) {
    console.warn('[Arena Pro] Gemini proof verification failed:', err instanceof Error ? err.message : err);
    return {
      verdict: 'needs_review',
      reasonAr: 'تعذر الفحص الآلي للإيصال حالياً — تم تحويل إثبات التحويل للمراجعة اليدوية من الإدارة.',
      proofHash,
      cleanImageUrl,
    };
  }
}

const INVOICE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const INVOICE_TTL_MS = 48 * 60 * 60 * 1000;

function generateInvoiceToken(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += INVOICE_ALPHABET[crypto.randomInt(INVOICE_ALPHABET.length)];
  }
  return out;
}

function generateInvoiceCredentials(): {
  invoiceId: string;
  invoiceRef: string;
  invoiceCreatedAt: string;
  invoiceExpiresAt: string;
} {
  const now = Date.now();
  return {
    invoiceId: generateInvoiceToken(10),
    invoiceRef: generateInvoiceToken(16),
    invoiceCreatedAt: new Date(now).toISOString(),
    invoiceExpiresAt: new Date(now + INVOICE_TTL_MS).toISOString(),
  };
}

function isValidInvoiceToken(val: string, minLen: number, maxLen: number): boolean {
  return (
    typeof val === 'string' &&
    val.length >= minLen &&
    val.length <= maxLen &&
    /^[A-Za-z0-9]+$/.test(val)
  );
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskEmailForInvoice(email?: string): string | undefined {
  const clean = String(email || '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return undefined;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function ensureInvoicesForPaidTournaments(): boolean {
  let changed = false;
  serverState.tournaments = (serverState.tournaments || []).map((t) => {
    if (isFreeEntryFee(t.entryFee)) return t;
    let nextT = t;
    const participants = getAllParticipantsFromTournament(t);
    for (const p of participants) {
      if (p.isDummy) continue;
      if (!p.invoiceId || !p.invoiceRef) {
        const creds = generateInvoiceCredentials();
        nextT = updateParticipantEverywhere(nextT, {
          ...p,
          ...creds,
        });
        changed = true;
      }
    }
    return nextT;
  });
  return changed;
}

function findParticipantByInvoice(
  invoiceId: string,
  invoiceRef: string
): { tournamentIndex: number; tournament: Tournament; participant: BracketParticipant } | null {
  if (!isValidInvoiceToken(invoiceId, 6, 24) || !isValidInvoiceToken(invoiceRef, 10, 32)) {
    return null;
  }
  for (let tIdx = 0; tIdx < serverState.tournaments.length; tIdx++) {
    const t = serverState.tournaments[tIdx];
    const participants = getAllParticipantsFromTournament(t);
    for (const p of participants) {
      if (
        p.invoiceId &&
        p.invoiceRef &&
        p.invoiceId === invoiceId &&
        timingSafeEqualStr(p.invoiceRef, invoiceRef)
      ) {
        return { tournamentIndex: tIdx, tournament: t, participant: p };
      }
    }
  }
  return null;
}

function buildPublicInvoiceDetails(t: Tournament, p: BracketParticipant): InvoiceDetails {
  const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
  const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
  const resolvedEmail = resolveParticipantEmail(p);
  const createdAt =
    p.invoiceCreatedAt || p.paymentProofSubmittedAt || new Date().toISOString();
  const expiresAt =
    p.invoiceExpiresAt ||
    new Date(new Date(createdAt).getTime() + INVOICE_TTL_MS).toISOString();

  const effectiveCoverage = resolvePaymentCoverageMode(p.paymentCoverage, t.modeTag);
  const isSelfSplit = effectiveCoverage === 'self_only' && !isFreeEntryFee(t.entryFee);
  const baseAmount = isSelfSplit
    ? computeTeamMemberShareAmount(t.entryFee, t.modeTag)
    : computeFullTeamFeeAmount(t.entryFee, t.modeTag);
  const discountPct =
    typeof p.appliedDiscountPercent === 'number' && p.appliedDiscountPercent > 0
      ? p.appliedDiscountPercent
      : 0;
  const effectiveAmount =
    discountPct > 0 ? applyPercentageDiscount(baseAmount, discountPct).finalAmount : baseAmount;
  const effectiveFeeLabel =
    discountPct > 0
      ? `${effectiveAmount} ج.م (بعد خصم ${discountPct}%)`
      : isSelfSplit
      ? `${effectiveAmount} ج.م (حصة فردية)`
      : formatTeamEntryFeeBreakdown(t.entryFee, t.modeTag, true);
  const resolvedFeeStatus: FeeStatus =
    p.feeStatus || (isFreeEntryFee(t.entryFee) ? 'waived' : 'pending');

  return {
    invoiceId: p.invoiceId || '',
    invoiceRef: p.invoiceRef || '',
    tournamentId: t.id,
    tournamentTitle: t.title,
    gameName,
    venueName: t.venueName,
    modeTag: t.modeTag,
    participantId: p.id,
    customerName: p.teamName || p.name || p.username,
    username: p.username,
    maskedEmail: maskEmailForInvoice(resolvedEmail),
    groupName: p.groupName,
    entryFee: effectiveFeeLabel,
    amountNumeric: effectiveAmount,
    feePaymentNote: t.feePaymentNote,
    officialTransferNumber: OFFICIAL_TRANSFER_NUMBER,
    feeStatus: resolvedFeeStatus,
    feeVerificationState: p.feeVerificationState || 'unverified',
    feeVerificationNote: p.feeVerificationNote,
    feeRejectionReason: p.feeRejectionReason,
    paymentMethod: p.paymentMethod || 'vodafone_cash',
    paymentRef: p.paymentRef,
    payerName: p.payerName || p.teamName || p.name || p.username,
    payerPhone: maskPhoneNumber(p.payerPhone),
    paymentCoverage: effectiveCoverage,
    bookingConfirmed: resolvedFeeStatus === 'paid' || resolvedFeeStatus === 'waived',
    hasProofImage: Boolean(p.paymentProofUrl),
    invoiceCreatedAt: createdAt,
    invoiceExpiresAt: expiresAt,
    paymentProofSubmittedAt: p.paymentProofSubmittedAt,
    feeConfirmedAt: p.feeConfirmedAt,
    appliedDiscountCode: p.appliedDiscountCode,
    appliedDiscountPercent: p.appliedDiscountPercent,
  };
}

// ============================================================
// Fawaterak API v3 Gateway Integration (Server-Side Only)
// ============================================================

interface FawaterakBookingRecord {
  bookingId: string;
  payMode: 'new_registration' | 'existing_invoice' | 'friend_due';
  status: 'pending' | 'confirmed' | 'failed';
  tournamentId: string;
  friendDueId?: string;
  existingParticipantId?: string;
  existingInvoiceId?: string;
  existingInvoiceRef?: string;
  uid: string;
  mode: 'solo' | 'team';
  paymentCoverage?: PaymentCoverageMode;
  teamName: string;
  members: TeamRosterMember[];
  username: string;
  teammateUsername?: string;
  email?: string;
  phone?: string;
  payerName?: string;
  payerPhone?: string;
  captainDisplayName?: string;
  amountNumeric: number;
  discountCode?: string;
  discountPercent?: number;
  currency: string;
  fawaterakIntentKey?: string;
  fawaterakInvoiceId?: string | number;
  fawaterakInvoiceKey?: string;
  fawaterakPaymentUrl?: string;
  fawaterakPaymentMethod?: string;
  fawaterakReferenceNumber?: string;
  fawaterakStatus?: string;
  sha7nawyTransactionId?: string;
  sha7nawyPaymentUrl?: string;
  sha7nawyStatus?: string;
  provider?: 'fawaterak' | 'sha7nawy';
  participantId?: string;
  assignedGroup?: string;
  assignedSeatIndex?: number;
  createdAt: string;
  confirmedAt?: string;
  failedReason?: string;
}

function loadGatewayBookingsFromFile(filePath: string): Map<string, FawaterakBookingRecord> {
  const map = new Map<string, FawaterakBookingRecord>();
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.bookingId === 'string') {
            map.set(item.bookingId, item as FawaterakBookingRecord);
          }
        }
      }
    }
  } catch {
    // ignore corrupted bookings file
  }
  return map;
}

const fawaterakBookings = loadGatewayBookingsFromFile(FAWATERAK_BOOKINGS_FILE);
const sha7nawyBookings = loadGatewayBookingsFromFile(SHA7NAWY_BOOKINGS_FILE);
const sha7nawyVerifyInFlight = new Map<
  string,
  Promise<{ statusCode: number; payload: Record<string, unknown> }>
>();

function persistFawaterakBookings(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const list = Array.from(fawaterakBookings.values()).slice(-500);
    fs.writeFileSync(FAWATERAK_BOOKINGS_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch {
    // non-fatal
  }
}

function persistSha7nawyBookings(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const list = Array.from(sha7nawyBookings.values()).slice(-500);
    fs.writeFileSync(SHA7NAWY_BOOKINGS_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch {
    // non-fatal
  }
}

function getFawaterakTokenUrl(): string {
  const raw = String(
    process.env.FAWATERAK_TOKEN_URL ||
      process.env.FAWATERAK_BASE_URL ||
      'https://app.fawaterk.com/oauth/token'
  ).trim();
  const clean = raw.replace(/\/+$/, '');
  if (!clean) return 'https://app.fawaterk.com/oauth/token';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      if (parsed.hostname === 'fawaterk.com' || parsed.hostname === 'www.fawaterk.com') {
        parsed.hostname = 'app.fawaterk.com';
      }
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    // fallback below
  }
  return 'https://app.fawaterk.com/oauth/token';
}

function getFawaterakTokenEndpoint(): string {
  const raw = getFawaterakTokenUrl();
  try {
    const parsed = new URL(raw);
    if (!parsed.pathname || parsed.pathname === '/') {
      return `${parsed.origin}/oauth/token`;
    }
    return raw;
  } catch {
    return 'https://app.fawaterk.com/oauth/token';
  }
}

function getFawaterakApiBaseUrl(): string {
  const raw = getFawaterakTokenUrl();
  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return 'https://app.fawaterk.com';
  }
}

function isFawaterakConfigured(): boolean {
  return Boolean(
    process.env.FAWATERAK_CLIENT_ID?.trim() && process.env.FAWATERAK_CLIENT_SECRET?.trim()
  );
}

function getAppBaseUrl(req?: Request): string {
  const envUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl;
  }
  if (req) {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim();
    const proto = forwardedProto || req.protocol || 'http';
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`)
      .split(',')[0]
      .trim();
    return `${proto}://${host}`;
  }
  return `http://localhost:${PORT}`;
}

let fawaterakTokenCache: { token: string; expiresAtMs: number; tokenEndpoint: string } | null = null;

async function getFawaterakAccessToken(): Promise<string> {
  const clientId = String(process.env.FAWATERAK_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.FAWATERAK_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('FAWATERAK_CLIENT_ID and FAWATERAK_CLIENT_SECRET are not configured');
  }

  const tokenEndpoint = getFawaterakTokenEndpoint();
  if (
    fawaterakTokenCache &&
    fawaterakTokenCache.tokenEndpoint === tokenEndpoint &&
    Date.now() < fawaterakTokenCache.expiresAtMs - 60_000
  ) {
    return fawaterakTokenCache.token;
  }

  const requestFormUrlEncoded = async () => {
    const formBody = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }).toString();
    const res = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: formBody,
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { res, text, json };
  };

  const requestJson = async () => {
    const res = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { res, text, json };
  };

  let attempt = await requestFormUrlEncoded();
  if (!attempt.res.ok && (attempt.res.status === 415 || attempt.res.status === 400 || !attempt.json)) {
    attempt = await requestJson();
  }

  if (!attempt.res.ok || !attempt.json) {
    throw new Error(
      `Fawaterak OAuth token failed (${attempt.res.status}): ${attempt.text.slice(0, 200)}`
    );
  }

  const dataNode = (attempt.json.data as Record<string, unknown> | undefined) || attempt.json;
  const accessToken = String(
    attempt.json.access_token || dataNode?.access_token || ''
  ).trim();
  if (!accessToken) {
    throw new Error('Fawaterak OAuth response did not include access_token');
  }

  const expiresInSec = Number(attempt.json.expires_in || dataNode?.expires_in || 3600);
  const ttlMs = Number.isFinite(expiresInSec) && expiresInSec > 120 ? expiresInSec * 1000 : 3600_000;
  fawaterakTokenCache = {
    token: accessToken,
    expiresAtMs: Date.now() + ttlMs,
    tokenEndpoint,
  };
  return accessToken;
}

async function createFawaterakTransaction(opts: {
  booking: FawaterakBookingRecord;
  tournamentTitle: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  appBaseUrl: string;
}): Promise<{
  paymentUrl: string;
  intentKey?: string;
  invoiceId?: string | number;
  invoiceKey?: string;
}> {
  const accessToken = await getFawaterakAccessToken();
  const apiBaseUrl = getFawaterakApiBaseUrl();
  const txEndpoint = `${apiBaseUrl}/api/v3/createTransaction`;

  const nameParts = opts.customerName.trim().split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] || opts.booking.username || 'Player';
  const lastName = nameParts.slice(1).join(' ') || 'Arena';
  const formattedTotal = Number(opts.booking.amountNumeric).toFixed(2);

  const requestBody = {
    cartTotal: formattedTotal,
    currency: opts.booking.currency || 'EGP',
    customer: {
      first_name: firstName.slice(0, 50),
      last_name: lastName.slice(0, 50),
      email: opts.customerEmail,
      phone: opts.customerPhone,
      address: 'Arena Pro Tournament',
    },
    cartItems: [
      {
        name: `Arena Pro: ${opts.tournamentTitle}`.slice(0, 120),
        price: formattedTotal,
        quantity: '1',
      },
    ],
    redirectionUrls: {
      successUrl: `${opts.appBaseUrl}/payment/success?booking=${encodeURIComponent(
        opts.booking.bookingId
      )}`,
      failUrl: `${opts.appBaseUrl}/payment/fail?booking=${encodeURIComponent(
        opts.booking.bookingId
      )}`,
      pendingUrl: `${opts.appBaseUrl}/payment/success?booking=${encodeURIComponent(
        opts.booking.bookingId
      )}&pending=1`,
    },
    payLoad: {
      bookingId: opts.booking.bookingId,
      tournamentId: opts.booking.tournamentId,
      uid: opts.booking.uid,
    },
  };

  const res = await fetch(txEndpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }

  if (!res.ok || !json) {
    if (res.status === 401) {
      fawaterakTokenCache = null;
    }
    throw new Error(
      `Fawaterak createTransaction failed (${res.status}): ${text.slice(0, 240)}`
    );
  }

  const dataNode = (json.data as Record<string, unknown> | undefined) || {};
  const paymentDataNode =
    (dataNode.payment_data as Record<string, unknown> | undefined) || {};
  const paymentUrl = String(
    dataNode.url ||
      dataNode.short_url ||
      paymentDataNode.redirectTo ||
      json.url ||
      json.paymentUrl ||
      ''
  ).trim();

  if (!paymentUrl || !/^https?:\/\//i.test(paymentUrl)) {
    throw new Error('Fawaterak createTransaction did not return a valid payment URL (data.url)');
  }

  const intentKey =
    typeof dataNode.intent_key === 'string'
      ? dataNode.intent_key
      : typeof json.intent_key === 'string'
      ? json.intent_key
      : undefined;
  const invoiceId =
    (dataNode.invoice_id as string | number | undefined) ??
    (json.invoice_id as string | number | undefined);
  const invoiceKey =
    typeof dataNode.invoice_key === 'string'
      ? dataNode.invoice_key
      : typeof json.invoice_key === 'string'
      ? json.invoice_key
      : undefined;

  return { paymentUrl, intentKey, invoiceId, invoiceKey };
}

async function fetchFawaterakTransactionStatus(opts: {
  intentKey?: string;
  invoiceId?: string | number;
}): Promise<{
  isPaid: boolean;
  isFailed: boolean;
  status: string;
  intentKey?: string;
  invoiceId?: string | number;
  invoiceKey?: string;
  paymentMethod?: string;
  referenceNumber?: string;
  returnedTotal?: number;
  returnedCurrency?: string;
}> {
  const accessToken = await getFawaterakAccessToken();
  const apiBaseUrl = getFawaterakApiBaseUrl();

  const bodyPayload: Record<string, unknown> = {};
  if (opts.intentKey) {
    bodyPayload.intent_key = opts.intentKey;
  }
  if (opts.invoiceId !== undefined && String(opts.invoiceId).trim() !== '') {
    bodyPayload.invoice_id = opts.invoiceId;
  }
  if (Object.keys(bodyPayload).length === 0) {
    throw new Error('Missing invoice_id or intent_key to verify payment status with Fawaterak.');
  }

  const callVerifyEndpoint = async (endpoint: string) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { res, text, json };
  };

  let attempt = await callVerifyEndpoint(`${apiBaseUrl}/api/v3/getTransactionData`);
  if (attempt.res.status === 404 && bodyPayload.invoice_id !== undefined) {
    attempt = await callVerifyEndpoint(`${apiBaseUrl}/api/v3/getInvoiceData`);
  }

  if (!attempt.res.ok || !attempt.json) {
    if (attempt.res.status === 401) {
      fawaterakTokenCache = null;
    }
    throw new Error(
      `Fawaterak verification failed (${attempt.res.status}): ${attempt.text.slice(0, 240)}`
    );
  }

  const dataNode =
    (attempt.json.data as Record<string, unknown> | undefined) || attempt.json;
  const rawPaid = dataNode.paid ?? attempt.json.paid;
  const rawStatus = String(
    dataNode.invoice_status ?? dataNode.status ?? attempt.json.status ?? ''
  )
    .trim()
    .toLowerCase();

  const isPaid =
    rawPaid === 1 ||
    rawPaid === true ||
    String(rawPaid).trim() === '1' ||
    rawStatus === 'paid' ||
    rawStatus === 'completed';

  const isFailed =
    !isPaid &&
    (rawStatus === 'failed' ||
      rawStatus === 'expired' ||
      rawStatus === 'cancelled' ||
      rawStatus === 'canceled');

  const resolvedIntentKey =
    typeof dataNode.intent_key === 'string' ? dataNode.intent_key : opts.intentKey;
  const resolvedInvoiceId =
    (dataNode.invoice_id as string | number | undefined) ?? opts.invoiceId;
  const resolvedInvoiceKey =
    typeof dataNode.invoice_key === 'string' ? dataNode.invoice_key : undefined;
  const paymentMethod = String(
    dataNode.paymentMethod ?? dataNode.payment_method ?? ''
  ).trim();
  const referenceNumber = String(
    dataNode.referenceNumber ?? dataNode.reference_number ?? resolvedInvoiceKey ?? resolvedIntentKey ?? ''
  ).trim();
  const parsedTotal = Number(dataNode.cartTotal ?? dataNode.total ?? dataNode.amount);
  const returnedTotal =
    Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : undefined;
  const returnedCurrency = dataNode.currency
    ? String(dataNode.currency).trim().toUpperCase()
    : undefined;

  return {
    isPaid,
    isFailed,
    status: isPaid ? 'paid' : rawStatus || 'unpaid',
    intentKey: resolvedIntentKey,
    invoiceId: resolvedInvoiceId,
    invoiceKey: resolvedInvoiceKey,
    paymentMethod: paymentMethod || undefined,
    referenceNumber: referenceNumber || undefined,
    returnedTotal,
    returnedCurrency,
  };
}

async function confirmFawaterakBooking(
  booking: FawaterakBookingRecord,
  verifiedInfo: {
    intentKey?: string;
    invoiceId?: string | number;
    invoiceKey?: string;
    transactionId?: string;
    paymentMethod?: string;
    referenceNumber?: string;
    status: string;
  },
  provider: 'fawaterak' | 'sha7nawy' = booking.provider || 'fawaterak'
): Promise<{
  alreadyConfirmed: boolean;
  booking: FawaterakBookingRecord;
  participant?: BracketParticipant;
  confirmedRecord?: ConfirmedBookingRecord;
}> {
  if (booking.status === 'confirmed') {
    const existingRecord = (serverState.confirmedBookings || []).find(
      (b) => b.bookingId === booking.bookingId
    );
    return { alreadyConfirmed: true, booking, confirmedRecord: existingRecord };
  }

  const bookingStore = provider === 'sha7nawy' ? sha7nawyBookings : fawaterakBookings;
  const persistStore =
    provider === 'sha7nawy' ? persistSha7nawyBookings : persistFawaterakBookings;
  const confirmedNoteBase =
    provider === 'sha7nawy'
      ? 'تم الدفع والتأكيد عبر بوابة شحناوي (Sha7nawy Verified ✓)'
      : 'تم الدفع والتأكيد عبر بوابة فواتيرك (API v3 OAuth موثق ✓)';

  const confirmedAt = new Date().toISOString();
  const refValue =
    verifiedInfo.referenceNumber ||
    verifiedInfo.transactionId ||
    booking.sha7nawyTransactionId ||
    String(
      verifiedInfo.invoiceKey ||
        booking.fawaterakInvoiceKey ||
        verifiedInfo.intentKey ||
        booking.fawaterakIntentKey ||
        booking.bookingId
    );
  const resolvedPayerName =
    booking.payerName || booking.captainDisplayName || booking.teamName || booking.username;
  const resolvedPayerPhone = extractCleanPayerPhone(
    booking.payerPhone || booking.phone,
    refValue,
    serverState.profilesByUid?.[booking.uid]?.whatsappNumber
  );

  if (booking.payMode === 'friend_due' && booking.friendDueId) {
    const settled = settleFriendDue({
      dueId: booking.friendDueId,
      payerName: resolvedPayerName,
      payerPhone: resolvedPayerPhone,
      paymentMethod: provider,
      paymentRef: refValue,
      orderId: booking.bookingId,
    });
    booking.status = 'confirmed';
    booking.confirmedAt = confirmedAt;
    booking.fawaterakPaymentMethod = verifiedInfo.paymentMethod || booking.fawaterakPaymentMethod;
    booking.fawaterakReferenceNumber = refValue;
    booking.fawaterakStatus = verifiedInfo.status;
    if (provider === 'sha7nawy') {
      booking.sha7nawyStatus = verifiedInfo.status;
      if (verifiedInfo.transactionId) booking.sha7nawyTransactionId = verifiedInfo.transactionId;
    }
    if (verifiedInfo.intentKey) booking.fawaterakIntentKey = verifiedInfo.intentKey;
    if (verifiedInfo.invoiceId !== undefined) booking.fawaterakInvoiceId = verifiedInfo.invoiceId;
    if (verifiedInfo.invoiceKey) booking.fawaterakInvoiceKey = verifiedInfo.invoiceKey;
    bookingStore.set(booking.bookingId, booking);

    persistServerState();
    persistStore();

    broadcastAll({
      type: provider === 'sha7nawy' ? 'sha7nawy_booking_confirmed' : 'fawaterak_booking_confirmed',
      bookingId: booking.bookingId,
      tournamentId: booking.tournamentId,
      participantId: settled.due.participantId,
    });
    return {
      alreadyConfirmed: false,
      booking,
      confirmedRecord: settled.confirmedBooking,
    };
  }

  const tIdx = serverState.tournaments.findIndex((t) => t.id === booking.tournamentId);
  if (tIdx === -1) {
    throw new Error('البطولة المرتبطة بهذا الحجز لم تعد موجودة.');
  }

  const t = serverState.tournaments[tIdx];
  const effectiveCoverage = resolvePaymentCoverageMode(booking.paymentCoverage, t.modeTag);
  let finalParticipant: BracketParticipant | undefined;

  if (booking.payMode === 'existing_invoice' && booking.existingParticipantId) {
    const existing = getAllParticipantsFromTournament(t).find(
      (p) => p.id === booking.existingParticipantId
    );
    if (!existing) {
      throw new Error('المشارك المرتبط بهذه الفاتورة غير موجود.');
    }
    finalParticipant = {
      ...existing,
      feeStatus: 'paid',
      paymentMethod: provider,
      paymentRef: refValue,
      payerName: existing.payerName || resolvedPayerName,
      payerPhone: existing.payerPhone || resolvedPayerPhone,
      feeVerificationState: 'auto_verified',
      feeVerificationNote: confirmedNoteBase,
      feeRejectionReason: undefined,
      feeConfirmedAt: confirmedAt,
    };
    serverState.tournaments[tIdx] = updateParticipantEverywhere(t, finalParticipant);
    booking.participantId = finalParticipant.id;
    booking.assignedGroup = finalParticipant.groupName;
  } else {
    const existingParticipants = getAllParticipantsFromTournament(t);
    const alreadyInBracket = existingParticipants.find(
      (p) =>
        (booking.participantId && p.id === booking.participantId) ||
        (p.registeredByUid && p.registeredByUid === booking.uid) ||
        normalizeKey(p.username) === normalizeKey(booking.username)
    );

    if (alreadyInBracket) {
      finalParticipant = {
        ...alreadyInBracket,
        feeStatus: 'paid',
        paymentMethod: provider,
        paymentRef: refValue,
        payerName: alreadyInBracket.payerName || resolvedPayerName,
        payerPhone: alreadyInBracket.payerPhone || resolvedPayerPhone,
        feeVerificationState: 'auto_verified',
        feeVerificationNote: confirmedNoteBase,
        feeRejectionReason: undefined,
        feeConfirmedAt: confirmedAt,
      };
      serverState.tournaments[tIdx] = updateParticipantEverywhere(t, finalParticipant);
      booking.participantId = finalParticipant.id;
      booking.assignedGroup = finalParticipant.groupName;
    } else {
      const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
      const availableSlots: { groupName: string; seatIdx: number; occupied: number }[] = [];
      for (const gn of groupsOrder) {
        const seats = groupSeatsMap.get(gn) || [null, null, null, null];
        const occupied = seats.filter(Boolean).length;
        seats.forEach((s, idx) => {
          if (!s) availableSlots.push({ groupName: gn, seatIdx: idx, occupied });
        });
      }
      if (availableSlots.length === 0) {
        throw new Error('اكتمل العدد الأقصى للمشاركين في هذه البطولة.');
      }

      const minOccupied = Math.min(...availableSlots.map((a) => a.occupied));
      const balancedSlots = availableSlots.filter((a) => a.occupied === minOccupied);
      const chosen = balancedSlots[Math.floor(Math.random() * balancedSlots.length)];

      const participantId = `${t.id}-p-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`;
      const isTeam = t.modeTag !== '1v1' || booking.mode === 'team';
      const displayName =
        isTeam && booking.teamName?.trim()
          ? booking.teamName.trim()
          : booking.captainDisplayName?.trim() || booking.username;
      const viewerProfile = serverState.profilesByUid?.[booking.uid] || serverState.profile;
      const resolvedEmail = booking.email?.trim() || viewerProfile.email || undefined;
      const invoiceCreds = generateInvoiceCredentials();

      finalParticipant = {
        id: participantId,
        name: displayName,
        teamName: isTeam ? booking.teamName?.trim() || displayName : undefined,
        username: booking.username,
        email: resolvedEmail,
        hasEmail: Boolean(resolvedEmail),
        teammateUsername:
          booking.teammateUsername?.trim().replace(/^@+/, '') ||
          booking.members[1]?.username ||
          booking.members[1]?.name ||
          undefined,
        rosterMembers: booking.members,
        registeredByUid: booking.uid,
        groupName: chosen.groupName,
        seed: existingParticipants.length + 1,
        gameId: viewerProfile.gameIds?.[t.gameSlug === 'ctr' ? 'ctr' : 'fc27'] || '',
        isTeam,
        checkedInHandles: [],
        feeStatus: 'paid',
        paymentMethod: provider,
        paymentRef: refValue,
        payerName: resolvedPayerName,
        payerPhone: resolvedPayerPhone,
        paymentCoverage: effectiveCoverage,
        feeConfirmedAt: confirmedAt,
        feeVerificationState: 'auto_verified',
        feeVerificationNote: booking.discountCode
          ? provider === 'sha7nawy'
            ? `تم الدفع عبر شحناوي مع خصم ${booking.discountPercent || 0}% (${booking.discountCode}) ✓`
            : `تم الدفع عبر فواتيرك مع خصم ${booking.discountPercent || 0}% (${booking.discountCode}) ✓`
          : confirmedNoteBase,
        ...(booking.discountCode ? { appliedDiscountCode: booking.discountCode } : {}),
        ...(booking.discountPercent ? { appliedDiscountPercent: booking.discountPercent } : {}),
        ...invoiceCreds,
      };

      const seats = [...(groupSeatsMap.get(chosen.groupName) || [null, null, null, null])];
      seats[chosen.seatIdx] = finalParticipant;
      groupSeatsMap.set(chosen.groupName, seats);

      const rebuiltRound0Matches = buildGroupStageMatches(
        t.id,
        groupSeatsMap,
        groupsOrder,
        false,
        true
      );
      const prevRound0Matches = t.rounds[0]?.matches || [];
      const mergedRound0Matches = rebuiltRound0Matches.map((nm) => {
        const oldMatch = prevRound0Matches.find(
          (om) =>
            (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
            (om.groupName === nm.groupName &&
              om.seatA === nm.seatA &&
              om.seatB === nm.seatB &&
              (om.leg === nm.leg || (om.leg === 'مباراة واحدة' && nm.leg === 'ذهاب'))) ||
            (om.id === nm.id && om.leg === nm.leg)
        );
        if (!oldMatch) return nm;
        const samePair =
          oldMatch.participantA?.id === nm.participantA?.id &&
          oldMatch.participantB?.id === nm.participantB?.id;
        if (!samePair) return nm;
        const nextScheduledAt = oldMatch.scheduledAt || nm.scheduledAt;
        const isMatchScheduled = Boolean(nextScheduledAt && nextScheduledAt !== 'لم يتحدد');
        return {
          ...nm,
          scheduledAt: nextScheduledAt,
          ...(oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
          ...(oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
          ...(oldMatch.scheduledPeriod ? { scheduledPeriod: oldMatch.scheduledPeriod } : {}),
          ...(oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
          leg: nm.leg || oldMatch.leg,
          scoreA: oldMatch.scoreA,
          scoreB: oldMatch.scoreB,
          winnerId: oldMatch.winnerId,
          status: (
            oldMatch.status === 'completed' || oldMatch.status === 'pending_review'
              ? oldMatch.status
              : nm.participantA && nm.participantB && isMatchScheduled
              ? 'live'
              : 'upcoming'
          ) as BracketMatch['status'],
        };
      });

      const nextRegisteredCount = Math.min(t.maxSlots, existingParticipants.length + 1);
      const capacityCompleted = nextRegisteredCount >= t.maxSlots;

      serverState.tournaments[tIdx] = {
        ...t,
        registeredCount: nextRegisteredCount,
        status: capacityCompleted ? 'ongoing' : t.status,
        resultsEntryOpen: t.resultsEntryOpen || capacityCompleted,
        rounds: t.rounds.map((r, idx) =>
          idx === 0 ? { ...r, matches: mergedRound0Matches } : r
        ),
        updatedAtMs: Date.now(),
      };

      booking.participantId = finalParticipant.id;
      booking.assignedGroup = chosen.groupName;
      booking.assignedSeatIndex = chosen.seatIdx;

      if (effectiveCoverage === 'self_only' && booking.members.length > 1) {
        const splitAmt = computeTeamMemberShareAmount(t.entryFee, t.modeTag);
        createFriendDuesForParticipant({
          tournament: serverState.tournaments[tIdx],
          participant: finalParticipant,
          captainUid: booking.uid,
          captainName: resolvedPayerName,
          captainHandle: booking.username,
          roster: booking.members,
          splitShareAmount: splitAmt,
        });
      }

      const updatedProfile: PlayerProfile = {
        ...viewerProfile,
        registeredTournamentIds: Array.from(
          new Set([...(viewerProfile.registeredTournamentIds || []), t.id])
        ),
      };
      serverState.profilesByUid = {
        ...(serverState.profilesByUid || {}),
        [booking.uid]: updatedProfile,
      };
      if (serverState.profile.id === booking.uid) {
        serverState.profile = updatedProfile;
      }

      const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
      const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
      const template = buildPlayerEmailTemplate({
        playerName: displayName,
        tournamentTitle: t.title,
        gameName,
        groupName: chosen.groupName,
        scheduledAt: 'لم يتحدد',
        venueName: t.venueName,
        prizePool: t.prizePool,
        entryFee: formatTeamEntryFeeBreakdown(t.entryFee, t.modeTag, true),
        appUrl: getAppBaseUrl(),
      });

      const delivery = await sendEmailIfConfigured({
        to: resolvedEmail,
        subject: template.subject,
        text: template.text,
        html: template.html,
      });

      const notif: PlayerNotification = {
        id: `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        tournamentId: t.id,
        tournamentTitle: t.title,
        participantId: finalParticipant.id,
        recipientName: displayName,
        recipientEmail: resolvedEmail,
        groupName: chosen.groupName,
        scheduledAt: 'لم يتحدد',
        subject: template.subject,
        message: template.text,
        deliveryStatus: delivery.deliveryStatus,
        deliveryNote: delivery.deliveryNote,
        createdAt: confirmedAt,
      };
      serverState.notifications = [notif, ...(serverState.notifications || [])].slice(0, 60);
    }
  }

  const confirmedRecord = ensureConfirmedBookingForParticipant({
    bookingId: booking.bookingId,
    tournament: serverState.tournaments[tIdx],
    participant: finalParticipant,
    amountNumeric: booking.amountNumeric,
    paymentMethod: provider,
    fawaterakInvoiceId: verifiedInfo.invoiceId ?? booking.fawaterakInvoiceId,
    fawaterakInvoiceKey: verifiedInfo.invoiceKey ?? booking.fawaterakInvoiceKey,
    sha7nawyTransactionId: verifiedInfo.transactionId ?? booking.sha7nawyTransactionId,
    referenceNumber: refValue,
    confirmedAt,
  });

  const rosterHandles = (finalParticipant.rosterMembers || [])
    .map((m) => m.username || m.name)
    .filter((x): x is string => Boolean(x));
  const beneficiaryHandles =
    effectiveCoverage === 'full_team'
      ? Array.from(new Set([finalParticipant.username, ...rosterHandles]))
      : [finalParticipant.username];
  const beneficiaryUids = beneficiaryHandles
    .map((h) => resolveDirectoryProfileMatch(h).uid)
    .filter((x): x is string => Boolean(x));

  recordPaymentLog({
    orderId: booking.bookingId,
    reference: refValue,
    invoiceId: finalParticipant.invoiceId,
    invoiceRef: finalParticipant.invoiceRef,
    tournamentId: t.id,
    tournamentTitle: t.title,
    participantId: finalParticipant.id,
    uid: booking.uid,
    payerName: resolvedPayerName,
    payerUsername: finalParticipant.username,
    payerPhone: resolvedPayerPhone,
    beneficiaryHandles,
    beneficiaryUids: Array.from(new Set([booking.uid, ...beneficiaryUids])),
    amountNumeric: booking.amountNumeric,
    currency: booking.currency || 'EGP',
    paymentMethod: provider,
    coverageMode: effectiveCoverage,
    status: 'paid',
    invoiceTitle: `Arena Pro لبطولة ${t.title}`,
    bookingConfirmed: true,
    createdAt: booking.createdAt,
    confirmedAt,
  });

  booking.status = 'confirmed';
  booking.confirmedAt = confirmedAt;
  booking.fawaterakPaymentMethod = verifiedInfo.paymentMethod || booking.fawaterakPaymentMethod;
  booking.fawaterakReferenceNumber = refValue;
  booking.fawaterakStatus = verifiedInfo.status;
  if (provider === 'sha7nawy') {
    booking.sha7nawyStatus = verifiedInfo.status;
    if (verifiedInfo.transactionId) booking.sha7nawyTransactionId = verifiedInfo.transactionId;
  }
  if (verifiedInfo.intentKey) booking.fawaterakIntentKey = verifiedInfo.intentKey;
  if (verifiedInfo.invoiceId !== undefined) booking.fawaterakInvoiceId = verifiedInfo.invoiceId;
  if (verifiedInfo.invoiceKey) booking.fawaterakInvoiceKey = verifiedInfo.invoiceKey;
  bookingStore.set(booking.bookingId, booking);

  if (booking.discountCode) {
    consumeDiscountCodeUsage(booking.discountCode);
  }
  persistServerState();
  persistStore();

  broadcastAll({
    type: provider === 'sha7nawy' ? 'sha7nawy_booking_confirmed' : 'fawaterak_booking_confirmed',
    bookingId: booking.bookingId,
    tournamentId: t.id,
    participantId: finalParticipant.id,
  });

  return { alreadyConfirmed: false, booking, participant: finalParticipant, confirmedRecord };
}

async function startServer() {
  if (ensureInvoicesForPaidTournaments()) {
    persistServerState();
  }
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: false, limit: '2mb' }));
  app.use('/api', attachOptionalAuth);
  // Defense-in-depth: every /api/admin/* route except /verify requires a verified admin token.
  app.use('/api/admin', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/verify') {
      next();
      return;
    }
    requireAdmin(req, res, next);
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/chat' });

  wss.on('connection', (ws) => {
    try {
      // Unauthenticated sockets only receive public broadcasts (e.g. maintenance:updated)
      wsPublicClients.add(ws);

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
          if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong' }));
            return;
          }
          if (msg.type === 'auth') {
            const token = typeof msg.token === 'string' ? msg.token.trim() : '';
            const verified = await verifyRawIdToken(token);
            if (!verified) {
              wsClients.delete(ws);
              ws.send(JSON.stringify({ type: 'auth:error' }));
              return;
            }
            const stored = serverState.profilesByUid?.[verified.uid];
            const handle = (stored?.handle || '').trim();
            wsClients.set(ws, {
              uid: verified.uid,
              handle,
              emailVerified: verified.emailVerified,
            });
            if (handle && !isPlaceholderHandle(handle)) {
              serverState.activityByHandle = {
                ...(serverState.activityByHandle || {}),
                [normalizeKey(handle)]: new Date().toISOString(),
              };
            }
            ws.send(JSON.stringify({ type: 'auth:ok', uid: verified.uid }));
          }
        } catch {
          // ignore invalid WS frames
        }
      });

      ws.on('close', () => {
        wsPublicClients.delete(ws);
        const info = wsClients.get(ws);
        wsClients.delete(ws);
        if (info?.handle && !isPlaceholderHandle(info.handle)) {
          serverState.activityByHandle = {
            ...(serverState.activityByHandle || {}),
            [normalizeKey(info.handle)]: new Date().toISOString(),
          };
        }
      });
    } catch {
      ws.close();
    }
  });

  // 1. State endpoint (never trusts query or x-viewer-* headers; uses verified Bearer token if provided)
  app.get('/api/state', (req: Request, res: Response) => {
    res.json(buildViewerState(getViewerFromRequest(req)));
  });

  // 2. Profile endpoints
  app.get('/api/profile/:uid', requireAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const uid = String(req.params.uid || '').trim();
    if (uid !== caller.uid && !isCallerAdmin(caller)) {
      res.status(403).json({ error: 'لا يمكنك عرض بيانات حساب مستخدم آخر.' });
      return;
    }
    const profile = serverState.profilesByUid?.[uid] || null;
    res.json({ profile });
  });

  app.put('/api/profile', requireAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const updated = (req.body || {}) as Partial<PlayerProfile>;
    const uid = caller.uid;
    const existing = serverState.profilesByUid?.[uid] || {
      id: uid,
      playerCode: generatePlayerCodeFromUid(uid),
      displayName: caller.name || 'لاعب',
      handle: 'player',
      city: '',
      phoneOrDiscord: '',
      gameIds: { ctr: '', pool8: '', fc27: '' },
      registeredTournamentIds: [],
    };
    const nextHandle = (
      updated.handle !== undefined ? updated.handle : existing.handle || 'player'
    ).trim();
    const nextDisplayName = (
      updated.displayName !== undefined
        ? updated.displayName
        : existing.displayName || nextHandle
    ).trim();
    const rawWhatsapp =
      updated.whatsappNumber !== undefined
        ? updated.whatsappNumber
        : updated.phoneOrDiscord !== undefined
        ? updated.phoneOrDiscord
        : existing.whatsappNumber || existing.phoneOrDiscord || '';
    const nextWhatsapp = sanitizeWhatsappInput(rawWhatsapp);
    const nextPlayerCode =
      updated.playerCode && !isPlaceholderCode(updated.playerCode)
        ? updated.playerCode
        : !isPlaceholderCode(existing.playerCode)
        ? existing.playerCode
        : generatePlayerCodeFromUid(uid);

    const nextProfile: PlayerProfile = {
      ...existing,
      displayName: nextDisplayName || 'لاعب',
      handle: nextHandle || 'player',
      city: typeof updated.city === 'string' ? updated.city.trim().slice(0, 80) : existing.city || '',
      whatsappNumber: nextWhatsapp,
      phoneOrDiscord: nextWhatsapp || (typeof updated.phoneOrDiscord === 'string' ? updated.phoneOrDiscord.trim().slice(0, 60) : existing.phoneOrDiscord || ''),
      playerCode: nextPlayerCode,
      gameIds: updated.gameIds
        ? {
            ctr: typeof updated.gameIds.ctr === 'string' ? updated.gameIds.ctr.trim().slice(0, 60) : existing.gameIds?.ctr || '',
            pool8: typeof updated.gameIds.pool8 === 'string' ? updated.gameIds.pool8.trim().slice(0, 60) : existing.gameIds?.pool8 || '',
            fc27: typeof updated.gameIds.fc27 === 'string' ? updated.gameIds.fc27.trim().slice(0, 60) : existing.gameIds?.fc27 || '',
          }
        : existing.gameIds || { ctr: '', pool8: '', fc27: '' },
      onboardingCompleted:
        typeof updated.onboardingCompleted === 'boolean'
          ? updated.onboardingCompleted
          : existing.onboardingCompleted,
      photoURL: typeof updated.photoURL === 'string' ? updated.photoURL.slice(0, 500) : existing.photoURL || caller.picture,
      isGoogleSignedIn: true,
      // Identity fields strictly from verified Firebase ID token
      id: uid,
      email: caller.email || existing.email,
      registeredTournamentIds: existing.registeredTournamentIds || [],
      lastActiveAt: new Date().toISOString(),
    };

    serverState.profilesByUid = {
      ...(serverState.profilesByUid || {}),
      [uid]: nextProfile,
    };
    if (!isPlaceholderHandle(nextProfile.handle)) {
      serverState.activityByHandle = {
        ...(serverState.activityByHandle || {}),
        [normalizeKey(nextProfile.handle)]: new Date().toISOString(),
      };
    }
    persistServerState();

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
    });
  });

  // 3. Team & Friend removal
  app.post('/api/team', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const payload = (req.body || {}) as {
      name?: string;
      tag?: string;
      removeMemberId?: string;
      regenerateCode?: boolean;
    };
    const uid = caller.uid;
    let nextFriends = [...(serverState.friendsByUid?.[uid] || [])];
    let removedFriendUid: string | undefined;

    if (payload.removeMemberId) {
      const target = nextFriends.find(
        (m) => m.id === payload.removeMemberId || m.uid === payload.removeMemberId
      );
      removedFriendUid = target?.uid;
      nextFriends = nextFriends.filter(
        (m) => m.id !== payload.removeMemberId && m.uid !== payload.removeMemberId
      );
      if (removedFriendUid && serverState.friendsByUid?.[removedFriendUid]) {
        serverState.friendsByUid[removedFriendUid] = serverState.friendsByUid[
          removedFriendUid
        ].filter((m) => m.uid !== uid && m.id !== `m-${uid}`);
      }
    }

    serverState.friendsByUid = {
      ...(serverState.friendsByUid || {}),
      [uid]: nextFriends,
    };
    if (isCallerAdmin(caller)) {
      serverState.team = {
        ...serverState.team,
        name: payload.name !== undefined ? payload.name.trim() || serverState.team.name : serverState.team.name,
        tag:
          payload.tag !== undefined
            ? payload.tag.trim().slice(0, 6).toUpperCase() || serverState.team.tag
            : serverState.team.tag,
        inviteCode: payload.regenerateCode
          ? `ARENA-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${new Date().getFullYear()}`
          : serverState.team.inviteCode,
      };
    }
    persistServerState();

    if (removedFriendUid) {
      broadcastToUids([uid, removedFriendUid], { type: 'friend:removed' });
    }

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
    });
  });

  // 4. Player Lookup & Cloud Hydration
  app.get('/api/users/lookup', requireAuth, (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const match = lookupPlayerOnServer(q);
    if (!match) {
      res.json({ found: false });
      return;
    }
    res.json({
      found: true,
      user: {
        uid: match.uid,
        handle: match.handle,
        playerCode: match.playerCode,
        displayName: match.displayName,
        isOnline: match.isOnline,
        lastActiveAt: match.lastActiveAt,
      },
    });
  });

  app.post('/api/sync/hydrate-player', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const { handle, displayName, playerCode } = (req.body || {}) as {
      handle?: string;
      displayName?: string;
      playerCode?: string;
    };
    if (!handle || !String(handle).trim()) {
      res.status(400).json({ error: 'handle required' });
      return;
    }
    const uid = caller.uid;
    const existing = serverState.profilesByUid?.[uid];
    const base = createInitialState().profile;
    serverState.profilesByUid = {
      ...(serverState.profilesByUid || {}),
      [uid]: {
        ...(existing || base),
        id: uid,
        email: caller.email || existing?.email,
        handle: String(handle).trim().slice(0, 40),
        displayName: String(displayName || existing?.displayName || handle).trim().slice(0, 80),
        playerCode:
          playerCode && !isPlaceholderCode(playerCode)
            ? String(playerCode).trim().slice(0, 32)
            : existing?.playerCode || generatePlayerCodeFromUid(uid),
      },
    };
    persistServerState();
    res.json({ ok: true });
  });

  app.post('/api/sync/hydrate', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const uid = caller.uid;
    const { friends, friendRequests } = (req.body || {}) as {
      friends?: TeamMember[];
      friendRequests?: FriendRequest[];
    };

    // Only accept pending friend request records owned by the caller — never let a client forge accepted friendships.
    if (Array.isArray(friendRequests) && friendRequests.length > 0) {
      const reqMap = new Map<string, FriendRequest>();
      for (const r of serverState.friendRequests || []) reqMap.set(r.id, r);
      for (const r of friendRequests) {
        if (!r || typeof r.id !== 'string' || !r.id.trim()) continue;
        if (r.fromUid !== uid && r.toUid !== uid) continue;
        const existing = reqMap.get(r.id);
        if (!existing && r.fromUid === uid && r.status === 'pending') {
          reqMap.set(r.id, {
            ...r,
            fromUid: uid,
            status: 'pending',
          });
        }
      }
      serverState.friendRequests = Array.from(reqMap.values());
    }

    // Only allow updating display metadata (role) for existing mutual friends — never inject new arbitrary friendships.
    if (Array.isArray(friends) && friends.length > 0) {
      const existing = serverState.friendsByUid?.[uid] || [];
      const existingByKey = new Map<string, TeamMember>();
      for (const f of existing) existingByKey.set(f.uid || f.id, f);
      for (const f of friends) {
        if (!f) continue;
        const key = f.uid || f.id;
        const current = key ? existingByKey.get(key) : undefined;
        if (current && typeof f.role === 'string' && f.role.trim()) {
          existingByKey.set(key, { ...current, role: f.role.trim().slice(0, 40) });
        }
      }
      serverState.friendsByUid = {
        ...(serverState.friendsByUid || {}),
        [uid]: Array.from(existingByKey.values()),
      };
    }

    persistServerState();
    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
    });
  });

  app.post('/api/sync/hydrate-platform', requireAdmin, (req: Request, res: Response) => {
    const {
      uid,
      email,
      handle,
      adminHandles,
      games,
      tournaments,
      registrationsByTournament,
      liveFeed,
      submissions,
      maintenanceMode,
      maintenanceUpdatedAtMs,
      maintenanceEndsAtMs,
      maintenanceDurationMs,
      maintenanceShowPacman,
    } = (req.body || {}) as {
      uid?: string;
      email?: string;
      handle?: string;
      adminHandles?: string[];
      games?: GameInfo[];
      tournaments?: Tournament[];
      registrationsByTournament?: Record<
        string,
        { participant: BracketParticipant; assignedSeatIndex?: number }[]
      >;
      liveFeed?: LiveFeedItem[];
      submissions?: ResultSubmission[];
      maintenanceMode?: boolean;
      maintenanceUpdatedAtMs?: number;
      maintenanceEndsAtMs?: number;
      maintenanceDurationMs?: number;
      maintenanceShowPacman?: boolean;
      paymentProofs?: Array<{
        tournamentId: string;
        participantId: string;
        receiptImageUrl?: string;
        paymentRef?: string;
        verificationNote?: string;
      }>;
    };

    if (isRequestFromVerifiedAdmin(req) && Array.isArray(adminHandles) && adminHandles.length > 0) {
      serverState.adminHandles = sanitizeAdminEmailList([
        ...(serverState.adminHandles || []),
        ...adminHandles,
      ]);
    }

    if (
      typeof maintenanceMode === 'boolean' &&
      typeof maintenanceUpdatedAtMs === 'number' &&
      maintenanceUpdatedAtMs > (serverState.maintenanceUpdatedAtMs || 0)
    ) {
      const nextEndsAt = maintenanceMode ? Math.max(0, Number(maintenanceEndsAtMs) || 0) : 0;
      const nextDur = maintenanceMode ? Math.max(0, Number(maintenanceDurationMs) || 0) : 0;
      if (maintenanceMode && nextEndsAt > 0 && Date.now() >= nextEndsAt) {
        serverState.maintenanceMode = false;
        serverState.maintenanceEndsAtMs = 0;
        serverState.maintenanceDurationMs = 0;
        serverState.maintenanceUpdatedAtMs = Date.now();
      } else {
        serverState.maintenanceMode = maintenanceMode;
        serverState.maintenanceEndsAtMs = nextEndsAt;
        serverState.maintenanceDurationMs = nextDur;
        serverState.maintenanceShowPacman = maintenanceShowPacman !== false;
        serverState.maintenanceUpdatedAtMs = maintenanceUpdatedAtMs;
      }
    }

    if (Array.isArray(games) && games.length > 0) {
      const bySlug = new Map(serverState.games.map((g) => [g.slug, g]));
      for (const cg of games) {
        const localG = bySlug.get(cg.slug);
        if (!localG || (cg.updatedAtMs || 0) >= (localG.updatedAtMs || 0)) {
          bySlug.set(cg.slug, cg);
        }
      }
      serverState.games = Array.from(bySlug.values());
    }

    if (Array.isArray(tournaments) && tournaments.length > 0) {
      const byId = new Map(serverState.tournaments.map((t) => [t.id, t]));
      for (const ct of tournaments) {
        const localT = byId.get(ct.id);
        if (!localT || (ct.updatedAtMs || 0) > (localT.updatedAtMs || 0)) {
          if (localT) {
            const localParticipantMap = new Map(
              getAllParticipantsFromTournament(localT).map((p) => [p.id, p])
            );
            let mergedCt = ct;
            for (const lp of localParticipantMap.values()) {
              const cp = getAllParticipantsFromTournament(mergedCt).find((x) => x.id === lp.id);
              if (cp) {
                mergedCt = updateParticipantEverywhere(mergedCt, {
                  ...cp,
                  ...(lp.paymentProofUrl && !cp.paymentProofUrl
                    ? { paymentProofUrl: lp.paymentProofUrl }
                    : {}),
                  ...(lp.invoiceId && !cp.invoiceId ? { invoiceId: lp.invoiceId } : {}),
                  ...(lp.invoiceRef && !cp.invoiceRef ? { invoiceRef: lp.invoiceRef } : {}),
                  ...(lp.invoiceCreatedAt && !cp.invoiceCreatedAt
                    ? { invoiceCreatedAt: lp.invoiceCreatedAt }
                    : {}),
                  ...(lp.invoiceExpiresAt && !cp.invoiceExpiresAt
                    ? { invoiceExpiresAt: lp.invoiceExpiresAt }
                    : {}),
                });
              }
            }
            byId.set(ct.id, mergedCt);
          } else {
            byId.set(ct.id, ct);
          }
        }
      }
      serverState.tournaments = Array.from(byId.values());
    }

    if (registrationsByTournament) {
      serverState.tournaments = serverState.tournaments.map((t) => {
        const cloudRegs = registrationsByTournament[t.id];
        if (!cloudRegs || cloudRegs.length === 0) return t;
        let updatedT = t;
        const existing = getAllParticipantsFromTournament(updatedT);
        const existingIds = new Set(existing.map((p) => p.id));
        const missingRegs = cloudRegs.filter((r) => !existingIds.has(r.participant.id));

        if (missingRegs.length > 0 && updatedT.rounds[0]) {
          const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(updatedT);
          for (const reg of missingRegs) {
            const gn = groupsOrder.includes(reg.participant.groupName)
              ? reg.participant.groupName
              : groupsOrder[0];
            const seats = [...(groupSeatsMap.get(gn) || [null, null, null, null])];
            const preferredIdx =
              typeof reg.assignedSeatIndex === 'number' &&
              reg.assignedSeatIndex >= 0 &&
              reg.assignedSeatIndex < 4 &&
              !seats[reg.assignedSeatIndex]
                ? reg.assignedSeatIndex
                : seats.findIndex((s) => s === null);
            if (preferredIdx !== -1) {
              seats[preferredIdx] = reg.participant;
              groupSeatsMap.set(gn, seats);
            }
          }
          const rebuiltRound0 = buildGroupStageMatches(
            updatedT.id,
            groupSeatsMap,
            groupsOrder,
            false,
            true
          );
          const prevRound0 = updatedT.rounds[0].matches || [];
          const mergedRound0 = rebuiltRound0.map((nm) => {
            const oldMatch = prevRound0.find(
              (om) =>
                (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
                (om.groupName === nm.groupName &&
                  om.seatA === nm.seatA &&
                  om.seatB === nm.seatB &&
                  (om.leg === nm.leg || (om.leg === 'مباراة واحدة' && nm.leg === 'ذهاب'))) ||
                (om.id === nm.id && om.leg === nm.leg)
            );
            if (!oldMatch) return nm;
            const samePair =
              oldMatch.participantA?.id === nm.participantA?.id &&
              oldMatch.participantB?.id === nm.participantB?.id;
            if (!samePair) return nm;
            const nextScheduledAt = oldMatch.scheduledAt || nm.scheduledAt;
            const isMatchScheduled = Boolean(nextScheduledAt && nextScheduledAt !== 'لم يتحدد');
            return {
              ...nm,
              scheduledAt: nextScheduledAt,
              ...(oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
              ...(oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
              ...(oldMatch.scheduledPeriod ? { scheduledPeriod: oldMatch.scheduledPeriod } : {}),
              ...(oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
              leg: nm.leg || oldMatch.leg,
              scoreA: oldMatch.scoreA,
              scoreB: oldMatch.scoreB,
              winnerId: oldMatch.winnerId,
              status: (
                oldMatch.status === 'completed' || oldMatch.status === 'pending_review'
                  ? oldMatch.status
                  : nm.participantA && nm.participantB && isMatchScheduled
                  ? 'live'
                  : 'upcoming'
              ) as BracketMatch['status'],
            };
          });
          const nextCount = getAllParticipantsFromTournament({
            ...updatedT,
            rounds: updatedT.rounds.map((r, i) =>
              i === 0 ? { ...r, matches: mergedRound0 } : r
            ),
          }).length;
          updatedT = {
            ...updatedT,
            registeredCount: Math.max(updatedT.registeredCount, nextCount),
            rounds: updatedT.rounds.map((r, i) =>
              i === 0 ? { ...r, matches: mergedRound0 } : r
            ),
          };
        }

        const refreshed = getAllParticipantsFromTournament(updatedT);
        for (const reg of cloudRegs) {
          const ep = refreshed.find((p) => p.id === reg.participant.id);
          if (!ep) continue;
          const mergedHandles = reg.participant.checkedInHandles?.length
            ? Array.from(
                new Set([...(ep.checkedInHandles || []), ...reg.participant.checkedInHandles])
              )
            : ep.checkedInHandles;
          const shouldTakeCloudFee =
            ep.feeStatus !== 'paid' &&
            (reg.participant.feeStatus === 'paid' || reg.participant.feeStatus === 'waived');
          const shouldTakeCloudProofMeta =
            ep.feeStatus !== 'paid' &&
            !ep.paymentProofSubmittedAt &&
            Boolean(reg.participant.paymentProofSubmittedAt);
          if (
            (mergedHandles?.length || 0) !== (ep.checkedInHandles?.length || 0) ||
            shouldTakeCloudFee ||
            shouldTakeCloudProofMeta
          ) {
            updatedT = updateParticipantEverywhere(updatedT, {
              ...ep,
              ...(mergedHandles ? { checkedInHandles: mergedHandles } : {}),
              ...(shouldTakeCloudFee
                ? {
                    feeStatus: reg.participant.feeStatus,
                    feeConfirmedAt: reg.participant.feeConfirmedAt || ep.feeConfirmedAt,
                    feeVerificationState:
                      reg.participant.feeVerificationState || ep.feeVerificationState,
                    feeVerificationNote:
                      reg.participant.feeVerificationNote || ep.feeVerificationNote,
                  }
                : {}),
              ...(shouldTakeCloudProofMeta
                ? {
                    paymentMethod: reg.participant.paymentMethod || ep.paymentMethod,
                    paymentRef: reg.participant.paymentRef || ep.paymentRef,
                    feeVerificationState:
                      reg.participant.feeVerificationState || ep.feeVerificationState,
                    feeVerificationNote:
                      reg.participant.feeVerificationNote || ep.feeVerificationNote,
                    paymentProofSubmittedAt: reg.participant.paymentProofSubmittedAt,
                  }
                : {}),
            });
          }
        }
        return updatedT;
      });
    }

    if (Array.isArray(req.body?.paymentProofs) && req.body.paymentProofs.length > 0) {
      const proofs = req.body.paymentProofs as Array<{
        tournamentId: string;
        participantId: string;
        receiptImageUrl?: string;
        paymentRef?: string;
        verificationNote?: string;
      }>;
      for (const pr of proofs) {
        if (!pr.receiptImageUrl) continue;
        const tIdx = serverState.tournaments.findIndex((t) => t.id === pr.tournamentId);
        if (tIdx === -1) continue;
        const targetT = serverState.tournaments[tIdx];
        const ep = getAllParticipantsFromTournament(targetT).find(
          (p) => p.id === pr.participantId
        );
        if (ep && !ep.paymentProofUrl) {
          serverState.tournaments[tIdx] = updateParticipantEverywhere(targetT, {
            ...ep,
            paymentProofUrl: pr.receiptImageUrl,
            ...(pr.paymentRef && !ep.paymentRef ? { paymentRef: pr.paymentRef } : {}),
            ...(pr.verificationNote && !ep.feeVerificationNote
              ? { feeVerificationNote: pr.verificationNote }
              : {}),
          });
        }
      }
    }

    if (Array.isArray(liveFeed) && liveFeed.length > 0) {
      const feedMap = new Map<string, LiveFeedItem>();
      for (const f of serverState.liveFeed || []) feedMap.set(f.id, f);
      for (const f of liveFeed) feedMap.set(f.id, f);
      serverState.liveFeed = filterOutDummyLiveFeed(
        Array.from(feedMap.values()),
        serverState.tournaments
      ).slice(0, 30);
    } else {
      serverState.liveFeed = filterOutDummyLiveFeed(
        serverState.liveFeed || [],
        serverState.tournaments
      ).slice(0, 30);
    }

    if (Array.isArray(submissions) && submissions.length > 0) {
      const subMap = new Map<string, ResultSubmission>();
      for (const s of serverState.submissions || []) subMap.set(s.id, s);
      for (const s of submissions) {
        const existing = subMap.get(s.id);
        if (!existing || existing.status === 'pending') {
          subMap.set(s.id, s);
        }
      }
      serverState.submissions = Array.from(subMap.values());
    }

    ensureInvoicesForPaidTournaments();
    persistServerState();
    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
    });
  });

  // 5. Friend Requests & Chat
  app.post('/api/friends/request', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const { fromHandle, fromName, targetQuery, role } = (req.body || {}) as {
      fromHandle?: string;
      fromName?: string;
      targetQuery?: string;
      role?: string;
    };
    const senderUid = caller.uid;
    const senderProfile = serverState.profilesByUid?.[senderUid];
    const senderHandle = (senderProfile?.handle || fromHandle || '').trim();
    const senderName = (senderProfile?.displayName || fromName || senderHandle).trim();

    const target = lookupPlayerOnServer(targetQuery || '');
    if (!target) {
      res.status(404).json({ error: 'لم يتم العثور على لاعب بهذا اليوزر نيم أو الكود.' });
      return;
    }

    if (target.uid === senderUid || normalizeKey(target.handle) === normalizeKey(senderHandle)) {
      res.status(400).json({ error: 'لا يمكنك إرسال طلب صداقة لنفسك.' });
      return;
    }

    const existingFriends = serverState.friendsByUid?.[senderUid] || [];
    if (
      existingFriends.some(
        (f) => f.uid === target.uid || normalizeKey(f.handle) === normalizeKey(target.handle)
      )
    ) {
      res.status(400).json({ error: `@${target.handle} موجود بالفعل في قائمة أصدقائك.` });
      return;
    }

    const requests = [...(serverState.friendRequests || [])];
    const duplicate = requests.find(
      (r) =>
        r.status === 'pending' &&
        r.fromUid === senderUid &&
        (r.toUid === target.uid || normalizeKey(r.toHandle) === normalizeKey(target.handle))
    );
    if (duplicate) {
      res.status(400).json({ error: `تم إرسال طلب صداقة مسبقاً إلى @${target.handle}.` });
      return;
    }

    const reverseIdx = requests.findIndex(
      (r) =>
        r.status === 'pending' &&
        (r.fromUid === target.uid || normalizeKey(r.fromHandle) === normalizeKey(target.handle)) &&
        r.toUid === senderUid
    );

    if (reverseIdx !== -1) {
      const rev: FriendRequest = {
        ...requests[reverseIdx],
        status: 'accepted',
        respondedAt: new Date().toISOString(),
      };
      requests[reverseIdx] = rev;

      const myFriend: TeamMember = {
        id: `m-${target.uid}`,
        uid: target.uid,
        name: target.displayName || target.handle,
        handle: target.handle,
        role: role || rev.role || 'صديق',
        verified: true,
      };
      const theirFriend: TeamMember = {
        id: `m-${senderUid}`,
        uid: senderUid,
        name: senderName,
        handle: senderHandle,
        role: role || rev.role || 'صديق',
        verified: true,
      };

      serverState.friendRequests = requests;
      serverState.friendsByUid = {
        ...(serverState.friendsByUid || {}),
        [senderUid]: [...existingFriends, myFriend],
        [target.uid]: [...(serverState.friendsByUid?.[target.uid] || []), theirFriend],
      };
      persistServerState();

      broadcastToUids([senderUid, target.uid], {
        type: 'friend:updated',
        request: rev,
      });

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        request: rev,
        autoAccepted: true,
      });
      return;
    }

    const newReq: FriendRequest = {
      id: `fr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      fromUid: senderUid,
      fromHandle: senderHandle,
      fromName: senderName,
      fromPlayerCode: senderProfile?.playerCode || generatePlayerCodeFromUid(senderUid),
      toUid: target.uid,
      toHandle: target.handle,
      toName: target.displayName || target.handle,
      toPlayerCode: target.playerCode || 'ARENA-PLAYER',
      role: role?.trim() || 'صديق',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    serverState.friendRequests = [newReq, ...requests];
    persistServerState();

    broadcastToUids([target.uid], {
      type: 'friend:request',
      request: newReq,
    });

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      request: newReq,
      autoAccepted: false,
    });
  });

  app.post('/api/friends/respond', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const { requestId, action } = (req.body || {}) as {
      requestId?: string;
      action?: 'accept' | 'decline';
    };
    const requests = [...(serverState.friendRequests || [])];
    const idx = requests.findIndex((r) => r.id === requestId);
    if (idx === -1) {
      res.status(404).json({ error: 'طلب الصداقة غير موجود.' });
      return;
    }

    const original = requests[idx];
    const isRecipient = original.toUid === caller.uid;
    const isSenderCancelling = original.fromUid === caller.uid && action === 'decline';
    if (!isRecipient && !isSenderCancelling) {
      res.status(403).json({ error: 'غير مصرح بالرد على طلب صداقة لا يخصك.' });
      return;
    }

    const updated: FriendRequest = {
      ...original,
      status: action === 'accept' ? 'accepted' : 'declined',
      respondedAt: new Date().toISOString(),
    };
    requests[idx] = updated;
    serverState.friendRequests = requests;

    if (action === 'accept' && isRecipient) {
      const friendsByUid = { ...(serverState.friendsByUid || {}) };
      const senderList = [...(friendsByUid[original.fromUid] || [])];
      if (!senderList.some((m) => m.uid === original.toUid)) {
        senderList.push({
          id: `m-${original.toUid}`,
          uid: original.toUid,
          name: original.toName || original.toHandle,
          handle: original.toHandle,
          role: original.role || 'صديق',
          verified: true,
        });
      }
      friendsByUid[original.fromUid] = senderList;

      const receiverList = [...(friendsByUid[original.toUid] || [])];
      if (!receiverList.some((m) => m.uid === original.fromUid)) {
        receiverList.push({
          id: `m-${original.fromUid}`,
          uid: original.fromUid,
          name: original.fromName || original.fromHandle,
          handle: original.fromHandle,
          role: original.role || 'صديق',
          verified: true,
        });
      }
      friendsByUid[original.toUid] = receiverList;
      serverState.friendsByUid = friendsByUid;
    }

    persistServerState();
    broadcastToUids([original.fromUid, original.toUid], {
      type: 'friend:updated',
      request: updated,
    });

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      request: updated,
    });
  });

  app.get('/api/chat/messages', requireAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const uid = caller.uid;
    const messages = (serverState.friendMessages || []).filter(
      (m) =>
        (caller.emailVerified && m.channelId === 'team-group') ||
        m.senderUid === uid ||
        m.recipientUid === uid
    );
    const contacts = getChatContactsForUid(uid);
    res.json({ messages, contacts });
  });

  app.post('/api/chat/messages', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const { recipientUid, recipientHandle, text, clientMsgId } =
      (req.body || {}) as {
        recipientUid?: string;
        recipientHandle?: string;
        text?: string;
        clientMsgId?: string;
      };
    const cleanText = String(text || '').trim();
    if (!cleanText || !recipientUid) {
      res.status(400).json({ error: 'الرسالة فارغة.' });
      return;
    }

    const fromUid = caller.uid;
    const senderProfile = serverState.profilesByUid?.[fromUid];
    const fromHandle = senderProfile?.handle || caller.email.split('@')[0] || 'player';
    const fromName = senderProfile?.displayName || caller.name || fromHandle;
    const channelId =
      recipientUid === 'team-group'
        ? 'team-group'
        : [fromUid, recipientUid].sort().join('::');

    const msg: FriendChatMessage = {
      id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      clientMsgId,
      channelId,
      senderUid: fromUid,
      senderHandle: fromHandle,
      senderName: fromName,
      recipientUid,
      recipientHandle: recipientHandle || recipientUid,
      text: cleanText.slice(0, 1000),
      createdAt: new Date().toISOString(),
      readBy: [fromUid],
    };

    serverState.friendMessages = [...(serverState.friendMessages || []), msg].slice(-150);
    persistServerState();

    if (channelId === 'team-group') {
      broadcastToAuthenticated({ type: 'chat:message', message: msg }, true);
    } else {
      broadcastToUids([fromUid, recipientUid], { type: 'chat:message', message: msg });
    }

    res.json({ message: msg });
  });

  app.post('/api/chat/read', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const viewerUid = caller.uid;
    const { channelId } = (req.body || {}) as {
      channelId?: string;
    };
    const isAllowedChannel =
      channelId === 'team-group' ||
      (typeof channelId === 'string' && channelId.split('::').includes(viewerUid));
    if (channelId && isAllowedChannel) {
      let changed = false;
      serverState.friendMessages = (serverState.friendMessages || []).map((m) => {
        if (m.channelId !== channelId || m.senderUid === viewerUid) return m;
        const readBy = m.readBy || [];
        if (readBy.includes(viewerUid)) return m;
        changed = true;
        return { ...m, readBy: [...readBy, viewerUid] };
      });
      if (changed) {
        persistServerState();
        if (channelId === 'team-group') {
          broadcastToAuthenticated({ type: 'chat:read', viewerUid, channelId }, true);
        } else {
          const participants = channelId.split('::').filter(Boolean);
          broadcastToUids(participants, { type: 'chat:read', viewerUid, channelId });
        }
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/activity/offline', requireAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const ownHandle = serverState.profilesByUid?.[caller.uid]?.handle;
    if (ownHandle && !isPlaceholderHandle(ownHandle)) {
      serverState.activityByHandle = {
        ...(serverState.activityByHandle || {}),
        [normalizeKey(ownHandle)]: new Date().toISOString(),
      };
      persistServerState();
    }
    res.json({ ok: true });
  });

  // 6. Admin Verification, Gmail Access Manager & Players Directory
  app.post('/api/admin/verify', requireAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const isAdmin = isCallerAdmin(caller);
    res.json({ isAdmin });
  });

  app.post('/api/admin/handle', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({
        error: 'عذراً، صلاحية إضافة أدمن متاحة فقط لحسابات Gmail المعتمدة في الإدارة.',
      });
      return;
    }
    const rawEmail = typeof req.body?.adminHandle === 'string' ? req.body.adminHandle : '';
    const adminEmail = normalizeEmail(rawEmail);
    if (!adminEmail || !isValidEmailAddress(adminEmail)) {
      res.status(400).json({ error: 'يرجى إدخال بريد Gmail / بريد إلكتروني صحيح.' });
      return;
    }
    serverState.adminHandles = sanitizeAdminEmailList([
      ...(serverState.adminHandles || []),
      adminEmail,
    ]);
    persistServerState();
    res.json({
      state: buildViewerState({ email: callerEmail, emailVerified: true }),
    });
  });

  app.delete('/api/admin/handle', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({
        error: 'عذراً، صلاحية إزالة أدمن متاحة فقط لحسابات Gmail المعتمدة في الإدارة.',
      });
      return;
    }
    const rawEmail =
      typeof req.body?.adminHandle === 'string'
        ? req.body.adminHandle
        : typeof req.query.email === 'string'
        ? req.query.email
        : '';
    const targetEmail = normalizeEmail(rawEmail);
    if (!targetEmail || !isValidEmailAddress(targetEmail)) {
      res.status(400).json({ error: 'يرجى تحديد البريد الإلكتروني المطلوب إزالته.' });
      return;
    }
    if (BOOTSTRAPPED_ADMINS.includes(targetEmail)) {
      res.status(400).json({ error: 'لا يمكن إزالة حسابات الإدارة الأساسية المحمية.' });
      return;
    }
    serverState.adminHandles = sanitizeAdminEmailList(
      (serverState.adminHandles || []).filter((e) => normalizeEmail(e) !== targetEmail)
    );
    persistServerState();
    res.json({
      state: buildViewerState({ email: callerEmail, emailVerified: true }),
    });
  });

  app.post('/api/admin/maintenance', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({
        error: 'عذراً، صلاحية فتح أو إغلاق وضع الصيانة متاحة فقط لحسابات الإدارة المعتمدة.',
      });
      return;
    }
    const enabled = Boolean(req.body?.maintenanceMode);
    const updatedAtMs = Number(req.body?.updatedAtMs) || Date.now();
    const endsAtMs = enabled ? Math.max(0, Number(req.body?.maintenanceEndsAtMs) || 0) : 0;
    const durationMs = enabled ? Math.max(0, Number(req.body?.maintenanceDurationMs) || 0) : 0;
    const showPacman = req.body?.maintenanceShowPacman !== false;
    serverState.maintenanceMode = enabled;
    serverState.maintenanceEndsAtMs = endsAtMs;
    serverState.maintenanceDurationMs = durationMs;
    serverState.maintenanceShowPacman = showPacman;
    serverState.maintenanceUpdatedAtMs = updatedAtMs;
    persistServerState();

    broadcastAll({
      type: 'maintenance:updated',
      maintenanceMode: enabled,
      maintenanceEndsAtMs: endsAtMs,
      maintenanceDurationMs: durationMs,
      maintenanceShowPacman: showPacman,
      updatedAtMs,
    });

    res.json({
      ok: true,
      maintenanceMode: enabled,
      maintenanceEndsAtMs: endsAtMs,
      maintenanceDurationMs: durationMs,
      maintenanceShowPacman: showPacman,
      maintenanceUpdatedAtMs: updatedAtMs,
      state: buildViewerState(getViewerFromRequest(req)),
    });
  });

  app.get('/api/admin/players', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({
        error: 'الوصول لبيانات وأرقام اللاعبين محظور إلا لحسابات الإدارة المعتمدة.',
      });
      return;
    }

    const tournamentCountsByKey = new Map<string, Set<string>>();
    const registerTournamentParticipant = (key: string, tournamentId: string) => {
      const k = normalizeKey(key);
      if (!k) return;
      if (!tournamentCountsByKey.has(k)) tournamentCountsByKey.set(k, new Set());
      tournamentCountsByKey.get(k)!.add(tournamentId);
    };

    for (const t of serverState.tournaments || []) {
      for (const r of t.rounds || []) {
        for (const m of r.matches || []) {
          for (const side of [m.participantA, m.participantB]) {
            if (!side) continue;
            if (side.registeredByUid) registerTournamentParticipant(side.registeredByUid, t.id);
            if (side.username) registerTournamentParticipant(side.username, t.id);
          }
        }
      }
    }

    const byUid = new Map<string, AdminPlayerSummary>();
    const addOrMerge = (p: PlayerProfile) => {
      if (!p || !p.id) return;
      if (isPlaceholderHandle(p.handle) && !p.email && !p.whatsappNumber) return;
      const tSet = new Set<string>([
        ...(tournamentCountsByKey.get(normalizeKey(p.id)) || []),
        ...(tournamentCountsByKey.get(normalizeKey(p.handle)) || []),
      ]);
      const phone = sanitizeWhatsappInput(p.whatsappNumber || p.phoneOrDiscord || '');
      byUid.set(p.id, {
        id: p.id,
        displayName: (p.displayName || p.handle || '').trim(),
        handle: (p.handle || '').trim(),
        playerCode: (p.playerCode || '').trim(),
        email: (p.email || '').trim(),
        whatsappNumber: phone,
        city: (p.city || '').trim(),
        onboardingCompleted: Boolean(p.onboardingCompleted),
        updatedAt: p.lastActiveAt,
        tournamentsCount: tSet.size,
      });
    };

    for (const prof of Object.values(serverState.profilesByUid || {})) {
      addOrMerge(prof);
    }
    if (serverState.profile && !byUid.has(serverState.profile.id)) {
      addOrMerge(serverState.profile);
    }

    const players = Array.from(byUid.values()).sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '') ||
      a.displayName.localeCompare(b.displayName, 'ar')
    );

    res.json({ players });
  });

  app.post('/api/admin/players/sync-profiles', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة.' });
      return;
    }
    const { players } = (req.body || {}) as { players?: AdminPlayerSummary[] };
    if (!Array.isArray(players)) {
      res.json({ synced: 0 });
      return;
    }

    let synced = 0;
    serverState.profilesByUid = serverState.profilesByUid || {};
    for (const p of players) {
      if (!p || !p.id) continue;
      const existing = serverState.profilesByUid[p.id];
      const cleanEmail = p.email && isValidEmailAddress(p.email) ? p.email.trim() : existing?.email || '';
      const cleanHandle = (p.handle || existing?.handle || '').trim();
      const cleanDisplay = (p.displayName || existing?.displayName || cleanHandle || '').trim();
      const cleanPhone = sanitizeWhatsappInput(p.whatsappNumber || existing?.whatsappNumber || '');
      serverState.profilesByUid[p.id] = {
        ...(existing || {
          id: p.id,
          playerCode: p.playerCode || generatePlayerCodeFromUid(p.id),
          displayName: cleanDisplay || 'لاعب',
          handle: cleanHandle || 'player',
          city: p.city || '',
          phoneOrDiscord: cleanPhone,
          gameIds: { ctr: '', pool8: '', fc27: '' },
          registeredTournamentIds: [],
        }),
        id: p.id,
        playerCode: p.playerCode || existing?.playerCode || generatePlayerCodeFromUid(p.id),
        displayName: cleanDisplay || existing?.displayName || 'لاعب',
        handle: cleanHandle || existing?.handle || 'player',
        email: cleanEmail || undefined,
        whatsappNumber: cleanPhone || existing?.whatsappNumber,
        city: p.city || existing?.city || '',
        onboardingCompleted: Boolean(p.onboardingCompleted || existing?.onboardingCompleted),
        lastActiveAt: p.updatedAt || existing?.lastActiveAt,
      };
      synced += 1;
    }

    if (synced > 0) persistServerState();
    res.json({ synced });
  });

  // 7. Tournaments & Games CRUD (Admin Only)
  app.post('/api/tournaments', requireAdmin, (req: Request, res: Response) => {
    const payload = (req.body || {}) as {
      title?: string;
      gameSlug?: GameSlug;
      customGameName?: string;
      modeTag?: MatchFormatTag;
      venueName?: string;
      prizePool?: string;
      entryFee?: string;
      feePaymentNote?: string;
      maxSlots?: 4 | 8 | 16 | 32 | 64;
      rulesText?: string;
      openImmediately?: boolean;
    };
    const title = (payload.title || '').trim();
    if (!title) {
      res.status(400).json({ error: 'يرجى إدخال اسم البطولة.' });
      return;
    }

    const id = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const modeTag: MatchFormatTag = payload.modeTag || '1v1';
    const entryType: 'solo' | 'team' = modeTag === '1v1' ? 'solo' : 'team';
    const maxSlots = payload.maxSlots || 32;
    const { rounds } = generateBracketRounds(
      id,
      maxSlots,
      0,
      entryType === 'team',
      false,
      modeTag === '2v2'
    );
    const numGroups = Math.max(1, Math.ceil(maxSlots / 4));
    const cleanEntryFee =
      typeof payload.entryFee === 'string' && payload.entryFee.trim()
        ? payload.entryFee.trim().slice(0, 60)
        : 'مجاني';
    const cleanFeeNote =
      typeof payload.feePaymentNote === 'string' && payload.feePaymentNote.trim()
        ? payload.feePaymentNote.trim().slice(0, 240)
        : undefined;

    const newTournament: Tournament = {
      id,
      title,
      gameSlug: payload.gameSlug || 'fc27',
      customGameName: payload.customGameName?.trim() || undefined,
      modeTag,
      formatLabel:
        modeTag === '4v4'
          ? `فرق 4 ضد 4 · ${numGroups} مجموعات`
          : modeTag === '2v2'
          ? `ثنائيات 2 ضد 2 · ${numGroups} مجموعات`
          : `فردي 1 ضد 1 · ${numGroups} مجموعات`,
      venueName: payload.venueName?.trim() || 'Arena Hall',
      prizePool: payload.prizePool?.trim() || '5,000 EGP',
      entryFee: cleanEntryFee,
      ...(cleanFeeNote ? { feePaymentNote: cleanFeeNote } : {}),
      maxSlots,
      registeredCount: 0,
      registrationOpen: Boolean(payload.openImmediately),
      resultsEntryOpen: false,
      status: 'open',
      isFeatured: true,
      entryType,
      rules: (payload.rulesText || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      winnerName: null,
      rounds,
      updatedAtMs: Date.now(),
    };

    serverState.tournaments = [newTournament, ...serverState.tournaments];
    persistServerState();
    res.json({ state: buildViewerState(getViewerFromRequest(req)), tournament: newTournament });
  });

  // ============================================================
  // Admin Discount Codes Generator & Validation
  // ============================================================
  app.get('/api/admin/discount-codes', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لعرض أكواد الخصم.' });
      return;
    }
    res.json({
      discountCodes: serverState.discountCodes || [],
    });
  });

  app.post('/api/admin/discount-codes', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لتوليد أكواد الخصم.' });
      return;
    }

    const body = (req.body || {}) as {
      discountPercent?: number | string;
      customCode?: string;
      maxUses?: number | string | null;
      tournamentId?: string | null;
      note?: string;
    };

    const rawPercent = Number(normalizeDigits(String(body.discountPercent ?? '')));
    const discountPercent = Math.round(rawPercent);
    if (!Number.isFinite(rawPercent) || discountPercent < 1 || discountPercent > 100) {
      res.status(400).json({
        error: 'نسبة الخصم يجب أن تكون رقماً بين 1% و 100%.',
      });
      return;
    }

    const cleanCustom = normalizeDiscountCode(body.customCode);
    if (cleanCustom && cleanCustom.length < 3) {
      res.status(400).json({ error: 'الكود المخصص يجب أن لا يقل عن 3 أحرف/أرقام.' });
      return;
    }
    if (
      cleanCustom &&
      (serverState.discountCodes || []).some((c) => normalizeDiscountCode(c.code) === cleanCustom)
    ) {
      res.status(400).json({ error: 'هذا الكود موجود بالفعل — اختر كوداً آخر أو اتركه للتوليد التلقائي.' });
      return;
    }

    const rawMaxUses =
      body.maxUses === null || body.maxUses === undefined || String(body.maxUses).trim() === ''
        ? null
        : Math.round(Number(normalizeDigits(String(body.maxUses))));
    if (rawMaxUses !== null && (!Number.isFinite(rawMaxUses) || rawMaxUses < 1)) {
      res.status(400).json({ error: 'الحد الأقصى للاستخدام يجب أن يكون 1 على الأقل.' });
      return;
    }

    const cleanTournamentId =
      typeof body.tournamentId === 'string' && body.tournamentId.trim()
        ? body.tournamentId.trim()
        : null;
    if (
      cleanTournamentId &&
      !serverState.tournaments.some((t) => t.id === cleanTournamentId)
    ) {
      res.status(400).json({ error: 'البطولة المحددة لكود الخصم غير موجودة.' });
      return;
    }

    const record: DiscountCodeRecord = {
      id: `disc_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      code: cleanCustom || generateUniqueDiscountCode(discountPercent),
      discountPercent,
      maxUses: rawMaxUses,
      usedCount: 0,
      active: true,
      tournamentId: cleanTournamentId,
      note: typeof body.note === 'string' ? body.note.trim().slice(0, 120) : undefined,
      createdAt: new Date().toISOString(),
      createdBy: callerEmail,
    };

    serverState.discountCodes = [record, ...(serverState.discountCodes || [])].slice(0, 200);
    persistServerState();
    res.status(201).json({
      ok: true,
      discountCode: record,
      state: buildViewerState({ email: callerEmail, emailVerified: true }),
    });
  });

  app.patch('/api/admin/discount-codes/:id', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const list = serverState.discountCodes || [];
    const idx = list.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'كود الخصم غير موجود.' });
      return;
    }
    const body = (req.body || {}) as {
      active?: boolean;
      discountPercent?: number;
      maxUses?: number | null;
      note?: string;
    };
    const existing = list[idx];
    const nextPercent =
      typeof body.discountPercent === 'number' &&
      body.discountPercent >= 1 &&
      body.discountPercent <= 100
        ? Math.round(body.discountPercent)
        : existing.discountPercent;
    const updated: DiscountCodeRecord = {
      ...existing,
      active: typeof body.active === 'boolean' ? body.active : existing.active,
      discountPercent: nextPercent,
      maxUses: body.maxUses !== undefined ? body.maxUses : existing.maxUses,
      note: typeof body.note === 'string' ? body.note.trim().slice(0, 120) : existing.note,
    };
    serverState.discountCodes = list.map((item, i) => (i === idx ? updated : item));
    persistServerState();
    res.json({
      ok: true,
      discountCode: updated,
      state: buildViewerState({ email: callerEmail, emailVerified: true }),
    });
  });

  app.delete('/api/admin/discount-codes/:id', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    serverState.discountCodes = (serverState.discountCodes || []).filter((c) => c.id !== id);
    persistServerState();
    res.json({
      ok: true,
      state: buildViewerState({ email: callerEmail, emailVerified: true }),
    });
  });

  app.post('/api/discount-codes/validate', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      code?: string;
      tournamentId?: string;
      paymentCoverage?: PaymentCoverageMode;
      friendDueId?: string;
      invoiceId?: string;
      invoiceRef?: string;
      baseAmount?: number;
    };

    const code = normalizeDiscountCode(body.code);
    if (!code) {
      res.status(400).json({ ok: false, error: 'يرجى إدخال كود الخصم أولاً.' });
      return;
    }

    let resolvedTournamentId = body.tournamentId ? String(body.tournamentId).trim() : undefined;
    let baseAmount = Number(body.baseAmount) || 0;

    if (body.friendDueId) {
      const due = (serverState.friendDues || []).find((d) => d.id === String(body.friendDueId).trim());
      if (!due) {
        res.status(404).json({ ok: false, error: 'المستحق المالي غير موجود.' });
        return;
      }
      resolvedTournamentId = due.tournamentId;
      baseAmount = due.amountNumeric;
    } else if (body.invoiceId && body.invoiceRef) {
      const found = findParticipantByInvoice(String(body.invoiceId), String(body.invoiceRef));
      if (!found) {
        res.status(404).json({ ok: false, error: 'الفاتورة غير موجودة.' });
        return;
      }
      resolvedTournamentId = found.tournament.id;
      const cov = resolvePaymentCoverageMode(found.participant.paymentCoverage, found.tournament.modeTag);
      baseAmount =
        cov === 'self_only'
          ? computeTeamMemberShareAmount(found.tournament.entryFee, found.tournament.modeTag)
          : computeFullTeamFeeAmount(found.tournament.entryFee, found.tournament.modeTag);
    } else if (resolvedTournamentId) {
      const t = serverState.tournaments.find((item) => item.id === resolvedTournamentId);
      if (!t) {
        res.status(404).json({ ok: false, error: 'البطولة غير موجودة.' });
        return;
      }
      const coverageErr = assertFullTeamCoverageForNewRegistration(
        body.paymentCoverage,
        t.modeTag,
        t.entryFee
      );
      if (coverageErr) {
        res.status(400).json({ ok: false, error: coverageErr });
        return;
      }
      baseAmount = computeFullTeamFeeAmount(t.entryFee, t.modeTag);
    }

    const result = resolveDiscountForBaseAmount({
      rawCode: code,
      tournamentId: resolvedTournamentId,
      baseAmount,
    });
    if ('error' in result) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    if (!result.used) {
      res.status(400).json({ ok: false, error: 'كود الخصم غير صالح.' });
      return;
    }

    res.json({
      ok: true,
      code: result.record.code,
      discountPercent: result.discountPercent,
      originalAmount: result.originalAmount,
      discountAmount: result.discountAmount,
      finalAmount: result.finalAmount,
      note: result.record.note,
    });
  });

  app.patch('/api/admin/tournaments/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const idx = serverState.tournaments.findIndex((t) => t.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const payload = (req.body || {}) as {
      registrationOpen?: boolean;
      resultsEntryOpen?: boolean;
      title?: string;
      venueName?: string;
      prizePool?: string;
      entryFee?: string;
      feePaymentNote?: string;
      status?: Tournament['status'];
      modeTag?: MatchFormatTag;
      rulesText?: string;
    };
    const prev = serverState.tournaments[idx];
    const nextMode = payload.modeTag || prev.modeTag;

    const updated: Tournament = {
      ...prev,
      ...(typeof payload.registrationOpen === 'boolean'
        ? { registrationOpen: payload.registrationOpen }
        : {}),
      ...(typeof payload.resultsEntryOpen === 'boolean'
        ? { resultsEntryOpen: payload.resultsEntryOpen }
        : {}),
      ...(payload.title !== undefined ? { title: payload.title.trim() || prev.title } : {}),
      ...(payload.venueName !== undefined
        ? { venueName: payload.venueName.trim() || prev.venueName }
        : {}),
      ...(payload.prizePool !== undefined
        ? { prizePool: payload.prizePool.trim() || prev.prizePool }
        : {}),
      ...(payload.entryFee !== undefined
        ? { entryFee: payload.entryFee.trim().slice(0, 60) || 'مجاني' }
        : {}),
      ...(payload.feePaymentNote !== undefined
        ? { feePaymentNote: payload.feePaymentNote.trim().slice(0, 240) || undefined }
        : {}),
      ...(payload.status !== undefined ? { status: payload.status } : {}),
      ...(payload.modeTag !== undefined
        ? { modeTag: nextMode, entryType: nextMode === '1v1' ? 'solo' : 'team' }
        : {}),
      ...(payload.rulesText !== undefined
        ? {
            rules: payload.rulesText
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean),
          }
        : {}),
      updatedAtMs: Date.now(),
    };

    serverState.tournaments[idx] = updated;
    persistServerState();
    res.json({ state: buildViewerState(getViewerFromRequest(req)), tournament: updated });
  });

  app.delete('/api/admin/tournaments/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!serverState.tournaments.some((t) => t.id === id)) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }
    serverState.tournaments = serverState.tournaments.filter((t) => t.id !== id);
    serverState.submissions = (serverState.submissions || []).filter((s) => s.tournamentId !== id);
    serverState.liveFeed = (serverState.liveFeed || []).filter((f) => f.tournamentId !== id);
    serverState.notifications = (serverState.notifications || []).filter(
      (n) => n.tournamentId !== id
    );
    persistServerState();
    res.json({ state: buildViewerState(getViewerFromRequest(req)) });
  });

  app.delete('/api/admin/live-feed', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لحذف سجل الماتشات.' });
      return;
    }

    const feedId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const tournamentId =
      typeof req.query.tournamentId === 'string' ? req.query.tournamentId.trim() : '';

    const before = serverState.liveFeed || [];
    let nextFeed: LiveFeedItem[];
    if (feedId) {
      nextFeed = before.filter((f) => f.id !== feedId);
    } else if (tournamentId) {
      nextFeed = before.filter((f) => f.tournamentId !== tournamentId);
    } else {
      nextFeed = [];
    }

    serverState.liveFeed = nextFeed;
    persistServerState();
    res.json({
      ok: true,
      removedCount: Math.max(0, before.length - nextFeed.length),
      state: buildViewerState(getViewerFromRequest(req)),
    });
  });

  app.patch('/api/admin/games/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug || '') as GameSlug;
    const idx = serverState.games.findIndex((g) => g.slug === slug);
    if (idx === -1) {
      res.status(404).json({ error: 'اللعبة غير موجودة.' });
      return;
    }
    const payload = (req.body || {}) as {
      rulesText?: string;
      summary?: string;
      scoringSystem?: string;
      modeLabel?: string;
    };
    const prev = serverState.games[idx];
    const updated: GameInfo = {
      ...prev,
      rulesHighlights:
        payload.rulesText !== undefined
          ? payload.rulesText
              .split('\n')
              .map((r) => r.trim())
              .filter(Boolean)
          : prev.rulesHighlights,
      summary: payload.summary !== undefined ? payload.summary.trim() : prev.summary,
      scoringSystem:
        payload.scoringSystem !== undefined ? payload.scoringSystem.trim() : prev.scoringSystem,
      modeLabel: payload.modeLabel !== undefined ? payload.modeLabel.trim() : prev.modeLabel,
      updatedAtMs: Date.now(),
    };
    serverState.games[idx] = updated;
    persistServerState();
    res.json({ state: buildViewerState(getViewerFromRequest(req)), game: updated });
  });

  // 7b. Verify Entry Fee Receipt Proof (Pre-Registration Check)
  app.post('/api/tournaments/:id/verify-payment', requireVerifiedAuth, async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const t = serverState.tournaments.find((item) => item.id === id);
    if (!t) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const payload = (req.body || {}) as {
      paymentMethod?: PaymentMethod;
      paymentRef?: string;
      smsText?: string;
      proofImageUrl?: string;
      participantId?: string;
      paymentCoverage?: PaymentCoverageMode;
    };

    const allowedMethods: PaymentMethod[] = ['vodafone_cash', 'instapay', 'cash'];
    const method: PaymentMethod =
      payload.paymentMethod && allowedMethods.includes(payload.paymentMethod)
        ? payload.paymentMethod
        : 'vodafone_cash';
    const coverageErr = assertFullTeamCoverageForNewRegistration(
      payload.paymentCoverage,
      t.modeTag,
      t.entryFee
    );
    if (coverageErr) {
      res.status(400).json({ error: coverageErr });
      return;
    }
    const requiredAmountOverride = undefined;

    const result = await inspectPaymentProof({
      tournament: t,
      method,
      paymentRef: payload.paymentRef,
      smsText: payload.smsText,
      proofImageUrl: payload.proofImageUrl,
      excludeParticipantId: payload.participantId,
      requiredAmountOverride,
    });

    res.json({
      verdict: result.verdict,
      reasonAr: result.reasonAr,
      verifiedTokenId: result.verifiedTokenId,
      detectedMethod: result.detectedMethod,
      detectedAmount: result.detectedAmount,
      extractedRef: result.extractedRef,
      recipientMatched: result.recipientMatched,
      amountMatched: result.amountMatched,
    });
  });

  // 8. Tournament Registration
  app.post('/api/tournaments/:id/register', requireVerifiedAuth, async (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const id = String(req.params.id || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === id);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const t = serverState.tournaments[tIdx];
    if (!t.registrationOpen) {
      res.status(400).json({ error: 'التسجيل مغلق حالياً من قبل الإدارة.' });
      return;
    }
    if (t.registeredCount >= t.maxSlots) {
      res.status(400).json({ error: 'اكتمل العدد الأقصى للمشاركين في هذه البطولة.' });
      return;
    }

    const payload = (req.body || {}) as {
      uid?: string;
      mode?: 'solo' | 'team';
      paymentCoverage?: PaymentCoverageMode;
      teamName?: string;
      members?: TeamRosterMember[];
      username?: string;
      teammateUsername?: string;
      email?: string;
      isSelfCaptain?: boolean;
      captainDisplayName?: string;
      payerName?: string;
      payerPhone?: string;
      paymentMethod?: PaymentMethod;
      paymentRef?: string;
      proofImageUrl?: string;
      smsText?: string;
      verifiedTokenId?: string;
      discountCode?: string;
    };

    const uid = caller.uid;
    const cleanUsername = (payload.username || '').trim().replace(/^@+/, '');
    if (!cleanUsername) {
      res.status(400).json({ error: 'يرجى إدخال اليوزر نيم للمتابعة.' });
      return;
    }

    const viewerCheck = {
      uid: caller.uid,
      handle: serverState.profilesByUid?.[caller.uid]?.handle || cleanUsername,
      email: caller.email,
      emailVerified: caller.emailVerified,
    };
    if (!isRequestFromVerifiedAdmin(req)) {
      const blockingDues = findViewerPendingDues(viewerCheck);
      if (blockingDues.length > 0) {
        res.status(403).json({
          error: `عليك مستحقات مالية معلقة (${blockingDues[0].amountNumeric} ج.م لبطولة ${blockingDues[0].tournamentTitle}) — يرجى سداد الفلوس اللي عليك أولاً للدخول.`,
          pendingDues: blockingDues,
        });
        return;
      }
    }

    const existingParticipants = getAllParticipantsFromTournament(t);
    if (
      existingParticipants.some(
        (p) =>
          (p.registeredByUid && p.registeredByUid === uid) ||
          normalizeKey(p.username) === normalizeKey(cleanUsername)
      )
    ) {
      res.status(400).json({ error: 'أنت مسجل بالفعل في هذه البطولة.' });
      return;
    }

    const requiredSize = getRequiredTeamSize(t.modeTag);
    const coverageErr = assertFullTeamCoverageForNewRegistration(
      payload.paymentCoverage,
      t.modeTag,
      t.entryFee
    );
    if (coverageErr) {
      res.status(400).json({ error: coverageErr });
      return;
    }
    const effectiveCoverage: PaymentCoverageMode = t.modeTag === '1v1' ? 'solo' : 'full_team';
    const rosterCheck = validateAndNormalizeTeamRoster({
      members: payload.members,
      requiredSize,
      modeTag: t.modeTag,
      captainUid: uid,
      cleanCaptainUsername: cleanUsername,
      captainDisplayName: payload.captainDisplayName,
    });
    if (!rosterCheck.ok) {
      res.status(400).json({ error: rosterCheck.error });
      return;
    }
    const roster = rosterCheck.roster;

    const freeTournament = isFreeEntryFee(t.entryFee);
    const baseChargeAmount = freeTournament ? 0 : computeFullTeamFeeAmount(t.entryFee, t.modeTag);

    let appliedDiscountCode: string | undefined;
    let appliedDiscountPercent: number | undefined;
    let effectiveChargeAmount = baseChargeAmount;

    if (!freeTournament && payload.discountCode) {
      const discCheck = resolveDiscountForBaseAmount({
        rawCode: payload.discountCode,
        tournamentId: t.id,
        baseAmount: baseChargeAmount,
      });
      if ('error' in discCheck) {
        res.status(400).json({ error: discCheck.error });
        return;
      }
      if (discCheck.used) {
        appliedDiscountCode = discCheck.record.code;
        appliedDiscountPercent = discCheck.discountPercent;
        effectiveChargeAmount = discCheck.finalAmount;
      }
    }

    const discountFreeUsed = !freeTournament && Boolean(appliedDiscountCode) && effectiveChargeAmount <= 0;

    const allowedMethods: PaymentMethod[] = ['vodafone_cash', 'instapay', 'cash', 'free'];
    const requestedMethod: PaymentMethod =
      payload.paymentMethod && allowedMethods.includes(payload.paymentMethod)
        ? payload.paymentMethod
        : 'vodafone_cash';
    let resolvedPaymentMethod: PaymentMethod =
      freeTournament || discountFreeUsed ? 'free' : requestedMethod;
    let cleanPaymentRef =
      discountFreeUsed && appliedDiscountCode
        ? `DISC-${appliedDiscountCode}`
        : !freeTournament && typeof payload.paymentRef === 'string' && payload.paymentRef.trim()
        ? payload.paymentRef.trim().slice(0, 80)
        : undefined;

    let resolvedFeeStatus: FeeStatus =
      freeTournament || discountFreeUsed ? 'waived' : 'pending';
    let resolvedVerificationState: FeeVerificationState =
      freeTournament || discountFreeUsed ? 'auto_verified' : 'unverified';
    let resolvedVerificationNote: string | undefined = discountFreeUsed
      ? `تم تطبيق كود خصم ${appliedDiscountPercent || 100}% (${appliedDiscountCode}) وتأكيد الحجز مجاناً ✓`
      : undefined;
    let resolvedProofUrl: string | undefined;
    let resolvedProofSubmittedAt: string | undefined =
      discountFreeUsed ? new Date().toISOString() : undefined;
    let resolvedConfirmedAt: string | undefined =
      discountFreeUsed ? new Date().toISOString() : undefined;
    let proofHashToRecord = '';
    let extractedRefToRecord = '';

    if (!freeTournament && !discountFreeUsed) {
      const tokenRecord = payload.verifiedTokenId
        ? verifiedProofTokens.get(payload.verifiedTokenId)
        : undefined;

      if (
        tokenRecord &&
        tokenRecord.tournamentId === t.id &&
        Date.now() - tokenRecord.createdAtMs <= 30 * 60 * 1000
      ) {
        const dupErr = checkDuplicateProof({
          tournamentId: t.id,
          proofHash: tokenRecord.proofHash,
          paymentRef: cleanPaymentRef || tokenRecord.paymentRef,
        });
        if (dupErr) {
          res.status(400).json({ error: dupErr });
          return;
        }
        verifiedProofTokens.delete(tokenRecord.tokenId);
        resolvedFeeStatus = 'paid';
        resolvedVerificationState = 'auto_verified';
        resolvedVerificationNote = tokenRecord.reasonAr;
        resolvedPaymentMethod = tokenRecord.method || resolvedPaymentMethod;
        cleanPaymentRef = cleanPaymentRef || tokenRecord.paymentRef || tokenRecord.extractedRef;
        resolvedProofUrl = tokenRecord.proofImageUrl;
        resolvedProofSubmittedAt = new Date().toISOString();
        resolvedConfirmedAt = new Date().toISOString();
        proofHashToRecord = tokenRecord.proofHash || '';
        extractedRefToRecord = tokenRecord.extractedRef || '';
      } else if (payload.proofImageUrl || payload.smsText) {
        const checkRes = await inspectPaymentProof({
          tournament: t,
          method: resolvedPaymentMethod,
          paymentRef: cleanPaymentRef,
          smsText: payload.smsText,
          proofImageUrl: payload.proofImageUrl,
          requiredAmountOverride: effectiveChargeAmount > 0 ? effectiveChargeAmount : undefined,
        });
        if (checkRes.verdict === 'duplicate' || checkRes.verdict === 'mismatch') {
          res.status(400).json({ error: checkRes.reasonAr });
          return;
        }
        resolvedProofUrl = checkRes.cleanImageUrl;
        resolvedProofSubmittedAt = new Date().toISOString();
        proofHashToRecord = checkRes.proofHash || '';
        extractedRefToRecord = checkRes.extractedRef || '';
        cleanPaymentRef = cleanPaymentRef || checkRes.extractedRef || undefined;
        if (checkRes.verdict === 'auto_verified') {
          if (checkRes.verifiedTokenId) verifiedProofTokens.delete(checkRes.verifiedTokenId);
          resolvedFeeStatus = 'paid';
          resolvedVerificationState = 'auto_verified';
          resolvedVerificationNote = checkRes.reasonAr;
          resolvedConfirmedAt = new Date().toISOString();
        } else {
          resolvedFeeStatus = 'pending';
          resolvedVerificationState = 'under_review';
          resolvedVerificationNote = checkRes.reasonAr;
        }
      } else if (cleanPaymentRef) {
        const dupErr = checkDuplicateProof({
          tournamentId: t.id,
          paymentRef: cleanPaymentRef,
        });
        if (dupErr) {
          res.status(400).json({ error: dupErr });
          return;
        }
        resolvedFeeStatus = 'pending';
        resolvedVerificationState = 'under_review';
        resolvedVerificationNote = 'تم إدخال رقم العملية بانتظار مطابقة الإدارة.';
        resolvedProofSubmittedAt = new Date().toISOString();
      }
    }

    const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
    const availableSlots: { groupName: string; seatIdx: number; occupied: number }[] = [];
    for (const gn of groupsOrder) {
      const seats = groupSeatsMap.get(gn) || [null, null, null, null];
      const occupied = seats.filter(Boolean).length;
      seats.forEach((s, idx) => {
        if (!s) availableSlots.push({ groupName: gn, seatIdx: idx, occupied });
      });
    }

    if (availableSlots.length === 0) {
      res.status(400).json({ error: 'لا توجد مقاعد متاحة في المجموعات.' });
      return;
    }

    const minOccupied = Math.min(...availableSlots.map((a) => a.occupied));
    const balancedSlots = availableSlots.filter((a) => a.occupied === minOccupied);
    const chosen = balancedSlots[Math.floor(Math.random() * balancedSlots.length)];

    const participantId = `${t.id}-p-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    const isTeam =
      t.modeTag !== '1v1' ? roster.length > 1 || payload.mode === 'team' : payload.mode === 'team';
    const displayName =
      isTeam && payload.teamName?.trim()
        ? payload.teamName.trim()
        : payload.captainDisplayName?.trim() || cleanUsername;

    const viewerProfile = serverState.profilesByUid?.[uid] || serverState.profile;
    const resolvedEmail = caller.email || viewerProfile.email || undefined;
    const resolvedPayerName =
      String(payload.payerName || '').trim().slice(0, 80) ||
      payload.captainDisplayName?.trim() ||
      viewerProfile.displayName ||
      displayName;
    const resolvedPayerPhone = extractCleanPayerPhone(
      payload.payerPhone,
      cleanPaymentRef,
      viewerProfile.whatsappNumber || viewerProfile.phoneOrDiscord
    );

    if (!freeTournament && (proofHashToRecord || cleanPaymentRef || extractedRefToRecord)) {
      recordUsedProofInLedger({
        tournamentId: t.id,
        proofHash: proofHashToRecord,
        paymentRef: cleanPaymentRef,
        extractedRef: extractedRefToRecord,
      });
    }

    const invoiceCreds = !freeTournament ? generateInvoiceCredentials() : null;

    const newParticipant: BracketParticipant = {
      id: participantId,
      name: displayName,
      teamName: isTeam ? payload.teamName?.trim() || displayName : undefined,
      username: cleanUsername,
      email: resolvedEmail,
      hasEmail: Boolean(resolvedEmail),
      teammateUsername:
        roster.length > 1
          ? payload.teammateUsername?.trim().replace(/^@+/, '') ||
            roster[1]?.username ||
            roster[1]?.name ||
            undefined
          : undefined,
      rosterMembers: roster,
      registeredByUid: uid,
      groupName: chosen.groupName,
      seed: existingParticipants.length + 1,
      gameId: viewerProfile.gameIds?.[t.gameSlug === 'ctr' ? 'ctr' : 'fc27'] || '',
      isTeam,
      checkedInHandles: [],
      feeStatus: resolvedFeeStatus,
      paymentMethod: resolvedPaymentMethod,
      paymentCoverage: effectiveCoverage,
      payerName: resolvedPayerName,
      payerPhone: resolvedPayerPhone,
      ...(cleanPaymentRef ? { paymentRef: cleanPaymentRef } : {}),
      ...(resolvedConfirmedAt ? { feeConfirmedAt: resolvedConfirmedAt } : {}),
      feeVerificationState: resolvedVerificationState,
      ...(resolvedVerificationNote ? { feeVerificationNote: resolvedVerificationNote } : {}),
      ...(resolvedProofUrl ? { paymentProofUrl: resolvedProofUrl } : {}),
      ...(resolvedProofSubmittedAt ? { paymentProofSubmittedAt: resolvedProofSubmittedAt } : {}),
      ...(appliedDiscountCode ? { appliedDiscountCode } : {}),
      ...(appliedDiscountPercent ? { appliedDiscountPercent } : {}),
      ...(invoiceCreds || {}),
    };

    const seats = [...(groupSeatsMap.get(chosen.groupName) || [null, null, null, null])];
    seats[chosen.seatIdx] = newParticipant;
    groupSeatsMap.set(chosen.groupName, seats);

    const rebuiltRound0Matches = buildGroupStageMatches(
      t.id,
      groupSeatsMap,
      groupsOrder,
      false,
      true
    );
    const prevRound0Matches = t.rounds[0]?.matches || [];
    const mergedRound0Matches = rebuiltRound0Matches.map((nm) => {
      const oldMatch = prevRound0Matches.find(
        (om) =>
          (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
          (om.groupName === nm.groupName &&
            om.seatA === nm.seatA &&
            om.seatB === nm.seatB &&
            (om.leg === nm.leg || (om.leg === 'مباراة واحدة' && nm.leg === 'ذهاب'))) ||
          (om.id === nm.id && om.leg === nm.leg)
      );
      if (!oldMatch) return nm;
      const samePair =
        oldMatch.participantA?.id === nm.participantA?.id &&
        oldMatch.participantB?.id === nm.participantB?.id;
      if (!samePair) return nm;
      const nextSchedule = oldMatch.scheduledAt || nm.scheduledAt;
      const isScheduled = Boolean(nextSchedule && nextSchedule !== 'لم يتحدد');
      return {
        ...nm,
        scheduledAt: nextSchedule,
        ...(typeof oldMatch.scheduledAtMs === 'number'
          ? { scheduledAtMs: oldMatch.scheduledAtMs }
          : {}),
        ...(oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
        ...(oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
        ...(oldMatch.scheduledPeriod ? { scheduledPeriod: oldMatch.scheduledPeriod } : {}),
        ...(oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
        leg: nm.leg || oldMatch.leg,
        scoreA: oldMatch.scoreA,
        scoreB: oldMatch.scoreB,
        winnerId: oldMatch.winnerId,
        status: (
          oldMatch.status === 'completed' || oldMatch.status === 'pending_review'
            ? oldMatch.status
            : nm.participantA && nm.participantB && isScheduled
            ? oldMatch.scheduledDate || typeof oldMatch.scheduledAtMs === 'number'
              ? suggestMatchStatusFromSchedule({
                  date: oldMatch.scheduledDate,
                  time: oldMatch.scheduledTime,
                  period: oldMatch.scheduledPeriod,
                  scheduledAtMs: oldMatch.scheduledAtMs,
                  hasWinner: Boolean(oldMatch.winnerId),
                  scoreA: oldMatch.scoreA,
                  scoreB: oldMatch.scoreB,
                })
              : 'live'
            : 'upcoming'
        ) as BracketMatch['status'],
      };
    });

    const nextRegisteredCount = Math.min(t.maxSlots, existingParticipants.length + 1);
    const capacityCompleted = nextRegisteredCount >= t.maxSlots;

    const rawUpdatedTournament: Tournament = {
      ...t,
      registeredCount: nextRegisteredCount,
      status: capacityCompleted ? 'ongoing' : t.status,
      resultsEntryOpen: t.resultsEntryOpen || capacityCompleted,
      rounds: t.rounds.map((r, idx) =>
        idx === 0 ? { ...r, matches: mergedRound0Matches } : r
      ),
      updatedAtMs: Date.now(),
    };
    const updatedTournament = normalizeFinalRoundSingleMatch(rawUpdatedTournament).tournament;
    serverState.tournaments[tIdx] = updatedTournament;

    if (resolvedFeeStatus === 'paid' || (discountFreeUsed && resolvedFeeStatus === 'waived')) {
      if (appliedDiscountCode) {
        consumeDiscountCodeUsage(appliedDiscountCode);
      }
      ensureConfirmedBookingForParticipant({
        bookingId: `reg_${newParticipant.id}`,
        tournament: updatedTournament,
        participant: newParticipant,
        amountNumeric: effectiveChargeAmount,
        paymentMethod: resolvedPaymentMethod,
        referenceNumber: cleanPaymentRef,
        confirmedAt: resolvedConfirmedAt || new Date().toISOString(),
      });
    }

    if (!freeTournament) {
      const rosterHandles = roster
        .map((m) => m.username || m.name)
        .filter((x): x is string => Boolean(x));
      const beneficiaryHandles =
        effectiveCoverage === 'full_team'
          ? Array.from(new Set([cleanUsername, ...rosterHandles]))
          : [cleanUsername];
      const beneficiaryUids = beneficiaryHandles
        .map((h) => resolveDirectoryProfileMatch(h).uid)
        .filter((x): x is string => Boolean(x));

      const isConfirmedPaidOrWaived =
        resolvedFeeStatus === 'paid' || (discountFreeUsed && resolvedFeeStatus === 'waived');
      recordPaymentLog({
        orderId: `reg_${newParticipant.id}`,
        reference: cleanPaymentRef,
        invoiceId: newParticipant.invoiceId,
        invoiceRef: newParticipant.invoiceRef,
        tournamentId: t.id,
        tournamentTitle: t.title,
        participantId: newParticipant.id,
        uid,
        payerName: resolvedPayerName,
        payerUsername: cleanUsername,
        payerPhone: resolvedPayerPhone,
        beneficiaryHandles,
        beneficiaryUids: Array.from(new Set([uid, ...beneficiaryUids])),
        amountNumeric: effectiveChargeAmount,
        currency: 'EGP',
        paymentMethod: resolvedPaymentMethod,
        coverageMode: effectiveCoverage,
        status: isConfirmedPaidOrWaived
          ? 'paid'
          : resolvedVerificationState === 'under_review'
          ? 'under_review'
          : 'pending',
        invoiceTitle: `Arena Pro لبطولة ${t.title}`,
        bookingConfirmed: isConfirmedPaidOrWaived,
        createdAt: new Date().toISOString(),
        confirmedAt: resolvedConfirmedAt,
      });
    }

    const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
    const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
    const template = buildPlayerEmailTemplate({
      playerName: displayName,
      tournamentTitle: t.title,
      gameName,
      groupName: chosen.groupName,
      scheduledAt: 'لم يتحدد',
      venueName: t.venueName,
      prizePool: t.prizePool,
      entryFee: formatTeamEntryFeeBreakdown(t.entryFee, t.modeTag, true),
      appUrl: getAppBaseUrl(req),
    });

    const delivery = await sendEmailIfConfigured({
      to: resolvedEmail,
      subject: template.subject,
      text: template.text,
      html: template.html,
    });

    const notif: PlayerNotification = {
      id: `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tournamentId: t.id,
      tournamentTitle: t.title,
      participantId: newParticipant.id,
      recipientName: displayName,
      recipientEmail: resolvedEmail,
      groupName: chosen.groupName,
      scheduledAt: 'لم يتحدد',
      subject: template.subject,
      message: template.text,
      deliveryStatus: delivery.deliveryStatus,
      deliveryNote: delivery.deliveryNote,
      createdAt: new Date().toISOString(),
    };
    serverState.notifications = [notif, ...(serverState.notifications || [])].slice(0, 60);

    const updatedProfile: PlayerProfile = {
      ...viewerProfile,
      registeredTournamentIds: Array.from(
        new Set([...(viewerProfile.registeredTournamentIds || []), t.id])
      ),
    };
    serverState.profilesByUid = {
      ...(serverState.profilesByUid || {}),
      [uid]: updatedProfile,
    };
    if (serverState.profile.id === uid) {
      serverState.profile = updatedProfile;
    }

    persistServerState();
    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      participant: newParticipant,
      invoice:
        newParticipant.invoiceId && newParticipant.invoiceRef
          ? {
              invoiceId: newParticipant.invoiceId,
              invoiceRef: newParticipant.invoiceRef,
            }
          : null,
      assignedGroup: chosen.groupName,
      assignedSeatIndex: chosen.seatIdx,
      capacityCompleted,
      emailDeliveryStatus: delivery.deliveryStatus,
    });
  });

  // 8b. Post-Registration Payment Proof Submission & Auto-Verification
  app.post(
    '/api/tournaments/:id/participants/:participantId/submit-proof',
    requireVerifiedAuth,
    async (req: Request, res: Response) => {
      const caller = getCallerFromRequest(req)!;
      const tournamentId = String(req.params.id || '');
      const participantId = String(req.params.participantId || '');
      const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
      if (tIdx === -1) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      const t = serverState.tournaments[tIdx];
      const target = getAllParticipantsFromTournament(t).find((p) => p.id === participantId);
      if (!target) {
        res.status(404).json({ error: 'المشارك غير موجود في هذه البطولة.' });
        return;
      }

      if (isFreeEntryFee(t.entryFee)) {
        res.status(400).json({ error: 'هذه البطولة مجانية ولا تتطلب إثبات دفع.' });
        return;
      }

      const isAdmin = isCallerAdmin(caller);
      if (!isAdmin && (!target.registeredByUid || target.registeredByUid !== caller.uid)) {
        res.status(403).json({ error: 'يمكن فقط لصاحب التسجيل أو الإدارة رفع إثبات الدفع.' });
        return;
      }

      const payload = (req.body || {}) as {
        paymentMethod?: PaymentMethod;
        paymentRef?: string;
        payerName?: string;
        payerPhone?: string;
        smsText?: string;
        proofImageUrl?: string;
        discountCode?: string;
      };

      const effectiveCoverage = resolvePaymentCoverageMode(target.paymentCoverage, t.modeTag);
      const baseAmount =
        effectiveCoverage === 'self_only'
          ? computeTeamMemberShareAmount(t.entryFee, t.modeTag)
          : computeFullTeamFeeAmount(t.entryFee, t.modeTag);

      let appliedDiscountCode = target.appliedDiscountCode;
      let appliedDiscountPercent = target.appliedDiscountPercent;
      let effectiveAmount = baseAmount;

      if (payload.discountCode) {
        const discCheck = resolveDiscountForBaseAmount({
          rawCode: payload.discountCode,
          tournamentId: t.id,
          baseAmount,
        });
        if ('error' in discCheck) {
          res.status(400).json({ error: discCheck.error });
          return;
        }
        if (discCheck.used) {
          appliedDiscountCode = discCheck.record.code;
          appliedDiscountPercent = discCheck.discountPercent;
          effectiveAmount = discCheck.finalAmount;
        }
      } else if (appliedDiscountPercent && appliedDiscountPercent > 0) {
        effectiveAmount = applyPercentageDiscount(baseAmount, appliedDiscountPercent).finalAmount;
      }

      const discountFreeUsed = Boolean(appliedDiscountCode) && effectiveAmount <= 0;
      const isFreePass = discountFreeUsed;

      const allowedMethods: PaymentMethod[] = ['vodafone_cash', 'instapay', 'cash', 'free'];
      const method: PaymentMethod = isFreePass
        ? 'free'
        : payload.paymentMethod && allowedMethods.includes(payload.paymentMethod)
        ? payload.paymentMethod
        : target.paymentMethod || 'vodafone_cash';
      const cleanRef =
        discountFreeUsed && appliedDiscountCode
          ? `DISC-${appliedDiscountCode}`
          : typeof payload.paymentRef === 'string' && payload.paymentRef.trim()
          ? payload.paymentRef.trim().slice(0, 80)
          : target.paymentRef;

      let verdict: 'auto_verified' | 'needs_review' = 'auto_verified';
      let verificationReasonAr = `تم تطبيق كود خصم ${appliedDiscountPercent || 100}% (${appliedDiscountCode}) وتأكيد الحجز مجاناً ✓`;
      let cleanImageUrl: string | undefined;
      let resolvedRef: string | undefined = cleanRef;

      if (!isFreePass) {
        const checkRes = await inspectPaymentProof({
          tournament: t,
          method,
          paymentRef: cleanRef,
          smsText: payload.smsText,
          proofImageUrl: payload.proofImageUrl,
          excludeParticipantId: target.id,
          requiredAmountOverride: effectiveAmount > 0 ? effectiveAmount : undefined,
        });

        if (checkRes.verdict === 'duplicate' || checkRes.verdict === 'mismatch') {
          res.status(400).json({
            error: checkRes.reasonAr,
            verdict: checkRes.verdict,
          });
          return;
        }

        resolvedRef = cleanRef || checkRes.extractedRef || undefined;
        if (checkRes.proofHash || resolvedRef || checkRes.extractedRef) {
          recordUsedProofInLedger({
            tournamentId: t.id,
            proofHash: checkRes.proofHash,
            paymentRef: resolvedRef,
            extractedRef: checkRes.extractedRef,
          });
        }

        if (checkRes.verdict === 'auto_verified' && checkRes.verifiedTokenId) {
          verifiedProofTokens.delete(checkRes.verifiedTokenId);
        }
        verdict = checkRes.verdict === 'auto_verified' ? 'auto_verified' : 'needs_review';
        verificationReasonAr = checkRes.reasonAr;
        cleanImageUrl = checkRes.cleanImageUrl;
      }

      const isAutoPaid = verdict === 'auto_verified';
      const targetProfile =
        (target.registeredByUid ? serverState.profilesByUid?.[target.registeredByUid] : undefined) ||
        serverState.profile;
      const resolvedPayerName =
        String(payload.payerName || '').trim().slice(0, 80) ||
        target.payerName ||
        target.teamName ||
        target.name ||
        target.username;
      const resolvedPayerPhone = extractCleanPayerPhone(
        payload.payerPhone || target.payerPhone,
        resolvedRef,
        targetProfile?.whatsappNumber
      );
      const nowIso = new Date().toISOString();

      const updatedParticipant: BracketParticipant = {
        ...target,
        paymentMethod: method,
        ...(resolvedRef ? { paymentRef: resolvedRef } : {}),
        payerName: resolvedPayerName,
        payerPhone: resolvedPayerPhone,
        feeStatus: isFreePass ? 'waived' : isAutoPaid ? 'paid' : 'pending',
        feeVerificationState: isAutoPaid ? 'auto_verified' : 'under_review',
        feeVerificationNote: verificationReasonAr,
        feeRejectionReason: undefined,
        ...(cleanImageUrl ? { paymentProofUrl: cleanImageUrl } : {}),
        paymentProofSubmittedAt: nowIso,
        ...(appliedDiscountCode ? { appliedDiscountCode } : {}),
        ...(appliedDiscountPercent ? { appliedDiscountPercent } : {}),
        ...(isAutoPaid ? { feeConfirmedAt: nowIso } : {}),
      };

      const updatedTournament = updateParticipantEverywhere(t, updatedParticipant);
      serverState.tournaments[tIdx] = updatedTournament;

      if (isAutoPaid) {
        if (appliedDiscountCode) {
          consumeDiscountCodeUsage(appliedDiscountCode);
        }
        ensureConfirmedBookingForParticipant({
          bookingId: `proof_${updatedParticipant.id}`,
          tournament: updatedTournament,
          participant: updatedParticipant,
          amountNumeric: effectiveAmount,
          paymentMethod: method,
          referenceNumber: resolvedRef,
          confirmedAt: nowIso,
        });
      }

      const rosterHandles = (updatedParticipant.rosterMembers || [])
        .map((m) => m.username || m.name)
        .filter((x): x is string => Boolean(x));
      const beneficiaryHandles =
        effectiveCoverage === 'full_team'
          ? Array.from(new Set([updatedParticipant.username, ...rosterHandles]))
          : [updatedParticipant.username];
      const beneficiaryUids = beneficiaryHandles
        .map((h) => resolveDirectoryProfileMatch(h).uid)
        .filter((x): x is string => Boolean(x));

      recordPaymentLog({
        orderId: `proof_${updatedParticipant.id}`,
        reference: resolvedRef,
        invoiceId: updatedParticipant.invoiceId,
        invoiceRef: updatedParticipant.invoiceRef,
        tournamentId: t.id,
        tournamentTitle: t.title,
        participantId: updatedParticipant.id,
        uid: updatedParticipant.registeredByUid,
        payerName: resolvedPayerName,
        payerUsername: updatedParticipant.username,
        payerPhone: resolvedPayerPhone,
        beneficiaryHandles,
        beneficiaryUids: Array.from(
          new Set([updatedParticipant.registeredByUid, ...beneficiaryUids].filter((x): x is string => Boolean(x)))
        ),
        amountNumeric: effectiveAmount,
        currency: 'EGP',
        paymentMethod: method,
        coverageMode: effectiveCoverage,
        status: isAutoPaid ? 'paid' : 'under_review',
        invoiceTitle: `Arena Pro لبطولة ${t.title}`,
        bookingConfirmed: isAutoPaid,
        createdAt: nowIso,
        ...(isAutoPaid ? { confirmedAt: nowIso } : {}),
      });

      persistServerState();

      res.json({
        verdict,
        reasonAr: verificationReasonAr,
        state: buildViewerState(getViewerFromRequest(req)),
        tournament: updatedTournament,
        participant: updatedParticipant,
      });
    }
  );

  // 8c. Shakeout-Style Digital Invoice Capability Endpoints
  app.get('/api/invoices/:invoiceId/:invoiceRef', (req: Request, res: Response) => {
    const invoiceId = String(req.params.invoiceId || '').trim();
    const invoiceRef = String(req.params.invoiceRef || '').trim();
    const match = findParticipantByInvoice(invoiceId, invoiceRef);
    if (!match) {
      res.status(404).json({ error: 'الفاتورة غير موجودة أو رابط التحقق غير صحيح.' });
      return;
    }
    res.json({
      invoice: buildPublicInvoiceDetails(match.tournament, match.participant),
    });
  });

  app.post(
    '/api/invoices/:invoiceId/:invoiceRef/pay-proof',
    async (req: Request, res: Response) => {
      const invoiceId = String(req.params.invoiceId || '').trim();
      const invoiceRef = String(req.params.invoiceRef || '').trim();
      const match = findParticipantByInvoice(invoiceId, invoiceRef);
      if (!match) {
        res.status(404).json({ error: 'الفاتورة غير موجودة أو رابط التحقق غير صحيح.' });
        return;
      }

      const { tournamentIndex: tIdx, tournament: t, participant: target } = match;
      if (isFreeEntryFee(t.entryFee)) {
        res.status(400).json({ error: 'هذه الفاتورة لبطولة مجانية ولا تتطلب دفعاً.' });
        return;
      }
      if (target.feeStatus === 'paid' || target.feeStatus === 'waived') {
        res.status(400).json({ error: 'هذه الفاتورة مدفوعة ومؤكدة بالفعل.' });
        return;
      }

      const payload = (req.body || {}) as {
        paymentMethod?: PaymentMethod;
        paymentRef?: string;
        payerName?: string;
        payerPhone?: string;
        smsText?: string;
        proofImageUrl?: string;
        discountCode?: string;
      };

      const cleanRefInput =
        typeof payload.paymentRef === 'string' ? payload.paymentRef.trim().slice(0, 80) : '';
      const cleanSmsInput =
        typeof payload.smsText === 'string' ? payload.smsText.trim().slice(0, 600) : '';
      const rawImageInput =
        typeof payload.proofImageUrl === 'string' ? payload.proofImageUrl.trim() : '';

      const effectiveCoverage = resolvePaymentCoverageMode(target.paymentCoverage, t.modeTag);
      const baseAmount =
        effectiveCoverage === 'self_only'
          ? computeTeamMemberShareAmount(t.entryFee, t.modeTag)
          : computeFullTeamFeeAmount(t.entryFee, t.modeTag);

      let appliedDiscountCode = target.appliedDiscountCode;
      let appliedDiscountPercent = target.appliedDiscountPercent;
      let effectiveAmount = baseAmount;

      if (payload.discountCode) {
        const discCheck = resolveDiscountForBaseAmount({
          rawCode: payload.discountCode,
          tournamentId: t.id,
          baseAmount,
        });
        if ('error' in discCheck) {
          res.status(400).json({ error: discCheck.error });
          return;
        }
        if (discCheck.used) {
          appliedDiscountCode = discCheck.record.code;
          appliedDiscountPercent = discCheck.discountPercent;
          effectiveAmount = discCheck.finalAmount;
        }
      } else if (appliedDiscountPercent && appliedDiscountPercent > 0) {
        effectiveAmount = applyPercentageDiscount(baseAmount, appliedDiscountPercent).finalAmount;
      }

      const discountFreeUsed = Boolean(appliedDiscountCode) && effectiveAmount <= 0;
      const isFreePass = discountFreeUsed;

      if (!isFreePass && !cleanRefInput && !cleanSmsInput && !rawImageInput) {
        res.status(400).json({
          error: 'يرجى إرفاق صورة إيصال التحويل أو رقم العملية المرجعي أو رسالة التأكيد.',
        });
        return;
      }

      const allowedMethods: PaymentMethod[] = ['vodafone_cash', 'instapay', 'cash', 'free'];
      const method: PaymentMethod = isFreePass
        ? 'free'
        : payload.paymentMethod && allowedMethods.includes(payload.paymentMethod)
        ? payload.paymentMethod
        : target.paymentMethod || 'vodafone_cash';
      const cleanRef =
        discountFreeUsed && appliedDiscountCode
          ? `DISC-${appliedDiscountCode}`
          : cleanRefInput || target.paymentRef;

      let verdict: 'auto_verified' | 'needs_review' = 'auto_verified';
      let verificationReasonAr = `تم تطبيق كود خصم ${appliedDiscountPercent || 100}% (${appliedDiscountCode}) وتأكيد الفاتورة مجاناً ✓`;
      let cleanImageUrl: string | undefined;
      let resolvedRef: string | undefined = cleanRef;

      if (!isFreePass) {
        const checkRes = await inspectPaymentProof({
          tournament: t,
          method,
          paymentRef: cleanRef,
          smsText: cleanSmsInput || undefined,
          proofImageUrl: rawImageInput || undefined,
          excludeParticipantId: target.id,
          requiredAmountOverride: effectiveAmount > 0 ? effectiveAmount : undefined,
        });

        if (checkRes.verdict === 'duplicate' || checkRes.verdict === 'mismatch') {
          res.status(400).json({
            error: checkRes.reasonAr,
            verdict: checkRes.verdict,
          });
          return;
        }

        resolvedRef = cleanRef || checkRes.extractedRef || undefined;
        if (checkRes.proofHash || resolvedRef || checkRes.extractedRef) {
          recordUsedProofInLedger({
            tournamentId: t.id,
            proofHash: checkRes.proofHash,
            paymentRef: resolvedRef,
            extractedRef: checkRes.extractedRef,
          });
        }

        if (checkRes.verdict === 'auto_verified' && checkRes.verifiedTokenId) {
          verifiedProofTokens.delete(checkRes.verifiedTokenId);
        }
        verdict = checkRes.verdict === 'auto_verified' ? 'auto_verified' : 'needs_review';
        verificationReasonAr = checkRes.reasonAr;
        cleanImageUrl = checkRes.cleanImageUrl;
      }

      const isAutoPaid = verdict === 'auto_verified';
      const targetProfile =
        (target.registeredByUid ? serverState.profilesByUid?.[target.registeredByUid] : undefined) ||
        serverState.profile;
      const resolvedPayerName =
        String(payload.payerName || '').trim().slice(0, 80) ||
        target.payerName ||
        target.teamName ||
        target.name ||
        target.username;
      const resolvedPayerPhone = extractCleanPayerPhone(
        payload.payerPhone || target.payerPhone,
        resolvedRef,
        targetProfile?.whatsappNumber
      );
      const nowIso = new Date().toISOString();

      const updatedParticipant: BracketParticipant = {
        ...target,
        paymentMethod: method,
        ...(resolvedRef ? { paymentRef: resolvedRef } : {}),
        payerName: resolvedPayerName,
        payerPhone: resolvedPayerPhone,
        feeStatus: isFreePass ? 'waived' : isAutoPaid ? 'paid' : 'pending',
        feeVerificationState: isAutoPaid ? 'auto_verified' : 'under_review',
        feeVerificationNote: verificationReasonAr,
        feeRejectionReason: undefined,
        ...(cleanImageUrl ? { paymentProofUrl: cleanImageUrl } : {}),
        paymentProofSubmittedAt: nowIso,
        ...(appliedDiscountCode ? { appliedDiscountCode } : {}),
        ...(appliedDiscountPercent ? { appliedDiscountPercent } : {}),
        ...(isAutoPaid ? { feeConfirmedAt: nowIso } : {}),
      };

      const updatedTournament = updateParticipantEverywhere(t, updatedParticipant);
      serverState.tournaments[tIdx] = updatedTournament;

      if (isAutoPaid) {
        if (appliedDiscountCode) {
          consumeDiscountCodeUsage(appliedDiscountCode);
        }
        ensureConfirmedBookingForParticipant({
          bookingId: `inv_${updatedParticipant.invoiceId || updatedParticipant.id}`,
          tournament: updatedTournament,
          participant: updatedParticipant,
          amountNumeric: effectiveAmount,
          paymentMethod: method,
          referenceNumber: resolvedRef,
          confirmedAt: nowIso,
        });
      }

      const rosterHandles = (updatedParticipant.rosterMembers || [])
        .map((m) => m.username || m.name)
        .filter((x): x is string => Boolean(x));
      const beneficiaryHandles =
        effectiveCoverage === 'full_team'
          ? Array.from(new Set([updatedParticipant.username, ...rosterHandles]))
          : [updatedParticipant.username];
      const beneficiaryUids = beneficiaryHandles
        .map((h) => resolveDirectoryProfileMatch(h).uid)
        .filter((x): x is string => Boolean(x));

      recordPaymentLog({
        orderId: `inv_${updatedParticipant.invoiceId || updatedParticipant.id}`,
        reference: resolvedRef,
        invoiceId: updatedParticipant.invoiceId,
        invoiceRef: updatedParticipant.invoiceRef,
        tournamentId: t.id,
        tournamentTitle: t.title,
        participantId: updatedParticipant.id,
        uid: updatedParticipant.registeredByUid,
        payerName: resolvedPayerName,
        payerUsername: updatedParticipant.username,
        payerPhone: resolvedPayerPhone,
        beneficiaryHandles,
        beneficiaryUids: Array.from(
          new Set([updatedParticipant.registeredByUid, ...beneficiaryUids].filter((x): x is string => Boolean(x)))
        ),
        amountNumeric: effectiveAmount,
        currency: 'EGP',
        paymentMethod: method,
        coverageMode: effectiveCoverage,
        status: isAutoPaid ? 'paid' : 'under_review',
        invoiceTitle: `Arena Pro لبطولة ${t.title}`,
        bookingConfirmed: isAutoPaid,
        createdAt: nowIso,
        ...(isAutoPaid ? { confirmedAt: nowIso } : {}),
      });

      persistServerState();

      res.json({
        verdict,
        reasonAr: verificationReasonAr,
        invoice: buildPublicInvoiceDetails(updatedTournament, updatedParticipant),
        participant: updatedParticipant,
        state: buildViewerState(getViewerFromRequest(req)),
      });
    }
  );

  // 8d. Fawaterak API v3 Online Payment Checkout (OAuth 2.0 Client Credentials — No Webhooks)
  app.get('/api/payments/fawaterak/config', (_req: Request, res: Response) => {
    res.json({
      configured: isFawaterakConfigured(),
    });
  });

  app.post('/api/payments/fawaterak/create', async (req: Request, res: Response) => {
    if (!isFawaterakConfigured()) {
      res.status(503).json({
        error:
          'بوابة الدفع فواتيرك غير مفعلة بعد — يرجى إضافة مفاتيح FAWATERAK_CLIENT_ID و FAWATERAK_CLIENT_SECRET في إعدادات البيئة (Secrets).',
      });
      return;
    }

    const payload = (req.body || {}) as {
      friendDueId?: string;
      invoiceId?: string;
      invoiceRef?: string;
      tournamentId?: string;
      uid?: string;
      mode?: 'solo' | 'team';
      paymentCoverage?: PaymentCoverageMode;
      teamName?: string;
      members?: TeamRosterMember[];
      username?: string;
      teammateUsername?: string;
      email?: string;
      phone?: string;
      payerName?: string;
      payerPhone?: string;
      captainDisplayName?: string;
      discountCode?: string;
    };

    const appBaseUrl = getAppBaseUrl(req);

    // Case A0: Paying a pending Friend Fee Due ("الفلوس اللي عليك")
    if (payload.friendDueId) {
      const due = (serverState.friendDues || []).find(
        (d) => d.id === String(payload.friendDueId).trim()
      );
      if (!due) {
        res.status(404).json({ error: 'المستحق المالي غير موجود.' });
        return;
      }
      if (due.status === 'paid') {
        res.status(400).json({ error: 'تم سداد هذا المستحق بالفعل.' });
        return;
      }
      const caller = getCallerFromRequest(req);
      if (!caller) {
        res.status(401).json({ error: 'يجب تسجيل الدخول أولاً لسداد المستحقات.' });
        return;
      }
      if (!caller.emailVerified || !caller.email) {
        res.status(403).json({ error: 'يجب توثيق البريد الإلكتروني أولاً.' });
        return;
      }
      const viewerForDue = {
        uid: caller.uid,
        handle: serverState.profilesByUid?.[caller.uid]?.handle,
        email: caller.email,
        emailVerified: caller.emailVerified,
      };
      const dueMatchesCaller =
        (due.debtorUid && due.debtorUid === caller.uid) ||
        (viewerForDue.handle && normalizeKey(viewerForDue.handle) === normalizeKey(due.debtorHandle)) ||
        findViewerPendingDues(viewerForDue).some((item) => item.id === due.id);
      if (!isCallerAdmin(caller) && !dueMatchesCaller) {
        res.status(403).json({ error: 'غير مصرح بسداد مستحق لاعب آخر.' });
        return;
      }
      const resolvedUid = due.debtorUid || caller.uid;
      const viewerProfile = serverState.profilesByUid?.[resolvedUid] || serverState.profile;
      const customerName =
        String(payload.payerName || '').trim().slice(0, 80) ||
        due.debtorName ||
        due.debtorHandle;
      const customerEmail =
        caller.email || viewerProfile.email || `${due.debtorHandle || 'player'}@arena-pro.app`;
      const customerPhone = extractCleanPayerPhone(
        payload.payerPhone || payload.phone,
        undefined,
        viewerProfile.whatsappNumber || viewerProfile.phoneOrDiscord || '01000000000'
      );

      let appliedDiscountCode: string | undefined;
      let appliedDiscountPercent: number | undefined;
      let amountNumeric = due.amountNumeric;
      if (payload.discountCode) {
        const discCheck = resolveDiscountForBaseAmount({
          rawCode: payload.discountCode,
          tournamentId: due.tournamentId,
          baseAmount: due.amountNumeric,
        });
        if ('error' in discCheck) {
          res.status(400).json({ error: discCheck.error });
          return;
        }
        if (discCheck.used) {
          appliedDiscountCode = discCheck.record.code;
          appliedDiscountPercent = discCheck.discountPercent;
          amountNumeric = discCheck.finalAmount;
        }
      }
      if (amountNumeric <= 0) {
        res.status(400).json({
          error: 'الكود يمنحك خصم 100% (مجاناً) — اضغط زر تأكيد الدخول المجاني مباشرة بدلاً من فواتيرك.',
        });
        return;
      }

      const bookingId = `fw_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
      const pendingBooking: FawaterakBookingRecord = {
        bookingId,
        payMode: 'friend_due',
        status: 'pending',
        tournamentId: due.tournamentId,
        friendDueId: due.id,
        existingParticipantId: due.participantId,
        existingInvoiceId: due.invoiceId,
        existingInvoiceRef: due.invoiceRef,
        uid: resolvedUid,
        mode: 'solo',
        paymentCoverage: 'self_only',
        teamName: customerName,
        members: [{ name: customerName, username: due.debtorHandle }],
        username: due.debtorHandle,
        email: customerEmail,
        phone: customerPhone,
        payerName: customerName,
        payerPhone: customerPhone,
        captainDisplayName: customerName,
        amountNumeric,
        ...(appliedDiscountCode ? { discountCode: appliedDiscountCode } : {}),
        ...(appliedDiscountPercent ? { discountPercent: appliedDiscountPercent } : {}),
        currency: 'EGP',
        createdAt: new Date().toISOString(),
      };

      fawaterakBookings.set(bookingId, pendingBooking);
      persistFawaterakBookings();

      try {
        const tx = await createFawaterakTransaction({
          booking: pendingBooking,
          tournamentTitle: `${due.tournamentTitle} (حصة صديق)`,
          customerName,
          customerEmail,
          customerPhone,
          appBaseUrl,
        });
        pendingBooking.fawaterakIntentKey = tx.intentKey;
        pendingBooking.fawaterakInvoiceId = tx.invoiceId;
        pendingBooking.fawaterakInvoiceKey = tx.invoiceKey;
        pendingBooking.fawaterakPaymentUrl = tx.paymentUrl;
        fawaterakBookings.set(bookingId, pendingBooking);
        persistFawaterakBookings();

        res.json({
          ok: true,
          bookingId,
          paymentUrl: tx.paymentUrl,
          intentKey: tx.intentKey,
          invoiceId: tx.invoiceId,
          invoiceKey: tx.invoiceKey,
        });
      } catch (err) {
        pendingBooking.status = 'failed';
        pendingBooking.failedReason = err instanceof Error ? err.message : 'Transaction error';
        fawaterakBookings.set(bookingId, pendingBooking);
        persistFawaterakBookings();
        res.status(502).json({
          error:
            err instanceof Error
              ? `تعذر إنشاء معاملة الدفع عبر فواتيرك: ${err.message}`
              : 'تعذر إنشاء معاملة الدفع عبر فواتيرك.',
        });
      }
      return;
    }

    // Case A: Paying an existing pending digital invoice
    if (payload.invoiceId && payload.invoiceRef) {
      const invMatch = findParticipantByInvoice(
        String(payload.invoiceId).trim(),
        String(payload.invoiceRef).trim()
      );
      if (!invMatch) {
        res.status(404).json({ error: 'الفاتورة غير موجودة أو رابط التحقق غير صحيح.' });
        return;
      }

      const { tournament: t, participant: target } = invMatch;
      if (isFreeEntryFee(t.entryFee)) {
        res.status(400).json({ error: 'هذه البطولة مجانية ولا تتطلب دفعاً.' });
        return;
      }
      if (target.feeStatus === 'paid' || target.feeStatus === 'waived') {
        res.status(400).json({ error: 'هذه الفاتورة مدفوعة ومؤكدة بالفعل.' });
        return;
      }

      const effectiveCoverage = resolvePaymentCoverageMode(target.paymentCoverage, t.modeTag);
      const baseAmount =
        effectiveCoverage === 'self_only'
          ? computeTeamMemberShareAmount(t.entryFee, t.modeTag)
          : computeFullTeamFeeAmount(t.entryFee, t.modeTag);
      let appliedDiscountCode = target.appliedDiscountCode;
      let appliedDiscountPercent = target.appliedDiscountPercent;
      let amountNumeric = baseAmount;
      if (payload.discountCode) {
        const discCheck = resolveDiscountForBaseAmount({
          rawCode: payload.discountCode,
          tournamentId: t.id,
          baseAmount,
        });
        if ('error' in discCheck) {
          res.status(400).json({ error: discCheck.error });
          return;
        }
        if (discCheck.used) {
          appliedDiscountCode = discCheck.record.code;
          appliedDiscountPercent = discCheck.discountPercent;
          amountNumeric = discCheck.finalAmount;
        }
      } else if (appliedDiscountPercent && appliedDiscountPercent > 0) {
        amountNumeric = applyPercentageDiscount(baseAmount, appliedDiscountPercent).finalAmount;
      }
      if (amountNumeric <= 0) {
        res.status(400).json({
          error: 'الفاتورة مجانية بعد الخصم (100%) — يمكنك تأكيدها مباشرة مجاناً بدون بوابة الدفع.',
        });
        return;
      }

      const bookingId = `fw_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
      const resolvedUid = target.registeredByUid || payload.uid || serverState.profile.id;
      const viewerProfile = serverState.profilesByUid?.[resolvedUid] || serverState.profile;
      const customerEmail =
        resolveParticipantEmail(target) ||
        viewerProfile.email ||
        `${target.username || 'player'}@arena-pro.app`;
      const customerPhone =
        sanitizeWhatsappInput(
          payload.payerPhone || payload.phone || target.payerPhone || viewerProfile.whatsappNumber || viewerProfile.phoneOrDiscord || ''
        ) || '01000000000';
      const customerName =
        String(payload.payerName || '').trim().slice(0, 80) ||
        target.payerName ||
        target.teamName ||
        target.name ||
        target.username;

      const pendingBooking: FawaterakBookingRecord = {
        bookingId,
        payMode: 'existing_invoice',
        status: 'pending',
        tournamentId: t.id,
        existingParticipantId: target.id,
        existingInvoiceId: target.invoiceId,
        existingInvoiceRef: target.invoiceRef,
        uid: resolvedUid,
        mode: target.isTeam ? 'team' : 'solo',
        paymentCoverage: effectiveCoverage,
        teamName: target.teamName || target.name || target.username,
        members: target.rosterMembers || [{ name: customerName, username: target.username }],
        username: target.username,
        teammateUsername: target.teammateUsername,
        email: customerEmail,
        phone: customerPhone,
        payerName: customerName,
        payerPhone: customerPhone,
        captainDisplayName: customerName,
        amountNumeric,
        ...(appliedDiscountCode ? { discountCode: appliedDiscountCode } : {}),
        ...(appliedDiscountPercent ? { discountPercent: appliedDiscountPercent } : {}),
        currency: 'EGP',
        createdAt: new Date().toISOString(),
      };

      fawaterakBookings.set(bookingId, pendingBooking);
      persistFawaterakBookings();

      try {
        const tx = await createFawaterakTransaction({
          booking: pendingBooking,
          tournamentTitle: t.title,
          customerName,
          customerEmail,
          customerPhone,
          appBaseUrl,
        });
        pendingBooking.fawaterakIntentKey = tx.intentKey;
        pendingBooking.fawaterakInvoiceId = tx.invoiceId;
        pendingBooking.fawaterakInvoiceKey = tx.invoiceKey;
        pendingBooking.fawaterakPaymentUrl = tx.paymentUrl;
        fawaterakBookings.set(bookingId, pendingBooking);
        persistFawaterakBookings();

        res.json({
          ok: true,
          bookingId,
          paymentUrl: tx.paymentUrl,
          intentKey: tx.intentKey,
          invoiceId: tx.invoiceId,
          invoiceKey: tx.invoiceKey,
        });
      } catch (err) {
        pendingBooking.status = 'failed';
        pendingBooking.failedReason = err instanceof Error ? err.message : 'Transaction error';
        fawaterakBookings.set(bookingId, pendingBooking);
        persistFawaterakBookings();
        res.status(502).json({
          error:
            err instanceof Error
              ? `تعذر إنشاء معاملة الدفع عبر فواتيرك: ${err.message}`
              : 'تعذر إنشاء معاملة الدفع عبر فواتيرك.',
        });
      }
      return;
    }

    // Case B: Fresh tournament booking — do NOT confirm or add participant until server-side Fawaterak verification returns paid
    const tournamentId = String(payload.tournamentId || '').trim();
    const t = serverState.tournaments.find((item) => item.id === tournamentId);
    if (!t) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }
    if (!t.registrationOpen) {
      res.status(400).json({ error: 'التسجيل مغلق حالياً من قبل الإدارة.' });
      return;
    }
    if (t.registeredCount >= t.maxSlots) {
      res.status(400).json({ error: 'اكتمل العدد الأقصى للمشاركين في هذه البطولة.' });
      return;
    }
    if (isFreeEntryFee(t.entryFee)) {
      res.status(400).json({ error: 'هذه البطولة مجانية ولا تحتاج بوابة دفع إلكتروني.' });
      return;
    }

    const coverageErr = assertFullTeamCoverageForNewRegistration(
      payload.paymentCoverage,
      t.modeTag,
      t.entryFee
    );
    if (coverageErr) {
      res.status(400).json({ error: coverageErr });
      return;
    }
    const effectiveCoverage: PaymentCoverageMode = t.modeTag === '1v1' ? 'solo' : 'full_team';
    const baseAmount = computeFullTeamFeeAmount(t.entryFee, t.modeTag);
    let appliedDiscountCode: string | undefined;
    let appliedDiscountPercent: number | undefined;
    let amountNumeric = baseAmount;
    if (payload.discountCode) {
      const discCheck = resolveDiscountForBaseAmount({
        rawCode: payload.discountCode,
        tournamentId: t.id,
        baseAmount,
      });
      if ('error' in discCheck) {
        res.status(400).json({ error: discCheck.error });
        return;
      }
      if (discCheck.used) {
        appliedDiscountCode = discCheck.record.code;
        appliedDiscountPercent = discCheck.discountPercent;
        amountNumeric = discCheck.finalAmount;
      }
    }
    if (amountNumeric <= 0) {
      res.status(400).json({
        error: appliedDiscountCode
          ? 'الكود يمنحك خصم 100% (مجاناً) — اضغط زر التسجيل المجاني مباشرة.'
          : 'قيمة الاشتراك في هذه البطولة غير صالحة للدفع الإلكتروني.',
      });
      return;
    }

    const callerForNewFw = getCallerFromRequest(req);
    if (!callerForNewFw) {
      res.status(401).json({ error: 'يجب تسجيل الدخول أولاً لبدء عملية الدفع.' });
      return;
    }
    if (!callerForNewFw.emailVerified || !callerForNewFw.email) {
      res.status(403).json({ error: 'يجب توثيق البريد الإلكتروني أولاً قبل التسجيل والدفع.' });
      return;
    }
    const uid = callerForNewFw.uid;
    const cleanUsername = String(payload.username || '').trim().replace(/^@+/, '');
    if (!cleanUsername) {
      res.status(400).json({ error: 'يرجى إدخال اليوزر نيم للمتابعة.' });
      return;
    }

    if (!isCallerAdmin(callerForNewFw)) {
      const blockingDues = findViewerPendingDues({
        uid,
        handle: serverState.profilesByUid?.[uid]?.handle || cleanUsername,
        email: callerForNewFw.email,
      });
      if (blockingDues.length > 0) {
        res.status(403).json({
          error: `عليك مستحقات مالية معلقة (${blockingDues[0].amountNumeric} ج.م لبطولة ${blockingDues[0].tournamentTitle}) — يرجى سداد الفلوس اللي عليك أولاً.`,
          pendingDues: blockingDues,
        });
        return;
      }
    }

    const existingParticipants = getAllParticipantsFromTournament(t);
    if (
      existingParticipants.some(
        (p) =>
          (p.registeredByUid && p.registeredByUid === uid) ||
          normalizeKey(p.username) === normalizeKey(cleanUsername)
      )
    ) {
      res.status(400).json({ error: 'أنت مسجل بالفعل في هذه البطولة.' });
      return;
    }

    const requiredSize = getRequiredTeamSize(t.modeTag);
    const rosterCheck = validateAndNormalizeTeamRoster({
      members: payload.members,
      requiredSize,
      modeTag: t.modeTag,
      captainUid: uid,
      cleanCaptainUsername: cleanUsername,
      captainDisplayName: payload.captainDisplayName,
    });
    if (!rosterCheck.ok) {
      res.status(400).json({ error: rosterCheck.error });
      return;
    }
    const roster = rosterCheck.roster;

    const viewerProfile = serverState.profilesByUid?.[uid] || serverState.profile;
    const isTeam =
      t.modeTag !== '1v1' ? roster.length > 1 || payload.mode === 'team' : payload.mode === 'team';
    const customerName =
      isTeam && payload.teamName?.trim()
        ? payload.teamName.trim()
        : payload.captainDisplayName?.trim() || cleanUsername;
    const resolvedPayerName =
      String(payload.payerName || '').trim().slice(0, 80) ||
      payload.captainDisplayName?.trim() ||
      viewerProfile.displayName ||
      customerName;
    const customerEmail =
      payload.email?.trim() || viewerProfile.email || `${cleanUsername}@arena-pro.app`;
    const customerPhone =
      sanitizeWhatsappInput(
        payload.payerPhone || payload.phone || viewerProfile.whatsappNumber || viewerProfile.phoneOrDiscord || ''
      ) || '01000000000';

    const bookingId = `fw_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
    const pendingBooking: FawaterakBookingRecord = {
      bookingId,
      payMode: 'new_registration',
      status: 'pending',
      tournamentId: t.id,
      uid,
      mode: isTeam ? 'team' : 'solo',
      paymentCoverage: effectiveCoverage,
      teamName: payload.teamName?.trim() || customerName,
      members: roster,
      username: cleanUsername,
      teammateUsername:
        roster.length > 1
          ? payload.teammateUsername?.trim().replace(/^@+/, '') || roster[1]?.username || undefined
          : undefined,
      email: payload.email?.trim() || viewerProfile.email || undefined,
      phone: customerPhone,
      payerName: resolvedPayerName,
      payerPhone: customerPhone,
      captainDisplayName: payload.captainDisplayName?.trim() || customerName,
      amountNumeric,
      ...(appliedDiscountCode ? { discountCode: appliedDiscountCode } : {}),
      ...(appliedDiscountPercent ? { discountPercent: appliedDiscountPercent } : {}),
      currency: 'EGP',
      createdAt: new Date().toISOString(),
    };

    fawaterakBookings.set(bookingId, pendingBooking);
    persistFawaterakBookings();

    try {
      const tx = await createFawaterakTransaction({
        booking: pendingBooking,
        tournamentTitle: t.title,
        customerName: resolvedPayerName,
        customerEmail,
        customerPhone,
        appBaseUrl,
      });

      pendingBooking.fawaterakIntentKey = tx.intentKey;
      pendingBooking.fawaterakInvoiceId = tx.invoiceId;
      pendingBooking.fawaterakInvoiceKey = tx.invoiceKey;
      pendingBooking.fawaterakPaymentUrl = tx.paymentUrl;
      fawaterakBookings.set(bookingId, pendingBooking);
      persistFawaterakBookings();

      res.json({
        ok: true,
        bookingId,
        paymentUrl: tx.paymentUrl,
        intentKey: tx.intentKey,
        invoiceId: tx.invoiceId,
        invoiceKey: tx.invoiceKey,
      });
    } catch (err) {
      pendingBooking.status = 'failed';
      pendingBooking.failedReason = err instanceof Error ? err.message : 'Transaction error';
      fawaterakBookings.set(bookingId, pendingBooking);
      persistFawaterakBookings();
      res.status(502).json({
        error:
          err instanceof Error
            ? `تعذر إنشاء معاملة الدفع عبر فواتيرك: ${err.message}`
            : 'تعذر إنشاء معاملة الدفع عبر فواتيرك.',
      });
    }
  });

  app.post('/api/payments/fawaterak/verify', async (req: Request, res: Response) => {
    if (!isFawaterakConfigured()) {
      res.status(503).json({
        ok: false,
        error:
          'بوابة الدفع فواتيرك غير مفعلة بعد — يرجى إضافة FAWATERAK_CLIENT_ID و FAWATERAK_CLIENT_SECRET.',
      });
      return;
    }

    const body = (req.body || {}) as {
      bookingId?: string;
      invoiceId?: string | number;
      intentKey?: string;
    };

    const requestedBookingId = String(body.bookingId || '').trim();
    const requestedIntentKey = String(body.intentKey || '').trim();
    const requestedInvoiceId =
      body.invoiceId !== undefined && body.invoiceId !== null
        ? String(body.invoiceId).trim()
        : '';

    let booking = requestedBookingId ? fawaterakBookings.get(requestedBookingId) : undefined;
    if (!booking && requestedIntentKey) {
      for (const candidate of fawaterakBookings.values()) {
        if (candidate.fawaterakIntentKey && candidate.fawaterakIntentKey === requestedIntentKey) {
          booking = candidate;
          break;
        }
      }
    }
    if (!booking && requestedInvoiceId) {
      for (const candidate of fawaterakBookings.values()) {
        if (
          candidate.fawaterakInvoiceId !== undefined &&
          String(candidate.fawaterakInvoiceId).trim() === requestedInvoiceId
        ) {
          booking = candidate;
          break;
        }
      }
    }

    if (!booking) {
      res.status(404).json({ ok: false, error: 'لم يتم العثور على طلب الدفع المطلوب التحقق منه.' });
      return;
    }

    const fwVerifyCaller = getCallerFromRequest(req);
    const fwVerifyHasCapability = hasValidInvoiceCapability(
      req.body?.invoiceId ?? req.query?.invoiceId,
      req.body?.invoiceRef ?? req.query?.invoiceRef,
      booking.existingInvoiceId,
      booking.existingInvoiceRef
    );
    const fwVerifyAllowed =
      isCallerAdmin(fwVerifyCaller) ||
      Boolean(fwVerifyCaller && booking.uid && fwVerifyCaller.uid === booking.uid) ||
      fwVerifyHasCapability;
    if (!fwVerifyAllowed) {
      res.status(fwVerifyCaller ? 403 : 401).json({
        ok: false,
        error: 'غير مصرح بالتحقق من طلب دفع لا يخص حسابك.',
      });
      return;
    }

    if (booking.status === 'confirmed') {
      const confirmedBooking = (serverState.confirmedBookings || []).find(
        (b) => b.bookingId === booking!.bookingId
      );
      const updatedTournament = serverState.tournaments.find((t) => t.id === booking!.tournamentId);
      const existingParticipant =
        updatedTournament && booking.participantId
          ? getAllParticipantsFromTournament(updatedTournament).find(
              (p) => p.id === booking!.participantId
            )
          : undefined;
      res.json({
        ok: true,
        confirmed: true,
        alreadyConfirmed: true,
        status: 'confirmed',
        fawaterakStatus: booking.fawaterakStatus || 'paid',
        bookingId: booking.bookingId,
        tournamentId: booking.tournamentId,
        participantId: booking.participantId,
        assignedGroup: booking.assignedGroup,
        amountNumeric: booking.amountNumeric,
        currency: booking.currency || 'EGP',
        referenceNumber: booking.fawaterakReferenceNumber,
        confirmedAt: booking.confirmedAt,
        confirmedBooking,
        participant: existingParticipant,
        ...(fwVerifyCaller ? { state: buildViewerState(getViewerFromRequest(req)) } : {}),
      });
      return;
    }

    const intentKeyToCheck = booking.fawaterakIntentKey || requestedIntentKey || undefined;
    const invoiceIdToCheck =
      booking.fawaterakInvoiceId ?? (requestedInvoiceId ? requestedInvoiceId : undefined);

    if (!intentKeyToCheck && invoiceIdToCheck === undefined) {
      res.status(400).json({
        ok: false,
        error: 'لا يوجد رقم فاتورة أو Intent Key مرتبط بهذا الطلب للتحقق منه لدى فواتيرك.',
      });
      return;
    }

    try {
      const verification = await fetchFawaterakTransactionStatus({
        intentKey: intentKeyToCheck,
        invoiceId: invoiceIdToCheck,
      });

      if (!verification.isPaid) {
        booking.fawaterakStatus = verification.status;
        if (verification.paymentMethod) {
          booking.fawaterakPaymentMethod = verification.paymentMethod;
        }
        if (verification.isFailed) {
          booking.status = 'failed';
          booking.failedReason = verification.status;
        }
        fawaterakBookings.set(booking.bookingId, booking);
        persistFawaterakBookings();

        res.json({
          ok: true,
          confirmed: false,
          status: verification.isFailed ? 'failed' : 'pending',
          fawaterakStatus: verification.status,
          bookingId: booking.bookingId,
          tournamentId: booking.tournamentId,
          amountNumeric: booking.amountNumeric,
          currency: booking.currency || 'EGP',
        });
        return;
      }

      if (
        verification.returnedTotal !== undefined &&
        verification.returnedTotal + 0.01 < booking.amountNumeric
      ) {
        res.status(400).json({
          ok: false,
          error: 'المبلغ المدفوع لدى فواتيرك أقل من قيمة الطلب المطلوبة.',
        });
        return;
      }
      if (verification.returnedCurrency && verification.returnedCurrency !== 'EGP') {
        res.status(400).json({
          ok: false,
          error: 'عملة السداد لا تطابق الجنيه المصري (EGP).',
        });
        return;
      }

      const result = await confirmFawaterakBooking(booking, {
        intentKey: verification.intentKey,
        invoiceId: verification.invoiceId,
        invoiceKey: verification.invoiceKey,
        paymentMethod: verification.paymentMethod,
        referenceNumber: verification.referenceNumber,
        status: verification.status,
      });

      res.json({
        ok: true,
        confirmed: true,
        alreadyConfirmed: result.alreadyConfirmed,
        status: 'confirmed',
        fawaterakStatus: 'paid',
        bookingId: booking.bookingId,
        tournamentId: booking.tournamentId,
        participantId: result.participant?.id ?? booking.participantId,
        assignedGroup: booking.assignedGroup,
        amountNumeric: booking.amountNumeric,
        currency: booking.currency || 'EGP',
        referenceNumber: booking.fawaterakReferenceNumber,
        confirmedAt: booking.confirmedAt,
        confirmedBooking: result.confirmedRecord,
        participant: result.participant,
        ...(fwVerifyCaller ? { state: buildViewerState(getViewerFromRequest(req)) } : {}),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error
            ? `تعذر التحقق من حالة الفاتورة لدى فواتيرك: ${err.message}`
            : 'تعذر التحقق من حالة الفاتورة لدى فواتيرك.',
      });
    }
  });

  app.get('/api/payments/fawaterak/status/:bookingId', (req: Request, res: Response) => {
    const bookingId = String(req.params.bookingId || '').trim();
    const booking = fawaterakBookings.get(bookingId);
    if (!booking) {
      res.status(404).json({ ok: false, error: 'الحجز غير موجود.' });
      return;
    }

    const statusCaller = getCallerFromRequest(req);
    const hasCap = hasValidInvoiceCapability(
      req.query?.invoiceId,
      req.query?.invoiceRef,
      booking.existingInvoiceId,
      booking.existingInvoiceRef
    );
    if (
      !isCallerAdmin(statusCaller) &&
      !(statusCaller && booking.uid && statusCaller.uid === booking.uid) &&
      !hasCap
    ) {
      res.status(statusCaller ? 403 : 401).json({ ok: false, error: 'غير مصرح بعرض حالة هذا الحجز.' });
      return;
    }

    const confirmedBooking =
      booking.status === 'confirmed'
        ? (serverState.confirmedBookings || []).find((b) => b.bookingId === bookingId)
        : undefined;

    res.json({
      ok: true,
      bookingId: booking.bookingId,
      status: booking.status,
      tournamentId: booking.tournamentId,
      participantId: booking.participantId,
      assignedGroup: booking.assignedGroup,
      fawaterakStatus: booking.fawaterakStatus,
      amountNumeric: booking.amountNumeric,
      currency: booking.currency || 'EGP',
      confirmedAt: booking.confirmedAt,
      confirmedBooking,
      ...(booking.status === 'confirmed' && statusCaller
        ? {
            state: buildViewerState(getViewerFromRequest(req)),
          }
        : {}),
    });
  });

  // 8e. Sha7nawy (شحناوي) Egyptian Mobile Wallet Gateway — Official API v2 (Push-to-Approve + Status Polling, No Webhooks)
  const normalizeEgyptianWalletNumber = (...candidates: unknown[]): string => {
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' && typeof candidate !== 'number') continue;
      let digits = normalizeDigits(String(candidate)).replace(/\D/g, '');
      if (digits.startsWith('0020')) digits = digits.slice(4);
      else if (digits.startsWith('20') && digits.length === 12) digits = digits.slice(2);
      if (digits.length === 10 && digits.startsWith('1')) digits = `0${digits}`;
      if (isValidEgyptianWalletNumber(digits)) {
        return digits;
      }
    }
    return '';
  };

  const resolveSha7nawyWalletMethod = (
    rawMethod: unknown,
    walletNumber: string
  ): Sha7nawyWalletMethod => {
    const clean = String(rawMethod || '').trim().toLowerCase();
    if (clean === 'vf_cash' || clean === 'or_cash' || clean === 'et_cash') {
      return clean;
    }
    return inferSha7nawyMethodFromNumber(walletNumber);
  };

  const sendSha7nawyUpstreamError = (
    res: Response,
    err: unknown,
    fallbackMsg: string
  ) => {
    if (err instanceof Sha7nawyApiError) {
      const safeJson = err.rawJson
        ? {
            ...(err.rawJson.success !== undefined ? { success: err.rawJson.success } : {}),
            ...(err.rawJson.code !== undefined ? { code: err.rawJson.code } : {}),
            ...(err.rawJson.message !== undefined ? { message: err.rawJson.message } : {}),
            ...(err.rawJson.error !== undefined ? { error: err.rawJson.error } : {}),
            ...(err.rawJson.errors !== undefined ? { errors: err.rawJson.errors } : {}),
            ...(err.rawJson.status !== undefined ? { status: err.rawJson.status } : {}),
          }
        : null;
      const status = err.httpStatus >= 400 && err.httpStatus < 600 ? err.httpStatus : 422;
      res.status(status).json({
        ok: false,
        error: err.message || fallbackMsg,
        ...(safeJson ? { sha7nawyJson: safeJson } : {}),
        ...(err.resolvedOrigin ? { endpoint: err.resolvedOrigin } : {}),
      });
      return;
    }
    res.status(422).json({
      ok: false,
      error: err instanceof Error ? err.message : fallbackMsg,
    });
  };

  app.get('/api/payments/sha7nawy/config', (_req: Request, res: Response) => {
    res.json({
      configured: isSha7nawyConfigured(),
    });
  });

  const buildSha7nawyCreateSuccessPayload = async (
    req: Request,
    pendingBooking: FawaterakBookingRecord,
    session: {
      reference: string;
      status: string;
      method: Sha7nawyWalletMethod;
      walletNumber: string;
      amount: number;
      message: string;
    }
  ) => {
    pendingBooking.sha7nawyTransactionId = session.reference;
    pendingBooking.fawaterakReferenceNumber = session.reference;
    pendingBooking.fawaterakPaymentMethod = session.method;
    pendingBooking.sha7nawyStatus = session.status || 'pending';
    sha7nawyBookings.set(pendingBooking.bookingId, pendingBooking);
    persistSha7nawyBookings();

    const instantPaid = ['completed', 'paid', 'success', 'succeeded', 'approved'].includes(
      String(session.status || '').toLowerCase()
    );
    if (instantPaid) {
      const confirmedRes = await confirmFawaterakBooking(
        pendingBooking,
        {
          transactionId: session.reference,
          paymentMethod: session.method,
          referenceNumber: session.reference,
          status: 'completed',
        },
        'sha7nawy'
      );
      return {
        ok: true,
        provider: 'sha7nawy',
        mode: 'wallet_push',
        confirmed: true,
        alreadyConfirmed: confirmedRes.alreadyConfirmed,
        status: 'confirmed',
        gatewayStatus: 'completed',
        bookingId: pendingBooking.bookingId,
        orderId: pendingBooking.bookingId,
        reference: session.reference,
        transactionId: session.reference,
        method: session.method,
        walletNumber: session.walletNumber,
        amountNumeric: session.amount,
        currency: pendingBooking.currency || 'EGP',
        referenceNumber: confirmedRes.booking.fawaterakReferenceNumber || session.reference,
        tournamentId: pendingBooking.tournamentId,
        participantId: confirmedRes.participant?.id ?? pendingBooking.participantId,
        assignedGroup: confirmedRes.booking.assignedGroup,
        confirmedAt: confirmedRes.booking.confirmedAt,
        confirmedBooking: confirmedRes.confirmedRecord,
        participant: confirmedRes.participant,
        instructionMessage: session.message,
        ...(getCallerFromRequest(req)
          ? { state: buildViewerState(getViewerFromRequest(req)) }
          : {}),
      };
    }

    return {
      ok: true,
      provider: 'sha7nawy',
      mode: 'wallet_push',
      confirmed: false,
      bookingId: pendingBooking.bookingId,
      orderId: pendingBooking.bookingId,
      reference: session.reference,
      transactionId: session.reference,
      status: session.status,
      method: session.method,
      walletNumber: session.walletNumber,
      amountNumeric: session.amount,
      instructionMessage: session.message,
    };
  };

  const handleSha7nawyCreate = async (req: Request, res: Response) => {
    if (!isSha7nawyConfigured()) {
      res.status(503).json({
        error:
          'بوابة الدفع شحناوي (Sha7nawy) غير مفعلة بعد — يرجى إضافة SHA7NAWY_API_KEY و SHA7NAWY_API_SECRET في إعدادات البيئة (Secrets).',
      });
      return;
    }

    const payload = (req.body || {}) as {
      friendDueId?: string;
      invoiceId?: string;
      invoiceRef?: string;
      tournamentId?: string;
      uid?: string;
      mode?: 'solo' | 'team';
      paymentCoverage?: PaymentCoverageMode;
      teamName?: string;
      members?: TeamRosterMember[];
      username?: string;
      teammateUsername?: string;
      email?: string;
      phone?: string;
      number?: string;
      walletNumber?: string;
      wallet_number?: string;
      walletMethod?: Sha7nawyWalletMethod;
      method?: Sha7nawyWalletMethod;
      payerName?: string;
      payerPhone?: string;
      captainDisplayName?: string;
      discountCode?: string;
    };

    // Case A0: Paying a pending Friend Fee Due ("الفلوس اللي عليك")
    if (payload.friendDueId) {
      const due = (serverState.friendDues || []).find(
        (d) => d.id === String(payload.friendDueId).trim()
      );
      if (!due) {
        res.status(404).json({ error: 'المستحق المالي غير موجود.' });
        return;
      }
      if (due.status === 'paid') {
        res.status(400).json({ error: 'تم سداد هذا المستحق بالفعل.' });
        return;
      }
      const caller = getCallerFromRequest(req);
      if (!caller) {
        res.status(401).json({ error: 'يجب تسجيل الدخول أولاً لسداد المستحقات.' });
        return;
      }
      if (!caller.emailVerified || !caller.email) {
        res.status(403).json({ error: 'يجب توثيق البريد الإلكتروني أولاً.' });
        return;
      }
      const viewerForDue = {
        uid: caller.uid,
        handle: serverState.profilesByUid?.[caller.uid]?.handle,
        email: caller.email,
        emailVerified: caller.emailVerified,
      };
      const dueMatchesCaller =
        (due.debtorUid && due.debtorUid === caller.uid) ||
        (viewerForDue.handle && normalizeKey(viewerForDue.handle) === normalizeKey(due.debtorHandle)) ||
        findViewerPendingDues(viewerForDue).some((item) => item.id === due.id);
      if (!isCallerAdmin(caller) && !dueMatchesCaller) {
        res.status(403).json({ error: 'غير مصرح بسداد مستحق لاعب آخر.' });
        return;
      }
      const resolvedUid = due.debtorUid || caller.uid;
      const viewerProfile = serverState.profilesByUid?.[resolvedUid] || serverState.profile;
      const walletNumber = normalizeEgyptianWalletNumber(
        payload.walletNumber,
        payload.wallet_number,
        payload.number,
        payload.payerPhone,
        payload.phone,
        viewerProfile.whatsappNumber,
        viewerProfile.phoneOrDiscord
      );
      if (!walletNumber) {
        res.status(400).json({
          error:
            'يرجى إدخال رقم محفظة إلكترونية مصري صحيح (11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015).',
        });
        return;
      }
      const walletMethod = resolveSha7nawyWalletMethod(
        payload.walletMethod || payload.method,
        walletNumber
      );
      const customerName =
        String(payload.payerName || '').trim().slice(0, 80) ||
        due.debtorName ||
        due.debtorHandle;
      const customerEmail =
        payload.email?.trim() || viewerProfile.email || `${due.debtorHandle || 'player'}@arena-pro.app`;

      let appliedDiscountCode: string | undefined;
      let appliedDiscountPercent: number | undefined;
      let amountNumeric = due.amountNumeric;
      if (payload.discountCode) {
        const discCheck = resolveDiscountForBaseAmount({
          rawCode: payload.discountCode,
          tournamentId: due.tournamentId,
          baseAmount: due.amountNumeric,
        });
        if ('error' in discCheck) {
          res.status(400).json({ error: discCheck.error });
          return;
        }
        if (discCheck.used) {
          appliedDiscountCode = discCheck.record.code;
          appliedDiscountPercent = discCheck.discountPercent;
          amountNumeric = discCheck.finalAmount;
        }
      }
      if (amountNumeric <= 0) {
        res.status(400).json({
          error: 'الكود يمنحك خصم 100% (مجاناً) — اضغط زر التأكيد المجاني مباشرة بدلاً من الدفع.',
        });
        return;
      }
      const integerAmount = Math.round(amountNumeric);
      if (integerAmount < 5 || integerAmount > 10000) {
        res.status(400).json({
          error: 'قيمة الدفع عبر شحناوي يجب أن تكون رقماً صحيحاً بين 5 و 10,000 ج.م.',
        });
        return;
      }

      const bookingId = `shn_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
      const pendingBooking: FawaterakBookingRecord = {
        bookingId,
        provider: 'sha7nawy',
        payMode: 'friend_due',
        status: 'pending',
        tournamentId: due.tournamentId,
        friendDueId: due.id,
        existingParticipantId: due.participantId,
        existingInvoiceId: due.invoiceId,
        existingInvoiceRef: due.invoiceRef,
        uid: resolvedUid,
        mode: 'solo',
        paymentCoverage: 'self_only',
        teamName: customerName,
        members: [{ name: customerName, username: due.debtorHandle }],
        username: due.debtorHandle,
        email: customerEmail,
        phone: walletNumber,
        payerName: customerName,
        payerPhone: walletNumber,
        captainDisplayName: customerName,
        amountNumeric: integerAmount,
        ...(appliedDiscountCode ? { discountCode: appliedDiscountCode } : {}),
        ...(appliedDiscountPercent ? { discountPercent: appliedDiscountPercent } : {}),
        currency: 'EGP',
        createdAt: new Date().toISOString(),
      };

      sha7nawyBookings.set(bookingId, pendingBooking);
      persistSha7nawyBookings();

      try {
        const session = await createSha7nawyWalletPayment({
          orderId: bookingId,
          walletNumber,
          method: walletMethod,
          amountEgp: integerAmount,
          customerName,
          customerEmail,
          description: `Arena Pro: ${due.tournamentTitle} (حصة صديق)`,
          metadata: {
            bookingId,
            tournamentId: due.tournamentId,
            uid: resolvedUid,
            payMode: 'friend_due',
          },
        });
        const payloadOut = await buildSha7nawyCreateSuccessPayload(req, pendingBooking, session);
        res.json(payloadOut);
      } catch (err) {
        pendingBooking.status = 'failed';
        pendingBooking.failedReason = err instanceof Error ? err.message : 'Sha7nawy session error';
        sha7nawyBookings.set(bookingId, pendingBooking);
        persistSha7nawyBookings();
        sendSha7nawyUpstreamError(res, err, 'تعذر إرسال طلب السحب عبر شحناوي.');
      }
      return;
    }

    // Case A: Paying an existing pending digital invoice
    if (payload.invoiceId && payload.invoiceRef) {
      const invMatch = findParticipantByInvoice(
        String(payload.invoiceId).trim(),
        String(payload.invoiceRef).trim()
      );
      if (!invMatch) {
        res.status(404).json({ error: 'الفاتورة غير موجودة أو رابط التحقق غير صحيح.' });
        return;
      }

      const { tournament: t, participant: target } = invMatch;
      if (isFreeEntryFee(t.entryFee)) {
        res.status(400).json({ error: 'هذه البطولة مجانية ولا تتطلب دفعاً.' });
        return;
      }
      if (target.feeStatus === 'paid' || target.feeStatus === 'waived') {
        res.status(400).json({ error: 'هذه الفاتورة مدفوعة ومؤكدة بالفعل.' });
        return;
      }

      const effectiveCoverage = resolvePaymentCoverageMode(target.paymentCoverage, t.modeTag);
      const baseAmount =
        effectiveCoverage === 'self_only'
          ? computeTeamMemberShareAmount(t.entryFee, t.modeTag)
          : computeFullTeamFeeAmount(t.entryFee, t.modeTag);
      let appliedDiscountCode = target.appliedDiscountCode;
      let appliedDiscountPercent = target.appliedDiscountPercent;
      let amountNumeric = baseAmount;
      if (payload.discountCode) {
        const discCheck = resolveDiscountForBaseAmount({
          rawCode: payload.discountCode,
          tournamentId: t.id,
          baseAmount,
        });
        if ('error' in discCheck) {
          res.status(400).json({ error: discCheck.error });
          return;
        }
        if (discCheck.used) {
          appliedDiscountCode = discCheck.record.code;
          appliedDiscountPercent = discCheck.discountPercent;
          amountNumeric = discCheck.finalAmount;
        }
      } else if (appliedDiscountPercent && appliedDiscountPercent > 0) {
        amountNumeric = applyPercentageDiscount(baseAmount, appliedDiscountPercent).finalAmount;
      }
      if (amountNumeric <= 0) {
        res.status(400).json({
          error: 'الفاتورة مجانية بعد الخصم (100%) — يمكنك تأكيدها مباشرة مجاناً بدون بوابة الدفع.',
        });
        return;
      }
      const integerAmount = Math.round(amountNumeric);
      if (integerAmount < 5 || integerAmount > 10000) {
        res.status(400).json({
          error: 'قيمة الدفع عبر شحناوي يجب أن تكون رقماً صحيحاً بين 5 و 10,000 ج.م.',
        });
        return;
      }

      const bookingId = `shn_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
      const resolvedUid = target.registeredByUid || payload.uid || serverState.profile.id;
      const viewerProfile = serverState.profilesByUid?.[resolvedUid] || serverState.profile;
      const walletNumber = normalizeEgyptianWalletNumber(
        payload.walletNumber,
        payload.wallet_number,
        payload.number,
        payload.payerPhone,
        payload.phone,
        target.payerPhone,
        viewerProfile.whatsappNumber,
        viewerProfile.phoneOrDiscord
      );
      if (!walletNumber) {
        res.status(400).json({
          error:
            'يرجى إدخال رقم محفظة إلكترونية مصري صحيح (11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015).',
        });
        return;
      }
      const walletMethod = resolveSha7nawyWalletMethod(
        payload.walletMethod || payload.method,
        walletNumber
      );

      const customerEmail =
        resolveParticipantEmail(target) ||
        viewerProfile.email ||
        `${target.username || 'player'}@arena-pro.app`;
      const customerName =
        String(payload.payerName || '').trim().slice(0, 80) ||
        target.payerName ||
        target.teamName ||
        target.name ||
        target.username;

      const pendingBooking: FawaterakBookingRecord = {
        bookingId,
        provider: 'sha7nawy',
        payMode: 'existing_invoice',
        status: 'pending',
        tournamentId: t.id,
        existingParticipantId: target.id,
        existingInvoiceId: target.invoiceId,
        existingInvoiceRef: target.invoiceRef,
        uid: resolvedUid,
        mode: target.isTeam ? 'team' : 'solo',
        paymentCoverage: effectiveCoverage,
        teamName: target.teamName || target.name || target.username,
        members: target.rosterMembers || [{ name: customerName, username: target.username }],
        username: target.username,
        teammateUsername: target.teammateUsername,
        email: customerEmail,
        phone: walletNumber,
        payerName: customerName,
        payerPhone: walletNumber,
        captainDisplayName: customerName,
        amountNumeric: integerAmount,
        ...(appliedDiscountCode ? { discountCode: appliedDiscountCode } : {}),
        ...(appliedDiscountPercent ? { discountPercent: appliedDiscountPercent } : {}),
        currency: 'EGP',
        createdAt: new Date().toISOString(),
      };

      sha7nawyBookings.set(bookingId, pendingBooking);
      persistSha7nawyBookings();

      try {
        const session = await createSha7nawyWalletPayment({
          orderId: bookingId,
          walletNumber,
          method: walletMethod,
          amountEgp: integerAmount,
          customerName,
          customerEmail,
          description: `Arena Pro: ${t.title}`,
          metadata: {
            bookingId,
            tournamentId: t.id,
            uid: resolvedUid,
            payMode: 'existing_invoice',
          },
        });
        const payloadOut = await buildSha7nawyCreateSuccessPayload(req, pendingBooking, session);
        res.json(payloadOut);
      } catch (err) {
        pendingBooking.status = 'failed';
        pendingBooking.failedReason = err instanceof Error ? err.message : 'Sha7nawy session error';
        sha7nawyBookings.set(bookingId, pendingBooking);
        persistSha7nawyBookings();
        sendSha7nawyUpstreamError(res, err, 'تعذر إرسال طلب السحب عبر شحناوي.');
      }
      return;
    }

    // Case B: Fresh tournament registration — held pending until Sha7nawy confirms completed
    const tournamentId = String(payload.tournamentId || '').trim();
    const t = serverState.tournaments.find((item) => item.id === tournamentId);
    if (!t) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }
    if (!t.registrationOpen) {
      res.status(400).json({ error: 'التسجيل مغلق حالياً من قبل الإدارة.' });
      return;
    }
    if (t.registeredCount >= t.maxSlots) {
      res.status(400).json({ error: 'اكتمل العدد الأقصى للمشاركين في هذه البطولة.' });
      return;
    }
    if (isFreeEntryFee(t.entryFee)) {
      res.status(400).json({ error: 'هذه البطولة مجانية ولا تحتاج بوابة دفع إلكتروني.' });
      return;
    }

    const coverageErr = assertFullTeamCoverageForNewRegistration(
      payload.paymentCoverage,
      t.modeTag,
      t.entryFee
    );
    if (coverageErr) {
      res.status(400).json({ error: coverageErr });
      return;
    }
    const effectiveCoverage: PaymentCoverageMode = t.modeTag === '1v1' ? 'solo' : 'full_team';
    const baseAmount = computeFullTeamFeeAmount(t.entryFee, t.modeTag);
    let appliedDiscountCode: string | undefined;
    let appliedDiscountPercent: number | undefined;
    let amountNumeric = baseAmount;
    if (payload.discountCode) {
      const discCheck = resolveDiscountForBaseAmount({
        rawCode: payload.discountCode,
        tournamentId: t.id,
        baseAmount,
      });
      if ('error' in discCheck) {
        res.status(400).json({ error: discCheck.error });
        return;
      }
      if (discCheck.used) {
        appliedDiscountCode = discCheck.record.code;
        appliedDiscountPercent = discCheck.discountPercent;
        amountNumeric = discCheck.finalAmount;
      }
    }
    if (amountNumeric <= 0) {
      res.status(400).json({
        error: appliedDiscountCode
          ? 'الكود يمنحك خصم 100% (مجاناً) — اضغط زر التسجيل المجاني مباشرة.'
          : 'قيمة الاشتراك في هذه البطولة غير صالحة للدفع الإلكتروني.',
      });
      return;
    }
    const integerAmount = Math.round(amountNumeric);
    if (integerAmount < 5 || integerAmount > 10000) {
      res.status(400).json({
        error: 'قيمة الدفع عبر شحناوي يجب أن تكون رقماً صحيحاً بين 5 و 10,000 ج.م.',
      });
      return;
    }

    const callerForNewShn = getCallerFromRequest(req);
    if (!callerForNewShn) {
      res.status(401).json({ error: 'يجب تسجيل الدخول أولاً لبدء عملية الدفع.' });
      return;
    }
    if (!callerForNewShn.emailVerified || !callerForNewShn.email) {
      res.status(403).json({ error: 'يجب توثيق البريد الإلكتروني أولاً قبل التسجيل والدفع.' });
      return;
    }
    const uid = callerForNewShn.uid;
    const cleanUsername = String(payload.username || '').trim().replace(/^@+/, '');
    if (!cleanUsername) {
      res.status(400).json({ error: 'يرجى إدخال اليوزر نيم للمتابعة.' });
      return;
    }

    if (!isCallerAdmin(callerForNewShn)) {
      const blockingDues = findViewerPendingDues({
        uid,
        handle: serverState.profilesByUid?.[uid]?.handle || cleanUsername,
        email: callerForNewShn.email,
      });
      if (blockingDues.length > 0) {
        res.status(403).json({
          error: `عليك مستحقات مالية معلقة (${blockingDues[0].amountNumeric} ج.م لبطولة ${blockingDues[0].tournamentTitle}) — يرجى سداد الفلوس اللي عليك أولاً.`,
          pendingDues: blockingDues,
        });
        return;
      }
    }

    const existingParticipants = getAllParticipantsFromTournament(t);
    if (
      existingParticipants.some(
        (p) =>
          (p.registeredByUid && p.registeredByUid === uid) ||
          normalizeKey(p.username) === normalizeKey(cleanUsername)
      )
    ) {
      res.status(400).json({ error: 'أنت مسجل بالفعل في هذه البطولة.' });
      return;
    }

    const requiredSize = getRequiredTeamSize(t.modeTag);
    const rosterCheck = validateAndNormalizeTeamRoster({
      members: payload.members,
      requiredSize,
      modeTag: t.modeTag,
      captainUid: uid,
      cleanCaptainUsername: cleanUsername,
      captainDisplayName: payload.captainDisplayName,
    });
    if (!rosterCheck.ok) {
      res.status(400).json({ error: rosterCheck.error });
      return;
    }
    const roster = rosterCheck.roster;

    const viewerProfile = serverState.profilesByUid?.[uid] || serverState.profile;
    const walletNumber = normalizeEgyptianWalletNumber(
      payload.walletNumber,
      payload.wallet_number,
      payload.number,
      payload.payerPhone,
      payload.phone,
      viewerProfile.whatsappNumber,
      viewerProfile.phoneOrDiscord
    );
    if (!walletNumber) {
      res.status(400).json({
        error:
          'يرجى إدخال رقم محفظة إلكترونية مصري صحيح (11 رقماً يبدأ بـ 010 أو 011 أو 012 أو 015).',
      });
      return;
    }
    const walletMethod = resolveSha7nawyWalletMethod(
      payload.walletMethod || payload.method,
      walletNumber
    );

    const isTeam =
      t.modeTag !== '1v1' ? roster.length > 1 || payload.mode === 'team' : payload.mode === 'team';
    const customerName =
      isTeam && payload.teamName?.trim()
        ? payload.teamName.trim()
        : payload.captainDisplayName?.trim() || cleanUsername;
    const resolvedPayerName =
      String(payload.payerName || '').trim().slice(0, 80) ||
      payload.captainDisplayName?.trim() ||
      viewerProfile.displayName ||
      customerName;
    const customerEmail =
      payload.email?.trim() || viewerProfile.email || `${cleanUsername}@arena-pro.app`;

    const bookingId = `shn_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
    const pendingBooking: FawaterakBookingRecord = {
      bookingId,
      provider: 'sha7nawy',
      payMode: 'new_registration',
      status: 'pending',
      tournamentId: t.id,
      uid,
      mode: isTeam ? 'team' : 'solo',
      paymentCoverage: effectiveCoverage,
      teamName: payload.teamName?.trim() || customerName,
      members: roster,
      username: cleanUsername,
      teammateUsername:
        roster.length > 1
          ? payload.teammateUsername?.trim().replace(/^@+/, '') || roster[1]?.username || undefined
          : undefined,
      email: payload.email?.trim() || viewerProfile.email || undefined,
      phone: walletNumber,
      payerName: resolvedPayerName,
      payerPhone: walletNumber,
      captainDisplayName: payload.captainDisplayName?.trim() || customerName,
      amountNumeric: integerAmount,
      ...(appliedDiscountCode ? { discountCode: appliedDiscountCode } : {}),
      ...(appliedDiscountPercent ? { discountPercent: appliedDiscountPercent } : {}),
      currency: 'EGP',
      createdAt: new Date().toISOString(),
    };

    sha7nawyBookings.set(bookingId, pendingBooking);
    persistSha7nawyBookings();

    try {
      const session = await createSha7nawyWalletPayment({
        orderId: bookingId,
        walletNumber,
        method: walletMethod,
        amountEgp: integerAmount,
        customerName: resolvedPayerName,
        customerEmail,
        description: `Arena Pro: ${t.title}`,
        metadata: {
          bookingId,
          tournamentId: t.id,
          uid,
          payMode: 'new_registration',
        },
      });

      const payloadOut = await buildSha7nawyCreateSuccessPayload(req, pendingBooking, session);
      res.json(payloadOut);
    } catch (err) {
      pendingBooking.status = 'failed';
      pendingBooking.failedReason = err instanceof Error ? err.message : 'Sha7nawy session error';
      sha7nawyBookings.set(bookingId, pendingBooking);
      persistSha7nawyBookings();
      sendSha7nawyUpstreamError(res, err, 'تعذر إرسال طلب السحب عبر شحناوي.');
    }
  };

  app.post('/api/payments/sha7nawy/create', handleSha7nawyCreate);
  app.post('/api/payments/create', handleSha7nawyCreate);

  const processSha7nawyBookingVerification = async (
    booking: FawaterakBookingRecord,
    requestedRef?: string,
    reqForViewer?: Request
  ): Promise<{ statusCode: number; payload: Record<string, unknown> }> => {
    const lockKey = booking.bookingId;
    const existingTask = sha7nawyVerifyInFlight.get(lockKey);
    if (existingTask) {
      return existingTask;
    }

    const refToCheck = booking.sha7nawyTransactionId || requestedRef || undefined;
    const verifyTask = (async () => {
      const current = sha7nawyBookings.get(lockKey) || booking;
      if (current.status === 'confirmed') {
        const confirmedBooking = (serverState.confirmedBookings || []).find(
          (b) => b.bookingId === current.bookingId
        );
        const updatedTournament = serverState.tournaments.find((t) => t.id === current.tournamentId);
        const existingParticipant =
          updatedTournament && current.participantId
            ? getAllParticipantsFromTournament(updatedTournament).find(
                (p) => p.id === current.participantId
              )
            : undefined;
        return {
          statusCode: 200,
          payload: {
            ok: true,
            provider: 'sha7nawy',
            confirmed: true,
            alreadyConfirmed: true,
            status: 'confirmed',
            gatewayStatus: current.sha7nawyStatus || 'completed',
            bookingId: current.bookingId,
            reference: current.sha7nawyTransactionId,
            transactionId: current.sha7nawyTransactionId,
            tournamentId: current.tournamentId,
            participantId: current.participantId,
            assignedGroup: current.assignedGroup,
            amountNumeric: current.amountNumeric,
            currency: current.currency || 'EGP',
            referenceNumber: current.fawaterakReferenceNumber || current.sha7nawyTransactionId,
            confirmedAt: current.confirmedAt,
            confirmedBooking,
            participant: existingParticipant,
            ...(reqForViewer && getCallerFromRequest(reqForViewer)
              ? {
                  state: buildViewerState(getViewerFromRequest(reqForViewer)),
                }
              : {}),
          },
        };
      }

      const verification = await checkSha7nawyTransactionStatus({
        orderId: current.bookingId,
        reference: refToCheck,
      });

      if (!verification.isPaid) {
        current.sha7nawyStatus = verification.status;
        if (verification.reference && !current.sha7nawyTransactionId) {
          current.sha7nawyTransactionId = verification.reference;
        }
        if (verification.paymentMethod) {
          current.fawaterakPaymentMethod = verification.paymentMethod;
        }
        if (verification.isCancelled || verification.isFailed) {
          current.status = 'failed';
          current.failedReason = verification.message || verification.status;
        }
        sha7nawyBookings.set(current.bookingId, current);
        persistSha7nawyBookings();

        return {
          statusCode: 200,
          payload: {
            ok: true,
            provider: 'sha7nawy',
            confirmed: false,
            status: verification.isCancelled
              ? 'cancelled'
              : verification.isFailed
              ? 'failed'
              : 'pending',
            gatewayStatus: verification.status,
            message: verification.message,
            bookingId: current.bookingId,
            reference: current.sha7nawyTransactionId,
            transactionId: current.sha7nawyTransactionId,
            tournamentId: current.tournamentId,
            amountNumeric: current.amountNumeric,
            currency: current.currency || 'EGP',
          },
        };
      }

      if (
        verification.returnedAmount !== undefined &&
        verification.returnedAmount + 0.01 < current.amountNumeric
      ) {
        return {
          statusCode: 400,
          payload: {
            ok: false,
            error: 'المبلغ المدفوع لدى شحناوي أقل من قيمة الطلب المطلوبة.',
          },
        };
      }
      if (verification.returnedCurrency && verification.returnedCurrency !== 'EGP') {
        return {
          statusCode: 400,
          payload: {
            ok: false,
            error: 'عملة السداد لا تطابق الجنيه المصري (EGP).',
          },
        };
      }

      const resolvedRef =
        verification.referenceNumber || verification.reference || refToCheck || current.bookingId;
      const result = await confirmFawaterakBooking(
        current,
        {
          transactionId: resolvedRef,
          paymentMethod: verification.paymentMethod,
          referenceNumber: resolvedRef,
          status: verification.status,
        },
        'sha7nawy'
      );

      return {
        statusCode: 200,
        payload: {
          ok: true,
          provider: 'sha7nawy',
          confirmed: true,
          alreadyConfirmed: result.alreadyConfirmed,
          status: 'confirmed',
          gatewayStatus: 'completed',
          bookingId: current.bookingId,
          reference: result.booking.sha7nawyTransactionId,
          transactionId: result.booking.sha7nawyTransactionId,
          tournamentId: current.tournamentId,
          participantId: result.participant?.id ?? current.participantId,
          assignedGroup: result.booking.assignedGroup,
          amountNumeric: current.amountNumeric,
          currency: current.currency || 'EGP',
          referenceNumber: result.booking.fawaterakReferenceNumber,
          confirmedAt: result.booking.confirmedAt,
          confirmedBooking: result.confirmedRecord,
          participant: result.participant,
          ...(reqForViewer && getCallerFromRequest(reqForViewer)
            ? {
                state: buildViewerState(getViewerFromRequest(reqForViewer)),
              }
            : {}),
        },
      };
    })();

    sha7nawyVerifyInFlight.set(lockKey, verifyTask);
    try {
      return await verifyTask;
    } finally {
      sha7nawyVerifyInFlight.delete(lockKey);
    }
  };

  const handleSha7nawyVerify = async (req: Request, res: Response) => {
    if (!isSha7nawyConfigured()) {
      res.status(503).json({
        ok: false,
        error: 'بوابة شحناوي غير مفعلة بعد — يرجى إضافة SHA7NAWY_API_KEY و SHA7NAWY_API_SECRET في إعدادات الخادم.',
      });
      return;
    }

    const body = (req.body || {}) as {
      bookingId?: string;
      orderId?: string;
      order_id?: string;
      reference?: string;
      transactionId?: string;
      invoiceId?: string;
      invoiceRef?: string;
    };

    const requestedBookingId = String(
      body.bookingId ||
        body.orderId ||
        body.order_id ||
        req.query.bookingId ||
        req.query.orderId ||
        req.query.order_id ||
        ''
    ).trim();
    const requestedRef = String(
      body.reference ||
        body.transactionId ||
        req.query.reference ||
        req.query.transactionId ||
        ''
    ).trim();

    let booking = requestedBookingId ? sha7nawyBookings.get(requestedBookingId) : undefined;
    if (!booking && requestedRef) {
      for (const candidate of sha7nawyBookings.values()) {
        if (candidate.sha7nawyTransactionId && candidate.sha7nawyTransactionId === requestedRef) {
          booking = candidate;
          break;
        }
      }
    }

    if (!booking) {
      res.status(404).json({ ok: false, error: 'لم يتم العثور على طلب الدفع المطلوب التحقق منه.' });
      return;
    }

    const shnVerifyCaller = getCallerFromRequest(req);
    const shnVerifyHasCap = hasValidInvoiceCapability(
      body.invoiceId ?? req.query?.invoiceId,
      body.invoiceRef ?? req.query?.invoiceRef,
      booking.existingInvoiceId,
      booking.existingInvoiceRef
    );
    if (
      !isCallerAdmin(shnVerifyCaller) &&
      !(shnVerifyCaller && booking.uid && shnVerifyCaller.uid === booking.uid) &&
      !shnVerifyHasCap
    ) {
      res.status(shnVerifyCaller ? 403 : 401).json({
        ok: false,
        error: 'غير مصرح بالتحقق من طلب دفع لا يخص حسابك.',
      });
      return;
    }

    try {
      const outcome = await processSha7nawyBookingVerification(booking, requestedRef, req);
      res.status(outcome.statusCode).json(outcome.payload);
    } catch (err) {
      sendSha7nawyUpstreamError(res, err, 'تعذر التحقق من حالة الدفع لدى شحناوي.');
    }
  };

  app.post('/api/payments/sha7nawy/verify', handleSha7nawyVerify);
  app.post('/api/payments/status', handleSha7nawyVerify);
  app.get('/api/payments/status', handleSha7nawyVerify);

  app.get('/api/payments/sha7nawy/status/:bookingId', (req: Request, res: Response) => {
    const bookingId = String(req.params.bookingId || '').trim();
    const booking = sha7nawyBookings.get(bookingId);
    if (!booking) {
      res.status(404).json({ ok: false, error: 'الحجز غير موجود.' });
      return;
    }

    const statusCaller = getCallerFromRequest(req);
    const hasCap = hasValidInvoiceCapability(
      req.query?.invoiceId,
      req.query?.invoiceRef,
      booking.existingInvoiceId,
      booking.existingInvoiceRef
    );
    if (
      !isCallerAdmin(statusCaller) &&
      !(statusCaller && booking.uid && statusCaller.uid === booking.uid) &&
      !hasCap
    ) {
      res.status(statusCaller ? 403 : 401).json({ ok: false, error: 'غير مصرح بعرض حالة هذا الحجز.' });
      return;
    }

    const confirmedBooking =
      booking.status === 'confirmed'
        ? (serverState.confirmedBookings || []).find((b) => b.bookingId === bookingId)
        : undefined;

    res.json({
      ok: true,
      provider: 'sha7nawy',
      bookingId: booking.bookingId,
      status: booking.status,
      tournamentId: booking.tournamentId,
      participantId: booking.participantId,
      assignedGroup: booking.assignedGroup,
      gatewayStatus: booking.sha7nawyStatus,
      reference: booking.sha7nawyTransactionId,
      transactionId: booking.sha7nawyTransactionId,
      amountNumeric: booking.amountNumeric,
      currency: booking.currency || 'EGP',
      confirmedAt: booking.confirmedAt,
      confirmedBooking,
      ...(booking.status === 'confirmed' && statusCaller
        ? {
            state: buildViewerState(getViewerFromRequest(req)),
          }
        : {}),
    });
  });

  // 8f. Settle Pending Friend Fee Due via Direct Transfer / Receipt ("الفلوس اللي عليك")
  app.post('/api/dues/:dueId/pay-proof', requireVerifiedAuth, async (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const dueId = String(req.params.dueId || '').trim();
    const due = (serverState.friendDues || []).find((d) => d.id === dueId);
    if (!due) {
      res.status(404).json({ error: 'المستحق المالي غير موجود.' });
      return;
    }
    if (due.status === 'paid') {
      res.status(400).json({ error: 'تم سداد هذا المستحق بالفعل.' });
      return;
    }

    const viewer = getViewerFromRequest(req);
    const isAdmin = isCallerAdmin(caller);
    const dueMatchesViewer =
      (caller.uid && due.debtorUid && due.debtorUid === caller.uid) ||
      (viewer.handle && normalizeKey(viewer.handle) === normalizeKey(due.debtorHandle)) ||
      findViewerPendingDues({ uid: caller.uid, handle: viewer.handle, email: caller.email }).some(
        (item) => item.id === due.id
      );
    if (!isAdmin && !dueMatchesViewer) {
      res.status(403).json({ error: 'غير مصرح بسداد مستحق لاعب آخر.' });
      return;
    }

    const payload = (req.body || {}) as {
      paymentMethod?: PaymentMethod;
      payerName?: string;
      payerPhone?: string;
      paymentRef?: string;
      smsText?: string;
      proofImageUrl?: string;
      discountCode?: string;
    };

    const cleanRef =
      typeof payload.paymentRef === 'string' ? payload.paymentRef.trim().slice(0, 80) : '';
    const cleanSms =
      typeof payload.smsText === 'string' ? payload.smsText.trim().slice(0, 600) : '';
    const rawImg =
      typeof payload.proofImageUrl === 'string' ? payload.proofImageUrl.trim() : '';

    let appliedDiscountCode: string | undefined;
    let appliedDiscountPercent: number | undefined;
    let effectiveAmount = due.amountNumeric;

    if (payload.discountCode) {
      const discCheck = resolveDiscountForBaseAmount({
        rawCode: payload.discountCode,
        tournamentId: due.tournamentId,
        baseAmount: due.amountNumeric,
      });
      if ('error' in discCheck) {
        res.status(400).json({ error: discCheck.error });
        return;
      }
      if (discCheck.used) {
        appliedDiscountCode = discCheck.record.code;
        appliedDiscountPercent = discCheck.discountPercent;
        effectiveAmount = discCheck.finalAmount;
      }
    }

    const discountFreeUsed = Boolean(appliedDiscountCode) && effectiveAmount <= 0;
    const isFreePass = discountFreeUsed;

    if (!isFreePass && !cleanRef && !cleanSms && !rawImg) {
      res.status(400).json({
        error: 'يرجى إدخال رقم العملية المرجعي أو إرفاق صورة إيصال التحويل أو نص رسالة التأكيد.',
      });
      return;
    }

    const allowedMethods: PaymentMethod[] = ['vodafone_cash', 'instapay', 'cash', 'free'];
    const method: PaymentMethod = isFreePass
      ? 'free'
      : payload.paymentMethod && allowedMethods.includes(payload.paymentMethod)
      ? payload.paymentMethod
      : 'vodafone_cash';

    const targetTournament = serverState.tournaments.find((t) => t.id === due.tournamentId);
    const tournamentForProof: Tournament =
      targetTournament ||
      ({
        id: due.tournamentId,
        title: due.tournamentTitle,
        entryFee: String(effectiveAmount),
        modeTag: '1v1',
        rounds: [],
      } as unknown as Tournament);

    let resolvedRef =
      discountFreeUsed && appliedDiscountCode
        ? `DISC-${appliedDiscountCode}`
        : cleanRef || undefined;
    let proofHashToRecord = '';
    let extractedRefToRecord = '';
    let verificationNote = discountFreeUsed
      ? `تم تطبيق كود خصم ${appliedDiscountPercent || 100}% (${appliedDiscountCode}) وسداد المستحق مجاناً ✓`
      : 'تم سداد مستحق اللاعب وتسجيل الدفع ✓';

    if (!isFreePass) {
      if (rawImg || cleanSms) {
        const checkRes = await inspectPaymentProof({
          tournament: tournamentForProof,
          method,
          paymentRef: cleanRef || undefined,
          smsText: cleanSms || undefined,
          proofImageUrl: rawImg || undefined,
          requiredAmountOverride: effectiveAmount,
        });
        if (checkRes.verdict === 'duplicate' || checkRes.verdict === 'mismatch') {
          res.status(400).json({ error: checkRes.reasonAr, verdict: checkRes.verdict });
          return;
        }
        if (checkRes.verifiedTokenId) verifiedProofTokens.delete(checkRes.verifiedTokenId);
        proofHashToRecord = checkRes.proofHash || '';
        extractedRefToRecord = checkRes.extractedRef || '';
        resolvedRef = resolvedRef || checkRes.extractedRef || undefined;
        verificationNote = checkRes.reasonAr;
      } else if (cleanRef) {
        const dupErr = checkDuplicateProof({
          tournamentId: due.tournamentId,
          paymentRef: cleanRef,
          tournament: targetTournament,
        });
        if (dupErr) {
          res.status(400).json({ error: dupErr, verdict: 'duplicate' });
          return;
        }
      }

      if (proofHashToRecord || resolvedRef || extractedRefToRecord) {
        recordUsedProofInLedger({
          tournamentId: due.tournamentId,
          proofHash: proofHashToRecord,
          paymentRef: resolvedRef,
          extractedRef: extractedRefToRecord,
        });
      }
    }

    const debtorProfile =
      (due.debtorUid ? serverState.profilesByUid?.[due.debtorUid] : undefined) ||
      (viewer.uid ? serverState.profilesByUid?.[viewer.uid] : undefined);
    const resolvedPayerName =
      String(payload.payerName || '').trim().slice(0, 80) ||
      debtorProfile?.displayName ||
      due.debtorName ||
      due.debtorHandle;
    const resolvedPayerPhone = extractCleanPayerPhone(
      payload.payerPhone,
      resolvedRef,
      debtorProfile?.whatsappNumber || debtorProfile?.phoneOrDiscord
    );

    const settled = settleFriendDue({
      dueId: due.id,
      payerName: resolvedPayerName,
      payerPhone: resolvedPayerPhone,
      paymentMethod: method,
      paymentRef: resolvedRef || `DUE-${due.id.slice(-6)}`,
      orderId: `due_pay_${due.id}`,
      amountOverride: effectiveAmount,
    });

    if (appliedDiscountCode) {
      consumeDiscountCodeUsage(appliedDiscountCode);
    }

    persistServerState();

    res.json({
      ok: true,
      reasonAr: verificationNote,
      due: settled.due,
      paymentLog: settled.paymentLog,
      state: buildViewerState(getViewerFromRequest(req)),
    });
  });

  // 9. Match Screenshot Submission
  app.post('/api/tournaments/:id/matches/:matchId/submit', requireVerifiedAuth, (req: Request, res: Response) => {
    const caller = getCallerFromRequest(req)!;
    const tournamentId = String(req.params.id || '');
    const matchId = String(req.params.matchId || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const { claimedWinnerId, scoreA, scoreB, screenshotUrl, note } =
      (req.body || {}) as {
        claimedWinnerId?: string;
        scoreA?: number;
        scoreB?: number;
        screenshotUrl?: string;
        note?: string;
      };

    const t = serverState.tournaments[tIdx];
    const targetMatchObj = (t.rounds || [])
      .flatMap((r) => r.matches || [])
      .find((m) => m.id === matchId);

    if (!targetMatchObj) {
      res.status(404).json({ error: 'المباراة غير موجودة.' });
      return;
    }

    const callerProfile = serverState.profilesByUid?.[caller.uid];
    const callerHandleKeys = new Set(
      [
        normalizeKey(callerProfile?.handle),
        normalizeKey(callerProfile?.playerCode),
      ].filter(Boolean)
    );
    const callerEmailNorm = normalizeEmail(caller.email || '');
    const sides = [targetMatchObj.participantA, targetMatchObj.participantB].filter(
      Boolean
    ) as BracketParticipant[];
    const matchedSide = sides.find(
      (p) =>
        (p.registeredByUid && p.registeredByUid === caller.uid) ||
        (p.email && callerEmailNorm && normalizeEmail(p.email) === callerEmailNorm) ||
        (p.username && callerHandleKeys.has(normalizeKey(p.username))) ||
        (p.teammateUsername && callerHandleKeys.has(normalizeKey(p.teammateUsername))) ||
        (p.rosterMembers || []).some(
          (rm) => rm.username && callerHandleKeys.has(normalizeKey(rm.username))
        )
    );

    const isAdmin = isCallerAdmin(caller);
    if (!isAdmin && !matchedSide) {
      res.status(403).json({
        error: 'يمكن فقط لأطراف المباراة أو الإدارة رفع نتيجة هذه المباراة.',
      });
      return;
    }

    // Teacher-platform style payment gate: block match result submission for pending dues or unpaid entrants
    if (!isAdmin) {
      const blockingDues = findViewerPendingDues({
        uid: caller.uid,
        handle: callerProfile?.handle,
        email: caller.email,
      });
      if (blockingDues.length > 0) {
        res.status(403).json({
          error: `عليك مستحقات مالية معلقة (${blockingDues[0].amountNumeric} ج.م لبطولة ${blockingDues[0].tournamentTitle}) — يرجى سداد الفلوس اللي عليك أولاً.`,
          pendingDues: blockingDues,
        });
        return;
      }

      if (!isFreeEntryFee(t.entryFee) && matchedSide) {
        if (
          (matchedSide.feeStatus !== 'paid' && matchedSide.feeStatus !== 'waived') ||
          hasPendingTeamDues(t.id, matchedSide.id)
        ) {
          res.status(403).json({
            error: hasPendingTeamDues(t.id, matchedSide.id)
              ? 'لا يمكن رفع نتائج المباراة قبل سداد حصص جميع أعضاء الفريق بالكامل.'
              : 'يجب تأكيد دفع رسوم الاشتراك في البطولة أولاً قبل رفع نتائج المباريات.',
          });
          return;
        }
      }
    }
    const submittedBy = callerProfile?.handle || callerProfile?.displayName || caller.email.split('@')[0] || 'Player';

    let targetMatch: BracketMatch | null = null;
    let targetRoundName = '';

    const nextRounds = t.rounds.map((r) => ({
      ...r,
      matches: r.matches.map((m) => {
        if (m.id !== matchId) return m;
        targetMatch = m;
        targetRoundName = r.nameAr;
        return { ...m, status: 'pending_review' as const };
      }),
    }));

    if (!targetMatch) {
      res.status(404).json({ error: 'المباراة غير موجودة.' });
      return;
    }
    const m = targetMatch as BracketMatch;

    const claimedWinner =
      m.participantA?.id === claimedWinnerId
        ? m.participantA
        : m.participantB?.id === claimedWinnerId
        ? m.participantB
        : m.participantA;

    const submission: ResultSubmission = {
      id: `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tournamentId: t.id,
      tournamentTitle: t.title,
      matchId: m.id,
      matchLabel: `${targetRoundName} · ${m.participantA?.name || '؟'} ضد ${m.participantB?.name || '؟'}`,
      submittedBy: submittedBy || 'Player',
      submittedByUid: caller.uid,
      claimedWinnerId: claimedWinner?.id || claimedWinnerId || '',
      claimedWinnerName: claimedWinner?.name || 'فائز',
      scoreA: Number(scoreA) || 0,
      scoreB: Number(scoreB) || 0,
      screenshotUrl: screenshotUrl || '/assets/aistudio/FC27-ut-guide_09aef642.jpg',
      note: note?.trim() || '',
      status: 'pending',
    };

    serverState.tournaments[tIdx] = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
    serverState.submissions = [submission, ...(serverState.submissions || [])];
    persistServerState();

    res.json({ state: buildViewerState(getViewerFromRequest(req)), submission });
  });

  // 10. Admin Matchups & Draw Controls
  app.post('/api/admin/tournaments/:id/matchup', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === id);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const payload = (req.body || {}) as {
      shuffle?: boolean;
      reorderMatches?: { fromMatchId: string; toMatchId: string };
      swapSlots?: {
        fromMatchId: string;
        fromSide: 'A' | 'B';
        toMatchId: string;
        toSide: 'A' | 'B';
      };
      moveToGroup?: { participantId: string; targetGroup: string };
      matchId?: string;
      participantAId?: string | null;
      participantBId?: string | null;
      groupName?: string;
    };

    let t = serverState.tournaments[tIdx];

    if (payload.shuffle) {
      const allParticipants = getAllParticipantsFromTournament(t);
      for (let i = allParticipants.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [allParticipants[i], allParticipants[j]] = [allParticipants[j], allParticipants[i]];
      }
      const groupsOrder = getGroupsForTournament(t);
      const groupSeatsMap = new Map<string, (BracketParticipant | null)[]>();
      for (const gn of groupsOrder) groupSeatsMap.set(gn, [null, null, null, null]);

      allParticipants.forEach((p, idx) => {
        const gn = groupsOrder[Math.floor(idx / 4) % groupsOrder.length];
        const seatIdx = idx % 4;
        groupSeatsMap.get(gn)![seatIdx] = { ...p, groupName: gn };
      });

      const matches = buildGroupStageMatches(t.id, groupSeatsMap, groupsOrder, false, true);
      t = {
        ...t,
        rounds: t.rounds.map((r, idx) => (idx === 0 ? { ...r, matches } : r)),
        updatedAtMs: Date.now(),
      };
    } else if (payload.moveToGroup) {
      const { participantId, targetGroup } = payload.moveToGroup;
      const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
      if (!groupsOrder.includes(targetGroup)) {
        res.status(400).json({ error: 'المجموعة المستهدفة غير صالحة.' });
        return;
      }

      let movedParticipant: BracketParticipant | null = null;
      let sourceGroup = '';
      let sourceSeat = -1;

      for (const gn of groupsOrder) {
        const seats = groupSeatsMap.get(gn) || [null, null, null, null];
        const sIdx = seats.findIndex((s) => s?.id === participantId);
        if (sIdx !== -1) {
          movedParticipant = seats[sIdx];
          sourceGroup = gn;
          sourceSeat = sIdx;
          break;
        }
      }

      if (!movedParticipant) {
        res.status(404).json({ error: 'اللاعب غير موجود في المجموعات.' });
        return;
      }

      const targetSeats = [...(groupSeatsMap.get(targetGroup) || [null, null, null, null])];
      const freeIdx = targetSeats.findIndex((s) => s === null);
      if (freeIdx !== -1) {
        const sourceSeats = [...(groupSeatsMap.get(sourceGroup) || [null, null, null, null])];
        sourceSeats[sourceSeat] = null;
        groupSeatsMap.set(sourceGroup, sourceSeats);
        targetSeats[freeIdx] = { ...movedParticipant, groupName: targetGroup };
        groupSeatsMap.set(targetGroup, targetSeats);
      } else {
        const swapped = targetSeats[0];
        const sourceSeats = [...(groupSeatsMap.get(sourceGroup) || [null, null, null, null])];
        sourceSeats[sourceSeat] = swapped ? { ...swapped, groupName: sourceGroup } : null;
        groupSeatsMap.set(sourceGroup, sourceSeats);
        targetSeats[0] = { ...movedParticipant, groupName: targetGroup };
        groupSeatsMap.set(targetGroup, targetSeats);
      }

      const matches = buildGroupStageMatches(t.id, groupSeatsMap, groupsOrder, false, true);
      t = {
        ...t,
        rounds: t.rounds.map((r, idx) => (idx === 0 ? { ...r, matches } : r)),
        updatedAtMs: Date.now(),
      };
    } else if (payload.reorderMatches) {
      const { fromMatchId, toMatchId } = payload.reorderMatches;
      const nextRounds = t.rounds.map((r) => {
        const idxA = r.matches.findIndex((m) => m.id === fromMatchId);
        const idxB = r.matches.findIndex((m) => m.id === toMatchId);
        if (idxA === -1 || idxB === -1) return r;
        const copy = [...r.matches];
        const tmp = copy[idxA];
        copy[idxA] = copy[idxB];
        copy[idxB] = tmp;
        return {
          ...r,
          matches: copy.map((m, idx) => ({ ...m, matchNumber: idx + 1 })),
        };
      });
      t = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
    } else if (payload.swapSlots) {
      const { fromMatchId, fromSide, toMatchId, toSide } = payload.swapSlots;
      let pFrom: BracketParticipant | null = null;
      let pTo: BracketParticipant | null = null;
      for (const r of t.rounds) {
        for (const m of r.matches) {
          if (m.id === fromMatchId) pFrom = fromSide === 'A' ? m.participantA : m.participantB;
          if (m.id === toMatchId) pTo = toSide === 'A' ? m.participantA : m.participantB;
        }
      }
      const nextRounds = t.rounds.map((r) => ({
        ...r,
        matches: r.matches.map((m) => {
          const nextM = { ...m };
          if (m.id === fromMatchId) {
            if (fromSide === 'A') nextM.participantA = pTo;
            else nextM.participantB = pTo;
          }
          if (m.id === toMatchId) {
            if (toSide === 'A') nextM.participantA = pFrom;
            else nextM.participantB = pFrom;
          }
          return nextM;
        }),
      }));
      t = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
    } else if (payload.matchId) {
      const allParticipants = getAllParticipantsFromTournament(t);
      const byId = new Map(allParticipants.map((p) => [p.id, p]));
      const nextRounds = t.rounds.map((r) => ({
        ...r,
        matches: r.matches.map((m) => {
          if (m.id !== payload.matchId) return m;
          const nextA =
            payload.participantAId !== undefined
              ? payload.participantAId
                ? byId.get(payload.participantAId) || null
                : null
              : m.participantA;
          const nextB =
            payload.participantBId !== undefined
              ? payload.participantBId
                ? byId.get(payload.participantBId) || null
                : null
              : m.participantB;
          const isScheduled = Boolean(m.scheduledAt && m.scheduledAt !== 'لم يتحدد');
          return {
            ...m,
            participantA: nextA,
            participantB: nextB,
            groupName: payload.groupName || m.groupName,
            status: (
              m.status === 'completed'
                ? 'completed'
                : nextA && nextB && isScheduled
                ? 'live'
                : 'upcoming'
            ) as BracketMatch['status'],
          };
        }),
      }));
      t = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
    }

    serverState.tournaments[tIdx] = t;
    persistServerState();
    res.json({ state: buildViewerState(getViewerFromRequest(req)), tournament: t });
  });

  // 10b. Admin Virtual / Dummy Players Generator & Cleanup
  app.post('/api/admin/tournaments/:id/dummy-players', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لإضافة لاعبين وهميين.' });
      return;
    }

    const tournamentId = String(req.params.id || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const t = serverState.tournaments[tIdx];
    const body = (req.body || {}) as {
      count?: number | string;
      fillRemaining?: boolean;
      customNames?: string[] | string;
    };

    const fillRemaining = Boolean(body.fillRemaining);
    const parsedCustomNames: string[] = Array.isArray(body.customNames)
      ? body.customNames
          .map((n) => String(n || '').trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 64)
      : typeof body.customNames === 'string'
      ? body.customNames
          .split(/[\n,،]+/)
          .map((n) => n.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 64)
      : [];

    let requestedCount = parsedCustomNames.length;
    if (!fillRemaining && body.count !== undefined && String(body.count).trim() !== '') {
      const numeric = Math.floor(Number(normalizeDigits(String(body.count))));
      if (!Number.isFinite(numeric) || numeric < 1 || numeric > 64) {
        res.status(400).json({ error: 'أدخل عدداً صحيحاً بين 1 و 64 للاعبين الوهميين.' });
        return;
      }
      requestedCount = numeric;
    }

    if (!fillRemaining && requestedCount < 1) {
      res.status(400).json({ error: 'حدد عدد اللاعبين الوهميين أو أدخل أسماء لإضافتها.' });
      return;
    }

    const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
    const availableSlots: { groupName: string; seatIdx: number }[] = [];
    for (const gn of groupsOrder) {
      const seats = groupSeatsMap.get(gn) || [null, null, null, null];
      seats.forEach((s, seatIdx) => {
        if (!s) availableSlots.push({ groupName: gn, seatIdx });
      });
    }

    if (availableSlots.length === 0) {
      res.status(400).json({ error: 'البطولة مكتملة المقاعد بالفعل.' });
      return;
    }

    const existingParticipants = getAllParticipantsFromTournament(t);
    const usedNames = new Set(
      existingParticipants.map((p) => String(p.teamName || p.name || '').trim().toLowerCase())
    );
    const usedHandles = new Set(
      existingParticipants.map((p) => normalizeCheckInKey(p.username)).filter(Boolean)
    );

    const toAddCount = fillRemaining
      ? availableSlots.length
      : Math.min(requestedCount, availableSlots.length);

    const requiredTeamSize = getRequiredTeamSize(t.modeTag);
    const isTeam = requiredTeamSize > 1;
    const addedParticipants: BracketParticipant[] = [];
    let poolCursor = 0;

    for (let i = 0; i < toAddCount; i++) {
      // Pick the least-occupied group to keep group distribution balanced
      const candidates = availableSlots.map((slot) => ({
        ...slot,
        occupied: (groupSeatsMap.get(slot.groupName) || []).filter(Boolean).length,
      }));
      const minOccupied = Math.min(...candidates.map((c) => c.occupied));
      const balanced = candidates.filter((c) => c.occupied === minOccupied);
      const chosen = balanced[Math.floor(Math.random() * balanced.length)];
      const chosenPos = availableSlots.findIndex(
        (s) => s.groupName === chosen.groupName && s.seatIdx === chosen.seatIdx
      );
      if (chosenPos !== -1) availableSlots.splice(chosenPos, 1);

      let displayName = parsedCustomNames[i] || '';
      if (!displayName) {
        while (poolCursor < DUMMY_PLAYER_NAME_POOL.length * 3) {
          const base = DUMMY_PLAYER_NAME_POOL[poolCursor % DUMMY_PLAYER_NAME_POOL.length];
          const cycle = Math.floor(poolCursor / DUMMY_PLAYER_NAME_POOL.length);
          const candidate = cycle === 0 ? base : `${base} ${cycle + 1}`;
          poolCursor++;
          if (!usedNames.has(candidate.toLowerCase())) {
            displayName = candidate;
            break;
          }
        }
        if (!displayName) {
          displayName = isTeam
            ? `فريق تجريبي ${existingParticipants.length + i + 1}`
            : `لاعب تجريبي ${existingParticipants.length + i + 1}`;
        }
      }
      usedNames.add(displayName.toLowerCase());

      let handle = '';
      for (let attempt = 0; attempt < 20; attempt++) {
        const suffix = Math.random().toString(36).slice(2, 6);
        const candidateHandle = `sim_${existingParticipants.length + i + 1}_${suffix}`;
        if (!usedHandles.has(candidateHandle.toLowerCase())) {
          handle = candidateHandle;
          break;
        }
      }
      if (!handle) {
        handle = `sim_${Date.now().toString(36)}_${i}`;
      }
      usedHandles.add(handle.toLowerCase());

      const rosterMembers: TeamRosterMember[] = Array.from(
        { length: requiredTeamSize },
        (_, memberIdx) => ({
          name: memberIdx === 0 ? displayName : `${displayName} #${memberIdx + 1}`,
          username: memberIdx === 0 ? handle : `${handle}_p${memberIdx + 1}`,
          role: isTeam ? (memberIdx === 0 ? 'Captain' : 'Member') : undefined,
        })
      );

      const dummyParticipant: BracketParticipant = {
        id: `${t.id}-dummy-${Date.now().toString(36)}-${i}-${Math.random()
          .toString(36)
          .slice(2, 5)}`,
        name: displayName,
        ...(isTeam ? { teamName: displayName } : {}),
        username: handle,
        hasEmail: false,
        ...(isTeam && rosterMembers[1] ? { teammateUsername: rosterMembers[1].username } : {}),
        rosterMembers,
        registeredByUid: 'dummy-admin',
        groupName: chosen.groupName,
        seed: existingParticipants.length + i + 1,
        gameId: `SIM-${1000 + existingParticipants.length + i}`,
        isTeam,
        isDummy: true,
        checkedInHandles: rosterMembers.map((rm) => String(rm.username || rm.name)),
        feeStatus: 'waived',
        paymentMethod: 'free',
        paymentCoverage: isTeam ? 'full_team' : 'solo',
        feeVerificationState: 'admin_verified',
        feeVerificationNote: 'مشارك وهمي للتجربة والقرعة',
      };

      const groupSeats = [...(groupSeatsMap.get(chosen.groupName) || [null, null, null, null])];
      groupSeats[chosen.seatIdx] = dummyParticipant;
      groupSeatsMap.set(chosen.groupName, groupSeats);
      addedParticipants.push(dummyParticipant);
    }

    const rebuiltRound0Matches = buildGroupStageMatches(
      t.id,
      groupSeatsMap,
      groupsOrder,
      false,
      true
    );
    const prevRound0Matches = t.rounds[0]?.matches || [];
    const mergedRound0Matches = rebuiltRound0Matches.map((nm) => {
      const oldMatch = prevRound0Matches.find(
        (om) =>
          (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
          (om.groupName === nm.groupName &&
            om.seatA === nm.seatA &&
            om.seatB === nm.seatB &&
            (om.leg === nm.leg || (om.leg === 'مباراة واحدة' && nm.leg === 'ذهاب'))) ||
          (om.id === nm.id && om.leg === nm.leg)
      );
      if (!oldMatch) return nm;
      const samePair =
        oldMatch.participantA?.id === nm.participantA?.id &&
        oldMatch.participantB?.id === nm.participantB?.id;
      if (!samePair) return nm;
      const nextSchedule = oldMatch.scheduledAt || nm.scheduledAt;
      const isScheduled = Boolean(nextSchedule && nextSchedule !== 'لم يتحدد');
      return {
        ...nm,
        scheduledAt: nextSchedule,
        ...(typeof oldMatch.scheduledAtMs === 'number'
          ? { scheduledAtMs: oldMatch.scheduledAtMs }
          : {}),
        ...(oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
        ...(oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
        ...(oldMatch.scheduledPeriod ? { scheduledPeriod: oldMatch.scheduledPeriod } : {}),
        ...(oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
        leg: nm.leg || oldMatch.leg,
        scoreA: oldMatch.scoreA,
        scoreB: oldMatch.scoreB,
        winnerId: oldMatch.winnerId,
        status: (
          oldMatch.status === 'completed' || oldMatch.status === 'pending_review'
            ? oldMatch.status
            : nm.participantA && nm.participantB && isScheduled
            ? oldMatch.scheduledDate || typeof oldMatch.scheduledAtMs === 'number'
              ? suggestMatchStatusFromSchedule({
                  date: oldMatch.scheduledDate,
                  time: oldMatch.scheduledTime,
                  period: oldMatch.scheduledPeriod,
                  scheduledAtMs: oldMatch.scheduledAtMs,
                  hasWinner: Boolean(oldMatch.winnerId),
                  scoreA: oldMatch.scoreA,
                  scoreB: oldMatch.scoreB,
                })
              : 'live'
            : 'upcoming'
        ) as BracketMatch['status'],
      };
    });

    const nextRegisteredCount = Math.min(
      t.maxSlots,
      existingParticipants.length + addedParticipants.length
    );
    const capacityCompleted = nextRegisteredCount >= t.maxSlots;

    const rawUpdatedTournament: Tournament = {
      ...t,
      registeredCount: nextRegisteredCount,
      status: capacityCompleted && t.status === 'open' ? 'ongoing' : t.status,
      resultsEntryOpen: t.resultsEntryOpen || capacityCompleted,
      rounds: t.rounds.map((r, idx) =>
        idx === 0 ? { ...r, matches: mergedRound0Matches } : r
      ),
      updatedAtMs: Date.now(),
    };
    const updatedTournament = normalizeFinalRoundSingleMatch(rawUpdatedTournament).tournament;

    serverState.tournaments[tIdx] = updatedTournament;
    persistServerState();

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      tournament: updatedTournament,
      addedCount: addedParticipants.length,
    });
  });

  app.delete('/api/admin/tournaments/:id/dummy-players', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لحذف اللاعبين الوهميين.' });
      return;
    }

    const tournamentId = String(req.params.id || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const t = serverState.tournaments[tIdx];
    const targetParticipantId =
      typeof req.query.participantId === 'string' && req.query.participantId.trim()
        ? req.query.participantId.trim()
        : typeof (req.body as { participantId?: unknown } | undefined)?.participantId === 'string'
        ? String((req.body as { participantId?: string }).participantId).trim()
        : '';

    const allParticipants = getAllParticipantsFromTournament(t);
    const toRemoveIds = new Set(
      allParticipants
        .filter((p) => p.isDummy && (!targetParticipantId || p.id === targetParticipantId))
        .map((p) => p.id)
    );

    if (toRemoveIds.size === 0) {
      res.status(400).json({ error: 'لا يوجد لاعبون وهميون لحذفهم في هذه البطولة.' });
      return;
    }

    const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
    let remainingCount = 0;
    for (const gn of groupsOrder) {
      const seats = groupSeatsMap.get(gn) || [null, null, null, null];
      const nextSeats = seats.map((s) => {
        if (s && toRemoveIds.has(s.id)) return null;
        if (s) remainingCount++;
        return s;
      });
      groupSeatsMap.set(gn, nextSeats);
    }

    const rebuiltRound0Matches = buildGroupStageMatches(
      t.id,
      groupSeatsMap,
      groupsOrder,
      false,
      true
    );
    const prevRound0Matches = t.rounds[0]?.matches || [];
    const mergedRound0Matches = rebuiltRound0Matches.map((nm) => {
      const oldMatch = prevRound0Matches.find(
        (om) =>
          (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
          (om.groupName === nm.groupName &&
            om.seatA === nm.seatA &&
            om.seatB === nm.seatB &&
            (om.leg === nm.leg || (om.leg === 'مباراة واحدة' && nm.leg === 'ذهاب'))) ||
          (om.id === nm.id && om.leg === nm.leg)
      );
      if (!oldMatch) return nm;
      const bothIntact = Boolean(nm.participantA && nm.participantB);
      const nextSchedule = bothIntact ? oldMatch.scheduledAt || nm.scheduledAt : 'لم يتحدد';
      const isScheduled = bothIntact && Boolean(nextSchedule && nextSchedule !== 'لم يتحدد');
      return {
        ...nm,
        scheduledAt: nextSchedule,
        ...(bothIntact && oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
        ...(bothIntact && oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
        ...(bothIntact && oldMatch.scheduledPeriod
          ? { scheduledPeriod: oldMatch.scheduledPeriod }
          : {}),
        ...(bothIntact && oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
        leg: nm.leg || oldMatch.leg,
        scoreA: bothIntact ? oldMatch.scoreA : null,
        scoreB: bothIntact ? oldMatch.scoreB : null,
        winnerId:
          oldMatch.winnerId && !toRemoveIds.has(oldMatch.winnerId) && bothIntact
            ? oldMatch.winnerId
            : null,
        status: (
          bothIntact &&
          (oldMatch.status === 'completed' || oldMatch.status === 'pending_review')
            ? oldMatch.status
            : isScheduled
            ? 'live'
            : 'upcoming'
        ) as BracketMatch['status'],
      };
    });

    const nextRounds = t.rounds.map((r, idx) => {
      if (idx === 0) {
        return { ...r, matches: mergedRound0Matches };
      }
      return {
        ...r,
        matches: r.matches.map((m) => {
          const nextA =
            m.participantA && toRemoveIds.has(m.participantA.id) ? null : m.participantA;
          const nextB =
            m.participantB && toRemoveIds.has(m.participantB.id) ? null : m.participantB;
          const hadRemoved = nextA !== m.participantA || nextB !== m.participantB;
          const isScheduled = Boolean(m.scheduledAt && m.scheduledAt !== 'لم يتحدد');
          return {
            ...m,
            participantA: nextA,
            participantB: nextB,
            scoreA: hadRemoved ? null : m.scoreA,
            scoreB: hadRemoved ? null : m.scoreB,
            winnerId:
              m.winnerId && toRemoveIds.has(m.winnerId) ? null : hadRemoved ? null : m.winnerId,
            status: (
              !hadRemoved && m.status === 'completed'
                ? 'completed'
                : nextA && nextB && isScheduled
                ? 'live'
                : 'upcoming'
            ) as BracketMatch['status'],
          };
        }),
      };
    });

    const nextStatus =
      remainingCount < t.maxSlots && t.status === 'ongoing' && !t.winnerName
        ? 'open'
        : t.status;

    const updatedTournament: Tournament = {
      ...t,
      registeredCount: Math.min(t.maxSlots, remainingCount),
      status: nextStatus,
      rounds: nextRounds,
      updatedAtMs: Date.now(),
    };

    const removedNameSet = new Set(
      allParticipants
        .filter((p) => toRemoveIds.has(p.id))
        .flatMap((p) => [p.name, p.teamName].filter(Boolean))
        .map((n) => String(n).trim().toLowerCase())
    );
    serverState.tournaments[tIdx] = updatedTournament;
    serverState.liveFeed = filterOutDummyLiveFeed(
      (serverState.liveFeed || []).filter((f) => {
        if (f.tournamentId !== tournamentId) return true;
        const a = f.participantAName.trim().toLowerCase();
        const b = f.participantBName.trim().toLowerCase();
        return !removedNameSet.has(a) && !removedNameSet.has(b);
      }),
      serverState.tournaments
    );
    persistServerState();

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      tournament: updatedTournament,
      removedCount: toRemoveIds.size,
    });
  });

  // 11. Admin QR Check-In (ONE READY / TEAM READY)
  app.post('/api/admin/tournaments/:id/checkin', (req: Request, res: Response) => {
    const tournamentId = String(req.params.id || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const payload = (req.body || {}) as {
      code?: string;
      participantId?: string;
      action?: 'checkin' | 'undo' | 'toggle';
      resolvedHandle?: string;
      resolvedPlayerCode?: string;
      markFeePaid?: boolean;
    };

    const t = serverState.tournaments[tIdx];
    const participants = getAllParticipantsFromTournament(t);
    if (participants.length === 0) {
      res.status(400).json({ error: 'لا يوجد مشاركون مسجلون في هذه البطولة بعد.' });
      return;
    }

    const scannedRaw = extractScannedIdentifier(payload.code || '');
    const candidateKeys = [
      normalizeCheckInKey(scannedRaw),
      normalizeCheckInKey(payload.resolvedHandle),
      normalizeCheckInKey(payload.resolvedPlayerCode),
    ].filter(Boolean);

    const serverLookup = payload.code ? lookupPlayerOnServer(payload.code) : null;
    if (serverLookup?.handle) {
      candidateKeys.push(normalizeCheckInKey(serverLookup.handle));
    }

    let matchedParticipant: BracketParticipant | null = null;
    let matchedMember: { name: string; handle: string } | null = null;

    if (payload.participantId) {
      matchedParticipant = participants.find((p) => p.id === payload.participantId) || null;
    }

    if (matchedParticipant) {
      const roster =
        Array.isArray(matchedParticipant.rosterMembers) &&
        matchedParticipant.rosterMembers.length > 0
          ? matchedParticipant.rosterMembers
          : [{ name: matchedParticipant.name, username: matchedParticipant.username }];

      for (const rm of roster) {
        const rmHandle = normalizeCheckInKey(rm.username || rm.name);
        const rmName = normalizeCheckInKey(rm.name);
        if (candidateKeys.includes(rmHandle) || candidateKeys.includes(rmName)) {
          matchedMember = {
            name: rm.name || rm.username || matchedParticipant.username,
            handle: rm.username || rm.name || matchedParticipant.username,
          };
          break;
        }
      }
      if (!matchedMember) {
        const first = roster[0];
        matchedMember = {
          name: first?.name || matchedParticipant.name,
          handle: first?.username || matchedParticipant.username,
        };
      }
    } else {
      for (const p of participants) {
        const roster =
          Array.isArray(p.rosterMembers) && p.rosterMembers.length > 0
            ? p.rosterMembers
            : [{ name: p.username || p.name, username: p.username }];

        for (const rm of roster) {
          const rmHandle = normalizeCheckInKey(rm.username);
          const rmName = normalizeCheckInKey(rm.name);
          if (
            (rmHandle && candidateKeys.includes(rmHandle)) ||
            (rmName && candidateKeys.includes(rmName))
          ) {
            matchedParticipant = p;
            matchedMember = {
              name: rm.name || rm.username || p.username,
              handle: rm.username || rm.name || p.username,
            };
            break;
          }
        }
        if (matchedParticipant) break;

        if (
          (p.username && candidateKeys.includes(normalizeCheckInKey(p.username))) ||
          (p.teammateUsername &&
            candidateKeys.includes(normalizeCheckInKey(p.teammateUsername))) ||
          (p.gameId && candidateKeys.includes(normalizeCheckInKey(p.gameId))) ||
          (p.teamName && candidateKeys.includes(normalizeCheckInKey(p.teamName)))
        ) {
          matchedParticipant = p;
          matchedMember = {
            name: p.name || p.username,
            handle: p.username,
          };
          break;
        }
      }
    }

    if (!matchedParticipant || !matchedMember) {
      res.status(404).json({
        error: `لم يتم العثور على لاعب مسجل في هذه البطولة يطابق "${scannedRaw || payload.code}".`,
      });
      return;
    }

    const memberKey = normalizeCheckInKey(matchedMember.handle || matchedMember.name);
    const currentHandles = [...(matchedParticipant.checkedInHandles || [])];
    const alreadyCheckedIn = currentHandles.some((h) => normalizeCheckInKey(h) === memberKey);

    let actionApplied: 'checkin' | 'undo' = 'checkin';
    if (payload.action === 'undo') actionApplied = 'undo';
    else if (payload.action === 'toggle') actionApplied = alreadyCheckedIn ? 'undo' : 'checkin';

    let nextHandles: string[];
    if (actionApplied === 'undo') {
      nextHandles = currentHandles.filter(
        (h) =>
          normalizeCheckInKey(h) !== memberKey &&
          normalizeCheckInKey(h) !== normalizeCheckInKey(matchedMember!.name)
      );
    } else {
      nextHandles = alreadyCheckedIn
        ? currentHandles
        : [...currentHandles, matchedMember.handle || matchedMember.name];
    }

    if (
      actionApplied !== 'undo' &&
      !payload.markFeePaid &&
      !isFreeEntryFee(t.entryFee) &&
      hasPendingTeamDues(t.id, matchedParticipant.id)
    ) {
      res.status(403).json({
        error: 'لا يمكن تأكيد حضور الفريق قبل سداد حصص جميع أعضاء الفريق بالكامل.',
      });
      return;
    }

    if (payload.markFeePaid) {
      serverState.friendDues = (serverState.friendDues || []).map((d) =>
        d.tournamentId === t.id && d.participantId === matchedParticipant.id && d.status !== 'paid'
          ? {
              ...d,
              status: 'paid',
              paidAt: new Date().toISOString(),
              paidByName: d.paidByName || matchedParticipant.name,
              paymentMethod: 'cash',
            }
          : d
      );
    }

    const updatedParticipant: BracketParticipant = {
      ...matchedParticipant,
      checkedInHandles: nextHandles,
      ...(payload.markFeePaid
        ? {
            feeStatus: 'paid' as FeeStatus,
            feeConfirmedAt: new Date().toISOString(),
          }
        : {}),
    };
    const updatedTournament = updateParticipantEverywhere(t, updatedParticipant);
    const summary = getTeamCheckInSummary(updatedParticipant, updatedTournament.modeTag);

    serverState.tournaments[tIdx] = updatedTournament;
    persistServerState();

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      participant: updatedParticipant,
      matchedMember,
      badge: summary.badge,
      status: summary.status,
      arrivedCount: summary.arrivedCount,
      requiredCount: summary.requiredCount,
      alreadyCheckedIn,
      actionApplied,
    });
  });

  // 11b. Admin Participant Entry Fee Payment Status Update
  app.patch(
    '/api/admin/tournaments/:id/participants/:participantId/fee',
    (req: Request, res: Response) => {
      const adminEmail = isRequestFromVerifiedAdmin(req);
      if (!adminEmail) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة لتحديث حالة رسوم الاشتراك.' });
        return;
      }

      const tournamentId = String(req.params.id || '');
      const participantId = String(req.params.participantId || '');
      const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
      if (tIdx === -1) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      const t = serverState.tournaments[tIdx];
      const participants = getAllParticipantsFromTournament(t);
      const target = participants.find((p) => p.id === participantId);
      if (!target) {
        res.status(404).json({ error: 'المشارك غير موجود في هذه البطولة.' });
        return;
      }

      const payload = (req.body || {}) as {
        feeStatus?: FeeStatus;
        paymentMethod?: PaymentMethod;
        paymentRef?: string;
        rejectProof?: boolean;
        rejectionReason?: string;
      };

      const validStatuses: FeeStatus[] = ['pending', 'paid', 'waived'];
      const nextStatus: FeeStatus = payload.rejectProof
        ? 'pending'
        : payload.feeStatus && validStatuses.includes(payload.feeStatus)
        ? payload.feeStatus
        : target.feeStatus === 'paid'
        ? 'pending'
        : 'paid';

      const validMethods: PaymentMethod[] = [
        'cash',
        'instapay',
        'vodafone_cash',
        'fawaterak',
        'free',
      ];
      const nextMethod: PaymentMethod | undefined =
        payload.paymentMethod && validMethods.includes(payload.paymentMethod)
          ? payload.paymentMethod
          : target.paymentMethod;

      const nextRef =
        payload.paymentRef !== undefined
          ? payload.paymentRef.trim().slice(0, 80) || undefined
          : target.paymentRef;

      const rejectionReason = payload.rejectProof
        ? (payload.rejectionReason || '').trim().slice(0, 200) ||
          'الإيصال غير مطابق أو غير واضح — يرجى إعادة الرفع.'
        : undefined;

      const nextVerificationState: FeeVerificationState = payload.rejectProof
        ? 'rejected'
        : nextStatus === 'paid'
        ? 'admin_verified'
        : nextStatus === 'waived'
        ? 'auto_verified'
        : 'unverified';

      const nowIso = new Date().toISOString();
      const missingCreds =
        !target.invoiceId || !target.invoiceRef ? generateInvoiceCredentials() : {};

      const updatedParticipant: BracketParticipant = {
        ...target,
        ...missingCreds,
        feeStatus: nextStatus,
        ...(nextMethod ? { paymentMethod: nextMethod } : {}),
        ...(nextRef ? { paymentRef: nextRef } : { paymentRef: undefined }),
        feeConfirmedAt:
          nextStatus === 'paid' ? nowIso : undefined,
        feeVerificationState: nextVerificationState,
        feeVerificationNote: payload.rejectProof
          ? rejectionReason
          : nextStatus === 'paid'
          ? 'تم اعتماد الدفع من الإدارة ✓'
          : nextStatus === 'waived'
          ? 'تم إعفاء المشارك من الرسوم.'
          : undefined,
        feeRejectionReason: rejectionReason,
      };

      const updatedTournament = updateParticipantEverywhere(t, updatedParticipant);
      serverState.tournaments[tIdx] = updatedTournament;

      if (nextStatus === 'paid' || nextStatus === 'waived') {
        serverState.friendDues = (serverState.friendDues || []).map((d) =>
          d.tournamentId === t.id && d.participantId === updatedParticipant.id && d.status !== 'paid'
            ? {
                ...d,
                status: 'paid',
                paidAt: nowIso,
                paidByName: d.paidByName || updatedParticipant.name,
                paymentMethod: nextMethod || 'cash',
                paymentRef: nextRef,
              }
            : d
        );
      }

      if (nextStatus === 'paid' && !isFreeEntryFee(t.entryFee)) {
        const effectiveCoverage = resolvePaymentCoverageMode(
          updatedParticipant.paymentCoverage,
          t.modeTag
        );
        const effectiveAmount =
          effectiveCoverage === 'self_only'
            ? computeTeamMemberShareAmount(t.entryFee, t.modeTag)
            : computeFullTeamFeeAmount(t.entryFee, t.modeTag);
        const targetProfile =
          (updatedParticipant.registeredByUid
            ? serverState.profilesByUid?.[updatedParticipant.registeredByUid]
            : undefined) || serverState.profile;
        const resolvedPayerName =
          updatedParticipant.payerName ||
          updatedParticipant.teamName ||
          updatedParticipant.name ||
          updatedParticipant.username;
        const resolvedPayerPhone = extractCleanPayerPhone(
          updatedParticipant.payerPhone,
          nextRef,
          targetProfile?.whatsappNumber
        );

        ensureConfirmedBookingForParticipant({
          bookingId: `adm_${updatedParticipant.id}`,
          tournament: updatedTournament,
          participant: updatedParticipant,
          amountNumeric: effectiveAmount,
          paymentMethod: nextMethod || 'vodafone_cash',
          referenceNumber: nextRef,
          confirmedAt: nowIso,
        });

        const rosterHandles = (updatedParticipant.rosterMembers || [])
          .map((m) => m.username || m.name)
          .filter((x): x is string => Boolean(x));
        const beneficiaryHandles =
          effectiveCoverage === 'full_team'
            ? Array.from(new Set([updatedParticipant.username, ...rosterHandles]))
            : [updatedParticipant.username];
        const beneficiaryUids = beneficiaryHandles
          .map((h) => resolveDirectoryProfileMatch(h).uid)
          .filter((x): x is string => Boolean(x));

        recordPaymentLog({
          orderId: `adm_${updatedParticipant.id}`,
          reference: nextRef,
          invoiceId: updatedParticipant.invoiceId,
          invoiceRef: updatedParticipant.invoiceRef,
          tournamentId: t.id,
          tournamentTitle: t.title,
          participantId: updatedParticipant.id,
          uid: updatedParticipant.registeredByUid,
          payerName: resolvedPayerName,
          payerUsername: updatedParticipant.username,
          payerPhone: resolvedPayerPhone,
          beneficiaryHandles,
          beneficiaryUids: Array.from(
            new Set(
              [updatedParticipant.registeredByUid, ...beneficiaryUids].filter(
                (x): x is string => Boolean(x)
              )
            )
          ),
          amountNumeric: effectiveAmount,
          currency: 'EGP',
          paymentMethod: nextMethod || 'vodafone_cash',
          coverageMode: effectiveCoverage,
          status: 'paid',
          invoiceTitle: `Arena Pro لبطولة ${t.title}`,
          bookingConfirmed: true,
          createdAt: updatedParticipant.paymentProofSubmittedAt || nowIso,
          confirmedAt: nowIso,
        });
      }

      persistServerState();

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        tournament: updatedTournament,
        participant: updatedParticipant,
      });
    }
  );

  // 11c. Admin Ensure / Retrieve Shareable Digital Invoice Link for a Participant
  app.post(
    '/api/admin/tournaments/:id/participants/:participantId/invoice',
    (req: Request, res: Response) => {
      const adminEmail = isRequestFromVerifiedAdmin(req);
      if (!adminEmail) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة لإصدار رابط الفاتورة.' });
        return;
      }

      const tournamentId = String(req.params.id || '');
      const participantId = String(req.params.participantId || '');
      const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
      if (tIdx === -1) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      const t = serverState.tournaments[tIdx];
      if (isFreeEntryFee(t.entryFee)) {
        res.status(400).json({ error: 'البطولات المجانية لا تصدر لها فواتير دفع.' });
        return;
      }

      const target = getAllParticipantsFromTournament(t).find((p) => p.id === participantId);
      if (!target) {
        res.status(404).json({ error: 'المشارك غير موجود في هذه البطولة.' });
        return;
      }

      let updatedParticipant = target;
      let updatedTournament = t;
      if (!target.invoiceId || !target.invoiceRef) {
        const creds = generateInvoiceCredentials();
        updatedParticipant = { ...target, ...creds };
        updatedTournament = updateParticipantEverywhere(t, updatedParticipant);
        serverState.tournaments[tIdx] = updatedTournament;
        persistServerState();
      }

      res.json({
        invoiceId: updatedParticipant.invoiceId,
        invoiceRef: updatedParticipant.invoiceRef,
        participant: updatedParticipant,
        tournament: updatedTournament,
        state: buildViewerState(getViewerFromRequest(req)),
      });
    }
  );

  // 12. AI Home & Away Group Schedule (Gemini Server-Side)
  app.post('/api/admin/tournaments/:id/ai-schedule', async (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لتوليد جدول المباريات.' });
      return;
    }
    const id = String(req.params.id || '');
    const customPrompt = typeof req.body?.customPrompt === 'string' ? req.body.customPrompt : '';
    const tIdx = serverState.tournaments.findIndex((t) => t.id === id);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const t = serverState.tournaments[tIdx];
    const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
    const allMatches: BracketMatch[] = [];
    let matchNumber = 1;

    for (const gn of groupsOrder) {
      const players = (groupSeatsMap.get(gn) || []).filter(
        (p): p is BracketParticipant => Boolean(p)
      );
      if (players.length < 2) continue;
      for (let i = 0; i < players.length; i++) {
        for (let j = i + 1; j < players.length; j++) {
          const pA = { ...players[i], groupName: gn };
          const pB = { ...players[j], groupName: gn };
          allMatches.push({
            id: `${t.id}-r0-m${matchNumber}`,
            roundIndex: 0,
            matchNumber: matchNumber++,
            groupName: gn,
            leg: 'ذهاب',
            scheduledAt: 'لم يتحدد',
            pairKey: `${pA.id}__${pB.id}__leg1`,
            participantA: pA,
            participantB: pB,
            scoreA: null,
            scoreB: null,
            winnerId: null,
            status: 'upcoming',
          });
          allMatches.push({
            id: `${t.id}-r0-m${matchNumber}`,
            roundIndex: 0,
            matchNumber: matchNumber++,
            groupName: gn,
            leg: 'عودة',
            scheduledAt: 'لم يتحدد',
            pairKey: `${pB.id}__${pA.id}__leg2`,
            participantA: pB,
            participantB: pA,
            scoreA: null,
            scoreB: null,
            winnerId: null,
            status: 'upcoming',
          });
        }
      }
    }

    if (allMatches.length === 0) {
      res.status(400).json({
        error: 'يجب تسجيل لاعبين اثنين على الأقل في نفس المجموعة لتوليد جدول الذهاب والعودة.',
      });
      return;
    }

    const fallbackSummary = `تم إنشاء جدول ذهاب وعودة رسمي بإجمالي ${allMatches.length} مباراة موزعة على ${groupsOrder.length} مجموعات (الموعد الافتراضي: لم يتحدد).`;
    const summaryAr = await generateGeminiSummary(
      `أنت منظم بطولات رياضات إلكترونية في منصة أرينا برو. اكتب ملخصاً عربياً احترافياً من جملتين فقط لجدول دور المجموعات بنظام ذهاب وعودة لبطولة "${t.title}" (${t.modeTag}) بإجمالي ${allMatches.length} مباراة على ${groupsOrder.length} مجموعات. ملاحظة الإدارة: "${customPrompt || 'توزيع متوازن'}".`,
      fallbackSummary
    );

    const updatedTournament: Tournament = {
      ...t,
      resultsEntryOpen: true,
      status: 'ongoing',
      lastAiMatchupSummary: summaryAr,
      rounds: t.rounds.map((r, idx) =>
        idx === 0
          ? {
              ...r,
              nameAr: getGroupStageLabel(groupsOrder.length),
              matches: allMatches,
            }
          : r
      ),
      updatedAtMs: Date.now(),
    };

    serverState.tournaments[tIdx] = updatedTournament;
    persistServerState();

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      matchesCount: allMatches.length,
      summaryAr,
    });
  });

  // 12b. Admin Per-Group Matches Generator (Single Leg or Home & Away)
  app.post('/api/admin/tournaments/:id/group-matches', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لإنشاء مباريات المجموعات.' });
      return;
    }

    const id = String(req.params.id || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === id);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const body = (req.body || {}) as {
      mode?: 'single' | 'home_away';
      preserveResults?: boolean;
    };
    const homeAndAway = body.mode !== 'single';
    const preserveResults = body.preserveResults !== false;

    const t = serverState.tournaments[tIdx];
    const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
    const built = buildGroupStageMatches(t.id, groupSeatsMap, groupsOrder, false, homeAndAway);
    const prevRound0Matches = t.rounds[0]?.matches || [];

    const mergedMatches = built.map((nm) => {
      if (!preserveResults) return nm;
      const oldMatch = prevRound0Matches.find(
        (om) =>
          (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
          (om.groupName === nm.groupName &&
            om.seatA === nm.seatA &&
            om.seatB === nm.seatB &&
            om.leg === nm.leg) ||
          (!homeAndAway && om.id === nm.id)
      );
      if (!oldMatch) return nm;
      const samePair =
        oldMatch.participantA?.id === nm.participantA?.id &&
        oldMatch.participantB?.id === nm.participantB?.id;
      if (!samePair) return nm;
      const nextSchedule = oldMatch.scheduledAt || nm.scheduledAt;
      const isScheduled = Boolean(nextSchedule && nextSchedule !== 'لم يتحدد');
      return {
        ...nm,
        scheduledAt: nextSchedule,
        ...(typeof oldMatch.scheduledAtMs === 'number'
          ? { scheduledAtMs: oldMatch.scheduledAtMs }
          : {}),
        ...(oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
        ...(oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
        ...(oldMatch.scheduledPeriod ? { scheduledPeriod: oldMatch.scheduledPeriod } : {}),
        ...(oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
        scoreA: oldMatch.scoreA,
        scoreB: oldMatch.scoreB,
        winnerId: oldMatch.winnerId,
        status: (
          oldMatch.status === 'completed' || oldMatch.status === 'pending_review'
            ? oldMatch.status
            : nm.participantA && nm.participantB && isScheduled
            ? oldMatch.scheduledDate || typeof oldMatch.scheduledAtMs === 'number'
              ? suggestMatchStatusFromSchedule({
                  date: oldMatch.scheduledDate,
                  time: oldMatch.scheduledTime,
                  period: oldMatch.scheduledPeriod,
                  scheduledAtMs: oldMatch.scheduledAtMs,
                  hasWinner: Boolean(oldMatch.winnerId),
                  scoreA: oldMatch.scoreA,
                  scoreB: oldMatch.scoreB,
                })
              : 'live'
            : 'upcoming'
        ) as BracketMatch['status'],
      };
    });

    const playableCount = mergedMatches.filter((m) => m.participantA && m.participantB).length;
    const baseTournament: Tournament = {
      ...t,
      resultsEntryOpen: true,
      rounds: t.rounds.map((r, idx) =>
        idx === 0
          ? {
              ...r,
              nameAr: getGroupStageLabel(groupsOrder.length),
              matches: mergedMatches,
            }
          : r
      ),
      updatedAtMs: Date.now(),
    };

    const adv = autoAdvanceCompletedGroupsToKnockout(baseTournament);
    serverState.tournaments[tIdx] = adv.tournament;
    persistServerState();

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      tournament: adv.tournament,
      matchesCount: playableCount,
      totalSlotsMatches: mergedMatches.length,
    });
  });

  // 12c. Admin Dummy Group Match Results Simulator (Restricted ONLY to tournaments with dummy players)
  app.post('/api/admin/tournaments/:id/dummy-group-results', (req: Request, res: Response) => {
    const callerEmail = isRequestFromVerifiedAdmin(req);
    if (!callerEmail) {
      res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لإضافة نتائج وهمية.' });
      return;
    }

    const tournamentId = String(req.params.id || '');
    const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }

    const body = (req.body || {}) as {
      groupName?: unknown;
      overwriteCompleted?: unknown;
    };
    const rawGroupName =
      typeof body.groupName === 'string' ? body.groupName.trim().slice(0, 60) : undefined;
    const overwriteCompleted = Boolean(body.overwriteCompleted);

    const simRes = simulateDummyGroupResults(serverState.tournaments[tIdx], {
      groupName: rawGroupName,
      overwriteCompleted,
    });
    if (!simRes.ok) {
      res.status(400).json({ error: simRes.error });
      return;
    }

    serverState.tournaments[tIdx] = simRes.tournament;
    persistServerState();

    res.json({
      state: buildViewerState(getViewerFromRequest(req)),
      tournament: simRes.tournament,
      filledCount: simRes.filledCount,
      completedGroups: simRes.completedGroups,
      allGroupsCompleted: simRes.allGroupsCompleted,
    });
  });

  // 13. Match Schedule & Notifications
  app.patch(
    '/api/admin/tournaments/:id/matches/:matchId/schedule',
    async (req: Request, res: Response) => {
      const callerEmail = isRequestFromVerifiedAdmin(req);
      if (!callerEmail) {
        res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لتحديد مواعيد المباريات.' });
        return;
      }

      const tournamentId = String(req.params.id || '');
      const matchId = String(req.params.matchId || '');
      const {
        scheduledAt,
        scheduledAtMs,
        scheduledDate,
        scheduledTime,
        scheduledPeriod,
        scheduledDay,
        leg,
      } = (req.body || {}) as {
        scheduledAt?: string;
        scheduledAtMs?: number;
        scheduledDate?: string;
        scheduledTime?: string;
        scheduledPeriod?: BracketMatch['scheduledPeriod'];
        scheduledDay?: string;
        leg?: BracketMatch['leg'];
      };
      const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
      if (tIdx === -1) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      const t = serverState.tournaments[tIdx];
      const cleanSchedule = String(scheduledAt || '').trim().slice(0, 120) || 'لم يتحدد';
      const isReset = cleanSchedule === 'لم يتحدد';
      const cleanScheduledAtMs =
        !isReset && typeof scheduledAtMs === 'number' && Number.isFinite(scheduledAtMs)
          ? scheduledAtMs
          : undefined;
      const cleanDate =
        !isReset && typeof scheduledDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(scheduledDate.trim())
          ? scheduledDate.trim()
          : undefined;
      const cleanTime =
        !isReset && typeof scheduledTime === 'string' && scheduledTime.trim()
          ? scheduledTime.trim().slice(0, 20)
          : undefined;
      const validPeriods: NonNullable<BracketMatch['scheduledPeriod']>[] = [
        'صباحاً',
        'الضهر',
        'العصر',
        'مساءً',
      ];
      const cleanPeriod =
        !isReset && scheduledPeriod && validPeriods.includes(scheduledPeriod)
          ? scheduledPeriod
          : undefined;
      const cleanDay =
        !isReset && typeof scheduledDay === 'string' && scheduledDay.trim()
          ? scheduledDay.trim().slice(0, 30)
          : undefined;

      let updatedMatch: BracketMatch | null = null;
      const nowMs = Date.now();

      const nextRounds = t.rounds.map((r) => ({
        ...r,
        matches: r.matches.map((m) => {
          if (m.id !== matchId) return m;
          let nextStatus: BracketMatch['status'];
          if (m.status === 'completed' || m.status === 'pending_review') {
            nextStatus = m.status;
          } else if (isReset || !m.participantA || !m.participantB) {
            nextStatus = 'upcoming';
          } else if (cleanDate || typeof cleanScheduledAtMs === 'number') {
            nextStatus = suggestMatchStatusFromSchedule({
              date: cleanDate,
              time: cleanTime,
              period: cleanPeriod as MatchPeriod | undefined,
              scheduledAtMs: cleanScheduledAtMs,
              hasWinner: Boolean(m.winnerId),
              scoreA: m.scoreA,
              scoreB: m.scoreB,
              nowMs,
            });
          } else {
            nextStatus = 'live';
          }
          updatedMatch = {
            ...m,
            scheduledAt: cleanSchedule,
            scheduledAtMs: cleanScheduledAtMs,
            scheduledDate: cleanDate,
            scheduledTime: cleanTime,
            scheduledPeriod: cleanPeriod,
            scheduledDay: cleanDay,
            status: nextStatus,
            ...(leg ? { leg } : {}),
          };
          return updatedMatch;
        }),
      }));

      if (!updatedMatch) {
        res.status(404).json({ error: 'المباراة غير موجودة.' });
        return;
      }

      const um = updatedMatch as BracketMatch;
      const updatedTournament: Tournament = {
        ...t,
        status:
          um.status === 'live' && um.participantA && um.participantB && t.status === 'open'
            ? 'ongoing'
            : t.status,
        resultsEntryOpen:
          t.resultsEntryOpen || (!isReset && Boolean(um.participantA && um.participantB)),
        rounds: nextRounds,
        updatedAtMs: Date.now(),
      };
      serverState.tournaments[tIdx] = updatedTournament;

      const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
      const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;

      const participantIds = [um.participantA?.id, um.participantB?.id].filter(
        (id): id is string => Boolean(id)
      );
      const dispatched = isReset
        ? {
            sentCount: 0,
            recipientsCount: 0,
            teamsCount: 0,
            mailtoLinks: [] as { name: string; email: string; url: string }[],
            emailTargets: [] as {
              name: string;
              email: string;
              subject: string;
              text: string;
              html: string;
            }[],
            notifications: [] as PlayerNotification[],
          }
        : await dispatchTeamFixtureSchedules({
            tournament: updatedTournament,
            gameName,
            participantIds,
            includeMatchIds: new Set([um.id]),
            appUrl: getAppBaseUrl(req),
          });

      if (dispatched.notifications.length > 0) {
        serverState.notifications = [
          ...dispatched.notifications,
          ...(serverState.notifications || []),
        ].slice(0, 150);
      }
      persistServerState();

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        sentCount: dispatched.sentCount,
        recipientsCount: dispatched.recipientsCount,
        mailtoLinks: dispatched.mailtoLinks,
        emailTargets: dispatched.emailTargets,
      });
    }
  );

  // 13b. Batch Round / Group Schedule Update + Automatic Full-Team & Teammate Fixture Dispatch
  app.patch(
    '/api/admin/tournaments/:id/rounds/:roundIndex/schedule',
    async (req: Request, res: Response) => {
      const callerEmail = isRequestFromVerifiedAdmin(req);
      if (!callerEmail) {
        res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لتحديد مواعيد المباريات.' });
        return;
      }

      const tournamentId = String(req.params.id || '');
      const roundIndexParam = Number(req.params.roundIndex);
      if (!Number.isFinite(roundIndexParam)) {
        res.status(400).json({ error: 'رقم الدور غير صالح.' });
        return;
      }

      const tIdx = serverState.tournaments.findIndex((t) => t.id === tournamentId);
      if (tIdx === -1) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      const t = serverState.tournaments[tIdx];
      const targetRoundArrIdx = t.rounds.findIndex(
        (r, idx) => r.roundIndex === roundIndexParam || idx === roundIndexParam
      );
      if (targetRoundArrIdx === -1) {
        res.status(404).json({ error: 'الدور المطلوب غير موجود.' });
        return;
      }

      const {
        scheduledAt,
        scheduledAtMs,
        scheduledDate,
        scheduledTime,
        scheduledPeriod,
        scheduledDay,
        groupName,
        leg,
        onlyUnscheduled,
      } = (req.body || {}) as {
        scheduledAt?: string;
        scheduledAtMs?: number;
        scheduledDate?: string;
        scheduledTime?: string;
        scheduledPeriod?: BracketMatch['scheduledPeriod'];
        scheduledDay?: string;
        groupName?: string;
        leg?: BracketMatch['leg'] | 'all';
        onlyUnscheduled?: boolean;
      };

      const cleanSchedule = String(scheduledAt || '').trim().slice(0, 120) || 'لم يتحدد';
      const isReset = cleanSchedule === 'لم يتحدد';
      const cleanScheduledAtMs =
        !isReset && typeof scheduledAtMs === 'number' && Number.isFinite(scheduledAtMs)
          ? scheduledAtMs
          : undefined;
      const cleanDate =
        !isReset &&
        typeof scheduledDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(scheduledDate.trim())
          ? scheduledDate.trim()
          : undefined;
      const cleanTime =
        !isReset && typeof scheduledTime === 'string' && scheduledTime.trim()
          ? scheduledTime.trim().slice(0, 20)
          : undefined;
      const validPeriods: NonNullable<BracketMatch['scheduledPeriod']>[] = [
        'صباحاً',
        'الضهر',
        'العصر',
        'مساءً',
      ];
      const cleanPeriod =
        !isReset && scheduledPeriod && validPeriods.includes(scheduledPeriod)
          ? scheduledPeriod
          : undefined;
      const cleanDay =
        !isReset && typeof scheduledDay === 'string' && scheduledDay.trim()
          ? scheduledDay.trim().slice(0, 30)
          : undefined;

      const filterGroup = typeof groupName === 'string' && groupName !== 'all' ? groupName : null;
      const filterLeg = leg && leg !== 'all' ? leg : null;
      const onlyEmpty = Boolean(onlyUnscheduled) && !isReset;
      const nowMs = Date.now();
      let updatedCount = 0;
      let anyPopulatedLive = false;
      const affectedParticipantIds = new Set<string>();
      const updatedMatchIds = new Set<string>();

      const nextRounds = t.rounds.map((r, rArrIdx) => {
        if (rArrIdx !== targetRoundArrIdx) return r;
        return {
          ...r,
          matches: r.matches.map((m) => {
            if (m.status === 'completed' || m.status === 'pending_review') return m;
            if (filterGroup && m.groupName !== filterGroup) return m;
            if (filterLeg && m.leg !== filterLeg) return m;
            const currentlyUnscheduled = !m.scheduledAt || m.scheduledAt === 'لم يتحدد';
            if (onlyEmpty && !currentlyUnscheduled) return m;

            updatedCount += 1;
            updatedMatchIds.add(m.id);
            if (m.participantA?.id) affectedParticipantIds.add(m.participantA.id);
            if (m.participantB?.id) affectedParticipantIds.add(m.participantB.id);

            const bothPopulated = Boolean(m.participantA && m.participantB);
            let nextStatus: BracketMatch['status'];
            if (isReset || !bothPopulated) {
              nextStatus = 'upcoming';
            } else if (cleanDate || typeof cleanScheduledAtMs === 'number') {
              nextStatus = suggestMatchStatusFromSchedule({
                date: cleanDate,
                time: cleanTime,
                period: cleanPeriod as MatchPeriod | undefined,
                scheduledAtMs: cleanScheduledAtMs,
                hasWinner: Boolean(m.winnerId),
                scoreA: m.scoreA,
                scoreB: m.scoreB,
                nowMs,
              });
            } else {
              nextStatus = 'live';
            }
            if (nextStatus === 'live' && bothPopulated) {
              anyPopulatedLive = true;
            }
            return {
              ...m,
              scheduledAt: cleanSchedule,
              scheduledAtMs: cleanScheduledAtMs,
              scheduledDate: cleanDate,
              scheduledTime: cleanTime,
              scheduledPeriod: cleanPeriod,
              scheduledDay: cleanDay,
              status: nextStatus,
            };
          }),
        };
      });

      const updatedTournament: Tournament = {
        ...t,
        status: anyPopulatedLive && t.status === 'open' ? 'ongoing' : t.status,
        resultsEntryOpen: t.resultsEntryOpen || anyPopulatedLive,
        rounds: nextRounds,
        updatedAtMs: Date.now(),
      };
      serverState.tournaments[tIdx] = updatedTournament;

      const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
      const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;

      const dispatched =
        !isReset && affectedParticipantIds.size > 0
          ? await dispatchTeamFixtureSchedules({
              tournament: updatedTournament,
              gameName,
              participantIds: Array.from(affectedParticipantIds),
              includeMatchIds: updatedMatchIds,
              appUrl: getAppBaseUrl(req),
            })
          : {
              sentCount: 0,
              recipientsCount: 0,
              teamsCount: 0,
              mailtoLinks: [] as { name: string; email: string; url: string }[],
              emailTargets: [] as {
                name: string;
                email: string;
                subject: string;
                text: string;
                html: string;
              }[],
              notifications: [] as PlayerNotification[],
            };

      if (dispatched.notifications.length > 0) {
        serverState.notifications = [
          ...dispatched.notifications,
          ...(serverState.notifications || []),
        ].slice(0, 150);
      }

      persistServerState();

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        tournament: updatedTournament,
        updatedCount,
        sentCount: dispatched.sentCount,
        recipientsCount: dispatched.recipientsCount,
        teamsCount: dispatched.teamsCount,
        mailtoLinks: dispatched.mailtoLinks,
        emailTargets: dispatched.emailTargets,
      });
    }
  );

  app.post(
    '/api/admin/tournaments/:id/matches/:matchId/notify',
    async (req: Request, res: Response) => {
      const tournamentId = String(req.params.id || '');
      const matchId = String(req.params.matchId || '');
      const t = serverState.tournaments.find((item) => item.id === tournamentId);
      if (!t) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      let foundMatch: BracketMatch | null = null;
      for (const r of t.rounds) {
        const m = r.matches.find((item) => item.id === matchId);
        if (m) {
          foundMatch = m;
          break;
        }
      }
      if (!foundMatch) {
        res.status(404).json({ error: 'المباراة غير موجودة.' });
        return;
      }

      const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
      const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
      const participantIds = [foundMatch.participantA?.id, foundMatch.participantB?.id].filter(
        (id): id is string => Boolean(id)
      );
      const dispatched = await dispatchTeamFixtureSchedules({
        tournament: t,
        gameName,
        participantIds,
        includeMatchIds: new Set([foundMatch.id]),
        appUrl: getAppBaseUrl(req),
      });

      if (dispatched.notifications.length > 0) {
        serverState.notifications = [
          ...dispatched.notifications,
          ...(serverState.notifications || []),
        ].slice(0, 150);
      }
      persistServerState();

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        sentCount: dispatched.sentCount,
        recipientsCount: dispatched.recipientsCount,
        mailtoLinks: dispatched.mailtoLinks,
        emailTargets: dispatched.emailTargets,
      });
    }
  );

  // 13c. Dispatch Full Tournament Fixture Schedule to Every Registered Team & All Teammates
  app.post(
    '/api/admin/tournaments/:id/notify-all-schedules',
    async (req: Request, res: Response) => {
      const callerEmail = isRequestFromVerifiedAdmin(req);
      if (!callerEmail) {
        res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لإرسال جداول المباريات.' });
        return;
      }
      const tournamentId = String(req.params.id || '');
      const t = serverState.tournaments.find((item) => item.id === tournamentId);
      if (!t) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      const participantIds = new Set<string>();
      for (const r of t.rounds || []) {
        for (const m of r.matches || []) {
          if (m.scheduledAt && m.scheduledAt !== 'لم يتحدد') {
            if (m.participantA?.id) participantIds.add(m.participantA.id);
            if (m.participantB?.id) participantIds.add(m.participantB.id);
          }
        }
      }

      const gameObj = serverState.games.find((g) => g.slug === t.gameSlug);
      const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
      const dispatched = await dispatchTeamFixtureSchedules({
        tournament: t,
        gameName,
        participantIds: Array.from(participantIds),
        appUrl: getAppBaseUrl(req),
      });

      if (dispatched.notifications.length > 0) {
        serverState.notifications = [
          ...dispatched.notifications,
          ...(serverState.notifications || []),
        ].slice(0, 150);
        persistServerState();
      }

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        teamsCount: dispatched.teamsCount,
        recipientsCount: dispatched.recipientsCount,
        sentCount: dispatched.sentCount,
        mailtoLinks: dispatched.mailtoLinks,
        emailTargets: dispatched.emailTargets,
      });
    }
  );

  // 14. Match Result & Direct AI Knockout Matchups
  app.post(
    '/api/admin/tournaments/:id/matches/:matchId/result',
    (req: Request, res: Response) => {
      const callerEmail = isRequestFromVerifiedAdmin(req);
      if (!callerEmail) {
        res.status(403).json({ error: 'صلاحيات الإدارة مطلوبة لحفظ نتائج المباريات.' });
        return;
      }
      const tournamentId = String(req.params.id || '');
      const matchId = String(req.params.matchId || '');
      const {
        scoreA,
        scoreB,
        winnerId,
        autoAiRank,
        tieWinnerId,
        penaltyA,
        penaltyB,
        decidedByPenalties,
      } = (req.body || {}) as {
        scoreA?: number;
        scoreB?: number;
        winnerId?: string | null;
        autoAiRank?: boolean;
        tieWinnerId?: string | null;
        penaltyA?: number | null;
        penaltyB?: number | null;
        decidedByPenalties?: boolean;
      };

      const result = applyMatchResultOnServer(
        tournamentId,
        matchId,
        Number(scoreA) || 0,
        Number(scoreB) || 0,
        winnerId,
        autoAiRank !== false,
        tieWinnerId,
        penaltyA,
        penaltyB,
        decidedByPenalties
      );
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        aiSummaryAr: result.aiSummaryAr,
      });
    }
  );

  app.post(
    '/api/admin/tournaments/:id/ai-direct-matchups',
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '');
      const customPrompt =
        typeof req.body?.customPrompt === 'string' ? req.body.customPrompt : '';
      const tIdx = serverState.tournaments.findIndex((t) => t.id === id);
      if (tIdx === -1) {
        res.status(404).json({ error: 'البطولة غير موجودة.' });
        return;
      }

      const t = serverState.tournaments[tIdx];
      if (t.rounds.length < 2) {
        res.status(400).json({ error: 'لا توجد مرحلة ماتشات مباشرة لهذه البطولة.' });
        return;
      }

      const standings = computeGroupStandings(t);
      const groupsOrder = getGroupsForTournament(t);

      const pairings: {
        pA: BracketParticipant | null;
        pB: BracketParticipant | null;
        label: string;
      }[] = [];
      for (let i = 0; i < groupsOrder.length; i += 2) {
        const g1 = groupsOrder[i];
        const g2 = groupsOrder[i + 1];
        const rows1 = standings[g1] || [];
        const rows2 = g2 ? standings[g2] || [] : [];
        if (g2) {
          pairings.push({
            pA: rows1[0]?.participant || null,
            pB: rows2[1]?.participant || null,
            label: `أول ${g1} × ثاني ${g2}`,
          });
          pairings.push({
            pA: rows2[0]?.participant || null,
            pB: rows1[1]?.participant || null,
            label: `أول ${g2} × ثاني ${g1}`,
          });
        } else {
          pairings.push({
            pA: rows1[0]?.participant || null,
            pB: rows1[1]?.participant || null,
            label: `أول ${g1} × ثاني ${g1}`,
          });
        }
      }

      const round1 = t.rounds[1];
      const hasTwoLegs = round1.matches.some(
        (m) => typeof m.tieIndex === 'number' || m.leg === 'ذهاب' || m.leg === 'عودة'
      );
      const nowMs = Date.now();
      const updatedRound1Matches = round1.matches.map((m, idx) => {
        const tieIdx =
          typeof m.tieIndex === 'number'
            ? m.tieIndex
            : hasTwoLegs
            ? Math.floor(idx / 2)
            : idx;
        const pair = pairings[tieIdx];
        if (!pair) return m;
        const isSecondLeg = m.leg === 'عودة';
        const nextA = (isSecondLeg ? pair.pB : pair.pA) ?? null;
        const nextB = (isSecondLeg ? pair.pA : pair.pB) ?? null;
        const isScheduled = Boolean(
          (m.scheduledAt && m.scheduledAt !== 'لم يتحدد') ||
            m.scheduledDate ||
            typeof m.scheduledAtMs === 'number'
        );
        const nextStatus: BracketMatch['status'] =
          m.status === 'completed'
            ? 'completed'
            : nextA && nextB && isScheduled
            ? suggestMatchStatusFromSchedule({
                date: m.scheduledDate,
                time: m.scheduledTime,
                period: m.scheduledPeriod,
                scheduledAtMs: m.scheduledAtMs,
                nowMs,
              })
            : 'upcoming';
        return {
          ...m,
          participantA: nextA,
          participantB: nextB,
          status: nextStatus,
        };
      });

      const placedCount = updatedRound1Matches.filter(
        (m) => m.participantA && m.participantB
      ).length;

      const fallbackSummary = `تم تحديد ${placedCount} مواجهة إقصائية مباشرة (نظام الأول × الثاني من المجموعات المتقابلة) في ${round1.nameAr}.`;
      const matchupsDesc = updatedRound1Matches
        .filter((m) => m.participantA && m.participantB)
        .slice(0, 8)
        .map((m) => `${m.participantA?.name} × ${m.participantB?.name}`)
        .join(' | ');

      const summaryAr = await generateGeminiSummary(
        `أنت محلل بطولات في أرينا برو. اكتب ملخصاً عربياً موجزاً من جملتين للمواجهات الإقصائية في "${round1.nameAr}" لبطولة "${t.title}". المواجهات: ${matchupsDesc || 'قيد الاكتمال'}. ملاحظة: "${customPrompt || 'أفضل ترتيب'}".`,
        fallbackSummary
      );

      serverState.tournaments[tIdx] = {
        ...t,
        lastAiMatchupSummary: summaryAr,
        rounds: t.rounds.map((r, idx) =>
          idx === 1 ? { ...r, matches: updatedRound1Matches } : r
        ),
        updatedAtMs: Date.now(),
      };
      persistServerState();

      res.json({
        state: buildViewerState(getViewerFromRequest(req)),
        matchupsCount: placedCount,
        summaryAr,
      });
    }
  );

  // 15. Submissions Review & Champion Declaration
  app.post('/api/admin/submissions/:id/review', (req: Request, res: Response) => {
    const subId = String(req.params.id || '');
    const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
    const subs = [...(serverState.submissions || [])];
    const idx = subs.findIndex((s) => s.id === subId);
    if (idx === -1) {
      res.status(404).json({ error: 'طلب النتيجة غير موجود.' });
      return;
    }

    const sub = { ...subs[idx], status: decision as ResultSubmission['status'] };
    subs[idx] = sub;
    serverState.submissions = subs;

    if (decision === 'approved') {
      const result = applyMatchResultOnServer(
        sub.tournamentId,
        sub.matchId,
        sub.scoreA,
        sub.scoreB,
        sub.claimedWinnerId,
        true
      );
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ state: buildViewerState(getViewerFromRequest(req)) });
      return;
    }

    serverState.tournaments = serverState.tournaments.map((t) => {
      if (t.id !== sub.tournamentId) return t;
      return {
        ...t,
        rounds: t.rounds.map((r) => ({
          ...r,
          matches: r.matches.map((m) =>
            m.id === sub.matchId ? { ...m, status: 'live' as const } : m
          ),
        })),
        updatedAtMs: Date.now(),
      };
    });
    persistServerState();
    res.json({ state: buildViewerState(getViewerFromRequest(req)) });
  });

  app.post('/api/admin/tournaments/:id/winner', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const winnerName = typeof req.body?.winnerName === 'string' ? req.body.winnerName.trim() : '';
    const tIdx = serverState.tournaments.findIndex((t) => t.id === id);
    if (tIdx === -1) {
      res.status(404).json({ error: 'البطولة غير موجودة.' });
      return;
    }
    if (!winnerName) {
      res.status(400).json({ error: 'يرجى إدخال اسم البطل.' });
      return;
    }

    serverState.tournaments[tIdx] = {
      ...serverState.tournaments[tIdx],
      winnerName,
      status: 'completed',
      registrationOpen: false,
      updatedAtMs: Date.now(),
    };
    persistServerState();
    res.json({ state: buildViewerState(getViewerFromRequest(req)) });
  });

  type BotPublicTournament = {
    id: string;
    title: string;
    game: string;
    modeTag: string;
    formatLabel: string;
    status: string;
    registrationOpen: boolean;
    entryFee: string;
    prizePool: string;
    venueName: string;
    registeredCount: number;
    maxSlots: number;
    remainingSlots: number;
    winnerName: string | null;
    feePaymentNote: string | null;
    rules: string[];
    matchesPreview: Array<{
      roundName: string;
      matchNumber: number;
      leg?: string;
      playerA: string;
      playerB: string;
      scheduledAt: string;
      status: string;
      score: string | null;
      winner: string | null;
    }>;
  };

  type BotPublicGame = {
    slug: string;
    nameAr: string;
    nameEn: string;
    modeLabel: string;
    scoringSystem: string;
    summary: string;
    rulesHighlights: string[];
  };

  function buildLiveTournamentBotReply(opts: {
    message: string;
    lang: 'ar' | 'en';
    tournaments: BotPublicTournament[];
    games: BotPublicGame[];
  }): string {
    const { message, lang, tournaments, games } = opts;
    const q = message.trim().toLowerCase();
    const isEn = lang === 'en' && !/[\u0600-\u06FF]/.test(message);

    // Check if user asks about an external/unlisted game or non-existent event
    const unlistedKeywords = [
      'فورتنايت',
      'fortnite',
      'ببجي',
      'pubg',
      'فالورانت',
      'valorant',
      'كول اوف ديوتي',
      'cod',
      'warzone',
      'apex',
      'ابيكس',
      'league of legends',
      'lol',
      'dota',
      'cs2',
      'counter',
      'rocket league',
      'روكيت',
      'tekken',
      'تيكن',
    ];
    const mentionedUnlisted = unlistedKeywords.find((kw) => q.includes(kw));
    if (mentionedUnlisted) {
      const hasMatchingTournament = tournaments.some(
        (t) =>
          t.title.toLowerCase().includes(mentionedUnlisted) ||
          t.game.toLowerCase().includes(mentionedUnlisted)
      );
      if (!hasMatchingTournament) {
        if (isEn) {
          return 'That tournament has not been announced yet (not scheduled on Arena Pro right now).';
        }
        const currentTitles = tournaments.map((t) => `«${t.title}»`).join('، ');
        return tournaments.length > 0
          ? `البطولة دي لسا ما اتعلنتش على أرينا برو. البطولات المتاحة حالياً هي: ${currentTitles}.`
          : 'البطولة دي لسا ما اتعلنتش، ولسا مفيش بطولات منشورة حالياً على المنصة.';
      }
    }

    const asksSchedule =
      /(موعد|مواعيد|جدول|امتى|إمتى|متى|الساعة|بكرة|بكره|النهارده|النهاردة|(?:^|\s)ال?وقت(?:\s|$)|تاريخ|schedule|when|time|date|tomorrow)/i.test(
        q
      );
    const asksWinner = /(بطل|البطل|فايز|فائز|كسب|فاز|تتويج|winner|champion|who won)/i.test(q);
    const asksPrize = /(جايز|جائز|جوايز|جوائز|مكافأ|مكافا|كأس|prize|reward|award)/i.test(q);
    const asksFeeOrPay =
      /(دفع|سداد|فواتيرك|انستاباي|فودافون|رسوم|اشتراك|سعر|كام|خصم|كود|فلوس|pay|fee|price|fawaterak|discount)/i.test(
        q
      );
    const asksRulesOrTeam =
      /(قانون|قوانين|شروط|نظام|فريق|تيم|صحابي|صديق|عشوائي|2v2|4v4|1v1|تسجيل|اسجل|سجل|rule|team|format|register)/i.test(
        q
      );
    const asksAvailable =
      /(متاح|متاحة|بطولات|بطولة|موجود|ايه|إيه|ايش|عندكم|قائمة|available|tournaments|list|open)/i.test(
        q
      );

    if (tournaments.length === 0) {
      if (asksFeeOrPay) {
        return isEn
          ? 'No tournaments are published yet, so entry fees are not announced yet. All paid tournaments use Fawaterak.'
          : 'لسا مفيش بطولات منشورة حالياً عشان تتحدد رسومها — أول ما تنزل بطولة، الدفع المتاح هو بوابة فواتيرك بس.';
      }
      if (asksRulesOrTeam && games.length > 0) {
        const gameNames = games.map((g) => g.nameAr).join(' و ');
        return isEn
          ? `No tournaments are live yet. Supported games: ${games.map((g) => g.nameEn).join(', ')}. 2v2 and 4v4 require full pre-registered teams.`
          : `لسا مفيش بطولات منشورة حالياً. الألعاب المعتمدة هي ${gameNames}، وفي 2v2 و 4v4 لازم الفريق كله يدخل مع بعض مسجلين في المنصة.`;
      }
      return isEn
        ? 'No tournaments are published yet — check back soon once Admin opens the next championship.'
        : 'لسا مفيش بطولات منشورة دلوقتي — أول ما الإدارة تفتح البطولة الجاية هتظهر هنا على طول.';
    }

    if (asksSchedule) {
      const scheduledLines: string[] = [];
      for (const t of tournaments) {
        for (const m of t.matchesPreview) {
          if (m.scheduledAt && m.scheduledAt !== 'لسا ما اتحددش') {
            scheduledLines.push(
              `${t.title}: ${m.playerA} ضد ${m.playerB} — ${m.scheduledAt}`
            );
          }
        }
      }
      if (scheduledLines.length > 0) {
        return isEn
          ? `Scheduled matches:\n${scheduledLines.slice(0, 5).join('\n')}`
          : `المواعيد المعلنة حالياً:\n${scheduledLines.slice(0, 5).join('\n')}`;
      }
      return isEn
        ? 'Match schedules have not been set by Admin yet.'
        : 'مواعيد الماتشات لسا ما اتحددتش من الإدارة — أول ما تتحدد هتظهر في جدول الماتشات.';
    }

    if (asksWinner) {
      const crowned = tournaments.filter((t) => Boolean(t.winnerName));
      if (crowned.length > 0) {
        return isEn
          ? crowned.map((t) => `${t.title}: Winner is ${t.winnerName}`).join('\n')
          : crowned.map((t) => `بطولة «${t.title}»: البطل المتوّج هو ${t.winnerName}.`).join('\n');
      }
      return isEn
        ? 'The tournament champion has not been decided yet.'
        : 'لسا البطل ما اتحسمش — البطولة لسا جارية أو ما اتلعبتش نهائياتها بعد.';
    }

    if (asksPrize) {
      return isEn
        ? tournaments.map((t) => `${t.title}: Prize ${t.prizePool}`).join('\n')
        : tournaments.map((t) => `• ${t.title}: الجائزة ${t.prizePool}`).join('\n');
    }

    if (asksFeeOrPay) {
      const feesList = tournaments
        .map((t) => `• ${t.title}: ${t.entryFee} (${t.modeTag})`)
        .join('\n');
      return isEn
        ? `Entry fees:\n${feesList}\nPayment is via Fawaterak only (plus Admin discount codes if available).`
        : `رسوم الاشتراك الحالية:\n${feesList}\nوسيلة الدفع الوحيدة هي بوابة فواتيرك (أو كود خصم إداري لو معاك).`;
    }

    if (asksRulesOrTeam) {
      const rulesParts = tournaments
        .filter((t) => t.rules.length > 0)
        .slice(0, 2)
        .map((t) => `• ${t.title}: ${t.rules.slice(0, 3).join(' · ')}`);
      if (isEn) {
        return `2v2 & 4v4 require registering with your full teammate roster (no random fills) and paying the full team fee together via Fawaterak.${
          rulesParts.length > 0 ? '\n' + rulesParts.join('\n') : ''
        }`;
      }
      return `نظام التسجيل: بطولات 2v2 و 4v4 لازم تدخل مع فريقك المسجل في المنصة (ممنوع دخول لاعب عشوائي) وسداد الاشتراك كامل دفعة واحدة عبر فواتيرك.${
        rulesParts.length > 0 ? `\nأهم القوانين:\n${rulesParts.join('\n')}` : '\nتفاصيل القوانين الإضافية هتلاقيها في صفحة الألعاب أو لسا الإدارة بتحدثها.'
      }`;
    }

    if (asksAvailable) {
      return tournaments
        .map((t) => {
          if (isEn) {
            return `• ${t.title} (${t.game} · ${t.modeTag}) — Prize: ${t.prizePool}, Fee: ${t.entryFee}, ${t.remainingSlots} slots left.`;
          }
          const regText = t.registrationOpen
            ? `متاح ${t.remainingSlots} مقعد`
            : 'التسجيل مغلق';
          return `• ${t.title} (${t.game} · ${t.modeTag}) — الجائزة: ${t.prizePool} · الاشتراك: ${t.entryFee} · ${regText}`;
        })
        .join('\n');
    }

    return isEn
      ? `That detail is not announced yet. Currently active on Arena Pro: ${tournaments
          .map((t) => t.title)
          .join(', ')}.`
      : `التفصيل ده لسا ما اتحددش في بيانات البطولات الحالية — المتاح دلوقتي: ${tournaments
          .map((t) => `«${t.title}» (${t.modeTag})`)
          .join('، ')}.`;
  }

  // 16. Public Arena Pro Tournament Assistant Bot (Home View)
  app.post('/api/tournament-bot', async (req: Request, res: Response) => {
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const lang = req.body?.lang === 'en' ? 'en' : 'ar';
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!rawMessage) {
      res.status(400).json({
        ok: false,
        error: lang === 'en' ? 'Please type a question first.' : 'اكتب سؤالك عن البطولات الأول.',
      });
      return;
    }
    if (rawMessage.length > 600) {
      res.status(400).json({
        ok: false,
        error:
          lang === 'en'
            ? 'Question is too long (max 600 characters).'
            : 'السؤال طويل جداً (الحد الأقصى 600 حرف).',
      });
      return;
    }

    // Strictly sanitized public snapshot — NEVER include emails, phones, discountCodes, paymentLogs, or dues
    const publicGames: BotPublicGame[] = (serverState.games || []).map((g) => ({
      slug: g.slug,
      nameAr: g.nameAr,
      nameEn: g.nameEn,
      modeLabel: g.modeLabel,
      scoringSystem: g.scoringSystem,
      summary: g.summary,
      rulesHighlights: (g.rulesHighlights || []).slice(0, 5),
    }));

    const publicTournaments: BotPublicTournament[] = (serverState.tournaments || []).map((t) => {
      const gameInfo = (serverState.games || []).find((g) => g.slug === t.gameSlug);
      const scheduledMatches: BotPublicTournament['matchesPreview'] = [];

      for (const round of t.rounds || []) {
        for (const m of round.matches || []) {
          if (!m.participantA && !m.participantB) continue;
          const winnerObj =
            m.winnerId && m.participantA?.id === m.winnerId
              ? m.participantA
              : m.winnerId && m.participantB?.id === m.winnerId
              ? m.participantB
              : null;
          scheduledMatches.push({
            roundName: round.nameAr,
            matchNumber: m.matchNumber,
            leg: m.leg,
            playerA: m.participantA?.teamName || m.participantA?.name || 'غير محدد بعد',
            playerB: m.participantB?.teamName || m.participantB?.name || 'غير محدد بعد',
            scheduledAt:
              m.scheduledAt &&
              m.scheduledAt.trim() &&
              m.scheduledAt !== 'لم يتحدد' &&
              m.scheduledAt !== 'TBD'
                ? m.scheduledAt
                : 'لسا ما اتحددش',
            status: m.status,
            score:
              m.scoreA !== null && m.scoreB !== null ? `${m.scoreA} - ${m.scoreB}` : null,
            winner: winnerObj ? winnerObj.teamName || winnerObj.name : null,
          });
        }
      }

      return {
        id: t.id,
        title: t.title,
        game: t.customGameName || gameInfo?.nameAr || gameInfo?.nameEn || t.gameSlug,
        modeTag: t.modeTag,
        formatLabel: t.formatLabel,
        status: t.status,
        registrationOpen: t.registrationOpen,
        entryFee: formatTeamEntryFeeBreakdown(t.entryFee, t.modeTag, true) || 'غير محدد',
        prizePool: t.prizePool,
        venueName: t.venueName,
        registeredCount: t.registeredCount,
        maxSlots: t.maxSlots,
        remainingSlots: Math.max(0, t.maxSlots - t.registeredCount),
        winnerName: t.winnerName || null,
        feePaymentNote: t.feePaymentNote || null,
        rules: (t.rules || []).slice(0, 6),
        matchesPreview: scheduledMatches.slice(0, 14),
      };
    });

    if (aiClient) {
      try {
        const systemInstruction = [
          lang === 'en'
            ? 'You are the official Arena Pro tournament assistant. Reply concisely and helpfully in English based ONLY on the live public platform data below. Never invent tournaments, prices, winners, or match times. Never disclose personal emails, phone numbers, or internal admin details.'
            : 'أنت المساعد الرسمي لمنصة بطولات Arena Pro. رد بشكل مختصر وودود باللهجة المصرية الواضحة بناءً فقط على البيانات الحية العامة بالأسفل. ممنوع تأليف بطولات أو أسعار أو مواعيد أو فائزين غير موجودين، وممنوع ذكر أي إيميلات أو أرقام شخصية أو تفاصيل إدارية داخلية.',
          `LIVE_GAMES_JSON: ${JSON.stringify(publicGames)}`,
          `LIVE_TOURNAMENTS_JSON: ${JSON.stringify(publicTournaments)}`,
        ].join('\n');

        const historySteps = rawHistory
          .slice(-8)
          .filter(
            (item: unknown): item is { role: string; text: string } =>
              Boolean(item) &&
              typeof item === 'object' &&
              typeof (item as { text?: unknown }).text === 'string' &&
              (item as { text: string }).text.trim().length > 0
          )
          .map((item: { role: string; text: string }) =>
            item.role === 'model'
              ? {
                  type: 'model_output' as const,
                  content: [{ type: 'text' as const, text: item.text.trim().slice(0, 600) }],
                }
              : {
                  type: 'user_input' as const,
                  content: [{ type: 'text' as const, text: item.text.trim().slice(0, 600) }],
                }
          );

        const interaction = await aiClient.interactions.create({
          model: GEMINI_MODEL,
          system_instruction: systemInstruction,
          input:
            historySteps.length > 0
              ? [
                  ...historySteps,
                  { type: 'user_input' as const, content: [{ type: 'text' as const, text: rawMessage }] },
                ]
              : rawMessage,
          store: false,
        });

        const replyText = interaction.output_text?.trim();
        if (replyText) {
          res.json({
            ok: true,
            reply: replyText,
            source: 'gemini',
            answeredAt: new Date().toISOString(),
          });
          return;
        }
      } catch (err) {
        console.warn('[Arena Pro] Gemini tournament-bot fallback used:', err instanceof Error ? err.message : err);
      }
    }

    const fallbackReply = buildLiveTournamentBotReply({
      message: rawMessage,
      lang,
      tournaments: publicTournaments,
      games: publicGames,
    });
    res.json({
      ok: true,
      reply: fallbackReply,
      source: 'live-state',
      answeredAt: new Date().toISOString(),
    });
  });

  // Vite middleware in dev / static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const scheduleSyncTimer = setInterval(() => {
    let anyChanged = false;
    serverState.tournaments = (serverState.tournaments || []).map((t) => {
      const synced = syncTournamentScheduledStatuses(t);
      if (synced.changed) anyChanged = true;
      return synced.tournament;
    });
    if (anyChanged) {
      persistServerState();
      for (const client of wsClients.keys()) {
        if (client.readyState === WebSocket.OPEN) {
          try {
            client.send(JSON.stringify({ type: 'state_updated' }));
          } catch {}
        }
      }
    }
  }, 15000);
  scheduleSyncTimer.unref?.();

  // Automatic background Sha7nawy approval watcher — auto-confirms bookings as soon as payment completes
  let sha7nawyBgPollActive = false;
  const sha7nawyAutoConfirmTimer = setInterval(async () => {
    if (sha7nawyBgPollActive || !isSha7nawyConfigured()) return;
    const now = Date.now();
    const pendingList = Array.from(sha7nawyBookings.values()).filter((b) => {
      if (b.status !== 'pending' || !b.sha7nawyTransactionId) return false;
      const ageMs = now - new Date(b.createdAt).getTime();
      return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 30 * 60 * 1000;
    });
    if (pendingList.length === 0) return;

    sha7nawyBgPollActive = true;
    try {
      for (const booking of pendingList) {
        if (sha7nawyVerifyInFlight.has(booking.bookingId)) continue;
        try {
          await processSha7nawyBookingVerification(booking, booking.sha7nawyTransactionId);
        } catch {
          // keep booking pending for next automatic tick
        }
      }
    } finally {
      sha7nawyBgPollActive = false;
    }
  }, 10000);
  sha7nawyAutoConfirmTimer.unref?.();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Arena Pro] Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Arena Pro] Fatal server startup error:', err);
  process.exit(1);
});
