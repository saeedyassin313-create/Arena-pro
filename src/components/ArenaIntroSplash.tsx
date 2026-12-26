import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

interface ArenaIntroSplashProps {
  isAr: boolean;
  onComplete: () => void;
}

interface IntroLetter {
  id: string;
  char: string;
  group: 'arena' | 'pro';
  fromX: number;
  fromY: number;
  fromRotate: number;
  convergeX: number;
  convergeY: number;
  delay: number;
}

const INTRO_LETTERS: IntroLetter[] = [
  { id: 'a1', char: 'A', group: 'arena', fromX: -260, fromY: -175, fromRotate: -40, convergeX: 112, convergeY: 0, delay: 0.02 },
  { id: 'r1', char: 'R', group: 'arena', fromX: 85, fromY: -225, fromRotate: 28, convergeX: 64, convergeY: 0, delay: 0.08 },
  { id: 'e1', char: 'E', group: 'arena', fromX: -205, fromY: 185, fromRotate: -32, convergeX: 18, convergeY: 0, delay: 0.14 },
  { id: 'n1', char: 'N', group: 'arena', fromX: 255, fromY: -145, fromRotate: 36, convergeX: -28, convergeY: 0, delay: 0.2 },
  { id: 'a2', char: 'A', group: 'arena', fromX: -35, fromY: 235, fromRotate: 22, convergeX: -74, convergeY: 0, delay: 0.26 },
  { id: 'p1', char: 'P', group: 'pro', fromX: -295, fromY: 18, fromRotate: -26, convergeX: -124, convergeY: 0, delay: 0.32 },
  { id: 'r2', char: 'R', group: 'pro', fromX: 235, fromY: 170, fromRotate: -34, convergeX: -164, convergeY: 0, delay: 0.38 },
  { id: 'o1', char: 'O', group: 'pro', fromX: 295, fromY: -22, fromRotate: 42, convergeX: -204, convergeY: 0, delay: 0.44 },
];

type SplashPhase = 'assemble' | 'converge' | 'fadeout';

export function ArenaIntroSplash({ isAr, onComplete }: ArenaIntroSplashProps) {
  const prefersReduced = useReducedMotion();
  const [phase, setPhase] = useState<SplashPhase>(prefersReduced ? 'converge' : 'assemble');
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    if (prefersReduced) {
      const t1 = window.setTimeout(() => setPhase('fadeout'), 450);
      const t2 = window.setTimeout(() => onComplete(), 1050);
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }

    const tConverge = window.setTimeout(() => setPhase('converge'), 1180);
    const tFade = window.setTimeout(() => setPhase('fadeout'), 2200);
    const tDone = window.setTimeout(() => onComplete(), 3120);

    return () => {
      window.clearTimeout(tConverge);
      window.clearTimeout(tFade);
      window.clearTimeout(tDone);
    };
  }, [prefersReduced, onComplete]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPhase('fadeout');
        window.setTimeout(onComplete, 260);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onComplete]);

  const isConverging = phase === 'converge' || phase === 'fadeout';
  const isFadingOut = phase === 'fadeout';

  const arenaLetters = INTRO_LETTERS.filter((l) => l.group === 'arena');
  const proLetters = INTRO_LETTERS.filter((l) => l.group === 'pro');

  return (
    <motion.div
      initial={{ opacity: 1 }}
      animate={{ opacity: isFadingOut ? 0 : 1 }}
      transition={{ duration: isFadingOut ? 0.9 : 0.25, ease: [0.22, 1, 0.36, 1] }}
      onClick={() => {
        if (!isFadingOut) {
          setPhase('fadeout');
          window.setTimeout(onComplete, 420);
        }
      }}
      role="presentation"
      aria-label={isAr ? 'شاشة افتتاح أرينا برو' : 'Arena Pro Intro'}
      className={`fixed inset-0 z-[100] bg-[#070811] flex items-center justify-center overflow-hidden select-none ${
        isFadingOut ? 'pointer-events-none' : 'cursor-pointer'
      }`}
    >
      {/* Ambient Radial Neon Glow */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <motion.div
          animate={{
            scale: isConverging ? [0.95, 1.18, 1.05] : [0.85, 1.05],
            opacity: isFadingOut ? 0 : isConverging ? 0.5 : 0.28,
          }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[30rem] h-[30rem] rounded-full bg-[radial-gradient(circle,rgba(212,255,0,0.22)_0%,rgba(34,211,238,0.16)_38%,rgba(240,46,151,0.12)_65%,transparent_75%)] blur-3xl"
        />
      </div>

      {/* Central Stage */}
      <div className="relative flex flex-col items-center justify-center w-full max-w-2xl px-6 min-h-[260px]">
        {/* Stage 1 & 2a: Scattered Letters flying in to form ARENA PRO, then converging into the logo */}
        {!prefersReduced && (
          <div
            dir="ltr"
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
          >
            <div className="flex items-center justify-center gap-3 sm:gap-5">
              {/* ARENA letters */}
              <div className="flex items-center gap-1 sm:gap-2">
                {arenaLetters.map((item) => (
                  <motion.span
                    key={item.id}
                    initial={{
                      x: item.fromX,
                      y: item.fromY,
                      rotate: item.fromRotate,
                      scale: 0.42,
                      opacity: 0,
                    }}
                    animate={
                      isConverging
                        ? {
                            x: item.convergeX,
                            y: item.convergeY,
                            rotate: 0,
                            scale: 0.28,
                            opacity: 0,
                            filter: 'blur(6px)',
                          }
                        : {
                            x: 0,
                            y: 0,
                            rotate: 0,
                            scale: 1,
                            opacity: 1,
                            filter: 'blur(0px)',
                          }
                    }
                    transition={
                      isConverging
                        ? { duration: 0.5, ease: [0.4, 0, 0.2, 1] }
                        : {
                            type: 'spring',
                            stiffness: 155,
                            damping: 17,
                            mass: 0.85,
                            delay: item.delay,
                          }
                    }
                    className="inline-block font-display text-4xl sm:text-6xl font-black tracking-tight text-white drop-shadow-[0_0_22px_rgba(34,211,238,0.45)]"
                  >
                    {item.char}
                  </motion.span>
                ))}
              </div>

              {/* PRO letters */}
              <div className="flex items-center gap-1 sm:gap-1.5 px-2.5 py-1 rounded-xl">
                {proLetters.map((item) => (
                  <motion.span
                    key={item.id}
                    initial={{
                      x: item.fromX,
                      y: item.fromY,
                      rotate: item.fromRotate,
                      scale: 0.42,
                      opacity: 0,
                    }}
                    animate={
                      isConverging
                        ? {
                            x: item.convergeX,
                            y: item.convergeY,
                            rotate: 0,
                            scale: 0.28,
                            opacity: 0,
                            filter: 'blur(6px)',
                          }
                        : {
                            x: 0,
                            y: 0,
                            rotate: 0,
                            scale: 1,
                            opacity: 1,
                            filter: 'blur(0px)',
                          }
                    }
                    transition={
                      isConverging
                        ? { duration: 0.5, ease: [0.4, 0, 0.2, 1] }
                        : {
                            type: 'spring',
                            stiffness: 155,
                            damping: 17,
                            mass: 0.85,
                            delay: item.delay,
                          }
                    }
                    className="inline-block font-display text-4xl sm:text-6xl font-black tracking-tight text-[#D4FF00] drop-shadow-[0_0_24px_rgba(212,255,0,0.55)]"
                  >
                    {item.char}
                  </motion.span>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Stage 2b: Official Transparent Logo Formed in Center */}
        <motion.div
          initial={prefersReduced ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.45 }}
          animate={
            isConverging
              ? {
                  opacity: isFadingOut ? 0 : 1,
                  scale: isFadingOut ? 1.06 : 1,
                }
              : { opacity: 0, scale: 0.45 }
          }
          transition={{
            duration: isFadingOut ? 0.8 : 0.65,
            delay: !prefersReduced && phase === 'converge' ? 0.14 : 0,
            ease: [0.16, 1, 0.3, 1],
          }}
          className="relative flex flex-col items-center justify-center"
        >
          {/* Subtle burst ring as letters merge into logo */}
          {!prefersReduced && phase === 'converge' && (
            <motion.div
              aria-hidden="true"
              initial={{ scale: 0.55, opacity: 0.85 }}
              animate={{ scale: 1.45, opacity: 0 }}
              transition={{ duration: 0.85, ease: [0.16, 1, 0.3, 1] }}
              className="absolute w-44 h-44 sm:w-56 sm:h-56 rounded-full border-2 border-[#D4FF00]/60 pointer-events-none"
            />
          )}

          {logoError ? (
            <div dir="ltr" className="font-display text-4xl sm:text-5xl font-black tracking-tight flex items-center gap-2">
              <span className="text-white">ARENA</span>
              <span className="px-2.5 py-1 rounded-xl bg-[#D4FF00] text-[#070811]">PRO</span>
            </div>
          ) : (
            <img
              src="/assets/aistudio/arena_pro_bottom_logo.png"
              alt="ARENA PRO"
              referrerPolicy="no-referrer"
              onError={() => setLogoError(true)}
              className="w-56 sm:w-72 md:w-80 h-auto object-contain drop-shadow-[0_14px_40px_rgba(34,211,238,0.28)]"
            />
          )}
        </motion.div>
      </div>
    </motion.div>
  );
}
