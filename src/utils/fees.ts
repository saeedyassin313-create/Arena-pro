import type {
  BracketParticipant,
  FeeStatus,
  FeeVerificationState,
  MatchFormatTag,
  PaymentCoverageMode,
  PaymentMethod,
  Tournament,
} from '../types.ts';

const ARABIC_DIGITS_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function normalizeDigits(raw: string): string {
  return String(raw || '').replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS_MAP[ch] ?? ch);
}

export function parseFeeNumericAmount(fee?: string): number {
  const raw = normalizeDigits(String(fee || '')).trim();
  if (!raw) return 0;
  const lower = raw.toLowerCase();
  if (lower.includes('مجاني') || lower.includes('free') || lower === '0') {
    return 0;
  }
  const cleaned = raw.replace(/,/g, '');
  const match = cleaned.match(/\d+(?:\.\d+)?/);
  if (!match) return 0;
  const num = Number(match[0]);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

export function getModeTeamSize(modeTag?: MatchFormatTag): number {
  if (modeTag === '4v4') return 4;
  if (modeTag === '2v2') return 2;
  return 1;
}

export function computeFullTeamFeeAmount(
  entryFee?: string,
  modeTag?: MatchFormatTag
): number {
  if (isFreeEntryFee(entryFee)) return 0;
  const perPlayer = parseFeeNumericAmount(entryFee);
  if (perPlayer <= 0) return 0;
  const teamSize = getModeTeamSize(modeTag);
  return Math.round(perPlayer * teamSize * 100) / 100;
}

export function computeTeamMemberShareAmount(
  entryFee?: string,
  _modeTag?: MatchFormatTag
): number {
  if (isFreeEntryFee(entryFee)) return 0;
  return parseFeeNumericAmount(entryFee);
}

export function resolvePaymentCoverageMode(
  raw?: unknown,
  modeTag?: MatchFormatTag
): PaymentCoverageMode {
  if (!modeTag || modeTag === '1v1') return 'solo';
  if (raw === 'self_only') return 'self_only';
  if (raw === 'solo') return 'solo';
  return 'full_team';
}

export function applyPercentageDiscount(
  baseAmount: number,
  discountPercent: number
): {
  originalAmount: number;
  discountPercent: number;
  discountAmount: number;
  finalAmount: number;
} {
  const safeBase =
    Number.isFinite(baseAmount) && baseAmount > 0 ? Math.round(baseAmount * 100) / 100 : 0;
  const pct = Math.min(100, Math.max(0, Math.round(Number(discountPercent) || 0)));
  if (safeBase <= 0 || pct <= 0) {
    return {
      originalAmount: safeBase,
      discountPercent: pct,
      discountAmount: 0,
      finalAmount: safeBase,
    };
  }
  if (pct >= 100) {
    return {
      originalAmount: safeBase,
      discountPercent: 100,
      discountAmount: safeBase,
      finalAmount: 0,
    };
  }
  const discountAmount = Math.round(((safeBase * pct) / 100) * 100) / 100;
  const finalAmount = Math.max(0, Math.round((safeBase - discountAmount) * 100) / 100);
  return {
    originalAmount: safeBase,
    discountPercent: pct,
    discountAmount,
    finalAmount,
  };
}

export function getPaymentCoverageLabel(
  coverage?: PaymentCoverageMode | 'friend_due',
  isAr = true
): string {
  switch (coverage) {
    case 'full_team':
      return isAr ? 'دفع كامل لك ولصديقك / الفريق' : 'Full Team Covered';
    case 'self_only':
      return isAr ? 'كل لاعب في التيم يدفع نصيبه' : 'Split Team Pay (Each Member Pays)';
    case 'friend_due':
      return isAr ? 'سداد حصة مستحقة عليك' : 'Friend Share Settlement';
    case 'solo':
    default:
      return isAr ? 'دفع فردي' : 'Solo Entry';
  }
}

export function isFreeEntryFee(fee?: string): boolean {
  const raw = String(fee || '').trim();
  if (!raw) return true;
  const lower = raw.toLowerCase();
  if (lower.includes('مجاني') || lower.includes('مجاناً') || lower === 'free') {
    return true;
  }
  const hasDigits = /\d/.test(normalizeDigits(raw));
  return hasDigits ? parseFeeNumericAmount(raw) <= 0 : false;
}

export function formatEntryFeeLabel(fee?: string, isAr = true): string {
  const raw = String(fee || '').trim();
  if (isFreeEntryFee(raw)) {
    return isAr ? 'مجاني' : 'Free';
  }
  return raw;
}

export function formatTeamEntryFeeBreakdown(
  entryFee?: string,
  modeTag?: MatchFormatTag,
  isAr = true
): string {
  if (isFreeEntryFee(entryFee)) {
    return isAr ? 'مجاني' : 'Free';
  }
  const teamSize = getModeTeamSize(modeTag);
  if (teamSize <= 1) {
    return formatEntryFeeLabel(entryFee, isAr);
  }
  const perPlayer = parseFeeNumericAmount(entryFee);
  const total = computeFullTeamFeeAmount(entryFee, modeTag);
  if (perPlayer <= 0 || total <= 0) {
    return formatEntryFeeLabel(entryFee, isAr);
  }
  return isAr
    ? `${total} ج.م للفريق (${perPlayer} × ${teamSize})`
    : `${total} EGP / Team (${perPlayer} × ${teamSize})`;
}

export const OFFICIAL_TRANSFER_NUMBER = '01094568666';

export function buildVodafoneCashDialHref(fee?: string): string {
  const amt = Math.round(parseFeeNumericAmount(fee));
  if (amt > 0) {
    return `tel:*9*7*${OFFICIAL_TRANSFER_NUMBER}*${amt}%23`;
  }
  return `tel:*9*7*${OFFICIAL_TRANSFER_NUMBER}%23`;
}

export function getPaymentMethodLabel(method?: PaymentMethod, isAr = true): string {
  switch (method) {
    case 'vodafone_cash':
      return isAr ? 'فودافون كاش' : 'Vodafone Cash';
    case 'instapay':
      return isAr ? 'إنستاباي (InstaPay)' : 'InstaPay';
    case 'fawaterak':
      return isAr ? 'فواتيرك (فيزا / ميزة / فوري)' : 'Fawaterak (Card / Meeza / Fawry)';
    case 'sha7nawy':
      return isAr ? 'شحناوي (محافظ / كروت / فوري)' : 'Sha7nawy (Wallets / Cards / Fawry)';
    case 'cash':
      return isAr ? 'تحويل مباشر' : 'Direct Transfer';
    case 'free':
      return isAr ? 'مجاني' : 'Free';
    default:
      return isAr ? 'فودافون كاش' : 'Vodafone Cash';
  }
}

export function getFeeStatusLabel(
  status?: FeeStatus,
  entryFee?: string,
  isAr = true
): string {
  if (isFreeEntryFee(entryFee) || status === 'waived') {
    return status === 'waived'
      ? isAr
        ? 'معفي / مجاني'
        : 'Waived / Free'
      : isAr
      ? 'مجاني'
      : 'Free';
  }
  if (status === 'paid') {
    return isAr ? 'مدفوع ✓' : 'Paid ✓';
  }
  return isAr ? 'غير مدفوع' : 'Unpaid';
}

export function getFeeVerificationLabel(
  state?: FeeVerificationState,
  feeStatus?: FeeStatus,
  entryFee?: string,
  isAr = true
): string {
  if (isFreeEntryFee(entryFee) || feeStatus === 'waived') {
    return feeStatus === 'waived'
      ? isAr
        ? 'معفي من الرسوم'
        : 'Fee Waived'
      : isAr
      ? 'بطولة مجانية'
      : 'Free Entry';
  }
  if (feeStatus === 'paid') {
    if (state === 'auto_verified') {
      return isAr ? 'تم التحقق التلقائي ✓' : 'Auto-Verified ✓';
    }
    return isAr ? 'مؤكد من الإدارة ✓' : 'Admin Verified ✓';
  }
  switch (state) {
    case 'under_review':
      return isAr ? 'إيصال قيد المراجعة ⏳' : 'Receipt Under Review ⏳';
    case 'rejected':
      return isAr ? 'إيصال مرفوض ❌' : 'Receipt Rejected ❌';
    default:
      return isAr ? 'لم يرفع إثبات الدفع' : 'Payment Not Verified';
  }
}

export function isParticipantFeeSettled(
  participant?: Pick<BracketParticipant, 'feeStatus'> | null,
  entryFee?: string
): boolean {
  if (isFreeEntryFee(entryFee)) return true;
  if (!participant) return false;
  return participant.feeStatus === 'paid' || participant.feeStatus === 'waived';
}

export function getUniqueTournamentParticipants(tournament: Tournament): BracketParticipant[] {
  const seen = new Set<string>();
  const list: BracketParticipant[] = [];
  for (const r of tournament.rounds || []) {
    for (const m of r.matches || []) {
      for (const p of [m.participantA, m.participantB]) {
        if (p && !seen.has(p.id)) {
          seen.add(p.id);
          list.push(p);
        }
      }
    }
  }
  return list.sort((a, b) => a.seed - b.seed);
}

export function computeTournamentFeeSummary(tournament: Tournament): {
  participants: BracketParticipant[];
  isFree: boolean;
  unitAmount: number;
  totalEntrants: number;
  paidCount: number;
  pendingCount: number;
  waivedCount: number;
  collectedAmount: number;
  expectedAmount: number;
} {
  const participants = getUniqueTournamentParticipants(tournament);
  const isFree = isFreeEntryFee(tournament.entryFee);
  const unitAmount = computeFullTeamFeeAmount(tournament.entryFee, tournament.modeTag);
  const memberShareAmount = computeTeamMemberShareAmount(tournament.entryFee, tournament.modeTag);

  let paidCount = 0;
  let pendingCount = 0;
  let waivedCount = 0;
  let collectedAmount = 0;
  let expectedAmount = 0;

  for (const p of participants) {
    const cov = resolvePaymentCoverageMode(p.paymentCoverage, tournament.modeTag);
    const baseAmt = cov === 'self_only' ? memberShareAmount : unitAmount;
    const discountPct =
      typeof p.appliedDiscountPercent === 'number' && p.appliedDiscountPercent > 0
        ? p.appliedDiscountPercent
        : 0;
    const effectiveAmt =
      isFree ? 0 : discountPct > 0 ? applyPercentageDiscount(baseAmt, discountPct).finalAmount : baseAmt;

    if (isFree || p.feeStatus === 'waived') {
      waivedCount++;
    } else if (p.feeStatus === 'paid') {
      paidCount++;
      collectedAmount += effectiveAmt;
      expectedAmount += effectiveAmt;
    } else {
      pendingCount++;
      expectedAmount += effectiveAmt;
    }
  }

  return {
    participants,
    isFree,
    unitAmount,
    totalEntrants: participants.length,
    paidCount,
    pendingCount,
    waivedCount,
    collectedAmount: Math.round(collectedAmount * 100) / 100,
    expectedAmount: Math.round(expectedAmount * 100) / 100,
  };
}
