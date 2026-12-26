import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Zap,
} from 'lucide-react';
import type {
  BracketParticipant,
  PaymentCoverageMode,
  PlatformState,
  TeamRosterMember,
} from '../types.ts';
import { normalizeDigits } from '../utils/fees.ts';
import { authFetch } from '../utils/apiAuth.ts';

export type Sha7nawyWalletMethod = 'vf_cash' | 'or_cash' | 'et_cash';

export interface Sha7nawyConfirmedPayload {
  state?: PlatformState;
  tournamentId?: string;
  participant?: BracketParticipant;
  bookingId?: string;
  assignedGroup?: string;
  referenceNumber?: string;
  amountNumeric?: number;
}

export interface Sha7nawyCheckoutButtonProps {
  amountNumeric: number;
  sha7nawyConfigured?: boolean;
  friendDueId?: string;
  invoiceId?: string;
  invoiceRef?: string;
  tournamentId?: string;
  uid?: string;
  customerName?: string;
  payerName?: string;
  payerPhone?: string;
  email?: string;
  discountCode?: string;
  tournamentTitle?: string;
  registrationPayload?: {
    mode: 'solo' | 'team';
    paymentCoverage?: PaymentCoverageMode;
    teamName: string;
    members: TeamRosterMember[];
    username: string;
    teammateUsername?: string;
    captainDisplayName?: string;
    payerName?: string;
    payerPhone?: string;
    discountCode?: string;
  };
  onBeforeCreate?: () => string | null;
  onPaymentConfirmed?: (result: Sha7nawyConfirmedPayload) => void;
  isAr?: boolean;
}

interface PendingWalletSession {
  bookingId: string;
  reference: string;
  method: Sha7nawyWalletMethod;
  walletNumber: string;
  amountNumeric: number;
  instructionMessage: string;
  contextKey: string;
  createdAt: number;
}

function cleanEgyptianWallet(raw?: string): string {
  let digits = normalizeDigits(String(raw || '')).replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(4);
  else if (digits.startsWith('20') && digits.length === 12) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith('1')) digits = `0${digits}`;
  return digits.slice(0, 11);
}

function isValidWalletNumber(num: string): boolean {
  return /^01[0125]\d{8}$/.test(num);
}

function inferMethodFromPrefix(num: string): Sha7nawyWalletMethod {
  if (num.startsWith('012')) return 'or_cash';
  if (num.startsWith('011') || num.startsWith('015')) return 'et_cash';
  return 'vf_cash';
}

const WALLET_OPTIONS: {
  id: Sha7nawyWalletMethod;
  labelAr: string;
  labelEn: string;
  hintAr: string;
  hintEn: string;
  placeholder: string;
}[] = [
  {
    id: 'vf_cash',
    labelAr: 'فودافون كاش',
    labelEn: 'Vodafone Cash',
    hintAr: '010',
    hintEn: '010',
    placeholder: '010XXXXXXXX',
  },
  {
    id: 'or_cash',
    labelAr: 'أورنج كاش',
    labelEn: 'Orange Cash',
    hintAr: '012',
    hintEn: '012',
    placeholder: '012XXXXXXXX',
  },
  {
    id: 'et_cash',
    labelAr: 'اتصالات / WE',
    labelEn: 'Etisalat / WE',
    hintAr: '011 / 015',
    hintEn: '011 / 015',
    placeholder: '011XXXXXXXX',
  },
];

export function Sha7nawyCheckoutButton({
  amountNumeric,
  sha7nawyConfigured = false,
  friendDueId,
  invoiceId,
  invoiceRef,
  tournamentId,
  uid,
  customerName,
  payerName,
  payerPhone,
  email,
  discountCode,
  tournamentTitle,
  registrationPayload,
  onBeforeCreate,
  onPaymentConfirmed,
  isAr = true,
}: Sha7nawyCheckoutButtonProps) {
  const prefersReduced = useReducedMotion();
  const contextKey = friendDueId
    ? `due:${friendDueId}`
    : invoiceId
    ? `inv:${invoiceId}`
    : `reg:${tournamentId || 'global'}`;

  const suggestedPhone = cleanEgyptianWallet(payerPhone);
  const [walletMethod, setWalletMethod] = useState<Sha7nawyWalletMethod>('vf_cash');
  const [walletNumber, setWalletNumber] = useState<string>('');
  const [manualMethodChosen, setManualMethodChosen] = useState(false);

  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<PendingWalletSession | null>(() => {
    try {
      const raw = window.sessionStorage.getItem('arena_sha7nawy_pending');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PendingWalletSession>;
      if (
        parsed.bookingId &&
        parsed.reference &&
        parsed.contextKey === contextKey &&
        parsed.createdAt &&
        Date.now() - parsed.createdAt < 15 * 60 * 1000
      ) {
        return parsed as PendingWalletSession;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });
  const [confirmedInfo, setConfirmedInfo] = useState<{
    bookingId: string;
    referenceNumber: string;
    amountNumeric: number;
  } | null>(null);
  const [lastGatewayStatus, setLastGatewayStatus] = useState<string>('pending');

  const verifyInFlightRef = useRef(false);
  const confirmedNotifiedRef = useRef(false);

  const integerAmount = Math.round(Number(amountNumeric));
  const amountOutOfRange =
    !Number.isFinite(integerAmount) || integerAmount < 5 || integerAmount > 10000;

  const clearPendingStorage = useCallback(() => {
    try {
      window.sessionStorage.removeItem('arena_sha7nawy_pending');
    } catch {
      // ignore
    }
  }, []);

  const verifyStatusOnce = useCallback(async () => {
    if (!pendingSession || verifyInFlightRef.current || confirmedInfo) return;
    verifyInFlightRef.current = true;

    try {
      const res = await authFetch('/api/payments/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: pendingSession.bookingId,
          orderId: pendingSession.bookingId,
          order_id: pendingSession.bookingId,
          reference: pendingSession.reference,
          transactionId: pendingSession.reference,
          ...(invoiceId && invoiceRef ? { invoiceId, invoiceRef } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        confirmed?: boolean;
        status?: 'pending' | 'confirmed' | 'failed' | 'cancelled';
        gatewayStatus?: string;
        message?: string;
        bookingId?: string;
        referenceNumber?: string;
        reference?: string;
        amountNumeric?: number;
        tournamentId?: string;
        participant?: BracketParticipant;
        assignedGroup?: string;
        state?: PlatformState;
        error?: string;
        sha7nawyJson?: Record<string, unknown>;
      };

      if (!res.ok || !data.ok) {
        if (res.status >= 400 && res.status < 500) {
          const upstreamMessage =
            typeof data.sha7nawyJson?.message === 'string'
              ? `${
                  typeof data.sha7nawyJson?.code === 'string'
                    ? `${data.sha7nawyJson.code}: `
                    : ''
                }${data.sha7nawyJson.message}`
              : data.error;
          if (upstreamMessage) {
            setErrorMsg(upstreamMessage);
          }
        }
        return;
      }

      if (data.gatewayStatus) {
        setLastGatewayStatus(data.gatewayStatus);
      }

      if (data.confirmed) {
        clearPendingStorage();
        setErrorMsg(null);
        setConfirmedInfo({
          bookingId: data.bookingId || pendingSession.bookingId,
          referenceNumber: data.referenceNumber || data.reference || pendingSession.reference,
          amountNumeric: data.amountNumeric ?? pendingSession.amountNumeric,
        });
        setPendingSession(null);

        if (!confirmedNotifiedRef.current) {
          confirmedNotifiedRef.current = true;
          onPaymentConfirmed?.({
            state: data.state,
            tournamentId: data.tournamentId,
            participant: data.participant,
            bookingId: data.bookingId || pendingSession.bookingId,
            assignedGroup: data.assignedGroup,
            referenceNumber: data.referenceNumber || data.reference || pendingSession.reference,
            amountNumeric: data.amountNumeric ?? pendingSession.amountNumeric,
          });
        }
        return;
      }

      if (data.status === 'cancelled' || data.status === 'failed') {
        clearPendingStorage();
        setPendingSession(null);
        setErrorMsg(
          data.message ||
            (data.status === 'cancelled'
              ? isAr
                ? 'تم إلغاء طلب السحب من المحفظة.'
                : 'Wallet withdrawal request was cancelled.'
              : isAr
              ? 'تم رفض طلب السحب أو فشل الدفع — يمكنك تعديل الرقم والمحاولة مرة أخرى.'
              : 'Wallet payment was rejected or failed — please verify your balance and retry.')
        );
      }
    } catch {
      // keep silent polling running automatically
    } finally {
      verifyInFlightRef.current = false;
    }
  }, [clearPendingStorage, confirmedInfo, isAr, onPaymentConfirmed, pendingSession]);

  // Automatic background approval check (2.5s initial check + every 5s — no user click needed)
  useEffect(() => {
    if (!pendingSession || confirmedInfo) return;
    const initialTimer = window.setTimeout(() => {
      void verifyStatusOnce();
    }, 2500);
    const intervalId = window.setInterval(() => {
      void verifyStatusOnce();
    }, 5000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [pendingSession, confirmedInfo, verifyStatusOnce]);

  const handleSha7nawyCheckout = async () => {
    setErrorMsg(null);
    if (onBeforeCreate) {
      const validationErr = onBeforeCreate();
      if (validationErr) {
        setErrorMsg(validationErr);
        return;
      }
    }

    const cleanNum = cleanEgyptianWallet(walletNumber);
    if (!isValidWalletNumber(cleanNum)) {
      setErrorMsg(
        isAr
          ? 'يرجى إدخال رقم محفظة إلكترونية مصري صحيح مكون من 11 رقماً (010 / 011 / 012 / 015).'
          : 'Enter a valid 11-digit Egyptian mobile wallet number (010 / 011 / 012 / 015).'
      );
      return;
    }

    if (amountOutOfRange) {
      setErrorMsg(
        isAr
          ? 'قيمة الدفع عبر شحناوي يجب أن تكون بين 5 و 10,000 ج.م.'
          : 'Sha7nawy payment amount must be between 5 and 10,000 EGP.'
      );
      return;
    }

    setCreating(true);
    try {
      const bodyPayload: Record<string, unknown> = {
        ...(friendDueId ? { friendDueId } : {}),
        ...(invoiceId && invoiceRef ? { invoiceId, invoiceRef } : {}),
        ...(tournamentId ? { tournamentId } : {}),
        ...(uid ? { uid } : {}),
        ...(email ? { email } : {}),
        ...(payerName || customerName ? { payerName: payerName || customerName } : {}),
        walletNumber: cleanNum,
        wallet_number: cleanNum,
        number: cleanNum,
        walletMethod,
        method: walletMethod,
        payerPhone: cleanNum,
        phone: cleanNum,
        ...(discountCode ? { discountCode } : {}),
        ...(registrationPayload || {}),
      };

      const res = await authFetch('/api/payments/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });

      const rawText = await res.text();
      let data: {
        ok?: boolean;
        confirmed?: boolean;
        mode?: string;
        bookingId?: string;
        orderId?: string;
        reference?: string;
        referenceNumber?: string;
        transactionId?: string;
        method?: Sha7nawyWalletMethod;
        walletNumber?: string;
        amountNumeric?: number;
        tournamentId?: string;
        participant?: BracketParticipant;
        assignedGroup?: string;
        state?: PlatformState;
        instructionMessage?: string;
        paymentUrl?: string;
        error?: string;
        sha7nawyJson?: Record<string, unknown>;
      } = {};
      try {
        data = JSON.parse(rawText) as typeof data;
      } catch {
        data = {};
      }

      if (!res.ok || !data.ok) {
        const exactMessage =
          typeof data.sha7nawyJson?.message === 'string' && data.sha7nawyJson.message
            ? `${
                typeof data.sha7nawyJson?.code === 'string' ? `${data.sha7nawyJson.code}: ` : ''
              }${data.sha7nawyJson.message}`
            : data.error;
        setErrorMsg(
          exactMessage ||
            (isAr
              ? `تعذر إرسال طلب السحب عبر شحناوي (${res.status || 'خطأ بالخادم'}).`
              : `Unable to initiate Sha7nawy payment (HTTP ${res.status || 'error'}).`)
        );
        return;
      }

      if (data.paymentUrl) {
        window.location.assign(data.paymentUrl);
        return;
      }

      const reference = String(data.reference || data.transactionId || '').trim();
      const bookingId = String(data.bookingId || data.orderId || '').trim();
      if (!bookingId || !reference) {
        setErrorMsg(
          isAr
            ? 'لم يُرجع الخادم رقم مرجع صالح للعملية.'
            : 'Missing transaction reference from gateway.'
        );
        return;
      }

      // Immediate auto-approval if Sha7nawy confirmed on creation
      if (data.confirmed) {
        clearPendingStorage();
        setConfirmedInfo({
          bookingId,
          referenceNumber: data.referenceNumber || reference,
          amountNumeric: data.amountNumeric || integerAmount,
        });
        setPendingSession(null);
        if (!confirmedNotifiedRef.current) {
          confirmedNotifiedRef.current = true;
          onPaymentConfirmed?.({
            state: data.state,
            tournamentId: data.tournamentId,
            participant: data.participant,
            bookingId,
            assignedGroup: data.assignedGroup,
            referenceNumber: data.referenceNumber || reference,
            amountNumeric: data.amountNumeric || integerAmount,
          });
        }
        return;
      }

      const sessionObj: PendingWalletSession = {
        bookingId,
        reference,
        method: data.method || walletMethod,
        walletNumber: data.walletNumber || cleanNum,
        amountNumeric: data.amountNumeric || integerAmount,
        instructionMessage: isAr
          ? 'تم إرسال طلب الدفع إلى محفظتك — أكمل الموافقة من هاتفك ليتم تأكيد الحجز تلقائياً.'
          : 'Payment request sent to your wallet — approve on your phone to confirm automatically.',
        contextKey,
        createdAt: Date.now(),
      };

      setLastGatewayStatus('pending');
      setPendingSession(sessionObj);
      try {
        window.sessionStorage.setItem('arena_sha7nawy_pending', JSON.stringify(sessionObj));
      } catch {
        // ignore storage errors
      }
    } catch {
      setErrorMsg(
        isAr
          ? 'حدث خطأ في الاتصال أثناء التواصل مع بوابة شحناوي.'
          : 'Network error while connecting to Sha7nawy.'
      );
    } finally {
      setCreating(false);
    }
  };

  const activeOption =
    WALLET_OPTIONS.find((opt) => opt.id === (pendingSession?.method || walletMethod)) ||
    WALLET_OPTIONS[0];

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={`rounded-2xl bg-[#070811] border border-emerald-400/35 p-4 sm:p-5 space-y-4 ${
        isAr ? 'text-right' : 'text-left'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 flex items-center justify-center shrink-0">
            <Zap className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-extrabold text-white">
              {isAr ? 'الدفع بالمحفظة عبر شحناوي (Sha7nawy v2)' : 'Wallet Payment via Sha7nawy v2'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isAr
                ? 'فودافون كاش 010 · اتصالات 011 · أورنج كاش 012 · WE 015'
                : 'Vodafone 010 · Etisalat 011 · Orange 012 · WE 015'}
            </p>
          </div>
        </div>
        <span
          className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
            sha7nawyConfigured
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
          }`}
        >
          {sha7nawyConfigured
            ? isAr
              ? 'متصل API v2 ✓'
              : 'API v2 Connected ✓'
            : isAr
            ? 'بانتظار SHA7NAWY_API_KEY'
            : 'API Key Pending'}
        </span>
      </div>

      {/* Confirmed State */}
      {confirmedInfo ? (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/50 p-4 space-y-2.5 text-center">
          <CheckCircle2 className="w-9 h-9 text-emerald-300 mx-auto" />
          <div className="text-sm font-black text-white">
            {isAr ? 'تم تأكيد الدفع عبر شحناوي بنجاح ✓' : 'Sha7nawy Payment Confirmed ✓'}
          </div>
          <p className="text-xs text-emerald-200">
            {isAr
              ? `المرجع: ${confirmedInfo.referenceNumber} · المبلغ: ${confirmedInfo.amountNumeric} ج.م`
              : `Ref: ${confirmedInfo.referenceNumber} · Amount: ${confirmedInfo.amountNumeric} EGP`}
          </p>
        </div>
      ) : pendingSession ? (
        /* Active Push-to-Approve Waiting Screen */
        <div className="space-y-3.5">
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/45 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-emerald-300 text-xs font-extrabold">
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? `بانتظار موافقتك من محفظة ${activeOption.labelAr}`
                    : `Waiting for ${activeOption.labelEn} Approval`}
                </span>
              </div>
              <span
                dir="ltr"
                className="text-[11px] font-mono-num font-bold text-slate-300 bg-[#0E1222] px-2 py-0.5 rounded border border-white/10"
              >
                {pendingSession.walletNumber}
              </span>
            </div>

            <div className="rounded-xl bg-[#0E1222] border border-emerald-400/30 p-3 space-y-1">
              <p className="text-sm font-black text-white leading-relaxed">
                {isAr
                  ? `تم إرسال طلب الدفع بقيمة ${pendingSession.amountNumeric} ج.م إلى محفظتك`
                  : `Payment request (${pendingSession.amountNumeric} EGP) sent to your wallet`}
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                {isAr
                  ? 'أكمل الموافقة من محفظتك وسيتم تأكيد تسجيلك وفتح مكانك تلقائياً دون أي خطوات إضافية.'
                  : 'Complete approval on your wallet and your slot will be unlocked automatically.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] bg-[#0E1222]/80 rounded-xl p-2.5 border border-white/10">
              <div>
                <span className="text-slate-400 block">{isAr ? 'مرجع العملية:' : 'Reference:'}</span>
                <span dir="ltr" className="font-mono-num font-bold text-[#22D3EE]">
                  {pendingSession.reference}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block">{isAr ? 'المبلغ:' : 'Amount:'}</span>
                <span className="font-mono-num font-black text-emerald-300">
                  {pendingSession.amountNumeric} {isAr ? 'ج.م' : 'EGP'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-emerald-200 font-bold bg-[#0E1222]/80 rounded-xl px-3 py-2 border border-emerald-400/25">
              <Loader2 className="w-3.5 h-3.5 text-emerald-300 animate-spin shrink-0" />
              <span>
                {isAr
                  ? `جاري التحقق والتأكيد تلقائياً فور إتمام الدفع (${lastGatewayStatus})`
                  : `Auto-verifying and confirming automatically (${lastGatewayStatus})`}
              </span>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-rose-950/75 border border-rose-500/45 px-3.5 py-2.5 text-xs text-rose-200 font-bold flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              clearPendingStorage();
              setPendingSession(null);
              setErrorMsg(null);
            }}
            className="w-full min-h-[42px] px-4 rounded-xl bg-[#0E1222] border border-white/15 hover:border-white/30 text-slate-300 hover:text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isAr ? 'تغيير رقم المحفظة / إلغاء' : 'Change Wallet Number / Cancel'}</span>
          </button>
        </div>
      ) : (
        /* Wallet Selection + Number Input Screen */
        <>
          <div className="space-y-2">
            <div className="text-[11px] font-bold text-slate-300">
              {isAr ? '1. حدد الخط / المحفظة اللي هتحول منها:' : '1. Choose Wallet Line:'}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {WALLET_OPTIONS.map((opt) => {
                const selected = walletMethod === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setWalletMethod(opt.id);
                      setManualMethodChosen(true);
                      setErrorMsg(null);
                    }}
                    className={`rounded-xl border px-2 py-2.5 text-center transition-all ${
                      selected
                        ? 'bg-emerald-400/15 border-emerald-400 text-white shadow-sm'
                        : 'bg-[#0E1222] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <div className="text-[11px] sm:text-xs font-extrabold leading-tight">
                      {isAr ? opt.labelAr : opt.labelEn}
                    </div>
                    <div
                      dir="ltr"
                      className={`text-[10px] font-mono-num mt-0.5 ${
                        selected ? 'text-emerald-300' : 'text-slate-400'
                      }`}
                    >
                      {isAr ? opt.hintAr : opt.hintEn}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor={`sha7nawy-wallet-${contextKey}`}
                className="block text-[11px] font-bold text-slate-300"
              >
                {isAr
                  ? `2. اكتب رقم محفظة ${activeOption.labelAr} اللي هتحول منه:`
                  : `2. Enter your ${activeOption.labelEn} wallet number:`}
              </label>
              {isValidWalletNumber(suggestedPhone) && walletNumber !== suggestedPhone && (
                <button
                  type="button"
                  onClick={() => {
                    setWalletNumber(suggestedPhone);
                    if (!manualMethodChosen) {
                      setWalletMethod(inferMethodFromPrefix(suggestedPhone));
                    }
                    setErrorMsg(null);
                  }}
                  className="text-[10px] font-bold text-emerald-300 hover:text-emerald-200 underline underline-offset-2"
                >
                  {isAr ? `استخدام رقمي (${suggestedPhone})` : `Use ${suggestedPhone}`}
                </button>
              )}
            </div>
            <input
              id={`sha7nawy-wallet-${contextKey}`}
              type="tel"
              inputMode="numeric"
              dir="ltr"
              maxLength={14}
              value={walletNumber}
              onChange={(e) => {
                const cleaned = cleanEgyptianWallet(e.target.value);
                setWalletNumber(cleaned);
                setErrorMsg(null);
                if (!manualMethodChosen && cleaned.length >= 3) {
                  setWalletMethod(inferMethodFromPrefix(cleaned));
                }
              }}
              placeholder={activeOption.placeholder}
              className="w-full min-h-[44px] bg-[#0E1222] border border-white/15 focus:border-emerald-400 rounded-xl px-3.5 text-sm text-white font-mono-num text-left placeholder:text-slate-500 focus:outline-none"
            />
          </div>

          <div className="rounded-xl bg-[#0E1222] border border-white/10 px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="text-[11px] text-slate-400">
                {tournamentTitle
                  ? isAr
                    ? `سداد اشتراك: ${tournamentTitle}`
                    : `Payment for: ${tournamentTitle}`
                  : isAr
                  ? 'إجمالي السحب من المحفظة'
                  : 'Total Wallet Charge'}
              </div>
              <div className="text-[11px] text-slate-300 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>
                  {isAr
                    ? 'تأكيد تلقائي فور موافقتك من المحفظة بدون مغادرة المنصة'
                    : 'Auto-confirms right after wallet PIN approval'}
                </span>
              </div>
            </div>
            <div className="text-base font-black font-mono-num text-emerald-300 whitespace-nowrap shrink-0">
              {integerAmount} {isAr ? 'ج.م' : 'EGP'}
            </div>
          </div>

          {amountOutOfRange && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 text-[11px] text-amber-200">
              {isAr
                ? 'تنبيه: حدود بوابة شحناوي من 5 إلى 10,000 ج.م للمعاملة الواحدة.'
                : 'Notice: Sha7nawy supports 5 to 10,000 EGP per transaction.'}
            </div>
          )}

          {!sha7nawyConfigured && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 text-[11px] text-amber-200 leading-relaxed">
              {isAr
                ? 'تنبيه: مفتاح شحناوي (SHA7NAWY_API_KEY) غير مضاف في إعدادات البيئة بعد.'
                : 'Notice: SHA7NAWY_API_KEY is not configured in environment secrets yet.'}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-rose-950/75 border border-rose-500/45 px-3.5 py-3 text-xs text-rose-200 font-bold flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <motion.button
            type="button"
            whileTap={prefersReduced ? undefined : { scale: 0.98 }}
            disabled={creating || amountOutOfRange}
            onClick={handleSha7nawyCheckout}
            className="arena-cta-shine w-full min-h-[48px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-slate-800 disabled:text-slate-500 text-[#070811] text-sm font-black flex items-center justify-center gap-2 shadow-lg transition-colors"
          >
            {creating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Smartphone className="w-4 h-4" />
            )}
            <span>
              {creating
                ? isAr
                  ? 'جاري تجهيز الدفع عبر شحناوي...'
                  : 'Processing payment...'
                : isAr
                ? `إتمام الدفع (${integerAmount} ج.م) الآن`
                : `Pay ${integerAmount} EGP Now`}
            </span>
          </motion.button>
        </>
      )}
    </div>
  );
}
