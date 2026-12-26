import { Fragment, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Crown,
  FileCheck2,
  FileText,
  Lock,
  MapPin,
  Maximize2,
  Medal,
  Minimize2,
  Radio,
  ReceiptText,
  Table2,
  Ticket,
  Trash2,
  Trophy,
  Tv,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  computeGroupStandings,
  computeTieAggregate,
  getGroupsForTournament,
} from '../data/seed.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import {
  translateFormatLabel,
  translateGameInfo,
  translateGroupName,
  translateLeg,
  translateMatchStatus,
  translateNotificationDeliveryNote,
  translateRoundName,
  translateSchedule,
  translateTournamentStatus,
} from '../i18n/helpers.ts';
import { filterOutDummyLiveFeed } from '../utils/dummyFeed.ts';
import {
  formatEntryFeeLabel,
  formatTeamEntryFeeBreakdown,
  getFeeStatusLabel,
  getFeeVerificationLabel,
  isFreeEntryFee,
  isParticipantFeeSettled,
} from '../utils/fees.ts';
import type {
  BracketMatch,
  BracketParticipant,
  FriendRequest,
  GameInfo,
  LiveFeedItem,
  MatchFormatTag,
  PlayerNotification,
  PlayerProfile,
  TeamClan,
  Tournament,
} from '../types.ts';
import {
  BracketChampionBeam,
  BracketPairConnectors,
  BroadcastScorePair,
  BroadcastScoreValue,
  ChampionPedestalCard,
  ChampionSpotlightBanner,
} from './BroadcastAnimations.tsx';
import { getTeamCheckInSummary } from '../utils/checkin.ts';
import { buildRoundTies, type BracketTieSummary } from '../utils/tournamentPlacement.ts';
import { TeamRosterModal } from './Modals.tsx';
import { PacManComingSoon } from './PacManComingSoon.tsx';
import { TournamentChartsPanel } from './TournamentChartsPanel.tsx';

interface TournamentBracketViewProps {
  tournaments: Tournament[];
  games: GameInfo[];
  liveFeed: LiveFeedItem[];
  notifications?: PlayerNotification[];
  selectedTournamentId: string;
  profile: PlayerProfile;
  team?: TeamClan;
  friendRequests?: FriendRequest[];
  isAdmin?: boolean;
  onClearLiveFeed?: (feedId?: string, tournamentId?: string) => Promise<void>;
  onSendFriendRequest?: (targetQuery: string, role?: string) => Promise<boolean>;
  onRespondFriendRequest?: (requestId: string, action: 'accept' | 'decline') => Promise<boolean>;
  onSelectTournament: (id: string) => void;
  onQuickRegister: (t: Tournament) => void;
  onOpenVerifyPayment?: (t: Tournament, p: BracketParticipant) => void;
  onOpenInvoice?: (invoiceId: string, invoiceRef: string) => void;
}

export function TournamentBracketView({
  tournaments,
  games,
  liveFeed,
  notifications = [],
  selectedTournamentId,
  profile,
  team,
  friendRequests = [],
  isAdmin = false,
  onClearLiveFeed,
  onSendFriendRequest,
  onRespondFriendRequest,
  onSelectTournament,
  onQuickRegister,
  onOpenVerifyPayment,
  onOpenInvoice,
}: TournamentBracketViewProps) {
  const { lang, isAr } = useLanguage();
  const prefersReduced = useReducedMotion();
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'ongoing' | 'completed'>('all');
  const [modeFilter, setModeFilter] = useState<'all' | MatchFormatTag>('all');
  const [feedScope, setFeedScope] = useState<'all' | 'current'>('all');
  const [innerTab, setInnerTab] = useState<
    'bracket' | 'standings' | 'charts' | 'rules' | 'participants'
  >(
    'bracket'
  );
  const [activeRoundIdx, setActiveRoundIdx] = useState<number>(0);
  const [groupFilter, setGroupFilter] = useState<string>('');
  const [legFilter, setLegFilter] = useState<'all' | 'ذهاب' | 'عودة'>('all');
  const [mobileTreeRoundIdx, setMobileTreeRoundIdx] = useState<number>(0);
  const [mobileShowFullTree, setMobileShowFullTree] = useState<boolean>(true);
  const treeScrollRef = useRef<HTMLDivElement | null>(null);
  const [selectedTeamParticipant, setSelectedTeamParticipant] =
    useState<BracketParticipant | null>(null);
  const [isTvFullscreen, setIsTvFullscreen] = useState<boolean>(false);
  const [tvAutoFit, setTvAutoFit] = useState<boolean>(true);
  const [tvManualScale, setTvManualScale] = useState<number>(1);
  const [tvAutoScale, setTvAutoScale] = useState<number>(1);
  const [tvTreeDims, setTvTreeDims] = useState<{ w: number; h: number }>({ w: 1200, h: 640 });
  const tvOverlayRef = useRef<HTMLDivElement | null>(null);
  const tvStageRef = useRef<HTMLDivElement | null>(null);
  const tvTreeInnerRef = useRef<HTMLDivElement | null>(null);
  const enteredNativeFsRef = useRef<boolean>(false);

  const enterTvFullscreen = () => {
    setIsTvFullscreen(true);
    setTvAutoFit(true);
    enteredNativeFsRef.current = false;
    window.setTimeout(async () => {
      const el = tvOverlayRef.current;
      if (!el) return;
      try {
        if (document.fullscreenElement !== el && typeof el.requestFullscreen === 'function') {
          await el.requestFullscreen();
          enteredNativeFsRef.current = true;
        }
      } catch {
        enteredNativeFsRef.current = false;
      }
    }, 24);
  };

  const exitTvFullscreen = async () => {
    const wasNative = enteredNativeFsRef.current;
    enteredNativeFsRef.current = false;
    setIsTvFullscreen(false);
    if (wasNative && document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore fullscreen exit rejection
      }
    }
  };

  const scrollTreeToSection = (section: 'left' | 'center' | 'right') => {
    const el = treeScrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const left =
      section === 'left' ? 0 : section === 'right' ? maxScroll : Math.round(maxScroll / 2);
    el.scrollTo({ left, behavior: 'smooth' });
  };

  useEffect(() => {
    setGroupFilter('');
    setLegFilter('all');
  }, [selectedTournamentId]);

  useEffect(() => {
    if (!mobileShowFullTree) return;
    const timer = window.setTimeout(() => {
      const el = treeScrollRef.current;
      if (!el || el.scrollWidth <= el.clientWidth) return;
      el.scrollLeft = Math.round((el.scrollWidth - el.clientWidth) / 2);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [selectedTournamentId, innerTab, mobileShowFullTree]);

  useEffect(() => {
    if (!isTvFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onFsChange = () => {
      if (enteredNativeFsRef.current && !document.fullscreenElement) {
        enteredNativeFsRef.current = false;
        setIsTvFullscreen(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedTeamParticipant) {
          setSelectedTeamParticipant(null);
          return;
        }
        void exitTvFullscreen();
      }
    };

    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isTvFullscreen, selectedTeamParticipant]);

  const filteredTournaments = tournaments.filter((t) => {
    const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
    const matchesMode = modeFilter === 'all' || t.modeTag === modeFilter;
    return matchesStatus && matchesMode;
  });

  const tournament =
    filteredTournaments.find((t) => t.id === selectedTournamentId) || filteredTournaments[0];

  useEffect(() => {
    if (!isTvFullscreen) return;
    const computeTvScale = () => {
      const stage = tvStageRef.current;
      const inner = tvTreeInnerRef.current;
      if (!stage || !inner) return;
      const natW = Math.max(1, inner.offsetWidth || inner.scrollWidth);
      const natH = Math.max(1, inner.offsetHeight || inner.scrollHeight);
      const availW = Math.max(120, stage.clientWidth - 24);
      const availH = Math.max(120, stage.clientHeight - 16);
      const nextScale = Math.min(1.45, Math.max(0.22, Math.min(availW / natW, availH / natH)));
      setTvTreeDims((prev) => (prev.w === natW && prev.h === natH ? prev : { w: natW, h: natH }));
      setTvAutoScale((prev) => (Math.abs(prev - nextScale) < 0.004 ? prev : nextScale));
    };

    computeTvScale();
    const raf1 = window.requestAnimationFrame(computeTvScale);
    const timer = window.setTimeout(computeTvScale, 120);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => computeTvScale());
      if (tvStageRef.current) ro.observe(tvStageRef.current);
      if (tvTreeInnerRef.current) ro.observe(tvTreeInnerRef.current);
    }
    window.addEventListener('resize', computeTvScale);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(timer);
      ro?.disconnect();
      window.removeEventListener('resize', computeTvScale);
    };
  }, [isTvFullscreen, selectedTournamentId, innerTab, tournament?.rounds.length]);

  const handleFilterStatus = (next: 'all' | 'open' | 'ongoing' | 'completed') => {
    setStatusFilter(next);
    setActiveRoundIdx(0);
    const nextList = tournaments.filter(
      (t) =>
        (next === 'all' || t.status === next) &&
        (modeFilter === 'all' || t.modeTag === modeFilter)
    );
    if (nextList[0] && !nextList.some((t) => t.id === selectedTournamentId)) {
      onSelectTournament(nextList[0].id);
    }
  };

  const handleFilterMode = (next: 'all' | MatchFormatTag) => {
    setModeFilter(next);
    setActiveRoundIdx(0);
    const nextList = tournaments.filter(
      (t) =>
        (statusFilter === 'all' || t.status === statusFilter) &&
        (next === 'all' || t.modeTag === next)
    );
    if (nextList[0] && !nextList.some((t) => t.id === selectedTournamentId)) {
      onSelectTournament(nextList[0].id);
    }
  };

  const resetFilters = () => {
    setStatusFilter('all');
    setModeFilter('all');
    setActiveRoundIdx(0);
    if (tournaments[0]) {
      onSelectTournament(tournaments[0].id);
    }
  };

  const game = tournament ? games.find((g) => g.slug === tournament.gameSlug) : undefined;
  const gameText = game ? translateGameInfo(game, lang) : undefined;
  const activeGroups = tournament ? getGroupsForTournament(tournament) : [];
  const isRegistered = tournament
    ? profile.registeredTournamentIds.includes(tournament.id)
    : false;
  const isFull = tournament ? tournament.registeredCount >= tournament.maxSlots : false;
  const isClosed = tournament ? !tournament.registrationOpen : false;
  const currentRound = tournament
    ? tournament.rounds[activeRoundIdx] || tournament.rounds[0]
    : undefined;

  const seenEntrantIds = new Set<string>();
  const entrants: BracketParticipant[] = [];
  tournament?.rounds[0]?.matches.forEach((m) => {
    if (m.participantA && !seenEntrantIds.has(m.participantA.id)) {
      seenEntrantIds.add(m.participantA.id);
      entrants.push(m.participantA);
    }
    if (m.participantB && !seenEntrantIds.has(m.participantB.id)) {
      seenEntrantIds.add(m.participantB.id);
      entrants.push(m.participantB);
    }
  });

  const normalizedMyHandle = String(profile.handle || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  const myParticipant =
    entrants.find(
      (p) =>
        (profile.id && p.registeredByUid && p.registeredByUid === profile.id) ||
        (normalizedMyHandle &&
          (p.username.trim().replace(/^@+/, '').toLowerCase() === normalizedMyHandle ||
            p.teammateUsername?.trim().replace(/^@+/, '').toLowerCase() === normalizedMyHandle ||
            (p.rosterMembers || []).some(
              (rm) => rm.username?.trim().replace(/^@+/, '').toLowerCase() === normalizedMyHandle
            )))
    ) || null;
  const myFeeSettled = tournament
    ? isParticipantFeeSettled(myParticipant, tournament.entryFee)
    : true;

  return (
    <div className="space-y-6 pb-8">
      {/* Header & Filtered Tournament Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            {isAr
              ? 'البطولات وجدول الماتشات والمجموعات'
              : 'Tournaments, Matches & Groups'}
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {isAr
              ? 'شجرة إقصاء بنظام الذهاب والإياب حتى نصف النهائي، بينما المركز الثالث والرابع والنهائي من مباراة واحدة، مع متابعة كل مجموعة على حدة.'
              : 'Two-legged knockout rounds (Home & Away) through Semifinals, single-match 3rd Place & Final, and dedicated group tracking.'}
          </p>
        </div>

        <select
          value={tournament?.id || ''}
          disabled={filteredTournaments.length === 0}
          onChange={(e) => {
            onSelectTournament(e.target.value);
            setActiveRoundIdx(0);
          }}
          aria-label={isAr ? 'اختر البطولة' : 'Select tournament'}
          className="min-h-[44px] bg-[#0E1222] border border-white/15 rounded-xl px-4 text-sm text-white focus:outline-none focus:border-[#D4FF00] disabled:opacity-50"
        >
          {filteredTournaments.length === 0 ? (
            <option value="">
              {isAr ? 'لا توجد بطولات مطابقة' : 'No matching tournaments'}
            </option>
          ) : (
            filteredTournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.maxSlots})
              </option>
            ))
          )}
        </select>
      </div>

      {/* Top Filter Bar: Status & Match Format */}
      <section
        aria-label={isAr ? 'تصفية البطولات' : 'Filter tournaments'}
        className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-slate-400 font-medium whitespace-nowrap">
              {isAr ? 'الحالة:' : 'Status:'}
            </span>
            <div className="flex items-center gap-1 p-1 bg-[#070811] border border-white/[0.08] rounded-xl overflow-x-auto">
              {[
                { key: 'all', label: isAr ? 'الكل' : 'All', dotClass: '' },
                { key: 'open', label: isAr ? 'قائمة' : 'Open', dotClass: 'arena-dot-open' },
                { key: 'ongoing', label: isAr ? 'جارية' : 'Ongoing', dotClass: 'arena-dot-live animate-pulse' },
                { key: 'completed', label: isAr ? 'منتهية' : 'Completed', dotClass: 'arena-dot-done' },
              ].map((item) => {
                const active = statusFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      handleFilterStatus(item.key as 'all' | 'open' | 'ongoing' | 'completed')
                    }
                    className={`relative min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                      active ? 'text-[#070811] font-bold' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="bracketStatusTab"
                        transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                        className="absolute inset-0 rounded-lg bg-[#D4FF00]"
                      />
                    )}
                    {item.dotClass && (
                      <span
                        aria-hidden="true"
                        className={`relative z-10 w-2 h-2 rounded-full inline-block shrink-0 ${item.dotClass}`}
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-slate-400 font-medium whitespace-nowrap">
              {isAr ? 'النظام:' : 'Format:'}
            </span>
            <div className="flex items-center gap-1 p-1 bg-[#070811] border border-white/[0.08] rounded-xl overflow-x-auto">
              {[
                { key: 'all', label: isAr ? 'الكل' : 'All' },
                { key: '1v1', label: '1v1' },
                { key: '2v2', label: '2v2' },
                { key: '4v4', label: '4v4' },
              ].map((item) => {
                const active = modeFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleFilterMode(item.key as 'all' | MatchFormatTag)}
                    className={`relative min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active ? 'text-[#070811] font-bold' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="bracketFormatTab"
                        transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                        className="absolute inset-0 rounded-lg bg-[#22D3EE]"
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-3 text-xs text-slate-400 shrink-0">
          <span className="tabular-nums">
            {isAr ? (
              <>
                النتائج: <strong className="text-white">{filteredTournaments.length}</strong> من{' '}
                {tournaments.length}
              </>
            ) : (
              <>
                Results: <strong className="text-white">{filteredTournaments.length}</strong> of{' '}
                {tournaments.length}
              </>
            )}
          </span>
          {(statusFilter !== 'all' || modeFilter !== 'all') && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[38px] px-3 rounded-lg border border-white/10 hover:border-white/25 text-slate-200 font-medium whitespace-nowrap transition-colors"
            >
              {isAr ? 'إعادة ضبط' : 'Reset'}
            </button>
          )}
        </div>
      </section>

      {/* Live Feed: Automatically displays completed matches approved by Admin */}
      <section
        aria-label={isAr ? 'البث الحي لأحدث الماتشات المكتملة' : 'Live feed of completed matches'}
        className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Radio className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                {isAr
                  ? 'البث الحي لأحدث الماتشات المكتملة (Live Feed)'
                  : 'Live Feed — Latest Completed Matches'}
              </h2>
              <p className="text-xs text-slate-400">
                {isAr
                  ? 'تظهر النتائج المعتمدة من الإدارة هنا تلقائياً فور اعتمادها.'
                  : 'Admin-confirmed match results appear here automatically.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            {isAdmin && onClearLiveFeed && filterOutDummyLiveFeed(liveFeed, tournaments).length > 0 && (
              <button
                type="button"
                onClick={() =>
                  void onClearLiveFeed(
                    undefined,
                    feedScope === 'current' && tournament ? tournament.id : undefined
                  )
                }
                className="min-h-[38px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isAr ? 'مسح السجل' : 'Clear Feed'}</span>
              </button>
            )}
            {tournament && (
              <div className="flex items-center gap-1 p-1 bg-[#070811] border border-white/[0.08] rounded-xl self-start">
                <button
                  type="button"
                  onClick={() => setFeedScope('all')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    feedScope === 'all'
                      ? 'bg-[#D4FF00] text-[#070811]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {isAr ? 'جميع البطولات' : 'All Tournaments'}
                </button>
                <button
                  type="button"
                  onClick={() => setFeedScope('current')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    feedScope === 'current'
                      ? 'bg-[#D4FF00] text-[#070811]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {isAr ? 'البطولة المختارة' : 'Selected Tournament'}
                </button>
              </div>
            )}
          </div>
        </div>

        {(() => {
          const cleanLiveFeed = filterOutDummyLiveFeed(liveFeed, tournaments);
          const visibleFeed =
            feedScope === 'current' && tournament
              ? cleanLiveFeed.filter((item) => item.tournamentId === tournament.id)
              : cleanLiveFeed;

          if (visibleFeed.length === 0) {
            return (
              <div className="bg-[#070811] border border-white/[0.06] rounded-xl p-5 text-center text-xs text-slate-400">
                {isAr
                  ? 'لا توجد ماتشات مكتملة حتى الآن — ستظهر النتائج المعتمدة هنا تلقائياً فور تسجيلها من الأدمن.'
                  : 'No completed matches yet — verified results will stream here automatically once saved by Admin.'}
              </div>
            );
          }

          return (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <AnimatePresence initial={false}>
                {visibleFeed.slice(0, 6).map((item) => {
                  const aWon = item.winnerName === item.participantAName;
                  const bWon = item.winnerName === item.participantBName;
                  const isFeedFinal = item.roundName === 'النهائي';
                  const isFeedThird = item.roundName.includes('الثالث');
                  const feedWinnerTone: 'gold' | 'silver' | 'bronze' = isFeedFinal
                    ? 'gold'
                    : isFeedThird
                    ? 'bronze'
                    : 'silver';
                  const feedWinnerTextClass = isFeedFinal
                    ? 'arena-winner-gold-text font-extrabold'
                    : isFeedThird
                    ? 'arena-winner-bronze-text font-extrabold'
                    : 'arena-winner-silver-text font-extrabold';
                  const parsedDate = item.approvedAt ? new Date(item.approvedAt) : null;
                  const timeStr =
                    parsedDate && !Number.isNaN(parsedDate.getTime())
                      ? parsedDate.toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : item.approvedAt || '';
                  return (
                    <motion.article
                      key={item.id}
                      initial={prefersReduced ? false : { opacity: 0, y: 10, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={prefersReduced ? undefined : { opacity: 0, scale: 0.96 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className={`bg-[#070811] border rounded-xl p-3.5 space-y-2.5 ${
                        isFeedFinal ? 'border-amber-400/45' : 'border-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span
                          className={`font-semibold truncate ${
                            isFeedFinal ? 'text-amber-300' : 'text-slate-200'
                          }`}
                        >
                          {item.gameName} · {translateRoundName(item.roundName, lang)}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {timeStr && <span className="font-mono-num">{timeStr}</span>}
                          {isAdmin && onClearLiveFeed && (
                            <button
                              type="button"
                              onClick={() => void onClearLiveFeed(item.id)}
                              title={isAr ? 'حذف من البث الحي' : 'Remove from Live Feed'}
                              aria-label={isAr ? 'حذف من البث الحي' : 'Remove from Live Feed'}
                              className="p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="text-xs font-medium text-slate-300 truncate">
                        {item.tournamentTitle} · {isAr ? 'مباراة' : 'Match'} #{item.matchNumber} (
                        {translateGroupName(item.groupName, lang)})
                      </div>

                      <div className="flex items-center justify-between gap-2 bg-[#0E1222] border border-white/[0.06] rounded-lg px-3 py-2 text-xs">
                        <span
                          className={`truncate font-semibold ${
                            aWon
                              ? feedWinnerTextClass
                              : isFeedFinal && bWon
                              ? 'arena-winner-silver-text font-bold'
                              : 'text-slate-300'
                          }`}
                        >
                          {item.participantAName}
                        </span>
                        <BroadcastScorePair
                          scoreA={item.scoreA}
                          scoreB={item.scoreB}
                          winnerSide={aWon ? 'A' : bWon ? 'B' : null}
                          winnerTone={feedWinnerTone}
                          runnerUpSilver={isFeedFinal && (aWon || bWon)}
                        />
                        <span
                          className={`truncate font-semibold text-end ${
                            bWon
                              ? feedWinnerTextClass
                              : isFeedFinal && aWon
                              ? 'arena-winner-silver-text font-bold'
                              : 'text-slate-300'
                          }`}
                        >
                          {item.participantBName}
                        </span>
                      </div>

                      <div className={`flex items-center gap-1.5 text-[11px] font-bold ${feedWinnerTextClass}`}>
                        {isFeedFinal ? (
                          <Crown className="w-3.5 h-3.5 shrink-0" />
                        ) : isFeedThird ? (
                          <Medal className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Trophy className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">
                          {isAr ? 'الفائز المعتمد:' : 'Verified Winner:'} {item.winnerName}
                        </span>
                      </div>
                    </motion.article>
                  );
                })}
              </AnimatePresence>
            </div>
          );
        })()}
      </section>

      {!tournament ? (
        <section className="space-y-4">
          <PacManComingSoon
            title={
              tournaments.length === 0
                ? isAr
                  ? 'لا توجد بطولات منشورة حالياً · قريباً'
                  : 'No Tournaments Published Yet · Coming Soon'
                : isAr
                ? 'لا توجد بطولات مطابقة للفلاتر المختارة'
                : 'No Matching Tournaments Right Now'
            }
            subtitle={
              tournaments.length === 0
                ? isAr
                  ? 'ستظهر البطولات هنا فور إضافتها من الإدارة'
                  : 'New tournaments will appear here once added by Admin'
                : isAr
                ? 'جرّب تغيير الفلتر أو استمتع بـ Pac-Man'
                : 'Try resetting filters or enjoy Pac-Man'
            }
          />
          {tournaments.length > 0 && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[44px] px-5 rounded-xl bg-[#D4FF00] hover:bg-[#E3FF4D] text-[#070811] text-xs font-bold transition-colors"
              >
                {isAr ? 'عرض جميع البطولات' : 'Show All Tournaments'}
              </button>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Tournament Summary Header */}
          <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 sm:p-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-2">
                <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                  <span className="text-[#D4FF00] font-semibold">
                    {tournament.customGameName || gameText?.displayName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <span
                      aria-hidden="true"
                      className={`w-2.5 h-2.5 rounded-full inline-block shrink-0 ${
                        tournament.status === 'completed'
                          ? 'arena-dot-done'
                          : tournament.status === 'ongoing'
                          ? 'arena-dot-live animate-pulse'
                          : 'arena-dot-open'
                      }`}
                    />
                    <span
                      className={
                        tournament.status === 'completed'
                          ? 'text-slate-400'
                          : tournament.status === 'ongoing'
                          ? 'text-emerald-300'
                          : 'text-rose-300'
                      }
                    >
                      {translateTournamentStatus(tournament.status, lang)}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{tournament.modeTag}</span>
                  <span aria-hidden="true">·</span>
                  <span>{translateFormatLabel(tournament.formatLabel, lang)}</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-white">{tournament.title}</h2>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-300 pt-1">
                  <span className="flex items-center gap-1.5">
                    <Trophy className="w-4 h-4 text-[#D4FF00]" />
                    {isAr ? 'الجائزة:' : 'Prize:'}{' '}
                    <strong className="text-white">{tournament.prizePool}</strong>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Ticket
                      className={`w-4 h-4 ${
                        isFreeEntryFee(tournament.entryFee) ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    />
                    {isAr ? 'رسوم الاشتراك:' : 'Entry Fee:'}{' '}
                    <strong
                      className={
                        isFreeEntryFee(tournament.entryFee) ? 'text-emerald-300' : 'text-amber-300'
                      }
                    >
                      {formatTeamEntryFeeBreakdown(tournament.entryFee, tournament.modeTag, isAr)}
                    </strong>
                  </span>
                  <span className="flex items-center gap-1.5 tabular-nums">
                    <Users className="w-4 h-4 text-slate-400" />
                    {isAr ? 'المسجلون:' : 'Entrants:'} {tournament.registeredCount} /{' '}
                    {tournament.maxSlots}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-slate-400" />
                    {isAr ? 'المكان:' : 'Venue:'} {tournament.venueName}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={!isRegistered && (isFull || isClosed)}
                  onClick={() => onQuickRegister(tournament)}
                  className={`min-h-[46px] px-6 rounded-xl text-sm font-bold transition-colors whitespace-nowrap flex items-center gap-2 ${
                    isRegistered
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : isFull || isClosed
                      ? 'bg-slate-700/75 text-slate-300 border border-white/10 cursor-not-allowed'
                      : 'bg-[#D4FF00] hover:bg-[#E3FF4D] text-[#070811]'
                  }`}
                >
                  {(isFull || isClosed) && !isRegistered && (
                    <Lock className="w-4 h-4 text-slate-400" />
                  )}
                  <span>
                    {isRegistered
                      ? isAr
                        ? 'مسجل في هذه البطولة'
                        : 'Registered'
                      : isFull
                      ? isAr
                        ? 'مكتمل (Full)'
                        : 'Full'
                      : isClosed
                      ? isAr
                        ? 'التسجيل مغلق من الليدر'
                        : 'Registration Closed'
                      : isAr
                      ? 'سجل الآن'
                      : 'Register Now'}
                  </span>
                </button>
              </div>
            </div>

            {(() => {
              const mainRoundsForChamp = (tournament.rounds || []).filter(
                (r) => r.roundIndex >= 1 && !r.matches.every((m) => m.isThirdPlace)
              );
              const finalRoundObj =
                mainRoundsForChamp[mainRoundsForChamp.length - 1] ||
                tournament.rounds[tournament.rounds.length - 1];
              const finalTie = finalRoundObj ? buildRoundTies(finalRoundObj.matches)[0] : undefined;
              const headerFinalWinner = finalTie?.winner || null;
              const championDisplayName =
                tournament.winnerName || headerFinalWinner?.teamName || headerFinalWinner?.name || null;
              if (!championDisplayName) return null;
              const championParticipant =
                headerFinalWinner ||
                entrants.find(
                  (p) =>
                    p.teamName === championDisplayName || p.name === championDisplayName
                ) ||
                null;
              return (
                <ChampionSpotlightBanner
                  winnerName={championDisplayName}
                  tournamentTitle={tournament.title}
                  prizePool={tournament.prizePool}
                  isAr={isAr}
                  onInspectWinner={
                    championParticipant
                      ? () => setSelectedTeamParticipant(championParticipant)
                      : undefined
                  }
                />
              );
            })()}

            {/* Sub-navigation Tabs */}
            <div className="mt-6 pt-4 border-t border-white/[0.08] flex items-center gap-2 overflow-x-auto">
              {[
                {
                  id: 'bracket',
                  label: isAr ? 'الماتشات والمجموعات' : 'Matches & Groups',
                  icon: Trophy,
                },
                {
                  id: 'standings',
                  label: isAr
                    ? `المجموعات (${activeGroups.length} × 4 فرق)`
                    : `Groups (${activeGroups.length} × 4 Teams)`,
                  icon: Table2,
                },
                {
                  id: 'charts',
                  label: isAr ? 'الرسوم البيانية' : 'Charts & Stats',
                  icon: BarChart3,
                },
                { id: 'rules', label: isAr ? 'القوانين والجوائز' : 'Rules & Prizes', icon: FileText },
                {
                  id: 'participants',
                  label: isAr
                    ? `المشاركون (${entrants.length})`
                    : `Participants (${entrants.length})`,
                  icon: Users,
                },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = innerTab === tab.id;
                return (
                  <motion.button
                    key={tab.id}
                    type="button"
                    whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                    onClick={() => setInnerTab(tab.id as typeof innerTab)}
                    className={`relative min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'text-[#070811] font-bold'
                        : 'bg-[#070811] text-slate-300 hover:text-white border border-white/[0.08]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="bracketInnerTab"
                        transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                        className="absolute inset-0 rounded-xl bg-[#D4FF00]"
                      />
                    )}
                    <Icon className="relative z-10 w-3.5 h-3.5" />
                    <span className="relative z-10">{tab.label}</span>
                  </motion.button>
                );
              })}
            </div>
          </section>

          {(() => {
            const myTournamentNotifications = notifications.filter(
              (n) => n.tournamentId === tournament.id
            );
            if (myTournamentNotifications.length === 0) return null;
            const latest = myTournamentNotifications[0];
            return (
              <section className="bg-[#0E1222] border border-[#D4FF00]/35 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/30 flex items-center justify-center text-[#D4FF00] shrink-0">
                    <Bell className="w-4 h-4" />
                  </div>
                  <div className="text-xs space-y-1">
                    <div className="font-bold text-white">
                      {isAr ? 'تنبيه مشاركتك:' : 'Your Participation Alert:'}{' '}
                      <span className="text-[#D4FF00]">
                        {translateGroupName(latest.groupName, lang)}
                      </span>
                      {latest.opponentName
                        ? isAr
                          ? ` · ضد ${latest.opponentName}`
                          : ` · vs ${latest.opponentName}`
                        : ''}
                    </div>
                    <div className="text-emerald-300 font-medium">
                      {isAr ? 'موعد مباراتك:' : 'Match Schedule:'}{' '}
                      {translateSchedule(latest.scheduledAt, lang)}
                    </div>
                    <div className="text-slate-400 text-[11px]">
                      {translateNotificationDeliveryNote(latest, lang)}
                    </div>
                  </div>
                </div>
                {latest.recipientEmail && (
                  <span className="text-[11px] font-mono-num text-slate-300 shrink-0">
                    {latest.recipientEmail}
                  </span>
                )}
              </section>
            );
          })()}

          {/* Live Payment Verification Banner for Paid Tournaments */}
          {myParticipant && !isFreeEntryFee(tournament.entryFee) && (() => {
            const isSettled = myFeeSettled;
            const isRejected = !isSettled && myParticipant.feeVerificationState === 'rejected';
            const isReview = !isSettled && myParticipant.feeVerificationState === 'under_review';
            return (
              <section
                aria-label={isAr ? 'حالة تأكيد دفع الاشتراك' : 'Entry fee verification status'}
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isSettled
                    ? 'bg-emerald-500/10 border-emerald-500/35'
                    : isRejected
                    ? 'bg-rose-500/10 border-rose-500/40'
                    : 'bg-amber-500/10 border-amber-500/35'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                      isSettled
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                        : isRejected
                        ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                        : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    {isSettled ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : isRejected ? (
                      <AlertCircle className="w-4 h-4" />
                    ) : (
                      <Clock className="w-4 h-4" />
                    )}
                  </div>
                  <div className="text-xs space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-white">
                        {isSettled
                          ? isAr
                            ? 'اشتراكك مدفوع ومؤكد ✓ — يمكنك اللعب ورفع النتائج'
                            : 'Entry Paid & Verified ✓ — Ready to Play & Submit Results'
                          : isRejected
                          ? isAr
                            ? 'تم رفض إيصال الدفع — يرجى إعادة الرفع'
                            : 'Payment Receipt Rejected — Please Re-upload'
                          : isReview
                          ? isAr
                            ? 'إثبات الدفع قيد المراجعة — بانتظار تأكيد الإدارة'
                            : 'Payment Proof Under Review'
                          : isAr
                          ? 'لم يتم تأكيد دفع اشتراكك بعد'
                          : 'Your Entry Payment Is Not Verified Yet'}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                          isSettled
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : isRejected
                            ? 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                            : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                        }`}
                      >
                        {getFeeVerificationLabel(
                          myParticipant.feeVerificationState,
                          myParticipant.feeStatus,
                          tournament.entryFee,
                          isAr
                        )}
                      </span>
                    </div>

                    {isRejected && myParticipant.feeRejectionReason ? (
                      <p className="text-rose-200 text-[11px]">
                        {isAr ? 'سبب الرفض: ' : 'Reason: '}
                        <strong>{myParticipant.feeRejectionReason}</strong>
                      </p>
                    ) : myParticipant.feeVerificationNote ? (
                      <p className="text-slate-300 text-[11px]">{myParticipant.feeVerificationNote}</p>
                    ) : !isSettled ? (
                      <p className="text-slate-300 text-[11px]">
                        {isAr
                          ? `سدد ${formatTeamEntryFeeBreakdown(tournament.entryFee, tournament.modeTag, isAr)} عبر بوابة الدفع لتفعيل حسابك.`
                          : `Pay ${formatTeamEntryFeeBreakdown(tournament.entryFee, tournament.modeTag, isAr)} via the payment gateway to unlock match submissions.`}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {myParticipant.invoiceId && myParticipant.invoiceRef && onOpenInvoice && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenInvoice(myParticipant.invoiceId!, myParticipant.invoiceRef!)
                      }
                      className={`min-h-[40px] px-3.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        isSettled
                          ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-emerald-200'
                          : 'bg-[#070811] hover:border-[#22D3EE] border border-[#22D3EE]/50 text-[#22D3EE]'
                      }`}
                    >
                      <ReceiptText className="w-4 h-4" />
                      <span>
                        {isSettled
                          ? isAr
                            ? `عرض الفاتورة #${myParticipant.invoiceId}`
                            : `View Invoice #${myParticipant.invoiceId}`
                          : isAr
                          ? 'صفحة الفاتورة والدفع'
                          : 'Open Invoice Page'}
                      </span>
                    </button>
                  )}

                  {!isSettled && onOpenVerifyPayment && (
                    <button
                      type="button"
                      onClick={() => onOpenVerifyPayment(tournament, myParticipant)}
                      className="min-h-[40px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <FileCheck2 className="w-4 h-4" />
                      <span>
                        {isAr ? 'ادفع الآن إلكترونياً' : 'Pay Now Online'}
                      </span>
                    </button>
                  )}
                </div>
              </section>
            );
          })()}

          {/* Tab 1: Automated Bracket Tree + Round Stepper */}
          {innerTab === 'bracket' && (
            <section className="space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2 overflow-x-auto pb-1 bracket-scroll">
                  {tournament.rounds.map((r, idx) => {
                    const active = idx === activeRoundIdx;
                    return (
                      <button
                        key={r.roundIndex}
                        type="button"
                        onClick={() => setActiveRoundIdx(idx)}
                        className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-[#D4FF00]/15 border-[#D4FF00] text-[#22D3EE]'
                            : 'bg-[#0E1222] border-white/[0.08] text-slate-300 hover:text-white'
                        }`}
                      >
                        {translateRoundName(r.nameAr, lang)} ({r.matches.length})
                      </button>
                    );
                  })}
                </div>

                {activeRoundIdx >= 1 &&
                  currentRound &&
                  currentRound.matches.some((m) => m.leg && m.leg !== 'مباراة واحدة') && (
                    <div className="flex items-center gap-1 p-1 bg-[#0E1222] border border-white/[0.08] rounded-xl self-start lg:self-auto shrink-0">
                      {(['all', 'ذهاب', 'عودة'] as const).map((legOpt) => (
                        <button
                          key={legOpt}
                          type="button"
                          onClick={() => setLegFilter(legOpt)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                            legFilter === legOpt
                              ? 'bg-[#D4FF00] text-[#070811]'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {legOpt === 'all' ? (isAr ? 'الكل' : 'All') : translateLeg(legOpt, lang)}
                        </button>
                      ))}
                    </div>
                  )}
              </div>

              {/* Groups Standings Board — ALWAYS visible to everyone without filtering */}
              {activeRoundIdx === 0 && activeGroups.length > 0 && (() => {
                const standings = computeGroupStandings(tournament);
                return (
                  <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
                      <div>
                        <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                          <Table2 className="w-4 h-4 text-[#D4FF00]" />
                          <span>
                            {isAr
                              ? `ترتيب المجموعات (${activeGroups.length} مجموعات × 4 فرق)`
                              : `Group Standings (${activeGroups.length} Groups × 4 Teams)`}
                          </span>
                        </h3>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {isAr
                            ? 'المجموعات متاحة للجميع هنا — اختر أي مجموعة لعرض ماتشاتها ومواعيدها بالأسفل. يتأهل الأول والثاني تلقائياً.'
                            : 'All groups are visible here — select any group to view its matches and schedule below. Top 2 advance automatically.'}
                        </p>
                      </div>
                      <span className="text-xs font-mono-num text-[#22D3EE] shrink-0">
                        {isAr ? `${activeGroups.length} مجموعات` : `${activeGroups.length} Groups`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {activeGroups.map((gn) => {
                        const rows = standings[gn] || [];
                        const isSelectedGroup = groupFilter === gn;
                        const emptySlotsCount = Math.max(0, 4 - rows.length);
                        const grpMatches = (currentRound?.matches || []).filter(
                          (m) => m.groupName === gn && m.participantA && m.participantB
                        );
                        const grpDoneCount = grpMatches.filter((m) => m.status === 'completed').length;
                        const grpLiveCount = grpMatches.filter((m) => m.status === 'live').length;
                        const grpDone = grpMatches.length > 0 && grpDoneCount === grpMatches.length;

                        return (
                          <div
                            key={gn}
                            className={`rounded-xl border overflow-hidden transition-colors bg-[#070811] ${
                              isSelectedGroup
                                ? 'border-[#D4FF00] ring-1 ring-[#D4FF00]/40'
                                : grpDone
                                ? 'border-emerald-500/35'
                                : 'border-white/[0.08] hover:border-[#22D3EE]/45'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setGroupFilter((prev) => (prev === gn ? '' : gn))
                              }
                              className="w-full px-3.5 py-2.5 border-b border-white/[0.06] flex items-center justify-between text-start bg-[#0E1222]/60 hover:bg-[#0E1222]"
                            >
                              <span className="text-xs font-extrabold text-[#D4FF00]">
                                {translateGroupName(gn, lang)}
                              </span>
                              <span className="text-[11px] font-mono-num text-[#22D3EE] font-semibold flex items-center gap-1.5">
                                {grpDone ? (
                                  <span className="text-emerald-300">
                                    {isAr ? 'مكتملة ✓' : 'Done ✓'}
                                  </span>
                                ) : grpLiveCount > 0 ? (
                                  <span className="text-emerald-300">
                                    {isAr ? 'جارية' : 'Live'}
                                  </span>
                                ) : null}
                                <span>{rows.length}/4</span>
                              </span>
                            </button>

                            <div className="divide-y divide-white/[0.05]">
                              {rows.map((r, i) => {
                                const gd = r.goalsFor - r.goalsAgainst;
                                const gdText = gd > 0 ? `+${gd}` : `${gd}`;
                                const isLeader = i === 0 && r.played > 0;
                                const isRunnerUp = i === 1 && r.played > 0;
                                return (
                                  <button
                                    key={r.participant.id}
                                    type="button"
                                    onClick={() => setSelectedTeamParticipant(r.participant)}
                                    className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.04] transition-colors text-start ${
                                      isLeader
                                        ? 'bg-emerald-500/[0.08]'
                                        : isRunnerUp
                                        ? 'bg-[#22D3EE]/[0.05]'
                                        : ''
                                    }`}
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="font-mono-num text-[11px] text-[#D4FF00] w-4 shrink-0">
                                        {i + 1}.
                                      </span>
                                      <span className="text-white hover:text-[#22D3EE] font-semibold truncate">
                                        {r.participant.teamName || r.participant.name}
                                      </span>
                                      {isLeader && (
                                        <span className="text-[10px] font-bold text-emerald-300 shrink-0">
                                          {isAr ? 'متأهل 1' : 'Q1'}
                                        </span>
                                      )}
                                      {isRunnerUp && (
                                        <span className="text-[10px] font-bold text-[#22D3EE] shrink-0">
                                          {isAr ? 'متأهل 2' : 'Q2'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2 font-mono-num text-[11px] shrink-0">
                                      <span
                                        className={
                                          gd > 0
                                            ? 'text-emerald-300'
                                            : gd < 0
                                            ? 'text-rose-400'
                                            : 'text-slate-500'
                                        }
                                      >
                                        {gdText}
                                      </span>
                                      <span className="font-bold text-emerald-300 w-5 text-end">
                                        {r.points}
                                      </span>
                                    </div>
                                  </button>
                                );
                              })}

                              {Array.from({ length: emptySlotsCount }).map((_, emptyIdx) => (
                                <div
                                  key={`empty-${gn}-${emptyIdx}`}
                                  className="px-3 py-2 flex items-center justify-between text-[11px] text-slate-600"
                                >
                                  <span className="font-mono-num">
                                    {rows.length + emptyIdx + 1}.{' '}
                                    {isAr ? 'خانة فريق متاحة' : 'Open Team Slot'}
                                  </span>
                                  <span className="font-mono-num">—</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Group Selector + Selected Group Matches OR Knockout Round Matches */}
              {currentRound && (() => {
                const isGroupStageRound = activeRoundIdx === 0;
                const selectedGroupValid = isGroupStageRound
                  ? activeGroups.includes(groupFilter)
                  : true;

                const finalMainRoundIndex =
                  (tournament.rounds || [])
                    .filter((r) => r.roundIndex >= 1 && !r.matches.every((m) => m.isThirdPlace))
                    .slice(-1)[0]?.roundIndex ?? -1;

                const renderHorizontalMatchCard = (match: BracketMatch) => {
                  const rawSchedule = match.scheduledAt || 'لم يتحدد';
                  const isUnscheduled = rawSchedule === 'لم يتحدد';
                  const scheduleText = translateSchedule(rawSchedule, lang);
                  const aWon = Boolean(match.winnerId && match.winnerId === match.participantA?.id);
                  const bWon = Boolean(match.winnerId && match.winnerId === match.participantB?.id);
                  const hasScores = match.scoreA !== null && match.scoreB !== null;
                  const isFinalMatch =
                    match.roundIndex >= 1 &&
                    !match.isThirdPlace &&
                    match.roundIndex === finalMainRoundIndex;
                  const isThirdPlaceMatch = Boolean(match.isThirdPlace);
                  const matchWinnerTone: 'gold' | 'silver' | 'bronze' = isThirdPlaceMatch
                    ? 'bronze'
                    : 'gold';
                  const winnerTextClass = isThirdPlaceMatch
                    ? 'arena-winner-bronze-text font-extrabold'
                    : 'arena-winner-gold-text font-extrabold';
                  const aIsSilverRunnerUp = Boolean(
                    isFinalMatch && match.status === 'completed' && bWon && match.participantA
                  );
                  const bIsSilverRunnerUp = Boolean(
                    isFinalMatch && match.status === 'completed' && aWon && match.participantB
                  );
                  const aLostClosed = Boolean(
                    match.roundIndex >= 1 &&
                      !isFinalMatch &&
                      match.status === 'completed' &&
                      bWon &&
                      match.participantA
                  );
                  const bLostClosed = Boolean(
                    match.roundIndex >= 1 &&
                      !isFinalMatch &&
                      match.status === 'completed' &&
                      aWon &&
                      match.participantB
                  );

                  return (
                    <article
                      key={match.id}
                      className={`bg-[#0E1222] rounded-2xl p-4 space-y-3 border transition-colors ${
                        isFinalMatch
                          ? 'border-amber-400/60 shadow-[0_0_20px_-8px_rgba(251,191,36,0.35)]'
                          : match.status === 'completed' && (aWon || bWon)
                          ? 'border-amber-400/45'
                          : match.status === 'completed'
                          ? 'border-slate-300/45'
                          : match.status === 'live'
                          ? 'border-emerald-500/40'
                          : 'border-white/[0.08]'
                      }`}
                    >
                      {/* Horizontal Single-Row Matchup: Team A — [قدام / Score] — Team B */}
                      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2.5 sm:gap-3.5">
                        {/* Side A */}
                        <div className="min-w-0 text-start">
                          {match.participantA ? (
                            <button
                              type="button"
                              onClick={() => setSelectedTeamParticipant(match.participantA)}
                              className={`w-full text-start group min-w-0 space-y-0.5 transition-opacity ${
                                aLostClosed ? 'opacity-45 saturate-50' : ''
                              }`}
                              title={
                                isAr
                                  ? 'اضغط لعرض أعضاء الفريق'
                                  : 'Click to view team members'
                              }
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                {aWon &&
                                  (isFinalMatch ? (
                                    <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  ) : isThirdPlaceMatch ? (
                                    <Medal className="w-3.5 h-3.5 text-[#EA9E63] shrink-0" />
                                  ) : (
                                    <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  ))}
                                {aIsSilverRunnerUp && (
                                  <Medal className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                                )}
                                <span
                                  className={`text-xs sm:text-sm font-bold truncate transition-colors group-hover:text-[#22D3EE] ${
                                    aWon
                                      ? winnerTextClass
                                      : aIsSilverRunnerUp
                                      ? 'arena-winner-silver-text font-extrabold'
                                      : aLostClosed
                                      ? 'text-slate-500'
                                      : 'text-white'
                                  }`}
                                >
                                  {match.participantA.teamName || match.participantA.name}
                                </span>
                                {aWon && isFinalMatch && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded arena-winner-gold-badge shrink-0">
                                    {isAr ? 'الأول' : '1st'}
                                  </span>
                                )}
                                {aIsSilverRunnerUp && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded arena-winner-silver-badge shrink-0">
                                    {isAr ? 'الثاني' : '2nd'}
                                  </span>
                                )}
                                {aWon && isThirdPlaceMatch && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded arena-winner-bronze-badge shrink-0">
                                    {isAr ? 'الثالث' : '3rd'}
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono-num truncate">
                                @{match.participantA.username}
                                {(() => {
                                  const s = getTeamCheckInSummary(
                                    match.participantA,
                                    tournament.modeTag
                                  );
                                  return s.arrivedCount > 0 ? ` · ${s.badge}` : '';
                                })()}
                              </div>
                            </button>
                          ) : (
                            <span className="text-xs sm:text-sm font-medium text-slate-500 truncate block">
                              {isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier'}
                            </span>
                          )}
                        </div>

                        {/* Center Separator: Score Pair or قدام / VS */}
                        <div className="flex flex-col items-center justify-center shrink-0 px-1 gap-1">
                          {hasScores ? (
                            <>
                              <BroadcastScorePair
                                scoreA={match.scoreA}
                                scoreB={match.scoreB}
                                winnerSide={aWon ? 'A' : bWon ? 'B' : null}
                                winnerTone={matchWinnerTone}
                                runnerUpSilver={
                                  isFinalMatch && match.status === 'completed' && (aWon || bWon)
                                }
                              />
                              {match.roundIndex >= 1 &&
                                (match.decidedByPenalties ||
                                  (match.penaltyA !== undefined &&
                                    match.penaltyA !== null &&
                                    match.penaltyB !== undefined &&
                                    match.penaltyB !== null)) && (
                                  <span
                                    className={`text-[10px] font-mono-num font-extrabold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                                      isFinalMatch
                                        ? 'bg-amber-400/20 border-amber-400/45 text-amber-300'
                                        : 'bg-slate-200/15 border-slate-300/40 text-slate-100'
                                    }`}
                                  >
                                    {match.penaltyA !== undefined &&
                                    match.penaltyA !== null &&
                                    match.penaltyB !== undefined &&
                                    match.penaltyB !== null
                                      ? isAr
                                        ? `بنلتي ${match.penaltyA}-${match.penaltyB}`
                                        : `PEN ${match.penaltyA}-${match.penaltyB}`
                                      : isAr
                                      ? 'حُسم بالبنلتي'
                                      : 'Penalties'}
                                  </span>
                                )}
                              {match.roundIndex >= 1 &&
                                match.scoreA === match.scoreB &&
                                !match.winnerId &&
                                !match.tieWinnerId &&
                                (match.isThirdPlace ||
                                  match.leg === 'مباراة واحدة' ||
                                  match.leg === 'عودة') && (
                                  <span
                                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                                      isFinalMatch
                                        ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                                        : 'bg-slate-200/15 border-slate-300/40 text-slate-100'
                                    }`}
                                  >
                                    {isAr ? 'تعادل · بنلتي' : 'Draw · Pens'}
                                  </span>
                                )}
                            </>
                          ) : (
                            <span
                              className={`text-xs sm:text-sm font-extrabold tracking-wide ${
                                isFinalMatch ? 'text-amber-300' : 'text-slate-200'
                              }`}
                            >
                              {isAr ? 'قدام' : 'VS'}
                            </span>
                          )}
                        </div>

                        {/* Side B */}
                        <div className="min-w-0 text-end">
                          {match.participantB ? (
                            <button
                              type="button"
                              onClick={() => setSelectedTeamParticipant(match.participantB)}
                              className={`w-full text-end group min-w-0 space-y-0.5 transition-opacity ${
                                bLostClosed ? 'opacity-45 saturate-50' : ''
                              }`}
                              title={
                                isAr
                                  ? 'اضغط لعرض أعضاء الفريق'
                                  : 'Click to view team members'
                              }
                            >
                              <div className="flex items-center justify-end gap-1.5 min-w-0">
                                {bWon && isFinalMatch && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded arena-winner-gold-badge shrink-0">
                                    {isAr ? 'الأول' : '1st'}
                                  </span>
                                )}
                                {bIsSilverRunnerUp && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded arena-winner-silver-badge shrink-0">
                                    {isAr ? 'الثاني' : '2nd'}
                                  </span>
                                )}
                                {bWon && isThirdPlaceMatch && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded arena-winner-bronze-badge shrink-0">
                                    {isAr ? 'الثالث' : '3rd'}
                                  </span>
                                )}
                                <span
                                  className={`text-xs sm:text-sm font-bold truncate transition-colors group-hover:text-[#22D3EE] ${
                                    bWon
                                      ? winnerTextClass
                                      : bIsSilverRunnerUp
                                      ? 'arena-winner-silver-text font-extrabold'
                                      : bLostClosed
                                      ? 'text-slate-500'
                                      : 'text-white'
                                  }`}
                                >
                                  {match.participantB.teamName || match.participantB.name}
                                </span>
                                {bWon &&
                                  (isFinalMatch ? (
                                    <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  ) : isThirdPlaceMatch ? (
                                    <Medal className="w-3.5 h-3.5 text-[#EA9E63] shrink-0" />
                                  ) : (
                                    <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  ))}
                                {bIsSilverRunnerUp && (
                                  <Medal className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono-num truncate">
                                @{match.participantB.username}
                                {(() => {
                                  const s = getTeamCheckInSummary(
                                    match.participantB,
                                    tournament.modeTag
                                  );
                                  return s.arrivedCount > 0 ? ` · ${s.badge}` : '';
                                })()}
                              </div>
                            </button>
                          ) : (
                            <span className="text-xs sm:text-sm font-medium text-slate-500 truncate block">
                              {isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Underneath Metadata Row: Match Number · Leg · Group · Scheduled Time · Status */}
                      <div className="pt-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0 font-mono-num">
                          <span className="text-slate-200 font-bold">
                            {isAr ? `مباراة #${match.matchNumber}` : `Match #${match.matchNumber}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#22D3EE] font-semibold">
                            {match.leg
                              ? translateLeg(match.leg, lang)
                              : isAr
                              ? 'مباراة واحدة'
                              : 'Single Match'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#D4FF00]">
                            {translateGroupName(match.groupName, lang)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 font-sans ${
                              isUnscheduled ? 'text-slate-400' : 'text-emerald-300 font-semibold'
                            }`}
                          >
                            <Calendar className="w-3 h-3 shrink-0" />
                            <span>{scheduleText}</span>
                          </span>
                        </div>

                        <span
                          className={`text-xs font-semibold flex items-center gap-1.5 shrink-0 ${
                            match.status === 'completed'
                              ? 'text-slate-400'
                              : match.status === 'live' || match.status === 'pending_review'
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                              match.status === 'completed'
                                ? 'arena-dot-done'
                                : match.status === 'live' || match.status === 'pending_review'
                                ? 'arena-dot-live animate-pulse'
                                : 'arena-dot-open'
                            }`}
                          />
                          <span>{translateMatchStatus(match.status, lang)}</span>
                        </span>
                      </div>
                    </article>
                  );
                };

                if (isGroupStageRound) {
                  const selectedStandingsRows = selectedGroupValid
                    ? computeGroupStandings(tournament)[groupFilter] || []
                    : [];
                  const selectedGroupMatches = selectedGroupValid
                    ? currentRound.matches.filter((m) => m.groupName === groupFilter)
                    : [];
                  const populatedGrp = selectedGroupMatches.filter(
                    (m) => m.participantA && m.participantB
                  );
                  const doneGrp = populatedGrp.filter((m) => m.status === 'completed').length;
                  const liveGrp = populatedGrp.filter((m) => m.status === 'live').length;
                  const upcomingGrp = populatedGrp.filter((m) => m.status === 'upcoming').length;
                  const groupCompleted = populatedGrp.length > 0 && doneGrp === populatedGrp.length;

                  return (
                    <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
                        <div>
                          <h3 className="text-sm sm:text-base font-extrabold text-white">
                            {isAr
                              ? 'اختر المجموعة لعرض ماتشاتها ومواعيدها'
                              : 'Select a Group to View Its Matches & Schedule'}
                          </h3>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            {isAr
                              ? 'تُعرض ماتشات كل مجموعة على حدة لسهولة متابعة نتائجها ومواعيدها وحالة التأهل.'
                              : 'Matches are filtered by group so you can track each group’s schedule, status, and qualifiers clearly.'}
                          </p>
                        </div>
                      </div>

                      {/* Group Selector Bar */}
                      <div className="flex items-center gap-2 overflow-x-auto pb-1 bracket-scroll">
                        {activeGroups.map((gn) => {
                          const active = groupFilter === gn;
                          return (
                            <button
                              key={gn}
                              type="button"
                              onClick={() => setGroupFilter(gn)}
                              className={`min-h-[40px] px-4 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                                active
                                  ? 'bg-[#D4FF00] border-[#D4FF00] text-[#070811]'
                                  : 'bg-[#070811] border-white/10 text-slate-300 hover:text-white hover:border-[#22D3EE]/50'
                              }`}
                            >
                              {translateGroupName(gn, lang)}
                            </button>
                          );
                        })}
                      </div>

                      {!selectedGroupValid ? (
                        <div className="bg-[#070811] border border-dashed border-white/15 rounded-xl p-6 text-center space-y-1.5">
                          <div className="text-sm font-bold text-white">
                            {isAr
                              ? 'حدد المجموعة من الأزرار بالأعلى (أو اضغط على المجموعة في الجدول)'
                              : 'Pick a group above (or click any group card) to view its matches'}
                          </div>
                          <p className="text-xs text-slate-400">
                            {isAr
                              ? 'ستظهر هنا مواعيد كل مباراة في المجموعة المختارة ونتائجها وتأهل الأول والثاني.'
                              : 'You will see all match times, live progress, results, and top-2 qualifiers for the selected group.'}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {/* Selected Group Progress Summary */}
                          <div
                            className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                              groupCompleted
                                ? 'bg-emerald-500/[0.08] border-emerald-500/35'
                                : 'bg-[#070811] border-white/[0.08]'
                            }`}
                          >
                            <div className="space-y-1">
                              <div className="font-extrabold text-white flex flex-wrap items-center gap-2">
                                <span className="text-[#D4FF00]">
                                  {translateGroupName(groupFilter, lang)}
                                </span>
                                <span aria-hidden="true" className="text-slate-600">·</span>
                                <span className="font-mono-num text-slate-300">
                                  {isAr
                                    ? `مكتملة ${doneGrp}/${populatedGrp.length} · جارية ${liveGrp} · قائمة ${upcomingGrp}`
                                    : `Done ${doneGrp}/${populatedGrp.length} · Live ${liveGrp} · Upcoming ${upcomingGrp}`}
                                </span>
                              </div>
                              {groupCompleted && selectedStandingsRows.length >= 2 && (
                                <div className="text-emerald-300 font-semibold">
                                  {isAr
                                    ? `انتهت المجموعة وتأهل: 1) ${
                                        selectedStandingsRows[0].participant.teamName ||
                                        selectedStandingsRows[0].participant.name
                                      } · 2) ${
                                        selectedStandingsRows[1].participant.teamName ||
                                        selectedStandingsRows[1].participant.name
                                      }`
                                    : `Group finished — Qualified: 1) ${
                                        selectedStandingsRows[0].participant.teamName ||
                                        selectedStandingsRows[0].participant.name
                                      } · 2) ${
                                        selectedStandingsRows[1].participant.teamName ||
                                        selectedStandingsRows[1].participant.name
                                      }`}
                                </div>
                              )}
                            </div>

                            <span
                              className={`font-bold shrink-0 ${
                                groupCompleted
                                  ? 'text-emerald-300'
                                  : liveGrp > 0
                                  ? 'text-[#22D3EE]'
                                  : 'text-slate-300'
                              }`}
                            >
                              {groupCompleted
                                ? isAr
                                  ? 'انتهت مباريات المجموعة ✓'
                                  : 'Group Finished ✓'
                                : liveGrp > 0
                                ? isAr
                                  ? 'جاري اللعب الآن'
                                  : 'Matches Live Now'
                                : isAr
                                ? 'مجدولة / قائمة'
                                : 'Scheduled / Upcoming'}
                            </span>
                          </div>

                          {selectedGroupMatches.length === 0 ? (
                            <div className="bg-[#070811] border border-white/[0.06] rounded-xl p-5 text-center text-xs text-slate-400">
                              {isAr
                                ? 'لم يتم إنشاء ماتشات لهذه المجموعة بعد.'
                                : 'No matches created for this group yet.'}
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                              {selectedGroupMatches.map(renderHorizontalMatchCard)}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                // Knockout Round Matches List (Round of 16 stacked vertically one below another)
                const filteredKnockoutMatches = currentRound.matches.filter(
                  (match) => legFilter === 'all' || match.leg === legFilter
                );
                const isRoundOf16 = currentRound.nameAr === 'دور الـ 16';

                return (
                  <div className="space-y-3">
                    <div
                      className={
                        isRoundOf16
                          ? 'flex flex-col gap-3'
                          : 'grid grid-cols-1 md:grid-cols-2 gap-3.5'
                      }
                    >
                      {filteredKnockoutMatches.map(renderHorizontalMatchCard)}
                    </div>
                  </div>
                );
              })()}

              {/* Symmetrical Champions-League Style Knockout Bracket Tree (Arena Pro Palette + 3rd Place) */}
              {(() => {
                const rounds = tournament.rounds || [];
                if (rounds.length === 0) return null;

                const treeStartIdx = rounds.length > 1 ? 1 : 0;
                const rawTreeRounds = rounds.slice(treeStartIdx);
                if (rawTreeRounds.length === 0) return null;

                const thirdPlaceRound =
                  rawTreeRounds.find(
                    (r) => r.matches.length > 0 && r.matches.every((m) => m.isThirdPlace)
                  ) || null;
                const mainTreeRounds = rawTreeRounds.filter(
                  (r) => !(r.matches.length > 0 && r.matches.every((m) => m.isThirdPlace))
                );
                if (mainTreeRounds.length === 0) return null;

                const mainRoundsWithTies = mainTreeRounds.map((r) => ({
                  round: r,
                  ties: buildRoundTies(r.matches),
                }));
                const thirdPlaceTies = thirdPlaceRound
                  ? buildRoundTies(thirdPlaceRound.matches)
                  : [];
                const thirdPlaceTie = thirdPlaceTies[0] || null;

                const finalRoundEntry = mainRoundsWithTies[mainRoundsWithTies.length - 1];
                const prelimRounds = mainRoundsWithTies.slice(0, -1);
                const finalTie = finalRoundEntry?.ties[0] || null;
                const finalWinner = finalTie?.winner || null;
                const finalLoser =
                  finalTie?.allCompleted && finalTie.winner && finalTie.teamA && finalTie.teamB
                    ? finalTie.winner.id === finalTie.teamA.id
                      ? finalTie.teamB
                      : finalTie.teamA
                    : null;
                const thirdPlaceWinner = thirdPlaceTie?.winner || null;
                const championDisplay =
                  tournament.winnerName || finalWinner?.teamName || finalWinner?.name || null;

                const firstPrelimCount = prelimRounds[0]?.ties.length || 2;
                const halfBaseCount = Math.max(1, Math.ceil(firstPrelimCount / 2));
                const UNIT_HEIGHT =
                  halfBaseCount <= 1 ? 340 : halfBaseCount <= 2 ? 236 : 168;
                const totalWingHeight = halfBaseCount * UNIT_HEIGHT;

                const renderSymmetricalTieNode = (
                  tie: BracketTieSummary,
                  slotHeight: number
                ) => {
                  const aWon = Boolean(tie.winner && tie.winner.id === tie.teamA?.id);
                  const bWon = Boolean(tie.winner && tie.winner.id === tie.teamB?.id);
                  const aLost = Boolean(tie.allCompleted && tie.winner && bWon && tie.teamA);
                  const bLost = Boolean(tie.allCompleted && tie.winner && aWon && tie.teamB);
                  const firstMatch = tie.matches[0];
                  const showLegScores = tie.matches.length > 1;

                  return (
                    <div
                      key={tie.tieKey}
                      className="relative flex items-center"
                      style={{ height: `${slotHeight}px` }}
                    >
                      <motion.div
                        initial={false}
                        animate={
                          tie.allCompleted && tie.winner && !prefersReduced
                            ? { scale: [0.985, 1] }
                            : { scale: 1 }
                        }
                        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                        className={`w-[156px] sm:w-[196px] rounded-xl border p-2 sm:p-2.5 text-xs space-y-1.5 backdrop-blur-md transition-colors ${
                          tie.allCompleted && tie.winner
                            ? 'bg-[#070811]/95 border-amber-400/55 shadow-[0_0_18px_-6px_rgba(251,191,36,0.3)]'
                            : tie.hasLive
                            ? 'bg-[#070811]/95 border-emerald-500/55'
                            : 'bg-[#070811]/90 border-amber-400/20 hover:border-amber-400/45'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono-num">
                          <span>
                            #{firstMatch?.matchNumber || 1}
                            {tie.matches[1] ? `-#${tie.matches[1].matchNumber}` : ''}
                          </span>
                          <span className="text-slate-300 font-semibold">
                            {tie.matches.length > 1
                              ? isAr
                                ? 'ذهاب وإياب'
                                : '2 Legs'
                              : isAr
                              ? 'مباراة واحدة'
                              : 'Single Match'}
                          </span>
                        </div>

                        {/* Two stacked team rows: winners Gold, losers dimmed/closed */}
                        <div className="space-y-1">
                          <div
                            className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 border transition-opacity ${
                              aWon
                                ? 'arena-winner-gold-slot'
                                : aLost
                                ? 'bg-[#05060B]/90 border-white/[0.04] opacity-40 saturate-50'
                                : 'bg-[#0E1222]/90 border-white/[0.06]'
                            }`}
                          >
                            {tie.teamA ? (
                              <button
                                type="button"
                                onClick={() => setSelectedTeamParticipant(tie.teamA)}
                                className={`truncate text-start text-[11px] font-bold hover:text-amber-200 ${
                                  aWon
                                    ? 'arena-winner-gold-text font-extrabold'
                                    : aLost
                                    ? 'text-slate-500 font-semibold'
                                    : 'text-white'
                                }`}
                                title={tie.teamA.teamName || tie.teamA.name}
                              >
                                {tie.teamA.teamName || tie.teamA.name}
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-500 truncate">
                                {isAr ? 'بانتظار المتأهل' : 'TBD'}
                              </span>
                            )}
                            <span
                              className={`font-mono-num text-[11px] font-extrabold shrink-0 ${
                                aWon
                                  ? 'arena-winner-gold-score'
                                  : aLost
                                  ? 'text-slate-600'
                                  : 'text-slate-400'
                              }`}
                            >
                              {tie.goalsA !== null ? tie.goalsA : '—'}
                            </span>
                          </div>

                          <div
                            className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 border transition-opacity ${
                              bWon
                                ? 'arena-winner-gold-slot'
                                : bLost
                                ? 'bg-[#05060B]/90 border-white/[0.04] opacity-40 saturate-50'
                                : 'bg-[#0E1222]/90 border-white/[0.06]'
                            }`}
                          >
                            {tie.teamB ? (
                              <button
                                type="button"
                                onClick={() => setSelectedTeamParticipant(tie.teamB)}
                                className={`truncate text-start text-[11px] font-bold hover:text-amber-200 ${
                                  bWon
                                    ? 'arena-winner-gold-text font-extrabold'
                                    : bLost
                                    ? 'text-slate-500 font-semibold'
                                    : 'text-white'
                                }`}
                                title={tie.teamB.teamName || tie.teamB.name}
                              >
                                {tie.teamB.teamName || tie.teamB.name}
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-500 truncate">
                                {isAr ? 'بانتظار المتأهل' : 'TBD'}
                              </span>
                            )}
                            <span
                              className={`font-mono-num text-[11px] font-extrabold shrink-0 ${
                                bWon
                                  ? 'arena-winner-gold-score'
                                  : bLost
                                  ? 'text-slate-600'
                                  : 'text-slate-400'
                              }`}
                            >
                              {tie.goalsB !== null ? tie.goalsB : '—'}
                            </span>
                          </div>
                        </div>

                        {showLegScores && (
                          <div className="text-[10px] text-slate-400 font-mono-num flex items-center justify-between pt-1 border-t border-white/[0.08]">
                            <span>
                              {isAr ? 'ذهاب:' : 'L1:'}{' '}
                              {tie.leg1Scores?.a ?? '—'}-{tie.leg1Scores?.b ?? '—'}
                            </span>
                            <span>
                              {isAr ? 'إياب:' : 'L2:'}{' '}
                              {tie.leg2Scores?.a ?? '—'}-{tie.leg2Scores?.b ?? '—'}
                            </span>
                          </div>
                        )}

                        {(tie.decidedByPenalties || tie.isTiedAggregate) && (
                          <div className="pt-1 border-t border-white/[0.06] flex items-center justify-center">
                            <span className="text-[10px] font-mono-num font-extrabold px-2 py-0.5 rounded bg-slate-200/15 border border-slate-300/40 text-slate-100">
                              {tie.decidedByPenalties
                                ? tie.penaltiesA !== null && tie.penaltiesB !== null
                                  ? isAr
                                    ? `بنلتي: ${tie.penaltiesA} - ${tie.penaltiesB}`
                                    : `PEN: ${tie.penaltiesA} - ${tie.penaltiesB}`
                                  : isAr
                                  ? 'حُسم بركلات الترجيح (بنلتي)'
                                  : 'Decided on Penalties'
                                : isAr
                                ? 'تعادل المجموع · يحتاج بنلتي'
                                : 'Tied · Needs Penalties'}
                            </span>
                          </div>
                        )}

                        {(() => {
                          const leg1Sched = tie.matches[0]?.scheduledAt || 'لم يتحدد';
                          const leg2Sched = tie.matches[1]?.scheduledAt;
                          const hasAnySched =
                            leg1Sched !== 'لم يتحدد' ||
                            Boolean(leg2Sched && leg2Sched !== 'لم يتحدد');
                          return (
                            <div
                              className={`text-[9.5px] pt-1 border-t border-white/[0.06] flex items-center justify-center gap-1 truncate ${
                                hasAnySched ? 'text-emerald-300 font-semibold' : 'text-slate-500'
                              }`}
                              title={
                                tie.matches.length > 1 && leg2Sched && leg2Sched !== leg1Sched
                                  ? `${translateSchedule(leg1Sched, lang)} / ${translateSchedule(leg2Sched, lang)}`
                                  : translateSchedule(leg1Sched, lang)
                              }
                            >
                              <Calendar className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate">
                                {tie.matches.length > 1 && leg2Sched && leg2Sched !== leg1Sched
                                  ? `${translateSchedule(leg1Sched, lang)} · ${translateSchedule(leg2Sched, lang)}`
                                  : translateSchedule(leg1Sched, lang)}
                              </span>
                            </div>
                          );
                        })()}
                      </motion.div>
                    </div>
                  );
                };

                return (
                  <div className="relative rounded-2xl border border-white/[0.08] bg-[#0E1222] p-4 sm:p-6 space-y-4 overflow-hidden shadow-[0_24px_60px_-24px_rgba(7,8,17,0.9)]">
                    {/* Arena Pro Ambient Crest Halo Backdrop */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-60"
                    >
                      <div className="w-[34rem] h-[34rem] rounded-full border border-white/[0.05] flex items-center justify-center bg-[radial-gradient(circle,rgba(124,58,237,0.14)_0%,rgba(240,46,151,0.08)_40%,transparent_72%)]">
                        <div className="w-[23rem] h-[23rem] rounded-full border border-[#D4FF00]/10 bg-[radial-gradient(circle,rgba(212,255,0,0.07)_0%,rgba(34,211,238,0.06)_45%,transparent_72%)]" />
                      </div>
                    </div>

                    <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                          <Trophy className="w-4 h-4 text-[#D4FF00]" />
                          <span>
                            {isAr
                              ? `شجرة الأدوار الإقصائية (${translateRoundName(
                                  mainRoundsWithTies[0]?.round.nameAr || '',
                                  lang
                                )} ← النهائي)`
                              : `Knockout Elimination Tree (${translateRoundName(
                                  mainRoundsWithTies[0]?.round.nameAr || '',
                                  lang
                                )} → Final)`}
                          </span>
                        </h3>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {isAr
                            ? 'الأدوار الإقصائية (الماتش الأول ذهاب والثاني إياب — الفائز بالمجموع الأكبر يتأهل)، بينما المركز الثالث والرابع والنهائي من مباراة واحدة في المنتصف.'
                            : 'Two-legged knockouts (1st Leg + 2nd Leg, higher aggregate advances), with the single-match Final and 3rd Place match in the center.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-[#22D3EE] font-semibold">
                          {isAr
                            ? 'اسحب يميناً أو شمالاً لاستعراض باقي الشجرة بالكامل'
                            : 'Swipe left or right to view the entire symmetrical bracket'}
                        </span>
                        <button
                          type="button"
                          onClick={enterTvFullscreen}
                          className="min-h-[36px] px-3.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/50 text-[11px] sm:text-xs font-extrabold text-amber-300 inline-flex items-center gap-1.5 shadow-[0_0_20px_-6px_rgba(251,191,36,0.5)] transition-all active:scale-[0.98]"
                          title={
                            isAr
                              ? 'فتح الشجرة بملء الشاشة للعرض على التلفزيون'
                              : 'Open bracket in full screen for TV display'
                          }
                        >
                          <Tv className="w-3.5 h-3.5" />
                          <span>{isAr ? 'ملء الشاشة · TV' : 'Full Screen · TV'}</span>
                          <Maximize2 className="w-3 h-3 opacity-85" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMobileShowFullTree((prev) => !prev)}
                          className="md:hidden min-h-[36px] px-3 rounded-xl bg-[#070811] border border-[#22D3EE]/40 text-[11px] font-bold text-[#22D3EE]"
                        >
                          {mobileShowFullTree
                            ? isAr
                              ? 'عرض أدوار الموبايل'
                              : 'Mobile Round View'
                            : isAr
                            ? 'عرض الشجرة الكاملة'
                            : 'Full Symmetrical Tree'}
                        </button>
                      </div>
                    </div>

                    {mobileShowFullTree && (
                      <div className="relative md:hidden flex items-center justify-between gap-1.5 bg-[#070811]/85 border border-white/[0.08] rounded-xl p-1.5">
                        <button
                          type="button"
                          onClick={() => scrollTreeToSection('left')}
                          className="flex-1 min-h-[34px] px-2 rounded-lg text-[11px] font-bold text-slate-200 border border-slate-300/20 hover:bg-white/[0.06] active:scale-[0.98] transition-all"
                        >
                          {isAr ? '← الجناح الأيسر' : '← Left Wing'}
                        </button>
                        <button
                          type="button"
                          onClick={() => scrollTreeToSection('center')}
                          className="flex-1 min-h-[34px] px-2 rounded-lg bg-amber-400/15 border border-amber-400/50 text-[11px] font-extrabold text-amber-300 active:scale-[0.98] transition-all"
                        >
                          {isAr ? '🏆 النهائي' : '🏆 Center'}
                        </button>
                        <button
                          type="button"
                          onClick={() => scrollTreeToSection('right')}
                          className="flex-1 min-h-[34px] px-2 rounded-lg text-[11px] font-bold text-slate-200 border border-slate-300/20 hover:bg-white/[0.06] active:scale-[0.98] transition-all"
                        >
                          {isAr ? 'الجناح الأيمن →' : 'Right Wing →'}
                        </button>
                      </div>
                    )}

                    {/* Mobile Knockout Round Stepper */}
                    {!mobileShowFullTree && (
                      <div className="relative md:hidden space-y-3">
                        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 bracket-scroll">
                          {rawTreeRounds.map((tr, rIdx) => {
                            const active =
                              Math.min(mobileTreeRoundIdx, rawTreeRounds.length - 1) === rIdx;
                            const isFinalTab =
                              tr.roundIndex === finalRoundEntry?.round.roundIndex &&
                              !tr.matches.every((m) => m.isThirdPlace);
                            return (
                              <button
                                key={tr.roundIndex}
                                type="button"
                                onClick={() => setMobileTreeRoundIdx(rIdx)}
                                className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                                  active
                                    ? isFinalTab
                                      ? 'bg-amber-400 border-amber-400 text-[#070811]'
                                      : 'bg-slate-200 border-slate-200 text-[#070811]'
                                    : isFinalTab
                                    ? 'bg-[#070811]/85 border-amber-400/45 text-amber-300'
                                    : 'bg-[#070811]/85 border-slate-300/25 text-slate-200'
                                }`}
                              >
                                {translateRoundName(tr.nameAr, lang)} ({tr.matches.length})
                              </button>
                            );
                          })}
                        </div>

                        {(() => {
                          const selectedKRound =
                            rawTreeRounds[Math.min(mobileTreeRoundIdx, rawTreeRounds.length - 1)];
                          if (!selectedKRound) return null;
                          const mobileTies = buildRoundTies(selectedKRound.matches);
                          return (
                            <div className="space-y-2.5">
                              {mobileTies.map((tie) => {
                                const aWon = Boolean(tie.winner && tie.winner.id === tie.teamA?.id);
                                const bWon = Boolean(tie.winner && tie.winner.id === tie.teamB?.id);
                                const isFinalTieMobile =
                                  selectedKRound.roundIndex === finalRoundEntry?.round.roundIndex &&
                                  !tie.isThirdPlace;
                                const isThirdPlaceMobile = tie.isThirdPlace;
                                const mobileWinnerTone: 'gold' | 'silver' | 'bronze' =
                                  isThirdPlaceMobile ? 'bronze' : 'gold';
                                const aIsRunnerUp = Boolean(
                                  isFinalTieMobile && tie.allCompleted && tie.winner && bWon
                                );
                                const bIsRunnerUp = Boolean(
                                  isFinalTieMobile && tie.allCompleted && tie.winner && aWon
                                );
                                const aLostMobile = Boolean(
                                  !isFinalTieMobile && tie.allCompleted && tie.winner && bWon && tie.teamA
                                );
                                const bLostMobile = Boolean(
                                  !isFinalTieMobile && tie.allCompleted && tie.winner && aWon && tie.teamB
                                );
                                const mobileWinnerClass = isThirdPlaceMobile
                                  ? 'arena-winner-bronze-text font-extrabold'
                                  : 'arena-winner-gold-text font-extrabold';

                                return (
                                  <div
                                    key={tie.tieKey}
                                    className={`rounded-xl border p-3.5 text-xs space-y-2.5 ${
                                      isFinalTieMobile
                                        ? 'bg-[#070811]/95 border-amber-400/70'
                                        : tie.allCompleted && tie.winner
                                        ? 'bg-[#070811]/90 border-amber-400/55'
                                        : tie.hasLive
                                        ? 'bg-[#070811]/90 border-emerald-400/50'
                                        : 'bg-[#070811]/80 border-amber-400/20'
                                    }`}
                                  >
                                    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                                      {tie.teamA ? (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedTeamParticipant(tie.teamA)}
                                          className={`truncate text-start hover:text-[#22D3EE] font-bold transition-opacity ${
                                            aWon
                                              ? mobileWinnerClass
                                              : aIsRunnerUp
                                              ? 'arena-winner-silver-text font-extrabold'
                                              : aLostMobile
                                              ? 'text-slate-500 opacity-45 saturate-50'
                                              : 'text-white'
                                          }`}
                                        >
                                          {tie.teamA.teamName || tie.teamA.name}
                                        </button>
                                      ) : (
                                        <span className="text-slate-400">
                                          {isAr ? 'بانتظار المتأهل' : 'TBD'}
                                        </span>
                                      )}

                                      <div className="font-mono-num text-center shrink-0">
                                        {tie.goalsA !== null && tie.goalsB !== null ? (
                                          <BroadcastScorePair
                                            scoreA={tie.goalsA}
                                            scoreB={tie.goalsB}
                                            winnerSide={aWon ? 'A' : bWon ? 'B' : null}
                                            winnerTone={mobileWinnerTone}
                                            runnerUpSilver={Boolean(
                                              isFinalTieMobile && tie.allCompleted && tie.winner
                                            )}
                                          />
                                        ) : (
                                          <span
                                            className={`font-extrabold ${
                                              isFinalTieMobile ? 'text-amber-300' : 'text-slate-200'
                                            }`}
                                          >
                                            {isAr ? 'قدام' : 'VS'}
                                          </span>
                                        )}
                                      </div>

                                      {tie.teamB ? (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedTeamParticipant(tie.teamB)}
                                          className={`truncate text-end hover:text-[#22D3EE] font-bold transition-opacity ${
                                            bWon
                                              ? mobileWinnerClass
                                              : bIsRunnerUp
                                              ? 'arena-winner-silver-text font-extrabold'
                                              : bLostMobile
                                              ? 'text-slate-500 opacity-45 saturate-50'
                                              : 'text-white'
                                          }`}
                                        >
                                          {tie.teamB.teamName || tie.teamB.name}
                                        </button>
                                      ) : (
                                        <span className="text-slate-400 text-end">
                                          {isAr ? 'بانتظار المتأهل' : 'TBD'}
                                        </span>
                                      )}
                                    </div>

                                    <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300 font-mono-num">
                                      <span>
                                        {tie.matches.length <= 1
                                          ? isAr
                                            ? 'مباراة واحدة (بدون ذهاب وإياب)'
                                            : 'Single Match'
                                          : isAr
                                          ? `ذهاب (${tie.leg1Scores?.a ?? '—'}-${tie.leg1Scores?.b ?? '—'}) · إياب (${tie.leg2Scores?.a ?? '—'}-${tie.leg2Scores?.b ?? '—'})`
                                          : `L1 (${tie.leg1Scores?.a ?? '-'}-${tie.leg1Scores?.b ?? '-'}) · L2 (${tie.leg2Scores?.a ?? '-'}-${tie.leg2Scores?.b ?? '-'})`}
                                      </span>
                                      <div className="flex items-center gap-1.5">
                                        {(tie.decidedByPenalties || tie.isTiedAggregate) && (
                                          <span
                                            className={`px-2 py-0.5 rounded border font-bold text-[10px] ${
                                              isFinalTieMobile
                                                ? 'bg-amber-400/20 border-amber-400/45 text-amber-300'
                                                : 'bg-slate-200/15 border-slate-300/40 text-slate-100'
                                            }`}
                                          >
                                            {tie.decidedByPenalties
                                              ? tie.penaltiesA !== null && tie.penaltiesB !== null
                                                ? isAr
                                                  ? `بنلتي ${tie.penaltiesA}-${tie.penaltiesB}`
                                                  : `PEN ${tie.penaltiesA}-${tie.penaltiesB}`
                                                : isAr
                                                ? 'بنلتي'
                                                : 'PEN'
                                              : isAr
                                              ? 'تعادل · بنلتي'
                                              : 'Tied · Pens'}
                                          </span>
                                        )}
                                          <span className={isFinalTieMobile ? 'text-amber-300 font-bold' : 'text-slate-300'}>
                                            {tie.matches.length > 1
                                              ? isAr
                                                ? 'ذهاب وإياب'
                                                : '2 Legs'
                                              : tie.isThirdPlace
                                              ? isAr
                                                ? 'المركز الثالث'
                                                : '3rd Place'
                                              : isAr
                                              ? 'النهائي'
                                              : 'Final'}
                                          </span>
                                        </div>
                                      </div>

                                      {(() => {
                                        const leg1Sched = tie.matches[0]?.scheduledAt || 'لم يتحدد';
                                        const leg2Sched = tie.matches[1]?.scheduledAt;
                                        const hasAnySched =
                                          leg1Sched !== 'لم يتحدد' ||
                                          Boolean(leg2Sched && leg2Sched !== 'لم يتحدد');
                                        return (
                                          <div
                                            className={`text-[10px] pt-1.5 border-t border-white/[0.06] flex items-center justify-between gap-2 ${
                                              hasAnySched ? 'text-emerald-300 font-semibold' : 'text-slate-400'
                                            }`}
                                          >
                                            <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                              <Calendar className="w-3 h-3 shrink-0" />
                                              <span className="truncate">
                                                {tie.matches.length > 1 &&
                                                leg2Sched &&
                                                leg2Sched !== leg1Sched
                                                  ? `${isAr ? 'ذهاب:' : 'L1:'} ${translateSchedule(leg1Sched, lang)} · ${isAr ? 'إياب:' : 'L2:'} ${translateSchedule(leg2Sched, lang)}`
                                                  : translateSchedule(leg1Sched, lang)}
                                              </span>
                                            </span>
                                          </div>
                                        );
                                      })()}
                                    </div>
                                  );
                              })}

                              <div className="flex justify-center pt-1">
                                <ChampionPedestalCard
                                  championName={championDisplay}
                                  isAr={isAr}
                                  onInspectChampion={
                                    finalWinner
                                      ? () => setSelectedTeamParticipant(finalWinner)
                                      : undefined
                                  }
                                />
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* Symmetrical Split-Bracket Tree (Gold Wings -> Gold Final <- Gold Wings) */}
                    {(() => {
                      const activeTvScale = tvAutoFit ? tvAutoScale : tvManualScale;
                      const symmetricalTreeContent = (
                        <>
                        {/* LEFT WING: Preliminary rounds in metallic Silver converging Left -> Right toward Center Gold Final */}
                        {prelimRounds.map(({ round: r, ties }, cIdx) => {
                          const leftTies = ties.slice(0, Math.ceil(ties.length / 2));
                          const slotHeight = UNIT_HEIGHT * 2 ** cIdx;
                          const hasNextPrelim = cIdx < prelimRounds.length - 1;
                          return (
                            <Fragment key={`left-${r.roundIndex}`}>
                              <div className="flex flex-col shrink-0">
                                <div className="text-[11px] sm:text-xs font-extrabold text-slate-200 pb-2 mb-3 border-b border-slate-300/20 px-1 flex items-center justify-between gap-1.5 w-[156px] sm:w-[196px]">
                                  <span>{translateRoundName(r.nameAr, lang)}</span>
                                  <span className="font-mono-num text-[10px] text-slate-400">
                                    {isAr ? 'ذهاب وإياب' : '2 Legs'}
                                  </span>
                                </div>
                                <div
                                  className="flex flex-col justify-around"
                                  style={{ height: `${totalWingHeight}px` }}
                                >
                                  {leftTies.map((tie) => renderSymmetricalTieNode(tie, slotHeight))}
                                </div>
                              </div>

                              {hasNextPrelim && (
                                <BracketPairConnectors
                                  matches={leftTies.map((t) => t.syntheticMatch)}
                                  slotHeight={slotHeight}
                                  totalTreeHeight={totalWingHeight}
                                  isRtl={false}
                                />
                              )}
                            </Fragment>
                          );
                        })}

                        {prelimRounds.length > 0 && (
                          <div className="self-end">
                            <BracketChampionBeam
                              isCrowned={Boolean(finalTie?.teamA)}
                              isRtl={false}
                              height={totalWingHeight}
                              endYRatio={championDisplay ? 0.37 : 0.47}
                              className="-mr-2 relative z-10"
                            />
                          </div>
                        )}

                        {/* CENTER FOCAL COLUMN: Gold Trophy + Gold FINAL (1st Gold / 2nd Silver) + Silver/Bronze 3rd Place */}
                        <div className="flex flex-col shrink-0 w-[216px] sm:w-[258px]">
                          <div className="text-xs font-extrabold text-amber-300 pb-2 mb-3 border-b border-amber-400/35 px-2 text-center">
                            {isAr ? 'النهائي والمركز الثالث' : 'FINAL & 3RD PLACE'}
                          </div>

                          <div
                            className="relative flex flex-col items-center justify-center gap-3 px-2"
                            style={{ minHeight: `${totalWingHeight}px` }}
                          >
                            {/* Big-Eared Championship Trophy Silhouette in Metallic Gold */}
                            <div
                              aria-hidden="true"
                              className="pointer-events-none flex flex-col items-center justify-center opacity-95 -mb-2"
                            >
                              <svg
                                width="124"
                                height="114"
                                viewBox="0 0 136 126"
                                fill="none"
                                className="drop-shadow-[0_0_24px_rgba(251,191,36,0.42)]"
                              >
                                <defs>
                                  <linearGradient id="arenaTrophyMetal" x1="0" y1="0" x2="136" y2="126" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stopColor="#FDE68A" />
                                    <stop offset="50%" stopColor="#FBBF24" />
                                    <stop offset="100%" stopColor="#D97706" />
                                  </linearGradient>
                                </defs>
                                {/* Left Handle */}
                                <path
                                  d="M36 22 C12 18, 10 56, 36 62"
                                  stroke="url(#arenaTrophyMetal)"
                                  strokeWidth="6"
                                  strokeLinecap="round"
                                />
                                {/* Right Handle */}
                                <path
                                  d="M100 22 C124 18, 126 56, 100 62"
                                  stroke="url(#arenaTrophyMetal)"
                                  strokeWidth="6"
                                  strokeLinecap="round"
                                />
                                {/* Main Cup */}
                                <path
                                  d="M34 16 L102 16 L92 70 C89 84, 78 92, 68 92 C58 92, 47 84, 44 70 Z"
                                  fill="url(#arenaTrophyMetal)"
                                  fillOpacity="0.2"
                                  stroke="url(#arenaTrophyMetal)"
                                  strokeWidth="3"
                                />
                                {/* Stem & Base */}
                                <rect x="61" y="92" width="14" height="18" rx="3" fill="url(#arenaTrophyMetal)" fillOpacity="0.65" />
                                <rect x="44" y="110" width="48" height="10" rx="5" fill="#FBBF24" fillOpacity="0.92" />
                              </svg>
                            </div>

                            {/* Center FINAL Match Node (Gold Theme · 1st Gold, 2nd Silver) */}
                            {finalTie && (() => {
                              const finalAWon = Boolean(
                                finalTie.winner && finalTie.winner.id === finalTie.teamA?.id
                              );
                              const finalBWon = Boolean(
                                finalTie.winner && finalTie.winner.id === finalTie.teamB?.id
                              );
                              const finalAIsSilver = Boolean(
                                finalTie.allCompleted && finalTie.winner && finalBWon && finalTie.teamA
                              );
                              const finalBIsSilver = Boolean(
                                finalTie.allCompleted && finalTie.winner && finalAWon && finalTie.teamB
                              );
                              return (
                                <div
                                  className={`w-full rounded-2xl border p-3.5 text-xs space-y-2.5 backdrop-blur-md shadow-2xl ${
                                    finalTie.allCompleted && finalTie.winner
                                      ? 'bg-[#070811]/95 border-amber-400/85 shadow-[0_0_32px_-6px_rgba(251,191,36,0.58)]'
                                      : 'bg-[#070811]/95 border-amber-400/55 shadow-[0_0_24px_-10px_rgba(251,191,36,0.32)]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[10px] font-bold">
                                    <span className="text-amber-300 flex items-center gap-1">
                                      <Crown className="w-3 h-3 shrink-0" />
                                      <span>{isAr ? 'النهائي الرسمي' : 'OFFICIAL FINAL'}</span>
                                    </span>
                                    <span className="text-amber-200/80">
                                      {isAr ? 'مباراة واحدة' : 'Single Match'}
                                    </span>
                                  </div>

                                  <div className="space-y-1.5">
                                    <div
                                      className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 border ${
                                        finalAWon
                                          ? 'arena-winner-gold-slot'
                                          : finalAIsSilver
                                          ? 'arena-winner-silver-slot'
                                          : 'bg-[#0E1222]/90 border-white/[0.08]'
                                      }`}
                                    >
                                      {finalTie.teamA ? (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedTeamParticipant(finalTie.teamA)}
                                          className={`flex items-center gap-1.5 min-w-0 text-start text-xs font-extrabold hover:text-[#22D3EE] ${
                                            finalAWon
                                              ? 'arena-winner-gold-text'
                                              : finalAIsSilver
                                              ? 'arena-winner-silver-text'
                                              : 'text-white'
                                          }`}
                                          title={finalTie.teamA.teamName || finalTie.teamA.name}
                                        >
                                          <span className="truncate">
                                            {finalTie.teamA.teamName || finalTie.teamA.name}
                                          </span>
                                          {finalAWon && (
                                            <span className="text-[9px] font-black px-1 py-0.5 rounded arena-winner-gold-badge shrink-0">
                                              {isAr ? 'أول' : '1st'}
                                            </span>
                                          )}
                                          {finalAIsSilver && (
                                            <span className="text-[9px] font-black px-1 py-0.5 rounded arena-winner-silver-badge shrink-0">
                                              {isAr ? 'ثاني' : '2nd'}
                                            </span>
                                          )}
                                        </button>
                                      ) : (
                                        <span className="text-xs text-slate-400 truncate">
                                          {isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier'}
                                        </span>
                                      )}
                                      <span
                                        className={`font-mono-num text-sm font-black shrink-0 ${
                                          finalAWon
                                            ? 'arena-winner-gold-score'
                                            : finalAIsSilver
                                            ? 'arena-winner-silver-score'
                                            : 'text-amber-200/75'
                                        }`}
                                      >
                                        {finalTie.goalsA !== null ? finalTie.goalsA : '—'}
                                      </span>
                                    </div>

                                    <div
                                      className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 border ${
                                        finalBWon
                                          ? 'arena-winner-gold-slot'
                                          : finalBIsSilver
                                          ? 'arena-winner-silver-slot'
                                          : 'bg-[#0E1222]/90 border-white/[0.08]'
                                      }`}
                                    >
                                      {finalTie.teamB ? (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedTeamParticipant(finalTie.teamB)}
                                          className={`flex items-center gap-1.5 min-w-0 text-start text-xs font-extrabold hover:text-[#22D3EE] ${
                                            finalBWon
                                              ? 'arena-winner-gold-text'
                                              : finalBIsSilver
                                              ? 'arena-winner-silver-text'
                                              : 'text-white'
                                          }`}
                                          title={finalTie.teamB.teamName || finalTie.teamB.name}
                                        >
                                          <span className="truncate">
                                            {finalTie.teamB.teamName || finalTie.teamB.name}
                                          </span>
                                          {finalBWon && (
                                            <span className="text-[9px] font-black px-1 py-0.5 rounded arena-winner-gold-badge shrink-0">
                                              {isAr ? 'أول' : '1st'}
                                            </span>
                                          )}
                                          {finalBIsSilver && (
                                            <span className="text-[9px] font-black px-1 py-0.5 rounded arena-winner-silver-badge shrink-0">
                                              {isAr ? 'ثاني' : '2nd'}
                                            </span>
                                          )}
                                        </button>
                                      ) : (
                                        <span className="text-xs text-slate-400 truncate">
                                          {isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier'}
                                        </span>
                                      )}
                                      <span
                                        className={`font-mono-num text-sm font-black shrink-0 ${
                                          finalBWon
                                            ? 'arena-winner-gold-score'
                                            : finalBIsSilver
                                            ? 'arena-winner-silver-score'
                                            : 'text-amber-200/75'
                                        }`}
                                      >
                                        {finalTie.goalsB !== null ? finalTie.goalsB : '—'}
                                      </span>
                                    </div>
                                  </div>

                                  {(finalTie.decidedByPenalties || finalTie.isTiedAggregate) && (
                                    <div className="flex items-center justify-center">
                                      <span className="text-[10px] font-mono-num font-extrabold px-2.5 py-0.5 rounded bg-amber-400/20 border border-amber-400/50 text-amber-300">
                                        {finalTie.decidedByPenalties
                                          ? finalTie.penaltiesA !== null && finalTie.penaltiesB !== null
                                            ? isAr
                                              ? `بنلتي: ${finalTie.penaltiesA} - ${finalTie.penaltiesB}`
                                              : `PEN: ${finalTie.penaltiesA} - ${finalTie.penaltiesB}`
                                            : isAr
                                            ? 'حُسم بركلات الترجيح (بنلتي)'
                                            : 'Decided on Penalties'
                                          : isAr
                                          ? 'تعادل · يحتاج بنلتي لحسم البطل'
                                          : 'Tied · Needs Penalties'}
                                      </span>
                                    </div>
                                  )}

                                  <div className="text-[10px] text-slate-400 text-center pt-1 border-t border-white/[0.08]">
                                    {translateSchedule(
                                      finalTie.matches[0]?.scheduledAt || 'لم يتحدد',
                                      lang
                                    )}
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Champion Spotlight Under Final */}
                            {championDisplay && (
                              <ChampionPedestalCard
                                championName={championDisplay}
                                isAr={isAr}
                                onInspectChampion={
                                  finalWinner
                                    ? () => setSelectedTeamParticipant(finalWinner)
                                    : undefined
                                }
                              />
                            )}

                            {/* Center 3RD & 4TH PLACE Match Node (Silver Frame · 3rd Place Winner Bronze) */}
                            {thirdPlaceTie && (() => {
                              const tpAWon = Boolean(
                                thirdPlaceTie.winner &&
                                  thirdPlaceTie.winner.id === thirdPlaceTie.teamA?.id
                              );
                              const tpBWon = Boolean(
                                thirdPlaceTie.winner &&
                                  thirdPlaceTie.winner.id === thirdPlaceTie.teamB?.id
                              );
                              const tpALost = Boolean(
                                thirdPlaceTie.allCompleted &&
                                  thirdPlaceTie.winner &&
                                  tpBWon &&
                                  thirdPlaceTie.teamA
                              );
                              const tpBLost = Boolean(
                                thirdPlaceTie.allCompleted &&
                                  thirdPlaceTie.winner &&
                                  tpAWon &&
                                  thirdPlaceTie.teamB
                              );
                              return (
                                <div
                                  className={`w-full rounded-xl border p-3 text-xs space-y-2 backdrop-blur-md ${
                                    thirdPlaceTie.allCompleted && thirdPlaceTie.winner
                                      ? 'bg-[#070811]/95 border-slate-300/55 shadow-[0_0_20px_-8px_rgba(203,213,225,0.35)]'
                                      : 'bg-[#070811]/90 border-slate-300/30'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[10px] font-bold">
                                    <span className="text-slate-200">
                                      {isAr ? 'المركز الثالث والرابع' : '3RD & 4TH PLACE'}
                                    </span>
                                    <span className="text-slate-400 font-semibold">
                                      {isAr ? 'مباراة واحدة' : 'Single Match'}
                                    </span>
                                  </div>

                                  <div className="space-y-1">
                                    <div
                                      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 border transition-opacity ${
                                        tpAWon
                                          ? 'arena-winner-bronze-slot'
                                          : tpALost
                                          ? 'bg-[#05060B]/90 border-white/[0.04] opacity-40 saturate-50'
                                          : 'bg-[#0E1222]/90 border-white/[0.06]'
                                      }`}
                                    >
                                      {thirdPlaceTie.teamA ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSelectedTeamParticipant(thirdPlaceTie.teamA)
                                          }
                                          className={`flex items-center gap-1.5 min-w-0 text-start text-[11px] font-bold hover:text-slate-100 ${
                                            tpAWon
                                              ? 'arena-winner-bronze-text font-extrabold'
                                              : tpALost
                                              ? 'text-slate-500 font-semibold'
                                              : 'text-white'
                                          }`}
                                          title={
                                            thirdPlaceTie.teamA.teamName || thirdPlaceTie.teamA.name
                                          }
                                        >
                                          <span className="truncate">
                                            {thirdPlaceTie.teamA.teamName || thirdPlaceTie.teamA.name}
                                          </span>
                                          {tpAWon && (
                                            <span className="text-[9px] font-black px-1 py-0.5 rounded arena-winner-bronze-badge shrink-0">
                                              {isAr ? 'ثالث' : '3rd'}
                                            </span>
                                          )}
                                        </button>
                                      ) : (
                                        <span className="text-[11px] text-slate-400 truncate">
                                          {isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier'}
                                        </span>
                                      )}
                                      <span
                                        className={`font-mono-num text-xs font-extrabold shrink-0 ${
                                          tpAWon
                                            ? 'arena-winner-bronze-score'
                                            : tpALost
                                            ? 'text-slate-600'
                                            : 'text-slate-400'
                                        }`}
                                      >
                                        {thirdPlaceTie.goalsA !== null ? thirdPlaceTie.goalsA : '—'}
                                      </span>
                                    </div>

                                    <div
                                      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 border transition-opacity ${
                                        tpBWon
                                          ? 'arena-winner-bronze-slot'
                                          : tpBLost
                                          ? 'bg-[#05060B]/90 border-white/[0.04] opacity-40 saturate-50'
                                          : 'bg-[#0E1222]/90 border-white/[0.06]'
                                      }`}
                                    >
                                      {thirdPlaceTie.teamB ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSelectedTeamParticipant(thirdPlaceTie.teamB)
                                          }
                                          className={`flex items-center gap-1.5 min-w-0 text-start text-[11px] font-bold hover:text-slate-100 ${
                                            tpBWon
                                              ? 'arena-winner-bronze-text font-extrabold'
                                              : tpBLost
                                              ? 'text-slate-500 font-semibold'
                                              : 'text-white'
                                          }`}
                                          title={
                                            thirdPlaceTie.teamB.teamName || thirdPlaceTie.teamB.name
                                          }
                                        >
                                          <span className="truncate">
                                            {thirdPlaceTie.teamB.teamName || thirdPlaceTie.teamB.name}
                                          </span>
                                          {tpBWon && (
                                            <span className="text-[9px] font-black px-1 py-0.5 rounded arena-winner-bronze-badge shrink-0">
                                              {isAr ? 'ثالث' : '3rd'}
                                            </span>
                                          )}
                                        </button>
                                      ) : (
                                        <span className="text-[11px] text-slate-400 truncate">
                                          {isAr ? 'بانتظار المتأهل' : 'Awaiting Qualifier'}
                                        </span>
                                      )}
                                      <span
                                        className={`font-mono-num text-xs font-extrabold shrink-0 ${
                                          tpBWon
                                            ? 'arena-winner-bronze-score'
                                            : tpBLost
                                            ? 'text-slate-600'
                                            : 'text-slate-400'
                                        }`}
                                      >
                                        {thirdPlaceTie.goalsB !== null ? thirdPlaceTie.goalsB : '—'}
                                      </span>
                                    </div>
                                  </div>

                                  {(thirdPlaceTie.decidedByPenalties || thirdPlaceTie.isTiedAggregate) && (
                                    <div className="flex items-center justify-center">
                                      <span className="text-[10px] font-mono-num font-extrabold px-2 py-0.5 rounded bg-slate-200/15 border border-slate-300/40 text-slate-100">
                                        {thirdPlaceTie.decidedByPenalties
                                          ? thirdPlaceTie.penaltiesA !== null &&
                                            thirdPlaceTie.penaltiesB !== null
                                            ? isAr
                                              ? `بنلتي: ${thirdPlaceTie.penaltiesA} - ${thirdPlaceTie.penaltiesB}`
                                              : `PEN: ${thirdPlaceTie.penaltiesA} - ${thirdPlaceTie.penaltiesB}`
                                            : isAr
                                            ? 'حُسم بالبنلتي'
                                            : 'Decided on Penalties'
                                          : isAr
                                          ? 'تعادل · يحتاج بنلتي'
                                          : 'Tied · Needs Pens'}
                                      </span>
                                    </div>
                                  )}

                                  <div className="text-[10px] text-slate-400 text-center pt-1 border-t border-white/[0.08]">
                                    {translateSchedule(
                                      thirdPlaceTie.matches[0]?.scheduledAt || 'لم يتحدد',
                                      lang
                                    )}
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        </div>

                        {prelimRounds.length > 0 && (
                          <div className="self-end">
                            <BracketChampionBeam
                              isCrowned={Boolean(finalTie?.teamB)}
                              isRtl={true}
                              height={totalWingHeight}
                              endYRatio={championDisplay ? 0.37 : 0.47}
                              className="-ml-2 relative z-10"
                            />
                          </div>
                        )}

                        {/* RIGHT WING: Reversed preliminary rounds in metallic Silver converging Right -> Left toward Center Gold Final */}
                        {[...prelimRounds].reverse().map(({ round: r, ties }, revIdx) => {
                          const origIdx = prelimRounds.length - 1 - revIdx;
                          const rightTies = ties.slice(Math.ceil(ties.length / 2));
                          const slotHeight = UNIT_HEIGHT * 2 ** origIdx;
                          const hasNextOutward = revIdx < prelimRounds.length - 1;
                          const nextOrigIdx = origIdx - 1;
                          const nextOutwardEntry = hasNextOutward
                            ? prelimRounds[nextOrigIdx]
                            : null;
                          const nextRightTies = nextOutwardEntry
                            ? nextOutwardEntry.ties.slice(
                                Math.ceil(nextOutwardEntry.ties.length / 2)
                              )
                            : [];
                          const nextSlotHeight = UNIT_HEIGHT * 2 ** nextOrigIdx;

                          return (
                            <Fragment key={`right-${r.roundIndex}`}>
                              <div className="flex flex-col shrink-0">
                                <div className="text-[11px] sm:text-xs font-extrabold text-slate-200 pb-2 mb-3 border-b border-slate-300/20 px-1 flex items-center justify-between gap-1.5 w-[156px] sm:w-[196px]">
                                  <span>{translateRoundName(r.nameAr, lang)}</span>
                                  <span className="font-mono-num text-[10px] text-slate-400">
                                    {isAr ? 'ذهاب وإياب' : '2 Legs'}
                                  </span>
                                </div>
                                <div
                                  className="flex flex-col justify-around"
                                  style={{ height: `${totalWingHeight}px` }}
                                >
                                  {rightTies.map((tie) => renderSymmetricalTieNode(tie, slotHeight))}
                                </div>
                              </div>

                              {hasNextOutward && nextRightTies.length > 0 && (
                                <BracketPairConnectors
                                  matches={nextRightTies.map((t) => t.syntheticMatch)}
                                  slotHeight={nextSlotHeight}
                                  totalTreeHeight={totalWingHeight}
                                  isRtl={true}
                                />
                              )}
                            </Fragment>
                          );
                        })}
                        </>
                      );

                      return (
                        <>
                          {!isTvFullscreen && (
                            <div
                              ref={treeScrollRef}
                              dir="ltr"
                              className={`relative ${
                                mobileShowFullTree ? 'block' : 'hidden md:block'
                              } overflow-x-auto touch-pan-x pb-3 bracket-scroll`}
                            >
                              <div className="inline-flex items-stretch justify-center gap-0 min-w-max mx-auto px-1 sm:px-2">
                                {symmetricalTreeContent}
                              </div>
                            </div>
                          )}

                          {/* Top 3 Official Podium Strip (1st Gold · 2nd Silver · 3rd Bronze) */}
                          {(championDisplay || finalLoser || thirdPlaceWinner) && (
                            <div className="relative pt-3 border-t border-white/[0.08]">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                {/* 1st Place — Gold */}
                                <div className="rounded-xl border p-3 flex items-center justify-between gap-3 arena-winner-gold-slot">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 h-9 rounded-lg flex items-center justify-center arena-winner-gold-badge shrink-0">
                                      <Crown className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-[10px] font-bold arena-winner-gold-text">
                                        {isAr ? 'المركز الأول · جولد' : '1st Place · Gold'}
                                      </div>
                                      {finalWinner ? (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedTeamParticipant(finalWinner)}
                                          className="text-xs sm:text-sm font-extrabold text-white hover:underline truncate block max-w-full text-start"
                                        >
                                          {championDisplay}
                                        </button>
                                      ) : (
                                        <div className="text-xs sm:text-sm font-extrabold text-white truncate">
                                          {championDisplay || (isAr ? 'بانتظار البطل' : 'TBD')}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <span className="text-[10px] font-mono-num font-black px-2 py-0.5 rounded arena-winner-gold-badge shrink-0">
                                    #1
                                  </span>
                                </div>

                                {/* 2nd Place — Silver */}
                                <div
                                  className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                                    finalLoser
                                      ? 'arena-winner-silver-slot'
                                      : 'bg-[#070811]/80 border-slate-300/20'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 h-9 rounded-lg flex items-center justify-center arena-winner-silver-badge shrink-0">
                                      <Medal className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-[10px] font-bold arena-winner-silver-text">
                                        {isAr ? 'المركز الثاني · سيلفر' : '2nd Place · Silver'}
                                      </div>
                                      {finalLoser ? (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedTeamParticipant(finalLoser)}
                                          className="text-xs sm:text-sm font-extrabold text-white hover:underline truncate block max-w-full text-start"
                                        >
                                          {finalLoser.teamName || finalLoser.name}
                                        </button>
                                      ) : (
                                        <div className="text-xs font-semibold text-slate-400 truncate">
                                          {isAr ? 'بانتظار الوصيف' : 'Awaiting Runner-Up'}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <span className="text-[10px] font-mono-num font-black px-2 py-0.5 rounded arena-winner-silver-badge shrink-0">
                                    #2
                                  </span>
                                </div>

                                {/* 3rd Place — Bronze */}
                                <div
                                  className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                                    thirdPlaceWinner
                                      ? 'arena-winner-bronze-slot'
                                      : 'bg-[#070811]/80 border-amber-700/30'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="w-9 h-9 rounded-lg flex items-center justify-center arena-winner-bronze-badge shrink-0">
                                      <Award className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-[10px] font-bold arena-winner-bronze-text">
                                        {isAr ? 'المركز الثالث · برونز' : '3rd Place · Bronze'}
                                      </div>
                                      {thirdPlaceWinner ? (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedTeamParticipant(thirdPlaceWinner)}
                                          className="text-xs sm:text-sm font-extrabold text-white hover:underline truncate block max-w-full text-start"
                                        >
                                          {thirdPlaceWinner.teamName || thirdPlaceWinner.name}
                                        </button>
                                      ) : (
                                        <div className="text-xs font-semibold text-slate-400 truncate">
                                          {isAr ? 'بانتظار المركز الثالث' : 'Awaiting 3rd Place'}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <span className="text-[10px] font-mono-num font-black px-2 py-0.5 rounded arena-winner-bronze-badge shrink-0">
                                    #3
                                  </span>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* TV Broadcast Full-Screen Overlay */}
                          {isTvFullscreen && (
                            <div
                              ref={tvOverlayRef}
                              className="fixed inset-0 z-[55] bg-[#070811] text-white flex flex-col overflow-hidden select-none"
                            >
                              {/* Ambient Broadcast Glow */}
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-60"
                              >
                                <div className="w-[46rem] h-[46rem] rounded-full border border-white/[0.04] flex items-center justify-center bg-[radial-gradient(circle,rgba(251,191,36,0.12)_0%,rgba(124,58,237,0.08)_45%,transparent_72%)]" />
                              </div>

                              {/* Top TV Broadcast Bar */}
                              <div className="relative z-10 shrink-0 px-4 sm:px-6 py-2.5 bg-[#0E1222]/95 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/45 flex items-center justify-center shrink-0">
                                    <Trophy className="w-4.5 h-4.5 text-amber-300" />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <h2 className="text-sm sm:text-base font-extrabold text-white truncate max-w-[44vw]">
                                        {tournament.title}
                                      </h2>
                                      <span className="px-2 py-0.5 rounded bg-[#D4FF00]/15 border border-[#D4FF00]/40 text-[#D4FF00] text-[10px] font-black font-mono-num">
                                        {tournament.modeTag}
                                      </span>
                                      <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[10px] font-bold">
                                        {translateTournamentStatus(tournament.status, lang)}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-400 truncate">
                                      {isAr
                                        ? `شجرة الأدوار الإقصائية المباشرة · الجائزة: ${tournament.prizePool}`
                                        : `Live Knockout Bracket · Prize: ${tournament.prizePool}`}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 flex-wrap">
                                  {/* Auto Fit TV toggle */}
                                  <button
                                    type="button"
                                    onClick={() => setTvAutoFit(true)}
                                    className={`min-h-[34px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                                      tvAutoFit
                                        ? 'bg-amber-400 text-[#070811] border-amber-400'
                                        : 'bg-[#070811] text-slate-200 border-white/15 hover:border-amber-400/50'
                                    }`}
                                  >
                                    <Tv className="w-3.5 h-3.5" />
                                    <span>{isAr ? 'ملاءمة الشاشة' : 'Fit TV'}</span>
                                  </button>

                                  {/* Manual Zoom Controls */}
                                  <div className="flex items-center bg-[#070811] border border-white/15 rounded-xl overflow-hidden">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const base = tvAutoFit ? tvAutoScale : tvManualScale;
                                        setTvAutoFit(false);
                                        setTvManualScale(Number(Math.max(0.25, base - 0.1).toFixed(2)));
                                      }}
                                      aria-label={isAr ? 'تصغير' : 'Zoom out'}
                                      className="min-h-[34px] px-2.5 text-slate-200 hover:bg-white/[0.08] transition-colors"
                                    >
                                      <ZoomOut className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="px-2 text-[11px] font-mono-num font-bold text-amber-300 min-w-[46px] text-center">
                                      {Math.round(activeTvScale * 100)}%
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const base = tvAutoFit ? tvAutoScale : tvManualScale;
                                        setTvAutoFit(false);
                                        setTvManualScale(Number(Math.min(1.8, base + 0.1).toFixed(2)));
                                      }}
                                      aria-label={isAr ? 'تكبير' : 'Zoom in'}
                                      className="min-h-[34px] px-2.5 text-slate-200 hover:bg-white/[0.08] transition-colors"
                                    >
                                      <ZoomIn className="w-3.5 h-3.5" />
                                    </button>
                                  </div>

                                  {/* Exit Full Screen Button */}
                                  <button
                                    type="button"
                                    onClick={() => void exitTvFullscreen()}
                                    className="min-h-[34px] px-3.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-rose-200 text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                                  >
                                    <Minimize2 className="w-3.5 h-3.5" />
                                    <span>{isAr ? 'خروج' : 'Exit'}</span>
                                    <X className="w-3.5 h-3.5 hidden sm:inline" />
                                  </button>
                                </div>
                              </div>

                              {/* Auto-Fitted Full Symmetrical Bracket Stage */}
                              <div
                                ref={tvStageRef}
                                className={`relative z-10 flex-1 min-h-0 flex p-2 sm:p-4 bracket-scroll ${
                                  tvAutoFit ? 'overflow-hidden' : 'overflow-auto'
                                }`}
                              >
                                <div
                                  dir="ltr"
                                  className="relative m-auto shrink-0"
                                  style={{
                                    width: `${Math.max(1, Math.round(tvTreeDims.w * activeTvScale))}px`,
                                    height: `${Math.max(1, Math.round(tvTreeDims.h * activeTvScale))}px`,
                                  }}
                                >
                                  <div
                                    ref={tvTreeInnerRef}
                                    dir="ltr"
                                    style={{
                                      width: 'max-content',
                                      transform: `scale(${activeTvScale})`,
                                      transformOrigin: 'top left',
                                    }}
                                    className="inline-flex items-stretch justify-center gap-0 px-2 py-1"
                                  >
                                    {symmetricalTreeContent}
                                  </div>
                                </div>
                              </div>

                              {/* Compact Bottom Top 3 Podium Strip for TV Crowd */}
                              {(championDisplay || finalLoser || thirdPlaceWinner) && (
                                <div className="relative z-10 shrink-0 px-4 sm:px-6 py-2 bg-[#0E1222]/95 border-t border-white/[0.08]">
                                  <div className="grid grid-cols-3 gap-2.5 max-w-5xl mx-auto">
                                    <div className="rounded-lg border px-3 py-1.5 flex items-center justify-between gap-2 arena-winner-gold-slot">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                        <span className="text-[11px] font-extrabold text-white truncate">
                                          {championDisplay || (isAr ? 'بانتظار البطل' : 'TBD')}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-mono-num font-black arena-winner-gold-text shrink-0">
                                        #1
                                      </span>
                                    </div>
                                    <div
                                      className={`rounded-lg border px-3 py-1.5 flex items-center justify-between gap-2 ${
                                        finalLoser
                                          ? 'arena-winner-silver-slot'
                                          : 'bg-[#070811]/80 border-slate-300/20'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <Medal className="w-3.5 h-3.5 text-slate-200 shrink-0" />
                                        <span className="text-[11px] font-extrabold text-white truncate">
                                          {finalLoser
                                            ? finalLoser.teamName || finalLoser.name
                                            : isAr
                                            ? 'الوصيف'
                                            : 'Runner-Up'}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-mono-num font-black arena-winner-silver-text shrink-0">
                                        #2
                                      </span>
                                    </div>
                                    <div
                                      className={`rounded-lg border px-3 py-1.5 flex items-center justify-between gap-2 ${
                                        thirdPlaceWinner
                                          ? 'arena-winner-bronze-slot'
                                          : 'bg-[#070811]/80 border-amber-700/30'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                        <span className="text-[11px] font-extrabold text-white truncate">
                                          {thirdPlaceWinner
                                            ? thirdPlaceWinner.teamName || thirdPlaceWinner.name
                                            : isAr
                                            ? 'المركز الثالث'
                                            : '3rd Place'}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-mono-num font-black arena-winner-bronze-text shrink-0">
                                        #3
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* Render TeamRosterModal inside TV Fullscreen overlay so native requestFullscreen top-layer keeps it visible */}
                              <TeamRosterModal
                                participant={selectedTeamParticipant}
                                tournamentTitle={tournament?.title}
                                modeTag={tournament?.modeTag}
                                viewerProfile={profile}
                                friendMembers={team?.members || []}
                                friendRequests={friendRequests}
                                onSendFriendRequest={onSendFriendRequest}
                                onRespondFriendRequest={onRespondFriendRequest}
                                onClose={() => setSelectedTeamParticipant(null)}
                              />
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                );
              })()}
            </section>
          )}

          {/* Tab 2: 4-Teams-Per-Group Standings */}
          {innerTab === 'standings' &&
            (() => {
              const standings = computeGroupStandings(tournament);
              return (
                <section className="space-y-4">
                  {tournament.lastAiMatchupSummary && (
                    <div className="bg-[#0E1222] border border-emerald-500/30 rounded-2xl p-4 text-xs text-emerald-300">
                      {tournament.lastAiMatchupSummary}
                    </div>
                  )}
                  <div className="text-xs text-slate-400 flex items-center justify-between gap-2">
                    <span>
                      {isAr
                        ? `كل مجموعة تضم 4 فرق — يتأهل الأول والثاني إلى ${translateRoundName(
                            tournament.rounds[1]?.nameAr || 'دور الـ 16',
                            lang
                          )}. اضغط على اسم أي فريق لعرض أعضائه.`
                        : `Each group holds 4 teams — Top 2 advance to ${translateRoundName(
                            tournament.rounds[1]?.nameAr || 'دور الـ 16',
                            lang
                          )}. Click any team to view its roster.`}
                    </span>
                    <span className="font-mono-num text-[#22D3EE] font-semibold">
                      {isAr
                        ? `${activeGroups.length} مجموعات`
                        : `${activeGroups.length} Groups`}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                    {activeGroups.map((gn) => {
                      const rows = standings[gn] || [];
                      const groupRoundMatches =
                        tournament.rounds[0]?.matches.filter(
                          (m) => m.groupName === gn && m.participantA && m.participantB
                        ) || [];
                      const groupDone =
                        groupRoundMatches.length > 0 &&
                        groupRoundMatches.every((m) => m.status === 'completed');
                      return (
                        <div
                          key={gn}
                          className="bg-[#0E1222] border border-white/[0.08] rounded-2xl overflow-hidden"
                        >
                          <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
                            <span className="text-xs font-bold text-[#D4FF00]">
                              {translateGroupName(gn, lang)}
                            </span>
                            <span className="text-[11px] font-mono-num text-slate-400">
                              {isAr ? `${rows.length}/4 فرق` : `${rows.length}/4 teams`}
                            </span>
                          </div>
                          {rows.length === 0 ? (
                            <div className="p-5 text-center text-xs text-slate-500">
                              {isAr
                                ? 'لا توجد فرق في هذه المجموعة بعد.'
                                : 'No teams assigned to this group yet.'}
                            </div>
                          ) : (
                            <div className="divide-y divide-white/[0.05]">
                              <div className="px-3 py-1.5 flex items-center justify-between text-[10px] text-slate-500 font-semibold">
                                <span>{isAr ? '# · الفريق' : '# · Team'}</span>
                                <div className="flex items-center gap-2 font-mono-num">
                                  <span className="w-5 text-center">{isAr ? 'لعب' : 'P'}</span>
                                  <span className="w-5 text-center text-emerald-300">
                                    {isAr ? 'له' : 'GF'}
                                  </span>
                                  <span className="w-6 text-center text-rose-300">
                                    {isAr ? 'عليه' : 'GA'}
                                  </span>
                                  <span className="w-6 text-center">{isAr ? 'فارق' : 'GD'}</span>
                                  <span className="w-7 text-end text-[#D4FF00]">
                                    {isAr ? 'ن' : 'Pts'}
                                  </span>
                                </div>
                              </div>
                              {rows.map((r, i) => {
                                const gd = r.goalsFor - r.goalsAgainst;
                                const gdText = gd > 0 ? `+${gd}` : `${gd}`;
                                const isLeader = i === 0 && r.played > 0;
                                const isRunnerUp = i === 1 && r.played > 0;
                                const isGroupEliminated = groupDone && i >= 2;
                                return (
                                  <button
                                    key={r.participant.id}
                                    type="button"
                                    onClick={() => setSelectedTeamParticipant(r.participant)}
                                    className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.03] transition-colors text-start ${
                                      isLeader
                                        ? 'arena-winner-gold-slot font-bold'
                                        : isRunnerUp
                                        ? 'bg-[#22D3EE]/[0.05]'
                                        : isGroupEliminated
                                        ? 'bg-[#05060B]/85 opacity-45 saturate-50'
                                        : ''
                                    }`}
                                    title={isAr ? 'اضغط لعرض أعضاء الفريق' : 'Click to view team roster'}
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        className={`font-mono-num w-4 shrink-0 ${
                                          isGroupEliminated ? 'text-slate-500' : 'text-[#D4FF00]'
                                        }`}
                                      >
                                        #{i + 1}
                                      </span>
                                      {isLeader && (
                                        <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
                                      )}
                                      <span
                                        className={`hover:text-[#22D3EE] font-semibold truncate ${
                                          isLeader
                                            ? 'arena-winner-gold-text'
                                            : isGroupEliminated
                                            ? 'text-slate-500'
                                            : 'text-white'
                                        }`}
                                      >
                                        {r.participant.teamName || r.participant.name}
                                      </span>
                                      {r.participant.isDummy && (
                                        <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-[#22D3EE]/15 text-[#22D3EE] shrink-0">
                                          {isAr ? 'وهمي' : 'SIM'}
                                        </span>
                                      )}
                                      {isLeader && (
                                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded arena-winner-gold-badge shrink-0">
                                          {isAr ? 'أول' : '1st'}
                                        </span>
                                      )}
                                      {isRunnerUp && (
                                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#22D3EE]/15 text-[#22D3EE] shrink-0">
                                          {isAr ? 'متأهل' : '2nd'}
                                        </span>
                                      )}
                                      {isGroupEliminated && (
                                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-400 shrink-0">
                                          {isAr ? 'خرج' : 'Out'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2 font-mono-num shrink-0 text-[11px]">
                                      <span className="text-slate-400 w-5 text-center">
                                        {r.played}
                                      </span>
                                      <span className="text-emerald-300 font-bold w-5 text-center">
                                        {r.goalsFor}
                                      </span>
                                      <span className="text-rose-300 font-bold w-6 text-center">
                                        {r.goalsAgainst}
                                      </span>
                                      <span
                                        className={`font-bold w-6 text-center ${
                                          gd > 0
                                            ? 'text-emerald-300'
                                            : gd < 0
                                            ? 'text-rose-400'
                                            : 'text-slate-400'
                                        }`}
                                      >
                                        {gdText}
                                      </span>
                                      <span className="text-[#D4FF00] font-extrabold w-7 text-end">
                                        {r.points}
                                      </span>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })()}

          {/* Tab 2b: Recharts Tournament Analytics */}
          {innerTab === 'charts' && <TournamentChartsPanel tournament={tournament} />}

          {/* Tab 3: Rules & Prizes */}
          {innerTab === 'rules' && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 space-y-4">
                <h3 className="text-lg font-bold text-white">
                  {isAr ? 'قوانين ولوائح البطولة' : 'Tournament Rules & Regulations'}
                </h3>
                {tournament.rules.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3">
                    {isAr
                      ? 'لم تقم الإدارة بإضافة قوانين خاصة لهذه البطولة بعد.'
                      : 'No custom rules added by Admin for this tournament yet.'}
                  </p>
                ) : (
                  <ol className="space-y-3 text-sm text-slate-300 list-decimal list-inside">
                    {tournament.rules.map((rule, i) => (
                      <li key={i} className="leading-relaxed">
                        {rule}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
              <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-6 space-y-4">
                <h3 className="text-lg font-bold text-white">
                  {isAr ? 'توزيع الجوائز المالية والمراكز الثلاثة' : 'Prize Pool Breakdown & Top 3 Podium'}
                </h3>
                {(() => {
                  const mainKRounds = (tournament.rounds || []).filter(
                    (r) => r.roundIndex >= 1 && !r.matches.every((m) => m.isThirdPlace)
                  );
                  const thirdPRound = (tournament.rounds || []).find(
                    (r) => r.matches.length > 0 && r.matches.every((m) => m.isThirdPlace)
                  );
                  const lastFinalRound = mainKRounds[mainKRounds.length - 1];
                  const prizeFinalTie = lastFinalRound
                    ? buildRoundTies(lastFinalRound.matches)[0]
                    : null;
                  const prizeThirdTie = thirdPRound ? buildRoundTies(thirdPRound.matches)[0] : null;
                  const firstTeamName =
                    tournament.winnerName ||
                    prizeFinalTie?.winner?.teamName ||
                    prizeFinalTie?.winner?.name ||
                    null;
                  const secondParticipant =
                    prizeFinalTie?.allCompleted &&
                    prizeFinalTie.winner &&
                    prizeFinalTie.teamA &&
                    prizeFinalTie.teamB
                      ? prizeFinalTie.winner.id === prizeFinalTie.teamA.id
                        ? prizeFinalTie.teamB
                        : prizeFinalTie.teamA
                      : null;
                  const thirdParticipant = prizeThirdTie?.winner || null;

                  return (
                    <div className="space-y-3 text-sm">
                      <div
                        className={`flex items-center justify-between gap-2 py-3 px-3 rounded-xl border ${
                          firstTeamName
                            ? 'arena-winner-gold-slot'
                            : 'bg-[#070811]/75 border-amber-400/25'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="arena-winner-gold-text font-extrabold flex items-center gap-1.5">
                            <Crown className="w-4 h-4 shrink-0" />
                            <span>{isAr ? 'المركز الأول (البطل · جولد)' : '1st Place (Champion · Gold)'}</span>
                          </div>
                          {firstTeamName && (
                            <div className="text-xs text-white font-bold truncate mt-0.5">
                              {firstTeamName}
                            </div>
                          )}
                        </div>
                        <span className="font-mono-num font-bold arena-winner-gold-score shrink-0">
                          {isAr ? `65% من ${tournament.prizePool}` : `65% of ${tournament.prizePool}`}
                        </span>
                      </div>

                      <div
                        className={`flex items-center justify-between gap-2 py-3 px-3 rounded-xl border ${
                          secondParticipant
                            ? 'arena-winner-silver-slot'
                            : 'bg-[#070811]/75 border-slate-300/20'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="arena-winner-silver-text font-extrabold flex items-center gap-1.5">
                            <Medal className="w-4 h-4 shrink-0" />
                            <span>{isAr ? 'المركز الثاني (الوصيف · سيلفر)' : '2nd Place (Runner-Up · Silver)'}</span>
                          </div>
                          {secondParticipant && (
                            <div className="text-xs text-white font-bold truncate mt-0.5">
                              {secondParticipant.teamName || secondParticipant.name}
                            </div>
                          )}
                        </div>
                        <span className="font-mono-num font-bold arena-winner-silver-score shrink-0">
                          {isAr ? `25% من ${tournament.prizePool}` : `25% of ${tournament.prizePool}`}
                        </span>
                      </div>

                      <div
                        className={`flex items-center justify-between gap-2 py-3 px-3 rounded-xl border ${
                          thirdParticipant
                            ? 'arena-winner-bronze-slot'
                            : 'bg-[#070811]/75 border-amber-700/25'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="arena-winner-bronze-text font-extrabold flex items-center gap-1.5">
                            <Award className="w-4 h-4 shrink-0" />
                            <span>{isAr ? 'المركز الثالث (برونز)' : '3rd Place (Bronze)'}</span>
                          </div>
                          {thirdParticipant && (
                            <div className="text-xs text-white font-bold truncate mt-0.5">
                              {thirdParticipant.teamName || thirdParticipant.name}
                            </div>
                          )}
                        </div>
                        <span className="font-mono-num font-bold arena-winner-bronze-score shrink-0">
                          {isAr ? `10% من ${tournament.prizePool}` : `10% of ${tournament.prizePool}`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-3">
                        <span className="text-amber-300 font-semibold">
                          {isAr ? 'رسوم الاشتراك' : 'Entry Fee'}
                        </span>
                        <span className="font-mono-num font-bold text-white">
                          {formatTeamEntryFeeBreakdown(tournament.entryFee, tournament.modeTag, isAr)}
                        </span>
                      </div>
                      {!isFreeEntryFee(tournament.entryFee) && (
                        <div className="rounded-xl bg-[#070811] border border-[#22D3EE]/35 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-300">
                            {isAr ? 'وسيلة الدفع المعتمدة:' : 'Payment Gateway:'}
                          </span>
                          <span className="font-bold text-[#22D3EE]">
                            {isAr ? 'فواتيرك (Fawaterak API v3)' : 'Fawaterak (API v3)'}
                          </span>
                        </div>
                      )}
                      {tournament.feePaymentNote && (
                        <div className="rounded-xl bg-[#070811] border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-200 leading-relaxed">
                          {tournament.feePaymentNote}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </section>
          )}

          {/* Tab 4: Participants */}
          {innerTab === 'participants' && (
            <section className="bg-[#0E1222] border border-white/[0.08] rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-white/[0.08] flex items-center justify-between">
                <h3 className="text-base font-bold text-white">
                  {isAr ? 'قائمة المشاركين والمجموعات' : 'Participants & Assigned Groups'}
                </h3>
                <span className="text-xs text-slate-400 tabular-nums">
                  {isAr ? `${entrants.length} مشارك` : `${entrants.length} participants`}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-white/[0.05]">
                {entrants.map((p) => {
                  const readySummary = getTeamCheckInSummary(p, tournament.modeTag);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedTeamParticipant(p)}
                      className="bg-[#0E1222] hover:bg-white/[0.03] p-4 flex items-center justify-between gap-3 text-start transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white hover:text-[#22D3EE] truncate flex items-center gap-1.5">
                          <span className="truncate">{p.teamName || p.name}</span>
                          <Users className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                          {p.isDummy && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#22D3EE]/15 border border-[#22D3EE]/35 text-[#22D3EE] shrink-0">
                              {isAr ? 'وهمي' : 'Virtual'}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 font-mono-num mt-0.5 truncate">
                          @{p.username}
                          {p.teammateUsername ? ` + @${p.teammateUsername}` : ''} ·{' '}
                          {translateGroupName(p.groupName, lang)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isFreeEntryFee(tournament.entryFee) && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                              p.feeStatus === 'paid'
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                : p.feeStatus === 'waived'
                                ? 'bg-[#22D3EE]/15 border-[#22D3EE]/35 text-[#22D3EE]'
                                : p.feeVerificationState === 'rejected'
                                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                            }`}
                          >
                            {getFeeStatusLabel(p.feeStatus, tournament.entryFee, isAr)}
                          </span>
                        )}
                        {readySummary.arrivedCount > 0 && (
                          <span
                            className={`text-[10px] font-mono-num font-black px-2 py-0.5 rounded border ${
                              readySummary.status === 'team_ready'
                                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                                : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                            }`}
                          >
                            {readySummary.badge}
                          </span>
                        )}
                        <span className="font-mono-num text-xs text-[#D4FF00]">#{p.seed}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      {!isTvFullscreen && (
        <TeamRosterModal
          participant={selectedTeamParticipant}
          tournamentTitle={tournament?.title}
          modeTag={tournament?.modeTag}
          viewerProfile={profile}
          friendMembers={team?.members || []}
          friendRequests={friendRequests}
          onSendFriendRequest={onSendFriendRequest}
          onRespondFriendRequest={onRespondFriendRequest}
          onClose={() => setSelectedTeamParticipant(null)}
        />
      )}
    </div>
  );
}
