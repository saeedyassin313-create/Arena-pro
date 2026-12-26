import { useEffect, useState } from 'react';
import { CreditCard, Zap } from 'lucide-react';
import { FawaterakCheckoutButton } from './FawaterakCheckoutButton.tsx';
import {
  Sha7nawyCheckoutButton,
  type Sha7nawyConfirmedPayload,
} from './Sha7nawyCheckoutButton.tsx';
import type { PaymentCoverageMode, TeamRosterMember } from '../types.ts';

interface OnlinePaymentGatewayBoxProps {
  amountNumeric: number;
  sha7nawyConfigured?: boolean;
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
  onPaymentConfirmed?: (result: Sha7nawyConfirmedPayload) => void;
  isAr?: boolean;
}

export function OnlinePaymentGatewayBox({
  sha7nawyConfigured = false,
  fawaterakConfigured = false,
  onPaymentConfirmed,
  isAr = true,
  ...sharedProps
}: OnlinePaymentGatewayBoxProps) {
  const [gateway, setGateway] = useState<'sha7nawy' | 'fawaterak'>(() =>
    !sha7nawyConfigured && fawaterakConfigured ? 'fawaterak' : 'sha7nawy'
  );

  useEffect(() => {
    if (sha7nawyConfigured && !fawaterakConfigured) {
      setGateway('sha7nawy');
    } else if (!sha7nawyConfigured && fawaterakConfigured) {
      setGateway('fawaterak');
    }
  }, [sha7nawyConfigured, fawaterakConfigured]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#070811] border border-white/10">
        <button
          type="button"
          onClick={() => setGateway('sha7nawy')}
          className={`min-h-[38px] px-3 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors ${
            gateway === 'sha7nawy'
              ? 'bg-emerald-400 text-[#070811] shadow-sm'
              : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
          }`}
        >
          <Zap className="w-3.5 h-3.5 shrink-0" />
          <span>{isAr ? 'شحناوي (Sha7nawy)' : 'Sha7nawy'}</span>
        </button>

        <button
          type="button"
          onClick={() => setGateway('fawaterak')}
          className={`min-h-[38px] px-3 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors ${
            gateway === 'fawaterak'
              ? 'bg-[#D4FF00] text-[#070811] shadow-sm'
              : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5 shrink-0" />
          <span>{isAr ? 'فواتيرك (Fawaterak)' : 'Fawaterak'}</span>
        </button>
      </div>

      {gateway === 'sha7nawy' ? (
        <Sha7nawyCheckoutButton
          {...sharedProps}
          sha7nawyConfigured={sha7nawyConfigured}
          onPaymentConfirmed={onPaymentConfirmed}
          isAr={isAr}
        />
      ) : (
        <FawaterakCheckoutButton
          {...sharedProps}
          fawaterakConfigured={fawaterakConfigured}
          isAr={isAr}
        />
      )}
    </div>
  );
}
