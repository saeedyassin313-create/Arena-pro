import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, CreditCard, ExternalLink, Loader2, ShieldCheck } from 'lucide-react';
import type { PaymentCoverageMode, TeamRosterMember } from '../types.ts';
import { authFetch } from '../utils/apiAuth.ts';

interface FawaterakCheckoutButtonProps {
  amountNumeric: number;
  fawaterakConfigured?: boolean;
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
  isAr?: boolean;
}

export function FawaterakCheckoutButton({
  amountNumeric,
  fawaterakConfigured = false,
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
  isAr = true,
}: FawaterakCheckoutButtonProps) {
  const prefersReduced = useReducedMotion();
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCheckout = async () => {
    setErrorMsg(null);
    if (onBeforeCreate) {
      const validationErr = onBeforeCreate();
      if (validationErr) {
        setErrorMsg(validationErr);
        return;
      }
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
        ...(payerPhone ? { payerPhone, phone: payerPhone } : {}),
        ...(discountCode ? { discountCode } : {}),
        ...(registrationPayload || {}),
      };

      const res = await authFetch('/api/payments/fawaterak/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        bookingId?: string;
        paymentUrl?: string;
        intentKey?: string;
        invoiceId?: string | number;
        error?: string;
      };

      if (!res.ok || !data.paymentUrl) {
        setErrorMsg(
          data.error ||
            (isAr
              ? 'تعذر إنشاء رابط الدفع عبر فواتيرك حالياً.'
              : 'Unable to initiate Fawaterak checkout right now.')
        );
        return;
      }

      try {
        window.sessionStorage.setItem(
          'arena_fawaterak_pending',
          JSON.stringify({
            bookingId: data.bookingId,
            intentKey: data.intentKey,
            invoiceId: data.invoiceId,
            createdAt: Date.now(),
          })
        );
      } catch {
        // ignore storage errors
      }

      window.location.assign(data.paymentUrl);
    } catch {
      setErrorMsg(
        isAr
          ? 'حدث خطأ أثناء الاتصال ببوابة فواتيرك.'
          : 'Network error while connecting to Fawaterak.'
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={`rounded-2xl bg-[#070811] border border-[#D4FF00]/35 p-4 sm:p-5 space-y-4 ${
        isAr ? 'text-right' : 'text-left'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/40 text-[#D4FF00] flex items-center justify-center shrink-0">
            <CreditCard className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-extrabold text-white">
              {isAr ? 'الدفع الإلكتروني عبر فواتيرك (API v3)' : 'Pay via Fawaterak (API v3)'}
            </h3>
            <p className="text-[11px] text-slate-400">
              {isAr
                ? 'فيزا / ماستركارد · ميزة · فوري · محافظ إلكترونية'
                : 'Visa / Mastercard · Meeza · Fawry · E-Wallets'}
            </p>
          </div>
        </div>
        <span
          className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
            fawaterakConfigured
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
          }`}
        >
          {fawaterakConfigured
            ? isAr
              ? 'متصل OAuth 2.0 ✓'
              : 'OAuth 2.0 Connected ✓'
            : isAr
            ? 'بانتظار المفاتيح'
            : 'Keys Pending'}
        </span>
      </div>

      <div className="rounded-xl bg-[#0E1222] border border-white/10 px-3.5 py-3 flex items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="text-[11px] text-slate-400">
            {tournamentTitle
              ? isAr
                ? `إتمام الدفع لبطولة: ${tournamentTitle}`
                : `Checkout for: ${tournamentTitle}`
              : isAr
              ? 'إجمالي المطلوب عبر فواتيرك'
              : 'Total via Fawaterak'}
          </div>
          <div className="text-[11px] text-slate-300 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
            <span>
              {isAr
                ? 'تحويل مباشر لصفحة الدفع والتحقق تلقائياً عند العودة'
                : 'Secure redirect checkout with automatic return verification'}
            </span>
          </div>
        </div>
        <div className="text-base font-black font-mono-num text-[#D4FF00] whitespace-nowrap shrink-0">
          {Number(amountNumeric).toFixed(2)} {isAr ? 'ج.م' : 'EGP'}
        </div>
      </div>

      {!fawaterakConfigured && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 text-[11px] text-amber-200 leading-relaxed">
          {isAr
            ? 'تنبيه: مفاتيح فواتيرك (FAWATERAK_CLIENT_ID / FAWATERAK_CLIENT_SECRET) غير مضافة في إعدادات البيئة بعد.'
            : 'Notice: FAWATERAK_CLIENT_ID / FAWATERAK_CLIENT_SECRET are not configured yet.'}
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
        disabled={creating}
        onClick={handleCheckout}
        className="arena-cta-shine w-full min-h-[48px] px-5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-800 disabled:text-slate-500 text-[#070811] text-sm font-black flex items-center justify-center gap-2 shadow-lg transition-colors"
      >
        {creating ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <ExternalLink className="w-4 h-4" />
        )}
        <span>
          {creating
            ? isAr
              ? 'جاري تجهيز رابط فواتيرك...'
              : 'Redirecting to Fawaterak...'
            : isAr
            ? 'إتمام الدفع عبر فواتيرك الآن'
            : 'Proceed to Fawaterak Checkout'}
        </span>
      </motion.button>
    </div>
  );
}
