import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogOut,
  Percent,
  ReceiptText,
} from 'lucide-react';
import type { FriendFeeDue, PlatformState, PlayerProfile } from '../types.ts';
import { applyPercentageDiscount } from '../utils/fees.ts';
import { authFetch } from '../utils/apiAuth.ts';
import { OnlinePaymentGatewayBox } from './OnlinePaymentGatewayBox.tsx';

interface PendingDuesBlockerModalProps {
  dues: FriendFeeDue[];
  profile: PlayerProfile;
  fawaterakConfigured?: boolean;
  sha7nawyConfigured?: boolean;
  viewerHeaders?: Record<string, string>;
  onStateUpdated: (nextState: PlatformState) => void;
  onSignOut?: () => void;
}

export function PendingDuesBlockerModal({
  dues,
  profile,
  fawaterakConfigured = false,
  sha7nawyConfigured = false,
  viewerHeaders,
  onStateUpdated,
  onSignOut,
}: PendingDuesBlockerModalProps) {
  const [selectedDueId, setSelectedDueId] = useState<string>(() => dues[0]?.id || '');
  const activeDue = dues.find((d) => d.id === selectedDueId) || dues[0];

  const [payerName, setPayerName] = useState<string>(
    () => profile.displayName || profile.handle || ''
  );
  const [payerPhone, setPayerPhone] = useState<string>(() => profile.whatsappNumber || '');
  const [submitting, setSubmitting] = useState(false);
  const [discountCodeInput, setDiscountCodeInput] = useState('');
  const [applyingDiscount, setApplyingDiscount] = useState(false);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [appliedDiscount, setAppliedDiscount] = useState<{
    code: string;
    discountPercent: number;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(
    null
  );

  useEffect(() => {
    if (dues.length > 0 && !dues.some((d) => d.id === selectedDueId)) {
      setSelectedDueId(dues[0].id);
    }
  }, [dues, selectedDueId]);

  if (!activeDue) return null;

  const discountCalc = appliedDiscount
    ? applyPercentageDiscount(activeDue.amountNumeric, appliedDiscount.discountPercent)
    : null;
  const effectiveAmount = discountCalc ? discountCalc.finalAmount : activeDue.amountNumeric;

  const handleApplyDiscount = async () => {
    const clean = discountCodeInput.trim().toUpperCase();
    if (!clean) {
      setDiscountError('يرجى إدخال كود الخصم أولاً.');
      return;
    }
    setDiscountError(null);
    setApplyingDiscount(true);
    try {
      const res = await authFetch('/api/discount-codes/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: clean,
          friendDueId: activeDue.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setAppliedDiscount(null);
        setDiscountError(data?.error || 'كود الخصم غير صالح.');
        return;
      }
      setAppliedDiscount({
        code: data.code,
        discountPercent: data.discountPercent,
      });
    } catch {
      setDiscountError('تعذر التحقق من كود الخصم حالياً.');
    } finally {
      setApplyingDiscount(false);
    }
  };

  const handleConfirmFreeDiscountDue = async () => {
    if (!appliedDiscount) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/dues/${encodeURIComponent(activeDue.id)}/pay-proof`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentMethod: 'free',
          payerName: payerName.trim() || profile.displayName || activeDue.debtorName,
          payerPhone: payerPhone.trim() || undefined,
          discountCode: appliedDiscount.code,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', message: data?.error || 'تعذر تفعيل كود الخصم.' });
        return;
      }
      setFeedback({
        type: 'success',
        message: data?.reasonAr || 'تم تطبيق كود الخصم المجاني وتأكيد الحجز ✓',
      });
      if (data?.state) onStateUpdated(data.state as PlatformState);
    } catch {
      setFeedback({ type: 'error', message: 'تعذر الاتصال بالخادم لتأكيد الخصم.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[70] bg-[#04050C]/95 backdrop-blur-md overflow-y-auto p-4 sm:p-6 flex items-start sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pending-dues-title"
    >
      <div className="w-full max-w-2xl bg-[#0E1222] border border-rose-500/45 rounded-3xl shadow-2xl overflow-hidden my-auto">
        {/* Locked Header */}
        <div className="bg-gradient-to-l from-rose-600/20 via-amber-500/10 to-[#070811] border-b border-rose-500/30 px-5 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/45 text-rose-300 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h2 id="pending-dues-title" className="text-base sm:text-lg font-black text-white">
                مستحقات معلقة — مطلوب سدادها للدخول
              </h2>
              <p className="text-xs text-slate-300">
                سدد المبلغ عبر بوابة فواتيرك لإعادة فتح حسابك
              </p>
            </div>
          </div>

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[36px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>تبديل الحساب</span>
            </button>
          )}
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Pending Dues Summary List */}
          <div className="space-y-2.5">
            {dues.map((due) => {
              const selected = due.id === activeDue.id;
              return (
                <button
                  key={due.id}
                  type="button"
                  onClick={() => {
                    setSelectedDueId(due.id);
                    setFeedback(null);
                  }}
                  className={`w-full text-right rounded-2xl border p-4 transition-all ${
                    selected
                      ? 'bg-[#070811] border-[#D4FF00]/60 shadow-lg'
                      : 'bg-[#070811]/60 border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs font-black text-white">
                        <ReceiptText className="w-4 h-4 text-[#D4FF00]" />
                        <span>Arena Pro لبطولة {due.tournamentTitle}</span>
                      </div>
                      <p className="text-[11px] text-slate-300">
                        الكابتن <strong className="text-white">{due.captainName}</strong> (
                        <span dir="ltr" className="font-mono-num text-[#22D3EE]">
                          @{due.captainHandle}
                        </span>
                        )
                      </p>
                    </div>

                    <div className="px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/45 text-center shrink-0">
                      <div className="text-[10px] font-bold text-rose-200">المبلغ المطلوب</div>
                      <div className="text-base font-black font-mono-num text-[#D4FF00]">
                        {due.amountNumeric} ج.م
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Sender Name & Number */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#070811] border border-white/10 rounded-2xl p-3.5">
            <div>
              <label
                htmlFor="due-payer-name"
                className="block text-[11px] font-bold text-slate-300 mb-1"
              >
                من اسم:
              </label>
              <input
                id="due-payer-name"
                type="text"
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                placeholder={activeDue.debtorName}
                className="w-full min-h-[40px] bg-[#0E1222] border border-white/15 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#22D3EE]"
              />
            </div>
            <div>
              <label
                htmlFor="due-payer-phone"
                className="block text-[11px] font-bold text-slate-300 mb-1"
              >
                رقم المحفظة:
              </label>
              <input
                id="due-payer-phone"
                type="tel"
                inputMode="numeric"
                dir="ltr"
                value={payerPhone}
                onChange={(e) => setPayerPhone(e.target.value)}
                placeholder="01012345678"
                className="w-full min-h-[40px] bg-[#0E1222] border border-white/15 rounded-xl px-3 text-xs text-white font-mono-num text-left focus:outline-none focus:border-[#22D3EE]"
              />
            </div>
          </div>

          {/* Admin Discount Code Input */}
          <div className="bg-[#070811] border border-[#D4FF00]/25 rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#D4FF00] flex items-center gap-1.5">
                <Percent className="w-3.5 h-3.5" />
                <span>كود خصم الإدارة (اختياري)</span>
              </span>
              {appliedDiscount && (
                <button
                  type="button"
                  onClick={() => {
                    setAppliedDiscount(null);
                    setDiscountCodeInput('');
                    setDiscountError(null);
                  }}
                  className="text-[11px] font-bold text-rose-300 hover:underline"
                >
                  إلغاء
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
                className="flex-1 min-h-[38px] bg-[#0E1222] border border-white/15 rounded-xl px-3 text-xs text-white font-mono-num uppercase focus:outline-none focus:border-[#D4FF00]"
              />
              <button
                type="button"
                disabled={applyingDiscount || !discountCodeInput.trim()}
                onClick={handleApplyDiscount}
                className="min-h-[38px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:opacity-50 text-[#070811] text-xs font-black shrink-0"
              >
                {applyingDiscount ? 'جاري...' : 'تطبيق'}
              </button>
            </div>
            {appliedDiscount && (
              <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/35 px-3 py-2 text-[11px] text-emerald-300 font-bold flex items-center justify-between">
                <span>
                  تم خصم {appliedDiscount.discountPercent}% ({appliedDiscount.code})
                </span>
                <span className="font-mono-num text-[#D4FF00]">
                  {effectiveAmount <= 0 ? 'مجاناً (0 ج.م)' : `${effectiveAmount} ج.م`}
                </span>
              </div>
            )}
            {discountError && <p className="text-[11px] text-rose-400">{discountError}</p>}
            {feedback && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-500/45 text-rose-200'
                }`}
              >
                <span>{feedback.message}</span>
              </div>
            )}
            {appliedDiscount && effectiveAmount <= 0 && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmFreeDiscountDue}
                className="w-full min-h-[42px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#070811] text-xs font-black flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>سداد مجاني بكود الخصم (100%) وفتح الحساب ✓</span>
              </button>
            )}
          </div>

          {effectiveAmount > 0 && (
            <OnlinePaymentGatewayBox
              key={`gw-${activeDue.id}-${appliedDiscount?.code || 'base'}`}
              friendDueId={activeDue.id}
              amountNumeric={effectiveAmount}
              sha7nawyConfigured={sha7nawyConfigured}
              fawaterakConfigured={fawaterakConfigured}
              discountCode={appliedDiscount?.code}
              customerName={payerName.trim() || activeDue.debtorName}
              payerName={payerName.trim() || activeDue.debtorName}
              payerPhone={payerPhone || profile.whatsappNumber || ''}
              email={profile.email}
              tournamentTitle={activeDue.tournamentTitle}
              uid={profile.id}
              onPaymentConfirmed={(result) => {
                setFeedback({
                  type: 'success',
                  message: 'تم تأكيد سداد المستحق عبر شحناوي وفتح حسابك ✓',
                });
                if (result.state) {
                  onStateUpdated(result.state);
                }
              }}
              isAr={true}
            />
          )}
        </div>
      </div>
    </div>
  );
}
