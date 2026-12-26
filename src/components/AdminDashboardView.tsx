import { type DragEvent, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  Award,
  Bot,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  GripVertical,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  Percent,
  Phone,
  PlusCircle,
  QrCode,
  ReceiptText,
  RefreshCw,
  Save,
  Search,
  Send,
  Shield,
  Shuffle,
  Sparkles,
  Swords,
  Ticket,
  Trash2,
  Trophy,
  Unlock,
  UserCheck,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import {
  computeGroupStandings,
  computeTieAggregate,
  getGroupsForTournament,
} from '../data/seed.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import {
  translateGameInfo,
  translateGroupName,
  translateLeg,
  translateRoundName,
  translateSchedule,
} from '../i18n/helpers.ts';
import type {
  AdminPlayerSummary,
  BracketMatch,
  BracketParticipant,
  ConfirmedBookingRecord,
  DiscountCodeRecord,
  FeeStatus,
  GameInfo,
  GameSlug,
  MatchFormatTag,
  PaymentMethod,
  Tournament,
} from '../types.ts';
import {
  buildPlayerEmailTemplate,
  buildTeamScheduleEmailTemplate,
} from '../utils/emailTemplate.ts';
import type { EmailDispatchTarget } from '../utils/gmailSender.ts';
import { getTeamCheckInSummary } from '../utils/checkin.ts';
import {
  computeTournamentFeeSummary,
  formatTeamEntryFeeBreakdown,
  getFeeStatusLabel,
  getFeeVerificationLabel,
  getPaymentMethodLabel,
  isFreeEntryFee,
} from '../utils/fees.ts';
import {
  formatMatchScheduleDisplay,
  from24HourToPeriod,
  getDayNameFromDate,
  getTodayIsoLocal,
  to24HourFromPeriod,
} from '../utils/scheduling.ts';
import {
  buildWhatsappChatUrl,
  isValidEmailAddress,
  normalizeEmail,
} from '../utils/validation.ts';
import { AdminCheckinScanner, type CheckInActionResult } from './AdminCheckinScanner.tsx';
import { ReceiptPreviewModal } from './Modals.tsx';

type DragPayload =
  | { kind: 'player'; participantId: string }
  | { kind: 'slot'; matchId: string; side: 'A' | 'B' }
  | { kind: 'match'; matchId: string }
  | null;

export type AdminSectionTab = 'booking' | 'matches' | 'checkin' | 'players';

interface AdminDashboardViewProps {
  isAdmin: boolean;
  emailServiceConfigured?: boolean;
  adminEmails?: string[];
  playersDirectory?: AdminPlayerSummary[];
  loadingPlayers?: boolean;
  games: GameInfo[];
  tournaments: Tournament[];
  onVerifyAdmin?: (username: string) => Promise<boolean>;
  onGoogleSignIn?: () => Promise<void>;
  onLockAdmin: () => void;
  onAddAdminHandle: (handle: string) => Promise<void>;
  onRemoveAdminHandle?: (email: string) => Promise<void>;
  onRefreshPlayers?: () => Promise<void>;
  onCreateTournament: (payload: {
    title: string;
    gameSlug: GameSlug;
    customGameName?: string;
    modeTag: MatchFormatTag;
    venueName: string;
    prizePool: string;
    entryFee?: string;
    feePaymentNote?: string;
    maxSlots: 4 | 8 | 16 | 32 | 64;
    rulesText: string;
    openImmediately?: boolean;
  }) => Promise<void>;
  onDeleteTournament: (tournamentId: string) => Promise<void>;
  onUpdateTournamentMeta: (
    tournamentId: string,
    payload: {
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
    }
  ) => Promise<void>;
  onUpdateGameRules: (
    slug: GameSlug,
    payload: {
      rulesText: string;
      summary?: string;
      scoringSystem?: string;
      modeLabel?: string;
    }
  ) => Promise<void>;
  onUpdateMatchup: (
    tournamentId: string,
    payload: {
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
      pairTargetId?: string;
      teammateUsername?: string;
    }
  ) => Promise<void>;
  onAiSchedule: (
    tournamentId: string,
    customPrompt?: string
  ) => Promise<{ ok: boolean; summaryAr?: string }>;
  onGenerateGroupMatches?: (
    tournamentId: string,
    mode: 'single' | 'home_away'
  ) => Promise<boolean>;
  onUpdateMatchSchedule: (
    tournamentId: string,
    matchId: string,
    scheduledAt: string,
    leg?: BracketMatch['leg'],
    scheduleMeta?: {
      scheduledDate?: string;
      scheduledTime?: string;
      scheduledPeriod?: BracketMatch['scheduledPeriod'];
      scheduledDay?: string;
      scheduledAtMs?: number;
    }
  ) => Promise<{
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  } | void>;
  onUpdateRoundSchedule?: (
    tournamentId: string,
    roundIndex: number,
    options: {
      scheduledAt: string;
      scheduledDate?: string;
      scheduledTime?: string;
      scheduledPeriod?: BracketMatch['scheduledPeriod'];
      scheduledDay?: string;
      scheduledAtMs?: number;
      groupName?: string;
      leg?: BracketMatch['leg'] | 'all';
      onlyUnscheduled?: boolean;
    }
  ) => Promise<{
    updatedCount: number;
    sentCount?: number;
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  }>;
  onNotifyMatch: (
    tournamentId: string,
    matchId: string
  ) => Promise<{
    ok: boolean;
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  }>;
  onNotifyAllSchedules?: (tournamentId: string) => Promise<{
    ok: boolean;
    teamsCount?: number;
    recipientsCount?: number;
    sentCount?: number;
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  }>;
  onSaveMatchResult: (
    tournamentId: string,
    matchId: string,
    payload: {
      scoreA: number;
      scoreB: number;
      penaltyA?: number | null;
      penaltyB?: number | null;
      decidedByPenalties?: boolean;
      winnerId?: string | null;
      tieWinnerId?: string | null;
      autoAiRank?: boolean;
    }
  ) => Promise<{ ok: boolean; aiSummaryAr?: string }>;
  onAiDirectMatchups: (
    tournamentId: string,
    customPrompt?: string
  ) => Promise<{ ok: boolean; summaryAr?: string }>;
  onDeclareWinner: (tournamentId: string, winnerName: string) => Promise<void>;
  onCheckInPlayer: (
    tournamentId: string,
    payload: {
      code: string;
      participantId?: string;
      action?: 'checkin' | 'undo' | 'toggle';
      resolvedHandle?: string;
      resolvedPlayerCode?: string;
      markFeePaid?: boolean;
    }
  ) => Promise<CheckInActionResult>;
  onUpdateParticipantFeeStatus?: (
    tournamentId: string,
    participantId: string,
    payload: {
      feeStatus: FeeStatus;
      paymentMethod?: PaymentMethod;
      paymentRef?: string;
      rejectProof?: boolean;
      rejectionReason?: string;
    }
  ) => Promise<boolean>;
  onOpenInvoice?: (invoiceId: string, invoiceRef: string) => void;
  onEnsureParticipantInvoice?: (
    tournamentId: string,
    participantId: string
  ) => Promise<{ invoiceId: string; invoiceRef: string } | null>;
  confirmedBookings?: ConfirmedBookingRecord[];
  discountCodes?: DiscountCodeRecord[];
  onCreateDiscountCode?: (payload: {
    discountPercent: number;
    customCode?: string;
    maxUses?: number | null;
    tournamentId?: string | null;
    note?: string;
  }) => Promise<DiscountCodeRecord | null>;
  onToggleDiscountCode?: (id: string, active: boolean) => Promise<void>;
  onDeleteDiscountCode?: (id: string) => Promise<void>;
  onAddDummyPlayers?: (
    tournamentId: string,
    payload: { count?: number; fillRemaining?: boolean; customNames?: string }
  ) => Promise<boolean>;
  onClearDummyPlayers?: (tournamentId: string, participantId?: string) => Promise<boolean>;
  onSimulateDummyGroupResults?: (
    tournamentId: string,
    options?: { groupName?: string; overwriteCompleted?: boolean }
  ) => Promise<boolean>;
  controlledSection?: AdminSectionTab;
  onSectionChange?: (section: AdminSectionTab) => void;
  gmailConnectedEmail?: string | null;
  onConnectGmailSender?: () => Promise<string | null>;
  onDisconnectGmailSender?: () => void;
  onSendViaGmailOAuth?: (targets: EmailDispatchTarget[]) => Promise<{ sent: number; failed: number }>;
  maintenanceMode?: boolean;
  maintenanceEndsAtMs?: number;
  onToggleMaintenanceMode?: (
    enabled: boolean,
    options?: { durationMs?: number; showPacman?: boolean }
  ) => Promise<void>;
}

export function AdminDashboardView({
  isAdmin,
  emailServiceConfigured = false,
  adminEmails = ['saeedyassin313@gmail.com', 'arenapro185@gmail.com'],
  playersDirectory = [],
  loadingPlayers = false,
  games,
  tournaments,
  onGoogleSignIn,
  onLockAdmin,
  onAddAdminHandle,
  onRemoveAdminHandle,
  onRefreshPlayers,
  onCreateTournament,
  onDeleteTournament,
  onUpdateTournamentMeta,
  onUpdateGameRules,
  onUpdateMatchup,
  onAiSchedule,
  onGenerateGroupMatches,
  onUpdateMatchSchedule,
  onUpdateRoundSchedule,
  onNotifyMatch,
  onNotifyAllSchedules,
  onSaveMatchResult,
  onAiDirectMatchups,
  onDeclareWinner,
  onCheckInPlayer,
  onUpdateParticipantFeeStatus,
  confirmedBookings = [],
  discountCodes = [],
  onCreateDiscountCode,
  onToggleDiscountCode,
  onDeleteDiscountCode,
  onAddDummyPlayers,
  onClearDummyPlayers,
  onSimulateDummyGroupResults,
  onOpenInvoice,
  onEnsureParticipantInvoice,
  controlledSection,
  onSectionChange,
  gmailConnectedEmail = null,
  onConnectGmailSender,
  onDisconnectGmailSender,
  onSendViaGmailOAuth,
  maintenanceMode = false,
  maintenanceEndsAtMs = 0,
  onToggleMaintenanceMode,
}: AdminDashboardViewProps) {
  const { lang, isAr } = useLanguage();
  const prefersReduced = useReducedMotion();
  const [signingInAdmin, setSigningInAdmin] = useState(false);
  const [togglingMaintenance, setTogglingMaintenance] = useState(false);
  const [showMaintCountdownModal, setShowMaintCountdownModal] = useState(false);
  const [maintModalStep, setMaintModalStep] = useState<'timer' | 'untimed_left_prompt'>('timer');
  const [maintHours, setMaintHours] = useState(0);
  const [maintMinutes, setMaintMinutes] = useState(15);
  const [maintSeconds, setMaintSeconds] = useState(0);
  const [maintNowMs, setMaintNowMs] = useState(() => Date.now());
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [sendingGmailOAuth, setSendingGmailOAuth] = useState(false);
  const [sendingAllSchedules, setSendingAllSchedules] = useState(false);
  const [pendingGmailConfirm, setPendingGmailConfirm] = useState<{
    matchLabel: string;
    scheduledAt: string;
    targets: EmailDispatchTarget[];
  } | null>(null);

  useEffect(() => {
    if (!maintenanceMode || !maintenanceEndsAtMs) return;
    setMaintNowMs(Date.now());
    const id = window.setInterval(() => setMaintNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [maintenanceMode, maintenanceEndsAtMs]);

  const adminRemainingMs =
    maintenanceMode && maintenanceEndsAtMs > 0
      ? Math.max(0, maintenanceEndsAtMs - maintNowMs)
      : 0;
  const formatHms = (ms: number) => {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // 4 Admin Sections: 1) Booking, 2) Matches & AI Results, 3) QR Check-In, 4) Players & WhatsApp Directory
  const [internalSection, setInternalSection] = useState<AdminSectionTab>(
    controlledSection || 'booking'
  );
  const adminSection = controlledSection ?? internalSection;
  const setAdminSection = (next: AdminSectionTab) => {
    setInternalSection(next);
    onSectionChange?.(next);
  };

  useEffect(() => {
    if (controlledSection) {
      setInternalSection(controlledSection);
    }
  }, [controlledSection]);

  const [newAdminHandle, setNewAdminHandle] = useState('');
  const [adminEmailError, setAdminEmailError] = useState<string | null>(null);
  const [playerSearch, setPlayerSearch] = useState('');
  const [copiedPhoneId, setCopiedPhoneId] = useState<string | null>(null);
  const [copiedAllPhones, setCopiedAllPhones] = useState(false);
  const [copiedInvoiceId, setCopiedInvoiceId] = useState<string | null>(null);
  const [issuingInvoiceId, setIssuingInvoiceId] = useState<string | null>(null);

  // Admin Discount Code Generator state
  const [discountPercentInput, setDiscountPercentInput] = useState('25');
  const [discountCustomCode, setDiscountCustomCode] = useState('');
  const [discountMaxUses, setDiscountMaxUses] = useState('');
  const [discountTournamentId, setDiscountTournamentId] = useState('');
  const [discountNote, setDiscountNote] = useState('');
  const [generatingDiscount, setGeneratingDiscount] = useState(false);
  const [discountFormError, setDiscountFormError] = useState<string | null>(null);
  const [copiedDiscountId, setCopiedDiscountId] = useState<string | null>(null);
  const [togglingDiscountId, setTogglingDiscountId] = useState<string | null>(null);
  const [deletingDiscountId, setDeletingDiscountId] = useState<string | null>(null);

  // Admin Virtual / Dummy Players state
  const [dummyCountInput, setDummyCountInput] = useState('4');
  const [dummyCustomNames, setDummyCustomNames] = useState('');
  const [addingDummies, setAddingDummies] = useState(false);
  const [clearingDummies, setClearingDummies] = useState(false);
  const [simulatingDummyResults, setSimulatingDummyResults] = useState(false);

  // Create Tournament form (Booking Admin) — starts at Round of 32 (8 groups × 4 teams)
  const [title, setTitle] = useState('');
  const [gameSlug, setGameSlug] = useState<GameSlug>(games[0]?.slug || 'fc27');
  const [customGameName, setCustomGameName] = useState('');
  const [modeTag, setModeTag] = useState<MatchFormatTag>('2v2');
  const [venueName, setVenueName] = useState(
    isAr ? 'صالة أرينا برو — المعادي' : 'Arena Pro Lounge — Maadi'
  );
  const [prizePool, setPrizePool] = useState(isAr ? '10,000 ج.م' : '10,000 EGP');
  const [entryFee, setEntryFee] = useState(isAr ? 'مجاني' : 'Free');
  const [feePaymentNote, setFeePaymentNote] = useState('');
  const maxSlots: 32 = 32;
  const [rulesText, setRulesText] = useState('');
  const [openImmediately, setOpenImmediately] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Admin-only Game Rules Editor
  const [selectedGameRuleSlug, setSelectedGameRuleSlug] = useState<GameSlug>(
    games[0]?.slug || 'ctr'
  );
  const selectedRuleGame =
    games.find((g) => g.slug === selectedGameRuleSlug) || games[0];
  const [gameScoringDraft, setGameScoringDraft] = useState(
    selectedRuleGame?.scoringSystem || ''
  );
  const [gameModeDraft, setGameModeDraft] = useState(selectedRuleGame?.modeLabel || '');
  const [gameSummaryDraft, setGameSummaryDraft] = useState(selectedRuleGame?.summary || '');
  const [gameRulesTextDraft, setGameRulesTextDraft] = useState(
    (selectedRuleGame?.rulesHighlights || []).join('\n')
  );
  const [savingGameRules, setSavingGameRules] = useState(false);

  // Shared Managed Tournament Selection
  const [managedTournamentId, setManagedTournamentId] = useState(tournaments[0]?.id || '');
  const managedTournament =
    tournaments.find((t) => t.id === managedTournamentId) || tournaments[0];

  const [editTitle, setEditTitle] = useState(managedTournament?.title || '');
  const [editLocation, setEditLocation] = useState(managedTournament?.venueName || '');
  const [editPrize, setEditPrize] = useState(managedTournament?.prizePool || '');
  const [editEntryFee, setEditEntryFee] = useState(managedTournament?.entryFee || 'مجاني');
  const [editFeePaymentNote, setEditFeePaymentNote] = useState(
    managedTournament?.feePaymentNote || ''
  );
  const [editStatus, setEditStatus] = useState<Tournament['status']>(
    managedTournament?.status || 'open'
  );
  const [editModeTag, setEditModeTag] = useState<MatchFormatTag>(
    managedTournament?.modeTag || '2v2'
  );
  const [editRulesText, setEditRulesText] = useState(
    (managedTournament?.rules || []).join('\n')
  );
  const [savingMeta, setSavingMeta] = useState(false);
  const [updatingFeeParticipantId, setUpdatingFeeParticipantId] = useState<string | null>(null);
  const [feeFilter, setFeeFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [previewReceiptParticipant, setPreviewReceiptParticipant] =
    useState<BracketParticipant | null>(null);

  // 2v2 Partner Assignment (Booking Admin)
  const [pairTargetId, setPairTargetId] = useState('');
  const [pairTeammate, setPairTeammate] = useState('');

  // Matches & AI Results Admin state
  const [activeRoundIndex, setActiveRoundIndex] = useState<number>(0);
  const [adminGroupFilter, setAdminGroupFilter] = useState<string>('المجموعة أ');
  const [adminGroupLegFilter, setAdminGroupLegFilter] = useState<'all' | 'ذهاب' | 'عودة'>('all');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiScheduling, setAiScheduling] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);

  const [aiDirectPrompt, setAiDirectPrompt] = useState('');
  const [aiDirectLoading, setAiDirectLoading] = useState(false);
  const [aiDirectSummary, setAiDirectSummary] = useState<string | null>(null);
  const [autoAiPlaceOnSave, setAutoAiPlaceOnSave] = useState(true);

  const [generatingGroupMatchesMode, setGeneratingGroupMatchesMode] = useState<
    'single' | 'home_away' | null
  >(null);
  const [scheduleDrafts, setScheduleDrafts] = useState<Record<string, string>>({});
  const [scheduleDateTimeDrafts, setScheduleDateTimeDrafts] = useState<
    Record<string, { date: string; time24: string }>
  >({});
  const [savingScheduleId, setSavingScheduleId] = useState<string | null>(null);
  const [notifyingMatchId, setNotifyingMatchId] = useState<string | null>(null);
  const [showEmailPreview, setShowEmailPreview] = useState(false);
  const [copiedEmailHtml, setCopiedEmailHtml] = useState(false);
  const [matchMailtoLinks, setMatchMailtoLinks] = useState<
    Record<string, { name: string; email: string; url: string }[]>
  >({});

  const [scoreDrafts, setScoreDrafts] = useState<
    Record<
      string,
      {
        scoreA: string;
        scoreB: string;
        penaltyA?: string;
        penaltyB?: string;
        winnerId: string;
        tieWinnerId?: string;
      }
    >
  >({});
  const [savingResultId, setSavingResultId] = useState<string | null>(null);
  const [batchScheduleDate, setBatchScheduleDate] = useState<string>(() => getTodayIsoLocal());
  const [batchScheduleTime24, setBatchScheduleTime24] = useState<string>('20:00');
  const [batchScheduleLeg, setBatchScheduleLeg] = useState<'all' | 'ذهاب' | 'عودة'>('all');
  const [batchScheduleOnlyEmpty, setBatchScheduleOnlyEmpty] = useState<boolean>(false);
  const [savingBatchSchedule, setSavingBatchSchedule] = useState<boolean>(false);
  const [knockoutRowDrafts, setKnockoutRowDrafts] = useState<
    Record<number, { date: string; time24: string; leg: 'all' | 'ذهاب' | 'عودة' }>
  >({});
  const [savingKnockoutRoundIdx, setSavingKnockoutRoundIdx] = useState<number | null>(null);

  // Drag-and-Drop state for groups, player slots, and matchup reordering
  const [dragPayload, setDragPayload] = useState<DragPayload>(null);
  const [dragOverGroup, setDragOverGroup] = useState<string | null>(null);
  const [dragOverSlotKey, setDragOverSlotKey] = useState<string | null>(null);
  const [dragOverMatchId, setDragOverMatchId] = useState<string | null>(null);

  const [winnerTournamentId, setWinnerTournamentId] = useState(tournaments[0]?.id || '');
  const [winnerNameInput, setWinnerNameInput] = useState('');
  const [declaring, setDeclaring] = useState(false);

  const clearDragState = () => {
    setDragPayload(null);
    setDragOverGroup(null);
    setDragOverSlotKey(null);
    setDragOverMatchId(null);
  };

  // Sync game rules editor ONLY when switching selected game (prevents 5s polling from wiping Admin drafts)
  useEffect(() => {
    if (selectedRuleGame) {
      setGameScoringDraft(selectedRuleGame.scoringSystem);
      setGameModeDraft(selectedRuleGame.modeLabel);
      setGameSummaryDraft(selectedRuleGame.summary);
      setGameRulesTextDraft((selectedRuleGame.rulesHighlights || []).join('\n'));
    }
  }, [selectedGameRuleSlug]);

  // Sync tournament edit drafts ONLY when Admin switches to a different tournament ID
  useEffect(() => {
    if (managedTournament) {
      setEditTitle(managedTournament.title);
      setEditLocation(managedTournament.venueName);
      setEditPrize(managedTournament.prizePool);
      setEditEntryFee(managedTournament.entryFee || (isAr ? 'مجاني' : 'Free'));
      setEditFeePaymentNote(managedTournament.feePaymentNote || '');
      setEditStatus(managedTournament.status);
      setEditModeTag(managedTournament.modeTag);
      setEditRulesText((managedTournament.rules || []).join('\n'));
      setAiDirectSummary(managedTournament.lastAiMatchupSummary || null);

      const nextSchedules: Record<string, string> = {};
      const nextDateTimes: Record<string, { date: string; time24: string }> = {};
      const nextScores: Record<
        string,
        {
          scoreA: string;
          scoreB: string;
          penaltyA?: string;
          penaltyB?: string;
          winnerId: string;
          tieWinnerId?: string;
        }
      > = {};
      for (const r of managedTournament.rounds) {
        for (const m of r.matches) {
          nextSchedules[m.id] =
            m.scheduledAt && m.scheduledAt !== 'لم يتحدد' ? m.scheduledAt : '';
          const t24 = to24HourFromPeriod(m.scheduledTime, m.scheduledPeriod);
          nextDateTimes[m.id] = {
            date: m.scheduledDate || '',
            time24: t24
              ? `${String(t24.hour24).padStart(2, '0')}:${String(t24.minute).padStart(2, '0')}`
              : '',
          };
          nextScores[m.id] = {
            scoreA: m.scoreA !== null ? String(m.scoreA) : '',
            scoreB: m.scoreB !== null ? String(m.scoreB) : '',
            penaltyA:
              m.penaltyA !== undefined && m.penaltyA !== null ? String(m.penaltyA) : '',
            penaltyB:
              m.penaltyB !== undefined && m.penaltyB !== null ? String(m.penaltyB) : '',
            winnerId: m.winnerId || '',
            tieWinnerId: m.tieWinnerId || '',
          };
        }
      }
      setScheduleDrafts(nextSchedules);
      setScheduleDateTimeDrafts(nextDateTimes);
      setScoreDrafts(nextScores);
      const tGroups = getGroupsForTournament(managedTournament);
      setAdminGroupFilter(tGroups[0] || 'all');
      setAdminGroupLegFilter('all');
    }
  }, [managedTournament?.id]);

  // Add newly created match keys without overwriting existing Admin drafts during polling
  useEffect(() => {
    if (!managedTournament) return;
    setScheduleDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const r of managedTournament.rounds) {
        for (const m of r.matches) {
          if (!(m.id in next)) {
            next[m.id] =
              m.scheduledAt && m.scheduledAt !== 'لم يتحدد' ? m.scheduledAt : '';
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
    setScheduleDateTimeDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const r of managedTournament.rounds) {
        for (const m of r.matches) {
          if (!(m.id in next)) {
            const t24 = to24HourFromPeriod(m.scheduledTime, m.scheduledPeriod);
            next[m.id] = {
              date: m.scheduledDate || '',
              time24: t24
                ? `${String(t24.hour24).padStart(2, '0')}:${String(t24.minute).padStart(2, '0')}`
                : '',
            };
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
    setScoreDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const r of managedTournament.rounds) {
        for (const m of r.matches) {
          const existing = next[m.id];
          if (!existing) {
            next[m.id] = {
              scoreA: m.scoreA !== null ? String(m.scoreA) : '',
              scoreB: m.scoreB !== null ? String(m.scoreB) : '',
              penaltyA:
                m.penaltyA !== undefined && m.penaltyA !== null ? String(m.penaltyA) : '',
              penaltyB:
                m.penaltyB !== undefined && m.penaltyB !== null ? String(m.penaltyB) : '',
              winnerId: m.winnerId || '',
              tieWinnerId: m.tieWinnerId || '',
            };
            changed = true;
          } else if (
            m.status === 'completed' &&
            m.scoreA !== null &&
            m.scoreB !== null &&
            existing.scoreA === '' &&
            existing.scoreB === ''
          ) {
            next[m.id] = {
              scoreA: String(m.scoreA),
              scoreB: String(m.scoreB),
              penaltyA:
                m.penaltyA !== undefined && m.penaltyA !== null ? String(m.penaltyA) : '',
              penaltyB:
                m.penaltyB !== undefined && m.penaltyB !== null ? String(m.penaltyB) : '',
              winnerId: m.winnerId || '',
              tieWinnerId: m.tieWinnerId || '',
            };
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [managedTournament?.rounds]);

  useEffect(() => {
    if (tournaments.length > 0 && !tournaments.some((t) => t.id === winnerTournamentId)) {
      setWinnerTournamentId(tournaments[0].id);
    }
    if (tournaments.length > 0 && !tournaments.some((t) => t.id === managedTournamentId)) {
      setManagedTournamentId(tournaments[0].id);
    }
  }, [tournaments, winnerTournamentId, managedTournamentId]);

  if (!isAdmin) {
    return (
      <div className="max-w-lg mx-auto py-12">
        <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/30 flex items-center justify-center text-[#D4FF00]">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">
                {isAr ? 'دخول الإدارة عبر Gmail المعتمد' : 'Verified Gmail Admin Access'}
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                {isAr
                  ? 'لوحة الإدارة متاحة فقط لحسابات Gmail المصرح لها من المالك.'
                  : 'Admin access is strictly restricted to owner-authorized Gmail accounts.'}
              </p>
            </div>
          </div>

          <div className="bg-[#070811] border border-white/[0.08] rounded-xl p-4 text-xs text-slate-300 space-y-1.5">
            <div>
              {isAr
                ? 'سجّل الدخول بحساب Google / Gmail المعتمد لفتح لوحة الإدارة وإدارة اللاعبين.'
                : 'Sign in with an authorized Google / Gmail account to unlock the Admin Dashboard.'}
            </div>
          </div>

          {onGoogleSignIn && (
            <button
              type="button"
              disabled={signingInAdmin}
              onClick={async () => {
                setSigningInAdmin(true);
                try {
                  await onGoogleSignIn();
                } finally {
                  setSigningInAdmin(false);
                }
              }}
              className="w-full min-h-[48px] rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-700 text-[#070811] font-bold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>
                {signingInAdmin
                  ? isAr
                    ? 'جاري تسجيل الدخول...'
                    : 'Signing in...'
                  : isAr
                  ? 'تسجيل الدخول عبر Google Admin'
                  : 'Sign In with Admin Gmail'}
              </span>
            </button>
          )}
        </section>
      </div>
    );
  }

  const fullCapacityTournaments = tournaments.filter((t) => t.registeredCount >= t.maxSlots);

  // Collect all unique Round 1 participants for the selected tournament
  const round0 = managedTournament?.rounds[0];
  const seenParticipantIds = new Set<string>();
  const allRound0Participants: BracketParticipant[] = [];
  if (round0) {
    round0.matches.forEach((m) => {
      if (m.participantA && !seenParticipantIds.has(m.participantA.id)) {
        seenParticipantIds.add(m.participantA.id);
        allRound0Participants.push(m.participantA);
      }
      if (m.participantB && !seenParticipantIds.has(m.participantB.id)) {
        seenParticipantIds.add(m.participantB.id);
        allRound0Participants.push(m.participantB);
      }
    });
  }

  const managedActiveGroups = managedTournament
    ? getGroupsForTournament(managedTournament)
    : [];
  const activeRound =
    managedTournament?.rounds[activeRoundIndex] || managedTournament?.rounds[0];
  const standingsByGroup = managedTournament
    ? computeGroupStandings(managedTournament)
    : ({} as ReturnType<typeof computeGroupStandings>);

  const handleCreate = async () => {
    if (!title.trim()) return;
    if (gameSlug === 'custom' && !customGameName.trim()) return;
    setCreating(true);
    try {
      await onCreateTournament({
        title: title.trim(),
        gameSlug,
        customGameName: gameSlug === 'custom' ? customGameName.trim() : undefined,
        modeTag,
        venueName,
        prizePool,
        entryFee: entryFee.trim() || (isAr ? 'مجاني' : 'Free'),
        feePaymentNote: feePaymentNote.trim() || undefined,
        maxSlots,
        rulesText,
        openImmediately,
      });
      setTitle('');
      setCustomGameName('');
      setEntryFee(isAr ? 'مجاني' : 'Free');
      setFeePaymentNote('');
      setRulesText('');
      setOpenImmediately(false);
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async (tournamentId: string) => {
    setDeletingId(tournamentId);
    try {
      await onDeleteTournament(tournamentId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveMeta = async () => {
    if (!managedTournament) return;
    setSavingMeta(true);
    try {
      await onUpdateTournamentMeta(managedTournament.id, {
        title: editTitle,
        venueName: editLocation,
        prizePool: editPrize,
        entryFee: editEntryFee.trim() || (isAr ? 'مجاني' : 'Free'),
        feePaymentNote: editFeePaymentNote.trim(),
        status: editStatus,
        modeTag: editModeTag,
        rulesText: editRulesText,
      });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSaveGameRules = async () => {
    if (!selectedRuleGame) return;
    setSavingGameRules(true);
    try {
      await onUpdateGameRules(selectedRuleGame.slug, {
        rulesText: gameRulesTextDraft,
        summary: gameSummaryDraft,
        scoringSystem: gameScoringDraft,
        modeLabel: gameModeDraft,
      });
    } finally {
      setSavingGameRules(false);
    }
  };

  const handleDeclare = async () => {
    if (!winnerTournamentId || !winnerNameInput.trim()) return;
    setDeclaring(true);
    try {
      await onDeclareWinner(winnerTournamentId, winnerNameInput);
      setWinnerNameInput('');
    } finally {
      setDeclaring(false);
    }
  };

  const openMatchesAdminFor = (tournamentId: string, roundIdx = 0) => {
    setManagedTournamentId(tournamentId);
    setActiveRoundIndex(roundIdx);
    setAdminSection('matches');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-7 pb-8">
      {/* Header + Lock Admin */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white flex items-center gap-2.5">
            <Shield className="w-6 h-6 text-[#D4FF00]" />
            <span>
              {isAr
                ? 'لوحة تحكم الليدر — أرينا برو'
                : 'Leader Control Panel — Arena Pro'}
            </span>
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {isAr
              ? 'إدارة الحجز والتسجيل، إدارة الماتشات، سكان الـ QR، ودليل أرقام واتساب اللاعبين.'
              : 'Booking & Registration, Matches & AI Results, QR Check-In, and Players WhatsApp Directory.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onLockAdmin}
          className="min-h-[44px] px-4 rounded-xl border border-white/15 hover:border-rose-500/40 text-xs font-semibold text-slate-200 hover:text-rose-200 flex items-center gap-2 self-start sm:self-auto whitespace-nowrap transition-colors"
        >
          <Lock className="w-4 h-4" />
          <span>{isAr ? 'قفل لوحة الإدارة' : 'Lock Admin Panel'}</span>
        </button>
      </div>

      {/* Global Platform Maintenance Mode Toggle (Accessible to all authorized Admins) */}
      {onToggleMaintenanceMode && (
        <div
          className={`rounded-2xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
            maintenanceMode
              ? 'bg-rose-950/35 border-rose-500/45'
              : 'bg-[#0E1222] border-white/[0.08]'
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                maintenanceMode
                  ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                  : 'bg-[#22D3EE]/10 border-[#22D3EE]/35 text-[#22D3EE]'
              }`}
            >
              <Wrench className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-white">
                  {isAr ? 'وضع الصيانة الشامل (إغلاق المنصة)' : 'Global Maintenance Mode'}
                </h2>
                <span
                  className={`text-[10px] font-black px-2 py-0.5 rounded-md border ${
                    maintenanceMode
                      ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                      : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  }`}
                >
                  {maintenanceMode
                    ? isAr
                      ? 'مُفعّل — مغلق على اللاعبين'
                      : 'ACTIVE — Closed to Players'
                    : isAr
                    ? 'متاح للجميع الآن'
                    : 'LIVE — Open to Everyone'}
                </span>
                {maintenanceMode && maintenanceEndsAtMs > 0 && (
                  <span
                    dir="ltr"
                    className="text-[11px] font-mono-num font-black px-2 py-0.5 rounded-md bg-[#070811] border border-[#22D3EE]/50 text-[#22D3EE] inline-flex items-center gap-1"
                  >
                    <Clock className="w-3 h-3" />
                    {formatHms(adminRemainingMs)}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {isAr
                  ? 'عند التفعيل، يتم إغلاق الموقع بالكامل أمام الجميع وتظهر ساعة العد التنازلي على اليسار مع شاشة الصيانة، ثم يفتح الموقع تلقائياً باللوجو عند انتهاء الوقت.'
                  : 'When enabled, the platform is locked for everyone with the countdown clock on the left, and automatically reopens with the logo reveal when the timer hits zero.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {maintenanceMode && (
              <button
                type="button"
                disabled={togglingMaintenance}
                onClick={() => {
                  setMaintModalStep('timer');
                  setShowMaintCountdownModal(true);
                }}
                className="min-h-[44px] px-4 rounded-xl border border-[#22D3EE]/45 bg-[#22D3EE]/10 hover:bg-[#22D3EE]/20 text-[#22D3EE] text-xs font-extrabold flex items-center gap-1.5 transition-colors"
              >
                <Clock className="w-4 h-4" />
                <span>{isAr ? 'تعديل العد التنازلي' : 'Set Timer'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={togglingMaintenance}
              onClick={async () => {
                if (!maintenanceMode) {
                  setMaintModalStep('timer');
                  setShowMaintCountdownModal(true);
                  return;
                }
                setTogglingMaintenance(true);
                try {
                  await onToggleMaintenanceMode(false, { durationMs: 0 });
                } finally {
                  setTogglingMaintenance(false);
                }
              }}
              className={`min-h-[44px] px-5 rounded-xl text-xs font-black flex items-center justify-center gap-2 shrink-0 transition-colors ${
                maintenanceMode
                  ? 'bg-emerald-400 hover:bg-emerald-300 text-[#070811] shadow-lg shadow-emerald-500/20'
                  : 'bg-rose-500 hover:bg-rose-400 text-white shadow-lg shadow-rose-500/20'
              }`}
            >
              <Wrench className="w-4 h-4" />
              <span>
                {togglingMaintenance
                  ? isAr
                    ? 'جاري التحديث...'
                    : 'Updating...'
                  : maintenanceMode
                  ? isAr
                    ? 'إنهاء الصيانة وفتح الموقع'
                    : 'Disable Maintenance & Reopen'
                  : isAr
                  ? 'تفعيل وضع الصيانة (إغلاق)'
                  : 'Enable Maintenance Mode'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Maintenance Countdown & Left-Side Prompt Modal */}
      {showMaintCountdownModal && onToggleMaintenanceMode && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (togglingMaintenance) return;
            setShowMaintCountdownModal(false);
            setMaintModalStep('timer');
          }}
        >
          <div
            dir={isAr ? 'rtl' : 'ltr'}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#0E1222] border border-[#22D3EE]/40 p-5 sm:p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    {maintModalStep === 'untimed_left_prompt'
                      ? isAr
                        ? 'هل عايز يبقى في حاجة على الشمال ولا لا؟'
                        : 'Want anything on the left side?'
                      : isAr
                      ? 'تحديد مدة العد التنازلي لإغلاق الموقع'
                      : 'Set Maintenance Countdown'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {maintModalStep === 'untimed_left_prompt'
                      ? isAr
                        ? 'مفيش عد تنازلي محدد — اختار تحط لعبة PAC-MAN على الشمال أو تخلي الشاشة بدون حاجة.'
                        : 'No fixed countdown timer — choose whether to show the playable PAC-MAN game on the left or leave it empty.'
                      : isAr
                      ? 'حدد الوقت الذي سيتعد تنازلياً حتى إعادة فتح الموقع'
                      : 'Choose how long the countdown clock runs before reopening'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={togglingMaintenance}
                onClick={() => {
                  setShowMaintCountdownModal(false);
                  setMaintModalStep('timer');
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {maintModalStep === 'timer' ? (
              <>
                {/* Quick Presets */}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold text-slate-300">
                    {isAr ? 'اختيار سريع' : 'Quick Presets'}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { labelAr: '1 دقيقة', labelEn: '1 min', h: 0, m: 1, s: 0 },
                      { labelAr: '5 دقائق', labelEn: '5 mins', h: 0, m: 5, s: 0 },
                      { labelAr: '15 دقيقة', labelEn: '15 mins', h: 0, m: 15, s: 0 },
                      { labelAr: '30 دقيقة', labelEn: '30 mins', h: 0, m: 30, s: 0 },
                      { labelAr: '1 ساعة', labelEn: '1 hour', h: 1, m: 0, s: 0 },
                      { labelAr: '2 ساعة', labelEn: '2 hours', h: 2, m: 0, s: 0 },
                    ].map((preset) => {
                      const selected =
                        maintHours === preset.h &&
                        maintMinutes === preset.m &&
                        maintSeconds === preset.s;
                      return (
                        <button
                          key={preset.labelEn}
                          type="button"
                          onClick={() => {
                            setMaintHours(preset.h);
                            setMaintMinutes(preset.m);
                            setMaintSeconds(preset.s);
                          }}
                          className={`py-2 px-2.5 rounded-xl border text-xs font-extrabold transition-colors ${
                            selected
                              ? 'bg-[#D4FF00] text-[#070811] border-[#D4FF00]'
                              : 'bg-[#070811] text-slate-200 border-white/10 hover:border-[#22D3EE]/50'
                          }`}
                        >
                          {isAr ? preset.labelAr : preset.labelEn}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Hours / Minutes / Seconds */}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold text-slate-300">
                    {isAr ? 'أو حدد المدة يدوياً' : 'Or Set Custom Duration'}
                  </div>
                  <div dir="ltr" className="grid grid-cols-3 gap-2.5">
                    <label className="bg-[#070811] border border-white/10 rounded-xl p-2.5 text-center space-y-1">
                      <span className="block text-[10px] font-bold text-slate-400">
                        {isAr ? 'ساعات' : 'HOURS'}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={72}
                        value={maintHours}
                        onChange={(e) =>
                          setMaintHours(Math.max(0, Math.min(72, Number(e.target.value) || 0)))
                        }
                        className="w-full bg-transparent text-center font-mono-num text-lg font-black text-[#22D3EE] focus:outline-none"
                      />
                    </label>
                    <label className="bg-[#070811] border border-white/10 rounded-xl p-2.5 text-center space-y-1">
                      <span className="block text-[10px] font-bold text-slate-400">
                        {isAr ? 'دقائق' : 'MINS'}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={59}
                        value={maintMinutes}
                        onChange={(e) =>
                          setMaintMinutes(Math.max(0, Math.min(59, Number(e.target.value) || 0)))
                        }
                        className="w-full bg-transparent text-center font-mono-num text-lg font-black text-[#F02E97] focus:outline-none"
                      />
                    </label>
                    <label className="bg-[#070811] border border-white/10 rounded-xl p-2.5 text-center space-y-1">
                      <span className="block text-[10px] font-bold text-slate-400">
                        {isAr ? 'ثواني' : 'SECS'}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={59}
                        value={maintSeconds}
                        onChange={(e) =>
                          setMaintSeconds(Math.max(0, Math.min(59, Number(e.target.value) || 0)))
                        }
                        className="w-full bg-transparent text-center font-mono-num text-lg font-black text-[#D4FF00] focus:outline-none"
                      />
                    </label>
                  </div>
                </div>

                {/* Live Preview */}
                <div className="rounded-xl bg-[#070811] border border-white/10 px-3.5 py-2.5 flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    {isAr ? 'العد التنازلي سيبدأ من:' : 'Countdown starts at:'}
                  </span>
                  <span dir="ltr" className="font-mono-num font-black text-base text-[#22D3EE]">
                    {`${String(maintHours).padStart(2, '0')}:${String(maintMinutes).padStart(2, '0')}:${String(maintSeconds).padStart(2, '0')}`}
                  </span>
                </div>

                {/* Actions */}
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    disabled={
                      togglingMaintenance || maintHours * 3600 + maintMinutes * 60 + maintSeconds <= 0
                    }
                    onClick={async () => {
                      const totalSec = maintHours * 3600 + maintMinutes * 60 + maintSeconds;
                      if (totalSec <= 0) return;
                      setTogglingMaintenance(true);
                      try {
                        await onToggleMaintenanceMode(true, {
                          durationMs: totalSec * 1000,
                          showPacman: false,
                        });
                        setShowMaintCountdownModal(false);
                        setMaintModalStep('timer');
                      } finally {
                        setTogglingMaintenance(false);
                      }
                    }}
                    className="w-full min-h-[44px] rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-2 shadow-lg shadow-rose-500/20 transition-colors"
                  >
                    <Wrench className="w-4 h-4" />
                    <span>
                      {togglingMaintenance
                        ? isAr
                          ? 'جاري إغلاق الموقع...'
                          : 'Locking Site...'
                        : maintenanceMode
                        ? isAr
                          ? 'تحديث العد التنازلي'
                          : 'Update Countdown'
                        : isAr
                        ? 'إغلاق الموقع وبدء العد التنازلي'
                        : 'Close Site & Start Countdown'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={togglingMaintenance}
                    onClick={() => setMaintModalStep('untimed_left_prompt')}
                    className="w-full min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 text-xs font-bold transition-colors"
                  >
                    {isAr ? 'إغلاق بدون عد تنازلي محدد' : 'Close Without Fixed Timer'}
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-3 pt-1">
                <button
                  type="button"
                  disabled={togglingMaintenance}
                  onClick={async () => {
                    setTogglingMaintenance(true);
                    try {
                      await onToggleMaintenanceMode(true, {
                        durationMs: 0,
                        showPacman: true,
                      });
                      setShowMaintCountdownModal(false);
                      setMaintModalStep('timer');
                    } finally {
                      setTogglingMaintenance(false);
                    }
                  }}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:opacity-50 text-[#070811] text-xs font-black flex items-center justify-center gap-2 shadow-lg transition-colors"
                >
                  <span>
                    {togglingMaintenance
                      ? isAr
                        ? 'جاري إغلاق الموقع...'
                        : 'Locking Site...'
                      : isAr
                      ? 'أيوة، حط لعبة PAC-MAN على الشمال'
                      : 'Yes, Show Playable PAC-MAN on Left'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={togglingMaintenance}
                  onClick={async () => {
                    setTogglingMaintenance(true);
                    try {
                      await onToggleMaintenanceMode(true, {
                        durationMs: 0,
                        showPacman: false,
                      });
                      setShowMaintCountdownModal(false);
                      setMaintModalStep('timer');
                    } finally {
                      setTogglingMaintenance(false);
                    }
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#070811] hover:bg-white/10 border border-white/15 disabled:opacity-50 text-slate-200 text-xs font-bold flex items-center justify-center transition-colors"
                >
                  {isAr
                    ? 'لأ، بدون حاجة (شاشة الصيانة فقط)'
                    : 'No, Nothing on Left (Maintenance Screen Only)'}
                </button>

                <button
                  type="button"
                  disabled={togglingMaintenance}
                  onClick={() => setMaintModalStep('timer')}
                  className="w-full min-h-[36px] rounded-xl text-slate-400 hover:text-white text-xs font-bold transition-colors"
                >
                  {isAr ? 'رجوع لاختيار عد تنازلي' : 'Back to Countdown Timer'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Dedicated 4-Section Switcher */}
      <div
        role="tablist"
        aria-label={isAr ? 'أقسام لوحة الإدارة' : 'Admin Dashboard Sections'}
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 bg-[#0E1222] border border-white/[0.08] rounded-2xl p-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={adminSection === 'booking'}
          onClick={() => setAdminSection('booking')}
          className={`min-h-[54px] px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-start transition-colors ${
            adminSection === 'booking'
              ? 'bg-[#D4FF00] text-[#070811]'
              : 'bg-[#070811] text-slate-300 hover:text-white border border-white/[0.06]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Ticket className="w-5 h-5 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                {isAr ? '1. إدارة الحجز والتسجيل' : '1. Booking & Registration'}
              </div>
              <div
                className={`text-[11px] truncate ${
                  adminSection === 'booking' ? 'text-[#070811]/80 font-medium' : 'text-slate-400'
                }`}
              >
                {isAr
                  ? 'البطولات وصلاحيات الأدمن (Gmail)'
                  : 'Tournaments & Admin Gmail access'}
              </div>
            </div>
          </div>
          <span
            className={`text-xs font-mono-num font-bold px-2.5 py-1 rounded-lg shrink-0 ${
              adminSection === 'booking'
                ? 'bg-[#070811]/15 text-[#070811]'
                : 'bg-white/5 text-[#D4FF00]'
            }`}
          >
            {tournaments.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={adminSection === 'matches'}
          onClick={() => setAdminSection('matches')}
          className={`min-h-[54px] px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-start transition-colors ${
            adminSection === 'matches'
              ? 'bg-[#D4FF00] text-[#070811]'
              : 'bg-[#070811] text-slate-300 hover:text-white border border-white/[0.06]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Swords className="w-5 h-5 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                {isAr ? '2. إدارة الماتشات والنتائج' : '2. Matches & Results'}
              </div>
              <div
                className={`text-[11px] truncate ${
                  adminSection === 'matches' ? 'text-[#070811]/80 font-medium' : 'text-slate-400'
                }`}
              >
                {isAr
                  ? 'المجموعات، الماتشات، المواعيد'
                  : 'Groups, knockouts & schedules'}
              </div>
            </div>
          </div>
          <span
            className={`text-xs font-mono-num font-bold px-2.5 py-1 rounded-lg shrink-0 ${
              adminSection === 'matches'
                ? 'bg-[#070811]/15 text-[#070811]'
                : 'bg-emerald-500/15 text-emerald-400'
            }`}
          >
            {fullCapacityTournaments.length > 0
              ? isAr
                ? `${fullCapacityTournaments.length} مكتمل`
                : `${fullCapacityTournaments.length} Full`
              : isAr
              ? `${tournaments.length} بطولة`
              : `${tournaments.length} Live`}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={adminSection === 'checkin'}
          onClick={() => setAdminSection('checkin')}
          className={`min-h-[54px] px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-start transition-colors ${
            adminSection === 'checkin'
              ? 'bg-[#D4FF00] text-[#070811]'
              : 'bg-[#070811] text-slate-300 hover:text-white border border-white/[0.06]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <QrCode className="w-5 h-5 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                {isAr ? '3. سكان الحضور (QR)' : '3. QR Check-In'}
              </div>
              <div
                className={`text-[11px] truncate ${
                  adminSection === 'checkin' ? 'text-[#070811]/80 font-medium' : 'text-slate-400'
                }`}
              >
                {isAr
                  ? 'مسح QR: ONE READY / TEAM READY'
                  : 'Scan QR: ONE / TEAM READY'}
              </div>
            </div>
          </div>
          <span
            className={`text-xs font-mono-num font-bold px-2.5 py-1 rounded-lg shrink-0 ${
              adminSection === 'checkin'
                ? 'bg-[#070811]/15 text-[#070811]'
                : 'bg-[#22D3EE]/15 text-[#22D3EE]'
            }`}
          >
            {(() => {
              const readyCount = allRound0Participants.filter(
                (p) =>
                  getTeamCheckInSummary(p, managedTournament?.modeTag).status === 'team_ready'
              ).length;
              return isAr ? `${readyCount} جاهز` : `${readyCount} Ready`;
            })()}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={adminSection === 'players'}
          onClick={() => setAdminSection('players')}
          className={`min-h-[54px] px-4 py-3 rounded-xl flex items-center justify-between gap-3 text-start transition-colors ${
            adminSection === 'players'
              ? 'bg-[#D4FF00] text-[#070811]'
              : 'bg-[#070811] text-slate-300 hover:text-white border border-white/[0.06]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Phone className="w-5 h-5 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">
                {isAr ? '4. أرقام اللاعبين (واتساب)' : '4. Players & WhatsApp'}
              </div>
              <div
                className={`text-[11px] truncate ${
                  adminSection === 'players' ? 'text-[#070811]/80 font-medium' : 'text-slate-400'
                }`}
              >
                {isAr
                  ? 'الأسماء ثلاثي وأرقام الواتساب و Gmail'
                  : 'Triple names, WhatsApp & Gmail'}
              </div>
            </div>
          </div>
          <span
            className={`text-xs font-mono-num font-bold px-2.5 py-1 rounded-lg shrink-0 ${
              adminSection === 'players'
                ? 'bg-[#070811]/15 text-[#070811]'
                : 'bg-emerald-500/15 text-emerald-300'
            }`}
          >
            {playersDirectory.length}
          </span>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* SECTION 1: BOOKING & REGISTRATION ADMIN                               */}
      {/* ===================================================================== */}
      {adminSection === 'booking' && (
        <div className="space-y-6">
          {/* Booking Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5">
              <div className="text-xs text-slate-400">
                {isAr ? 'إجمالي البطولات' : 'Total Tournaments'}
              </div>
              <div className="text-2xl font-bold text-white mt-1.5 tabular-nums">
                {tournaments.length}
              </div>
            </div>
            <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5">
              <div className="text-xs text-slate-400">
                {isAr ? 'بطولات مفتوحة للحجز' : 'Open for Booking'}
              </div>
              <div className="text-2xl font-bold text-emerald-400 mt-1.5 tabular-nums">
                {tournaments.filter((t) => t.registrationOpen).length}
              </div>
            </div>
            <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5">
              <div className="text-xs text-slate-400">
                {isAr
                  ? 'بطولات اكتمل عددها (في إدارة الماتشات)'
                  : 'Full Capacity (Ready in Matches Admin)'}
              </div>
              <div className="text-2xl font-bold text-[#D4FF00] mt-1.5 tabular-nums">
                {fullCapacityTournaments.length}
              </div>
            </div>
          </div>

          {/* Manual Registration Lock / Unlock Switchboard */}
          <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Ticket className="w-4 h-4 text-[#D4FF00]" />
                <span>
                  {isAr
                    ? 'إدارة الحجز والتسجيل ("سجل الآن")'
                    : 'Registration Switchboard ("Register Now")'}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isAr
                  ? 'تبدأ أي بطولة جديدة بحالة (التسجيل مغلق). وعندما يكتمل عدد المقاعد تلقائياً، تُغلق بطاقة الحجز وتُفتح البطولة وماتشاتها في قسم «إدارة الماتشات والنتائج».'
                  : 'New tournaments start closed by default. Once slots fill up, booking closes automatically and matches unlock in the Matches & Results panel.'}
              </p>
            </div>

            {tournaments.length === 0 ? (
              <div className="bg-[#070811] border border-white/[0.08] rounded-xl p-5 text-center text-xs text-slate-400">
                {isAr
                  ? 'لا توجد بطولات حالياً — أنشئ بطولة جديدة من النموذج بالأسفل ثم اضغط "فتح التسجيل".'
                  : 'No tournaments yet — create a tournament below and click "Open Booking".'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {tournaments.map((t) => {
                  const isFull = t.registeredCount >= t.maxSlots;
                  const gameObj = games.find((g) => g.slug === t.gameSlug);
                  const gameDisplay =
                    t.customGameName ||
                    (gameObj ? translateGameInfo(gameObj, lang).displayName : t.gameSlug);
                  const isConfirmingDelete = confirmDeleteId === t.id;
                  const isDeletingThis = deletingId === t.id;
                  return (
                    <div
                      key={t.id}
                      className="bg-[#070811] border border-white/[0.08] rounded-xl p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-white truncate">
                            {t.title}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                            <span className="text-[#D4FF00]">{gameDisplay}</span>
                            <span>·</span>
                            <span>{t.modeTag}</span>
                            <span>·</span>
                            <span className="font-mono-num text-white">
                              {isAr
                                ? `${t.registeredCount}/${t.maxSlots} مقعد`
                                : `${t.registeredCount}/${t.maxSlots} slots`}
                            </span>
                            <span>·</span>
                            <span
                              className={`font-semibold ${
                                isFreeEntryFee(t.entryFee) ? 'text-emerald-300' : 'text-amber-300'
                              }`}
                            >
                              {isAr ? 'الاشتراك:' : 'Fee:'}{' '}
                              {formatTeamEntryFeeBreakdown(t.entryFee, t.modeTag, isAr)}
                            </span>
                          </div>
                        </div>

                        <span
                          className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                            isFull
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : t.registrationOpen
                              ? 'bg-[#D4FF00]/15 text-[#22D3EE] border border-[#D4FF00]/30'
                              : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                          }`}
                        >
                          {isFull
                            ? isAr
                              ? 'اكتمل العدد'
                              : 'Full'
                            : t.registrationOpen
                            ? isAr
                              ? 'الحجز مفتوح'
                              : 'Open'
                            : isAr
                            ? 'الحجز مغلق'
                            : 'Closed'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateTournamentMeta(t.id, {
                              registrationOpen: !t.registrationOpen,
                            })
                          }
                          className={`min-h-[40px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                            t.registrationOpen
                              ? 'bg-rose-500/15 border border-rose-500/40 text-rose-200 hover:bg-rose-500/25'
                              : 'bg-emerald-500 text-[#070811] hover:bg-emerald-400'
                          }`}
                        >
                          {t.registrationOpen ? (
                            <>
                              <Lock className="w-3.5 h-3.5" />
                              <span>{isAr ? 'إغلاق الحجز' : 'Close Booking'}</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="w-3.5 h-3.5" />
                              <span>{isAr ? 'فتح الحجز (سجل الآن)' : 'Open Booking'}</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => openMatchesAdminFor(t.id, 0)}
                          className="min-h-[40px] px-3.5 rounded-lg border border-[#D4FF00]/40 text-[#22D3EE] hover:bg-[#D4FF00]/10 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Swords className="w-3.5 h-3.5" />
                          <span>{isAr ? 'فتح في إدارة الماتشات' : 'Open Matches Admin'}</span>
                        </button>

                        {isFull && (
                          <button
                            type="button"
                            onClick={() =>
                              onCreateTournament({
                                title: isAr
                                  ? `${t.title} — جولة جديدة`
                                  : `${t.title} — New Edition`,
                                gameSlug: t.gameSlug,
                                customGameName: t.customGameName,
                                modeTag: t.modeTag,
                                venueName: t.venueName,
                                prizePool: t.prizePool,
                                entryFee: t.entryFee,
                                feePaymentNote: t.feePaymentNote,
                                maxSlots: t.maxSlots,
                                rulesText: t.rules.join('\n'),
                              })
                            }
                            className="min-h-[40px] px-3 rounded-lg border border-white/15 hover:border-white/30 text-xs text-white font-medium whitespace-nowrap"
                          >
                            {isAr ? '+ فتح حجز جديد لنفس اللعبة' : '+ New Booking for Same Game'}
                          </button>
                        )}

                        {!isConfirmingDelete ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(t.id)}
                            className="min-h-[40px] px-3 rounded-lg border border-rose-500/35 text-rose-300 hover:bg-rose-500/15 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{isAr ? 'حذف البطولة' : 'Delete'}</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/40 rounded-lg px-2 py-1">
                            <span className="text-[11px] font-bold text-rose-200 px-1">
                              {isAr ? 'تأكيد الحذف؟' : 'Confirm?'}
                            </span>
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => handleConfirmDelete(t.id)}
                              className="min-h-[30px] px-2.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold whitespace-nowrap"
                            >
                              {isDeletingThis
                                ? isAr
                                  ? 'جاري الحذف...'
                                  : 'Deleting...'
                                : isAr
                                ? 'نعم، احذف'
                                : 'Yes, Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[30px] px-2 rounded-md border border-white/15 text-[11px] text-slate-300 hover:text-white"
                            >
                              {isAr ? 'إلغاء' : 'Cancel'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Create New Tournament + Edit Venue & Prize */}
            <div className="lg:col-span-7 space-y-6">
              <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 space-y-4">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <PlusCircle className="w-5 h-5 text-[#D4FF00]" />
                  <span>
                    {isAr
                      ? 'إنشاء بطولة جديدة للحجز (بتحديد المكان والجائزة)'
                      : 'Create New Tournament (Venue & Prize)'}
                  </span>
                </h2>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {isAr ? 'اسم البطولة' : 'Tournament Title'}
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={
                        isAr
                          ? 'مثال: بطولة أرينا برو 2v2 — FC 27'
                          : 'e.g., Arena Pro 2v2 Cup — FC 27'
                      }
                      className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#D4FF00]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'اللعبة' : 'Game'}
                      </label>
                      <select
                        value={gameSlug}
                        onChange={(e) => setGameSlug(e.target.value as GameSlug)}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-2.5 text-xs text-white"
                      >
                        {games.map((g) => (
                          <option key={g.slug} value={g.slug}>
                            {translateGameInfo(g, lang).displayName}
                          </option>
                        ))}
                        <option value="custom">
                          {isAr ? 'أخرى (لعبة مخصصة)' : 'Other (Custom Game)'}
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'النظام' : 'Format'}
                      </label>
                      <select
                        value={modeTag}
                        onChange={(e) => setModeTag(e.target.value as MatchFormatTag)}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-2.5 text-xs text-white"
                      >
                        <option value="1v1">{isAr ? '1v1 فردي' : '1v1 Solo'}</option>
                        <option value="2v2">{isAr ? '2v2 ثنائيات' : '2v2 Duos'}</option>
                        <option value="4v4">{isAr ? '4v4 فرق' : '4v4 Squads'}</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'نظام المجموعات' : 'Group Format'}
                      </label>
                      <div className="w-full min-h-[44px] bg-[#070811] border border-[#22D3EE]/35 rounded-xl px-3 flex items-center justify-between text-xs font-bold text-[#22D3EE]">
                        <span>
                          {isAr
                            ? '8 مجموعات × 4 فرق (32)'
                            : '8 Groups × 4 Teams (32)'}
                        </span>
                        <span className="text-[10px] text-[#D4FF00] font-mono-num">
                          {isAr ? '← دور الـ 16' : '→ R16'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {gameSlug === 'custom' && (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'اسم اللعبة المخصصة' : 'Custom Game Name'}
                      </label>
                      <input
                        type="text"
                        value={customGameName}
                        onChange={(e) => setCustomGameName(e.target.value)}
                        placeholder={
                          isAr
                            ? 'مثال: Valorant أو Rocket League أو شطرنج'
                            : 'e.g., Valorant, Rocket League, Chess'
                        }
                        className="w-full min-h-[44px] bg-[#070811] border border-[#22D3EE]/40 rounded-xl px-3.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#D4FF00]"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'المكان' : 'Venue'}
                      </label>
                      <input
                        type="text"
                        value={venueName}
                        onChange={(e) => setVenueName(e.target.value)}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#D4FF00]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'الجائزة' : 'Prize Pool'}
                      </label>
                      <input
                        type="text"
                        value={prizePool}
                        onChange={(e) => setPrizePool(e.target.value)}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#D4FF00]"
                      />
                    </div>
                  </div>

                  {/* Entry Fee & Payment Note */}
                  <div className="bg-[#070811] border border-amber-500/25 rounded-xl p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                        <Wallet className="w-3.5 h-3.5" />
                        <span>{isAr ? 'رسوم الاشتراك في البطولة' : 'Tournament Entry Fee'}</span>
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {(isAr
                          ? ['مجاني', '50 ج.م', '100 ج.م', '150 ج.م', '200 ج.م']
                          : ['Free', '50 EGP', '100 EGP', '150 EGP', '200 EGP']
                        ).map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setEntryFee(preset)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                              entryFee === preset
                                ? 'bg-amber-400 text-[#070811] border-amber-300'
                                : 'bg-[#0E1222] text-slate-300 border-white/10 hover:border-amber-400/40'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        value={entryFee}
                        onChange={(e) => setEntryFee(e.target.value)}
                        placeholder={isAr ? 'مثال: 50 ج.م (للفرد) أو مجاني' : 'e.g., 50 EGP (per player) or Free'}
                        className="w-full min-h-[42px] bg-[#0E1222] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-amber-300"
                      />
                      <input
                        type="text"
                        value={feePaymentNote}
                        onChange={(e) => setFeePaymentNote(e.target.value)}
                        placeholder={
                          isAr
                            ? 'ملاحظة التحويل (تحويل فودافون كاش / إنستاباي على 01094568666)'
                            : 'Transfer note (Vodafone Cash / InstaPay to 01094568666)'
                        }
                        className="w-full min-h-[42px] bg-[#0E1222] border border-white/10 rounded-xl px-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-300"
                      />
                    </div>
                    {modeTag !== '1v1' && !isFreeEntryFee(entryFee) && (
                      <p className="text-[11px] text-amber-200/90">
                        {isAr
                          ? `سيتم تحصيل إجمالي الفريق تلقائياً عند الدفع: ${formatTeamEntryFeeBreakdown(entryFee, modeTag, true)}`
                          : `Team total charged automatically at checkout: ${formatTeamEntryFeeBreakdown(entryFee, modeTag, false)}`}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {isAr ? 'قوانين البطولة — تحددها الإدارة فقط (سطر لكل قاعدة)' : 'Tournament Rules — Admin Only (One rule per line)'}
                    </label>
                    <textarea
                      rows={3}
                      value={rulesText}
                      onChange={(e) => setRulesText(e.target.value)}
                      placeholder={
                        isAr
                          ? 'اكتب قوانين هذه البطولة هنا (اتركه فارغاً إذا لم تحدد قوانين بعد)...'
                          : 'Write rules for this tournament (leave empty if none yet)...'
                      }
                      className="w-full bg-[#070811] border border-white/10 rounded-xl p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#D4FF00]"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={openImmediately}
                      onChange={(e) => setOpenImmediately(e.target.checked)}
                      className="w-4 h-4 accent-[#D4FF00] rounded"
                    />
                    <span>
                      {isAr
                        ? 'فتح التسجيل («سجل الآن») فوراً عند النشر'
                        : 'Open booking ("Register Now") immediately upon publish'}
                    </span>
                  </label>

                  <button
                    type="button"
                    disabled={
                      creating ||
                      !title.trim() ||
                      (gameSlug === 'custom' && !customGameName.trim())
                    }
                    onClick={handleCreate}
                    className="w-full min-h-[48px] rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-700 text-[#070811] font-extrabold text-sm transition-colors"
                  >
                    {creating
                      ? isAr
                        ? 'جاري إنشاء البطولة...'
                        : 'Creating tournament...'
                      : openImmediately
                      ? isAr
                        ? 'نشر البطولة وفتح الحجز الآن'
                        : 'Publish & Open Booking Now'
                      : isAr
                      ? 'نشر البطولة (مغلقة حتى تفتح الحجز)'
                      : 'Publish Tournament (Closed Until Opened)'}
                  </button>
                </div>
              </section>

              {managedTournament && (
                <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-white">
                      {isAr
                        ? 'تعديل بيانات البطولة والقوانين'
                        : 'Edit Tournament Details & Rules'}
                    </h2>
                    <select
                      value={managedTournament.id}
                      onChange={(e) => setManagedTournamentId(e.target.value)}
                      aria-label={isAr ? 'اختر بطولة لتعديل بياناتها' : 'Select tournament to edit'}
                      className="min-h-[40px] bg-[#070811] border border-white/15 rounded-xl px-3 text-xs text-white"
                    >
                      {tournaments.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {isAr ? 'اسم البطولة' : 'Tournament Title'}
                    </label>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#D4FF00]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'المكان' : 'Venue'}
                      </label>
                      <input
                        type="text"
                        value={editLocation}
                        onChange={(e) => setEditLocation(e.target.value)}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#D4FF00]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'الجائزة' : 'Prize Pool'}
                      </label>
                      <input
                        type="text"
                        value={editPrize}
                        onChange={(e) => setEditPrize(e.target.value)}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#D4FF00]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'النظام' : 'Format'}
                      </label>
                      <select
                        value={editModeTag}
                        onChange={(e) => setEditModeTag(e.target.value as MatchFormatTag)}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white"
                      >
                        <option value="1v1">1v1</option>
                        <option value="2v2">2v2</option>
                        <option value="4v4">4v4</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'حالة البطولة' : 'Status'}
                      </label>
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value as Tournament['status'])}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white"
                      >
                        <option value="open">{isAr ? 'قائمة' : 'Open'}</option>
                        <option value="ongoing">{isAr ? 'جارية' : 'Ongoing'}</option>
                        <option value="completed">{isAr ? 'منتهية' : 'Completed'}</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'رسوم الاشتراك (للفرد)' : 'Entry Fee (Per Player)'}
                      </label>
                      <input
                        type="text"
                        value={editEntryFee}
                        onChange={(e) => setEditEntryFee(e.target.value)}
                        placeholder={isAr ? 'مثال: 50 ج.م أو مجاني' : 'e.g., 50 EGP or Free'}
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-amber-300 font-bold focus:outline-none focus:border-amber-300"
                      />
                      {editModeTag !== '1v1' && !isFreeEntryFee(editEntryFee) && (
                        <p className="text-[10px] text-amber-200/85 mt-1">
                          {formatTeamEntryFeeBreakdown(editEntryFee, editModeTag, isAr)}
                        </p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'تعليمات سداد الرسوم (اختياري)' : 'Fee Payment Note (Optional)'}
                      </label>
                      <input
                        type="text"
                        value={editFeePaymentNote}
                        onChange={(e) => setEditFeePaymentNote(e.target.value)}
                        placeholder={
                          isAr
                            ? 'فودافون كاش أو إنستاباي على 01094568666'
                            : 'Vodafone Cash or InstaPay to 01094568666'
                        }
                        className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-amber-300"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {isAr ? 'قوانين البطولة (سطر لكل قاعدة)' : 'Tournament Rules (One rule per line)'}
                    </label>
                    <textarea
                      rows={3}
                      value={editRulesText}
                      onChange={(e) => setEditRulesText(e.target.value)}
                      placeholder={
                        isAr
                          ? 'أدخل قوانين البطولة هنا (سطر لكل قاعدة)...'
                          : 'Enter tournament rules here (one per line)...'
                      }
                      className="w-full bg-[#070811] border border-white/10 rounded-xl p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#D4FF00]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={savingMeta}
                      onClick={handleSaveMeta}
                      className="min-h-[44px] px-5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold flex items-center gap-2 transition-colors"
                    >
                      <Save className="w-4 h-4" />
                      <span>
                        {savingMeta
                          ? isAr
                            ? 'جاري الحفظ...'
                            : 'Saving...'
                          : isAr
                          ? 'حفظ بيانات وقوانين البطولة'
                          : 'Save Tournament Settings & Rules'}
                      </span>
                    </button>

                    {confirmDeleteId !== managedTournament.id ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(managedTournament.id)}
                        className="min-h-[44px] px-4 rounded-xl border border-rose-500/35 text-rose-300 hover:bg-rose-500/15 text-xs font-semibold flex items-center gap-2 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>{isAr ? 'حذف هذه البطولة' : 'Delete Tournament'}</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/40 rounded-xl px-3 py-1.5">
                        <span className="text-xs font-bold text-rose-200">
                          {isAr ? 'حذف نهائي؟' : 'Delete permanently?'}
                        </span>
                        <button
                          type="button"
                          disabled={deletingId === managedTournament.id}
                          onClick={() => handleConfirmDelete(managedTournament.id)}
                          className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
                        >
                          {deletingId === managedTournament.id
                            ? isAr
                              ? 'جاري الحذف...'
                              : 'Deleting...'
                            : isAr
                            ? 'تأكيد الحذف'
                            : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === managedTournament.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-white/15 text-xs text-slate-300 hover:text-white"
                        >
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* Admin-Only Game Rules Editor */}
              {selectedRuleGame && (
                <section className="bg-[#0E1222] border border-[#22D3EE]/30 rounded-2xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-white flex items-center gap-2">
                        <Shield className="w-4 h-4 text-[#22D3EE]" />
                        <span>
                          {isAr
                            ? 'إدارة قوانين الألعاب (تحددها الإدارة فقط)'
                            : 'Manage Game Rules (Admin Only)'}
                        </span>
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {isAr
                          ? 'القوانين التي تحفظها هنا هي فقط التي تظهر للاعبين في صفحة الألعاب ولا تتغير تلقائياً.'
                          : 'Only the rules you save here appear in the Games Hub and remain locked until you change them.'}
                      </p>
                    </div>

                    <select
                      value={selectedGameRuleSlug}
                      onChange={(e) => setSelectedGameRuleSlug(e.target.value as GameSlug)}
                      aria-label={isAr ? 'اختر اللعبة لتعديل قوانينها' : 'Select game to edit rules'}
                      className="min-h-[40px] bg-[#070811] border border-white/15 rounded-xl px-3 text-xs text-[#22D3EE] font-bold"
                    >
                      {games.map((g) => (
                        <option key={g.slug} value={g.slug}>
                          {translateGameInfo(g, lang).displayName}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'نظام الاحتساب' : 'Scoring System'}
                      </label>
                      <input
                        type="text"
                        value={gameScoringDraft}
                        onChange={(e) => setGameScoringDraft(e.target.value)}
                        className="w-full min-h-[42px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#22D3EE]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {isAr ? 'الأنماط المتاحة' : 'Supported Modes'}
                      </label>
                      <input
                        type="text"
                        value={gameModeDraft}
                        onChange={(e) => setGameModeDraft(e.target.value)}
                        className="w-full min-h-[42px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#22D3EE]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {isAr ? 'وصف اللعبة' : 'Game Summary'}
                    </label>
                    <input
                      type="text"
                      value={gameSummaryDraft}
                      onChange={(e) => setGameSummaryDraft(e.target.value)}
                      className="w-full min-h-[42px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#22D3EE]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      {isAr
                        ? 'قوانين اللعبة الرسمية (سطر لكل قانون — اتركه فارغاً لإخفاء القوانين)'
                        : 'Official Game Rules (One rule per line — leave blank to clear rules)'}
                    </label>
                    <textarea
                      rows={4}
                      value={gameRulesTextDraft}
                      onChange={(e) => setGameRulesTextDraft(e.target.value)}
                      placeholder={
                        isAr
                          ? 'مثال:\nيُمنع استخدام أي إضافات خارجية.\nالالتزام بموعد المباراة المحدد.'
                          : 'e.g.,\nNo external tools allowed.\nShow up on time for scheduled matches.'
                      }
                      className="w-full bg-[#070811] border border-white/10 rounded-xl p-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#22D3EE]"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={savingGameRules}
                    onClick={handleSaveGameRules}
                    className="min-h-[44px] px-5 rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] text-[#070811] text-xs font-extrabold flex items-center gap-2 transition-colors"
                  >
                    <Save className="w-4 h-4" />
                    <span>
                      {savingGameRules
                        ? isAr
                          ? 'جاري الحفظ...'
                          : 'Saving...'
                        : isAr
                        ? 'حفظ قوانين اللعبة'
                        : 'Save Game Rules'}
                    </span>
                  </button>
                </section>
              )}
            </div>

            {/* 2v2 Partner Linking + Secret Admin Handle Management */}
            <div className="lg:col-span-5 space-y-6">
              {managedTournament && (
                <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 space-y-4">
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#D4FF00]" />
                    <span>{isAr ? 'ربط شركاء 2v2 للمسجلين' : 'Link 2v2 Teammates'}</span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    {isAr
                      ? `اختر أي مسجل في «${managedTournament.title}» لربطه بصديقه قبل إغلاق الحجز.`
                      : `Pick any entrant in "${managedTournament.title}" to link with their teammate before closing registration.`}
                  </p>
                  <div className="space-y-3">
                    <select
                      value={pairTargetId}
                      onChange={(e) => setPairTargetId(e.target.value)}
                      className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white"
                    >
                      <option value="">
                        {isAr ? '— اختر المشارك —' : '— Select Participant —'}
                      </option>
                      {allRound0Participants.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (@{p.username})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={pairTeammate}
                      onChange={(e) => setPairTeammate(e.target.value)}
                      placeholder={
                        isAr
                          ? 'يوزر نيم الشريك (مثال: Ahmed_99)'
                          : 'Partner username (e.g., Ahmed_99)'
                      }
                      className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white font-mono-num"
                    />
                    <button
                      type="button"
                      disabled={!pairTargetId}
                      onClick={async () => {
                        await onUpdateMatchup(managedTournament.id, {
                          pairTargetId,
                          teammateUsername: pairTeammate,
                        });
                        setPairTeammate('');
                      }}
                      className="w-full min-h-[44px] px-4 rounded-xl bg-white hover:bg-slate-200 disabled:bg-slate-800 disabled:text-slate-500 text-[#070811] text-xs font-bold"
                    >
                      {isAr ? 'ربط الشريك مع اللاعب' : 'Link Partner'}
                    </button>
                  </div>
                </section>
              )}

              {/* Virtual / Dummy Players Control Card */}
              {managedTournament && (onAddDummyPlayers || onClearDummyPlayers) && (() => {
                const dummyCount = allRound0Participants.filter((p) => p.isDummy).length;
                const remainingSlots = Math.max(
                  0,
                  managedTournament.maxSlots - managedTournament.registeredCount
                );
                return (
                  <section className="bg-[#0E1222] border border-[#22D3EE]/25 rounded-2xl p-6 space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-white flex items-center gap-2">
                          <Bot className="w-4 h-4 text-[#22D3EE]" />
                          <span>
                            {isAr ? 'لاعبون وهميون للتجربة والقرعة' : 'Virtual / Dummy Players'}
                          </span>
                        </h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {managedTournament.title} ·{' '}
                          <span className="font-mono-num text-[#22D3EE]">
                            {isAr
                              ? `متاح ${remainingSlots} مقعد`
                              : `${remainingSlots} open slots`}
                          </span>
                        </p>
                      </div>
                      <span className="text-[11px] font-bold font-mono-num px-2.5 py-1 rounded-md border bg-[#070811] border-white/10 text-slate-200 shrink-0">
                        {isAr ? `${dummyCount} وهمي` : `${dummyCount} dummy`}
                      </span>
                    </div>

                    {/* Quick Count Presets */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[1, 2, 4, 8].map((qty) => {
                        const active = Number(dummyCountInput) === qty;
                        return (
                          <button
                            key={qty}
                            type="button"
                            disabled={remainingSlots === 0}
                            onClick={() => setDummyCountInput(String(qty))}
                            className={`min-h-[34px] px-3 rounded-lg text-xs font-extrabold font-mono-num border transition-colors ${
                              active
                                ? 'bg-[#22D3EE] text-[#070811] border-[#22D3EE]'
                                : 'bg-[#070811] text-slate-200 border-white/10 hover:border-[#22D3EE]/50 disabled:opacity-40'
                            }`}
                          >
                            +{qty}
                          </button>
                        );
                      })}
                      {onAddDummyPlayers && remainingSlots > 0 && (
                        <button
                          type="button"
                          disabled={addingDummies || clearingDummies}
                          onClick={async () => {
                            setAddingDummies(true);
                            try {
                              await onAddDummyPlayers(managedTournament.id, {
                                fillRemaining: true,
                                customNames: dummyCustomNames.trim() || undefined,
                              });
                              setDummyCustomNames('');
                            } finally {
                              setAddingDummies(false);
                            }
                          }}
                          className="min-h-[34px] px-3 rounded-lg text-xs font-extrabold border border-[#D4FF00]/45 bg-[#D4FF00]/10 hover:bg-[#D4FF00]/20 text-[#D4FF00] transition-colors"
                        >
                          {isAr
                            ? `ملء المتاح (${remainingSlots})`
                            : `Fill All (${remainingSlots})`}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1">
                          {isAr ? 'العدد' : 'Count'}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={Math.max(1, remainingSlots)}
                          dir="ltr"
                          value={dummyCountInput}
                          onChange={(e) => setDummyCountInput(e.target.value)}
                          className="w-full min-h-[40px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white font-mono-num text-left focus:outline-none focus:border-[#22D3EE]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-300 mb-1">
                          {isAr
                            ? 'أسماء مخصصة (اختياري — بفاصلة أو سطر)'
                            : 'Custom Names (Optional)'}
                        </label>
                        <input
                          type="text"
                          value={dummyCustomNames}
                          onChange={(e) => setDummyCustomNames(e.target.value)}
                          placeholder={
                            isAr ? 'مثال: صقر، نمر، فهد...' : 'e.g., Falcons, Tigers...'
                          }
                          className="w-full min-h-[40px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#22D3EE]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {onAddDummyPlayers && (
                        <button
                          type="button"
                          disabled={
                            addingDummies || clearingDummies || remainingSlots === 0
                          }
                          onClick={async () => {
                            const parsedCount = Math.max(
                              1,
                              Math.min(64, Math.floor(Number(dummyCountInput) || 1))
                            );
                            setAddingDummies(true);
                            try {
                              const ok = await onAddDummyPlayers(managedTournament.id, {
                                count: dummyCustomNames.trim() ? undefined : parsedCount,
                                customNames: dummyCustomNames.trim() || undefined,
                              });
                              if (ok) setDummyCustomNames('');
                            } finally {
                              setAddingDummies(false);
                            }
                          }}
                          className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] disabled:opacity-45 text-[#070811] text-xs font-black inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          <Bot className="w-4 h-4" />
                          <span>
                            {addingDummies
                              ? isAr
                                ? 'جاري الإضافة...'
                                : 'Adding...'
                              : isAr
                              ? 'إضافة لاعبين وهميين'
                              : 'Add Dummy Players'}
                          </span>
                        </button>
                      )}

                      {onClearDummyPlayers && dummyCount > 0 && (
                        <button
                          type="button"
                          disabled={clearingDummies || addingDummies || simulatingDummyResults}
                          onClick={async () => {
                            setClearingDummies(true);
                            try {
                              await onClearDummyPlayers(managedTournament.id);
                            } finally {
                              setClearingDummies(false);
                            }
                          }}
                          className="min-h-[42px] px-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-45 text-rose-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>
                            {clearingDummies
                              ? isAr
                                ? 'جاري الحذف...'
                                : 'Clearing...'
                              : isAr
                              ? `حذف الوهميين (${dummyCount})`
                              : `Clear Dummies (${dummyCount})`}
                          </span>
                        </button>
                      )}

                      {onSimulateDummyGroupResults && dummyCount > 0 && (
                        <button
                          type="button"
                          disabled={simulatingDummyResults || addingDummies || clearingDummies}
                          onClick={async () => {
                            setSimulatingDummyResults(true);
                            try {
                              await onSimulateDummyGroupResults(managedTournament.id, {
                                groupName: 'all',
                              });
                            } finally {
                              setSimulatingDummyResults(false);
                            }
                          }}
                          className="w-full min-h-[42px] px-4 rounded-xl border border-[#D4FF00]/45 bg-[#D4FF00]/12 hover:bg-[#D4FF00]/20 disabled:opacity-45 text-[#D4FF00] text-xs font-black inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                        >
                          <Sparkles className="w-4 h-4" />
                          <span>
                            {simulatingDummyResults
                              ? isAr
                                ? 'جاري إضافة النتائج الوهمية...'
                                : 'Simulating Group Results...'
                              : isAr
                              ? 'إضافة نتائج وهمية لماتشات المجموعات'
                              : 'Add Dummy Group Match Results'}
                          </span>
                        </button>
                      )}
                    </div>
                  </section>
                );
              })()}

              {/* Entry Fee Collection & Payment Verification (Paid vs Unpaid Roster) */}
              {managedTournament && (() => {
                const feeSummary = computeTournamentFeeSummary(managedTournament);
                const filteredFeeParticipants = feeSummary.participants.filter((p) => {
                  const settled = feeSummary.isFree || p.feeStatus === 'paid' || p.feeStatus === 'waived';
                  if (feeFilter === 'paid') return settled;
                  if (feeFilter === 'unpaid') return !settled;
                  return true;
                });
                return (
                  <section className="bg-[#0E1222] border border-amber-500/25 rounded-2xl p-6 space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-white flex items-center gap-2">
                          <Wallet className="w-4 h-4 text-amber-400" />
                          <span>
                            {isAr ? 'كشف الدفع والتحقق من الإيصالات' : 'Entry Fee & Receipt Verification'}
                          </span>
                        </h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {managedTournament.title} ·{' '}
                          <strong className="text-amber-300">
                            {formatTeamEntryFeeBreakdown(
                              managedTournament.entryFee,
                              managedTournament.modeTag,
                              isAr
                            )}
                          </strong>
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border shrink-0 ${
                          feeSummary.isFree
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                        }`}
                      >
                        {feeSummary.isFree
                          ? isAr
                            ? 'بطولة مجانية'
                            : 'Free Entry'
                          : isAr
                          ? `${feeSummary.paidCount}/${feeSummary.totalEntrants} مدفوع`
                          : `${feeSummary.paidCount}/${feeSummary.totalEntrants} Paid`}
                      </span>
                    </div>

                    {!feeSummary.isFree && (
                      <>
                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="bg-[#070811] border border-white/10 rounded-xl p-2.5">
                            <div className="text-[10px] text-slate-400">
                              {isAr ? 'دفعوا' : 'Paid'}
                            </div>
                            <div className="text-base font-extrabold font-mono-num text-emerald-400 mt-0.5">
                              {feeSummary.paidCount}
                            </div>
                          </div>
                          <div className="bg-[#070811] border border-white/10 rounded-xl p-2.5">
                            <div className="text-[10px] text-slate-400">
                              {isAr ? 'لم يدفعوا / مراجعة' : 'Unpaid / Review'}
                            </div>
                            <div className="text-base font-extrabold font-mono-num text-amber-300 mt-0.5">
                              {feeSummary.pendingCount}
                            </div>
                          </div>
                          <div className="bg-[#070811] border border-white/10 rounded-xl p-2.5">
                            <div className="text-[10px] text-slate-400">
                              {isAr ? 'المحصّل' : 'Collected'}
                            </div>
                            <div className="text-sm font-extrabold font-mono-num text-[#D4FF00] mt-0.5">
                              {feeSummary.unitAmount > 0
                                ? `${feeSummary.collectedAmount.toLocaleString()} ${isAr ? 'ج.م' : 'EGP'}`
                                : `${feeSummary.paidCount}`}
                            </div>
                          </div>
                        </div>

                        {(() => {
                          const onlineConfirmed = confirmedBookings.filter(
                            (b) => b.tournamentId === managedTournament.id
                          );
                          if (onlineConfirmed.length === 0) return null;
                          return (
                            <div className="rounded-xl bg-[#22D3EE]/10 border border-[#22D3EE]/35 px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                              <span className="font-bold text-[#22D3EE]">
                                {isAr
                                  ? 'حجوزات فواتيرك المؤكدة (API v3):'
                                  : 'Fawaterak Verified Bookings (API v3):'}
                              </span>
                              <span className="font-mono-num font-black text-white">
                                {onlineConfirmed.length}
                              </span>
                            </div>
                          );
                        })()}

                        {/* Paid vs Unpaid Filter Tabs */}
                        <div className="grid grid-cols-3 gap-1 p-1 bg-[#070811] border border-white/10 rounded-xl">
                          {[
                            {
                              key: 'all' as const,
                              label: isAr
                                ? `الكل (${feeSummary.totalEntrants})`
                                : `All (${feeSummary.totalEntrants})`,
                            },
                            {
                              key: 'paid' as const,
                              label: isAr
                                ? `دفعوا ✓ (${feeSummary.paidCount + feeSummary.waivedCount})`
                                : `Paid ✓ (${feeSummary.paidCount + feeSummary.waivedCount})`,
                            },
                            {
                              key: 'unpaid' as const,
                              label: isAr
                                ? `لم يدفعوا (${feeSummary.pendingCount})`
                                : `Unpaid (${feeSummary.pendingCount})`,
                            },
                          ].map((tab) => (
                            <button
                              key={tab.key}
                              type="button"
                              onClick={() => setFeeFilter(tab.key)}
                              className={`min-h-[32px] px-2 rounded-lg text-[11px] font-bold transition-colors ${
                                feeFilter === tab.key
                                  ? 'bg-[#D4FF00] text-[#070811]'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    {filteredFeeParticipants.length === 0 ? (
                      <div className="bg-[#070811] border border-white/[0.06] rounded-xl p-4 text-center text-xs text-slate-400">
                        {feeSummary.participants.length === 0
                          ? isAr
                            ? 'لا يوجد مسجلون في هذه البطولة بعد.'
                            : 'No registered participants in this tournament yet.'
                          : isAr
                          ? 'لا يوجد مشاركون مطابقون لهذا الفلتر.'
                          : 'No participants match this filter.'}
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-[380px] overflow-y-auto pe-1">
                        {filteredFeeParticipants.map((p) => {
                          const isPaid = p.feeStatus === 'paid';
                          const isWaived = feeSummary.isFree || p.feeStatus === 'waived';
                          const isRejected = !isPaid && !isWaived && p.feeVerificationState === 'rejected';
                          const isUnderReview = !isPaid && !isWaived && p.feeVerificationState === 'under_review';
                          const busy = updatingFeeParticipantId === p.id;
                          return (
                            <div
                              key={p.id}
                              className={`bg-[#070811] border rounded-xl p-3 space-y-2 ${
                                isPaid || isWaived
                                  ? 'border-emerald-500/25'
                                  : isRejected
                                  ? 'border-rose-500/35'
                                  : isUnderReview
                                  ? 'border-[#22D3EE]/35'
                                  : 'border-white/10'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-bold text-white truncate flex flex-wrap items-center gap-1.5">
                                    <span className="truncate">{p.teamName || p.name}</span>
                                    <span className="font-mono-num text-[11px] text-slate-400">
                                      (@{p.username})
                                    </span>
                                    {p.isDummy && (
                                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#22D3EE]/15 border border-[#22D3EE]/35 text-[#22D3EE] shrink-0">
                                        {isAr ? 'وهمي' : 'Virtual'}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`font-bold ${
                                        isPaid
                                          ? 'text-emerald-300'
                                          : isWaived
                                          ? 'text-[#22D3EE]'
                                          : isRejected
                                          ? 'text-rose-300'
                                          : 'text-amber-300'
                                      }`}
                                    >
                                      {getFeeStatusLabel(
                                        p.feeStatus,
                                        managedTournament.entryFee,
                                        isAr
                                      )}
                                    </span>
                                    {!feeSummary.isFree && (
                                      <>
                                        <span>·</span>
                                        <span className="text-slate-300">
                                          {getFeeVerificationLabel(
                                            p.feeVerificationState,
                                            p.feeStatus,
                                            managedTournament.entryFee,
                                            isAr
                                          )}
                                        </span>
                                        <span>·</span>
                                        <span>{getPaymentMethodLabel(p.paymentMethod, isAr)}</span>
                                      </>
                                    )}
                                    {p.paymentRef && (
                                      <>
                                        <span>·</span>
                                        <span className="font-mono-num text-[#22D3EE]">
                                          {p.paymentRef}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                {p.paymentProofUrl && (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewReceiptParticipant(p)}
                                    className="min-h-[32px] px-2.5 rounded-lg bg-[#0E1222] border border-[#22D3EE]/40 hover:border-[#22D3EE] text-[#22D3EE] text-[10px] font-bold flex items-center gap-1.5 shrink-0"
                                  >
                                    <img
                                      src={p.paymentProofUrl}
                                      alt={isAr ? 'إيصال' : 'Receipt'}
                                      className="w-5 h-5 rounded object-cover"
                                    />
                                    <Eye className="w-3 h-3" />
                                    <span>{isAr ? 'فحص الإيصال' : 'Inspect'}</span>
                                  </button>
                                )}
                              </div>

                              {(p.feeVerificationNote || p.feeRejectionReason) && !feeSummary.isFree && (
                                <div className="text-[10px] text-slate-300 bg-[#0E1222] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
                                  {isRejected && p.feeRejectionReason
                                    ? `${isAr ? 'سبب الرفض: ' : 'Rejected: '}${p.feeRejectionReason}`
                                    : p.feeVerificationNote}
                                </div>
                              )}

                              {!feeSummary.isFree && onUpdateParticipantFeeStatus && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={async () => {
                                      setUpdatingFeeParticipantId(p.id);
                                      try {
                                        await onUpdateParticipantFeeStatus(
                                          managedTournament.id,
                                          p.id,
                                          { feeStatus: isPaid ? 'pending' : 'paid' }
                                        );
                                      } finally {
                                        setUpdatingFeeParticipantId(null);
                                      }
                                    }}
                                    className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold transition-colors ${
                                      isPaid
                                        ? 'bg-white/5 hover:bg-amber-500/20 text-slate-300 hover:text-amber-200 border border-white/10'
                                        : 'bg-emerald-500 hover:bg-emerald-400 text-[#070811]'
                                    }`}
                                  >
                                    {isPaid
                                      ? isAr
                                        ? 'إلغاء الدفع'
                                        : 'Undo'
                                      : isAr
                                      ? 'اعتماد الدفع ✓'
                                      : 'Approve Paid ✓'}
                                  </button>

                                  {!isPaid && !isWaived && (
                                    <>
                                      {(p.paymentProofUrl || p.paymentRef || isUnderReview) && (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => setPreviewReceiptParticipant(p)}
                                          className="min-h-[30px] px-2.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/15 text-[10px] font-bold"
                                        >
                                          {isAr ? 'رفض الإيصال ✗' : 'Reject ✗'}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={async () => {
                                          setUpdatingFeeParticipantId(p.id);
                                          try {
                                            await onUpdateParticipantFeeStatus(
                                              managedTournament.id,
                                              p.id,
                                              { feeStatus: 'waived' }
                                            );
                                          } finally {
                                            setUpdatingFeeParticipantId(null);
                                          }
                                        }}
                                        className="min-h-[30px] px-2 rounded-lg border border-[#22D3EE]/35 text-[#22D3EE] hover:bg-[#22D3EE]/10 text-[10px] font-bold"
                                      >
                                        {isAr ? 'إعفاء' : 'Waive'}
                                      </button>
                                    </>
                                  )}

                                  <button
                                    type="button"
                                    disabled={issuingInvoiceId === p.id}
                                    onClick={async () => {
                                      let creds =
                                        p.invoiceId && p.invoiceRef
                                          ? { invoiceId: p.invoiceId, invoiceRef: p.invoiceRef }
                                          : null;
                                      if (!creds && onEnsureParticipantInvoice) {
                                        setIssuingInvoiceId(p.id);
                                        try {
                                          creds = await onEnsureParticipantInvoice(
                                            managedTournament.id,
                                            p.id
                                          );
                                        } finally {
                                          setIssuingInvoiceId(null);
                                        }
                                      }
                                      if (creds) {
                                        const url = `${window.location.origin}/invoice/${creds.invoiceId}/${creds.invoiceRef}`;
                                        if (navigator.clipboard) {
                                          navigator.clipboard.writeText(url).catch(() => {});
                                        }
                                        setCopiedInvoiceId(p.id);
                                        window.setTimeout(
                                          () =>
                                            setCopiedInvoiceId((prev) =>
                                              prev === p.id ? null : prev
                                            ),
                                          2000
                                        );
                                      }
                                    }}
                                    className={`min-h-[30px] px-2.5 rounded-lg border text-[10px] font-bold inline-flex items-center gap-1 transition-colors ${
                                      copiedInvoiceId === p.id
                                        ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                                        : 'border-white/15 bg-[#0E1222] text-slate-200 hover:border-[#D4FF00]/50 hover:text-[#D4FF00]'
                                    }`}
                                  >
                                    {copiedInvoiceId === p.id ? (
                                      <Check className="w-3 h-3" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    <span>
                                      {copiedInvoiceId === p.id
                                        ? isAr
                                          ? 'تم نسخ الفاتورة ✓'
                                          : 'Invoice Copied ✓'
                                        : isAr
                                        ? 'نسخ رابط الفاتورة'
                                        : 'Copy Invoice Link'}
                                    </span>
                                  </button>

                                  {p.invoiceId && p.invoiceRef && onOpenInvoice && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenInvoice(p.invoiceId!, p.invoiceRef!)}
                                      className="min-h-[30px] px-2.5 rounded-lg border border-[#D4FF00]/35 bg-[#D4FF00]/10 hover:bg-[#D4FF00]/20 text-[#D4FF00] text-[10px] font-bold inline-flex items-center gap-1 transition-colors"
                                    >
                                      <ReceiptText className="w-3 h-3" />
                                      <span>#{p.invoiceId}</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })()}

              {/* Admin Percentage Discount Code Generator (Generate Code) */}
              <section className="bg-[#0E1222] border border-[#D4FF00]/25 rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Percent className="w-4 h-4 text-[#D4FF00]" />
                    <span>
                      {isAr
                        ? 'توليد أكواد الخصم (Generate Code)'
                        : 'Generate Discount Codes (%)'}
                    </span>
                  </h3>
                  <span className="text-[11px] font-mono-num text-[#D4FF00] font-bold">
                    {discountCodes.filter((c) => c.active).length}{' '}
                    {isAr ? 'كود نشط' : 'Active'}
                  </span>
                </div>

                <p className="text-xs text-slate-400 leading-relaxed">
                  {isAr
                    ? 'حدد نسبة الخصم المطلوبة (من 1% إلى 100%) وولّد كود خصم فوري يُطبّق تلقائياً عند تسجيل اللاعبين أو سداد الفواتير.'
                    : 'Set any discount percentage (1%–100%) and generate a code automatically applied at player registration & checkout.'}
                </p>

                {/* Preset Percentages */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {[10, 20, 25, 50, 75, 100].map((pct) => {
                    const active = Number(discountPercentInput) === pct;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => {
                          setDiscountPercentInput(String(pct));
                          setDiscountFormError(null);
                        }}
                        className={`min-h-[32px] px-2.5 rounded-lg text-xs font-black font-mono-num border transition-colors ${
                          active
                            ? 'bg-[#D4FF00] text-[#070811] border-[#D4FF00]'
                            : 'bg-[#070811] text-slate-200 border-white/10 hover:border-[#D4FF00]/50'
                        }`}
                      >
                        {pct}%
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      {isAr ? 'نسبة الخصم (%) *' : 'Discount % *'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      dir="ltr"
                      value={discountPercentInput}
                      onChange={(e) => {
                        setDiscountPercentInput(e.target.value);
                        setDiscountFormError(null);
                      }}
                      placeholder="25"
                      className="w-full min-h-[40px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white font-mono-num text-left focus:outline-none focus:border-[#D4FF00]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      {isAr ? 'الحد الأقصى للاستخدام (اختياري)' : 'Max Uses (Optional)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      dir="ltr"
                      value={discountMaxUses}
                      onChange={(e) => {
                        setDiscountMaxUses(e.target.value);
                        setDiscountFormError(null);
                      }}
                      placeholder={isAr ? 'غير محدود' : 'Unlimited'}
                      className="w-full min-h-[40px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white font-mono-num text-left focus:outline-none focus:border-[#22D3EE]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      {isAr
                        ? 'كود مخصص (اتركه فارغاً للتوليد التلقائي)'
                        : 'Custom Code (Blank = Auto Generate)'}
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={discountCustomCode}
                      onChange={(e) => {
                        setDiscountCustomCode(e.target.value.toUpperCase());
                        setDiscountFormError(null);
                      }}
                      placeholder="ARENA-25-VIP"
                      className="w-full min-h-[40px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white font-mono-num text-left uppercase focus:outline-none focus:border-[#D4FF00]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1">
                      {isAr ? 'البطولة المستهدفة (اختياري)' : 'Tournament Scope (Optional)'}
                    </label>
                    <select
                      value={discountTournamentId}
                      onChange={(e) => setDiscountTournamentId(e.target.value)}
                      className="w-full min-h-[40px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#22D3EE]"
                    >
                      <option value="">
                        {isAr ? 'كل البطولات (عام)' : 'All Tournaments'}
                      </option>
                      {tournaments.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} ({formatTeamEntryFeeBreakdown(t.entryFee, t.modeTag, isAr)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">
                    {isAr ? 'ملاحظة للإدارة / وصف الخصم (اختياري)' : 'Admin Note (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={discountNote}
                    onChange={(e) => setDiscountNote(e.target.value)}
                    placeholder={
                      isAr ? 'مثال: خصم خاص لأعضاء أرينا أو تصفية الأسبوع' : 'e.g., VIP weekend promo'
                    }
                    className="w-full min-h-[40px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#22D3EE]"
                  />
                </div>

                {discountFormError && (
                  <p className="text-xs text-rose-400 font-medium">{discountFormError}</p>
                )}

                <button
                  type="button"
                  disabled={generatingDiscount || !onCreateDiscountCode}
                  onClick={async () => {
                    if (!onCreateDiscountCode) return;
                    const pct = Math.round(Number(discountPercentInput));
                    if (!Number.isFinite(pct) || pct < 1 || pct > 100) {
                      setDiscountFormError(
                        isAr
                          ? 'أدخل نسبة خصم صحيحة بين 1% و 100%.'
                          : 'Enter a valid discount percentage between 1% and 100%.'
                      );
                      return;
                    }
                    const parsedMaxUses = discountMaxUses.trim()
                      ? Math.round(Number(discountMaxUses))
                      : null;
                    if (
                      parsedMaxUses !== null &&
                      (!Number.isFinite(parsedMaxUses) || parsedMaxUses < 1)
                    ) {
                      setDiscountFormError(
                        isAr
                          ? 'الحد الأقصى للاستخدام يجب أن يكون 1 على الأقل.'
                          : 'Max uses must be at least 1.'
                      );
                      return;
                    }
                    setDiscountFormError(null);
                    setGeneratingDiscount(true);
                    try {
                      const created = await onCreateDiscountCode({
                        discountPercent: pct,
                        customCode: discountCustomCode.trim() || undefined,
                        maxUses: parsedMaxUses,
                        tournamentId: discountTournamentId || null,
                        note: discountNote.trim() || undefined,
                      });
                      if (created) {
                        setDiscountCustomCode('');
                        setDiscountNote('');
                        setDiscountMaxUses('');
                      }
                    } finally {
                      setGeneratingDiscount(false);
                    }
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:opacity-50 text-[#070811] text-xs font-black inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {generatingDiscount
                      ? isAr
                        ? 'جاري توليد كود الخصم...'
                        : 'Generating code...'
                      : isAr
                      ? `توليد كود خصم ${Math.min(100, Math.max(1, Math.round(Number(discountPercentInput) || 0)))}% (Generate Code)`
                      : `Generate ${Math.min(100, Math.max(1, Math.round(Number(discountPercentInput) || 0)))}% Code`}
                  </span>
                </button>

                {/* Generated Discount Codes List */}
                {discountCodes.length === 0 ? (
                  <p className="text-xs text-slate-500 pt-1">
                    {isAr
                      ? 'لم يتم توليد أي أكواد خصم بعد. اختر النسبة واضغط «توليد كود خصم».'
                      : 'No discount codes generated yet.'}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pe-1 pt-1">
                    {discountCodes.map((dc) => {
                      const scopeTitle = dc.tournamentId
                        ? tournaments.find((t) => t.id === dc.tournamentId)?.title ||
                          dc.tournamentId
                        : isAr
                        ? 'كل البطولات'
                        : 'All Tournaments';
                      const exhausted =
                        dc.maxUses !== null &&
                        dc.maxUses !== undefined &&
                        dc.usedCount >= dc.maxUses;
                      return (
                        <div
                          key={dc.id}
                          className={`bg-[#070811] border rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                            dc.active && !exhausted
                              ? 'border-[#D4FF00]/30'
                              : 'border-white/10 opacity-75'
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                dir="ltr"
                                className="text-xs font-black font-mono-num text-[#D4FF00] select-all"
                              >
                                {dc.code}
                              </span>
                              <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-mono-num">
                                -{dc.discountPercent}%
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                  exhausted
                                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                    : dc.active
                                    ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                                    : 'bg-slate-800 border-white/10 text-slate-400'
                                }`}
                              >
                                {exhausted
                                  ? isAr
                                    ? 'استُنفد'
                                    : 'Exhausted'
                                  : dc.active
                                  ? isAr
                                    ? 'نشط'
                                    : 'Active'
                                  : isAr
                                  ? 'موقوف'
                                  : 'Paused'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
                              <span>{scopeTitle}</span>
                              <span>·</span>
                              <span className="font-mono-num">
                                {isAr ? 'الاستخدام: ' : 'Uses: '}
                                {dc.usedCount}
                                {dc.maxUses !== null && dc.maxUses !== undefined
                                  ? ` / ${dc.maxUses}`
                                  : isAr
                                  ? ' (مفتوح)'
                                  : ' (∞)'}
                              </span>
                              {dc.note && (
                                <>
                                  <span>·</span>
                                  <span className="text-slate-300 truncate">{dc.note}</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (navigator.clipboard) {
                                  navigator.clipboard.writeText(dc.code).catch(() => {});
                                }
                                setCopiedDiscountId(dc.id);
                                window.setTimeout(() => setCopiedDiscountId(null), 1800);
                              }}
                              className={`min-h-[32px] px-2.5 rounded-lg border text-[10px] font-bold inline-flex items-center gap-1 transition-colors ${
                                copiedDiscountId === dc.id
                                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
                                  : 'border-white/15 bg-[#0E1222] text-slate-200 hover:border-[#D4FF00]/50 hover:text-[#D4FF00]'
                              }`}
                            >
                              {copiedDiscountId === dc.id ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>
                                {copiedDiscountId === dc.id
                                  ? isAr
                                    ? 'تم النسخ'
                                    : 'Copied'
                                  : isAr
                                  ? 'نسخ'
                                  : 'Copy'}
                              </span>
                            </button>

                            {onToggleDiscountCode && (
                              <button
                                type="button"
                                disabled={togglingDiscountId === dc.id}
                                onClick={async () => {
                                  setTogglingDiscountId(dc.id);
                                  try {
                                    await onToggleDiscountCode(dc.id, !dc.active);
                                  } finally {
                                    setTogglingDiscountId(null);
                                  }
                                }}
                                className="min-h-[32px] px-2.5 rounded-lg border border-white/15 bg-[#0E1222] hover:border-[#22D3EE]/50 text-[10px] font-bold text-slate-200 transition-colors"
                              >
                                {dc.active
                                  ? isAr
                                    ? 'إيقاف'
                                    : 'Pause'
                                  : isAr
                                  ? 'تفعيل'
                                  : 'Activate'}
                              </button>
                            )}

                            {onDeleteDiscountCode && (
                              <button
                                type="button"
                                disabled={deletingDiscountId === dc.id}
                                onClick={async () => {
                                  setDeletingDiscountId(dc.id);
                                  try {
                                    await onDeleteDiscountCode(dc.id);
                                  } finally {
                                    setDeletingDiscountId(null);
                                  }
                                }}
                                aria-label={isAr ? `حذف كود ${dc.code}` : `Delete ${dc.code}`}
                                className="min-h-[32px] px-2 rounded-lg text-rose-400 hover:bg-rose-500/15 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[#D4FF00]" />
                    <span>
                      {isAr ? 'إدارة صلاحيات الأدمن (Gmail فقط)' : 'Admin Permissions (Gmail Only)'}
                    </span>
                  </h3>
                  <span className="text-[11px] font-mono-num text-[#22D3EE]">
                    {adminEmails.length} Gmail
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  {isAr
                    ? 'الإدارة محصورة في الجيميلات المعتمدة فقط، ورسائل المنصة تُرسل من البريد الرسمي saeedyassin313@gmail.com.'
                    : 'Admin access is restricted to approved Gmails only. Platform emails are sent from saeedyassin313@gmail.com.'}
                </p>

                <div className="space-y-2">
                  {Array.from(
                    new Set([
                      'saeedyassin313@gmail.com',
                      'arenapro185@gmail.com',
                      ...adminEmails.map((e) => normalizeEmail(e)).filter((e) => isValidEmailAddress(e)),
                    ])
                  ).map((email) => {
                    const isOwner = email === 'saeedyassin313@gmail.com';
                    const isOfficialBackup = email === 'arenapro185@gmail.com';
                    const isProtected = isOwner || isOfficialBackup;
                    return (
                      <div
                        key={email}
                        className="bg-[#070811] border border-white/10 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Mail className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                          <span dir="ltr" className="text-xs font-mono-num text-white truncate">
                            {email}
                          </span>
                        </div>
                        {isProtected ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#D4FF00]/15 text-[#D4FF00] shrink-0">
                            {isOwner
                              ? isAr
                                ? 'المالك والرسائل'
                                : 'Owner & Sender'
                              : isAr
                              ? 'إدارة أساسية'
                              : 'Core Admin'}
                          </span>
                        ) : (
                          onRemoveAdminHandle && (
                            <button
                              type="button"
                              onClick={() => onRemoveAdminHandle(email)}
                              aria-label={isAr ? `إزالة ${email}` : `Remove ${email}`}
                              className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 transition-colors shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex gap-2">
                  <input
                    type="email"
                    dir="ltr"
                    autoComplete="off"
                    value={newAdminHandle}
                    onChange={(e) => {
                      setNewAdminHandle(e.target.value);
                      if (adminEmailError) setAdminEmailError(null);
                    }}
                    placeholder="example@gmail.com"
                    className="flex-1 min-h-[42px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white font-mono-num text-left"
                  />
                  <button
                    type="button"
                    disabled={!newAdminHandle.trim()}
                    onClick={async () => {
                      const clean = normalizeEmail(newAdminHandle);
                      if (!isValidEmailAddress(clean)) {
                        setAdminEmailError(
                          isAr
                            ? 'يرجى إدخال بريد Gmail / بريد إلكتروني صحيح.'
                            : 'Please enter a valid Gmail / email address.'
                        );
                        return;
                      }
                      setAdminEmailError(null);
                      await onAddAdminHandle(clean);
                      setNewAdminHandle('');
                    }}
                    className="min-h-[42px] px-4 rounded-xl bg-white text-[#070811] text-xs font-bold shrink-0"
                  >
                    {isAr ? 'إضافة Gmail' : 'Add Gmail'}
                  </button>
                </div>
                {adminEmailError && <p className="text-xs text-rose-400">{adminEmailError}</p>}
              </section>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SECTION 2: MATCHES & AI RESULTS ADMIN                                 */}
      {/* ===================================================================== */}
      {adminSection === 'matches' && (
        <div className="space-y-6">
          {!managedTournament ? (
            <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-8 text-center space-y-3">
              <p className="text-sm text-slate-300">
                {isAr
                  ? 'لا توجد بطولات حالياً لإدارة ماتشاتها. أنشئ بطولة أولاً من «إدارة الحجز والتسجيل».'
                  : 'No tournaments available yet. Create one first in Booking & Registration.'}
              </p>
              <button
                type="button"
                onClick={() => setAdminSection('booking')}
                className="min-h-[44px] px-5 rounded-xl bg-[#D4FF00] text-[#070811] text-xs font-bold"
              >
                {isAr ? 'الانتقال إلى إدارة الحجز' : 'Go to Booking Admin'}
              </button>
            </section>
          ) : (
            <>
              {/* Tournament Selector + Matches Stage Status */}
              <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-white flex items-center gap-2">
                        <Swords className="w-5 h-5 text-[#D4FF00]" />
                        <span>
                          {isAr
                            ? `إدارة الماتشات والنتائج — ${managedTournament.title}`
                            : `Matches & Results — ${managedTournament.title}`}
                        </span>
                      </h2>
                      {managedTournament.registeredCount >= managedTournament.maxSlots && (
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                          {isAr
                            ? `العدد مكتمل (${managedTournament.registeredCount}/${managedTournament.maxSlots})`
                            : `Full (${managedTournament.registeredCount}/${managedTournament.maxSlots})`}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      {isAr
                        ? `هنا تدير المجموعات (${managedActiveGroups.length} مجموعات × 4 فرق)، ويمكنك تحديد مواعيد دور الـ 16 و دور الـ 8 و دور الـ 4 و المركز الثالث والرابع و النهائي مسبقاً قبل أن يصل إليها أي فريق — وتظهر الخانات «بانتظار المتأهل» حتى حسم المتأهلين.`
                        : `Manage ${managedActiveGroups.length} groups (4 teams each), and pre-schedule Round of 16, Round of 8, Round of 4, 3rd & 4th Place, and the Final before any team reaches them (slots display "Awaiting Qualifier").`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <select
                      value={managedTournament.id}
                      onChange={(e) => {
                        setManagedTournamentId(e.target.value);
                        setActiveRoundIndex(0);
                      }}
                      aria-label={
                        isAr ? 'اختر البطولة لإدارة ماتشاتها' : 'Select tournament to manage matches'
                      }
                      className="min-h-[44px] bg-[#070811] border border-white/15 rounded-xl px-3.5 text-xs sm:text-sm text-white"
                    >
                      {tournaments.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title} ({t.registeredCount}/{t.maxSlots})
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateTournamentMeta(managedTournament.id, {
                          resultsEntryOpen: !managedTournament.resultsEntryOpen,
                        })
                      }
                      className={`min-h-[44px] px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        managedTournament.resultsEntryOpen
                          ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                          : 'bg-[#D4FF00] text-[#070811] hover:bg-[#E2FF4D]'
                      }`}
                    >
                      {managedTournament.resultsEntryOpen ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>{isAr ? 'تسجيل النتائج مفتوح' : 'Score Entry Open'}</span>
                        </>
                      ) : (
                        <>
                          <Unlock className="w-4 h-4" />
                          <span>
                            {isAr
                              ? 'فتح تسجيل النتائج والماتشات'
                              : 'Open Score Entry & Matches'}
                          </span>
                        </>
                      )}
                    </button>

                    {onAddDummyPlayers &&
                      managedTournament.registeredCount < managedTournament.maxSlots && (
                        <button
                          type="button"
                          disabled={addingDummies || clearingDummies}
                          onClick={async () => {
                            setAddingDummies(true);
                            try {
                              await onAddDummyPlayers(managedTournament.id, {
                                fillRemaining: true,
                              });
                            } finally {
                              setAddingDummies(false);
                            }
                          }}
                          className="min-h-[44px] px-3.5 rounded-xl border border-[#22D3EE]/40 bg-[#22D3EE]/10 hover:bg-[#22D3EE]/20 text-[#22D3EE] text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Bot className="w-4 h-4" />
                          <span>
                            {addingDummies
                              ? isAr
                                ? 'جاري الملء...'
                                : 'Filling...'
                              : isAr
                              ? `ملء المتاح بوهميين (${managedTournament.maxSlots - managedTournament.registeredCount})`
                              : `Fill w/ Dummies (${managedTournament.maxSlots - managedTournament.registeredCount})`}
                          </span>
                        </button>
                      )}

                    {onClearDummyPlayers &&
                      allRound0Participants.some((p) => p.isDummy) && (
                        <button
                          type="button"
                          disabled={clearingDummies || addingDummies}
                          onClick={async () => {
                            setClearingDummies(true);
                            try {
                              await onClearDummyPlayers(managedTournament.id);
                            } finally {
                              setClearingDummies(false);
                            }
                          }}
                          className="min-h-[44px] px-3.5 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>
                            {clearingDummies
                              ? isAr
                                ? 'جاري الحذف...'
                                : 'Clearing...'
                              : isAr
                              ? `مسح الوهميين (${allRound0Participants.filter((p) => p.isDummy).length})`
                              : `Clear Dummies (${allRound0Participants.filter((p) => p.isDummy).length})`}
                          </span>
                        </button>
                      )}
                  </div>
                </div>

                <div
                  className={`rounded-xl px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 border ${
                    emailServiceConfigured || gmailConnectedEmail
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-[#070811] border-white/[0.08] text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Mail className="w-4 h-4 shrink-0 text-[#D4FF00]" />
                    <div className="space-y-0.5">
                      <p>
                        {emailServiceConfigured
                          ? isAr
                            ? 'الإرسال التلقائي عبر الخادم مفعّل عبر saeedyassin313@gmail.com: تصِل رسائل المجموعة والموعد لبريد اللاعب تلقائياً عند الحفظ.'
                            : 'Automatic server email dispatch from saeedyassin313@gmail.com is active.'
                          : gmailConnectedEmail
                          ? isAr
                            ? `متصل للإرسال المباشر عبر Gmail: `
                            : `Connected for direct Gmail sending: `
                          : isAr
                          ? 'ربط Gmail للإرسال المباشر جاهز — اربط حسابك بضغطة واحدة لإرسال مواعيد الماتشات من بريدك بدون App Password.'
                          : 'Direct Gmail sending is ready — connect your Gmail once to dispatch match schedules with one click.'}
                        {!emailServiceConfigured && gmailConnectedEmail && (
                          <span dir="ltr" className="font-mono-num font-bold text-[#D4FF00]">
                            {gmailConnectedEmail}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!emailServiceConfigured && onConnectGmailSender && (
                      gmailConnectedEmail ? (
                        <button
                          type="button"
                          onClick={() => onDisconnectGmailSender?.()}
                          className="min-h-[32px] px-3 rounded-lg bg-rose-500/15 border border-rose-500/35 hover:bg-rose-500/25 text-[11px] font-semibold text-rose-300 whitespace-nowrap"
                        >
                          {isAr ? 'فصل Gmail' : 'Disconnect Gmail'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={connectingGmail}
                          onClick={async () => {
                            setConnectingGmail(true);
                            try {
                              await onConnectGmailSender();
                            } finally {
                              setConnectingGmail(false);
                            }
                          }}
                          className="min-h-[32px] px-3 rounded-lg bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-700 text-[#070811] text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>
                            {connectingGmail
                              ? isAr
                                ? 'جاري الربط...'
                                : 'Connecting...'
                              : isAr
                              ? 'ربط Gmail للإرسال المباشر'
                              : 'Connect Gmail'}
                          </span>
                        </button>
                      )
                    )}
                    {onNotifyAllSchedules && (
                      <button
                        type="button"
                        disabled={sendingAllSchedules}
                        onClick={async () => {
                          setSendingAllSchedules(true);
                          try {
                            const res = await onNotifyAllSchedules(managedTournament.id);
                            if (
                              !emailServiceConfigured &&
                              res.emailTargets?.length &&
                              onSendViaGmailOAuth
                            ) {
                              setPendingGmailConfirm({
                                matchLabel: isAr
                                  ? `${managedTournament.title} — جدول كل الفرق والزملاء`
                                  : `${managedTournament.title} — Full Team Schedules`,
                                scheduledAt: isAr
                                  ? `${res.teamsCount || 0} فريق · ${res.recipientsCount || 0} لاعب`
                                  : `${res.teamsCount || 0} team(s) · ${res.recipientsCount || 0} recipient(s)`,
                                targets: res.emailTargets,
                              });
                            }
                          } finally {
                            setSendingAllSchedules(false);
                          }
                        }}
                        className="min-h-[32px] px-3 rounded-lg bg-[#22D3EE]/15 border border-[#22D3EE]/40 hover:bg-[#22D3EE]/25 disabled:opacity-50 text-[11px] font-bold text-[#22D3EE] flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {sendingAllSchedules
                            ? isAr
                              ? 'جاري إرسال الجداول...'
                              : 'Sending Schedules...'
                            : isAr
                            ? 'إرسال جداول المواعيد لكل الفرق والزملاء'
                            : 'Send Schedules to All Teams & Teammates'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowEmailPreview((prev) => !prev)}
                      className="min-h-[32px] px-3 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#D4FF00]/50 text-[11px] font-semibold text-[#22D3EE] whitespace-nowrap"
                    >
                      {showEmailPreview
                        ? isAr
                          ? 'إخفاء المعاينة'
                          : 'Hide Email Preview'
                        : isAr
                        ? 'معاينة شكل الرسالة'
                        : 'Preview Email Template'}
                    </button>
                  </div>
                </div>

                {showEmailPreview &&
                  (() => {
                    const gameObj = games.find((g) => g.slug === managedTournament.gameSlug);
                    const previewGameName = gameObj
                      ? translateGameInfo(gameObj, lang).displayName
                      : managedTournament.gameSlug;
                    const firstRoundMatch =
                      managedTournament.rounds[0]?.matches.find(
                        (m) => m.participantA || m.participantB
                      ) || managedTournament.rounds[0]?.matches[0];
                    const sampleTeamId = firstRoundMatch?.participantA?.id;
                    const sampleTeamName =
                      firstRoundMatch?.participantA?.teamName ||
                      firstRoundMatch?.participantA?.name ||
                      (isAr ? 'كريم محمد' : 'Kareem Mohamed');
                    const sampleFixtures = (managedTournament.rounds || [])
                      .flatMap((r) =>
                        r.matches
                          .filter(
                            (m) =>
                              !sampleTeamId ||
                              m.participantA?.id === sampleTeamId ||
                              m.participantB?.id === sampleTeamId
                          )
                          .map((m) => ({
                            matchId: m.id,
                            matchNumber: m.matchNumber,
                            roundName: r.nameAr,
                            groupName: m.groupName || 'المجموعة أ',
                            leg: m.leg,
                            teamAName: m.participantA?.name || sampleTeamName,
                            teamBName:
                              m.participantB?.name || (isAr ? 'أحمد طارق' : 'Ahmed Tarek'),
                            opponentName:
                              m.participantB?.name || (isAr ? 'أحمد طارق' : 'Ahmed Tarek'),
                            scheduledAt:
                              m.scheduledAt && m.scheduledAt !== 'لم يتحدد'
                                ? m.scheduledAt
                                : 'الجمعة 2026-08-28 · 08:00 مساءً',
                            scheduledDate: m.scheduledDate || '2026-08-28',
                            scheduledTime: m.scheduledTime || '08:00',
                            scheduledPeriod: m.scheduledPeriod || ('مساءً' as const),
                            scheduledDay: m.scheduledDay || 'الجمعة',
                            status: m.status,
                            isNextUpcoming: false,
                          }))
                      )
                      .slice(0, 5);
                    if (sampleFixtures.length > 0) {
                      sampleFixtures[0] = { ...sampleFixtures[0], isNextUpcoming: true };
                    }
                    const previewEmail =
                      sampleFixtures.length > 0
                        ? buildTeamScheduleEmailTemplate({
                            recipientName: sampleTeamName,
                            teamDisplayName: sampleTeamName,
                            tournamentTitle: managedTournament.title,
                            gameName: previewGameName,
                            venueName: managedTournament.venueName,
                            prizePool: managedTournament.prizePool,
                            fixtures: sampleFixtures,
                            appUrl:
                              typeof window !== 'undefined' ? window.location.origin : '',
                            lang,
                          })
                        : buildPlayerEmailTemplate({
                            playerName: sampleTeamName,
                            tournamentTitle: managedTournament.title,
                            gameName: previewGameName,
                            groupName: translateGroupName(
                              firstRoundMatch?.groupName || 'المجموعة أ',
                              lang
                            ),
                            scheduledAt: 'الجمعة 9:00 م',
                            matchLabel: 'مباراة #1',
                            opponentName: isAr ? 'أحمد طارق' : 'Ahmed Tarek',
                            venueName: managedTournament.venueName,
                            prizePool: managedTournament.prizePool,
                            appUrl:
                              typeof window !== 'undefined' ? window.location.origin : '',
                            lang,
                          });

                    return (
                      <div className="rounded-2xl border border-[#D4FF00]/30 bg-[#070811] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-slate-300 font-medium">
                            {isAr
                              ? 'معاينة قالب البريد الإلكتروني الفعلي (HTML)'
                              : 'Live HTML Email Template Preview'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (navigator.clipboard) {
                                navigator.clipboard.writeText(previewEmail.html).catch(() => {});
                              }
                              setCopiedEmailHtml(true);
                              window.setTimeout(() => setCopiedEmailHtml(false), 2000);
                            }}
                            className="min-h-[32px] px-3 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#D4FF00]/50 text-[11px] font-semibold text-white flex items-center gap-1.5"
                          >
                            {copiedEmailHtml ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-[#D4FF00]" />
                            )}
                            <span>
                              {copiedEmailHtml
                                ? isAr
                                  ? 'تم نسخ كود HTML'
                                  : 'HTML Copied'
                                : isAr
                                ? 'نسخ كود HTML للقالب'
                                : 'Copy Template HTML'}
                            </span>
                          </button>
                        </div>

                        <iframe
                          title={
                            isAr
                              ? 'معاينة قالب البريد الإلكتروني الاحترافي'
                              : 'Email Template Preview'
                          }
                          srcDoc={previewEmail.html}
                          sandbox=""
                          className="w-full h-[540px] rounded-xl border border-white/10 bg-[#070811]"
                        />
                      </div>
                    );
                  })()}
              </section>

              {/* AI Tools Row: 1) 8-Group Home & Away Scheduler  2) AI Direct Matchups from Entered Results */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Tool 1: AI Home & Away across 8 Groups */}
                <div className="bg-[#0E1222] border border-[#D4FF00]/25 rounded-2xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-white flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-[#D4FF00]" />
                        <span>
                          {isAr
                            ? `1. توليد ماتشات الذهاب والعودة بالـ AI (${managedActiveGroups.length} مجموعات)`
                            : `1. AI Home & Away Match Generator (${managedActiveGroups.length} Groups)`}
                        </span>
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        {isAr
                          ? 'يوزع الفرق على المجموعات (4 فرق بحد أقصى في كل مجموعة) بنظام الذهاب والعودة ويكتب الموعد «لم يتحدد».'
                          : 'Distributes teams into groups (max 4 teams per group) in Home & Away format and initializes match times as TBD.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder={
                        isAr
                          ? 'تعليمات اختيارية للـ AI (مثال: توزيع متوازن)'
                          : 'Optional AI instructions (e.g., balanced seeding)'
                      }
                      className="flex-1 min-h-[42px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white placeholder:text-slate-500"
                    />
                    <button
                      type="button"
                      disabled={aiScheduling || allRound0Participants.length < 2}
                      onClick={async () => {
                        setAiScheduling(true);
                        setAiSummary(null);
                        try {
                          const result = await onAiSchedule(managedTournament.id, aiPrompt);
                          if (result.ok && result.summaryAr) {
                            setAiSummary(result.summaryAr);
                            setActiveRoundIndex(0);
                          }
                        } finally {
                          setAiScheduling(false);
                        }
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-700 disabled:text-slate-400 text-[#070811] text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {aiScheduling
                          ? isAr
                            ? 'جاري التوليد...'
                            : 'Generating...'
                          : isAr
                          ? 'تحديد ذهاب وعودة بالـ AI'
                          : 'AI Schedule Home & Away'}
                      </span>
                    </button>
                  </div>

                  {aiSummary && (
                    <div className="bg-[#070811] border border-emerald-500/30 rounded-lg px-3 py-2 text-xs text-emerald-300">
                      {aiSummary}
                    </div>
                  )}
                </div>

                {/* Tool 2: AI Places Direct Matchups Based on Admin's Entered Results */}
                <div className="bg-[#0E1222] border border-emerald-500/25 rounded-2xl p-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-emerald-400" />
                      <span>
                        {isAr
                          ? '2. تجهيز ماتشات الأدوار الإقصائية حسب النتائج'
                          : '2. Seed Knockout Matches from Group Scores'}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      {isAr
                        ? 'يرتب المتأهلين تلقائياً من نتائج المجموعات ويجهز الأدوار الإقصائية حتى النهائي.'
                        : 'Ranks group qualifiers from entered scores and seeds the knockout bracket through the Final.'}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={aiDirectPrompt}
                      onChange={(e) => setAiDirectPrompt(e.target.value)}
                      placeholder={
                        isAr
                          ? 'تعليمات إضافية (مثال: تجنب مواجهة نفس المجموعة)'
                          : 'Extra instructions (e.g., avoid same-group rematches)'
                      }
                      className="flex-1 min-h-[42px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white placeholder:text-slate-500"
                    />
                    <button
                      type="button"
                      disabled={aiDirectLoading || managedTournament.rounds.length < 2}
                      onClick={async () => {
                        setAiDirectLoading(true);
                        try {
                          const res = await onAiDirectMatchups(
                            managedTournament.id,
                            aiDirectPrompt
                          );
                          if (res.ok) {
                            if (res.summaryAr) setAiDirectSummary(res.summaryAr);
                            setActiveRoundIndex(1);
                          }
                        } finally {
                          setAiDirectLoading(false);
                        }
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 disabled:text-slate-400 text-[#070811] text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {aiDirectLoading
                          ? isAr
                            ? 'جاري تجهيز الماتشات...'
                            : 'Seeding Matches...'
                          : isAr
                          ? 'تأهيل وتجهيز الأدوار الإقصائية'
                          : 'Seed Knockout Matches'}
                      </span>
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoAiPlaceOnSave}
                      onChange={(e) => setAutoAiPlaceOnSave(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500 rounded"
                    />
                    <span>
                      {isAr
                        ? 'تأهيل الأول والثاني تلقائياً عند انتهاء ماتشات كل مجموعة'
                        : 'Auto-qualify Top 2 whenever a group finishes its matches'}
                    </span>
                  </label>

                  {aiDirectSummary && (
                    <div className="bg-[#070811] border border-emerald-500/30 rounded-lg px-3 py-2 text-xs text-emerald-300">
                      {aiDirectSummary}
                    </div>
                  )}
                </div>
              </section>

              {/* Round Switcher: Groups vs Direct Knockout Matchups + Group Standings */}
              <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 space-y-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 bracket-scroll">
                    {managedTournament.rounds.map((r, idx) => {
                      const active = idx === activeRoundIndex;
                      const roundLabel = translateRoundName(r.nameAr, lang);
                      return (
                        <button
                          key={r.roundIndex}
                          type="button"
                          onClick={() => setActiveRoundIndex(idx)}
                          className={`min-h-[42px] px-4 py-2 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                            active
                              ? 'bg-[#D4FF00] border-[#D4FF00] text-[#070811]'
                              : 'bg-[#070811] border-white/10 text-slate-300 hover:text-white'
                          }`}
                        >
                          {idx === 0
                            ? isAr
                              ? `المجموعات (${managedActiveGroups.length}): ${roundLabel}`
                              : `${managedActiveGroups.length} Groups: ${roundLabel}`
                            : roundLabel}{' '}
                          ({r.matches.length})
                        </button>
                      );
                    })}
                  </div>

                  {activeRoundIndex === 0 && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {onGenerateGroupMatches && (
                        <button
                          type="button"
                          disabled={generatingGroupMatchesMode !== null}
                          onClick={async () => {
                            setGeneratingGroupMatchesMode('home_away');
                            try {
                              await onGenerateGroupMatches(managedTournament.id, 'home_away');
                            } finally {
                              setGeneratingGroupMatchesMode(null);
                            }
                          }}
                          className="min-h-[40px] px-3.5 rounded-xl bg-[#22D3EE]/15 border border-[#22D3EE]/40 hover:bg-[#22D3EE]/25 text-[#22D3EE] text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span className="tabular-nums">
                            {generatingGroupMatchesMode === 'home_away'
                              ? isAr
                                ? 'جاري الإنشاء...'
                                : 'Generating...'
                              : isAr
                              ? `توليد ماتشات المجموعات (${managedActiveGroups.length * 12} ماتش · ذهاب وعودة)`
                              : `Group Stage (${managedActiveGroups.length * 12} Matches · Home & Away)`}
                          </span>
                        </button>
                      )}

                      {onSimulateDummyGroupResults &&
                        allRound0Participants.some((p) => Boolean(p.isDummy)) && (
                          <button
                            type="button"
                            disabled={simulatingDummyResults || addingDummies || clearingDummies}
                            onClick={async () => {
                              setSimulatingDummyResults(true);
                              try {
                                await onSimulateDummyGroupResults(managedTournament.id, {
                                  groupName: adminGroupFilter === 'all' ? 'all' : adminGroupFilter,
                                });
                              } finally {
                                setSimulatingDummyResults(false);
                              }
                            }}
                            className="min-h-[40px] px-3.5 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/45 hover:bg-[#D4FF00]/25 disabled:opacity-45 text-[#D4FF00] text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <Bot className="w-3.5 h-3.5" />
                            <span>
                              {simulatingDummyResults
                                ? isAr
                                  ? 'جاري تعبئة النتائج...'
                                  : 'Simulating...'
                                : adminGroupFilter !== 'all'
                                ? isAr
                                  ? `نتائج وهمية (${translateGroupName(adminGroupFilter, lang)})`
                                  : `Dummy Results (${translateGroupName(adminGroupFilter, lang)})`
                                : isAr
                                ? 'نتائج وهمية لماتشات المجموعات'
                                : 'Dummy Group Results'}
                            </span>
                          </button>
                        )}

                      <button
                        type="button"
                        onClick={() => onUpdateMatchup(managedTournament.id, { shuffle: true })}
                        className="min-h-[40px] px-3.5 rounded-xl border border-[#D4FF00]/40 text-[#22D3EE] hover:bg-[#D4FF00]/10 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        <span>{isAr ? 'توزيع عشوائي' : 'Shuffle Draw'}</span>
                      </button>

                      <select
                        aria-label={
                          isAr ? 'تصفية الماتشات حسب المجموعة' : 'Filter matches by group'
                        }
                        value={adminGroupFilter}
                        onChange={(e) => setAdminGroupFilter(e.target.value)}
                        className="min-h-[40px] bg-[#070811] border border-white/15 rounded-xl px-3 text-xs text-white"
                      >
                        <option value="all">
                          {isAr
                            ? `جميع المجموعات (${managedActiveGroups.length})`
                            : `All Groups (${managedActiveGroups.length})`}
                        </option>
                        {managedActiveGroups.map((gn) => (
                          <option key={gn} value={gn}>
                            {translateGroupName(gn, lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* All-Rounds Schedule & Qualifiers Pipeline (Groups -> R16 -> QF -> SF -> 3rd/4th -> Final) */}
                {managedTournament.rounds.length > 0 && (() => {
                  const completedGroupQualifiers = round0
                    ? managedActiveGroups
                        .map((gn) => {
                          const gMatches = round0.matches.filter(
                            (m) => m.groupName === gn && m.participantA && m.participantB
                          );
                          const isDone =
                            gMatches.length > 0 && gMatches.every((m) => m.status === 'completed');
                          const rows = standingsByGroup[gn] || [];
                          return {
                            groupName: gn,
                            isDone,
                            first: rows[0] || null,
                            second: rows[1] || null,
                          };
                        })
                        .filter((item) => item.isDone && item.first && item.second)
                    : [];

                  const allGroupsFinished =
                    managedActiveGroups.length > 0 &&
                    completedGroupQualifiers.length === managedActiveGroups.length;
                  const isFull32Registered =
                    managedTournament.registeredCount >= managedTournament.maxSlots;
                  const totalTournamentMatches = managedTournament.rounds.reduce(
                    (sum, r) => sum + r.matches.length,
                    0
                  );
                  const totalScheduledMatches = managedTournament.rounds.reduce(
                    (sum, r) =>
                      sum +
                      r.matches.filter((m) => m.scheduledAt && m.scheduledAt !== 'لم يتحدد').length,
                    0
                  );
                  const knockoutRounds = managedTournament.rounds.filter((r) => r.roundIndex >= 1);

                  return (
                    <div className="rounded-2xl border border-[#22D3EE]/30 bg-[#070811] p-4 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-extrabold text-white flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-[#D4FF00] shrink-0" />
                            <span>
                              {allGroupsFinished
                                ? isAr
                                  ? 'اكتملت مباريات المجموعات — المتأهلون جاهزون للأدوار الإقصائية حتى النهائي'
                                  : 'Group Stage Complete — Top 2 Qualifiers Ready Through the Final'
                                : isFull32Registered
                                ? isAr
                                  ? 'اكتمل تسجيل الـ 32 — حدد مواعيد كل الماتشات من المجموعات حتى النهائي (بانتظار المتأهل)'
                                  : 'All 32 Registered — Schedule Every Match from Groups Through the Final'
                                : isAr
                                ? 'خريطة المواعيد والأدوار من دور المجموعات حتى النهائي'
                                : 'All-Rounds Schedule & Progression Map (Groups to Final)'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                            {isAr
                              ? `المسجلون: ${managedTournament.registeredCount}/${managedTournament.maxSlots} · المواعيد المحددة: ${totalScheduledMatches}/${totalTournamentMatches} مباراة · المجموعات المكتملة: ${completedGroupQualifiers.length}/${managedActiveGroups.length}`
                              : `Registered: ${managedTournament.registeredCount}/${managedTournament.maxSlots} · Scheduled: ${totalScheduledMatches}/${totalTournamentMatches} matches · Completed groups: ${completedGroupQualifiers.length}/${managedActiveGroups.length}`}
                          </p>
                        </div>

                        {activeRoundIndex === 0 && knockoutRounds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setActiveRoundIndex(1)}
                            className="min-h-[38px] px-3.5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold whitespace-nowrap shrink-0"
                          >
                            {completedGroupQualifiers.length > 0
                              ? isAr
                                ? `إدارة ${translateRoundName(knockoutRounds[0].nameAr, lang)} ←`
                                : `Manage ${translateRoundName(knockoutRounds[0].nameAr, lang)} →`
                              : isAr
                              ? `تحديد مواعيد ${translateRoundName(knockoutRounds[0].nameAr, lang)} ←`
                              : `Schedule ${translateRoundName(knockoutRounds[0].nameAr, lang)} →`}
                          </button>
                        )}
                      </div>

                      {/* Qualified Top 2 per Group (shown once any group finishes) */}
                      {completedGroupQualifiers.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                          {completedGroupQualifiers.map((item) => (
                            <div
                              key={item.groupName}
                              className="rounded-xl border border-white/10 bg-[#0E1222] p-2.5 space-y-1.5"
                            >
                              <div className="text-[11px] font-extrabold text-[#D4FF00]">
                                {translateGroupName(item.groupName, lang)}
                              </div>
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="text-emerald-300 font-bold truncate">
                                  1. {item.first!.participant.teamName || item.first!.participant.name}
                                </span>
                                <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
                                  {item.first!.points} {isAr ? 'ن' : 'pts'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="text-[#22D3EE] font-bold truncate">
                                  2. {item.second!.participant.teamName || item.second!.participant.name}
                                </span>
                                <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
                                  {item.second!.points} {isAr ? 'ن' : 'pts'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Interactive All-Rounds Cards (Groups + R16 -> QF -> SF -> 3rd/4th -> Final) */}
                      <div className="pt-2 border-t border-white/[0.08] space-y-2">
                        <div className="text-xs font-semibold text-slate-300">
                          {isAr
                            ? 'اضغط على أي دور لتحديد مواعيد مبارياته مسبقاً أو إدخال نتائجه (الأدوار الفارغة تعرض «بانتظار المتأهل»):'
                            : 'Click any round to pre-schedule its matches or enter results (empty slots display "Awaiting Qualifier"):'}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                          {managedTournament.rounds.map((kr, roundIdxInTournament) => {
                            const isSelected = activeRoundIndex === roundIdxInTournament;
                            const totalMatches = kr.matches.length;
                            const scheduledCount = kr.matches.filter(
                              (m) => m.scheduledAt && m.scheduledAt !== 'لم يتحدد'
                            ).length;
                            const readyMatches = kr.matches.filter(
                              (m) => m.participantA && m.participantB
                            ).length;
                            const doneMatches = kr.matches.filter(
                              (m) => m.status === 'completed'
                            ).length;
                            const isGroupRound = roundIdxInTournament === 0;
                            const isSingleLegStage =
                              !isGroupRound &&
                              (kr.matches.length === 1 ||
                                kr.matches.every(
                                  (m) => m.isThirdPlace || m.leg === 'مباراة واحدة'
                                ));

                            return (
                              <button
                                key={kr.roundIndex}
                                type="button"
                                onClick={() => setActiveRoundIndex(roundIdxInTournament)}
                                className={`rounded-xl border p-2.5 text-start transition-colors space-y-1 ${
                                  isSelected
                                    ? 'bg-[#D4FF00]/15 border-[#D4FF00] text-white'
                                    : doneMatches === totalMatches && totalMatches > 0
                                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-200 hover:border-emerald-400'
                                    : scheduledCount > 0 || readyMatches > 0
                                    ? 'bg-[#0E1222] border-[#22D3EE]/40 text-white hover:border-[#22D3EE]'
                                    : 'bg-[#0E1222] border-white/10 text-slate-300 hover:border-white/25 hover:text-white'
                                }`}
                              >
                                <div className="text-xs font-extrabold truncate">
                                  {translateRoundName(kr.nameAr, lang)}
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {isGroupRound
                                    ? isAr
                                      ? 'ذهاب وإياب (8 مجموعات)'
                                      : 'Home & Away (Groups)'
                                    : isSingleLegStage
                                    ? isAr
                                      ? 'مباراة واحدة'
                                      : 'Single Match'
                                    : isAr
                                    ? 'ذهاب وإياب'
                                    : 'Home & Away'}
                                </div>
                                <div className="text-[11px] font-mono-num text-[#D4FF00]">
                                  {isAr
                                    ? `مجدول ${scheduledCount}/${totalMatches}`
                                    : `Sched ${scheduledCount}/${totalMatches}`}
                                </div>
                                <div className="text-[10px] font-mono-num text-[#22D3EE] truncate">
                                  {readyMatches === 0
                                    ? isAr
                                      ? 'بانتظار المتأهل'
                                      : 'Awaiting Qualifier'
                                    : `${doneMatches}/${totalMatches} ${isAr ? 'مكتمل' : 'done'}`}
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        {/* Direct Pre-Schedule Table for ALL Knockout Rounds (R16, QF, SF, 3rd Place, Final) */}
                        {onUpdateRoundSchedule && knockoutRounds.length > 0 && (
                          <div className="pt-3 border-t border-white/[0.08] space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-extrabold text-[#D4FF00]">
                                  {isAr
                                    ? 'تحديد مواعيد دور الـ 16 و دور الـ 8 و دور الـ 4 و المركز الثالث والرابع و النهائي قبل وصول المتأهلين'
                                    : 'Pre-Schedule Round of 16, Round of 8, Round of 4, 3rd Place & Final Before Qualifiers Arrive'}
                                </div>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                  {isAr
                                    ? 'حدد تاريخ وساعة كل دور من هنا مباشرة أثناء بقاء الخانات «بانتظار المتأهل» — أو افتح مباريات الدور لتخصيص كل مباراة.'
                                    : 'Set date & time directly for each round below while slots still say "Awaiting Qualifier", or open the round to customize individual matches.'}
                                </p>
                              </div>
                            </div>

                            <div className="space-y-2">
                              {knockoutRounds.map((kr) => {
                                const roundIdxInTournament = managedTournament.rounds.findIndex(
                                  (r) => r.roundIndex === kr.roundIndex
                                );
                                const isSingleLegStage =
                                  kr.matches.length === 1 ||
                                  kr.matches.every(
                                    (m) => m.isThirdPlace || m.leg === 'مباراة واحدة'
                                  );
                                const totalMatches = kr.matches.length;
                                const scheduledMatches = kr.matches.filter(
                                  (m) => m.scheduledAt && m.scheduledAt !== 'لم يتحدد'
                                );
                                const readyMatches = kr.matches.filter(
                                  (m) => m.participantA && m.participantB
                                ).length;
                                const firstScheduledMatch = scheduledMatches[0];
                                const existingT24 = firstScheduledMatch
                                  ? to24HourFromPeriod(
                                      firstScheduledMatch.scheduledTime,
                                      firstScheduledMatch.scheduledPeriod
                                    )
                                  : null;
                                const fallbackTime24 = existingT24
                                  ? `${String(existingT24.hour24).padStart(2, '0')}:${String(
                                      existingT24.minute
                                    ).padStart(2, '0')}`
                                  : '20:00';
                                const rowDraft = knockoutRowDrafts[kr.roundIndex] || {
                                  date: firstScheduledMatch?.scheduledDate || getTodayIsoLocal(),
                                  time24: fallbackTime24,
                                  leg: 'all' as const,
                                };

                                return (
                                  <div
                                    key={kr.roundIndex}
                                    className="rounded-xl border border-white/10 bg-[#0E1222] p-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3"
                                  >
                                    <div className="min-w-0 space-y-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-xs sm:text-sm font-extrabold text-white">
                                          {translateRoundName(kr.nameAr, lang)}
                                        </span>
                                        <span className="text-[11px] text-[#22D3EE] font-semibold">
                                          {isSingleLegStage
                                            ? isAr
                                              ? `مباراة واحدة (${totalMatches})`
                                              : `Single Match (${totalMatches})`
                                            : isAr
                                            ? `ذهاب وإياب (${totalMatches} مباراة)`
                                            : `Home & Away (${totalMatches} matches)`}
                                        </span>
                                        {readyMatches === 0 && (
                                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white/[0.06] border border-white/10 text-slate-300">
                                            {isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier'}
                                          </span>
                                        )}
                                      </div>

                                      <div className="text-[11px] font-mono-num text-slate-400 flex flex-wrap items-center gap-2">
                                        <span
                                          className={
                                            scheduledMatches.length === totalMatches
                                              ? 'text-emerald-300 font-bold'
                                              : scheduledMatches.length > 0
                                              ? 'text-[#D4FF00] font-bold'
                                              : 'text-slate-400'
                                          }
                                        >
                                          {isAr
                                            ? `مجدول: ${scheduledMatches.length}/${totalMatches}`
                                            : `Scheduled: ${scheduledMatches.length}/${totalMatches}`}
                                        </span>
                                        {firstScheduledMatch?.scheduledAt &&
                                          firstScheduledMatch.scheduledAt !== 'لم يتحدد' && (
                                            <>
                                              <span aria-hidden="true">·</span>
                                              <span className="text-emerald-300 truncate">
                                                {translateSchedule(
                                                  firstScheduledMatch.scheduledAt,
                                                  lang
                                                )}
                                              </span>
                                            </>
                                          )}
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                                      <input
                                        type="date"
                                        dir="ltr"
                                        aria-label={
                                          isAr
                                            ? `تاريخ ${kr.nameAr}`
                                            : `Date for ${translateRoundName(kr.nameAr, lang)}`
                                        }
                                        value={rowDraft.date}
                                        onChange={(e) =>
                                          setKnockoutRowDrafts((prev) => ({
                                            ...prev,
                                            [kr.roundIndex]: {
                                              ...rowDraft,
                                              date: e.target.value,
                                            },
                                          }))
                                        }
                                        className="min-h-[36px] bg-[#070811] border border-white/15 rounded-lg px-2 text-xs text-white font-mono-num [color-scheme:dark]"
                                      />
                                      <input
                                        type="time"
                                        dir="ltr"
                                        aria-label={
                                          isAr
                                            ? `ساعة ${kr.nameAr}`
                                            : `Time for ${translateRoundName(kr.nameAr, lang)}`
                                        }
                                        value={rowDraft.time24}
                                        onChange={(e) =>
                                          setKnockoutRowDrafts((prev) => ({
                                            ...prev,
                                            [kr.roundIndex]: {
                                              ...rowDraft,
                                              time24: e.target.value,
                                            },
                                          }))
                                        }
                                        className="min-h-[36px] bg-[#070811] border border-white/15 rounded-lg px-2 text-xs text-white font-mono-num [color-scheme:dark]"
                                      />
                                      {!isSingleLegStage && (
                                        <select
                                          aria-label={
                                            isAr
                                              ? `اختيار الذهاب أو الإياب لدور ${kr.nameAr}`
                                              : `Leg filter for ${translateRoundName(kr.nameAr, lang)}`
                                          }
                                          value={rowDraft.leg}
                                          onChange={(e) =>
                                            setKnockoutRowDrafts((prev) => ({
                                              ...prev,
                                              [kr.roundIndex]: {
                                                ...rowDraft,
                                                leg: e.target.value as 'all' | 'ذهاب' | 'عودة',
                                              },
                                            }))
                                          }
                                          className="min-h-[36px] bg-[#070811] border border-white/15 rounded-lg px-2 text-xs text-white"
                                        >
                                          <option value="all">
                                            {isAr ? 'ذهاب + إياب' : 'Both Legs'}
                                          </option>
                                          <option value="ذهاب">
                                            {isAr ? 'الذهاب فقط' : '1st Leg'}
                                          </option>
                                          <option value="عودة">
                                            {isAr ? 'الإياب فقط' : '2nd Leg'}
                                          </option>
                                        </select>
                                      )}
                                      <button
                                        type="button"
                                        disabled={
                                          savingKnockoutRoundIdx === kr.roundIndex || !rowDraft.date
                                        }
                                        onClick={async () => {
                                          const tParts = (rowDraft.time24 || '20:00')
                                            .split(':')
                                            .map(Number);
                                          const hh = Number.isFinite(tParts[0]) ? tParts[0] : 20;
                                          const mm = Number.isFinite(tParts[1]) ? tParts[1] : 0;
                                          const { time12, period } = from24HourToPeriod(hh, mm);
                                          const dayName = getDayNameFromDate(rowDraft.date, 'ar');
                                          const time24Norm = `${String(hh).padStart(
                                            2,
                                            '0'
                                          )}:${String(mm).padStart(2, '0')}`;
                                          const parsedEpoch = new Date(
                                            `${rowDraft.date}T${time24Norm}:00`
                                          ).getTime();
                                          const finalSchedule = formatMatchScheduleDisplay({
                                            date: rowDraft.date,
                                            time: time12,
                                            period,
                                            dayName,
                                          });
                                          setSavingKnockoutRoundIdx(kr.roundIndex);
                                          try {
                                            const res = await onUpdateRoundSchedule(
                                              managedTournament.id,
                                              kr.roundIndex,
                                              {
                                                scheduledAt: finalSchedule,
                                                scheduledDate: rowDraft.date,
                                                scheduledTime: time12,
                                                scheduledPeriod: period,
                                                scheduledDay: dayName,
                                                ...(Number.isFinite(parsedEpoch)
                                                  ? { scheduledAtMs: parsedEpoch }
                                                  : {}),
                                                leg: isSingleLegStage ? 'all' : rowDraft.leg,
                                                onlyUnscheduled: false,
                                              }
                                            );
                                            if (
                                              !emailServiceConfigured &&
                                              res?.emailTargets?.length &&
                                              onSendViaGmailOAuth
                                            ) {
                                              setPendingGmailConfirm({
                                                matchLabel: `${managedTournament.title} — ${translateRoundName(kr.nameAr, lang)}`,
                                                scheduledAt: finalSchedule,
                                                targets: res.emailTargets,
                                              });
                                            }
                                          } finally {
                                            setSavingKnockoutRoundIdx(null);
                                          }
                                        }}
                                        className="min-h-[36px] px-3 rounded-lg bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:opacity-45 text-[#070811] text-xs font-extrabold whitespace-nowrap"
                                      >
                                        {savingKnockoutRoundIdx === kr.roundIndex
                                          ? isAr
                                            ? 'حفظ...'
                                            : 'Saving...'
                                          : isAr
                                          ? 'تحديد الموعد'
                                          : 'Save'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setActiveRoundIndex(roundIdxInTournament)}
                                        className="min-h-[36px] px-2.5 rounded-lg border border-white/15 bg-[#070811] hover:border-[#22D3EE] text-[11px] font-bold text-slate-200 whitespace-nowrap"
                                      >
                                        {isAr ? 'عرض الماتشات' : 'Matches'}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {managedTournament.winnerName && (
                          <div className="rounded-xl border border-amber-400/45 bg-amber-400/10 px-3.5 py-2 text-xs font-extrabold text-amber-300 flex items-center gap-2">
                            <Award className="w-4 h-4 shrink-0" />
                            <span>
                              {isAr
                                ? `البطل الرسمي المتوج: ${managedTournament.winnerName}`
                                : `Official Champion: ${managedTournament.winnerName}`}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Group Interactive Drag & Drop + Standings Board (4 teams per group) */}
                {activeRoundIndex === 0 && round0 && (
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <div className="text-xs font-semibold text-slate-200">
                        {isAr
                          ? `المجموعات (${managedActiveGroups.length} مجموعات × 4 فرق) وترتيب النقاط — اسحب الفريق لنقله:`
                          : `Groups (${managedActiveGroups.length} × 4 Teams) & Standings — Drag to move teams:`}
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {isAr
                          ? `إجمالي الفرق: ${allRound0Participants.length} / ${managedTournament.maxSlots}`
                          : `Total Teams: ${allRound0Participants.length} / ${managedTournament.maxSlots}`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {managedActiveGroups.map((gn) => {
                        const rows = standingsByGroup[gn] || [];
                        const isGroupDropTarget =
                          dragOverGroup === gn && dragPayload?.kind === 'player';
                        return (
                          <div
                            key={gn}
                            onDragOver={(e: DragEvent<HTMLDivElement>) => {
                              if (dragPayload?.kind !== 'player') return;
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              if (dragOverGroup !== gn) setDragOverGroup(gn);
                            }}
                            onDragLeave={() => {
                              if (dragOverGroup === gn) setDragOverGroup(null);
                            }}
                            onDrop={(e: DragEvent<HTMLDivElement>) => {
                              e.preventDefault();
                              if (dragPayload?.kind === 'player') {
                                const targetParticipantId = dragPayload.participantId;
                                clearDragState();
                                onUpdateMatchup(managedTournament.id, {
                                  moveToGroup: { participantId: targetParticipantId, targetGroup: gn },
                                });
                              }
                            }}
                            className={`bg-[#070811] rounded-xl p-3 border transition-colors space-y-2.5 min-h-[140px] ${
                              isGroupDropTarget
                                ? 'border-[#D4FF00] bg-[#D4FF00]/10'
                                : 'border-white/[0.08]'
                            }`}
                          >
                            <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setAdminGroupFilter((prev) => (prev === gn ? 'all' : gn))
                                }
                                className={`text-xs font-bold transition-colors ${
                                  adminGroupFilter === gn
                                    ? 'text-[#22D3EE] underline'
                                    : 'text-[#D4FF00] hover:text-[#22D3EE]'
                                }`}
                                title={
                                  isAr
                                    ? 'اضغط لتصفية ماتشات هذه المجموعة بالأسفل'
                                    : 'Click to filter matches for this group below'
                                }
                              >
                                {translateGroupName(gn, lang)}
                              </button>
                              <span className="text-[11px] font-mono-num text-slate-400">
                                {isAr ? `${rows.length}/4 فرق` : `${rows.length}/4 teams`}
                              </span>
                            </div>

                            {rows.length === 0 ? (
                              <div className="text-[11px] text-slate-500 py-5 text-center border border-dashed border-white/10 rounded-lg">
                                {isAr ? 'اسحب أي لاعب وأفلته هنا' : 'Drop any player here'}
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {rows.map((row, rankIdx) => {
                                  const p = row.participant;
                                  const gd = row.goalsFor - row.goalsAgainst;
                                  const gdLabel = gd > 0 ? `+${gd}` : `${gd}`;
                                  const isLeader = rankIdx === 0 && row.played > 0;
                                  const isRunnerUp = rankIdx === 1 && row.played > 0;
                                  return (
                                    <div
                                      key={p.id}
                                      draggable
                                      onDragStart={(e: DragEvent<HTMLDivElement>) => {
                                        e.dataTransfer.effectAllowed = 'move';
                                        e.dataTransfer.setData('text/plain', p.id);
                                        setDragPayload({ kind: 'player', participantId: p.id });
                                      }}
                                      onDragEnd={clearDragState}
                                      className={`rounded-lg p-2 space-y-1.5 cursor-grab active:cursor-grabbing border ${
                                        isLeader
                                          ? 'bg-emerald-500/10 border-emerald-500/45'
                                          : isRunnerUp
                                          ? 'bg-[#0E1222] border-[#22D3EE]/35'
                                          : 'bg-[#0E1222] border-white/[0.08] hover:border-[#D4FF00]/40'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-1.5">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                          <span className="text-[10px] font-mono-num text-[#D4FF00] shrink-0">
                                            #{rankIdx + 1}
                                          </span>
                                          <span className="text-xs font-semibold text-white truncate">
                                            {p.teamName || p.name}
                                          </span>
                                          {isLeader && (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                                              {isAr ? 'أول المجموعة' : '1st'}
                                            </span>
                                          )}
                                          {isRunnerUp && (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#22D3EE]/15 text-[#22D3EE] shrink-0">
                                              {isAr ? 'متأهل' : '2nd'}
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[11px] font-mono-num font-bold text-emerald-300 shrink-0">
                                          {row.points} {isAr ? 'ن' : 'pts'}
                                        </span>
                                      </div>

                                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono-num">
                                        <span>
                                          {isAr
                                            ? `لعب ${row.played} · ف ${row.wins} · ت ${row.draws} · خ ${row.losses}`
                                            : `P ${row.played} · W ${row.wins} · D ${row.draws} · L ${row.losses}`}
                                        </span>
                                        <span className="flex items-center gap-1.5">
                                          <span>
                                            {row.goalsFor}:{row.goalsAgainst}
                                          </span>
                                          <span
                                            className={`font-bold ${
                                              gd > 0
                                                ? 'text-emerald-300'
                                                : gd < 0
                                                ? 'text-rose-400'
                                                : 'text-slate-300'
                                            }`}
                                          >
                                            ({isAr ? `فارق ${gdLabel}` : `GD ${gdLabel}`})
                                          </span>
                                        </span>
                                      </div>

                                      <select
                                        aria-label={
                                          isAr
                                            ? `نقل ${p.name} إلى مجموعة`
                                            : `Move ${p.name} to group`
                                        }
                                        value={p.groupName}
                                        onChange={(e) =>
                                          onUpdateMatchup(managedTournament.id, {
                                            moveToGroup: {
                                              participantId: p.id,
                                              targetGroup: e.target.value,
                                            },
                                          })
                                        }
                                        className="w-full min-h-[32px] bg-[#070811] border border-white/10 rounded-md px-2 text-[11px] text-slate-200"
                                      >
                                        {managedActiveGroups.map((optionGroup) => (
                                          <option key={optionGroup} value={optionGroup}>
                                            {isAr ? 'نقل إلى:' : 'Move to:'}{' '}
                                            {translateGroupName(optionGroup, lang)}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Matches List: Score Entry, Schedule Editing, Drag & Drop */}
                {activeRound && (() => {
                  const renderAdminMatchCard = (m: BracketMatch) => {
                    const idx = activeRound.matches.findIndex((item) => item.id === m.id);
                    const isMatchDropTarget =
                      activeRoundIndex === 0 &&
                      dragPayload?.kind === 'match' &&
                      dragPayload.matchId !== m.id &&
                      dragOverMatchId === m.id;
                    const slotAKey = `${m.id}:A`;
                    const slotBKey = `${m.id}:B`;
                    const rawSchedule = m.scheduledAt || 'لم يتحدد';
                    const isUnscheduled = rawSchedule === 'لم يتحدد';
                    const displaySchedule = translateSchedule(rawSchedule, lang);
                    const draftSchedule = scheduleDrafts[m.id] ?? '';
                    const dtDraft = scheduleDateTimeDrafts[m.id] || { date: '', time24: '' };
                    const hasDateTimeSelection = Boolean(dtDraft.date && dtDraft.time24);
                    const computedDtPreview = (() => {
                      if (!dtDraft.date) return '';
                      const tParts = (dtDraft.time24 || '20:00').split(':').map(Number);
                      const hh = Number.isFinite(tParts[0]) ? tParts[0] : 20;
                      const mm = Number.isFinite(tParts[1]) ? tParts[1] : 0;
                      const { time12, period } = from24HourToPeriod(hh, mm);
                      const dayName = getDayNameFromDate(dtDraft.date, 'ar');
                      return formatMatchScheduleDisplay({
                        date: dtDraft.date,
                        time: time12,
                        period,
                        dayName,
                      });
                    })();
                    const scoreDraft = scoreDrafts[m.id] || {
                      scoreA: '',
                      scoreB: '',
                      penaltyA: '',
                      penaltyB: '',
                      winnerId: '',
                    };

                    return (
                      <div
                        key={m.id}
                        draggable={activeRoundIndex === 0}
                        onDragStart={(e: DragEvent<HTMLDivElement>) => {
                          if (activeRoundIndex !== 0 || dragPayload?.kind === 'slot') return;
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', m.id);
                          setDragPayload({ kind: 'match', matchId: m.id });
                        }}
                        onDragOver={(e: DragEvent<HTMLDivElement>) => {
                          if (
                            activeRoundIndex !== 0 ||
                            dragPayload?.kind !== 'match' ||
                            dragPayload.matchId === m.id
                          )
                            return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverMatchId !== m.id) setDragOverMatchId(m.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverMatchId === m.id) setDragOverMatchId(null);
                        }}
                        onDrop={(e: DragEvent<HTMLDivElement>) => {
                          if (
                            activeRoundIndex !== 0 ||
                            dragPayload?.kind !== 'match' ||
                            dragPayload.matchId === m.id
                          )
                            return;
                          e.preventDefault();
                          const fromMatchId = dragPayload.matchId;
                          clearDragState();
                          onUpdateMatchup(managedTournament.id, {
                            reorderMatches: { fromMatchId, toMatchId: m.id },
                          });
                        }}
                        onDragEnd={clearDragState}
                        className={`bg-[#070811] rounded-xl p-3.5 space-y-3 border transition-colors ${
                          isMatchDropTarget
                            ? 'border-[#D4FF00] bg-[#D4FF00]/10'
                            : m.status === 'completed'
                            ? 'border-emerald-500/35'
                            : m.status === 'live'
                            ? 'border-[#22D3EE]/40'
                            : 'border-white/[0.08]'
                        }`}
                      >
                        {/* Match Header */}
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {activeRoundIndex === 0 && (
                              <GripVertical className="w-4 h-4 text-slate-500 cursor-grab" />
                            )}
                            <span className="font-mono-num text-white font-semibold">
                              {isAr ? `مباراة #${m.matchNumber}` : `Match #${m.matchNumber}`}
                            </span>
                            {m.leg && m.leg !== 'مباراة واحدة' && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[#22D3EE]">
                                {translateLeg(m.leg, lang)}
                              </span>
                            )}
                            {m.status === 'completed' ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                                {isAr ? 'منتهية ✓' : 'Completed'}
                              </span>
                            ) : m.status === 'live' ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 inline-flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                <span>{isAr ? 'جارية' : 'Live'}</span>
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                                {isAr ? 'قائمة (بانتظار الموعد)' : 'Upcoming'}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {activeRoundIndex === 0 && (
                              <>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  aria-label={
                                    isAr
                                      ? `تحريك مباراة ${m.matchNumber} لأعلى`
                                      : `Move match ${m.matchNumber} up`
                                  }
                                  onClick={() => {
                                    const prevMatch = activeRound.matches[idx - 1];
                                    if (prevMatch) {
                                      onUpdateMatchup(managedTournament.id, {
                                        reorderMatches: {
                                          fromMatchId: m.id,
                                          toMatchId: prevMatch.id,
                                        },
                                      });
                                    }
                                  }}
                                  className="min-h-[32px] min-w-[32px] rounded-lg bg-[#0E1222] border border-white/10 flex items-center justify-center text-slate-300 hover:text-white disabled:opacity-35"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === activeRound.matches.length - 1}
                                  aria-label={
                                    isAr
                                      ? `تحريك مباراة ${m.matchNumber} لأسفل`
                                      : `Move match ${m.matchNumber} down`
                                  }
                                  onClick={() => {
                                    const nextMatch = activeRound.matches[idx + 1];
                                    if (nextMatch) {
                                      onUpdateMatchup(managedTournament.id, {
                                        reorderMatches: {
                                          fromMatchId: m.id,
                                          toMatchId: nextMatch.id,
                                        },
                                      });
                                    }
                                  }}
                                  className="min-h-[32px] min-w-[32px] rounded-lg bg-[#0E1222] border border-white/10 flex items-center justify-center text-slate-300 hover:text-white disabled:opacity-35"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <select
                                  aria-label={
                                    isAr
                                      ? `مجموعة مباراة ${m.matchNumber}`
                                      : `Match ${m.matchNumber} group`
                                  }
                                  value={m.groupName}
                                  onChange={(e) =>
                                    onUpdateMatchup(managedTournament.id, {
                                      matchId: m.id,
                                      participantAId: m.participantA?.id || null,
                                      participantBId: m.participantB?.id || null,
                                      groupName: e.target.value,
                                    })
                                  }
                                  className="min-h-[32px] bg-[#0E1222] border border-white/10 rounded-lg px-2 text-[11px] text-[#D4FF00]"
                                >
                                  {managedActiveGroups.map((gn) => (
                                    <option key={gn} value={gn}>
                                      {translateGroupName(gn, lang)}
                                    </option>
                                  ))}
                                </select>
                              </>
                            )}
                            {activeRoundIndex > 0 && (
                              <span className="text-[11px] text-[#D4FF00] font-semibold">
                                {translateGroupName(m.groupName, lang)}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Participants */}
                        {activeRoundIndex === 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div
                              draggable
                              onDragStart={(e: DragEvent<HTMLDivElement>) => {
                                e.stopPropagation();
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', slotAKey);
                                setDragPayload({ kind: 'slot', matchId: m.id, side: 'A' });
                              }}
                              onDragOver={(e: DragEvent<HTMLDivElement>) => {
                                if (dragPayload?.kind !== 'slot') return;
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                if (dragOverSlotKey !== slotAKey) setDragOverSlotKey(slotAKey);
                              }}
                              onDragLeave={() => {
                                if (dragOverSlotKey === slotAKey) setDragOverSlotKey(null);
                              }}
                              onDrop={(e: DragEvent<HTMLDivElement>) => {
                                if (dragPayload?.kind !== 'slot') return;
                                e.preventDefault();
                                e.stopPropagation();
                                const fromMatchId = dragPayload.matchId;
                                const fromSide = dragPayload.side;
                                clearDragState();
                                if (fromMatchId !== m.id || fromSide !== 'A') {
                                  onUpdateMatchup(managedTournament.id, {
                                    swapSlots: {
                                      fromMatchId,
                                      fromSide,
                                      toMatchId: m.id,
                                      toSide: 'A',
                                    },
                                  });
                                }
                              }}
                              onDragEnd={clearDragState}
                              className={`rounded-lg p-2 border space-y-1.5 ${
                                dragOverSlotKey === slotAKey
                                  ? 'border-[#D4FF00] bg-[#D4FF00]/15'
                                  : 'border-white/[0.08] bg-[#0E1222]'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] text-slate-400 cursor-grab">
                                <span>{isAr ? 'الطرف 1' : 'Side A'}</span>
                                <GripVertical className="w-3.5 h-3.5 text-slate-500" />
                              </div>
                              <select
                                aria-label={
                                  isAr
                                    ? `اختيار الطرف الأول في مباراة ${m.matchNumber}`
                                    : `Select Side A for match ${m.matchNumber}`
                                }
                                value={m.participantA?.id || ''}
                                onChange={(e) =>
                                  onUpdateMatchup(managedTournament.id, {
                                    matchId: m.id,
                                    participantAId: e.target.value || null,
                                    participantBId: m.participantB?.id || null,
                                    groupName: m.groupName,
                                  })
                                }
                                className="w-full min-h-[36px] bg-[#070811] border border-white/10 rounded-lg px-2 text-xs text-white"
                              >
                                <option value="">
                                  {isAr ? '— خانة فارغة —' : '— Empty Slot —'}
                                </option>
                                {allRound0Participants.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} (@{p.username})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div
                              draggable
                              onDragStart={(e: DragEvent<HTMLDivElement>) => {
                                e.stopPropagation();
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', slotBKey);
                                setDragPayload({ kind: 'slot', matchId: m.id, side: 'B' });
                              }}
                              onDragOver={(e: DragEvent<HTMLDivElement>) => {
                                if (dragPayload?.kind !== 'slot') return;
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                if (dragOverSlotKey !== slotBKey) setDragOverSlotKey(slotBKey);
                              }}
                              onDragLeave={() => {
                                if (dragOverSlotKey === slotBKey) setDragOverSlotKey(null);
                              }}
                              onDrop={(e: DragEvent<HTMLDivElement>) => {
                                if (dragPayload?.kind !== 'slot') return;
                                e.preventDefault();
                                e.stopPropagation();
                                const fromMatchId = dragPayload.matchId;
                                const fromSide = dragPayload.side;
                                clearDragState();
                                if (fromMatchId !== m.id || fromSide !== 'B') {
                                  onUpdateMatchup(managedTournament.id, {
                                    swapSlots: {
                                      fromMatchId,
                                      fromSide,
                                      toMatchId: m.id,
                                      toSide: 'B',
                                    },
                                  });
                                }
                              }}
                              onDragEnd={clearDragState}
                              className={`rounded-lg p-2 border space-y-1.5 ${
                                dragOverSlotKey === slotBKey
                                  ? 'border-[#D4FF00] bg-[#D4FF00]/15'
                                  : 'border-white/[0.08] bg-[#0E1222]'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] text-slate-400 cursor-grab">
                                <span>{isAr ? 'الطرف 2' : 'Side B'}</span>
                                <GripVertical className="w-3.5 h-3.5 text-slate-500" />
                              </div>
                              <select
                                aria-label={
                                  isAr
                                    ? `اختيار الطرف الثاني في مباراة ${m.matchNumber}`
                                    : `Select Side B for match ${m.matchNumber}`
                                }
                                value={m.participantB?.id || ''}
                                onChange={(e) =>
                                  onUpdateMatchup(managedTournament.id, {
                                    matchId: m.id,
                                    participantAId: m.participantA?.id || null,
                                    participantBId: e.target.value || null,
                                    groupName: m.groupName,
                                  })
                                }
                                className="w-full min-h-[36px] bg-[#070811] border border-white/10 rounded-lg px-2 text-xs text-white"
                              >
                                <option value="">
                                  {isAr ? '— خانة فارغة —' : '— Empty Slot —'}
                                </option>
                                {allRound0Participants.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} (@{p.username})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        ) : (
                          <div className="bg-[#0E1222] border border-white/[0.08] rounded-lg px-3 py-2 space-y-1">
                            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-xs">
                              <span
                                className={`truncate font-semibold text-start ${
                                  m.participantA ? 'text-white' : 'text-slate-400'
                                }`}
                              >
                                {m.participantA?.name ||
                                  (isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier')}
                              </span>
                              <span className="text-[#D4FF00] font-extrabold text-[11px] shrink-0">
                                {isAr ? 'قدام' : 'VS'}
                              </span>
                              <span
                                className={`truncate font-semibold text-end ${
                                  m.participantB ? 'text-white' : 'text-slate-400'
                                }`}
                              >
                                {m.participantB?.name ||
                                  (isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier')}
                              </span>
                            </div>
                            {(!m.participantA || !m.participantB) && (
                              <div className="text-[10px] text-center text-[#22D3EE] pt-1 border-t border-white/[0.05]">
                                {!isUnscheduled
                                  ? isAr
                                    ? `موعد مسبق محدد (${displaySchedule}) · بانتظار المتأهل`
                                    : `Pre-scheduled (${displaySchedule}) · Awaiting Qualifier`
                                  : isAr
                                  ? 'يمكنك تحديد الموعد مسبقاً بالأسفل أثناء انتظار المتأهل'
                                  : 'You can pre-schedule this match below while awaiting qualifiers'}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Direct Match Score & Result Entry */}
                        {m.participantA && m.participantB && (() => {
                          const hasRoundTwoLegs = activeRound.matches.some(
                            (tm) => tm.leg === 'ذهاب' || tm.leg === 'عودة'
                          );
                          const tieIdxVal =
                            typeof m.tieIndex === 'number' ? m.tieIndex : Math.floor(idx / 2);
                          const tieMatches = m.isThirdPlace
                            ? [m]
                            : hasRoundTwoLegs
                            ? activeRound.matches.filter(
                                (tm, tIdx) =>
                                  !tm.isThirdPlace &&
                                  (typeof tm.tieIndex === 'number'
                                    ? tm.tieIndex === tieIdxVal
                                    : Math.floor(tIdx / 2) === tieIdxVal)
                              )
                            : [m];
                          const isSingleLegTie = Boolean(
                            m.isThirdPlace || tieMatches.length <= 1 || m.leg === 'مباراة واحدة'
                          );

                          return (
                            <div className="bg-[#0E1222] border border-white/[0.06] rounded-lg p-2.5 space-y-2">
                              <div className="text-[11px] font-semibold text-slate-300 flex items-center justify-between gap-2">
                                <span>
                                  {isAr ? 'تسجيل نتيجة المباراة:' : 'Enter Match Result:'}
                                </span>
                                {activeRoundIndex >= 1 && !isSingleLegTie && (() => {
                                  const firstLeg = tieMatches[0] || m;
                                  if (!firstLeg.participantA || !firstLeg.participantB) return null;
                                  const agg = computeTieAggregate(
                                    tieMatches,
                                    firstLeg.participantA,
                                    firstLeg.participantB
                                  );
                                  return (
                                    <span className="font-mono-num text-[10px] text-[#22D3EE]">
                                      {isAr ? 'المجموع:' : 'Agg:'} {agg.goalsA} - {agg.goalsB}
                                    </span>
                                  );
                                })()}
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[10px] text-slate-400 truncate mb-1">
                                    {isAr
                                      ? `نتيجة ${m.participantA.name}`
                                      : `${m.participantA.name} Score`}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={scoreDraft.scoreA}
                                    onChange={(e) =>
                                      setScoreDrafts((prev) => ({
                                        ...prev,
                                        [m.id]: { ...scoreDraft, scoreA: e.target.value },
                                      }))
                                    }
                                    placeholder="0"
                                    className="w-full min-h-[36px] bg-[#070811] border border-white/10 rounded-lg px-2.5 text-xs text-white font-mono-num"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-slate-400 truncate mb-1">
                                    {isAr
                                      ? `نتيجة ${m.participantB.name}`
                                      : `${m.participantB.name} Score`}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={scoreDraft.scoreB}
                                    onChange={(e) =>
                                      setScoreDrafts((prev) => ({
                                        ...prev,
                                        [m.id]: { ...scoreDraft, scoreB: e.target.value },
                                      }))
                                    }
                                    placeholder="0"
                                    className="w-full min-h-[36px] bg-[#070811] border border-white/10 rounded-lg px-2.5 text-xs text-white font-mono-num"
                                  />
                                </div>
                              </div>

                              {activeRoundIndex >= 1 && (() => {
                                const draftA = scoreDraft.scoreA !== '' ? Number(scoreDraft.scoreA) : null;
                                const draftB = scoreDraft.scoreB !== '' ? Number(scoreDraft.scoreB) : null;
                                const penAStr = scoreDraft.penaltyA ?? '';
                                const penBStr = scoreDraft.penaltyB ?? '';
                                const penANum = penAStr !== '' ? Number(penAStr) : null;
                                const penBNum = penBStr !== '' ? Number(penBStr) : null;

                                if (isSingleLegTie) {
                                  if (draftA === null || draftB === null || draftA !== draftB) {
                                    return null;
                                  }
                                  const autoPenWinner =
                                    penANum !== null && penBNum !== null && penANum !== penBNum
                                      ? penANum > penBNum
                                        ? m.participantA
                                        : m.participantB
                                      : null;
                                  const selectedWinnerObj =
                                    autoPenWinner ||
                                    (scoreDraft.winnerId === m.participantA.id
                                      ? m.participantA
                                      : scoreDraft.winnerId === m.participantB.id
                                      ? m.participantB
                                      : null);
                                  return (
                                    <div className="rounded-lg border border-amber-400/45 bg-amber-400/[0.08] p-2.5 space-y-2">
                                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-300">
                                        <span>
                                          {isAr
                                            ? `تعادل (${draftA} - ${draftB}) — ركلات الترجيح (بنلتي)`
                                            : `Draw (${draftA} - ${draftB}) — Penalty Shootout`}
                                        </span>
                                        {selectedWinnerObj && (
                                          <span className="text-[#D4FF00]">
                                            {isAr
                                              ? `الفائز: ${selectedWinnerObj.name}`
                                              : `Winner: ${selectedWinnerObj.name}`}
                                          </span>
                                        )}
                                      </div>
                                      <div className="grid grid-cols-2 gap-2">
                                        <div>
                                          <label className="block text-[10px] text-amber-200/80 truncate mb-1">
                                            {isAr
                                              ? `بنلتي ${m.participantA.name}`
                                              : `${m.participantA.name} Pens`}
                                          </label>
                                          <input
                                            type="number"
                                            min={0}
                                            value={penAStr}
                                            onChange={(e) => {
                                              const nextPenA = e.target.value;
                                              const pA = nextPenA !== '' ? Number(nextPenA) : null;
                                              const pB = penBNum;
                                              const nextWinner =
                                                pA !== null && pB !== null && pA !== pB
                                                  ? pA > pB
                                                    ? m.participantA!.id
                                                    : m.participantB!.id
                                                  : scoreDraft.winnerId;
                                              setScoreDrafts((prev) => ({
                                                ...prev,
                                                [m.id]: {
                                                  ...scoreDraft,
                                                  penaltyA: nextPenA,
                                                  winnerId: nextWinner,
                                                  tieWinnerId: nextWinner,
                                                },
                                              }));
                                            }}
                                            placeholder="0"
                                            className="w-full min-h-[34px] bg-[#070811] border border-amber-400/35 rounded-lg px-2.5 text-xs text-white font-mono-num"
                                          />
                                        </div>
                                        <div>
                                          <label className="block text-[10px] text-amber-200/80 truncate mb-1">
                                            {isAr
                                              ? `بنلتي ${m.participantB.name}`
                                              : `${m.participantB.name} Pens`}
                                          </label>
                                          <input
                                            type="number"
                                            min={0}
                                            value={penBStr}
                                            onChange={(e) => {
                                              const nextPenB = e.target.value;
                                              const pA = penANum;
                                              const pB = nextPenB !== '' ? Number(nextPenB) : null;
                                              const nextWinner =
                                                pA !== null && pB !== null && pA !== pB
                                                  ? pA > pB
                                                    ? m.participantA!.id
                                                    : m.participantB!.id
                                                  : scoreDraft.winnerId;
                                              setScoreDrafts((prev) => ({
                                                ...prev,
                                                [m.id]: {
                                                  ...scoreDraft,
                                                  penaltyB: nextPenB,
                                                  winnerId: nextWinner,
                                                  tieWinnerId: nextWinner,
                                                },
                                              }));
                                            }}
                                            placeholder="0"
                                            className="w-full min-h-[34px] bg-[#070811] border border-amber-400/35 rounded-lg px-2.5 text-xs text-white font-mono-num"
                                          />
                                        </div>
                                      </div>
                                      <select
                                        aria-label={isAr ? 'الفائز بركلات الترجيح' : 'Penalties winner'}
                                        value={scoreDraft.winnerId || ''}
                                        onChange={(e) =>
                                          setScoreDrafts((prev) => ({
                                            ...prev,
                                            [m.id]: {
                                              ...scoreDraft,
                                              winnerId: e.target.value,
                                              tieWinnerId: e.target.value,
                                            },
                                          }))
                                        }
                                        className="w-full min-h-[34px] bg-[#070811] border border-[#D4FF00]/40 rounded-lg px-2 text-xs text-[#D4FF00]"
                                      >
                                        <option value="">
                                          {m.isThirdPlace
                                            ? isAr
                                              ? 'أو اختر الفائز بالبنلتي لحسم المركز الثالث'
                                              : 'Or pick penalty winner for 3rd Place'
                                            : activeRound.matches.length === 1
                                            ? isAr
                                              ? 'أو اختر البطل بالبنلتي لحسم النهائي'
                                              : 'Or pick penalty winner for Final'
                                            : isAr
                                            ? 'أو اختر الفائز بالبنلتي'
                                            : 'Or pick penalty winner'}
                                        </option>
                                        <option value={m.participantA.id}>{m.participantA.name}</option>
                                        <option value={m.participantB.id}>{m.participantB.name}</option>
                                      </select>
                                    </div>
                                  );
                                }

                                const tieMatchesDraft = tieMatches.map((tm) =>
                                  tm.id === m.id && draftA !== null && draftB !== null
                                    ? {
                                        ...tm,
                                        scoreA: draftA,
                                        scoreB: draftB,
                                        penaltyA: penANum,
                                        penaltyB: penBNum,
                                        status: 'completed' as const,
                                      }
                                    : tm
                                );
                                const firstLeg = tieMatchesDraft[0] || m;
                                if (!firstLeg.participantA || !firstLeg.participantB) return null;
                                const agg = computeTieAggregate(
                                  tieMatchesDraft,
                                  firstLeg.participantA,
                                  firstLeg.participantB
                                );
                                const bothLegsHaveScores = tieMatchesDraft.every(
                                  (tm) => tm.scoreA !== null && tm.scoreB !== null
                                );
                                const isAggregateTied =
                                  bothLegsHaveScores && agg.goalsA === agg.goalsB;
                                if (!isAggregateTied) return null;
                                const selectedTieWinnerId =
                                  scoreDraft.tieWinnerId ||
                                  (penANum !== null && penBNum !== null && penANum !== penBNum
                                    ? penANum > penBNum
                                      ? m.participantA.id
                                      : m.participantB.id
                                    : '');
                                const selectedTieWinner =
                                  selectedTieWinnerId === m.participantA.id
                                    ? m.participantA
                                    : selectedTieWinnerId === m.participantB.id
                                    ? m.participantB
                                    : null;
                                return (
                                  <div className="rounded-lg border border-amber-400/45 bg-amber-400/[0.08] p-2.5 space-y-2">
                                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-300">
                                      <span>
                                        {isAr
                                          ? `تعادل المجموع (${agg.goalsA} - ${agg.goalsB}) — ركلات الترجيح (بنلتي)`
                                          : `Aggregate Tied (${agg.goalsA} - ${agg.goalsB}) — Penalties`}
                                      </span>
                                      {selectedTieWinner && (
                                        <span className="text-[#D4FF00]">
                                          {isAr
                                            ? `المتأهل: ${selectedTieWinner.name}`
                                            : `Adv: ${selectedTieWinner.name}`}
                                        </span>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <label className="block text-[10px] text-amber-200/80 truncate mb-1">
                                          {isAr
                                            ? `بنلتي ${m.participantA.name}`
                                            : `${m.participantA.name} Pens`}
                                        </label>
                                        <input
                                          type="number"
                                          min={0}
                                          value={penAStr}
                                          onChange={(e) => {
                                            const nextPenA = e.target.value;
                                            const pA = nextPenA !== '' ? Number(nextPenA) : null;
                                            const pB = penBNum;
                                            const nextWinner =
                                              pA !== null && pB !== null && pA !== pB
                                                ? pA > pB
                                                  ? m.participantA!.id
                                                  : m.participantB!.id
                                                : scoreDraft.tieWinnerId || '';
                                            setScoreDrafts((prev) => ({
                                              ...prev,
                                              [m.id]: {
                                                ...scoreDraft,
                                                penaltyA: nextPenA,
                                                tieWinnerId: nextWinner,
                                              },
                                            }));
                                          }}
                                          placeholder="0"
                                          className="w-full min-h-[34px] bg-[#070811] border border-amber-400/35 rounded-lg px-2.5 text-xs text-white font-mono-num"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[10px] text-amber-200/80 truncate mb-1">
                                          {isAr
                                            ? `بنلتي ${m.participantB.name}`
                                            : `${m.participantB.name} Pens`}
                                        </label>
                                        <input
                                          type="number"
                                          min={0}
                                          value={penBStr}
                                          onChange={(e) => {
                                            const nextPenB = e.target.value;
                                            const pA = penANum;
                                            const pB = nextPenB !== '' ? Number(nextPenB) : null;
                                            const nextWinner =
                                              pA !== null && pB !== null && pA !== pB
                                                ? pA > pB
                                                  ? m.participantA!.id
                                                  : m.participantB!.id
                                                : scoreDraft.tieWinnerId || '';
                                            setScoreDrafts((prev) => ({
                                              ...prev,
                                              [m.id]: {
                                                ...scoreDraft,
                                                penaltyB: nextPenB,
                                                tieWinnerId: nextWinner,
                                              },
                                            }));
                                          }}
                                          placeholder="0"
                                          className="w-full min-h-[34px] bg-[#070811] border border-amber-400/35 rounded-lg px-2.5 text-xs text-white font-mono-num"
                                        />
                                      </div>
                                    </div>
                                    <select
                                      aria-label={
                                        isAr
                                          ? 'اختر المتأهل بركلات الترجيح'
                                          : 'Pick penalty shootout qualifier'
                                      }
                                      value={selectedTieWinnerId}
                                      onChange={(e) =>
                                        setScoreDrafts((prev) => ({
                                          ...prev,
                                          [m.id]: { ...scoreDraft, tieWinnerId: e.target.value },
                                        }))
                                      }
                                      className="w-full min-h-[34px] bg-[#070811] border border-[#D4FF00]/40 rounded-lg px-2 text-xs text-[#D4FF00]"
                                    >
                                      <option value="">
                                        {isAr
                                          ? `أو اختر المتأهل بالبنلتي (${agg.goalsA}-${agg.goalsB})`
                                          : `Or pick penalty qualifier (${agg.goalsA}-${agg.goalsB})`}
                                      </option>
                                      <option value={m.participantA.id}>
                                        {m.participantA.name}
                                      </option>
                                      <option value={m.participantB.id}>
                                        {m.participantB.name}
                                      </option>
                                    </select>
                                  </div>
                                );
                              })()}

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={
                                    savingResultId === m.id ||
                                    scoreDraft.scoreA === '' ||
                                    scoreDraft.scoreB === ''
                                  }
                                  onClick={async () => {
                                    setSavingResultId(m.id);
                                    try {
                                      const pAStr = scoreDraft.penaltyA ?? '';
                                      const pBStr = scoreDraft.penaltyB ?? '';
                                      const hasPens = pAStr !== '' && pBStr !== '';
                                      const pA = hasPens ? Number(pAStr) : null;
                                      const pB = hasPens ? Number(pBStr) : null;
                                      const penAutoWinnerId =
                                        pA !== null && pB !== null && pA !== pB && m.participantA && m.participantB
                                          ? pA > pB
                                            ? m.participantA.id
                                            : m.participantB.id
                                          : null;
                                      const chosenTieWinner =
                                        penAutoWinnerId ||
                                        (isSingleLegTie
                                          ? scoreDraft.winnerId || scoreDraft.tieWinnerId || null
                                          : scoreDraft.tieWinnerId || null);
                                      const res = await onSaveMatchResult(
                                        managedTournament.id,
                                        m.id,
                                        {
                                          scoreA: Number(scoreDraft.scoreA),
                                          scoreB: Number(scoreDraft.scoreB),
                                          penaltyA: pA,
                                          penaltyB: pB,
                                          decidedByPenalties: Boolean(
                                            hasPens ||
                                              (activeRoundIndex >= 1 &&
                                                (isSingleLegTie
                                                  ? Number(scoreDraft.scoreA) === Number(scoreDraft.scoreB) &&
                                                    Boolean(chosenTieWinner)
                                                  : Boolean(chosenTieWinner)))
                                          ),
                                          winnerId: isSingleLegTie
                                            ? scoreDraft.winnerId || penAutoWinnerId || null
                                            : scoreDraft.winnerId || null,
                                          tieWinnerId: chosenTieWinner,
                                          autoAiRank: autoAiPlaceOnSave,
                                        }
                                      );
                                      if (res.ok && res.aiSummaryAr) {
                                        setAiDirectSummary(res.aiSummaryAr);
                                      }
                                    } finally {
                                      setSavingResultId(null);
                                    }
                                  }}
                                  className="flex-1 min-h-[36px] px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 disabled:text-slate-400 text-[#070811] text-[11px] font-bold flex items-center justify-center gap-1.5"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>
                                    {savingResultId === m.id
                                      ? isAr
                                        ? 'جاري الحفظ والتأهيل...'
                                        : 'Saving...'
                                      : activeRoundIndex === 0
                                      ? isAr
                                        ? 'حفظ النتيجة (تأهل مباشر للأول والثاني)'
                                        : 'Save Score (Auto-Qualify Top 2)'
                                      : isAr
                                      ? 'حفظ النتيجة'
                                      : 'Save Score'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Admin Date+Time (Day/Year/Hour) Scheduler -> Upcoming until match time -> Live */}
                        <div className="pt-2 border-t border-white/[0.06] space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Calendar className="w-3.5 h-3.5 text-[#D4FF00] shrink-0" />
                              <span className="text-slate-400">
                                {isAr ? 'الموعد:' : 'Schedule:'}
                              </span>
                              <span
                                className={`font-semibold truncate ${
                                  isUnscheduled ? 'text-[#22D3EE]' : 'text-emerald-300'
                                }`}
                              >
                                {displaySchedule}
                              </span>
                            </div>

                            <select
                              aria-label={
                                isAr
                                  ? `نوع الجولة لمباراة ${m.matchNumber}`
                                  : `Match ${m.matchNumber} leg type`
                              }
                              value={m.leg || 'مباراة واحدة'}
                              onChange={(e) =>
                                onUpdateMatchSchedule(
                                  managedTournament.id,
                                  m.id,
                                  rawSchedule,
                                  e.target.value as BracketMatch['leg']
                                )
                              }
                              className="min-h-[30px] bg-[#0E1222] border border-white/10 rounded-lg px-2 text-[11px] text-slate-200"
                            >
                              <option value="ذهاب">{translateLeg('ذهاب', lang)}</option>
                              <option value="عودة">{translateLeg('عودة', lang)}</option>
                              <option value="مباراة واحدة">
                                {translateLeg('مباراة واحدة', lang)}
                              </option>
                            </select>
                          </div>

                          {/* Date (Day / Month / Year) + Hour/Minute Picker */}
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">
                                {isAr ? 'اليوم والشهر والسنة' : 'Date (Year-Month-Day)'}
                              </label>
                              <input
                                type="date"
                                dir="ltr"
                                value={dtDraft.date}
                                onChange={(e) => {
                                  const nextDate = e.target.value;
                                  const nextTime = dtDraft.time24 || '20:00';
                                  setScheduleDateTimeDrafts((prev) => ({
                                    ...prev,
                                    [m.id]: { date: nextDate, time24: nextTime },
                                  }));
                                }}
                                className="w-full min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2 text-xs text-white font-mono-num [color-scheme:dark] focus:outline-none focus:border-[#D4FF00]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">
                                {isAr ? 'الساعة والدقيقة' : 'Hour & Minute'}
                              </label>
                              <input
                                type="time"
                                dir="ltr"
                                value={dtDraft.time24}
                                onChange={(e) => {
                                  const nextTime = e.target.value;
                                  const nextDate = dtDraft.date || getTodayIsoLocal();
                                  setScheduleDateTimeDrafts((prev) => ({
                                    ...prev,
                                    [m.id]: { date: nextDate, time24: nextTime },
                                  }));
                                }}
                                className="w-full min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2 text-xs text-white font-mono-num [color-scheme:dark] focus:outline-none focus:border-[#D4FF00]"
                              />
                            </div>
                          </div>

                          {computedDtPreview && (
                            <div className="text-[10px] text-[#D4FF00] bg-[#0E1222] border border-[#D4FF00]/25 rounded-md px-2.5 py-1 flex items-center justify-between gap-2">
                              <span>{isAr ? 'الموعد المحدد:' : 'Selected:'}</span>
                              <span className="font-bold">{computedDtPreview}</span>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={
                                savingScheduleId === m.id ||
                                (!dtDraft.date && !draftSchedule.trim())
                              }
                              onClick={async () => {
                                let finalSchedule = draftSchedule.trim();
                                let scheduleMeta:
                                  | {
                                      scheduledDate?: string;
                                      scheduledTime?: string;
                                      scheduledPeriod?: BracketMatch['scheduledPeriod'];
                                      scheduledDay?: string;
                                      scheduledAtMs?: number;
                                    }
                                  | undefined;

                                if (dtDraft.date) {
                                  const tParts = (dtDraft.time24 || '20:00')
                                    .split(':')
                                    .map(Number);
                                  const hh = Number.isFinite(tParts[0]) ? tParts[0] : 20;
                                  const mm = Number.isFinite(tParts[1]) ? tParts[1] : 0;
                                  const { time12, period } = from24HourToPeriod(hh, mm);
                                  const dayName = getDayNameFromDate(dtDraft.date, 'ar');
                                  const time24Normalized = `${String(hh).padStart(2, '0')}:${String(
                                    mm
                                  ).padStart(2, '0')}`;
                                  const parsedEpoch = new Date(
                                    `${dtDraft.date}T${time24Normalized}:00`
                                  ).getTime();
                                  finalSchedule = formatMatchScheduleDisplay({
                                    date: dtDraft.date,
                                    time: time12,
                                    period,
                                    dayName,
                                  });
                                  scheduleMeta = {
                                    scheduledDate: dtDraft.date,
                                    scheduledTime: time12,
                                    scheduledPeriod: period,
                                    scheduledDay: dayName,
                                    ...(Number.isFinite(parsedEpoch)
                                      ? { scheduledAtMs: parsedEpoch }
                                      : {}),
                                  };
                                  setScheduleDrafts((prev) => ({
                                    ...prev,
                                    [m.id]: finalSchedule,
                                  }));
                                }

                                setSavingScheduleId(m.id);
                                try {
                                  const res = await onUpdateMatchSchedule(
                                    managedTournament.id,
                                    m.id,
                                    finalSchedule,
                                    m.leg,
                                    scheduleMeta
                                  );
                                  if (res?.mailtoLinks?.length) {
                                    setMatchMailtoLinks((prev) => ({
                                      ...prev,
                                      [m.id]: res.mailtoLinks!,
                                    }));
                                  }
                                  if (
                                    !emailServiceConfigured &&
                                    finalSchedule &&
                                    res?.emailTargets?.length &&
                                    onSendViaGmailOAuth
                                  ) {
                                    setPendingGmailConfirm({
                                      matchLabel: `${managedTournament.title} — #${m.matchNumber}`,
                                      scheduledAt: finalSchedule,
                                      targets: res.emailTargets,
                                    });
                                  }
                                } finally {
                                  setSavingScheduleId(null);
                                }
                              }}
                              className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-700 disabled:text-slate-400 text-[#070811] text-[11px] font-bold whitespace-nowrap"
                            >
                              {savingScheduleId === m.id
                                ? isAr
                                  ? 'جاري الحفظ...'
                                  : 'Saving...'
                                : hasDateTimeSelection || dtDraft.date
                                ? isAr
                                  ? 'حفظ الموعد'
                                  : 'Save Schedule'
                                : isAr
                                ? 'حفظ الموعد'
                                : 'Save Time'}
                            </button>

                            {!isUnscheduled && (
                              <button
                                type="button"
                                disabled={savingScheduleId === m.id}
                                onClick={async () => {
                                  setSavingScheduleId(m.id);
                                  try {
                                    setScheduleDrafts((prev) => ({ ...prev, [m.id]: '' }));
                                    setScheduleDateTimeDrafts((prev) => ({
                                      ...prev,
                                      [m.id]: { date: '', time24: '' },
                                    }));
                                    await onUpdateMatchSchedule(
                                      managedTournament.id,
                                      m.id,
                                      ''
                                    );
                                  } finally {
                                    setSavingScheduleId(null);
                                  }
                                }}
                                className="min-h-[36px] px-2.5 rounded-lg border border-white/10 hover:border-[#D4FF00]/40 text-[11px] text-slate-300 hover:text-[#22D3EE] whitespace-nowrap"
                              >
                                {isAr ? 'لم يتحدد' : 'Reset TBD'}
                              </button>
                            )}

                            {(m.participantA || m.participantB) && (
                              <button
                                type="button"
                                disabled={notifyingMatchId === m.id}
                                onClick={async () => {
                                  setNotifyingMatchId(m.id);
                                  try {
                                    const res = await onNotifyMatch(
                                      managedTournament.id,
                                      m.id
                                    );
                                    if (res.mailtoLinks?.length) {
                                      setMatchMailtoLinks((prev) => ({
                                        ...prev,
                                        [m.id]: res.mailtoLinks!,
                                      }));
                                    }
                                    if (
                                      !emailServiceConfigured &&
                                      res.emailTargets?.length &&
                                      onSendViaGmailOAuth
                                    ) {
                                      setPendingGmailConfirm({
                                        matchLabel: `${managedTournament.title} — #${m.matchNumber}`,
                                        scheduledAt:
                                          draftSchedule.trim() ||
                                          m.scheduledAt ||
                                          (isAr ? 'لم يتحدد' : 'TBD'),
                                        targets: res.emailTargets,
                                      });
                                    }
                                  } finally {
                                    setNotifyingMatchId(null);
                                  }
                                }}
                                className="min-h-[36px] px-2.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                <span>
                                  {notifyingMatchId === m.id
                                    ? isAr
                                      ? 'جاري التحضير...'
                                      : 'Preparing...'
                                    : isAr
                                    ? 'إرسال عبر Gmail'
                                    : 'Send via Gmail'}
                                </span>
                              </button>
                            )}
                          </div>

                          {matchMailtoLinks[m.id]?.length ? (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <span className="text-[10px] text-slate-400">
                                {isAr ? 'إرسال يدوي عبر بريدك:' : 'Manual mailto links:'}
                              </span>
                              {matchMailtoLinks[m.id].map((link) => (
                                <a
                                  key={link.email}
                                  href={link.url}
                                  className="px-2 py-1 rounded bg-[#0E1222] border border-white/15 hover:border-[#D4FF00] text-[10px] text-[#22D3EE]"
                                >
                                  {isAr ? `إيميل ${link.name}` : `Email ${link.name}`}
                                </a>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  };

                  if (activeRoundIndex === 0) {
                    const effectiveGroupFilter =
                      adminGroupFilter === 'all' || managedActiveGroups.includes(adminGroupFilter)
                        ? adminGroupFilter
                        : managedActiveGroups[0] || 'all';
                    const groupsToRender =
                      effectiveGroupFilter === 'all'
                        ? managedActiveGroups
                        : [effectiveGroupFilter];

                    return (
                      <div className="space-y-4 pt-3 border-t border-white/[0.08]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-200">
                            {isAr
                              ? 'اختر المجموعة لإدارة ماتشاتها بسهولة (يتأهل الأول والثاني تلقائياً عند انتهاء المجموعة):'
                              : 'Select a group to manage its matches easily (Top 2 auto-qualify when complete):'}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setAdminGroupLegFilter('all')}
                              className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-bold transition-colors ${
                                adminGroupLegFilter === 'all'
                                  ? 'bg-[#22D3EE]/20 border-[#22D3EE] text-[#22D3EE]'
                                  : 'bg-[#070811] border-white/10 text-slate-300'
                              }`}
                            >
                              {isAr ? 'الكل (ذهاب + إياب)' : 'All Legs'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setAdminGroupLegFilter('ذهاب')}
                              className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-bold transition-colors ${
                                adminGroupLegFilter === 'ذهاب'
                                  ? 'bg-[#D4FF00]/20 border-[#D4FF00] text-[#D4FF00]'
                                  : 'bg-[#070811] border-white/10 text-slate-300'
                              }`}
                            >
                              {isAr ? 'الذهاب فقط' : '1st Leg'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setAdminGroupLegFilter('عودة')}
                              className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-bold transition-colors ${
                                adminGroupLegFilter === 'عودة'
                                  ? 'bg-[#22D3EE]/20 border-[#22D3EE] text-[#22D3EE]'
                                  : 'bg-[#070811] border-white/10 text-slate-300'
                              }`}
                            >
                              {isAr ? 'الإياب فقط' : '2nd Leg'}
                            </button>
                          </div>
                        </div>

                        {/* Interactive Per-Group Selector Tabs with Live Completion Progress */}
                        <div className="flex items-center gap-2 overflow-x-auto pb-1 bracket-scroll">
                          {managedActiveGroups.map((gn) => {
                            const gMatches = activeRound.matches.filter(
                              (m) => m.groupName === gn && m.participantA && m.participantB
                            );
                            const gDone = gMatches.filter((m) => m.status === 'completed').length;
                            const isComplete = gMatches.length > 0 && gDone === gMatches.length;
                            const isSelected = effectiveGroupFilter === gn;

                            return (
                              <button
                                key={gn}
                                type="button"
                                onClick={() => setAdminGroupFilter(gn)}
                                className={`min-h-[42px] px-3.5 py-1.5 rounded-xl border text-xs font-extrabold whitespace-nowrap shrink-0 flex items-center gap-2 transition-colors ${
                                  isSelected
                                    ? 'bg-[#D4FF00] border-[#D4FF00] text-[#070811]'
                                    : isComplete
                                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:border-emerald-400'
                                    : 'bg-[#070811] border-white/15 text-slate-200 hover:border-[#22D3EE]/55'
                                }`}
                              >
                                <span>{translateGroupName(gn, lang)}</span>
                                <span
                                  className={`font-mono-num text-[10px] px-1.5 py-0.5 rounded ${
                                    isSelected
                                      ? 'bg-[#070811]/15 text-[#070811]'
                                      : isComplete
                                      ? 'bg-emerald-500/20 text-emerald-200'
                                      : 'bg-white/[0.06] text-slate-300'
                                  }`}
                                >
                                  {isComplete ? `${gDone}/${gMatches.length} ✓` : `${gDone}/${gMatches.length}`}
                                </span>
                              </button>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => setAdminGroupFilter('all')}
                            className={`min-h-[42px] px-3.5 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                              effectiveGroupFilter === 'all'
                                ? 'bg-[#22D3EE] border-[#22D3EE] text-[#070811]'
                                : 'bg-[#070811] border-white/15 text-slate-300 hover:border-white/30'
                            }`}
                          >
                            {isAr
                              ? `عرض الكل (${managedActiveGroups.length})`
                              : `Show All (${managedActiveGroups.length})`}
                          </button>
                        </div>

                        {/* Batch Schedule Bar for Group Stage (Selected Group or All Groups) */}
                        {onUpdateRoundSchedule && activeRound.matches.length > 0 && (
                          <div className="rounded-xl border border-white/10 bg-[#070811] p-3.5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#D4FF00] flex items-center gap-1.5">
                                <Calendar className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {effectiveGroupFilter === 'all'
                                    ? isAr
                                      ? 'تحديد موعد جماعي لمباريات جميع المجموعات'
                                      : 'Batch Schedule All Group Matches'
                                    : isAr
                                    ? `تحديد موعد جماعي لمباريات ${translateGroupName(effectiveGroupFilter, lang)}`
                                    : `Batch Schedule ${translateGroupName(effectiveGroupFilter, lang)}`}
                                </span>
                              </span>
                              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={batchScheduleOnlyEmpty}
                                  onChange={(e) => setBatchScheduleOnlyEmpty(e.target.checked)}
                                  className="w-3.5 h-3.5 accent-[#D4FF00] rounded"
                                />
                                <span>
                                  {isAr ? 'غير المجدولة فقط' : 'Unscheduled only'}
                                </span>
                              </label>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto] gap-2 items-end">
                              <div>
                                <label className="block text-[10px] text-slate-400 mb-1">
                                  {isAr ? 'التاريخ' : 'Date'}
                                </label>
                                <input
                                  type="date"
                                  dir="ltr"
                                  value={batchScheduleDate}
                                  onChange={(e) => setBatchScheduleDate(e.target.value)}
                                  className="w-full min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2.5 text-xs text-white font-mono-num [color-scheme:dark]"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] text-slate-400 mb-1">
                                  {isAr ? 'الساعة' : 'Time'}
                                </label>
                                <input
                                  type="time"
                                  dir="ltr"
                                  value={batchScheduleTime24}
                                  onChange={(e) => setBatchScheduleTime24(e.target.value)}
                                  className="w-full min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2.5 text-xs text-white font-mono-num [color-scheme:dark]"
                                />
                              </div>
                              <select
                                aria-label={isAr ? 'نطاق الذهاب والإياب' : 'Leg scope'}
                                value={batchScheduleLeg}
                                onChange={(e) =>
                                  setBatchScheduleLeg(e.target.value as 'all' | 'ذهاب' | 'عودة')
                                }
                                className="min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2.5 text-xs text-white"
                              >
                                <option value="all">{isAr ? 'ذهاب + إياب' : 'Both Legs'}</option>
                                <option value="ذهاب">{isAr ? 'الذهاب فقط' : '1st Leg Only'}</option>
                                <option value="عودة">{isAr ? 'الإياب فقط' : '2nd Leg Only'}</option>
                              </select>
                              <button
                                type="button"
                                disabled={savingBatchSchedule || !batchScheduleDate}
                                onClick={async () => {
                                  const tParts = (batchScheduleTime24 || '20:00')
                                    .split(':')
                                    .map(Number);
                                  const hh = Number.isFinite(tParts[0]) ? tParts[0] : 20;
                                  const mm = Number.isFinite(tParts[1]) ? tParts[1] : 0;
                                  const { time12, period } = from24HourToPeriod(hh, mm);
                                  const dayName = getDayNameFromDate(batchScheduleDate, 'ar');
                                  const time24Norm = `${String(hh).padStart(2, '0')}:${String(
                                    mm
                                  ).padStart(2, '0')}`;
                                  const parsedEpoch = new Date(
                                    `${batchScheduleDate}T${time24Norm}:00`
                                  ).getTime();
                                  const finalSchedule = formatMatchScheduleDisplay({
                                    date: batchScheduleDate,
                                    time: time12,
                                    period,
                                    dayName,
                                  });
                                  setSavingBatchSchedule(true);
                                  try {
                                    const res = await onUpdateRoundSchedule(
                                      managedTournament.id,
                                      activeRound.roundIndex,
                                      {
                                        scheduledAt: finalSchedule,
                                        scheduledDate: batchScheduleDate,
                                        scheduledTime: time12,
                                        scheduledPeriod: period,
                                        scheduledDay: dayName,
                                        ...(Number.isFinite(parsedEpoch)
                                          ? { scheduledAtMs: parsedEpoch }
                                          : {}),
                                        groupName: effectiveGroupFilter,
                                        leg: batchScheduleLeg,
                                        onlyUnscheduled: batchScheduleOnlyEmpty,
                                      }
                                    );
                                    if (
                                      !emailServiceConfigured &&
                                      res?.emailTargets?.length &&
                                      onSendViaGmailOAuth
                                    ) {
                                      setPendingGmailConfirm({
                                        matchLabel: `${managedTournament.title} — ${translateRoundName(activeRound.nameAr, lang)}`,
                                        scheduledAt: finalSchedule,
                                        targets: res.emailTargets,
                                      });
                                    }
                                  } finally {
                                    setSavingBatchSchedule(false);
                                  }
                                }}
                                className="min-h-[36px] px-4 rounded-lg bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:opacity-45 text-[#070811] text-xs font-extrabold whitespace-nowrap"
                              >
                                {savingBatchSchedule
                                  ? isAr
                                    ? 'جاري التطبيق...'
                                    : 'Applying...'
                                  : isAr
                                  ? 'تطبيق الموعد'
                                  : 'Apply Schedule'}
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="space-y-5">
                          {groupsToRender.map((gn) => {
                            const groupMatches = activeRound.matches.filter(
                              (m) => m.groupName === gn
                            );
                            const filteredGroupMatches =
                              adminGroupLegFilter === 'all'
                                ? groupMatches
                                : groupMatches.filter((m) => m.leg === adminGroupLegFilter);
                            const populatedMatches = groupMatches.filter(
                              (m) => m.participantA && m.participantB
                            );
                            const completedCount = populatedMatches.filter(
                              (m) => m.status === 'completed'
                            ).length;
                            const groupFinished =
                              populatedMatches.length > 0 &&
                              completedCount === populatedMatches.length;
                            const groupStandingsRows = standingsByGroup[gn] || [];
                            const leg1Matches = filteredGroupMatches.filter(
                              (m) => m.leg === 'ذهاب'
                            );
                            const leg2Matches = filteredGroupMatches.filter(
                              (m) => m.leg === 'عودة'
                            );
                            const otherMatches = filteredGroupMatches.filter(
                              (m) => m.leg !== 'ذهاب' && m.leg !== 'عودة'
                            );
                            const hasSeparateLegs =
                              adminGroupLegFilter === 'all' &&
                              leg1Matches.length > 0 &&
                              leg2Matches.length > 0;
                            const currentGroupIdx = managedActiveGroups.indexOf(gn);
                            const prevGroup =
                              currentGroupIdx > 0
                                ? managedActiveGroups[currentGroupIdx - 1]
                                : null;
                            const nextGroup =
                              currentGroupIdx !== -1 &&
                              currentGroupIdx + 1 < managedActiveGroups.length
                                ? managedActiveGroups[currentGroupIdx + 1]
                                : null;

                            return (
                              <div
                                key={gn}
                                className={`rounded-2xl border p-4 space-y-4 ${
                                  groupFinished
                                    ? 'bg-emerald-500/[0.04] border-emerald-500/35'
                                    : 'bg-[#070811]/60 border-white/[0.08]'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                                  <div className="flex items-center gap-2">
                                    <span className="text-sm sm:text-base font-extrabold text-[#D4FF00]">
                                      {translateGroupName(gn, lang)}
                                    </span>
                                    <span className="text-[11px] font-mono-num text-slate-300 bg-white/[0.05] px-2 py-0.5 rounded-md">
                                      {completedCount}/{populatedMatches.length}{' '}
                                      {isAr ? 'مكتملة' : 'completed'}
                                    </span>
                                  </div>
                                  {groupFinished && (
                                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                                      {isAr
                                        ? 'اكتملت ✓ — تأهل الأول والثاني مباشرة'
                                        : 'Completed ✓ — Top 2 Qualified'}
                                    </span>
                                  )}
                                </div>

                                {/* Compact Live Standings Strip Inside This Group */}
                                {groupStandingsRows.length > 0 && (
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    {groupStandingsRows.map((row, rIdx) => {
                                      const gd = row.goalsFor - row.goalsAgainst;
                                      const isQualifying = rIdx < 2 && row.played > 0;
                                      return (
                                        <div
                                          key={row.participant.id}
                                          className={`rounded-xl border px-2.5 py-2 flex items-center justify-between gap-2 text-xs ${
                                            isQualifying
                                              ? 'bg-emerald-500/10 border-emerald-500/35'
                                              : 'bg-[#0E1222] border-white/[0.06]'
                                          }`}
                                        >
                                          <div className="min-w-0 flex items-center gap-1.5">
                                            <span className="font-mono-num text-[11px] font-extrabold text-[#D4FF00] shrink-0">
                                              #{rIdx + 1}
                                            </span>
                                            <span className="truncate font-bold text-white text-[11px]">
                                              {row.participant.teamName || row.participant.name}
                                            </span>
                                          </div>
                                          <span className="font-mono-num text-[10px] font-bold text-[#22D3EE] shrink-0">
                                            {row.points}
                                            {isAr ? 'ن' : 'p'} ({gd >= 0 ? `+${gd}` : gd})
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {filteredGroupMatches.length === 0 ? (
                                  <p className="text-xs text-slate-500 py-3 text-center">
                                    {isAr
                                      ? 'لا توجد مباريات لهذه المجموعة بعد — اضغط «توليد ماتشات المجموعات» بالأعلى.'
                                      : 'No matches in this group yet.'}
                                  </p>
                                ) : hasSeparateLegs ? (
                                  <div className="space-y-5">
                                    {/* Sub-section 1: Home / 1st Leg Matches */}
                                    <div className="space-y-2.5">
                                      <div className="flex items-center justify-between gap-2 border-s-2 border-[#D4FF00] ps-2.5">
                                        <span className="text-xs font-extrabold text-[#D4FF00]">
                                          {isAr
                                            ? `1. مباريات الذهاب (${leg1Matches.length} ماتشات)`
                                            : `1. First Leg Matches (${leg1Matches.length})`}
                                        </span>
                                        <span className="text-[11px] font-mono-num text-slate-400">
                                          {leg1Matches.filter((m) => m.status === 'completed').length}/
                                          {leg1Matches.length}
                                        </span>
                                      </div>
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {leg1Matches.map(renderAdminMatchCard)}
                                      </div>
                                    </div>

                                    {/* Sub-section 2: Away / 2nd Leg Matches */}
                                    <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
                                      <div className="flex items-center justify-between gap-2 border-s-2 border-[#22D3EE] ps-2.5">
                                        <span className="text-xs font-extrabold text-[#22D3EE]">
                                          {isAr
                                            ? `2. مباريات الإياب (${leg2Matches.length} ماتشات)`
                                            : `2. Return Leg Matches (${leg2Matches.length})`}
                                        </span>
                                        <span className="text-[11px] font-mono-num text-slate-400">
                                          {leg2Matches.filter((m) => m.status === 'completed').length}/
                                          {leg2Matches.length}
                                        </span>
                                      </div>
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {leg2Matches.map(renderAdminMatchCard)}
                                      </div>
                                    </div>

                                    {otherMatches.length > 0 && (
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                                        {otherMatches.map(renderAdminMatchCard)}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    {filteredGroupMatches.map(renderAdminMatchCard)}
                                  </div>
                                )}

                                {/* Quick Group Navigation Footer */}
                                {effectiveGroupFilter !== 'all' && (prevGroup || nextGroup) && (
                                  <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
                                    {prevGroup ? (
                                      <button
                                        type="button"
                                        onClick={() => setAdminGroupFilter(prevGroup)}
                                        className="min-h-[38px] px-3.5 rounded-xl border border-white/15 bg-[#0E1222] hover:border-[#22D3EE] text-xs font-bold text-slate-200"
                                      >
                                        {isAr
                                          ? `→ السابقة: ${translateGroupName(prevGroup, lang)}`
                                          : `← Prev: ${translateGroupName(prevGroup, lang)}`}
                                      </button>
                                    ) : (
                                      <span />
                                    )}
                                    {nextGroup ? (
                                      <button
                                        type="button"
                                        onClick={() => setAdminGroupFilter(nextGroup)}
                                        className="min-h-[38px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold"
                                      >
                                        {isAr
                                          ? `المجموعة التالية: ${translateGroupName(nextGroup, lang)} ←`
                                          : `Next: ${translateGroupName(nextGroup, lang)} →`}
                                      </button>
                                    ) : (
                                      managedTournament.rounds.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => setActiveRoundIndex(1)}
                                          className="min-h-[38px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#070811] text-xs font-extrabold"
                                        >
                                          {isAr
                                            ? `انتقل إلى ${translateRoundName(
                                                managedTournament.rounds[1].nameAr,
                                                lang
                                              )} ←`
                                            : `Go to ${translateRoundName(
                                                managedTournament.rounds[1].nameAr,
                                                lang
                                              )} →`}
                                        </button>
                                      )
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  }

                  const isSingleLegKnockoutRound =
                    activeRound.matches.length === 1 ||
                    activeRound.matches.every((m) => m.isThirdPlace || m.leg === 'مباراة واحدة');
                  const roundDoneCount = activeRound.matches.filter(
                    (m) => m.status === 'completed'
                  ).length;
                  const nextKnockoutRound =
                    activeRoundIndex + 1 < managedTournament.rounds.length
                      ? managedTournament.rounds[activeRoundIndex + 1]
                      : null;

                  // Group two-legged knockout ties (Leg 1 الذهاب + Leg 2 الإياب) so aggregate progression is crystal clear
                  const tieGroupsMap = new Map<number, BracketMatch[]>();
                  if (!isSingleLegKnockoutRound) {
                    activeRound.matches.forEach((m, idx) => {
                      const tIdx = typeof m.tieIndex === 'number' ? m.tieIndex : Math.floor(idx / 2);
                      const arr = tieGroupsMap.get(tIdx) || [];
                      arr.push(m);
                      tieGroupsMap.set(tIdx, arr);
                    });
                  }
                  const tieGroups = Array.from(tieGroupsMap.entries()).sort((a, b) => a[0] - b[0]);

                  return (
                    <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-200">
                          {isAr
                            ? `مباريات «${activeRound.nameAr}» (${
                                isSingleLegKnockoutRound
                                  ? 'مباراة واحدة فقط'
                                  : 'كل مواجهة: الماتش الأول ذهاب والثاني إياب — الفائز بالمجموع الأكبر يتأهل'
                              }):`
                            : `Matches — "${translateRoundName(activeRound.nameAr, lang)}" (${
                                isSingleLegKnockoutRound
                                  ? 'Single Match'
                                  : '2 Legs (1st Leg + 2nd Leg) — Aggregate Winner Advances'
                              }):`}
                        </div>

                        {nextKnockoutRound &&
                          activeRound.matches.length > 0 &&
                          roundDoneCount === activeRound.matches.length && (
                            <button
                              type="button"
                              onClick={() => setActiveRoundIndex(activeRoundIndex + 1)}
                              className="min-h-[36px] px-3.5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold whitespace-nowrap"
                            >
                              {isAr
                                ? `انتقل إلى ${translateRoundName(nextKnockoutRound.nameAr, lang)} ←`
                                : `Next: ${translateRoundName(nextKnockoutRound.nameAr, lang)} →`}
                            </button>
                          )}
                      </div>

                      {/* Batch Schedule Bar for Knockout Rounds (works even while slots say "بانتظار المتأهل") */}
                      {onUpdateRoundSchedule && activeRound.matches.length > 0 && (
                        <div className="rounded-xl border border-[#22D3EE]/30 bg-[#070811] p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#22D3EE] flex items-center gap-1.5">
                              <Calendar className="w-3.5 h-3.5 text-[#D4FF00] shrink-0" />
                              <span>
                                {isAr
                                  ? `تحديد موعد مسبق لكل ماتشات «${activeRound.nameAr}» (تُحفظ المواعيد تلقائياً عند تأهل الفرق)`
                                  : `Batch Pre-Schedule "${translateRoundName(activeRound.nameAr, lang)}" (preserved when qualifiers advance)`}
                              </span>
                            </span>
                            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={batchScheduleOnlyEmpty}
                                onChange={(e) => setBatchScheduleOnlyEmpty(e.target.checked)}
                                className="w-3.5 h-3.5 accent-[#D4FF00] rounded"
                              />
                              <span>
                                {isAr ? 'غير المجدولة فقط' : 'Unscheduled only'}
                              </span>
                            </label>
                          </div>

                          <div
                            className={`grid grid-cols-1 sm:grid-cols-2 ${
                              isSingleLegKnockoutRound
                                ? 'lg:grid-cols-[1fr_1fr_auto]'
                                : 'lg:grid-cols-[1fr_1fr_auto_auto]'
                            } gap-2 items-end`}
                          >
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">
                                {isAr ? 'التاريخ' : 'Date'}
                              </label>
                              <input
                                type="date"
                                dir="ltr"
                                value={batchScheduleDate}
                                onChange={(e) => setBatchScheduleDate(e.target.value)}
                                className="w-full min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2.5 text-xs text-white font-mono-num [color-scheme:dark]"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-400 mb-1">
                                {isAr ? 'الساعة' : 'Time'}
                              </label>
                              <input
                                type="time"
                                dir="ltr"
                                value={batchScheduleTime24}
                                onChange={(e) => setBatchScheduleTime24(e.target.value)}
                                className="w-full min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2.5 text-xs text-white font-mono-num [color-scheme:dark]"
                              />
                            </div>
                            {!isSingleLegKnockoutRound && (
                              <select
                                aria-label={isAr ? 'اختيار الذهاب أو الإياب' : 'Select leg'}
                                value={batchScheduleLeg}
                                onChange={(e) =>
                                  setBatchScheduleLeg(e.target.value as 'all' | 'ذهاب' | 'عودة')
                                }
                                className="min-h-[36px] bg-[#0E1222] border border-white/10 rounded-lg px-2.5 text-xs text-white"
                              >
                                <option value="all">{isAr ? 'ذهاب + إياب' : 'Both Legs'}</option>
                                <option value="ذهاب">{isAr ? 'الذهاب فقط' : '1st Leg Only'}</option>
                                <option value="عودة">{isAr ? 'الإياب فقط' : '2nd Leg Only'}</option>
                              </select>
                            )}
                            <button
                              type="button"
                              disabled={savingBatchSchedule || !batchScheduleDate}
                              onClick={async () => {
                                const tParts = (batchScheduleTime24 || '20:00')
                                  .split(':')
                                  .map(Number);
                                const hh = Number.isFinite(tParts[0]) ? tParts[0] : 20;
                                const mm = Number.isFinite(tParts[1]) ? tParts[1] : 0;
                                const { time12, period } = from24HourToPeriod(hh, mm);
                                const dayName = getDayNameFromDate(batchScheduleDate, 'ar');
                                const time24Norm = `${String(hh).padStart(2, '0')}:${String(
                                  mm
                                ).padStart(2, '0')}`;
                                const parsedEpoch = new Date(
                                  `${batchScheduleDate}T${time24Norm}:00`
                                ).getTime();
                                const finalSchedule = formatMatchScheduleDisplay({
                                  date: batchScheduleDate,
                                  time: time12,
                                  period,
                                  dayName,
                                });
                                setSavingBatchSchedule(true);
                                try {
                                  const res = await onUpdateRoundSchedule(
                                    managedTournament.id,
                                    activeRound.roundIndex,
                                    {
                                      scheduledAt: finalSchedule,
                                      scheduledDate: batchScheduleDate,
                                      scheduledTime: time12,
                                      scheduledPeriod: period,
                                      scheduledDay: dayName,
                                      ...(Number.isFinite(parsedEpoch)
                                        ? { scheduledAtMs: parsedEpoch }
                                        : {}),
                                      leg: isSingleLegKnockoutRound ? 'all' : batchScheduleLeg,
                                      onlyUnscheduled: batchScheduleOnlyEmpty,
                                    }
                                  );
                                  if (
                                    !emailServiceConfigured &&
                                    res?.emailTargets?.length &&
                                    onSendViaGmailOAuth
                                  ) {
                                    setPendingGmailConfirm({
                                      matchLabel: `${managedTournament.title} — ${translateRoundName(activeRound.nameAr, lang)}`,
                                      scheduledAt: finalSchedule,
                                      targets: res.emailTargets,
                                    });
                                  }
                                } finally {
                                  setSavingBatchSchedule(false);
                                }
                              }}
                              className="min-h-[36px] px-4 rounded-lg bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:opacity-45 text-[#070811] text-xs font-extrabold whitespace-nowrap"
                            >
                              {savingBatchSchedule
                                ? isAr
                                  ? 'جاري التطبيق...'
                                  : 'Applying...'
                                : isAr
                                ? 'تطبيق الموعد على الدور'
                                : 'Apply to Round'}
                            </button>
                          </div>
                        </div>
                      )}

                      {isSingleLegKnockoutRound ? (
                        <div className="grid grid-cols-1 gap-3">
                          {activeRound.matches.map(renderAdminMatchCard)}
                        </div>
                      ) : (
                        <div className="space-y-4 md:max-h-[760px] md:overflow-y-auto md:pe-1 bracket-scroll">
                          {tieGroups.map(([tieIdx, pairMatches]) => {
                            const firstLeg = pairMatches[0];
                            const teamA = firstLeg?.participantA || null;
                            const teamB = firstLeg?.participantB || null;
                            const agg = computeTieAggregate(pairMatches, teamA, teamB);
                            const nameA = teamA ? teamA.teamName || teamA.name : isAr ? 'بانتظار المتأهل' : 'TBD';
                            const nameB = teamB ? teamB.teamName || teamB.name : isAr ? 'بانتظار المتأهل' : 'TBD';
                            const aggWinner =
                              agg.winner ||
                              (() => {
                                const tid = pairMatches.find((pm) => pm.tieWinnerId)?.tieWinnerId;
                                if (!agg.allCompleted || !tid) return null;
                                if (teamA && tid === teamA.id) return teamA;
                                if (teamB && tid === teamB.id) return teamB;
                                return null;
                              })();

                            return (
                              <div
                                key={tieIdx}
                                className={`rounded-2xl border p-3.5 space-y-3 ${
                                  aggWinner
                                    ? 'bg-emerald-500/[0.04] border-emerald-500/35'
                                    : 'bg-[#070811]/60 border-white/[0.08]'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                                  <div className="flex items-center gap-2 text-xs font-bold text-white min-w-0">
                                    <span className="text-[#D4FF00] font-mono-num shrink-0">
                                      {isAr ? `مواجهة ${tieIdx + 1}` : `Tie ${tieIdx + 1}`}
                                    </span>
                                    <span className="truncate">
                                      {nameA} × {nameB}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num shrink-0">
                                    {teamA && teamB && (
                                      <span className="text-[#22D3EE] font-bold">
                                        {isAr ? 'المجموع:' : 'Agg:'} {agg.goalsA} - {agg.goalsB}
                                      </span>
                                    )}
                                    {agg.decidedByPenalties && (
                                      <span className="px-2 py-0.5 rounded bg-amber-400/20 border border-amber-400/45 text-amber-300 font-bold">
                                        {agg.penaltiesA !== null && agg.penaltiesB !== null
                                          ? isAr
                                            ? `بنلتي: ${agg.penaltiesA} - ${agg.penaltiesB}`
                                            : `PEN: ${agg.penaltiesA} - ${agg.penaltiesB}`
                                          : isAr
                                          ? 'بنلتي'
                                          : 'PEN'}
                                      </span>
                                    )}
                                    {agg.isTiedAggregate && !aggWinner && (
                                      <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/45 text-amber-300 font-bold">
                                        {isAr ? 'تعادل — يحتاج بنلتي' : 'Tied — Needs Pens'}
                                      </span>
                                    )}
                                    {aggWinner && (
                                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold">
                                        {isAr
                                          ? `تأهل: ${aggWinner.teamName || aggWinner.name}`
                                          : `Adv: ${aggWinner.teamName || aggWinner.name}`}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                  {pairMatches.map(renderAdminMatchCard)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </section>

              {/* Declare Official Champion */}
              <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 space-y-4">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Award className="w-5 h-5 text-emerald-400" />
                  <span>
                    {isAr ? 'إعلان الفائز الرسمي للبطولة' : 'Declare Official Champion'}
                  </span>
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
                  <select
                    value={winnerTournamentId}
                    onChange={(e) => setWinnerTournamentId(e.target.value)}
                    className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3 text-xs text-white"
                  >
                    {tournaments.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={winnerNameInput}
                    onChange={(e) => setWinnerNameInput(e.target.value)}
                    placeholder={
                      isAr
                        ? 'اسم الفريق أو اللاعب المتوج بالكأس'
                        : 'Champion team or player name'
                    }
                    className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl px-3.5 text-sm text-white placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    disabled={declaring || !winnerNameInput.trim()}
                    onClick={handleDeclare}
                    className="w-full min-h-[46px] rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-700 text-[#070811] font-bold text-sm transition-colors"
                  >
                    {declaring
                      ? isAr
                        ? 'جاري التتويج...'
                        : 'Declaring Champion...'
                      : isAr
                      ? 'اعتماد وإعلان البطل'
                      : 'Confirm & Crown Champion'}
                  </button>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SECTION 3: VENUE QR CHECK-IN SCANNER (ONE READY / TEAM READY)         */}
      {/* ===================================================================== */}
      {adminSection === 'checkin' && (
        <AdminCheckinScanner
          tournaments={tournaments}
          selectedTournamentId={managedTournamentId}
          onSelectTournament={setManagedTournamentId}
          onCheckInPlayer={onCheckInPlayer}
          onUpdateParticipantFeeStatus={onUpdateParticipantFeeStatus}
        />
      )}

      {/* ===================================================================== */}
      {/* SECTION 4: REGISTERED PLAYERS & WHATSAPP CONTACT DIRECTORY            */}
      {/* ===================================================================== */}
      {adminSection === 'players' && (() => {
        const q = playerSearch.trim().toLowerCase();
        const filteredPlayers = playersDirectory.filter((p) => {
          if (!q) return true;
          return (
            p.displayName.toLowerCase().includes(q) ||
            p.handle.toLowerCase().includes(q) ||
            p.whatsappNumber.toLowerCase().includes(q) ||
            p.email.toLowerCase().includes(q) ||
            p.playerCode.toLowerCase().includes(q) ||
            p.city.toLowerCase().includes(q)
          );
        });
        const playersWithWhatsapp = playersDirectory.filter((p) => Boolean(p.whatsappNumber.trim()));
        const playersWithEmail = playersDirectory.filter((p) => Boolean(p.email.trim()));

        return (
          <div className="space-y-6">
            {/* Summary Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5">
                <div className="text-xs text-slate-400">
                  {isAr ? 'إجمالي اللاعبين المسجلين' : 'Total Registered Players'}
                </div>
                <div className="text-2xl font-extrabold font-mono-num text-white mt-1">
                  {playersDirectory.length}
                </div>
              </div>
              <div className="bg-[#0E1222] border border-emerald-500/25 rounded-2xl p-5">
                <div className="text-xs text-slate-400">
                  {isAr ? 'أرقام واتساب متاحة' : 'WhatsApp Numbers Recorded'}
                </div>
                <div className="text-2xl font-extrabold font-mono-num text-emerald-400 mt-1">
                  {playersWithWhatsapp.length}
                </div>
              </div>
              <div className="bg-[#0E1222] border border-[#22D3EE]/25 rounded-2xl p-5">
                <div className="text-xs text-slate-400">
                  {isAr ? 'بريد Gmail مسجل' : 'Gmail Addresses'}
                </div>
                <div className="text-2xl font-extrabold font-mono-num text-[#22D3EE] mt-1">
                  {playersWithEmail.length}
                </div>
              </div>
            </div>

            {/* Search & Quick Actions */}
            <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white flex items-center gap-2">
                    <Phone className="w-5 h-5 text-emerald-400" />
                    <span>
                      {isAr
                        ? 'دليل أرقام الواتساب وبيانات اللاعبين'
                        : 'Players WhatsApp & Profile Directory'}
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isAr
                      ? 'الاسم ثلاثي، اليوزر نيم، رقم الواتساب، وبريد Gmail لكل لاعب مسجل في المنصة (للإدارة فقط).'
                      : 'Triple name, username, WhatsApp number, and Gmail for every registered player (Admin only).'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onRefreshPlayers && (
                    <button
                      type="button"
                      disabled={loadingPlayers}
                      onClick={() => onRefreshPlayers()}
                      className="min-h-[40px] px-3.5 rounded-xl bg-[#070811] border border-white/15 hover:border-[#22D3EE]/50 text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-[#22D3EE] ${loadingPlayers ? 'animate-spin' : ''}`} />
                      <span>{isAr ? 'تحديث القائمة' : 'Refresh'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={playersWithWhatsapp.length === 0}
                    onClick={() => {
                      const text = filteredPlayers
                        .filter((p) => p.whatsappNumber)
                        .map((p) => `${p.displayName} (@${p.handle}): ${p.whatsappNumber}`)
                        .join('\n');
                      if (navigator.clipboard && text) {
                        navigator.clipboard.writeText(text).catch(() => {});
                        setCopiedAllPhones(true);
                        window.setTimeout(() => setCopiedAllPhones(false), 2200);
                      }
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/25 disabled:opacity-40 text-xs font-bold text-emerald-300 flex items-center gap-1.5"
                  >
                    {copiedAllPhones ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>
                      {copiedAllPhones
                        ? isAr
                          ? 'تم نسخ كل الأرقام'
                          : 'Copied All'
                        : isAr
                        ? 'نسخ كل أرقام الواتساب'
                        : 'Copy All Numbers'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                <input
                  type="text"
                  value={playerSearch}
                  onChange={(e) => setPlayerSearch(e.target.value)}
                  placeholder={
                    isAr
                      ? 'ابحث بالاسم ثلاثي أو اليوزر نيم أو رقم الواتساب أو الجيميل أو الكود...'
                      : 'Search by triple name, username, WhatsApp, Gmail, or code...'
                  }
                  className="w-full min-h-[44px] bg-[#070811] border border-white/10 rounded-xl ps-10 pe-4 text-sm text-white focus:outline-none focus:border-[#D4FF00]"
                />
              </div>

              {filteredPlayers.length === 0 ? (
                <div className="bg-[#070811] border border-white/[0.06] rounded-xl p-8 text-center text-sm text-slate-400">
                  {loadingPlayers
                    ? isAr
                      ? 'جاري تحميل بيانات وأرقام اللاعبين...'
                      : 'Loading player directory...'
                    : isAr
                    ? 'لا توجد نتائج مطابقة للبحث حالياً.'
                    : 'No matching registered players found.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {filteredPlayers.map((p) => {
                    const waUrl = buildWhatsappChatUrl(p.whatsappNumber);
                    return (
                      <div
                        key={p.id}
                        className="bg-[#070811] border border-white/10 hover:border-white/20 rounded-xl p-4 space-y-3 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <UserCheck className="w-4 h-4 text-[#D4FF00] shrink-0" />
                              <h3 className="text-sm font-extrabold text-white truncate">
                                {p.displayName || p.handle}
                              </h3>
                            </div>
                            <div className="text-xs font-mono-num text-[#22D3EE] mt-0.5 truncate">
                              @{p.handle} {p.playerCode ? `· ${p.playerCode}` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {typeof p.tournamentsCount === 'number' && (
                              <span className="text-[11px] font-mono-num font-bold px-2 py-0.5 rounded bg-white/5 text-slate-300">
                                {isAr ? `${p.tournamentsCount} بطولة` : `${p.tournamentsCount} T`}
                              </span>
                            )}
                            {p.city && (
                              <span className="text-[11px] px-2 py-0.5 rounded bg-white/5 text-slate-400">
                                {p.city}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2 text-xs">
                          <div className="flex items-center justify-between gap-2 bg-[#0E1222] border border-white/[0.06] rounded-lg px-3 py-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span dir="ltr" className="font-mono-num text-white truncate">
                                {p.whatsappNumber || (isAr ? 'غير مسجل' : 'Not provided')}
                              </span>
                            </div>
                            {p.whatsappNumber && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (navigator.clipboard) {
                                      navigator.clipboard.writeText(p.whatsappNumber).catch(() => {});
                                      setCopiedPhoneId(p.id);
                                      window.setTimeout(() => setCopiedPhoneId(null), 1800);
                                    }
                                  }}
                                  className="px-2 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] font-bold text-slate-200 flex items-center gap-1"
                                >
                                  {copiedPhoneId === p.id ? (
                                    <Check className="w-3 h-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>{copiedPhoneId === p.id ? (isAr ? 'تم' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
                                </button>
                                {waUrl && (
                                  <a
                                    href={waUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 hover:bg-emerald-500/30 text-[11px] font-bold text-emerald-300 flex items-center gap-1"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>{isAr ? 'واتساب' : 'WhatsApp'}</span>
                                  </a>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 bg-[#0E1222] border border-white/[0.06] rounded-lg px-3 py-2">
                            <Mail className="w-3.5 h-3.5 text-[#F472B6] shrink-0" />
                            <span dir="ltr" className="font-mono-num text-slate-300 truncate">
                              {p.email || (isAr ? 'لا يوجد بريد' : 'No email')}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        );
      })()}

      <AnimatePresence>
        {pendingGmailConfirm && (
          <motion.div
            key="gmail-confirm-backdrop"
            initial={prefersReduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReduced ? undefined : { opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
          >
            <motion.div
              initial={prefersReduced ? false : { opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={prefersReduced ? undefined : { opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-lg rounded-2xl bg-[#0E1222] border border-[#D4FF00]/35 shadow-2xl overflow-hidden"
            >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] bg-[#070811]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/30 flex items-center justify-center">
                  <Mail className="w-4 h-4 text-[#D4FF00]" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {isAr ? 'تأكيد الإرسال عبر Gmail' : 'Confirm Gmail Dispatch'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {pendingGmailConfirm.matchLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={sendingGmailOAuth}
                onClick={() => setPendingGmailConfirm(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="rounded-xl bg-[#070811] border border-white/[0.08] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">
                    {isAr ? 'حساب المُرسِل:' : 'Sender Gmail:'}
                  </span>
                  {gmailConnectedEmail ? (
                    <span dir="ltr" className="font-mono-num font-bold text-emerald-300">
                      {gmailConnectedEmail}
                    </span>
                  ) : (
                    <span className="text-amber-300 font-semibold">
                      {isAr
                        ? 'سيتم ربط حساب Gmail عند التأكيد'
                        : 'Will connect your Gmail upon confirmation'}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">
                    {isAr ? 'الموعد المُرسَل:' : 'Match Schedule:'}
                  </span>
                  <span className="font-bold text-[#D4FF00]">
                    {pendingGmailConfirm.scheduledAt}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <p className="font-semibold text-slate-200">
                  {isAr
                    ? `المستلمون (${pendingGmailConfirm.targets.length}):`
                    : `Recipients (${pendingGmailConfirm.targets.length}):`}
                </p>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {pendingGmailConfirm.targets.map((target) => (
                    <div
                      key={target.email}
                      className="rounded-xl bg-[#070811] border border-white/[0.08] px-3.5 py-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">{target.name}</span>
                        <span dir="ltr" className="font-mono-num text-[11px] text-[#22D3EE]">
                          {target.email}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">
                        {target.subject}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-4 border-t border-white/[0.08] bg-[#070811]">
              <button
                type="button"
                disabled={sendingGmailOAuth}
                onClick={() => setPendingGmailConfirm(null)}
                className="min-h-[38px] px-4 rounded-xl border border-white/15 text-xs font-semibold text-slate-300 hover:bg-white/5"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={sendingGmailOAuth}
                onClick={async () => {
                  if (!onSendViaGmailOAuth) return;
                  setSendingGmailOAuth(true);
                  try {
                    const result = await onSendViaGmailOAuth(pendingGmailConfirm.targets);
                    if (result.sent > 0 || result.failed === 0) {
                      setPendingGmailConfirm(null);
                    }
                  } finally {
                    setSendingGmailOAuth(false);
                  }
                }}
                className="min-h-[38px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] disabled:bg-slate-700 text-[#070811] text-xs font-bold flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {sendingGmailOAuth
                    ? isAr
                      ? 'جاري الإرسال عبر Gmail...'
                      : 'Sending via Gmail...'
                    : gmailConnectedEmail
                    ? isAr
                      ? 'تأكيد وإرسال عبر Gmail'
                      : 'Confirm & Send via Gmail'
                    : isAr
                    ? 'ربط Gmail وتأكيد الإرسال'
                    : 'Connect Gmail & Send'}
                </span>
              </button>
            </div>
          </motion.div>
        </motion.div>
        )}
      </AnimatePresence>

      <ReceiptPreviewModal
        participant={managedTournament ? previewReceiptParticipant : null}
        entryFee={managedTournament?.entryFee}
        modeTag={managedTournament?.modeTag}
        onClose={() => setPreviewReceiptParticipant(null)}
        onApprove={
          onUpdateParticipantFeeStatus && managedTournament && previewReceiptParticipant
            ? async () => {
                await onUpdateParticipantFeeStatus(
                  managedTournament.id,
                  previewReceiptParticipant.id,
                  { feeStatus: 'paid' }
                );
              }
            : undefined
        }
        onReject={
          onUpdateParticipantFeeStatus && managedTournament && previewReceiptParticipant
            ? async (reason) => {
                await onUpdateParticipantFeeStatus(
                  managedTournament.id,
                  previewReceiptParticipant.id,
                  {
                    feeStatus: 'pending',
                    rejectProof: true,
                    rejectionReason: reason,
                  }
                );
              }
            : undefined
        }
      />
    </div>
  );
}
