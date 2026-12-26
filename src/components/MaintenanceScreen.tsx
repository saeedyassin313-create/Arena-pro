import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { User } from 'firebase/auth';
import { Globe, Loader2, LogIn, LogOut } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { MaintenancePacmanGame } from './MaintenancePacmanGame.tsx';

interface MaintenanceScreenProps {
  user: User | null;
  authReady: boolean;
  displayName?: string;
  endsAtMs?: number;
  durationMs?: number;
  showLeftGame?: boolean;
  isAdminLocked?: boolean;
  onUnlockAdmin?: () => void;
  onGoogleSignIn?: () => Promise<void>;
  onSignOut?: () => Promise<void>;
}

const MAINTENANCE_IMAGE_AR = '/assets/aistudio/maintenance_ar_clean.png';
const MAINTENANCE_IMAGE_EN = '/assets/aistudio/maintenance_en_clean.png';
const MAINTENANCE_CLOCK_PLAQUE = '/assets/aistudio/maintenance_clock_clean.png';

// Classic 7-segment bitmask: a(top), b(tr), c(br), d(bottom), e(bl), f(tl), g(mid)
const DIGIT_SEGMENTS: Record<string, [boolean, boolean, boolean, boolean, boolean, boolean, boolean]> = {
  '0': [true, true, true, true, true, true, false],
  '1': [false, true, true, false, false, false, false],
  '2': [true, true, false, true, true, false, true],
  '3': [true, true, true, true, false, false, true],
  '4': [false, true, true, false, false, true, true],
  '5': [true, false, true, true, false, true, true],
  '6': [true, false, true, true, true, true, true],
  '7': [true, true, true, false, false, false, false],
  '8': [true, true, true, true, true, true, true],
  '9': [true, true, true, true, false, true, true],
};

function SevenSegmentDigit({
  digit,
  color,
  glowColor,
}: {
  digit: string;
  color: string;
  glowColor: string;
}) {
  const segs = DIGIT_SEGMENTS[digit] || DIGIT_SEGMENTS['0'];
  const dim = '#252936';

  return (
    <svg viewBox="0 0 36 62" className="w-full h-full overflow-visible" aria-hidden="true">
      {/* a - top */}
      <polygon
        points="6,2 30,2 26,8 10,8"
        fill={segs[0] ? color : dim}
        style={segs[0] ? { filter: `drop-shadow(0 0 4px ${glowColor})` } : undefined}
      />
      {/* b - top right */}
      <polygon
        points="31,4 34,8 34,27 30,30 27,26 27,9"
        fill={segs[1] ? color : dim}
        style={segs[1] ? { filter: `drop-shadow(0 0 4px ${glowColor})` } : undefined}
      />
      {/* c - bottom right */}
      <polygon
        points="30,32 34,35 34,54 31,58 27,53 27,36"
        fill={segs[2] ? color : dim}
        style={segs[2] ? { filter: `drop-shadow(0 0 4px ${glowColor})` } : undefined}
      />
      {/* d - bottom */}
      <polygon
        points="10,54 26,54 30,60 6,60"
        fill={segs[3] ? color : dim}
        style={segs[3] ? { filter: `drop-shadow(0 0 4px ${glowColor})` } : undefined}
      />
      {/* e - bottom left */}
      <polygon
        points="6,32 9,36 9,53 5,58 2,54 2,35"
        fill={segs[4] ? color : dim}
        style={segs[4] ? { filter: `drop-shadow(0 0 4px ${glowColor})` } : undefined}
      />
      {/* f - top left */}
      <polygon
        points="5,4 9,9 9,26 6,30 2,27 2,8"
        fill={segs[5] ? color : dim}
        style={segs[5] ? { filter: `drop-shadow(0 0 4px ${glowColor})` } : undefined}
      />
      {/* g - middle */}
      <polygon
        points="9,28 27,28 30,31 27,34 9,34 6,31"
        fill={segs[6] ? color : dim}
        style={segs[6] ? { filter: `drop-shadow(0 0 4px ${glowColor})` } : undefined}
      />
    </svg>
  );
}

export function MaintenanceScreen({
  user,
  authReady,
  displayName,
  endsAtMs = 0,
  durationMs = 0,
  showLeftGame = true,
  isAdminLocked = false,
  onUnlockAdmin,
  onGoogleSignIn,
  onSignOut,
}: MaintenanceScreenProps) {
  const { isAr, setLang } = useLanguage();
  const prefersReduced = useReducedMotion();
  const [signingIn, setSigningIn] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hasCountdown = Boolean(endsAtMs && endsAtMs > 0);

  useEffect(() => {
    if (!hasCountdown) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasCountdown]);

  const artworkSrc = isAr ? MAINTENANCE_IMAGE_AR : MAINTENANCE_IMAGE_EN;
  const resolvedUserName = (
    displayName ||
    user?.displayName ||
    user?.email?.split('@')[0] ||
    user?.email ||
    ''
  ).trim();

  const remainingMs = hasCountdown ? Math.max(0, endsAtMs - nowMs) : 0;

  // Dynamic color-shifting thresholds as time approaches zero
  const soonThresholdMs =
    durationMs && durationMs > 0
      ? Math.min(5 * 60_000, Math.max(25_000, durationMs * 0.45))
      : 5 * 60_000;
  const urgentThresholdMs =
    durationMs && durationMs > 0
      ? Math.min(60_000, Math.max(12_000, durationMs * 0.2))
      : 60_000;

  const phase: 'normal' | 'soon' | 'urgent' = !hasCountdown
    ? 'normal'
    : remainingMs <= urgentThresholdMs
    ? 'urgent'
    : remainingMs <= soonThresholdMs
    ? 'soon'
    : 'normal';

  const palette =
    phase === 'urgent'
      ? {
          leftHex: '#FF2E63',
          rightHex: '#D4FF00',
          leftGlow: 'rgba(255,46,99,0.85)',
          rightGlow: 'rgba(212,255,0,0.85)',
          auraClass:
            'from-[#FF2E63]/75 via-[#F97316]/50 to-[#D4FF00]/75',
          ringClass: 'border-[#FF2E63]/80 shadow-[0_0_38px_rgba(255,46,99,0.55),0_0_26px_rgba(212,255,0,0.4)]',
          badgeClass: 'bg-[#FF2E63]/20 border-[#FF2E63]/60 text-[#D4FF00]',
          barGradient: 'from-[#FF2E63] via-[#F97316] to-[#D4FF00]',
          barBorder: 'border-[#FF2E63]/75 shadow-[0_0_24px_rgba(255,46,99,0.35),0_0_20px_rgba(212,255,0,0.24)]',
        }
      : phase === 'soon'
      ? {
          leftHex: '#FACC15',
          rightHex: '#F97316',
          leftGlow: 'rgba(250,204,21,0.85)',
          rightGlow: 'rgba(249,115,22,0.85)',
          auraClass:
            'from-[#FACC15]/60 via-[#F59E0B]/40 to-[#F97316]/60',
          ringClass: 'border-[#FACC15]/70 shadow-[0_0_34px_rgba(250,204,21,0.42),0_0_24px_rgba(249,115,22,0.35)]',
          badgeClass: 'bg-amber-500/20 border-amber-400/55 text-amber-200',
          barGradient: 'from-[#FACC15] via-[#F59E0B] to-[#F97316]',
          barBorder: 'border-[#FACC15]/75 shadow-[0_0_24px_rgba(250,204,21,0.3),0_0_20px_rgba(249,115,22,0.22)]',
        }
      : {
          leftHex: '#22D3EE',
          rightHex: '#F02E97',
          leftGlow: 'rgba(34,211,238,0.85)',
          rightGlow: 'rgba(240,46,151,0.85)',
          auraClass:
            'from-[#22D3EE]/45 via-[#A855F7]/30 to-[#F02E97]/45',
          ringClass: 'border-[#22D3EE]/50 shadow-[0_0_34px_rgba(34,211,238,0.32),0_0_26px_rgba(240,46,151,0.28)]',
          badgeClass: 'bg-[#0E1222]/90 border-[#22D3EE]/45 text-[#22D3EE]',
          barGradient: 'from-[#F02E97] via-[#A855F7] to-[#22D3EE]',
          barBorder: 'border-[#22D3EE]/70 shadow-[0_0_24px_rgba(34,211,238,0.26),0_0_20px_rgba(240,46,151,0.18)]',
        };

  // Compute digits for the 7-segment LED countdown display when a timer is set
  let bigLeft = '00';
  let bigMid = '00';
  let smallSec = '00';
  let bottomLeftTag = 'TIMER';
  let bottomRightTag = 'ARENA';
  let colonBlink = true;

  if (hasCountdown) {
    const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
    const hrs = Math.min(99, Math.floor(totalSec / 3600));
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    bigLeft = String(hrs).padStart(2, '0');
    bigMid = String(mins).padStart(2, '0');
    smallSec = String(secs).padStart(2, '0');
    colonBlink = Math.floor(nowMs / 500) % 2 === 0;

    const endDt = new Date(endsAtMs);
    const endH24 = endDt.getHours();
    const endAmPm = endH24 >= 12 ? 'PM' : 'AM';
    const endH12 = endH24 % 12 || 12;
    const endMin = String(endDt.getMinutes()).padStart(2, '0');
    bottomLeftTag =
      phase === 'urgent' ? 'SOON!' : phase === 'soon' ? 'READY' : 'TIMER';
    bottomRightTag = `${String(endH12).padStart(2, '0')}:${endMin} ${endAmPm}`;
  }

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="relative min-h-screen bg-[#070811] text-[#F8FAFC] flex flex-col justify-between overflow-x-clip"
    >
      {/* Ambient Neon Orbs */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div className="absolute -top-32 start-[-8%] w-[26rem] h-[26rem] rounded-full bg-[#F02E97]/16 blur-3xl arena-orbit-glow" />
        <div
          className="absolute top-1/3 end-[-10%] w-[28rem] h-[28rem] rounded-full bg-[#06B6D4]/16 blur-3xl arena-orbit-glow"
          style={{ animationDelay: '-3.5s' }}
        />
        <div
          className="absolute bottom-[-12%] start-1/4 w-[24rem] h-[24rem] rounded-full bg-[#D4FF00]/10 blur-3xl arena-orbit-glow"
          style={{ animationDelay: '-6s' }}
        />
      </div>

      {/* Top Strip: Brand + User Language Switcher */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl p-[1.5px] arena-gradient-bar-animated shadow-lg shadow-[#F02E97]/20 shrink-0">
            <img
              src="/assets/aistudio/Gemini_Generated_Image_c646y6c646y6c646_31bc66c8.jpeg"
              alt="Arena Pro"
              referrerPolicy="no-referrer"
              className="w-full h-full rounded-[10px] object-cover"
            />
          </div>
          <span className="font-display text-base sm:text-lg font-extrabold tracking-tight text-white flex items-center gap-1.5">
            <span>{isAr ? 'أرينا' : 'ARENA'}</span>
            <span className="px-1.5 py-0.5 rounded-md bg-[#D4FF00] text-[#070811] text-xs font-black leading-none">
              {isAr ? 'برو' : 'PRO'}
            </span>
          </span>
        </div>

        <div className="inline-flex items-center gap-1 bg-[#0E1222] border border-white/10 rounded-xl p-1">
          <Globe className="w-3.5 h-3.5 text-[#22D3EE] ms-1.5" />
          <button
            type="button"
            onClick={() => setLang('ar')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
              isAr ? 'bg-[#D4FF00] text-[#070811]' : 'text-slate-300 hover:text-white'
            }`}
          >
            العربية
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
              !isAr ? 'bg-[#D4FF00] text-[#070811]' : 'text-slate-300 hover:text-white'
            }`}
          >
            EN
          </button>
        </div>
      </header>

      {/* Main Layout: Countdown Clock or Playable Neon PAC-MAN on LEFT when enabled, or Centered Maintenance Logo */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-8 py-5 sm:py-8">
        <div
          dir="ltr"
          className={`w-full mx-auto grid grid-cols-1 items-center gap-7 md:gap-10 lg:gap-14 ${
            hasCountdown
              ? 'max-w-5xl md:grid-cols-[260px_1fr] lg:grid-cols-[295px_1fr]'
              : showLeftGame
              ? 'max-w-5xl md:grid-cols-[345px_1fr] lg:grid-cols-[395px_1fr]'
              : 'max-w-xl'
          }`}
        >
          {/* LEFT SIDE: Digital LED Countdown Clock Plaque when timed, Playable Neon PAC-MAN if enabled, or omitted */}
          {hasCountdown ? (
          <motion.div
            initial={prefersReduced ? false : { opacity: 0, x: -24, scale: 0.96 }}
            animate={
              prefersReduced
                ? { opacity: 1, x: 0, scale: 1 }
                : phase === 'urgent'
                ? { opacity: 1, x: 0, scale: [1, 1.022, 1] }
                : { opacity: 1, x: 0, scale: 1 }
            }
            transition={
              phase === 'urgent' && !prefersReduced
                ? {
                    opacity: { duration: 0.45 },
                    x: { duration: 0.45 },
                    scale: { duration: 0.9, repeat: Infinity, ease: 'easeInOut' },
                  }
                : { duration: 0.45, ease: [0.16, 1, 0.3, 1] }
            }
            className="mx-auto md:mx-0 flex flex-col items-center gap-3 w-[225px] sm:w-[255px] md:w-full"
          >
            <div className="relative w-full aspect-[554/1020]">
              {/* Dynamic Color-Shifting Outer Neon Aura */}
              <motion.div
                aria-hidden="true"
                animate={
                  prefersReduced
                    ? undefined
                    : {
                        opacity: phase === 'urgent' ? [0.65, 1, 0.65] : [0.4, 0.72, 0.4],
                      }
                }
                transition={{
                  duration: phase === 'urgent' ? 0.85 : 2.6,
                  repeat: Infinity,
                  ease: 'easeInOut',
                }}
                className={`pointer-events-none absolute -inset-3 rounded-[30px] bg-gradient-to-b ${palette.auraClass} blur-xl transition-colors duration-700`}
              />

              {/* Colored Outer Border Accent that Shifts with Remaining Time */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 rounded-[22px] border-2 transition-all duration-700 ${palette.ringClass}`}
              />

              {/* Clean Clock Plaque Artwork */}
              <img
                src={MAINTENANCE_CLOCK_PLAQUE}
                alt={isAr ? 'ساعة العد التنازلي' : 'Maintenance Countdown Clock'}
                className="relative z-10 w-full h-full object-contain select-none rounded-[20px]"
              />

              {/* Live 7-Segment LED Screen Positioned Inside Recessed Plaque Display */}
              <div
                dir="ltr"
                className="absolute z-20 flex flex-col justify-between px-[3.2%] py-[2%] select-none overflow-hidden rounded-lg"
                style={{
                  left: '11.01%',
                  width: '77.98%',
                  top: '6.67%',
                  height: '20.20%',
                }}
              >
                {/* Top Row: HH : MM + SS */}
                <div className="flex items-end justify-center gap-[3%] h-[68%] pt-[2%]">
                  {/* Hours / First 2 Digits */}
                  <div className="flex items-center gap-[5%] h-full w-[31%]">
                    <div className="w-[47%] h-full">
                      <SevenSegmentDigit
                        digit={bigLeft[0]}
                        color={palette.leftHex}
                        glowColor={palette.leftGlow}
                      />
                    </div>
                    <div className="w-[47%] h-full">
                      <SevenSegmentDigit
                        digit={bigLeft[1]}
                        color={palette.leftHex}
                        glowColor={palette.leftGlow}
                      />
                    </div>
                  </div>

                  {/* Blinking Colon */}
                  <div className="flex flex-col justify-center gap-[18%] h-[70%] w-[4%] items-center">
                    <span
                      className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full transition-opacity duration-150"
                      style={{
                        backgroundColor: palette.leftHex,
                        boxShadow: `0 0 8px ${palette.leftGlow}`,
                        opacity: colonBlink ? 1 : 0.2,
                      }}
                    />
                    <span
                      className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full transition-opacity duration-150"
                      style={{
                        backgroundColor: palette.rightHex,
                        boxShadow: `0 0 8px ${palette.rightGlow}`,
                        opacity: colonBlink ? 1 : 0.2,
                      }}
                    />
                  </div>

                  {/* Minutes / Middle 2 Digits */}
                  <div className="flex items-center gap-[5%] h-full w-[31%]">
                    <div className="w-[47%] h-full">
                      <SevenSegmentDigit
                        digit={bigMid[0]}
                        color={palette.rightHex}
                        glowColor={palette.rightGlow}
                      />
                    </div>
                    <div className="w-[47%] h-full">
                      <SevenSegmentDigit
                        digit={bigMid[1]}
                        color={palette.rightHex}
                        glowColor={palette.rightGlow}
                      />
                    </div>
                  </div>

                  {/* Seconds / Compact Right 2 Digits */}
                  <div className="flex items-center gap-[6%] h-[62%] w-[21%] mb-[2%]">
                    <div className="w-[47%] h-full">
                      <SevenSegmentDigit
                        digit={smallSec[0]}
                        color={palette.rightHex}
                        glowColor={palette.rightGlow}
                      />
                    </div>
                    <div className="w-[47%] h-full">
                      <SevenSegmentDigit
                        digit={smallSec[1]}
                        color={palette.rightHex}
                        glowColor={palette.rightGlow}
                      />
                    </div>
                  </div>
                </div>

                {/* Bottom Row Inside LED Screen */}
                <div className="flex items-center justify-between px-[4%] pb-[1%] font-mono-num text-[10px] sm:text-xs font-black tracking-wider">
                  <span
                    style={{
                      color: palette.leftHex,
                      textShadow: `0 0 8px ${palette.leftGlow}`,
                    }}
                  >
                    {bottomLeftTag}
                  </span>
                  <span
                    style={{
                      color: palette.rightHex,
                      textShadow: `0 0 8px ${palette.rightGlow}`,
                    }}
                  >
                    {bottomRightTag}
                  </span>
                </div>
              </div>
            </div>

            {/* Dynamic Status Label Under Clock Plaque */}
            <div
              dir={isAr ? 'rtl' : 'ltr'}
              className={`px-3 py-1.5 rounded-xl border text-[11px] font-black tracking-wide transition-colors duration-500 text-center ${palette.badgeClass}`}
            >
              {phase === 'urgent'
                ? isAr
                  ? 'ثوانٍ قليلة وسيتم فتح الموقع!'
                  : 'Opening in seconds!'
                : phase === 'soon'
                ? isAr
                  ? 'اقترب وقت إعادة فتح الموقع'
                  : 'Reopening Very Soon'
                : isAr
                ? 'العد التنازلي لإعادة الفتح'
                : 'Countdown to Reopen'}
            </div>
          </motion.div>
          ) : showLeftGame ? (
            <motion.div
              initial={prefersReduced ? false : { opacity: 0, x: -24, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="mx-auto md:mx-0 w-full max-w-[390px]"
            >
              <MaintenancePacmanGame isAr={isAr} />
            </motion.div>
          ) : null}

          {/* RIGHT SIDE: Transparent Animated Maintenance Emblem + Live Neon Loading Bar */}
          <motion.div
            dir={isAr ? 'rtl' : 'ltr'}
            initial={prefersReduced ? false : { opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md mx-auto flex flex-col items-center text-center"
          >
            {/* Floating Transparent Artwork */}
            <div className="relative w-full max-w-[330px] sm:max-w-[380px] flex items-center justify-center">
              <motion.div
                aria-hidden="true"
                animate={
                  prefersReduced
                    ? undefined
                    : {
                        opacity: [0.35, 0.65, 0.35],
                        scale: [0.95, 1.05, 0.95],
                      }
                }
                transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
                className={`pointer-events-none absolute inset-8 rounded-full bg-gradient-to-tr ${palette.auraClass} blur-3xl transition-colors duration-700`}
              />
              <motion.img
                key={artworkSrc}
                src={artworkSrc}
                alt={isAr ? 'أرينا برو — تحت الصيانة' : 'Arena Pro — Under Maintenance'}
                animate={
                  prefersReduced
                    ? undefined
                    : {
                        y: [0, -10, 0],
                        scale: [1, 1.018, 1],
                      }
                }
                transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
                className="relative z-10 w-full h-auto object-contain select-none drop-shadow-[0_0_30px_rgba(34,211,238,0.28)] drop-shadow-[0_12px_28px_rgba(240,46,151,0.24)]"
              />
            </div>

            {/* Live Animated Neon Progress Bar & Pulsing Loading Label */}
            <div className="mt-4 w-full max-w-[310px] sm:max-w-[340px] space-y-2.5">
              <div
                dir="ltr"
                className={`relative h-5 w-full rounded-xl bg-[#0B0F1F]/95 border-2 p-1 overflow-hidden transition-colors duration-700 ${palette.barBorder}`}
              >
                <motion.div
                  animate={
                    prefersReduced
                      ? { x: '0%' }
                      : {
                          x: ['-65%', '120%'],
                        }
                  }
                  transition={{
                    duration: phase === 'urgent' ? 1.1 : 1.75,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  }}
                  className={`h-full w-[58%] rounded-lg bg-gradient-to-r ${palette.barGradient} shadow-[0_0_14px_rgba(34,211,238,0.75)] relative overflow-hidden`}
                >
                  <div
                    className="absolute inset-0 opacity-35"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(-60deg, transparent 0 8px, rgba(7,8,17,0.55) 8px 13px)',
                    }}
                  />
                </motion.div>
              </div>

              <div className="flex items-center justify-center gap-1.5 text-sm sm:text-base font-display font-black tracking-widest uppercase">
                <motion.span
                  animate={prefersReduced ? undefined : { opacity: [0.65, 1, 0.65] }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
                  className={`bg-gradient-to-r ${palette.barGradient} bg-clip-text text-transparent drop-shadow-[0_0_12px_rgba(34,211,238,0.45)]`}
                >
                  {isAr ? 'جاري التحميل' : 'LOADING'}
                </motion.span>
                <span
                  className="inline-flex items-center gap-0.5"
                  style={{ color: palette.leftHex }}
                  aria-hidden="true"
                >
                  {[0, 1, 2].map((dot) => (
                    <motion.span
                      key={dot}
                      animate={
                        prefersReduced
                          ? undefined
                          : {
                              opacity: [0.2, 1, 0.2],
                              y: [0, -2, 0],
                            }
                      }
                      transition={{
                        duration: 1.05,
                        repeat: Infinity,
                        delay: dot * 0.2,
                        ease: 'easeInOut',
                      }}
                    >
                      .
                    </motion.span>
                  ))}
                </span>
              </div>
            </div>

            <p className="mt-3 max-w-md px-2 text-xs sm:text-sm text-slate-300/90 leading-relaxed">
              {isAr
                ? 'نقوم ببعض التحديثات السريعة لتحسين أداء البطولات وتجربة اللعب. سنعود للعمل خلال وقت قصير!'
                : 'We are performing quick upgrades to improve tournament speed and match experience. Back online shortly!'}
            </p>
          </motion.div>
        </div>
      </main>

      {/* Bottom Plain Sign-In / Signed-In User + Sign Out */}
      <footer className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 pb-6 flex flex-col sm:flex-row items-center justify-center gap-3">
        {isAdminLocked && onUnlockAdmin ? (
          <button
            type="button"
            onClick={onUnlockAdmin}
            className="min-h-[42px] px-5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-black flex items-center gap-2 shadow-lg transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>{isAr ? 'تسجيل الدخول' : 'Sign In'}</span>
          </button>
        ) : !authReady ? (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{isAr ? 'جاري التحميل...' : 'Loading...'}</span>
          </div>
        ) : user ? (
          <div className="flex flex-wrap items-center justify-center gap-2.5 bg-[#0E1222]/95 border border-white/15 rounded-xl px-3.5 py-2 text-xs shadow-lg">
            <div className="flex items-center gap-2 min-w-0 max-w-[200px]">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={resolvedUserName || (isAr ? 'صورة المستخدم' : 'User avatar')}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-lg object-cover border border-white/20 shrink-0"
                />
              ) : (
                <div className="w-7 h-7 rounded-lg bg-[#7C3AED]/25 border border-[#F02E97]/50 text-[#D4FF00] text-xs font-black flex items-center justify-center shrink-0">
                  {(resolvedUserName || (isAr ? 'م' : 'U')).charAt(0).toUpperCase()}
                </div>
              )}
              <span className="font-bold text-slate-100 truncate">
                {resolvedUserName || user.email}
              </span>
            </div>
            {onSignOut && (
              <button
                type="button"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  try {
                    await onSignOut();
                  } finally {
                    setSigningOut(false);
                  }
                }}
                className="min-h-[34px] px-3 py-1.5 rounded-lg border border-white/15 hover:border-[#F02E97]/60 bg-[#141930] hover:bg-[#1B2240] text-slate-200 hover:text-pink-200 font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                {signingOut ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F02E97]" />
                ) : (
                  <LogOut className="w-3.5 h-3.5 text-[#F02E97]" />
                )}
                <span>{isAr ? 'تسجيل الخروج' : 'Sign Out'}</span>
              </button>
            )}
          </div>
        ) : (
          onGoogleSignIn && (
            <button
              type="button"
              disabled={signingIn}
              onClick={async () => {
                setSigningIn(true);
                try {
                  await onGoogleSignIn();
                } finally {
                  setSigningIn(false);
                }
              }}
              className="min-h-[40px] px-5 rounded-xl bg-[#0E1222] hover:bg-[#151B33] border border-white/15 hover:border-[#22D3EE]/50 text-slate-200 hover:text-white text-xs font-bold flex items-center gap-2 transition-colors"
            >
              {signingIn ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#22D3EE]" />
              ) : (
                <LogIn className="w-3.5 h-3.5 text-[#22D3EE]" />
              )}
              <span>{isAr ? 'تسجيل الدخول' : 'Sign In'}</span>
            </button>
          )
        )}
      </footer>
    </div>
  );
}
