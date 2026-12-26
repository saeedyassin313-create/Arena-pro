import { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Gamepad2, RotateCcw, Sparkles } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';

interface PacManComingSoonProps {
  title?: string;
  subtitle?: string;
  compact?: boolean;
}

const FONT_5X7: Record<string, string[]> = {
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  ' ': ['00', '00', '00', '00', '00', '00', '00'],
};

interface DotPixel {
  col: number;
  row: number;
  word: 'COMING' | 'SOON';
}

function buildComingSoonPixels(): { pixels: DotPixel[]; totalCols: number } {
  const phrase = 'COMING SOON';
  const pixels: DotPixel[] = [];
  let cursorCol = 0;

  for (let i = 0; i < phrase.length; i++) {
    const ch = phrase[i];
    const glyph = FONT_5X7[ch] || FONT_5X7[' '];
    const width = glyph[0].length;
    const word: 'COMING' | 'SOON' = i < 6 ? 'COMING' : 'SOON';

    for (let r = 0; r < glyph.length; r++) {
      for (let c = 0; c < width; c++) {
        if (glyph[r][c] === '1') {
          pixels.push({ col: cursorCol + c, row: r, word });
        }
      }
    }
    cursorCol += width + (ch === ' ' ? 1 : 1);
  }

  return { pixels, totalCols: cursorCol - 1 };
}

const COMING_SOON_MAP = buildComingSoonPixels();

const GHOST_COLORS = [
  { name: 'Blinky', body: '#FF2A54' },
  { name: 'Pinky', body: '#F02E97' },
  { name: 'Inky', body: '#22D3EE' },
  { name: 'Clyde', body: '#F59E0B' },
];

// Simple 15x9 arcade maze for optional playable mode (1 = wall, 0 = dot, 2 = power, 3 = empty center)
const PLAY_MAZE_TEMPLATE = [
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  [1, 2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 2, 1],
  [1, 0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 1, 0, 1, 1, 3, 3, 3, 1, 1, 0, 1, 0, 1],
  [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
  [1, 0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1],
  [1, 2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 2, 1],
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
];

type Dir = 'left' | 'right' | 'up' | 'down';

function dirToVec(dir: Dir): { dx: number; dy: number } {
  switch (dir) {
    case 'left':
      return { dx: -1, dy: 0 };
    case 'right':
      return { dx: 1, dy: 0 };
    case 'up':
      return { dx: 0, dy: -1 };
    case 'down':
      return { dx: 0, dy: 1 };
  }
}

const PLAYER_PACMEN = [
  { label: 'P1', body: '#D4FF00', glow: 'rgba(212, 255, 0, 0.7)' },
  { label: 'P2', body: '#22D3EE', glow: 'rgba(34, 211, 238, 0.7)' },
  { label: 'P3', body: '#F02E97', glow: 'rgba(240, 46, 151, 0.7)' },
  { label: 'P4', body: '#F59E0B', glow: 'rgba(245, 158, 11, 0.7)' },
];

function drawPacMan(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  angleRad: number,
  mouthOpenRatio: number,
  glowColor = 'rgba(212, 255, 0, 0.55)',
  bodyColor = '#D4FF00',
  playerTag?: string
) {
  ctx.save();
  ctx.translate(x, y);

  if (playerTag) {
    ctx.fillStyle = bodyColor;
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(playerTag, 0, -radius - 4);
  }

  ctx.rotate(angleRad);

  const mouth = Math.max(0.05, mouthOpenRatio * 0.62);
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 12;
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, radius, mouth, Math.PI * 2 - mouth);
  ctx.closePath();
  ctx.fill();

  // Arcade eye
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#070811';
  ctx.beginPath();
  ctx.arc(radius * 0.14, -radius * 0.45, Math.max(1.8, radius * 0.14), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawGhost(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  dir: Dir,
  timeSec: number,
  frightened = false,
  flashing = false
) {
  ctx.save();
  ctx.translate(x, y);

  const bodyColor = frightened
    ? flashing && Math.floor(timeSec * 8) % 2 === 0
      ? '#E2E8F0'
      : '#2563EB'
    : color;

  ctx.shadowColor = frightened ? 'rgba(59, 130, 246, 0.55)' : color;
  ctx.shadowBlur = 10;
  ctx.fillStyle = bodyColor;

  const w = radius * 1.95;
  const h = radius * 2.0;
  const left = -w / 2;
  const top = -h / 2;
  const bottom = h / 2;

  ctx.beginPath();
  ctx.arc(0, top + radius * 0.92, w / 2, Math.PI, 0, false);
  ctx.lineTo(left + w, bottom - radius * 0.2);

  // Animated wavy skirt
  const waveShift = Math.sin(timeSec * 14) * 1.4;
  const feetCount = 3;
  const footW = w / feetCount;
  for (let i = feetCount; i > 0; i--) {
    const fx2 = left + i * footW;
    const fx1 = left + (i - 1) * footW;
    const midX = (fx1 + fx2) / 2;
    ctx.quadraticCurveTo(midX, bottom + (i % 2 === 0 ? 2 : -2) + waveShift * 0.4, fx1, bottom - radius * 0.16);
  }
  ctx.closePath();
  ctx.fill();

  ctx.shadowBlur = 0;

  if (frightened) {
    const eyeColor = flashing && Math.floor(timeSec * 8) % 2 === 0 ? '#EF4444' : '#F8FAFC';
    ctx.fillStyle = eyeColor;
    ctx.beginPath();
    ctx.arc(-radius * 0.34, -radius * 0.14, radius * 0.18, 0, Math.PI * 2);
    ctx.arc(radius * 0.34, -radius * 0.14, radius * 0.18, 0, Math.PI * 2);
    ctx.fill();

    // Wavy scared mouth
    ctx.strokeStyle = eyeColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-radius * 0.45, radius * 0.32);
    ctx.lineTo(-radius * 0.2, radius * 0.18);
    ctx.lineTo(0, radius * 0.32);
    ctx.lineTo(radius * 0.2, radius * 0.18);
    ctx.lineTo(radius * 0.45, radius * 0.32);
    ctx.stroke();
  } else {
    const look = dirToVec(dir);
    const pupilOffsetX = look.dx * radius * 0.14;
    const pupilOffsetY = look.dy * radius * 0.14;

    // White eyes
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.ellipse(-radius * 0.34, -radius * 0.15, radius * 0.26, radius * 0.31, 0, 0, Math.PI * 2);
    ctx.ellipse(radius * 0.34, -radius * 0.15, radius * 0.26, radius * 0.31, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pupils
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(-radius * 0.34 + pupilOffsetX, -radius * 0.15 + pupilOffsetY, radius * 0.13, 0, Math.PI * 2);
    ctx.arc(radius * 0.34 + pupilOffsetX, -radius * 0.15 + pupilOffsetY, radius * 0.13, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function PacManComingSoon({ title, subtitle, compact = false }: PacManComingSoonProps) {
  const { isAr } = useLanguage();
  const prefersReduced = useReducedMotion();
  const tabId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 680, h: compact ? 250 : 280 });
  const [mode, setMode] = useState<'show' | 'play'>('show');
  const [playScore, setPlayScore] = useState(0);
  const [playPhase, setPlayPhase] = useState<'playing' | 'won' | 'caught'>('playing');
  const [cycleStage, setCycleStage] = useState<'chase' | 'power' | 'forming' | 'ready'>('chase');

  const inputDirRef = useRef<Dir>('right');
  const [playNonce, setPlayNonce] = useState(0);
  const reverseChaseRef = useRef(false);
  const burstEffectRef = useRef<{ x: number; y: number; startedAt: number } | null>(null);

  // Interactive Auto-Chase Show: Players appear as colored Pac-Man characters chasing each other around the "COMING SOON" center!
  useEffect(() => {
    if (mode !== 'show') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const updateSize = () => {
      const w = Math.max(260, Math.round(canvas.clientWidth));
      const h = Math.max(190, Math.round(canvas.clientHeight));
      sizeRef.current = { w, h };
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(canvas);

    let rafId = 0;
    const startTime = performance.now();
    const CYCLE_DURATION = 12.0; // seconds per full loop

    const render = (now: number) => {
      const { w: LOGICAL_W, h: LOGICAL_H } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const targetW = Math.round(LOGICAL_W * dpr);
      const targetH = Math.round(LOGICAL_H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const elapsed = prefersReduced ? 11.5 : ((now - startTime) / 1000) % CYCLE_DURATION;

      // Determine current story stage cleanly
      if (elapsed < 4.0) {
        setCycleStage((prev) => (prev === 'chase' ? prev : 'chase'));
      } else if (elapsed < 7.6) {
        setCycleStage((prev) => (prev === 'power' ? prev : 'power'));
      } else if (elapsed < 10.6) {
        setCycleStage((prev) => (prev === 'forming' ? prev : 'forming'));
      } else {
        setCycleStage((prev) => (prev === 'ready' ? prev : 'ready'));
      }

      // 1. Background
      ctx.fillStyle = '#070811';
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

      // Subtle arcade grid lines
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.05)';
      ctx.lineWidth = 1;
      for (let gx = 24; gx < LOGICAL_W; gx += 36) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, LOGICAL_H);
        ctx.stroke();
      }
      for (let gy = 24; gy < LOGICAL_H; gy += 36) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(LOGICAL_W, gy);
        ctx.stroke();
      }

      const isNarrow = LOGICAL_W < 460;
      const padX = isNarrow ? 12 : 22;
      const padY = isNarrow ? 12 : 16;
      const topTrackY = isNarrow ? 34 : 40;
      const botTrackY = LOGICAL_H - (isNarrow ? 34 : 40);
      const leftTrackX = padX + (isNarrow ? 20 : 26);
      const rightTrackX = LOGICAL_W - padX - (isNarrow ? 20 : 26);

      ctx.strokeStyle = '#22D3EE';
      ctx.lineWidth = isNarrow ? 2 : 2.5;
      ctx.shadowColor = 'rgba(34, 211, 238, 0.4)';
      ctx.shadowBlur = 8;
      ctx.strokeRect(padX, padY, LOGICAL_W - padX * 2, LOGICAL_H - padY * 2);

      // Inner neon frame around the "COMING SOON" center sign
      const innerInsetX = padX + (isNarrow ? 40 : 54);
      const innerInsetY = isNarrow ? 56 : 68;
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
      ctx.lineWidth = 2;
      ctx.shadowBlur = 4;
      ctx.beginPath();
      ctx.roundRect(innerInsetX, innerInsetY, LOGICAL_W - innerInsetX * 2, LOGICAL_H - innerInsetY * 2, 12);
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Perimeter loop path helper so Pac-Man players continuously chase each other around "COMING SOON"
      const topLen = rightTrackX - leftTrackX;
      const sideLen = botTrackY - topTrackY;
      const totalPerimeter = topLen * 2 + sideLen * 2;

      const samplePerimeter = (distInput: number, reversed: boolean) => {
        const d = ((distInput % totalPerimeter) + totalPerimeter) % totalPerimeter;
        let x = leftTrackX;
        let y = topTrackY;
        let angle = 0;
        if (d < topLen) {
          x = leftTrackX + d;
          y = topTrackY;
          angle = reversed ? Math.PI : 0;
        } else if (d < topLen + sideLen) {
          x = rightTrackX;
          y = topTrackY + (d - topLen);
          angle = reversed ? -Math.PI / 2 : Math.PI / 2;
        } else if (d < topLen * 2 + sideLen) {
          x = rightTrackX - (d - (topLen + sideLen));
          y = botTrackY;
          angle = reversed ? 0 : Math.PI;
        } else {
          x = leftTrackX;
          y = botTrackY - (d - (topLen * 2 + sideLen));
          angle = reversed ? Math.PI / 2 : -Math.PI / 2;
        }
        return { x, y, angle };
      };

      // Perimeter glowing pellets
      const perimeterPellets = 38;
      for (let i = 0; i < perimeterPellets; i++) {
        const pt = samplePerimeter((i / perimeterPellets) * totalPerimeter, false);
        const isPower = i % 9 === 0;
        ctx.fillStyle = isPower ? '#D4FF00' : 'rgba(248, 250, 252, 0.55)';
        const r = isPower ? 4.4 + Math.sin(now * 0.008 + i) * 1.1 : 2.2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. ALWAYS keep "COMING SOON" glowing in the center!
      const maxMatrixW = LOGICAL_W - (innerInsetX + (isNarrow ? 14 : 24)) * 2;
      const maxMatrixH = LOGICAL_H - innerInsetY * 2 - (isNarrow ? 22 : 28);
      const cellSize = Math.min(maxMatrixW / COMING_SOON_MAP.totalCols, maxMatrixH / 7);
      const matrixW = cellSize * COMING_SOON_MAP.totalCols;
      const matrixH = cellSize * 7;
      const matrixOriginX = (LOGICAL_W - matrixW) / 2;
      const matrixOriginY = (LOGICAL_H - matrixH) / 2;

      const sweepActive = elapsed >= 7.6 && elapsed < 10.6;
      const formProgress = sweepActive ? Math.min(1, (elapsed - 7.6) / 2.7) : 1;
      const sweepX = matrixOriginX - 30 + formProgress * (matrixW + 85);

      COMING_SOON_MAP.pixels.forEach((pxDot) => {
        const dotX = matrixOriginX + pxDot.col * cellSize + cellSize * 0.5;
        const dotY = matrixOriginY + pxDot.row * cellSize + cellSize * 0.5;
        const isComing = pxDot.word === 'COMING';
        const waveBoost = sweepActive && Math.abs(dotX - sweepX) < 34 ? 1.25 : 1;
        const pulse = (0.86 + Math.sin(now * 0.006 + pxDot.col * 0.2) * 0.14) * waveBoost;

        ctx.fillStyle = isComing ? '#D4FF00' : '#22D3EE';
        ctx.shadowColor = isComing ? 'rgba(212, 255, 0, 0.65)' : 'rgba(34, 211, 238, 0.7)';
        ctx.shadowBlur = sweepActive ? 8 : 5;
        ctx.beginPath();
        ctx.arc(dotX, dotY, Math.max(1.5, cellSize * 0.36 * pulse), 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      });

      // 4. Multiple Players rendered as Pac-Man characters chasing each other around "COMING SOON"!
      const burst = burstEffectRef.current;
      const hasActiveBurst = Boolean(burst && now - burst.startedAt < 2200);
      const speedMultiplier = hasActiveBurst ? 1.55 : 1.0;
      const reversed = reverseChaseRef.current || (elapsed >= 4.0 && elapsed < 7.6);
      const mouthOpen = (Math.sin(now * 0.018 * speedMultiplier) + 1) * 0.5;
      const baseDist = ((now - startTime) / 1000) * 165 * speedMultiplier * (reversed ? -1 : 1);

      // Draw interactive click ripple if player clicked canvas
      if (burst && now - burst.startedAt < 950) {
        const age = (now - burst.startedAt) / 950;
        ctx.save();
        ctx.strokeStyle = `rgba(212, 255, 0, ${1 - age})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(burst.x, burst.y, 10 + age * 46, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Render all 4 Pac-Man players in a tight arcade chase loop around "COMING SOON"
      const actorSpacing = isNarrow ? 36 : 54;
      const pacRadiusLead = isNarrow ? 10 : 14;
      const pacRadiusPeer = isNarrow ? 9 : 12.5;
      const ghostRadius = isNarrow ? 9 : 12;

      PLAYER_PACMEN.forEach((player, idx) => {
        const playerDist = reversed ? baseDist + idx * actorSpacing : baseDist - idx * actorSpacing;
        const pos = samplePerimeter(playerDist, reversed);
        drawPacMan(
          ctx,
          pos.x,
          pos.y,
          idx === 0 ? pacRadiusLead : pacRadiusPeer,
          pos.angle,
          mouthOpen,
          player.glow,
          player.body,
          player.label
        );
      });

      // Add 2 classic arcade ghosts joining the outer chase behind the players
      GHOST_COLORS.slice(0, 2).forEach((g, idx) => {
        const gDist = reversed
          ? baseDist + (PLAYER_PACMEN.length + idx) * actorSpacing
          : baseDist - (PLAYER_PACMEN.length + idx) * actorSpacing;
        const pos = samplePerimeter(gDist, reversed);
        const dir: Dir =
          Math.abs(pos.angle) < 0.2
            ? 'right'
            : Math.abs(pos.angle - Math.PI) < 0.2
            ? 'left'
            : pos.angle > 0
            ? 'down'
            : 'up';
        drawGhost(
          ctx,
          pos.x,
          pos.y,
          ghostRadius,
          g.body,
          dir,
          now / 1000,
          reversed,
          reversed && elapsed > 6.6
        );
      });

      if (!prefersReduced) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [mode, compact, prefersReduced]);

  // Interactive Playable Mini Pac-Man Mode
  useEffect(() => {
    if (mode !== 'play') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const updateSize = () => {
      const w = Math.max(260, Math.round(canvas.clientWidth));
      const h = Math.max(190, Math.round(canvas.clientHeight));
      sizeRef.current = { w, h };
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(canvas);

    const ROWS = PLAY_MAZE_TEMPLATE.length;
    const COLS = PLAY_MAZE_TEMPLATE[0].length;

    const grid = PLAY_MAZE_TEMPLATE.map((row) => [...row]);
    let pac = { x: 7, y: 5, dir: 'right' as Dir };
    inputDirRef.current = 'right';
    let score = 0;
    let powerTimer = 0;
    let status: 'playing' | 'won' | 'caught' = 'playing';

    const ghosts = GHOST_COLORS.map((g, idx) => ({
      x: idx < 2 ? 1 + idx * 12 : 6 + (idx - 2) * 2,
      y: idx < 2 ? 1 : 4,
      dir: (idx % 2 === 0 ? 'right' : 'left') as Dir,
      color: g.body,
    }));

    setPlayScore(0);
    setPlayPhase('playing');

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        inputDirRef.current = 'left';
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        inputDirRef.current = 'right';
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        inputDirRef.current = 'up';
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        inputDirRef.current = 'down';
      }
    };
    window.addEventListener('keydown', handleKey);

    let lastTick = performance.now();
    let rafId = 0;
    const STEP_MS = 185;

    const canMove = (tx: number, ty: number) =>
      ty >= 0 && ty < ROWS && tx >= 0 && tx < COLS && grid[ty][tx] !== 1;

    const stepGame = () => {
      if (status !== 'playing') return;

      const wantedVec = dirToVec(inputDirRef.current);
      if (canMove(pac.x + wantedVec.dx, pac.y + wantedVec.dy)) {
        pac.dir = inputDirRef.current;
      }
      const curVec = dirToVec(pac.dir);
      if (canMove(pac.x + curVec.dx, pac.y + curVec.dy)) {
        pac.x += curVec.dx;
        pac.y += curVec.dy;
      }

      const cell = grid[pac.y][pac.x];
      if (cell === 0 || cell === 2) {
        grid[pac.y][pac.x] = 3;
        score += cell === 2 ? 50 : 10;
        if (cell === 2) {
          powerTimer = 26;
        }
        setPlayScore(score);

        // Check win
        const remainingDots = grid.some((row) => row.some((v) => v === 0 || v === 2));
        if (!remainingDots) {
          status = 'won';
          setPlayPhase('won');
          return;
        }
      }

      if (powerTimer > 0) powerTimer--;

      // Move ghosts
      ghosts.forEach((g) => {
        const dirs: Dir[] = ['left', 'right', 'up', 'down'];
        const validDirs = dirs.filter((d) => {
          const v = dirToVec(d);
          return canMove(g.x + v.dx, g.y + v.dy);
        });
        if (validDirs.length > 0) {
          // Slight chase / flee intelligence
          validDirs.sort((a, b) => {
            const va = dirToVec(a);
            const vb = dirToVec(b);
            const da = Math.hypot(g.x + va.dx - pac.x, g.y + va.dy - pac.y);
            const db = Math.hypot(g.x + vb.dx - pac.x, g.y + vb.dy - pac.y);
            return powerTimer > 0 ? db - da : da - db;
          });
          const pick = Math.random() < 0.65 ? validDirs[0] : validDirs[Math.floor(Math.random() * validDirs.length)];
          g.dir = pick;
          const v = dirToVec(pick);
          g.x += v.dx;
          g.y += v.dy;
        }

        if (g.x === pac.x && g.y === pac.y) {
          if (powerTimer > 0) {
            score += 200;
            setPlayScore(score);
            g.x = 7;
            g.y = 4;
          } else {
            status = 'caught';
            setPlayPhase('caught');
          }
        }
      });
    };

    const drawFrame = (now: number) => {
      if (now - lastTick >= STEP_MS) {
        stepGame();
        lastTick = now;
      }

      const { w: LOGICAL_W, h: LOGICAL_H } = sizeRef.current;
      const TILE = Math.floor(Math.min((LOGICAL_W - 16) / COLS, (LOGICAL_H - 12) / ROWS));
      const OFFSET_X = Math.floor((LOGICAL_W - COLS * TILE) / 2);
      const OFFSET_Y = Math.floor((LOGICAL_H - ROWS * TILE) / 2);

      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const targetW = Math.round(LOGICAL_W * dpr);
      const targetH = Math.round(LOGICAL_H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = '#070811';
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const cx = OFFSET_X + c * TILE + TILE / 2;
          const cy = OFFSET_Y + r * TILE + TILE / 2;
          const val = grid[r][c];
          if (val === 1) {
            ctx.fillStyle = 'rgba(34, 211, 238, 0.12)';
            ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.roundRect(OFFSET_X + c * TILE + 2, OFFSET_Y + r * TILE + 2, TILE - 4, TILE - 4, 4);
            ctx.fill();
            ctx.stroke();
          } else if (val === 0) {
            ctx.fillStyle = '#F8FAFC';
            ctx.beginPath();
            ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
            ctx.fill();
          } else if (val === 2) {
            ctx.fillStyle = '#D4FF00';
            ctx.beginPath();
            ctx.arc(cx, cy, 5.2 + Math.sin(now * 0.01) * 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Draw center COMING SOON arcade sign
      ctx.fillStyle = status === 'won' ? '#D4FF00' : 'rgba(212, 255, 0, 0.85)';
      ctx.font = '900 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('COMING SOON', OFFSET_X + 7.5 * TILE, OFFSET_Y + 4.55 * TILE);

      // Ghosts
      ghosts.forEach((g) => {
        drawGhost(
          ctx,
          OFFSET_X + g.x * TILE + TILE / 2,
          OFFSET_Y + g.y * TILE + TILE / 2,
          TILE * 0.38,
          g.color,
          g.dir,
          now / 1000,
          powerTimer > 0,
          powerTimer > 0 && powerTimer < 8
        );
      });

      // Pac-Man
      const pacAngle =
        pac.dir === 'right'
          ? 0
          : pac.dir === 'left'
          ? Math.PI
          : pac.dir === 'down'
          ? Math.PI / 2
          : -Math.PI / 2;
      drawPacMan(
        ctx,
        OFFSET_X + pac.x * TILE + TILE / 2,
        OFFSET_Y + pac.y * TILE + TILE / 2,
        TILE * 0.4,
        pacAngle,
        (Math.sin(now * 0.02) + 1) * 0.5
      );

      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKey);
      ro.disconnect();
    };
  }, [mode, compact, playNonce]);

  const stageLabel =
    cycleStage === 'chase'
      ? isAr
        ? 'المطاردة بدأت!'
        : 'The Chase is On!'
      : cycleStage === 'power'
      ? isAr
        ? 'باك مان يطارد الأشباح!'
        : 'Power Pellet! Counter-Chase!'
      : cycleStage === 'forming'
      ? isAr
        ? 'تشكيل كلمة COMING SOON...'
        : 'Forming COMING SOON...'
      : isAr
      ? 'قريباً — بطولة جديدة في الطريق'
      : 'COMING SOON — Next Tournament Loading';

  return (
    <motion.div
      initial={prefersReduced ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className="arena-gaming-card bg-[#0E1222] border border-[#22D3EE]/30 rounded-2xl overflow-hidden shadow-2xl shadow-black/40"
    >
      {/* Arcade Cabinet Header with Coming Soon / Play Tabs */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#070811] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-[#D4FF00] animate-pulse shrink-0" />
          <span className="text-xs sm:text-sm font-extrabold text-white truncate">
            {title || (isAr ? 'لا توجد بطولات حالياً' : 'No Tournaments Yet')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {mode === 'play' && (
            <>
              <span className="font-mono-num text-xs font-bold text-[#D4FF00] px-2.5 py-1 rounded-lg bg-[#D4FF00]/10 border border-[#D4FF00]/30">
                SCORE: {playScore}
              </span>
              <button
                type="button"
                onClick={() => setPlayNonce((n) => n + 1)}
                className="min-h-[34px] px-2.5 rounded-lg border border-white/15 hover:border-[#22D3EE]/50 text-xs font-bold text-slate-200 flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isAr ? 'إعادة' : 'Reset'}</span>
              </button>
            </>
          )}

          {/* Coming Soon / Play Pac-Man Tab Switcher */}
          <div
            role="tablist"
            aria-label={isAr ? 'تبويب قريباً ولعبة Pac-Man' : 'Coming Soon and Pac-Man tabs'}
            className="flex items-center gap-1 p-1 rounded-xl bg-[#0E1222] border border-white/[0.09]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'show'}
              onClick={() => setMode('show')}
              className={`relative min-h-[32px] px-3 py-1 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition-colors ${
                mode === 'show' ? 'text-[#070811]' : 'text-slate-300 hover:text-white'
              }`}
            >
              {mode === 'show' && (
                <motion.span
                  layoutId={`pacmanTab-${tabId}`}
                  transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                  className="absolute inset-0 rounded-lg bg-[#22D3EE]"
                />
              )}
              <Sparkles className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Coming Soon</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'play'}
              onClick={() => setMode('play')}
              className={`relative min-h-[32px] px-3 py-1 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition-colors ${
                mode === 'play' ? 'text-[#070811]' : 'text-slate-300 hover:text-white'
              }`}
            >
              {mode === 'play' && (
                <motion.span
                  layoutId={`pacmanTab-${tabId}`}
                  transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                  className="absolute inset-0 rounded-lg bg-[#D4FF00]"
                />
              )}
              <Gamepad2 className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">{isAr ? 'العب Pac-Man' : 'Play Pac-Man'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Arcade Canvas Stage (forced LTR so COMING SOON pixel-art renders left-to-right accurately) */}
      <div dir="ltr" className="relative bg-[#070811] px-2 sm:px-4 pt-3 pb-2">
        <canvas
          ref={canvasRef}
          onClick={(e) => {
            if (mode !== 'show') return;
            const rect = e.currentTarget.getBoundingClientRect();
            reverseChaseRef.current = !reverseChaseRef.current;
            burstEffectRef.current = {
              x: e.clientX - rect.left,
              y: e.clientY - rect.top,
              startedAt: performance.now(),
            };
          }}
          className={`w-full block rounded-xl border border-white/[0.06] touch-manipulation ${
            mode === 'show' ? 'cursor-pointer' : ''
          } ${compact ? 'aspect-[16/10] sm:aspect-[2.55/1] max-h-[260px]' : 'aspect-[16/10] sm:aspect-[2.45/1] max-h-[300px]'}`}
        />

        {mode === 'play' && playPhase !== 'playing' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 backdrop-blur-[2px] rounded-xl">
            <div className="bg-[#0E1222] border border-[#D4FF00]/50 rounded-2xl p-5 text-center space-y-3 shadow-2xl">
              <div className="text-lg font-black text-[#D4FF00]">
                {playPhase === 'won'
                  ? isAr
                    ? 'فزت! 🎉'
                    : 'YOU WIN! 🎉'
                  : isAr
                  ? 'انتهت المحاولة!'
                  : 'GAME OVER'}
              </div>
              <div className="text-xs text-slate-300 font-mono-num">
                {isAr ? `النتيجة: ${playScore}` : `Final Score: ${playScore}`}
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setPlayNonce((n) => n + 1)}
                  className="min-h-[38px] px-4 rounded-xl bg-[#D4FF00] text-[#070811] text-xs font-extrabold"
                >
                  {isAr ? 'العب تاني' : 'Play Again'}
                </button>
                <button
                  type="button"
                  onClick={() => setMode('show')}
                  className="min-h-[38px] px-4 rounded-xl border border-white/15 text-slate-200 text-xs font-bold"
                >
                  {isAr ? 'العودة للعرض' : 'Back to Show'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Play Mode Touch Controls + Status Footer */}
      <div className="px-4 py-3 bg-[#0E1222] border-t border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="text-xs text-slate-300 text-center sm:text-start">
          {mode === 'play' ? (
            <span>
              {isAr
                ? 'استخدم الأسهم أو أزرار الاتجاهات لجمع كل النقاط وتفادي الأشباح!'
                : 'Use Arrow keys / WASD or the D-Pad below to eat all dots!'}
            </span>
          ) : (
            <span>
              <strong className="text-[#D4FF00]">{stageLabel}</strong>
              {subtitle ? ` · ${subtitle}` : ''}
              {' · '}
              <span className="text-[#22D3EE]">
                {isAr ? 'اضغط داخل الساحة لعكس المطاردة' : 'Tap arena to reverse chase'}
              </span>
            </span>
          )}
        </div>

        {mode === 'play' ? (
          <div dir="ltr" className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                inputDirRef.current = 'left';
              }}
              aria-label="Left"
              className="w-11 h-11 rounded-xl bg-[#070811] border border-white/15 hover:border-[#D4FF00] text-white flex items-center justify-center active:scale-95 touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                inputDirRef.current = 'up';
              }}
              aria-label="Up"
              className="w-11 h-11 rounded-xl bg-[#070811] border border-white/15 hover:border-[#D4FF00] text-white flex items-center justify-center active:scale-95 touch-manipulation"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                inputDirRef.current = 'down';
              }}
              aria-label="Down"
              className="w-11 h-11 rounded-xl bg-[#070811] border border-white/15 hover:border-[#D4FF00] text-white flex items-center justify-center active:scale-95 touch-manipulation"
            >
              <ArrowDown className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                inputDirRef.current = 'right';
              }}
              aria-label="Right"
              className="w-11 h-11 rounded-xl bg-[#070811] border border-white/15 hover:border-[#D4FF00] text-white flex items-center justify-center active:scale-95 touch-manipulation"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <span className="font-mono-num text-[11px] font-bold tracking-widest text-[#22D3EE] uppercase shrink-0">
            COMING SOON
          </span>
        )}
      </div>
    </motion.div>
  );
}
