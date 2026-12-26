import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gamepad2,
  Loader2,
  Percent,
  Printer,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Wallet,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { translateGroupName } from '../i18n/helpers.ts';
import type { InvoiceDetails, PlatformState } from '../types.ts';
import {
  applyPercentageDiscount,
  getPaymentCoverageLabel,
  getPaymentMethodLabel,
} from '../utils/fees.ts';
import { OnlinePaymentGatewayBox } from './OnlinePaymentGatewayBox.tsx';

interface InvoiceCheckoutViewProps {
  invoiceId: string;
  invoiceRef: string;
  onExitToTournament: (tournamentId?: string) => void;
  onStateUpdated?: (nextState: PlatformState) => void;
}

function formatRemainingCountdown(expiresAtIso: string): {
  expired: boolean;
  label: string;
} {
  const diff = new Date(expiresAtIso).getTime() - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) {
    return { expired: true, label: '00:00:00' };
  }
  const totalSecs = Math.floor(diff / 1000);
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  return {
    expired: false,
    label: `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
      secs
    ).padStart(2, '0')}`,
  };
}

function formatArabicDateTime(iso?: string, isAr = true): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isAr ? 'ar-EG' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function InvoiceCheckoutView({
  invoiceId,
  invoiceRef,
  onExitToTournament,
  onStateUpdated,
}: InvoiceCheckoutViewProps) {
  const { lang, isAr } = useLanguage();
  const [invoice, setInvoice] = useState<InvoiceDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fawaterakConfigured, setFawaterakConfigured] = useState<boolean>(false);
  const [sha7nawyConfigured, setSha7nawyConfigured] = useState<boolean>(false);
  const [payerNameInput, setPayerNameInput] = useState('');
  const [payerPhoneInput, setPayerPhoneInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<{
    type: 'success' | 'review' | 'error';
    message: string;
  } | null>(null);

  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [discountCodeInput, setDiscountCodeInput] = useState('');
  const [applyingDiscount, setApplyingDiscount] = useState(false);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [appliedDiscount, setAppliedDiscount] = useState<{
    code: string;
    discountPercent: number;
    note?: string;
  } | null>(null);
  const [countdown, setCountdown] = useState<{ expired: boolean; label: string }>({
    expired: false,
    label: '48:00:00',
  });

  const fetchInvoice = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch(
          `/api/invoices/${encodeURIComponent(invoiceId)}/${encodeURIComponent(invoiceRef)}`
        );
        const data = await res.json();
        if (!res.ok || !data.invoice) {
          setLoadError(
            data.error ||
              (isAr
                ? 'تعذر العثور على الفاتورة أو رابط الدفع غير صالح.'
                : 'Invoice not found or invalid payment link.')
          );
          setInvoice(null);
          return;
        }
        const inv = data.invoice as InvoiceDetails;
        setInvoice(inv);
        setLoadError(null);
        setPayerNameInput((prev) => prev || inv.payerName || inv.customerName || '');
        if (inv.payerPhone && inv.payerPhone !== 'غير محدد') {
          setPayerPhoneInput((prev) => prev || inv.payerPhone || '');
        }
      } catch {
        if (!silent) {
          setLoadError(
            isAr
              ? 'تعذر الاتصال بخادم الفواتير الآن.'
              : 'Unable to connect to the invoice server.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [invoiceId, invoiceRef, isAr]
  );

  useEffect(() => {
    fetchInvoice(false);
    fetch('/api/payments/fawaterak/config')
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.configured === 'boolean') {
          setFawaterakConfigured(d.configured);
        }
      })
      .catch(() => {});
    fetch('/api/payments/sha7nawy/config')
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.configured === 'boolean') {
          setSha7nawyConfigured(d.configured);
        }
      })
      .catch(() => {});
  }, [fetchInvoice]);

  useEffect(() => {
    if (!invoice?.invoiceExpiresAt) return;
    setCountdown(formatRemainingCountdown(invoice.invoiceExpiresAt));
    const timer = window.setInterval(() => {
      setCountdown(formatRemainingCountdown(invoice.invoiceExpiresAt));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [invoice?.invoiceExpiresAt]);

  // Live polling while unpaid / under admin review
  useEffect(() => {
    if (!invoice) return;
    if (invoice.feeStatus === 'paid' || invoice.feeStatus === 'waived') return;
    const poller = window.setInterval(() => {
      fetchInvoice(true);
    }, 8000);
    return () => window.clearInterval(poller);
  }, [invoice?.feeStatus, fetchInvoice]);

  const copyInvoiceLink = () => {
    const shareUrl = `${window.location.origin}/invoice/${invoiceId}/${invoiceRef}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(shareUrl).catch(() => {});
    }
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2000);
  };

  const copyPaidReceiptSummary = () => {
    if (!invoice) return;
    const summary = [
      `فاتورة Arena Pro لبطولة ${invoice.tournamentTitle}`,
      `رقم الفاتورة: #${invoice.invoiceId}`,
      `اللاعب / الفريق: ${invoice.customerName} (@${invoice.username})`,
      `من اسم: ${invoice.payerName || invoice.customerName}`,
      invoice.payerPhone ? `من رقم: ${invoice.payerPhone}` : '',
      `البطولة: ${invoice.tournamentTitle}`,
      `المبلغ: ${invoice.entryFee}`,
      `الحالة: ${invoice.feeStatus === 'paid' ? 'مدفوعة ومؤكدة ✓ · تم تأكيد الحجز ✓' : 'معفاة / مجانية ✓'}`,
      invoice.paymentRef ? `المرجع: ${invoice.paymentRef}` : '',
      `الرابط: ${window.location.origin}/invoice/${invoice.invoiceId}/${invoice.invoiceRef}`,
    ]
      .filter(Boolean)
      .join('\n');
    if (navigator.clipboard) {
      navigator.clipboard.writeText(summary).catch(() => {});
    }
    setCopiedSummary(true);
    window.setTimeout(() => setCopiedSummary(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#070811] text-white flex flex-col items-center justify-center p-6 gap-4">
        <div className="w-12 h-12 rounded-2xl border border-[#22D3EE]/35 bg-[#0E1222] flex items-center justify-center">
          <Loader2 className="w-6 h-6 text-[#D4FF00] animate-spin" />
        </div>
        <p className="text-sm font-bold text-slate-300">
          {isAr ? 'جاري تحميل تفاصيل الفاتورة الإلكترونية...' : 'Loading digital invoice...'}
        </p>
      </div>
    );
  }

  if (loadError || !invoice) {
    return (
      <div className="min-h-screen bg-[#070811] text-white flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#0E1222] border border-rose-500/35 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-300 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold text-white">
              {isAr ? 'الفاتورة غير متاحة' : 'Invoice Unavailable'}
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              {loadError ||
                (isAr
                  ? 'رابط الفاتورة غير صحيح أو انتهت صلاحيته.'
                  : 'Invalid or expired invoice link.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onExitToTournament()}
            className="w-full min-h-[44px] rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
            <span>{isAr ? 'العودة إلى منصة أرينا برو' : 'Return to Arena Pro'}</span>
          </button>
        </div>
      </div>
    );
  }

  const isPaid = invoice.feeStatus === 'paid';
  const isWaived = invoice.feeStatus === 'waived';
  const isSettled = isPaid || isWaived;
  const isRejected = !isSettled && invoice.feeVerificationState === 'rejected';
  const isUnderReview = !isSettled && invoice.feeVerificationState === 'under_review';
  const discountCalc = appliedDiscount
    ? applyPercentageDiscount(invoice.amountNumeric, appliedDiscount.discountPercent)
    : null;
  const effectiveAmount = discountCalc ? discountCalc.finalAmount : invoice.amountNumeric;
  const effectiveAmountLabel =
    effectiveAmount <= 0
      ? isAr
        ? '0 ج.م (مجاناً)'
        : '0 EGP (Free)'
      : `${effectiveAmount} ${isAr ? 'ج.م' : 'EGP'}`;

  const handleApplyDiscountCode = async () => {
    const clean = discountCodeInput.trim().toUpperCase();
    if (!clean) {
      setDiscountError(isAr ? 'أدخل كود الخصم أولاً.' : 'Enter a discount code first.');
      return;
    }
    setDiscountError(null);
    setApplyingDiscount(true);
    try {
      const res = await fetch('/api/discount-codes/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: clean,
          invoiceId: invoice.invoiceId,
          invoiceRef: invoice.invoiceRef,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setAppliedDiscount(null);
        setDiscountError(data?.error || (isAr ? 'كود الخصم غير صالح.' : 'Invalid discount code.'));
        return;
      }
      setAppliedDiscount({
        code: data.code,
        discountPercent: data.discountPercent,
        note: data.note,
      });
    } catch {
      setDiscountError(isAr ? 'تعذر التحقق من كود الخصم.' : 'Failed to validate discount code.');
    } finally {
      setApplyingDiscount(false);
    }
  };

  const handleConfirmFreeWithDiscount = async () => {
    if (!appliedDiscount) return;
    setSubmitFeedback(null);
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/invoices/${encodeURIComponent(invoiceId)}/${encodeURIComponent(invoiceRef)}/pay-proof`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentMethod: 'free',
            payerName: payerNameInput.trim() || invoice.payerName || invoice.customerName,
            payerPhone: payerPhoneInput.trim() || undefined,
            discountCode: appliedDiscount.code,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setSubmitFeedback({
          type: 'error',
          message: data?.error || (isAr ? 'تعذر تأكيد كود الخصم.' : 'Unable to apply discount.'),
        });
        return;
      }
      if (data.invoice) setInvoice(data.invoice as InvoiceDetails);
      if (data.state && onStateUpdated) onStateUpdated(data.state as PlatformState);
    } catch {
      setSubmitFeedback({
        type: 'error',
        message: isAr ? 'حدث خطأ أثناء تأكيد كود الخصم.' : 'Error applying free discount.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070811] text-white pb-16">
      <div className="h-1 arena-gradient-bar print:hidden" />

      {/* Checkout Header */}
      <header className="border-b border-white/[0.08] bg-[#070811]/95 backdrop-blur-md sticky top-0 z-30 print:hidden">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/Gemini_Generated_Image_c646y6c646y6c646_31bc66c8.jpeg"
              alt="Arena Pro"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover border border-white/15 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display font-black text-base text-white truncate">
                  {isAr ? 'أرينا برو — بوابة الدفع' : 'Arena Pro — Checkout'}
                </span>
                <span className="hidden sm:inline-flex text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#22D3EE]/15 border border-[#22D3EE]/35 text-[#22D3EE]">
                  {isAr ? 'فاتورة إلكترونية' : 'Digital Invoice'}
                </span>
              </div>
              <p className="text-[11px] font-mono-num text-slate-400 truncate">
                #{invoice.invoiceId}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={copyInvoiceLink}
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                copiedLink
                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                  : 'bg-[#0E1222] border-white/10 hover:border-[#22D3EE]/45 text-slate-200'
              }`}
            >
              {copiedLink ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#22D3EE]" />
              )}
              <span className="hidden sm:inline">
                {copiedLink
                  ? isAr
                    ? 'تم نسخ الرابط ✓'
                    : 'Link Copied ✓'
                  : isAr
                  ? 'نسخ رابط الفاتورة'
                  : 'Copy Invoice Link'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onExitToTournament(invoice.tournamentId)}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
            >
              <Trophy className="w-3.5 h-3.5" />
              <span>{isAr ? 'صفحة البطولة' : 'Tournament'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 space-y-6">
        {/* Top Shakeout-style Status & Timer Strip */}
        <section
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
            isSettled
              ? 'bg-emerald-500/10 border-emerald-500/40'
              : isRejected
              ? 'bg-rose-500/10 border-rose-500/40'
              : isUnderReview
              ? 'bg-[#06B6D4]/10 border-[#22D3EE]/40'
              : 'bg-amber-500/10 border-amber-500/40'
          }`}
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
                isSettled
                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                  : isRejected
                  ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                  : isUnderReview
                  ? 'bg-[#22D3EE]/20 border-[#22D3EE]/45 text-[#22D3EE]'
                  : 'bg-amber-500/20 border-amber-500/45 text-amber-300'
              }`}
            >
              {isSettled ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : isRejected ? (
                <AlertCircle className="w-5 h-5" />
              ) : isUnderReview ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <ReceiptText className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-mono-num font-bold text-slate-300">
                  INVOICE #{invoice.invoiceId}
                </span>
                <span
                  className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-lg border ${
                    isSettled
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                      : isRejected
                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                      : isUnderReview
                      ? 'bg-[#22D3EE]/20 border-[#22D3EE]/40 text-[#22D3EE]'
                      : 'bg-amber-500/20 border-amber-500/40 text-amber-200'
                  }`}
                >
                  {isPaid
                    ? isAr
                      ? 'مدفوعة ومؤكدة ✓'
                      : 'Paid & Confirmed ✓'
                    : isWaived
                    ? isAr
                      ? 'معفاة من الرسوم ✓'
                      : 'Fee Waived ✓'
                    : isRejected
                    ? isAr
                      ? 'إيصال مرفوض — أعد الرفع ✗'
                      : 'Rejected — Re-upload ✗'
                    : isUnderReview
                    ? isAr
                      ? 'قيد المراجعة التلقائية / الإدارة ⏳'
                      : 'Under Review ⏳'
                    : isAr
                    ? 'بانتظار الدفع'
                    : 'Awaiting Payment'}
                </span>
              </div>

              <h1 className="text-base sm:text-lg font-extrabold text-white leading-snug">
                {isSettled
                  ? isAr
                    ? 'تم تأكيد سداد فاتورتك — مقعدك مفعّل بالكامل في البطولة'
                    : 'Invoice Paid — Your Tournament Entry Is Fully Active'
                  : isRejected
                  ? isAr
                    ? 'تعذر اعتماد الدفع السابق — يرجى السداد عبر فواتيرك الآن'
                    : 'Previous Payment Issue — Please Pay Below'
                  : isUnderReview
                  ? isAr
                    ? 'عملية الدفع قيد الفحص — تتحدث حالة الفاتورة تلقائياً فور الاعتماد'
                    : 'Payment Under Verification — Status Updates Automatically'
                  : isAr
                  ? 'أكمل الدفع عبر فواتيرك لتأكيد الفاتورة فوراً'
                  : 'Complete Payment to Confirm Invoice'}
              </h1>

              {(invoice.feeRejectionReason || invoice.feeVerificationNote) && (
                <p className="text-xs text-slate-200">
                  {isRejected && invoice.feeRejectionReason
                    ? `${isAr ? 'سبب الرفض: ' : 'Rejection reason: '}${
                        invoice.feeRejectionReason
                      }`
                    : invoice.feeVerificationNote}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!isSettled && (
              <div className="bg-[#070811]/85 border border-white/10 rounded-xl px-3.5 py-2 text-center min-w-[140px]">
                <div className="text-[10px] text-slate-400 flex items-center justify-center gap-1">
                  <Clock className="w-3 h-3 text-amber-400" />
                  <span>{isAr ? 'صلاحية الفاتورة' : 'Expires In'}</span>
                </div>
                <div
                  dir="ltr"
                  className={`text-sm font-black font-mono-num mt-0.5 ${
                    countdown.expired ? 'text-rose-400' : 'text-[#D4FF00]'
                  }`}
                >
                  {countdown.expired
                    ? isAr
                      ? 'منتهية — أعد الإرسال'
                      : 'Extended'
                    : countdown.label}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => fetchInvoice(false)}
              title={isAr ? 'تحديث حالة الفاتورة' : 'Refresh status'}
              className="min-h-[42px] min-w-[42px] rounded-xl bg-[#070811]/80 border border-white/10 hover:border-[#22D3EE]/50 text-slate-300 hover:text-[#22D3EE] flex items-center justify-center transition-colors print:hidden"
              aria-label={isAr ? 'تحديث الفاتورة' : 'Refresh invoice'}
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </section>

        {/* Two-Column Shakeout Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Summary / Digital Invoice Column */}
          <section className="lg:col-span-5 bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-2">
                <ReceiptText className="w-4 h-4 text-[#D4FF00]" />
                <h2 className="text-sm font-extrabold text-white">
                  {isAr ? 'ملخص الفاتورة والطلب' : 'Invoice & Order Summary'}
                </h2>
              </div>
              <span className="font-mono-num text-[11px] font-bold text-[#22D3EE]">
                #{invoice.invoiceId}
              </span>
            </div>

            {/* Official Arena Pro Tournament Invoice Header */}
            <div className="rounded-xl bg-gradient-to-l from-[#D4FF00]/12 via-[#22D3EE]/10 to-[#070811] border border-[#D4FF00]/35 px-4 py-3 text-center space-y-1">
              <div className="text-[10px] font-extrabold tracking-widest uppercase text-[#22D3EE]">
                ARENA PRO OFFICIAL INVOICE
              </div>
              <div className="text-sm sm:text-base font-black text-white leading-snug">
                Arena Pro لبطولة {invoice.tournamentTitle}
              </div>
            </div>

            {/* Customer / Entrant Card */}
            <div className="bg-[#070811] border border-white/[0.07] rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">
                  {isAr ? 'اللاعب / الفريق:' : 'Player / Team:'}
                </span>
                <span className="font-bold text-white">{invoice.customerName}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">
                  {isAr ? 'من اسم:' : 'Paid By Name:'}
                </span>
                <span className="font-bold text-white">
                  {invoice.payerName || invoice.customerName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">
                  {isAr ? 'من رقم:' : 'From Number:'}
                </span>
                <span dir="ltr" className="font-mono-num font-bold text-[#22D3EE]">
                  {invoice.payerPhone || (isAr ? 'غير مسجل' : 'Not recorded')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">
                  {isAr ? 'اليوزر نيم:' : 'Username:'}
                </span>
                <span dir="ltr" className="font-mono-num font-bold text-slate-200">
                  @{invoice.username}
                </span>
              </div>
              {invoice.paymentCoverage && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">
                    {isAr ? 'نظام السداد:' : 'Coverage:'}
                  </span>
                  <span className="font-bold text-[#D4FF00]">
                    {getPaymentCoverageLabel(invoice.paymentCoverage, isAr)}
                  </span>
                </div>
              )}
              {invoice.maskedEmail && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">
                    {isAr ? 'البريد:' : 'Email:'}
                  </span>
                  <span dir="ltr" className="font-mono-num text-slate-300">
                    {invoice.maskedEmail}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">
                  {isAr ? 'المجموعة:' : 'Group:'}
                </span>
                <span className="font-semibold text-slate-200">
                  {translateGroupName(invoice.groupName, lang)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">
                  {isAr ? 'تاريخ الإصدار:' : 'Issued At:'}
                </span>
                <span className="text-slate-300">
                  {formatArabicDateTime(invoice.invoiceCreatedAt, isAr)}
                </span>
              </div>
            </div>

            {/* Line Item Card */}
            <div className="bg-[#070811] border border-white/[0.07] rounded-xl p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-extrabold text-white leading-snug">
                    {isAr
                      ? `رسوم اشتراك: ${invoice.tournamentTitle}`
                      : `Entry Fee: ${invoice.tournamentTitle}`}
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                    <Gamepad2 className="w-3.5 h-3.5 text-[#F472B6] shrink-0" />
                    <span>{invoice.gameName}</span>
                    <span>·</span>
                    <span className="font-mono-num">{invoice.modeTag}</span>
                    <span>·</span>
                    <span>{invoice.venueName}</span>
                  </div>
                </div>
                <span className="text-xs font-black font-mono-num text-amber-300 whitespace-nowrap shrink-0">
                  {invoice.entryFee}
                </span>
              </div>

              <div className="pt-2.5 border-t border-white/[0.07] space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span>{isAr ? 'المبلغ الأساسي' : 'Subtotal'}</span>
                  <span className="font-mono-num">{invoice.entryFee}</span>
                </div>
                {(appliedDiscount || (invoice.appliedDiscountCode && invoice.appliedDiscountPercent)) && (
                  <div className="flex items-center justify-between text-emerald-300 font-bold">
                    <span>
                      {isAr
                        ? `كود خصم (${appliedDiscount?.code || invoice.appliedDiscountCode})`
                        : `Discount (${appliedDiscount?.code || invoice.appliedDiscountCode})`}
                    </span>
                    <span dir="ltr" className="font-mono-num">
                      -{appliedDiscount?.discountPercent || invoice.appliedDiscountPercent}%
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-slate-400">
                  <span>{isAr ? 'رسوم المنصة' : 'Platform Fee'}</span>
                  <span className="font-mono-num text-emerald-300">
                    {isAr ? '0 ج.م (مجاناً)' : '0 EGP'}
                  </span>
                </div>
                <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between">
                  <span className="font-extrabold text-white">
                    {isAr ? 'الإجمالي المطلوب' : 'Total Due'}
                  </span>
                  <span className="text-lg font-black font-mono-num text-[#D4FF00]">
                    {appliedDiscount ? effectiveAmountLabel : invoice.entryFee}
                  </span>
                </div>
              </div>
            </div>

            {/* Settled Receipt Actions */}
            {isSettled && (
              <div className="bg-emerald-500/10 border border-emerald-500/35 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-extrabold text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {isPaid
                        ? isAr
                          ? 'إيصال سداد إلكتروني معتمد'
                          : 'Verified Payment Receipt'
                        : isAr
                        ? 'اشتراك معفى من الرسوم'
                        : 'Fee Waived Entry'}
                    </span>
                  </span>
                  {invoice.feeConfirmedAt && (
                    <span className="text-[10px] text-slate-300">
                      {formatArabicDateTime(invoice.feeConfirmedAt, isAr)}
                    </span>
                  )}
                </div>

                <div className="text-[11px] text-slate-200 space-y-1">
                  <div>
                    <span className="text-slate-400">
                      {isAr ? 'وسيلة الدفع: ' : 'Method: '}
                    </span>
                    <strong>{getPaymentMethodLabel(invoice.paymentMethod, isAr)}</strong>
                  </div>
                  {invoice.paymentRef && (
                    <div>
                      <span className="text-slate-400">
                        {isAr ? 'مرجع العملية: ' : 'Reference: '}
                      </span>
                      <strong className="font-mono-num text-[#22D3EE]">
                        {invoice.paymentRef}
                      </strong>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 print:hidden">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[38px] px-3 rounded-xl bg-[#070811] border border-white/15 hover:border-emerald-400/50 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5 text-emerald-300" />
                    <span>{isAr ? 'طباعة / PDF' : 'Print / PDF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={copyPaidReceiptSummary}
                    className="min-h-[38px] px-3 rounded-xl bg-[#070811] border border-white/15 hover:border-[#22D3EE]/50 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    {copiedSummary ? (
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-[#22D3EE]" />
                    )}
                    <span>
                      {copiedSummary
                        ? isAr
                          ? 'تم النسخ ✓'
                          : 'Copied ✓'
                        : isAr
                        ? 'نسخ الإيصال'
                        : 'Copy Receipt'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Payment Checkout / Verification Column */}
          <section className="lg:col-span-7 bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-5 shadow-xl">
            {isSettled ? (
              <div className="py-6 text-center space-y-4">
                <div className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/45 text-emerald-300 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h2 className="text-xl font-black text-white">
                    {isAr ? 'الفاتورة مدفوعة ومؤكدة ✓' : 'Invoice Paid & Confirmed ✓'}
                  </h2>
                  <p className="text-xs text-slate-300">
                    {isAr
                      ? `تم تأكيد اشتراك «${invoice.customerName}» في بطولة «${invoice.tournamentTitle}».`
                      : `Entry for "${invoice.customerName}" in "${invoice.tournamentTitle}" is confirmed.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onExitToTournament(invoice.tournamentId)}
                  className="min-h-[46px] px-6 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-sm font-black inline-flex items-center justify-center gap-2 transition-colors print:hidden"
                >
                  <Trophy className="w-4 h-4" />
                  <span>{isAr ? 'الذهاب إلى جدول البطولة' : 'Open Tournament Bracket'}</span>
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 pb-4 border-b border-white/[0.08]">
                  <div className="flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-[#22D3EE]" />
                    <h2 className="text-sm font-extrabold text-white">
                      {isAr ? 'الدفع الإلكتروني (شحناوي / فواتيرك)' : 'Pay Online (Sha7nawy / Fawaterak)'}
                    </h2>
                  </div>
                  <span className="text-[11px] font-bold text-amber-300 font-mono-num">
                    {appliedDiscount ? effectiveAmountLabel : invoice.entryFee}
                  </span>
                </div>

                {/* Admin Discount Code Input */}
                <div className="bg-[#070811] border border-[#D4FF00]/25 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#D4FF00] flex items-center gap-1.5">
                      <Percent className="w-3.5 h-3.5" />
                      <span>{isAr ? 'هل لديك كود خصم من الإدارة؟' : 'Have an Admin Discount Code?'}</span>
                    </span>
                    {appliedDiscount && (
                      <button
                        type="button"
                        onClick={() => {
                          setAppliedDiscount(null);
                          setDiscountCodeInput('');
                          setDiscountError(null);
                        }}
                        className="text-[11px] text-rose-300 hover:underline font-bold"
                      >
                        {isAr ? 'إلغاء' : 'Remove'}
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      dir="ltr"
                      value={discountCodeInput}
                      onChange={(e) => {
                        setDiscountCodeInput(e.target.value.toUpperCase());
                        setDiscountError(null);
                      }}
                      placeholder="ARENA-25-XXXX"
                      className="flex-1 min-h-[38px] bg-[#0E1222] border border-white/15 rounded-lg px-3 text-xs text-white font-mono-num uppercase focus:outline-none focus:border-[#D4FF00]"
                    />
                    <button
                      type="button"
                      disabled={applyingDiscount || !discountCodeInput.trim()}
                      onClick={handleApplyDiscountCode}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:opacity-50 text-[#070811] text-xs font-black shrink-0"
                    >
                      {applyingDiscount
                        ? isAr
                          ? 'جاري...'
                          : '...'
                        : isAr
                        ? 'تطبيق'
                        : 'Apply'}
                    </button>
                  </div>
                  {appliedDiscount && (
                    <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/35 px-3 py-2 text-[11px] text-emerald-300 font-bold flex items-center justify-between gap-2">
                      <span>
                        {isAr
                          ? `خصم ${appliedDiscount.discountPercent}% مطبّق (${appliedDiscount.code})`
                          : `${appliedDiscount.discountPercent}% discount applied`}
                      </span>
                      <span className="font-mono-num text-[#D4FF00]">{effectiveAmountLabel}</span>
                    </div>
                  )}
                  {discountError && <p className="text-[11px] text-rose-400">{discountError}</p>}
                  {appliedDiscount && effectiveAmount <= 0 && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleConfirmFreeWithDiscount}
                      className="w-full min-h-[42px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#070811] text-xs font-black flex items-center justify-center gap-2 transition-colors"
                    >
                      {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>
                        {isAr
                          ? 'تأكيد الفاتورة مجاناً بكود الخصم (100%) ✓'
                          : 'Confirm Free Entry with 100% Discount ✓'}
                      </span>
                    </button>
                  )}
                </div>

                {submitFeedback && (
                  <div
                    role="status"
                    className={`rounded-xl border px-3.5 py-3 text-xs font-bold flex items-start gap-2.5 ${
                      submitFeedback.type === 'success'
                        ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                        : submitFeedback.type === 'review'
                        ? 'bg-[#22D3EE]/15 border-[#22D3EE]/45 text-[#22D3EE]'
                        : 'bg-rose-500/15 border-rose-500/45 text-rose-200'
                    }`}
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{submitFeedback.message}</span>
                  </div>
                )}

                {invoice.feePaymentNote && (
                  <p className="text-xs text-slate-200 bg-[#070811] border border-white/10 rounded-xl px-3.5 py-2.5 leading-relaxed">
                    {invoice.feePaymentNote}
                  </p>
                )}

                {!(appliedDiscount && effectiveAmount <= 0) && (
                  <OnlinePaymentGatewayBox
                    amountNumeric={effectiveAmount}
                    sha7nawyConfigured={sha7nawyConfigured}
                    fawaterakConfigured={fawaterakConfigured}
                    discountCode={appliedDiscount?.code}
                    customerName={payerNameInput.trim() || invoice.payerName || invoice.customerName}
                    payerName={payerNameInput.trim() || invoice.payerName || invoice.customerName}
                    payerPhone={payerPhoneInput || invoice.payerPhone || ''}
                    tournamentTitle={invoice.tournamentTitle}
                    invoiceId={invoice.invoiceId}
                    invoiceRef={invoice.invoiceRef}
                    onPaymentConfirmed={(result) => {
                      void fetchInvoice(true);
                      if (result.state && onStateUpdated) {
                        onStateUpdated(result.state);
                      }
                    }}
                    isAr={isAr}
                  />
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
