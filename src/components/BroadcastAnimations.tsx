import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Award, Bot, Crown, Flame, Sparkles, Trophy, Zap } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { BracketMatch, Tournament } from '../types.ts';

/* ============================================================================
   #4 — Broadcast Scoreboard Slot-Roll / Flip Animation
   ============================================================================ */

interface BroadcastScoreValueProps {
  value: number | null;
  isWinner?: boolean;
  winnerTone?: 'gold' | 'silver' | 'bronze';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function BroadcastScoreValue({
  value,
  isWinner = false,
  winnerTone = 'gold',
  size = 'md',
  className = '',
}: BroadcastScoreValueProps) {
  const prefersReduced = useReducedMotion();
  const prevValueRef = useRef<number | null>(value);
  const [pulseFlash, setPulseFlash] = useState(false);

  useEffect(() => {
    if (prevValueRef.current !== value) {
      prevValueRef.current = value;
      if (value !== null && !prefersReduced) {
        setPulseFlash(true);
        const timer = window.setTimeout(() => setPulseFlash(false), 650);
        return () => window.clearTimeout(timer);
      }
    }
    return undefined;
  }, [value, prefersReduced]);

  const display = value !== null ? String(value) : '—';
  const sizeClass =
    size === 'sm'
      ? 'min-w-[1.6ch] h-5 text-xs'
      : size === 'lg'
      ? 'min-w-[2ch] h-7 text-base'
      : 'min-w-[1.8ch] h-6 text-sm';

  const winnerToneClass =
    winnerTone === 'silver'
      ? 'arena-winner-silver-score font-extrabold'
      : winnerTone === 'bronze'
      ? 'arena-winner-bronze-score font-extrabold'
      : 'arena-winner-gold-score font-extrabold';

  return (
    <span
      className={`relative inline-flex items-center justify-center overflow-hidden font-mono-num font-bold tabular-nums select-none rounded-md px-1 ${sizeClass} ${
        isWinner ? winnerToneClass : 'text-slate-300'
      } ${className}`}
    >
      {pulseFlash && !prefersReduced && (
        <motion.span
          aria-hidden="true"
          initial={{ opacity: 0.85, scale: 0.75 }}
          animate={{ opacity: 0, scale: 1.55 }}
          transition={{ duration: 0.58, ease: [0.16, 1, 0.3, 1] }}
          className="absolute inset-0 rounded-md ring-2 ring-[#CBD5E1] pointer-events-none"
        />
      )}

      {prefersReduced ? (
        <span>{display}</span>
      ) : (
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={display}
            initial={{ y: 14, opacity: 0, scale: 0.86 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: -14, opacity: 0, scale: 0.86 }}
            transition={{
              type: 'spring',
              stiffness: 440,
              damping: 28,
              mass: 0.7,
            }}
            className="inline-block leading-none"
          >
            {display}
          </motion.span>
        </AnimatePresence>
      )}
    </span>
  );
}

interface BroadcastScorePairProps {
  scoreA: number | null;
  scoreB: number | null;
  winnerSide?: 'A' | 'B' | null;
  winnerTone?: 'gold' | 'silver' | 'bronze';
  runnerUpSilver?: boolean;
  className?: string;
}

export function BroadcastScorePair({
  scoreA,
  scoreB,
  winnerSide = null,
  winnerTone = 'gold',
  runnerUpSilver = false,
  className = '',
}: BroadcastScorePairProps) {
  const isASilverRunnerUp = runnerUpSilver && winnerSide === 'B';
  const isBSilverRunnerUp = runnerUpSilver && winnerSide === 'A';
  return (
    <span
      dir="ltr"
      className={`inline-flex items-center gap-1 font-mono-num font-bold shrink-0 px-2 py-0.5 rounded-lg arena-score-chip ${className}`}
    >
      <BroadcastScoreValue
        value={scoreA}
        isWinner={winnerSide === 'A' || isASilverRunnerUp}
        winnerTone={isASilverRunnerUp ? 'silver' : winnerTone}
        size="sm"
      />
      <span className="text-slate-400 text-xs" aria-hidden="true">
        -
      </span>
      <BroadcastScoreValue
        value={scoreB}
        isWinner={winnerSide === 'B' || isBSilverRunnerUp}
        winnerTone={isBSilverRunnerUp ? 'silver' : winnerTone}
        size="sm"
      />
    </span>
  );
}

/* ============================================================================
   #3 — SVG Neon Path Draw for Tournament Bracket Advancement
   ============================================================================ */

interface BracketPairConnectorsProps {
  matches: BracketMatch[];
  slotHeight: number;
  totalTreeHeight: number;
  isRtl: boolean;
}

export function BracketPairConnectors({
  matches,
  slotHeight,
  totalTreeHeight,
  isRtl,
}: BracketPairConnectorsProps) {
  const prefersReduced = useReducedMotion();
  const gradUid = useId().replace(/:/g, '');
  const pairCount = Math.floor(matches.length / 2);

  if (pairCount <= 0 || totalTreeHeight <= 0) return null;

  const width = 48;
  const startX = isRtl ? width : 0;
  const endX = isRtl ? 0 : width;
  const midX = width / 2;

  return (
    <div
      aria-hidden="true"
      className="relative shrink-0 self-end pointer-events-none"
      style={{ width: `${width}px`, height: `${totalTreeHeight}px` }}
    >
      <svg
        width={width}
        height={totalTreeHeight}
        viewBox={`0 0 ${width} ${totalTreeHeight}`}
        fill="none"
        className="block overflow-visible"
      >
        <defs>
          <linearGradient
            id={`arenaNeonGrad-${gradUid}`}
            x1={isRtl ? '100%' : '0%'}
            y1="0%"
            x2={isRtl ? '0%' : '100%'}
            y2="0%"
          >
            <stop offset="0%" stopColor="#D97706" />
            <stop offset="50%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#FDE68A" />
          </linearGradient>
          <filter
            id={`arenaNeonGlow-${gradUid}`}
            x="-40%"
            y="-40%"
            width="180%"
            height="180%"
          >
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {Array.from({ length: pairCount }).map((_, pairIdx) => {
          const topMatch = matches[pairIdx * 2];
          const botMatch = matches[pairIdx * 2 + 1];

          const yTop = (pairIdx * 2 + 0.5) * slotHeight;
          const yBot = (pairIdx * 2 + 1.5) * slotHeight;
          const yMid = (pairIdx * 2 + 1) * slotHeight;

          const topPath = `M ${startX} ${yTop} C ${midX} ${yTop}, ${midX} ${yMid}, ${endX} ${yMid}`;
          const botPath = `M ${startX} ${yBot} C ${midX} ${yBot}, ${midX} ${yMid}, ${endX} ${yMid}`;

          const topAdvanced = Boolean(topMatch?.winnerId || topMatch?.status === 'completed');
          const botAdvanced = Boolean(botMatch?.winnerId || botMatch?.status === 'completed');
          const anyAdvanced = topAdvanced || botAdvanced;

          return (
            <g key={`${topMatch?.id || pairIdx}-${botMatch?.id || pairIdx}`}>
              {/* Structural bracket connector guides in metallic Gold */}
              <path
                d={topPath}
                stroke="rgba(251, 191, 36, 0.42)"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
              <path
                d={botPath}
                stroke="rgba(251, 191, 36, 0.42)"
                strokeWidth="1.9"
                strokeLinecap="round"
              />

              {/* Animated SVG Neon Laser Beam for Top Match Winner */}
              {topAdvanced && (
                <>
                  <motion.path
                    key={`top-laser-${topMatch.id}-${topMatch.winnerId || 'done'}`}
                    d={topPath}
                    stroke={`url(#arenaNeonGrad-${gradUid})`}
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    filter={`url(#arenaNeonGlow-${gradUid})`}
                    initial={prefersReduced ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0.45 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={
                      prefersReduced
                        ? { duration: 0 }
                        : { duration: 0.58, ease: [0.16, 1, 0.3, 1] }
                    }
                  />
                  {!prefersReduced && (
                    <motion.path
                      d={topPath}
                      stroke="#FFFFFF"
                      strokeOpacity="0.85"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeDasharray="8 58"
                      initial={{ strokeDashoffset: 66 }}
                      animate={{ strokeDashoffset: -66 }}
                      transition={{
                        duration: 2.1,
                        repeat: Infinity,
                        ease: 'linear',
                        repeatDelay: 0.6,
                      }}
                    />
                  )}
                </>
              )}

              {/* Animated SVG Neon Laser Beam for Bottom Match Winner */}
              {botAdvanced && (
                <>
                  <motion.path
                    key={`bot-laser-${botMatch.id}-${botMatch.winnerId || 'done'}`}
                    d={botPath}
                    stroke={`url(#arenaNeonGrad-${gradUid})`}
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    filter={`url(#arenaNeonGlow-${gradUid})`}
                    initial={prefersReduced ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0.45 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={
                      prefersReduced
                        ? { duration: 0 }
                        : { duration: 0.58, ease: [0.16, 1, 0.3, 1] }
                    }
                  />
                  {!prefersReduced && (
                    <motion.path
                      d={botPath}
                      stroke="#FFFFFF"
                      strokeOpacity="0.85"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeDasharray="8 58"
                      initial={{ strokeDashoffset: 66 }}
                      animate={{ strokeDashoffset: -66 }}
                      transition={{
                        duration: 2.1,
                        repeat: Infinity,
                        ease: 'linear',
                        delay: 0.35,
                        repeatDelay: 0.6,
                      }}
                    />
                  )}
                </>
              )}

              {/* Origin Terminal Anchor Dots */}
              <circle
                cx={startX}
                cy={yTop}
                r={topAdvanced ? 3.2 : 2.3}
                fill={topAdvanced ? '#FBBF24' : 'rgba(251, 191, 36, 0.52)'}
              />
              <circle
                cx={startX}
                cy={yBot}
                r={botAdvanced ? 3.2 : 2.3}
                fill={botAdvanced ? '#FBBF24' : 'rgba(251, 191, 36, 0.52)'}
              />

              {/* Target Junction Node */}
              <motion.circle
                cx={endX}
                cy={yMid}
                r={anyAdvanced ? 3.8 : 2.5}
                fill={anyAdvanced ? '#FDE68A' : 'rgba(251, 191, 36, 0.52)'}
                initial={false}
                animate={
                  anyAdvanced && !prefersReduced
                    ? { scale: [1, 1.35, 1] }
                    : { scale: 1 }
                }
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

interface BracketChampionBeamProps {
  isCrowned: boolean;
  isRtl: boolean;
  height: number;
  endYRatio?: number;
  className?: string;
}

export function BracketChampionBeam({
  isCrowned,
  isRtl,
  height,
  endYRatio = 0.46,
  className = '',
}: BracketChampionBeamProps) {
  const prefersReduced = useReducedMotion();
  const gradUid = useId().replace(/:/g, '');
  const width = 52;
  const startX = isRtl ? width : 0;
  const endX = isRtl ? 0 : width;
  const midX = width / 2;
  const startY = Math.max(20, height / 2);
  const endY = Math.max(20, Math.round(height * endYRatio));
  const path = `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`;

  return (
    <div
      aria-hidden="true"
      className={`relative shrink-0 pointer-events-none flex items-center ${className}`}
      style={{ width: `${width}px`, height: `${height}px` }}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        fill="none"
        className="block overflow-visible"
      >
        <defs>
          <linearGradient
            id={`arenaChampBase-${gradUid}`}
            x1={isRtl ? '100%' : '0%'}
            y1="0%"
            x2={isRtl ? '0%' : '100%'}
            y2="0%"
          >
            <stop offset="0%" stopColor="#D97706" />
            <stop offset="50%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#FDE68A" />
          </linearGradient>
          <linearGradient
            id={`arenaChampBeam-${gradUid}`}
            x1={isRtl ? '100%' : '0%'}
            y1="0%"
            x2={isRtl ? '0%' : '100%'}
            y2="0%"
          >
            <stop offset="0%" stopColor="#D97706" />
            <stop offset="55%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#FEF08A" />
          </linearGradient>
          <filter
            id={`arenaChampGlow-${gradUid}`}
            x="-40%"
            y="-40%"
            width="180%"
            height="180%"
          >
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <path
          d={path}
          stroke={`url(#arenaChampBase-${gradUid})`}
          strokeOpacity="0.48"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx={startX} cy={startY} r={isCrowned ? 3.2 : 2.3} fill={isCrowned ? '#FBBF24' : 'rgba(251, 191, 36, 0.55)'} />
        <circle cx={endX} cy={endY} r={isCrowned ? 4 : 2.6} fill={isCrowned ? '#FDE68A' : 'rgba(251, 191, 36, 0.55)'} />
        {isCrowned && (
          <>
            <motion.path
              d={path}
              stroke={`url(#arenaChampBeam-${gradUid})`}
              strokeWidth="2.9"
              strokeLinecap="round"
              filter={`url(#arenaChampGlow-${gradUid})`}
              initial={prefersReduced ? { pathLength: 1 } : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
            />
            {!prefersReduced && (
              <motion.path
                d={path}
                stroke="#FFFFFF"
                strokeOpacity="0.85"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeDasharray="8 58"
                initial={{ strokeDashoffset: 66 }}
                animate={{ strokeDashoffset: -66 }}
                transition={{
                  duration: 2.1,
                  repeat: Infinity,
                  ease: 'linear',
                  repeatDelay: 0.6,
                }}
              />
            )}
          </>
        )}
      </svg>
    </div>
  );
}

/* ============================================================================
   #7 — Champion Spotlight Reveal (Hero Banner + Pedestal)
   ============================================================================ */

interface ChampionSpotlightBannerProps {
  winnerName: string;
  tournamentTitle: string;
  prizePool?: string;
  isAr: boolean;
  onInspectWinner?: () => void;
}

const SPARK_COORDS = [
  { x: -24, y: -18, delay: 0, size: 7 },
  { x: 26, y: -16, delay: 0.45, size: 6 },
  { x: -28, y: 14, delay: 0.9, size: 5 },
  { x: 28, y: 16, delay: 0.25, size: 7 },
  { x: 0, y: -26, delay: 0.65, size: 6 },
  { x: 18, y: 24, delay: 1.15, size: 5 },
];

export function ChampionSpotlightBanner({
  winnerName,
  tournamentTitle,
  prizePool,
  isAr,
  onInspectWinner,
}: ChampionSpotlightBannerProps) {
  const prefersReduced = useReducedMotion();

  const content = (
    <motion.div
      key={winnerName}
      initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      className="relative mt-3 rounded-2xl border p-4 sm:p-5 overflow-hidden arena-champion-spotlight"
    >
      {/* Subtle Championship Sheen Sweep (GPU transform/opacity only) */}
      {!prefersReduced && (
        <motion.div
          aria-hidden="true"
          initial={{ x: '-120%', opacity: 0 }}
          animate={{ x: '240%', opacity: [0, 0.55, 0] }}
          transition={{
            duration: 2.2,
            repeat: Infinity,
            repeatDelay: 4.2,
            ease: 'easeInOut',
          }}
          className="pointer-events-none absolute inset-y-0 w-1/3 skew-x-[-20deg] bg-gradient-to-r from-transparent via-amber-300/20 to-transparent"
        />
      )}

      <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {/* Rotating Orbital Halo + Spring Trophy Crest */}
          <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
            {!prefersReduced && (
              <motion.div
                aria-hidden="true"
                animate={{ rotate: 360 }}
                transition={{ duration: 12, repeat: Infinity, ease: 'linear' }}
                className="absolute inset-0 rounded-2xl p-[1.5px] arena-champion-halo"
              >
                <div className="w-full h-full rounded-[14px] arena-champion-halo-core" />
              </motion.div>
            )}

            {/* Controlled Orbital Micro-Sparks around the Trophy Emblem Only */}
            {!prefersReduced &&
              SPARK_COORDS.map((spark, idx) => (
                <motion.span
                  key={idx}
                  aria-hidden="true"
                  initial={{ opacity: 0, scale: 0.4 }}
                  animate={{
                    opacity: [0, 0.95, 0],
                    scale: [0.4, 1.15, 0.4],
                    y: [spark.y, spark.y - 5, spark.y],
                  }}
                  transition={{
                    duration: 2.4,
                    delay: spark.delay,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  }}
                  style={{
                    left: '50%',
                    top: '50%',
                    marginLeft: spark.x,
                    marginTop: 0,
                    width: spark.size,
                    height: spark.size,
                  }}
                  className="pointer-events-none absolute rotate-45 rounded-[1px] bg-amber-400"
                />
              ))}

            <motion.div
              initial={prefersReduced ? { scale: 1 } : { scale: 0.65, rotate: -10 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 18, delay: 0.08 }}
              className="relative z-10 w-11 h-11 rounded-xl flex items-center justify-center arena-champion-crest"
            >
              <Crown className="w-5 h-5" />
            </motion.div>
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold arena-champion-kicker">
              <Award className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'منصة التتويج · البطل الرسمي المتوّج' : 'Championship Spotlight · Official Winner'}</span>
            </div>
            <div className="text-lg sm:text-xl font-extrabold truncate arena-champion-name">
              {winnerName}
            </div>
            <div className="text-xs truncate arena-champion-meta">
              {tournamentTitle}
              {prizePool ? ` · ${isAr ? 'الجائزة:' : 'Prize:'} ${prizePool}` : ''}
            </div>
          </div>
        </div>

        {onInspectWinner && (
          <button
            type="button"
            onClick={onInspectWinner}
            className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 arena-champion-cta self-start sm:self-center"
          >
            {isAr ? 'تشكيلة البطل' : 'Champion Roster'}
          </button>
        )}
      </div>
    </motion.div>
  );

  return content;
}

interface ChampionPedestalCardProps {
  championName: string | null;
  isAr: boolean;
  onInspectChampion?: () => void;
}

export function ChampionPedestalCard({
  championName,
  isAr,
  onInspectChampion,
}: ChampionPedestalCardProps) {
  const prefersReduced = useReducedMotion();
  const isCrowned = Boolean(championName);

  return (
    <motion.div
      initial={false}
      animate={isCrowned && !prefersReduced ? { scale: [0.95, 1.02, 1] } : { scale: 1 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className={`w-[186px] rounded-2xl border p-4 text-center space-y-2.5 shadow-lg relative overflow-hidden ${
        isCrowned
          ? 'arena-champion-spotlight'
          : 'bg-[#070811] border-amber-400/35'
      }`}
    >
      <div className="relative w-12 h-12 mx-auto flex items-center justify-center">
        {isCrowned && !prefersReduced && (
          <motion.div
            aria-hidden="true"
            animate={{ rotate: 360 }}
            transition={{ duration: 10, repeat: Infinity, ease: 'linear' }}
            className="absolute inset-0 rounded-xl p-[1.5px] arena-champion-halo"
          >
            <div className="w-full h-full rounded-[10px] arena-champion-halo-core" />
          </motion.div>
        )}
        <div
          className={`relative z-10 w-10 h-10 rounded-xl flex items-center justify-center ${
            isCrowned
              ? 'arena-champion-crest'
              : 'bg-amber-400/15 border border-amber-400/35 text-amber-300'
          }`}
        >
          {isCrowned ? <Crown className="w-5 h-5" /> : <Trophy className="w-5 h-5" />}
        </div>
      </div>

      <div
        className={`text-[11px] font-bold tracking-wide ${
          isCrowned ? 'arena-champion-kicker' : 'text-amber-300'
        }`}
      >
        {isAr ? 'المركز الأول · البطل' : '1st Place · Champion'}
      </div>

      {isCrowned && onInspectChampion ? (
        <button
          type="button"
          onClick={onInspectChampion}
          className="text-sm font-extrabold hover:underline truncate block w-full arena-champion-name"
        >
          {championName}
        </button>
      ) : (
        <div
          className={`text-sm font-extrabold truncate ${
            isCrowned ? 'arena-champion-name' : 'text-slate-300 text-xs font-bold'
          }`}
        >
          {championName || (isAr ? 'لم يُحسم بعد' : 'To Be Crowned')}
        </div>
      )}
    </motion.div>
  );
}

/* ============================================================================
   Creative Esports Micro-Animations (GPU Compositor Only)
   ============================================================================ */

export function AnimatedStatValue({
  value,
  className = '',
}: {
  value: number;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState<number>(prefersReduced ? value : 0);
  const fromRef = useRef<number>(prefersReduced ? value : 0);

  useEffect(() => {
    if (prefersReduced) {
      setDisplay(value);
      fromRef.current = value;
      return;
    }
    const startVal = fromRef.current;
    const diff = value - startVal;
    if (diff === 0) {
      setDisplay(value);
      return;
    }
    const duration = 680;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // easeOutExpo
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      const next = Math.round(startVal + diff * eased);
      setDisplay(next);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        fromRef.current = value;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, prefersReduced]);

  return <span className={`tabular-nums ${className}`}>{display}</span>;
}

interface TiltGlowCardProps {
  children: ReactNode;
  className?: string;
  glowColor?: string;
  delay?: number;
}

export function TiltGlowCard({
  children,
  className = '',
  glowColor = 'rgba(34, 211, 238, 0.22)',
  delay = 0,
}: TiltGlowCardProps) {
  const prefersReduced = useReducedMotion();
  const [pointer, setPointer] = useState<{ x: number; y: number; active: boolean }>({
    x: 50,
    y: 50,
    active: false,
  });

  return (
    <motion.div
      initial={prefersReduced ? false : { opacity: 0, y: 14, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.28, delay, ease: [0.16, 1, 0.3, 1] }}
      whileHover={prefersReduced ? undefined : { y: -4 }}
      onPointerMove={(e) => {
        if (prefersReduced) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        setPointer({ x, y, active: true });
      }}
      onPointerLeave={() => setPointer((p) => ({ ...p, active: false }))}
      className={`relative overflow-hidden ${className}`}
    >
      {!prefersReduced && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-200"
          style={{
            opacity: pointer.active ? 1 : 0,
            background: `radial-gradient(240px circle at ${pointer.x}% ${pointer.y}%, ${glowColor}, transparent 70%)`,
          }}
        />
      )}
      <div className="relative z-10 h-full">{children}</div>
    </motion.div>
  );
}

export function LiveArenaTicker({
  tournaments,
  isAr,
  onSelectTournament,
}: {
  tournaments: Tournament[];
  isAr: boolean;
  onSelectTournament?: (id: string) => void;
}) {
  const items =
    tournaments.length > 0
      ? tournaments.map((t) => {
          const left = Math.max(0, t.maxSlots - t.registeredCount);
          const statusTag =
            t.status === 'completed'
              ? isAr
                ? `انتهت · البطل: ${t.winnerName || 'حُسمت'}`
                : `Completed · Winner: ${t.winnerName || 'Crowned'}`
              : t.status === 'ongoing'
              ? isAr
                ? 'جارية الآن LIVE'
                : 'LIVE NOW'
              : left <= 0
              ? isAr
                ? 'مكتمل (Full)'
                : 'Full'
              : t.registrationOpen
              ? isAr
                ? `متاح ${left} مقعد`
                : `${left} slots left`
              : isAr
              ? 'التسجيل مغلق'
              : 'Registration Closed';
          return {
            id: t.id,
            title: t.title,
            mode: t.modeTag,
            prize: t.prizePool,
            statusTag,
            isLive: t.status === 'ongoing',
          };
        })
      : [
          {
            id: 'coming-soon',
            title: isAr ? 'أرينا برو — موسم البطولات الجديد' : 'Arena Pro — New Competitive Season',
            mode: '1v1 · 2v2 · 4v4',
            prize: isAr ? 'قريباً' : 'Soon',
            statusTag: isAr ? 'لسا البطولات جاية' : 'Tournaments Coming Soon',
            isLive: false,
          },
        ];

  return (
    <div
      dir="ltr"
      className="arena-marquee-shell rounded-xl border border-white/[0.08] bg-[#0E1222]/80 backdrop-blur-md py-2 px-2"
    >
      <div className="arena-marquee-track">
        {[0, 1].map((loopIdx) => (
          <div key={loopIdx} className="flex items-center gap-4 px-2 shrink-0">
            {items.map((item, idx) => (
              <button
                key={`${loopIdx}-${item.id}-${idx}`}
                type="button"
                onClick={() => {
                  if (item.id !== 'coming-soon' && onSelectTournament) {
                    onSelectTournament(item.id);
                  }
                }}
                className="group inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[#070811]/85 border border-white/[0.08] hover:border-[#D4FF00]/45 text-xs transition-colors shrink-0"
              >
                {item.isLive ? (
                  <Flame className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Zap className="w-3.5 h-3.5 text-[#D4FF00] shrink-0" />
                )}
                <span className="font-bold text-white group-hover:text-[#D4FF00] transition-colors">
                  {item.title}
                </span>
                <span className="font-mono-num text-[10px] font-bold text-[#F472B6] px-1.5 py-0.5 rounded bg-[#F472B6]/10">
                  {item.mode}
                </span>
                <span className="text-[11px] font-bold text-[#22D3EE]">{item.prize}</span>
                <span className="text-[10px] text-slate-300 font-semibold">· {item.statusTag}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function BotOrbAvatar({ thinking = false }: { thinking?: boolean }) {
  const prefersReduced = useReducedMotion();

  return (
    <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
      {!prefersReduced && (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-2xl p-[1.5px] arena-spin-slow opacity-90"
            style={{
              background:
                'conic-gradient(from 0deg, #D4FF00, #22D3EE, #F02E97, #7C3AED, #D4FF00)',
            }}
          >
            <div className="w-full h-full rounded-[14px] bg-[#070811]" />
          </div>
          <div
            aria-hidden="true"
            className="absolute -inset-1.5 rounded-3xl border border-[#22D3EE]/30 arena-spin-reverse pointer-events-none"
          />
        </>
      )}
      <div
        className={`relative z-10 w-11 h-11 rounded-xl bg-gradient-to-br from-[#22D3EE]/25 via-[#7C3AED]/25 to-[#F02E97]/25 border border-[#22D3EE]/45 flex items-center justify-center ${
          !prefersReduced ? 'arena-bot-float' : ''
        }`}
      >
        {thinking ? (
          <div className="flex items-end gap-0.5 h-4" aria-hidden="true">
            <span
              className="w-1 h-3 rounded-full bg-[#D4FF00] arena-eq-bar"
              style={{ animationDelay: '0ms' }}
            />
            <span
              className="w-1 h-4 rounded-full bg-[#22D3EE] arena-eq-bar"
              style={{ animationDelay: '160ms' }}
            />
            <span
              className="w-1 h-3 rounded-full bg-[#F472B6] arena-eq-bar"
              style={{ animationDelay: '320ms' }}
            />
          </div>
        ) : (
          <Bot className="w-5 h-5 text-[#D4FF00]" />
        )}
      </div>
      <Sparkles
        aria-hidden="true"
        className="w-3.5 h-3.5 text-[#D4FF00] absolute -top-1 -end-1 z-20"
      />
    </div>
  );
}
