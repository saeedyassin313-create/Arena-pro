import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { translateGroupName } from '../i18n/helpers.ts';
import type { BracketParticipant, ConfirmedBookingRecord, PlatformState } from '../types.ts';
import { authFetch } from '../utils/apiAuth.ts';

interface FawaterakReturnViewProps {
  outcome: 'success' | 'fail' | 'pending' | 'cancelled';
  provider?: 'sha7nawy' | 'fawaterak';
  bookingId?: string;
  transactionId?: string;
  gatewayStatusHint?: string;
  invoiceId?: string;
  intentKey?: string;
  onExitToTournament: (tournamentId?: string) => void;
  onVerified: (result: {
    state?: PlatformState;
    tournamentId?: string;
    participant?: BracketParticipant;
    bookingId?: string;
    assignedGroup?: string;
  }) => void;
}

interface VerifyResponsePayload {
  ok?: boolean;
  provider?: 'sha7nawy' | 'fawaterak';
  confirmed?: boolean;
  alreadyConfirmed?: boolean;
  status?: 'pending' | 'confirmed' | 'failed' | 'cancelled';
  fawaterakStatus?: string;
  gatewayStatus?: string;
  bookingId?: string;
  transactionId?: string;
  tournamentId?: string;
  participantId?: string;
  assignedGroup?: string;
  amountNumeric?: number;
  currency?: string;
  referenceNumber?: string;
  confirmedAt?: string;
  confirmedBooking?: ConfirmedBookingRecord;
  participant?: BracketParticipant;
  state?: PlatformState;
  error?: string;
}

export function FawaterakReturnView({
  outcome,
  provider,
  bookingId,
  transactionId,
  gatewayStatusHint,
  invoiceId,
  intentKey,
  onExitToTournament,
  onVerified,
}: FawaterakReturnViewProps) {
  const { lang, isAr } = useLanguage();
  const [verifying, setVerifying] = useState(outcome !== 'fail' && outcome !== 'cancelled');
  const [verifyData, setVerifyData] = useState<VerifyResponsePayload | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const notifiedParentRef = useRef(false);
  const inFlightVerifyRef = useRef(false);

  const resolveLookupDetails = useCallback(() => {
    let resolvedProvider: 'sha7nawy' | 'fawaterak' | undefined = provider;
    let resolvedBookingId = bookingId?.trim() || '';
    let resolvedTxId = transactionId?.trim() || '';
    let resolvedInvoiceId = invoiceId?.trim() || '';
    let resolvedIntentKey = intentKey?.trim() || '';

    if (!resolvedProvider && resolvedBookingId.startsWith('shn_')) {
      resolvedProvider = 'sha7nawy';
    }

    if (!resolvedBookingId && !resolvedTxId && !resolvedInvoiceId && !resolvedIntentKey) {
      try {
        const shnRaw = window.sessionStorage.getItem('arena_sha7nawy_pending');
        if (shnRaw) {
          const parsed = JSON.parse(shnRaw) as {
            provider?: string;
            bookingId?: string;
            reference?: string;
            transactionId?: string;
          };
          if (parsed.bookingId) resolvedBookingId = String(parsed.bookingId);
          if (parsed.reference || parsed.transactionId) {
            resolvedTxId = String(parsed.reference || parsed.transactionId);
          }
          resolvedProvider = 'sha7nawy';
        }
      } catch {
        // ignore storage errors
      }
    }

    if (!resolvedBookingId && !resolvedTxId && !resolvedInvoiceId && !resolvedIntentKey) {
      try {
        const raw = window.sessionStorage.getItem('arena_fawaterak_pending');
        if (raw) {
          const parsed = JSON.parse(raw) as {
            bookingId?: string;
            invoiceId?: string | number;
            intentKey?: string;
          };
          if (parsed.bookingId) resolvedBookingId = String(parsed.bookingId);
          if (parsed.invoiceId !== undefined) resolvedInvoiceId = String(parsed.invoiceId);
          if (parsed.intentKey) resolvedIntentKey = String(parsed.intentKey);
          resolvedProvider = 'fawaterak';
        }
      } catch {
        // ignore storage errors
      }
    }

    if (!resolvedProvider) {
      resolvedProvider = resolvedTxId && !resolvedInvoiceId && !resolvedIntentKey ? 'sha7nawy' : 'fawaterak';
    }

    return {
      provider: resolvedProvider,
      bookingId: resolvedBookingId || undefined,
      transactionId: resolvedTxId || undefined,
      invoiceId: resolvedInvoiceId || undefined,
      intentKey: resolvedIntentKey || undefined,
    };
  }, [provider, bookingId, transactionId, invoiceId, intentKey]);

  const activeProvider = resolveLookupDetails().provider;
  const providerNameAr = activeProvider === 'sha7nawy' ? 'شحناوي' : 'فواتيرك';
  const providerNameEn = activeProvider === 'sha7nawy' ? 'Sha7nawy' : 'Fawaterak';

  const runVerify = useCallback(async () => {
    if (inFlightVerifyRef.current) return;

    const details = resolveLookupDetails();
    if (
      !details.bookingId &&
      !details.transactionId &&
      !details.invoiceId &&
      !details.intentKey
    ) {
      setVerifyError(
        isAr
          ? 'لم يتم العثور على معرف الطلب أو رقم المعاملة للتحقق من الدفع.'
          : 'Missing order or transaction identifier to verify payment.'
      );
      setVerifying(false);
      return;
    }

    inFlightVerifyRef.current = true;
    setVerifying(true);
    setVerifyError(null);
    try {
      const endpoint =
        details.provider === 'sha7nawy'
          ? '/api/payments/sha7nawy/verify'
          : '/api/payments/fawaterak/verify';

      const body =
        details.provider === 'sha7nawy'
          ? {
              bookingId: details.bookingId,
              orderId: details.bookingId,
              reference: details.transactionId,
              transactionId: details.transactionId,
            }
          : {
              bookingId: details.bookingId,
              invoiceId: details.invoiceId,
              intentKey: details.intentKey,
            };

      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as VerifyResponsePayload;
      if (!res.ok || !data.ok) {
        setVerifyError(
          data.error ||
            (isAr
              ? `تعذر التحقق من حالة الدفع لدى بوابة ${providerNameAr}.`
              : `Unable to verify payment status with ${providerNameEn}.`)
        );
        return;
      }

      setVerifyData(data);
      if (data.confirmed) {
        try {
          window.sessionStorage.removeItem('arena_sha7nawy_pending');
          window.sessionStorage.removeItem('arena_fawaterak_pending');
        } catch {
          // ignore
        }
        if (!notifiedParentRef.current) {
          notifiedParentRef.current = true;
          onVerified({
            state: data.state,
            tournamentId: data.tournamentId,
            participant: data.participant,
            bookingId: data.bookingId,
            assignedGroup: data.assignedGroup,
          });
        }
      }
    } catch {
      setVerifyError(
        isAr
          ? 'تعذر الاتصال بالخادم للتحقق من حالة الدفع.'
          : 'Network error while verifying payment status.'
      );
    } finally {
      inFlightVerifyRef.current = false;
      setVerifying(false);
    }
  }, [isAr, onVerified, providerNameAr, providerNameEn, resolveLookupDetails]);

  useEffect(() => {
    if (outcome === 'fail' || outcome === 'cancelled') {
      setVerifying(false);
      return;
    }
    void runVerify();
  }, [outcome, runVerify]);

  const isConfirmed = Boolean(verifyData?.confirmed && verifyData?.status === 'confirmed');
  const isCancelled =
    outcome === 'cancelled' ||
    verifyData?.status === 'cancelled' ||
    gatewayStatusHint === 'cancelled' ||
    gatewayStatusHint === 'canceled';
  const isFailed =
    !isConfirmed &&
    !isCancelled &&
    (outcome === 'fail' || verifyData?.status === 'failed' || Boolean(verifyError));
  const isPending = !verifying && !isConfirmed && !isCancelled && !isFailed;

  useEffect(() => {
    if (!isPending) return;
    const timer = window.setInterval(() => {
      void runVerify();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [isPending, runVerify]);

  const grpLabel = verifyData?.assignedGroup
    ? translateGroupName(verifyData.assignedGroup, lang)
    : '';
  const resolvedStatusText =
    verifyData?.gatewayStatus || verifyData?.fawaterakStatus || gatewayStatusHint || 'pending';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="min-h-screen bg-[#070811] text-white flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-lg bg-[#0E1222] border border-white/15 rounded-3xl shadow-2xl overflow-hidden">
        <div className="h-1.5 arena-gradient-bar" />

        <div className="p-6 sm:p-8 space-y-6 text-center">
          {verifying ? (
            <>
              <div className="w-16 h-16 rounded-2xl bg-[#22D3EE]/15 border border-[#22D3EE]/40 text-[#22D3EE] flex items-center justify-center mx-auto">
                <Loader2 className="w-8 h-8 animate-spin" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-black text-white">
                  {isAr
                    ? `جاري التحقق من حالة الدفع عبر ${providerNameAr}...`
                    : `Verifying Payment with ${providerNameEn}...`}
                </h1>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {isAr
                    ? `يتحقق الخادم الآن من حالة المعاملة مباشرة عبر ${providerNameAr} قبل تأكيد الطلب وفتح مقعدك في البطولة.`
                    : `Server is verifying transaction status directly with ${providerNameEn} before unlocking your slot.`}
                </p>
              </div>
            </>
          ) : isConfirmed ? (
            <>
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/45 text-emerald-300 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-extrabold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    {verifyData?.alreadyConfirmed
                      ? isAr
                        ? `تم التأكيد مسبقاً · ${providerNameAr} ✓`
                        : `Already Confirmed · ${providerNameEn} ✓`
                      : isAr
                      ? `حالة الدفع: مؤكد (${providerNameAr}) ✓`
                      : `Payment Status: paid (${providerNameEn}) ✓`}
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl font-black text-white">
                  {isAr ? 'تم تأكيد الدفع وحفظ الطلب بنجاح ✓' : 'Payment Verified & Order Confirmed ✓'}
                </h1>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {grpLabel
                    ? isAr
                      ? `تم التحقق من المعاملة وتفعيل مقعدك في ${grpLabel}.`
                      : `Your payment is confirmed and your slot in ${grpLabel} is active.`
                    : isAr
                    ? `تم التحقق من حالة الدفع لدى ${providerNameAr} وتأكيد الطلب وحفظه في قاعدة البيانات.`
                    : `Your payment has been verified with ${providerNameEn} and saved.`}
                </p>
              </div>

              <div className="bg-[#070811] border border-white/10 rounded-2xl p-4 space-y-2 text-xs text-right">
                {verifyData?.bookingId && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">{isAr ? 'رقم الطلب:' : 'Order ID:'}</span>
                    <span dir="ltr" className="font-mono-num font-bold text-white">
                      {verifyData.bookingId}
                    </span>
                  </div>
                )}
                {(verifyData?.transactionId || verifyData?.referenceNumber) && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">
                      {isAr ? `مرجع ${providerNameAr}:` : `${providerNameEn} Ref:`}
                    </span>
                    <span dir="ltr" className="font-mono-num font-bold text-[#22D3EE]">
                      {verifyData.referenceNumber || verifyData.transactionId}
                    </span>
                  </div>
                )}
                {verifyData?.amountNumeric !== undefined && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">{isAr ? 'المبلغ المدفوع:' : 'Amount Paid:'}</span>
                    <span className="font-mono-num font-black text-[#D4FF00]">
                      {Number(verifyData.amountNumeric).toFixed(2)} {verifyData.currency || 'EGP'}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onExitToTournament(verifyData?.tournamentId)}
                className="w-full min-h-[48px] rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-sm font-black inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Trophy className="w-4 h-4" />
                <span>{isAr ? 'الذهاب إلى المنصة والبطولة' : 'Go to Tournament'}</span>
              </button>
            </>
          ) : isCancelled ? (
            <>
              <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/45 text-amber-300 flex items-center justify-center mx-auto">
                <Ban className="w-8 h-8" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-black text-white">
                  {isAr ? 'تم إلغاء عملية الدفع' : 'Payment Cancelled'}
                </h1>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {isAr
                    ? `تم إلغاء عملية الدفع عبر ${providerNameAr} قبل إتمامها — لم يتم خصم أي مبلغ أو تأكيد المقعد.`
                    : `Payment via ${providerNameEn} was cancelled — your booking was not confirmed.`}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => void runVerify()}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] text-[#070811] text-xs font-black inline-flex items-center justify-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{isAr ? 'إعادة التحقق' : 'Check Status'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onExitToTournament(verifyData?.tournamentId)}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-black inline-flex items-center justify-center gap-2"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>{isAr ? 'العودة إلى البطولات' : 'Return to Tournaments'}</span>
                </button>
              </div>
            </>
          ) : isPending ? (
            <>
              <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center mx-auto">
                <Clock className="w-8 h-8" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-black text-white">
                  {isAr ? `العملية قيد الانتظار لدى ${providerNameAr}` : 'Payment Pending Confirmation'}
                </h1>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {isAr
                    ? `الحالة الحالية للمعاملة: (${resolvedStatusText}). إذا أتممت الدفع الآن اضغط إعادة التحقق.`
                    : `Current transaction status: ${resolvedStatusText}. Click retry once paid.`}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => void runVerify()}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] text-[#070811] text-xs font-black inline-flex items-center justify-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{isAr ? 'إعادة التحقق الآن' : 'Verify Again'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onExitToTournament(verifyData?.tournamentId)}
                  className="flex-1 min-h-[44px] rounded-xl border border-white/15 hover:border-white/30 text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>{isAr ? 'العودة للمنصة' : 'Back to Platform'}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="w-16 h-16 rounded-2xl bg-rose-500/15 border border-rose-500/45 text-rose-300 flex items-center justify-center mx-auto">
                <AlertCircle className="w-8 h-8" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-black text-white">
                  {isAr ? 'لم تكتمل عملية الدفع' : 'Payment Not Completed'}
                </h1>
                <p className="text-xs text-rose-200 leading-relaxed">
                  {verifyError ||
                    (isAr
                      ? `فشلت عملية الدفع أو تعذر تأكيدها لدى ${providerNameAr} — لم يتم تسجيل الطلب في قاعدة البيانات.`
                      : `Payment failed or could not be verified with ${providerNameEn} — order was not confirmed.`)}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => void runVerify()}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] text-[#070811] text-xs font-black inline-flex items-center justify-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{isAr ? 'إعادة التحقق' : 'Retry Verification'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onExitToTournament(verifyData?.tournamentId)}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-black inline-flex items-center justify-center gap-2"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>{isAr ? 'العودة إلى البطولات' : 'Return to Tournaments'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
