import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Flame,
  Lock,
  MapPin,
  Shuffle,
  Sparkles,
  Ticket,
  Trophy,
  Users,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import {
  translateFormatLabel,
  translateGameInfo,
  translateRoundName,
} from '../i18n/helpers.ts';
import type {
  GameInfo,
  LiveFeedItem,
  MatchFormatTag,
  PlayerNotification,
  PlayerProfile,
  Tournament,
} from '../types.ts';
import { filterOutDummyLiveFeed } from '../utils/dummyFeed.ts';
import { formatTeamEntryFeeBreakdown, isFreeEntryFee } from '../utils/fees.ts';
import {
  AnimatedStatValue,
  BroadcastScorePair,
  ChampionSpotlightBanner,
  LiveArenaTicker,
  TiltGlowCard,
} from './BroadcastAnimations.tsx';
import { FixtureScheduleBoard } from './FixtureScheduleBoard.tsx';
import { PacManComingSoon } from './PacManComingSoon.tsx';
import { SafeImage } from './SafeImage.tsx';
import { TournamentBotCard } from './TournamentBotCard.tsx';

interface HomeViewProps {
  tournaments: Tournament[];
  games: GameInfo[];
  liveFeed: LiveFeedItem[];
  notifications?: PlayerNotification[];
  profile: PlayerProfile;
  onQuickRegister: (t: Tournament) => void;
  onOpenBracket: (tournamentId: string) => void;
  onOpenGame: (slug: GameInfo['slug']) => void;
}

interface HighScoringMatchCard {
  id: string;
  tournamentId: string;
  tournamentTitle: string;
  gameName: string;
  roundName: string;
  participantAName: string;
  participantBName: string;
  scoreA: number;
  scoreB: number;
  totalGoals: number;
  winnerName: string;
}

export function HomeView({
  tournaments,
  games,
  liveFeed,
  notifications = [],
  profile,
  onQuickRegister,
  onOpenBracket,
  onOpenGame,
}: HomeViewProps) {
  const { lang, isAr } = useLanguage();
  const prefersReduced = useReducedMotion();
  const [modeFilter, setModeFilter] = useState<'all' | MatchFormatTag>('all');
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const visibleLiveFeed = filterOutDummyLiveFeed(liveFeed, tournaments);

  const topGoalMatches = useMemo(() => {
    const byKey = new Map<string, HighScoringMatchCard>();
    const addCandidate = (candidate: HighScoringMatchCard) => {
      const normA = candidate.participantAName.trim().toLowerCase();
      const normB = candidate.participantBName.trim().toLowerCase();
      const dedupeKey = `${candidate.tournamentId}::${[normA, normB].sort().join('::')}::${candidate.scoreA}-${candidate.scoreB}`;
      const existing = byKey.get(dedupeKey);
      if (!existing || candidate.totalGoals > existing.totalGoals) {
        byKey.set(dedupeKey, candidate);
      }
    };

    for (const item of visibleLiveFeed) {
      const scoreA = Number(item.scoreA) || 0;
      const scoreB = Number(item.scoreB) || 0;
      addCandidate({
        id: item.id,
        tournamentId: item.tournamentId,
        tournamentTitle: item.tournamentTitle,
        gameName: item.gameName,
        roundName: item.roundName,
        participantAName: item.participantAName,
        participantBName: item.participantBName,
        scoreA,
        scoreB,
        totalGoals: scoreA + scoreB,
        winnerName: item.winnerName,
      });
    }

    for (const t of tournaments) {
      const gameInfo = games.find((g) => g.slug === t.gameSlug);
      const gameLabel = t.customGameName || gameInfo?.nameEn || t.title;
      for (const r of t.rounds || []) {
        for (const m of r.matches || []) {
          if (
            m.status !== 'completed' ||
            m.participantA?.isDummy ||
            m.participantB?.isDummy ||
            !m.participantA ||
            !m.participantB ||
            typeof m.scoreA !== 'number' ||
            typeof m.scoreB !== 'number'
          ) {
            continue;
          }
          const winnerName =
            m.winnerId === m.participantA.id
              ? m.participantA.name
              : m.winnerId === m.participantB.id
              ? m.participantB.name
              : m.scoreA >= m.scoreB
              ? m.participantA.name
              : m.participantB.name;
          addCandidate({
            id: `${t.id}-${m.id}`,
            tournamentId: t.id,
            tournamentTitle: t.title,
            gameName: gameLabel,
            roundName: r.nameAr,
            participantAName: m.participantA.name,
            participantBName: m.participantB.name,
            scoreA: m.scoreA,
            scoreB: m.scoreB,
            totalGoals: m.scoreA + m.scoreB,
            winnerName,
          });
        }
      }
    }

    const withRandomWeight = Array.from(byKey.values()).map((entry) => ({
      entry,
      tieWeight: Math.random(),
    }));

    withRandomWeight.sort((a, b) => {
      if (b.entry.totalGoals !== a.entry.totalGoals) {
        return b.entry.totalGoals - a.entry.totalGoals;
      }
      return a.tieWeight - b.tieWeight;
    });

    return withRandomWeight.slice(0, 4).map((x) => x.entry);
  }, [visibleLiveFeed, tournaments, games, shuffleSeed]);

  const featured = tournaments.find((t) => t.isFeatured) || tournaments[0];
  const featuredGame = featured ? games.find((g) => g.slug === featured.gameSlug) : undefined;
  const featuredGameText = featuredGame ? translateGameInfo(featuredGame, lang) : undefined;

  const filteredTournaments = tournaments.filter((t) => {
    if (modeFilter === 'all') return true;
    return t.modeTag === modeFilter;
  });

  const totalRegistered = tournaments.reduce((acc, t) => acc + t.registeredCount, 0);
  const featuredFull = featured ? featured.registeredCount >= featured.maxSlots : false;
  const featuredClosed = featured ? !featured.registrationOpen : false;
  const featuredRegistered = featured
    ? profile.registeredTournamentIds.includes(featured.id)
    : false;

  const DirectionalArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <div className="space-y-8 sm:space-y-10 pb-8">
      {/* Live Kinetic Tournament Ticker */}
      <LiveArenaTicker
        tournaments={tournaments}
        isAr={isAr}
        onSelectTournament={onOpenBracket}
      />

      {/* Hero Split — Arena Pro Featured Championship or Brand Showcase */}
      {featured ? (
        <motion.section
          initial={prefersReduced ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
        >
          <div className="lg:col-span-7 bg-[#0E1222] border border-white/10 rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6 relative overflow-hidden">
            <div className="h-1 arena-gradient-bar-animated absolute top-0 inset-x-0" />
            <div className="arena-grid-bg absolute inset-0 opacity-40 pointer-events-none" />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -end-16 w-56 h-56 rounded-full bg-[#D4FF00]/10 blur-3xl arena-orbit-glow"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-24 -start-16 w-56 h-56 rounded-full bg-[#22D3EE]/12 blur-3xl arena-orbit-glow"
              style={{ animationDelay: '-4s' }}
            />

            <div className="relative z-10">
              <div className="text-xs font-semibold flex flex-wrap items-center gap-2 mb-3">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#D4FF00]/12 border border-[#D4FF00]/35 text-[#D4FF00] font-extrabold tracking-wide uppercase">
                  <Sparkles className="w-3 h-3" />
                  <span>{featured.customGameName || (isAr ? 'أرينا برو' : 'ARENA PRO')}</span>
                </span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className="text-[#22D3EE]">{translateFormatLabel(featured.formatLabel, lang)}</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className="text-slate-300">{featured.venueName}</span>
              </div>
              <h1 className="text-2xl sm:text-4xl font-extrabold text-white leading-tight [text-wrap:balance]">
                {featured.title}
              </h1>
              <p className="mt-2.5 text-sm text-slate-300 max-w-xl">
                {isAr
                  ? 'بطولات 1v1 و 2v2 و 4v4 بنظام المجموعات والإقصاء المباشر.'
                  : '1v1, 2v2, and 4v4 group & knockout tournaments.'}
              </p>
            </div>

            <div className="relative z-10 bg-[#070811]/90 border border-white/[0.09] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">{isAr ? 'الجائزة الكبرى' : 'Grand Prize'}</span>
                <span className="font-extrabold text-[#D4FF00] text-sm">{featured.prizePool}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  {isAr ? 'المقاعد المسجلة' : 'Registered Slots'}
                </span>
                <span className="font-mono-num text-[#22D3EE] font-semibold tabular-nums">
                  {isAr
                    ? `${featured.registeredCount} / ${featured.maxSlots} مقعد`
                    : `${featured.registeredCount} / ${featured.maxSlots} slots`}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden">
                <motion.div
                  initial={prefersReduced ? false : { scaleX: 0.25 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  style={{
                    transformOrigin: isAr ? 'right' : 'left',
                    width: `${Math.min(100, Math.round((featured.registeredCount / featured.maxSlots) * 100))}%`,
                  }}
                  className="h-full arena-gradient-bar arena-progress-shimmer rounded-full"
                />
              </div>
            </div>

            {featured.winnerName && (
              <div className="relative z-10">
                <ChampionSpotlightBanner
                  winnerName={featured.winnerName}
                  tournamentTitle={featured.title}
                  prizePool={featured.prizePool}
                  isAr={isAr}
                />
              </div>
            )}

            <div className="relative z-10 flex flex-wrap items-center gap-3 pt-1">
              <motion.button
                type="button"
                disabled={!featuredRegistered && (featuredFull || featuredClosed)}
                whileHover={
                  prefersReduced || (!featuredRegistered && (featuredFull || featuredClosed))
                    ? undefined
                    : { y: -2 }
                }
                whileTap={
                  prefersReduced || (!featuredRegistered && (featuredFull || featuredClosed))
                    ? undefined
                    : { scale: 0.97 }
                }
                onClick={() => onQuickRegister(featured)}
                className={`min-h-[48px] px-6 py-3 rounded-xl font-extrabold text-sm transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 ${
                  featuredRegistered
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                    : featuredFull || featuredClosed
                    ? 'bg-slate-700/75 text-slate-300 border border-white/10 cursor-not-allowed'
                    : 'arena-cta-shine bg-[#D4FF00] hover:bg-[#E3FF4D] text-[#070811] shadow-lg shadow-[#D4FF00]/20'
                }`}
              >
                {(featuredFull || featuredClosed) && !featuredRegistered && (
                  <Lock className="w-4 h-4 text-slate-400" />
                )}
                <span>
                  {featuredRegistered
                    ? isAr
                      ? 'أنت مسجل في هذه البطولة'
                      : 'Registered in Tournament'
                    : featuredFull
                    ? isAr
                      ? 'مكتمل (Full)'
                      : 'Full'
                    : featuredClosed
                    ? isAr
                      ? 'التسجيل مغلق من الليدر'
                      : 'Registration Closed'
                    : isAr
                    ? 'سجل الآن'
                    : 'Register Now'}
                </span>
              </motion.button>
              <motion.button
                type="button"
                whileHover={prefersReduced ? undefined : { y: -2 }}
                whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                onClick={() => onOpenBracket(featured.id)}
                className="min-h-[48px] px-5 py-3 rounded-xl border border-white/15 hover:border-[#22D3EE]/60 bg-[#070811]/70 text-white text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <span>{isAr ? 'جدول الماتشات' : 'Match Bracket'}</span>
                <DirectionalArrow className="w-4 h-4 text-[#22D3EE]" />
              </motion.button>
            </div>
          </div>

          <div className="lg:col-span-5 relative rounded-2xl overflow-hidden border border-white/10 min-h-[260px] lg:min-h-full bg-[#0E1222] arena-hero-scan group">
            <SafeImage
              src={featuredGame?.imageUrl || '/assets/aistudio/Gemini_Generated_Image_c646y6c646y6c646_31bc66c8.jpeg'}
              alt={featured.title}
              className="w-full h-full lg:h-full object-cover group-hover:scale-105 transition-transform duration-500"
              fallbackTitle={
                featured.customGameName ||
                featuredGameText?.displayName ||
                (isAr ? 'أرينا برو' : 'Arena Pro')
              }
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#070811] via-[#070811]/35 to-transparent arena-photo-overlay">
              <div className="absolute bottom-0 inset-x-0 p-5 sm:p-6 flex items-center justify-between gap-3">
                <div className="text-xs text-slate-200 flex items-center gap-2">
                  <span>{isAr ? 'حالة التسجيل' : 'Registration Status'}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-bold ${
                      featuredFull || !featured.registrationOpen ? 'text-slate-300' : 'text-[#D4FF00]'
                    }`}
                  >
                    {featuredFull
                      ? isAr
                        ? 'مكتمل (Full)'
                        : 'Full'
                      : featured.registrationOpen
                      ? isAr
                        ? 'مفتوح الآن'
                        : 'Open Now'
                      : isAr
                      ? 'مغلق من الليدر'
                      : 'Closed by Leader'}
                  </span>
                </div>
                <div className="relative w-12 h-12 rounded-2xl p-[1.5px] arena-gradient-bar-animated arena-bot-float shadow-lg shrink-0">
                  <img
                    src="/assets/aistudio/Gemini_Generated_Image_c646y6c646y6c646_31bc66c8.jpeg"
                    alt="Arena Pro"
                    referrerPolicy="no-referrer"
                    className="w-full h-full rounded-[14px] object-cover"
                  />
                </div>
              </div>
            </div>
          </div>
        </motion.section>
      ) : (
        <motion.section
          initial={prefersReduced ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
        >
          <div className="lg:col-span-5 bg-[#0E1222] border border-white/10 rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6 relative overflow-hidden">
            <div className="h-1 arena-gradient-bar-animated absolute top-0 inset-x-0" />
            <div className="arena-grid-bg absolute inset-0 opacity-40 pointer-events-none" />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -end-16 w-48 h-48 rounded-full bg-[#F02E97]/15 blur-3xl arena-orbit-glow"
            />
            <div className="relative z-10">
              <div className="text-xs font-bold flex flex-wrap items-center gap-2 mb-3">
                <span className="text-[#D4FF00] tracking-wider uppercase">ARENA PRO</span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span className="text-[#F472B6]">COMING SOON</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white leading-tight [text-wrap:balance]">
                {isAr
                  ? 'منصة أرينا برو للبطولات التنافسية'
                  : 'Arena Pro Competitive Tournament Hub'}
              </h1>
              <p className="mt-3 text-sm text-slate-300 leading-relaxed max-w-2xl">
                {isAr
                  ? 'لا توجد بطولات منشورة حالياً. استمتع بـ Pac-Man أو اسأل بوت البطولات.'
                  : 'No tournaments are published right now. Play Pac-Man or ask the Tournament Bot.'}
              </p>
            </div>

            <div className="relative z-10 flex flex-wrap items-center gap-3">
              <motion.button
                type="button"
                whileHover={prefersReduced ? undefined : { y: -2 }}
                whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                onClick={() => onOpenBracket('')}
                className="arena-cta-shine min-h-[48px] px-5 py-3 rounded-xl bg-[#D4FF00] hover:bg-[#E3FF4D] text-[#070811] text-sm font-extrabold flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>{isAr ? 'متابعة الماتشات والبث الحي' : 'View Matches & Live Feed'}</span>
                <DirectionalArrow className="w-4 h-4" />
              </motion.button>
              <motion.button
                type="button"
                whileHover={prefersReduced ? undefined : { y: -2 }}
                whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                onClick={() => onOpenGame('fc27')}
                className="min-h-[48px] px-5 py-3 rounded-xl border border-white/15 hover:border-[#22D3EE]/60 bg-[#070811]/60 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {isAr ? 'استعراض الألعاب' : 'Explore Games'}
              </motion.button>
            </div>
          </div>

          <div className="lg:col-span-7">
            <PacManComingSoon
              compact
              title={isAr ? 'البطولة القادمة — قريباً' : 'Next Tournament — Coming Soon'}
              subtitle={isAr ? 'استعد للتحدي القادم' : 'Get ready for the next challenge'}
            />
          </div>
        </motion.section>
      )}

      {/* 4-Column Arena Summary Strip with Interactive Pointer Spotlight & Animated Counters */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <TiltGlowCard
          delay={0}
          glowColor="rgba(212, 255, 0, 0.2)"
          className="arena-gaming-card bg-[#0E1222] border border-white/[0.09] hover:border-[#D4FF00]/45 rounded-2xl p-4 sm:p-5"
        >
          <div className="text-xs text-slate-400">
            {isAr ? 'بطولات أرينا برو' : 'Arena Pro Tournaments'}
          </div>
          <div className="mt-2 text-2xl font-extrabold text-white">
            <AnimatedStatValue value={tournaments.length} />
          </div>
        </TiltGlowCard>

        <TiltGlowCard
          delay={0.05}
          glowColor="rgba(34, 211, 238, 0.24)"
          className="arena-gaming-card bg-[#0E1222] border border-white/[0.09] hover:border-[#22D3EE]/45 rounded-2xl p-4 sm:p-5"
        >
          <div className="text-xs text-slate-400">
            {isAr ? 'مشاركون في البطولات' : 'Total Entrants'}
          </div>
          <div className="mt-2 text-2xl font-extrabold text-[#22D3EE]">
            <AnimatedStatValue value={totalRegistered} />
          </div>
        </TiltGlowCard>

        <TiltGlowCard
          delay={0.1}
          glowColor="rgba(244, 114, 182, 0.24)"
          className="arena-gaming-card bg-[#0E1222] border border-white/[0.09] hover:border-[#F472B6]/45 rounded-2xl p-4 sm:p-5"
        >
          <div className="text-xs text-slate-400">
            {isAr ? 'ألعاب معتمدة' : 'Official Games'}
          </div>
          <div className="mt-2 text-2xl font-extrabold text-[#F472B6]">
            <AnimatedStatValue value={games.length} />
          </div>
        </TiltGlowCard>

        <TiltGlowCard
          delay={0.15}
          glowColor="rgba(124, 58, 237, 0.26)"
          className="arena-gaming-card bg-[#0E1222] border border-white/[0.09] hover:border-[#A78BFA]/45 rounded-2xl p-4 sm:p-5"
        >
          <div className="text-xs text-slate-400">
            {isAr ? 'معرفك السريع (ID)' : 'Your Quick ID'}
          </div>
          <div className="mt-2 text-lg font-extrabold font-mono-num text-[#D4FF00] truncate">
            @{profile.handle}
          </div>
        </TiltGlowCard>
      </section>

      {/* Interactive Home Tournament Assistant Bot */}
      <TournamentBotCard />

      {/* Tournaments List */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-white">
              {isAr ? 'البطولات المتاحة' : 'Available Tournaments'}
            </h2>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#0E1222] border border-white/[0.09] rounded-xl self-start max-w-full overflow-x-auto">
            {[
              { key: 'all', label: isAr ? 'الكل' : 'All' },
              { key: '1v1', label: '1v1' },
              { key: '2v2', label: '2v2' },
              { key: '4v4', label: '4v4' },
            ].map((tab) => {
              const active = modeFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setModeFilter(tab.key as 'all' | MatchFormatTag)}
                  className={`relative min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    active ? 'text-[#070811]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="homeModeFilterTab"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                      className="absolute inset-0 rounded-lg bg-[#D4FF00]"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {filteredTournaments.length === 0 ? (
          tournaments.length === 0 ? (
            <div className="bg-[#0E1222] border border-white/[0.09] rounded-2xl p-6 text-center">
              <p className="text-sm text-slate-300">
                {isAr
                  ? 'لا توجد بطولات منشورة حالياً. ستظهر البطولات هنا فور إضافتها من الإدارة.'
                  : 'No tournaments published yet. New tournaments will appear here once added by Admin.'}
              </p>
            </div>
          ) : (
            <PacManComingSoon
              title={
                isAr
                  ? 'لا توجد بطولات مطابقة لهذا النظام حالياً'
                  : 'No tournaments match this format yet'
              }
              subtitle={isAr ? 'قريباً بطولات جديدة لهذا النظام' : 'New tournaments coming soon'}
            />
          )
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredTournaments.map((t, idx) => {
              const game = games.find((g) => g.slug === t.gameSlug);
              const gameText = game ? translateGameInfo(game, lang) : undefined;
              const isRegistered = profile.registeredTournamentIds.includes(t.id);
              const isFull = t.registeredCount >= t.maxSlots;
              const isClosed = !t.registrationOpen;
              const fillPct = t.maxSlots
                ? Math.min(100, Math.round((t.registeredCount / t.maxSlots) * 100))
                : 0;

              return (
                <TiltGlowCard
                  key={t.id}
                  delay={Math.min(idx, 5) * 0.045}
                  glowColor="rgba(34, 211, 238, 0.24)"
                  className="arena-gaming-card bg-[#0E1222] border border-white/[0.09] hover:border-[#22D3EE]/50 rounded-2xl overflow-hidden transition-colors"
                >
                  <article className="h-full flex flex-col justify-between">
                    <div className="relative h-44 overflow-hidden group">
                      <SafeImage
                        src={
                          game?.imageUrl ||
                          '/assets/aistudio/Gemini_Generated_Image_c646y6c646y6c646_31bc66c8.jpeg'
                        }
                        alt={t.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        fallbackTitle={t.customGameName || gameText?.displayName}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0E1222] via-[#0E1222]/25 to-transparent" />
                    </div>

                    <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                      <div>
                        <div className="text-xs text-slate-400 flex flex-wrap items-center gap-1.5 mb-2">
                          <span className="text-[#22D3EE] font-semibold">
                            {t.customGameName || gameText?.displayName || game?.nameEn}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#F472B6] font-semibold">{t.modeTag}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1.5 font-semibold">
                            <span
                              aria-hidden="true"
                              className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                                t.status === 'completed'
                                  ? 'arena-dot-done'
                                  : t.status === 'ongoing'
                                  ? 'arena-dot-live animate-pulse'
                                  : isFull
                                  ? 'bg-slate-400'
                                  : 'arena-dot-open'
                              }`}
                            />
                            <span
                              className={
                                t.status === 'completed'
                                  ? 'text-slate-400'
                                  : t.status === 'ongoing'
                                  ? 'text-emerald-300'
                                  : isFull
                                  ? 'text-slate-300'
                                  : 'text-rose-300'
                              }
                            >
                              {t.status === 'completed'
                                ? isAr
                                  ? 'منتهية'
                                  : 'Completed'
                                : t.status === 'ongoing'
                                ? isAr
                                  ? 'جارية الآن'
                                  : 'Live Now'
                                : isFull
                                ? isAr
                                  ? 'مكتمل (Full)'
                                  : 'Full'
                                : isClosed
                                ? isAr
                                  ? 'التسجيل مغلق'
                                  : 'Closed'
                                : isAr
                                ? 'قائمة للتسجيل'
                                : 'Open'}
                            </span>
                          </span>
                        </div>

                        <h3 className="text-base font-bold text-white leading-snug">{t.title}</h3>

                        <div className="mt-3 space-y-1.5 text-xs text-slate-300">
                          <div className="flex items-center gap-2">
                            <Trophy className="w-3.5 h-3.5 text-[#D4FF00] shrink-0" />
                            <span>
                              {isAr ? 'الجائزة:' : 'Prize:'} {t.prizePool}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Ticket
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isFreeEntryFee(t.entryFee) ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            />
                            <span>
                              {isAr ? 'رسوم الاشتراك:' : 'Entry Fee:'}{' '}
                              <strong
                                className={
                                  isFreeEntryFee(t.entryFee)
                                    ? 'text-emerald-300'
                                    : 'text-amber-300'
                                }
                              >
                                {formatTeamEntryFeeBreakdown(t.entryFee, t.modeTag, isAr)}
                              </strong>
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{t.venueName}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="tabular-nums">
                              {isAr
                                ? `المشاركون: ${t.registeredCount} من ${t.maxSlots}`
                                : `Entrants: ${t.registeredCount} / ${t.maxSlots}`}
                            </span>
                          </div>
                        </div>

                        {/* Animated Slot Progress */}
                        <div className="mt-3 h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                          <div
                            style={{ width: `${fillPct}%` }}
                            className="h-full arena-gradient-bar arena-progress-shimmer rounded-full transition-[width] duration-500"
                          />
                        </div>
                      </div>

                      <div className="pt-3 border-t border-white/[0.06] flex items-center gap-2.5">
                        <motion.button
                          type="button"
                          disabled={!isRegistered && (isFull || isClosed)}
                          whileTap={
                            prefersReduced || (!isRegistered && (isFull || isClosed))
                              ? undefined
                              : { scale: 0.97 }
                          }
                          onClick={() => onQuickRegister(t)}
                          className={`flex-1 min-h-[44px] rounded-xl text-xs font-extrabold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 ${
                            isRegistered
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                              : isFull || isClosed
                              ? 'bg-slate-700/75 text-slate-300 border border-white/10 cursor-not-allowed'
                              : 'arena-cta-shine bg-[#D4FF00] hover:bg-[#E3FF4D] text-[#070811]'
                          }`}
                        >
                          {(isFull || isClosed) && !isRegistered && (
                            <Lock className="w-3.5 h-3.5 text-slate-400" />
                          )}
                          <span>
                            {isRegistered
                              ? isAr
                                ? 'مسجل بالفعل'
                                : 'Registered'
                              : isFull
                              ? isAr
                                ? 'مكتمل (Full)'
                                : 'Full'
                              : isClosed
                              ? isAr
                                ? 'التسجيل مغلق'
                                : 'Closed'
                              : isAr
                              ? 'سجل الآن'
                              : 'Register'}
                          </span>
                        </motion.button>
                        <motion.button
                          type="button"
                          whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                          onClick={() => onOpenBracket(t.id)}
                          className="min-h-[44px] px-4 rounded-xl border border-white/15 hover:border-[#22D3EE]/50 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0"
                        >
                          {isAr ? 'الماتشات' : 'Matches'}
                        </motion.button>
                      </div>
                    </div>
                  </article>
                </TiltGlowCard>
              );
            })}
          </div>
        )}
      </section>

      {/* Quick Games Strip */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg sm:text-xl font-bold text-white">
            {isAr ? 'الألعاب المعتمدة في أرينا برو' : 'Supported Games on Arena Pro'}
          </h2>
          <span className="text-xs text-slate-400">
            {isAr ? 'اضغط على اللعبة لعرض بطولاتها' : 'Select a game to view its tournaments'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {games.map((g, idx) => {
            const gameText = translateGameInfo(g, lang);
            return (
              <TiltGlowCard
                key={g.slug}
                delay={idx * 0.06}
                glowColor={
                  idx % 2 === 0 ? 'rgba(212, 255, 0, 0.22)' : 'rgba(240, 46, 151, 0.22)'
                }
                className="arena-gaming-card bg-[#0E1222] border border-white/[0.09] hover:border-[#D4FF00]/60 rounded-2xl overflow-hidden transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onOpenGame(g.slug)}
                  className="group w-full h-full text-start flex flex-col"
                >
                  <div className="h-44 w-full overflow-hidden bg-[#070811] relative">
                    <SafeImage
                      src={g.imageUrl}
                      alt={g.nameEn}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      fallbackTitle={g.nameEn}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0E1222] via-transparent to-transparent" />
                  </div>
                  <div className="p-4 flex items-center justify-between gap-3 w-full">
                    <div className="min-w-0">
                      <div className="text-base font-bold text-white truncate group-hover:text-[#D4FF00] transition-colors">
                        {gameText.displayName}
                      </div>
                      <div className="text-xs text-[#22D3EE] truncate mt-1">
                        {gameText.modeLabel}
                      </div>
                    </div>
                    <DirectionalArrow className="w-4 h-4 text-slate-400 group-hover:text-[#D4FF00] shrink-0 transition-colors" />
                  </div>
                </button>
              </TiltGlowCard>
            );
          })}
        </div>
      </section>

      {/* Dedicated For You Section — Personal Match Schedule */}
      {(profile.isGoogleSignedIn || profile.registeredTournamentIds.length > 0) && (
        <section
          aria-label={isAr ? 'مخصوص ليك — جدول ماتشاتك' : 'For You — Your Match Schedule'}
          className="bg-[#0E1222] border border-[#D4FF00]/30 rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
            <h2 className="text-lg sm:text-xl font-extrabold text-white flex items-center gap-2">
              <Calendar className="w-5 h-5 text-[#D4FF00]" />
              <span>{isAr ? 'مخصوص ليك — جدول ماتشاتك' : 'For You — Your Match Schedule'}</span>
            </h2>
            <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-[#D4FF00]/15 text-[#D4FF00] border border-[#D4FF00]/30">
              {isAr ? 'مخصوص ليك' : 'For You'}
            </span>
          </div>

          <FixtureScheduleBoard
            profile={profile}
            tournaments={tournaments}
            notifications={notifications}
            onOpenTournament={onOpenBracket}
            emptyFallback={
              <div className="bg-[#070811] border border-white/[0.06] rounded-xl p-5 text-center text-xs text-slate-400">
                {isAr
                  ? 'لا توجد مباريات مجدولة لك حالياً — عند تسجيلك وتحديد مواعيد البطولة سيظهر جدولك هنا مباشرة.'
                  : 'No matches scheduled for you yet — once registered and scheduled, your personal fixture board appears here.'}
              </div>
            }
          />
        </section>
      )}

      {/* Bottom Showcase: Top 4 Highest-Scoring Matches (Random Tie-Break) */}
      {topGoalMatches.length > 0 && (
        <section
          aria-label={isAr ? 'أكثر ٤ مباريات فيها أهداف' : 'Top 4 Highest-Scoring Matches'}
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <Flame className="w-5 h-5 text-[#F02E97]" />
              <span>
                {isAr
                  ? 'أكثر ٤ مباريات فيها أهداف'
                  : 'Top 4 Highest-Scoring Matches'}
              </span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShuffleSeed((s) => s + 1)}
                className="min-h-[34px] px-3 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#22D3EE]/50 text-[11px] font-bold text-slate-200 hover:text-[#22D3EE] inline-flex items-center gap-1.5 transition-colors"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>{isAr ? 'ترتيب عشوائي' : 'Shuffle Ties'}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenBracket(topGoalMatches[0].tournamentId)}
                className="text-xs text-[#D4FF00] hover:underline font-bold"
              >
                {isAr ? 'عرض كل الماتشات' : 'View All Matches'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {topGoalMatches.map((item, idx) => {
              const aWon = item.winnerName === item.participantAName;
              const bWon = item.winnerName === item.participantBName;
              return (
                <TiltGlowCard
                  key={`${item.id}-${shuffleSeed}`}
                  delay={idx * 0.05}
                  glowColor="rgba(240, 46, 151, 0.22)"
                  className="arena-gaming-card bg-[#0E1222] border border-white/[0.09] hover:border-[#F02E97]/50 rounded-2xl p-4"
                >
                  <button
                    type="button"
                    onClick={() => onOpenBracket(item.tournamentId)}
                    className="w-full text-start space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#22D3EE] font-semibold truncate">
                        {item.gameName} · {translateRoundName(item.roundName, lang)}
                      </span>
                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F02E97]/15 border border-[#F02E97]/40 text-[#F472B6] text-[10px] font-black font-mono-num">
                        <Flame className="w-3 h-3" />
                        <span>
                          {item.totalGoals} {isAr ? 'أهداف' : 'Goals'}
                        </span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white bg-[#070811] border border-white/[0.06] rounded-xl px-2.5 py-2">
                      <span
                        className={`truncate ${
                          aWon ? 'arena-winner-gold-text font-extrabold' : 'text-white'
                        }`}
                      >
                        {item.participantAName}
                      </span>
                      <BroadcastScorePair
                        scoreA={item.scoreA}
                        scoreB={item.scoreB}
                        winnerSide={aWon ? 'A' : bWon ? 'B' : null}
                      />
                      <span
                        className={`truncate text-end ${
                          bWon ? 'arena-winner-gold-text font-extrabold' : 'text-white'
                        }`}
                      >
                        {item.participantBName}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="flex items-center gap-1 arena-winner-gold-text font-bold truncate">
                        <Trophy className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{item.winnerName}</span>
                      </span>
                      <span className="text-[10px] text-slate-400 truncate max-w-[95px]">
                        {item.tournamentTitle}
                      </span>
                    </div>
                  </button>
                </TiltGlowCard>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
