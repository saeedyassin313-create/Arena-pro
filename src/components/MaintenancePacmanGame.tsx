import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';

interface MaintenancePacmanGameProps {
  isAr: boolean;
}

type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';
type GamePhase = 'TITLE' | 'PLAYING' | 'PAUSED' | 'LEVEL_CLEAR' | 'GAME_OVER';
type GhostMode = 'SCATTER' | 'CHASE' | 'FRIGHTENED' | 'EATEN';

interface Ghost {
  id: number;
  name: string;
  color: string;
  x: number;
  y: number;
  dir: Direction;
  mode: GhostMode;
  homeCol: number;
  homeRow: number;
  scatterCol: number;
  scatterRow: number;
  releaseDelayMs: number;
  inHouse: boolean;
}

interface FloatingPopup {
  x: number;
  y: number;
  text: string;
  color: string;
  until: number;
}

// 19 cols x 21 rows classic compact neon arcade maze
// # = wall, . = pellet, o = power pellet, - = ghost gate, ' ' = empty, T = tunnel
const MAZE_TEMPLATE: string[] = [
  '###################',
  '#........#........#',
  '#o##.###.#.###.##o#',
  '#.................#',
  '#.##.#.#####.#.##.#',
  '#....#...#...#....#',
  '####.### # ###.####',
  '   #.#       #.#   ',
  '####.# ##-## #.####',
  'T   .  #   #  .   T',
  '####.# ##### #.####',
  '   #.#       #.#   ',
  '####.# ##### #.####',
  '#........#........#',
  '#.##.###.#.###.##.#',
  '#o.#..... .....#.o#',
  '##.#.#.#####.#.#.##',
  '#....#...#...#....#',
  '#.######.#.######.#',
  '#.................#',
  '###################',
];

const ROWS = MAZE_TEMPLATE.length;
const COLS = MAZE_TEMPLATE[0].length;
const TILE = 20;
const CANVAS_W = COLS * TILE;
const CANVAS_H = ROWS * TILE;
const HIGH_SCORE_STORAGE_KEY = 'arena_pro_maintenance_pacman_high';

const DIR_VEC: Record<Direction, { dx: number; dy: number }> = {
  UP: { dx: 0, dy: -1 },
  DOWN: { dx: 0, dy: 1 },
  LEFT: { dx: -1, dy: 0 },
  RIGHT: { dx: 1, dy: 0 },
};

const OPPOSITE_DIR: Record<Direction, Direction> = {
  UP: 'DOWN',
  DOWN: 'UP',
  LEFT: 'RIGHT',
  RIGHT: 'LEFT',
};

const ALL_DIRS: Direction[] = ['UP', 'LEFT', 'DOWN', 'RIGHT'];

function loadHighScore(): number {
  try {
    const raw = window.localStorage.getItem(HIGH_SCORE_STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveHighScore(score: number): void {
  try {
    window.localStorage.setItem(HIGH_SCORE_STORAGE_KEY, String(score));
  } catch {
    // ignore storage errors
  }
}

function cloneGrid(): string[][] {
  return MAZE_TEMPLATE.map((row) => row.split(''));
}

function countPellets(grid: string[][]): number {
  let count = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (grid[r][c] === '.' || grid[r][c] === 'o') count++;
    }
  }
  return count;
}

function createInitialGhosts(): Ghost[] {
  return [
    {
      id: 0,
      name: 'Blinky',
      color: '#FF2E63',
      x: 9,
      y: 7,
      dir: 'LEFT',
      mode: 'CHASE',
      homeCol: 9,
      homeRow: 9,
      scatterCol: COLS - 2,
      scatterRow: 1,
      releaseDelayMs: 0,
      inHouse: false,
    },
    {
      id: 1,
      name: 'Pinky',
      color: '#FF7AD9',
      x: 9,
      y: 9,
      dir: 'UP',
      mode: 'CHASE',
      homeCol: 9,
      homeRow: 9,
      scatterCol: 1,
      scatterRow: 1,
      releaseDelayMs: 650,
      inHouse: true,
    },
    {
      id: 2,
      name: 'Inky',
      color: '#22D3EE',
      x: 8,
      y: 9,
      dir: 'RIGHT',
      mode: 'CHASE',
      homeCol: 8,
      homeRow: 9,
      scatterCol: COLS - 2,
      scatterRow: ROWS - 2,
      releaseDelayMs: 1450,
      inHouse: true,
    },
    {
      id: 3,
      name: 'Clyde',
      color: '#FF9F1C',
      x: 10,
      y: 9,
      dir: 'LEFT',
      mode: 'CHASE',
      homeCol: 10,
      homeRow: 9,
      scatterCol: 1,
      scatterRow: ROWS - 2,
      releaseDelayMs: 2250,
      inHouse: true,
    },
  ];
}

export function MaintenancePacmanGame({ isAr }: MaintenancePacmanGameProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const [phase, setPhase] = useState<GamePhase>('TITLE');
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState<number>(() => loadHighScore());
  const [lives, setLives] = useState(3);
  const [level, setLevel] = useState(1);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const phaseRef = useRef<GamePhase>('TITLE');
  const soundEnabledRef = useRef(true);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const gameRef = useRef({
    grid: cloneGrid(),
    pelletsRemaining: 0,
    totalPellets: 0,
    score: 0,
    highScore: loadHighScore(),
    lives: 3,
    level: 1,
    pacman: {
      x: 9,
      y: 15,
      dir: 'LEFT' as Direction,
      nextDir: 'LEFT' as Direction,
      mouthPhase: 0,
    },
    ghosts: createInitialGhosts(),
    elapsedPlayMs: 0,
    frightenedUntilMs: 0,
    ghostEatStreak: 0,
    fruitActive: false,
    fruitSpawnedOnce: false,
    fruitUntilMs: 0,
    fruitPoints: 100,
    hurtFreezeUntilMs: 0,
    popups: [] as FloatingPopup[],
    lastWakaToggle: false,
    lastWakaSoundMs: 0,
  });

  // Initialize pellet counts once
  if (gameRef.current.totalPellets === 0) {
    const count = countPellets(gameRef.current.grid);
    gameRef.current.totalPellets = count;
    gameRef.current.pelletsRemaining = count;
  }

  const playTone = useCallback(
    (
      freq: number,
      endFreq: number,
      durationSec: number,
      type: OscillatorType = 'triangle',
      gainLevel = 0.045
    ) => {
      if (!soundEnabledRef.current) return;
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new Ctx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq !== freq) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
        }
        gain.gain.setValueAtTime(gainLevel, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + durationSec);
      } catch {
        // ignore audio errors
      }
    },
    []
  );

  const resetPositions = useCallback(() => {
    const g = gameRef.current;
    g.pacman = {
      x: 9,
      y: 15,
      dir: 'LEFT',
      nextDir: 'LEFT',
      mouthPhase: 0,
    };
    g.ghosts = createInitialGhosts();
    g.elapsedPlayMs = 0;
    g.frightenedUntilMs = 0;
    g.ghostEatStreak = 0;
  }, []);

  const startNewGame = useCallback(() => {
    const g = gameRef.current;
    const freshGrid = cloneGrid();
    const total = countPellets(freshGrid);
    g.grid = freshGrid;
    g.totalPellets = total;
    g.pelletsRemaining = total;
    g.score = 0;
    g.lives = 3;
    g.level = 1;
    g.fruitActive = false;
    g.fruitSpawnedOnce = false;
    g.fruitUntilMs = 0;
    g.hurtFreezeUntilMs = 0;
    g.popups = [];
    resetPositions();
    setScore(0);
    setLives(3);
    setLevel(1);
    setPhase('PLAYING');
    playTone(392, 659, 0.24, 'square', 0.04);
  }, [playTone, resetPositions]);

  const startNextLevel = useCallback(() => {
    const g = gameRef.current;
    const freshGrid = cloneGrid();
    const total = countPellets(freshGrid);
    g.grid = freshGrid;
    g.totalPellets = total;
    g.pelletsRemaining = total;
    g.level += 1;
    g.fruitActive = false;
    g.fruitSpawnedOnce = false;
    g.fruitUntilMs = 0;
    g.hurtFreezeUntilMs = 0;
    g.popups = [];
    resetPositions();
    setLevel(g.level);
    setPhase('PLAYING');
    playTone(440, 880, 0.25, 'square', 0.04);
  }, [playTone, resetPositions]);

  const queueDirection = useCallback(
    (dir: Direction) => {
      if (phaseRef.current === 'TITLE') {
        startNewGame();
      } else if (phaseRef.current === 'PAUSED') {
        setPhase('PLAYING');
      }
      gameRef.current.pacman.nextDir = dir;
    },
    [startNewGame]
  );

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'arrowup' || key === 'w') {
        e.preventDefault();
        queueDirection('UP');
      } else if (key === 'arrowdown' || key === 's') {
        e.preventDefault();
        queueDirection('DOWN');
      } else if (key === 'arrowleft' || key === 'a') {
        e.preventDefault();
        queueDirection('LEFT');
      } else if (key === 'arrowright' || key === 'd') {
        e.preventDefault();
        queueDirection('RIGHT');
      } else if (key === 'p' || key === ' ') {
        if (phaseRef.current === 'PLAYING') {
          e.preventDefault();
          setPhase('PAUSED');
        } else if (phaseRef.current === 'PAUSED') {
          e.preventDefault();
          setPhase('PLAYING');
        } else if (phaseRef.current === 'TITLE' || phaseRef.current === 'GAME_OVER') {
          e.preventDefault();
          startNewGame();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queueDirection, startNewGame]);

  // Helper: check tile passability
  const isPassable = useCallback((col: number, row: number, allowGate: boolean): boolean => {
    if (row < 0 || row >= ROWS) return false;
    // Wrap tunnel horizontally on row 9
    if (col < 0 || col >= COLS) {
      return row === 9;
    }
    const ch = gameRef.current.grid[row][col];
    if (ch === '#') return false;
    if (ch === '-' && !allowGate) return false;
    return true;
  }, []);

  // Main 60fps Canvas Loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const addPoints = (pts: number) => {
      const g = gameRef.current;
      g.score += pts;
      setScore(g.score);
      if (g.score > g.highScore) {
        g.highScore = g.score;
        setHighScore(g.highScore);
        saveHighScore(g.highScore);
      }
    };

    const stepGame = (dtMs: number, nowPerf: number) => {
      const g = gameRef.current;
      if (phaseRef.current !== 'PLAYING') return;

      if (g.hurtFreezeUntilMs > 0) {
        if (nowPerf < g.hurtFreezeUntilMs) return;
        g.hurtFreezeUntilMs = 0;
        resetPositions();
        return;
      }

      g.elapsedPlayMs += dtMs;
      const dtSec = Math.min(dtMs / 1000, 0.05);

      // Update floating score popups
      g.popups = g.popups.filter((p) => p.until > nowPerf);

      // Pac-Man movement with deterministic wall clamping & responsive corner turning
      const pac = g.pacman;
      const pacSpeed = Math.min(7.2, 5.4 + (g.level - 1) * 0.25); // tiles/sec

      const centerCol = Math.round(pac.x);
      const centerRow = Math.round(pac.y);
      const distToCenter = Math.hypot(pac.x - centerCol, pac.y - centerRow);

      // Instant 180 reversal or corner turn when near tile center
      if (pac.nextDir === OPPOSITE_DIR[pac.dir]) {
        pac.dir = pac.nextDir;
      } else if (pac.nextDir !== pac.dir && distToCenter <= 0.26) {
        const nv = DIR_VEC[pac.nextDir];
        if (isPassable(centerCol + nv.dx, centerRow + nv.dy, false)) {
          pac.x = centerCol;
          pac.y = centerRow;
          pac.dir = pac.nextDir;
        }
      }

      const pv = DIR_VEC[pac.dir];
      const stepDist = pacSpeed * dtSec;
      let moved = false;

      if (pv.dx !== 0) {
        const curRow = Math.round(pac.y);
        pac.y = curRow;
        const baseCol =
          pv.dx > 0 ? Math.floor(pac.x + 1e-4) : Math.ceil(pac.x - 1e-4);
        const aheadCol = baseCol + pv.dx;
        if (!isPassable(aheadCol, curRow, false)) {
          pac.x = baseCol;
        } else {
          let nx = pac.x + pv.dx * stepDist;
          if (pv.dx > 0 && nx > aheadCol && !isPassable(aheadCol + 1, curRow, false)) {
            nx = aheadCol;
          } else if (pv.dx < 0 && nx < aheadCol && !isPassable(aheadCol - 1, curRow, false)) {
            nx = aheadCol;
          }
          pac.x = nx;
          moved = true;
        }
      } else if (pv.dy !== 0) {
        const curCol = Math.round(pac.x);
        pac.x = curCol;
        const baseRow =
          pv.dy > 0 ? Math.floor(pac.y + 1e-4) : Math.ceil(pac.y - 1e-4);
        const aheadRow = baseRow + pv.dy;
        if (!isPassable(curCol, aheadRow, false)) {
          pac.y = baseRow;
        } else {
          let ny = pac.y + pv.dy * stepDist;
          if (pv.dy > 0 && ny > aheadRow && !isPassable(curCol, aheadRow + 1, false)) {
            ny = aheadRow;
          } else if (pv.dy < 0 && ny < aheadRow && !isPassable(curCol, aheadRow - 1, false)) {
            ny = aheadRow;
          }
          pac.y = ny;
          moved = true;
        }
      }

      if (moved) {
        pac.mouthPhase += dtSec * 14;
      }

      // Tunnel wrap
      if (pac.x < -0.5) pac.x = COLS - 0.5;
      if (pac.x > COLS - 0.5) pac.x = -0.5;

      // Eat pellets / power pellets
      const curCol = Math.round(pac.x);
      const curRow = Math.round(pac.y);
      if (curRow >= 0 && curRow < ROWS && curCol >= 0 && curCol < COLS) {
        const cell = g.grid[curRow][curCol];
        if (cell === '.' || cell === 'o') {
          g.grid[curRow][curCol] = ' ';
          g.pelletsRemaining -= 1;

          if (cell === '.') {
            addPoints(10);
            if (nowPerf - g.lastWakaSoundMs > 125) {
              g.lastWakaToggle = !g.lastWakaToggle;
              g.lastWakaSoundMs = nowPerf;
              playTone(g.lastWakaToggle ? 420 : 320, g.lastWakaToggle ? 540 : 410, 0.06, 'triangle', 0.032);
            }
          } else {
            addPoints(50);
            const frightDuration = Math.max(3600, 6800 - (g.level - 1) * 500);
            g.frightenedUntilMs = nowPerf + frightDuration;
            g.ghostEatStreak = 0;
            for (const gh of g.ghosts) {
              if (gh.mode !== 'EATEN') {
                gh.mode = 'FRIGHTENED';
                if (!gh.inHouse && gh.x >= 0 && gh.x < COLS) {
                  gh.dir = OPPOSITE_DIR[gh.dir];
                }
              }
            }
            playTone(220, 740, 0.22, 'sawtooth', 0.045);
          }

          // Spawn bonus cherry after 45% pellets cleared
          if (!g.fruitSpawnedOnce && g.pelletsRemaining <= Math.floor(g.totalPellets * 0.58)) {
            g.fruitSpawnedOnce = true;
            g.fruitActive = true;
            g.fruitUntilMs = nowPerf + 10000;
            g.fruitPoints = g.level >= 2 ? 300 : 100;
          }

          // Check level clear
          if (g.pelletsRemaining <= 0) {
            setPhase('LEVEL_CLEAR');
            playTone(523, 1046, 0.35, 'square', 0.05);
            window.setTimeout(() => {
              if (phaseRef.current === 'LEVEL_CLEAR') {
                startNextLevel();
              }
            }, 1350);
            return;
          }
        }
      }

      // Bonus fruit pickup
      if (g.fruitActive) {
        if (nowPerf > g.fruitUntilMs) {
          g.fruitActive = false;
        } else if (Math.hypot(pac.x - 9, pac.y - 11) < 0.65) {
          g.fruitActive = false;
          addPoints(g.fruitPoints);
          g.popups.push({
            x: 9,
            y: 11,
            text: `+${g.fruitPoints}`,
            color: '#D4FF00',
            until: nowPerf + 1100,
          });
          playTone(587, 987, 0.16, 'triangle', 0.05);
        }
      }

      // Ghosts stay predominantly in CHASE mode (16s CHASE, brief 2s SCATTER breather)
      const isFrightenedGlobal = nowPerf < g.frightenedUntilMs;
      const cyclePos = g.elapsedPlayMs % 18000;
      const globalTargetMode: GhostMode = cyclePos < 16000 ? 'CHASE' : 'SCATTER';

      // Move Ghosts smoothly across tile boundaries at any refresh rate
      const baseGhostSpeed = Math.min(6.7, 4.55 + (g.level - 1) * 0.32);
      const blinky = g.ghosts[0];

      const chooseGhostDir = (gh: Ghost, gc: number, gr: number): Direction => {
        if (gh.mode === 'EATEN' && Math.hypot(gc - 9, gr - 7) <= 0.6) {
          gh.mode = globalTargetMode;
        }

        let targetCol = Math.round(pac.x);
        let targetRow = Math.round(pac.y);

        if (gh.mode === 'EATEN') {
          targetCol = 9;
          targetRow = 7;
        } else if (gh.mode === 'SCATTER') {
          targetCol = gh.scatterCol;
          targetRow = gh.scatterRow;
        } else if (gh.mode === 'CHASE') {
          if (gh.id === 1) {
            // Pinky ambushes 2 tiles ahead of Pac-Man
            const pvAhead = DIR_VEC[pac.dir];
            targetCol += pvAhead.dx * 2;
            targetRow += pvAhead.dy * 2;
          } else if (gh.id === 2 && blinky) {
            // Inky pinches from opposite side relative to 1 tile ahead of Pac-Man
            const pvAhead = DIR_VEC[pac.dir];
            const pivotX = pac.x + pvAhead.dx;
            const pivotY = pac.y + pvAhead.dy;
            targetCol = Math.round(pivotX + (pivotX - blinky.x));
            targetRow = Math.round(pivotY + (pivotY - blinky.y));
          } else if (gh.id === 3) {
            // Clyde chases aggressively, only peeling slightly when right next to Blinky/corner
            if (Math.hypot(gc - pac.x, gr - pac.y) < 2.2) {
              targetCol = gh.scatterCol;
              targetRow = gh.scatterRow;
            }
          }
        }

        const reverse = OPPOSITE_DIR[gh.dir];
        const validDirs = ALL_DIRS.filter((d) => {
          if (d === reverse) return false;
          const dv = DIR_VEC[d];
          return isPassable(gc + dv.dx, gr + dv.dy, false);
        });

        const candidates =
          validDirs.length > 0
            ? validDirs
            : ALL_DIRS.filter((d) => {
                const dv = DIR_VEC[d];
                return isPassable(gc + dv.dx, gr + dv.dy, false);
              });

        if (candidates.length === 0) return gh.dir;
        if (gh.mode === 'FRIGHTENED') {
          return candidates[Math.floor(Math.random() * candidates.length)];
        }

        let bestDir = candidates[0];
        let bestDist = Infinity;
        for (const d of candidates) {
          const dv = DIR_VEC[d];
          const nx = gc + dv.dx;
          const ny = gr + dv.dy;
          const dist = (nx - targetCol) ** 2 + (ny - targetRow) ** 2;
          if (dist < bestDist) {
            bestDist = dist;
            bestDir = d;
          }
        }
        return bestDir;
      };

      for (const gh of g.ghosts) {
        if (gh.inHouse) {
          if (g.elapsedPlayMs >= gh.releaseDelayMs) {
            const exitStep = dtSec * 3.8;
            if (Math.abs(gh.x - 9) > 0.08) {
              gh.x += Math.sign(9 - gh.x) * exitStep;
            } else {
              gh.x = 9;
              gh.y -= exitStep;
              if (gh.y <= 7) {
                gh.y = 7;
                gh.inHouse = false;
                gh.dir = pac.x <= 9 ? 'LEFT' : 'RIGHT';
                gh.dir = chooseGhostDir(gh, 9, 7);
              }
            }
          } else {
            gh.y = 9 + Math.sin(nowPerf * 0.006 + gh.id) * 0.15;
          }
          continue;
        }

        if (gh.mode !== 'EATEN') {
          gh.mode = isFrightenedGlobal ? 'FRIGHTENED' : globalTargetMode;
        }

        const speed =
          gh.mode === 'EATEN'
            ? 8.5
            : gh.mode === 'FRIGHTENED'
            ? baseGhostSpeed * 0.58
            : gh.id === 0
            ? baseGhostSpeed * 1.06
            : baseGhostSpeed;

        const prevX = gh.x;
        const prevY = gh.y;
        const gv = DIR_VEC[gh.dir];
        const moveDist = speed * dtSec;

        if (gv.dx !== 0) {
          gh.y = Math.round(gh.y);
          const nextX = prevX + gv.dx * moveDist;
          const targetCol =
            gv.dx > 0 ? Math.floor(prevX + 1e-6) + 1 : Math.ceil(prevX - 1e-6) - 1;
          const crossed =
            gv.dx > 0
              ? prevX < targetCol && nextX >= targetCol
              : prevX > targetCol && nextX <= targetCol;

          if (crossed && targetCol >= 0 && targetCol < COLS) {
            const overshoot = Math.abs(nextX - targetCol);
            const gr = Math.round(gh.y);
            gh.x = targetCol;
            gh.y = gr;
            const nextDir = chooseGhostDir(gh, targetCol, gr);
            gh.dir = nextDir;
            const ndv = DIR_VEC[nextDir];
            gh.x += ndv.dx * overshoot;
            gh.y += ndv.dy * overshoot;
          } else {
            gh.x = nextX;
          }
        } else if (gv.dy !== 0) {
          gh.x = Math.round(gh.x);
          const nextY = prevY + gv.dy * moveDist;
          const targetRow =
            gv.dy > 0 ? Math.floor(prevY + 1e-6) + 1 : Math.ceil(prevY - 1e-6) - 1;
          const crossed =
            gv.dy > 0
              ? prevY < targetRow && nextY >= targetRow
              : prevY > targetRow && nextY <= targetRow;

          if (crossed) {
            const overshoot = Math.abs(nextY - targetRow);
            const gc = Math.round(gh.x);
            gh.x = gc;
            gh.y = targetRow;
            const nextDir = chooseGhostDir(gh, gc, targetRow);
            gh.dir = nextDir;
            const ndv = DIR_VEC[nextDir];
            gh.x += ndv.dx * overshoot;
            gh.y += ndv.dy * overshoot;
          } else {
            gh.y = nextY;
          }
        }

        // Tunnel wrap
        if (gh.x < -0.5) gh.x = COLS - 0.5;
        if (gh.x > COLS - 0.5) gh.x = -0.5;

        // Collision with Pac-Man
        if (Math.hypot(pac.x - gh.x, pac.y - gh.y) < 0.62) {
          if (gh.mode === 'FRIGHTENED') {
            gh.mode = 'EATEN';
            g.ghostEatStreak += 1;
            const bonus = 200 * Math.pow(2, Math.min(3, g.ghostEatStreak - 1));
            addPoints(bonus);
            g.popups.push({
              x: gh.x,
              y: gh.y,
              text: `+${bonus}`,
              color: '#22D3EE',
              until: nowPerf + 950,
            });
            playTone(540, 1080, 0.14, 'square', 0.05);
          } else if (gh.mode !== 'EATEN') {
            // Lose life
            g.lives -= 1;
            setLives(g.lives);
            playTone(360, 95, 0.38, 'sawtooth', 0.055);
            if (g.lives <= 0) {
              setPhase('GAME_OVER');
              return;
            } else {
              g.hurtFreezeUntilMs = nowPerf + 900;
              return;
            }
          }
        }
      }
    };

    const drawGame = (nowPerf: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const g = gameRef.current;
      const levelCleared = phaseRef.current === 'LEVEL_CLEAR';
      const wallFlash = levelCleared && Math.floor(nowPerf / 180) % 2 === 0;

      // Clear deep obsidian background
      ctx.fillStyle = '#070913';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Subtle cyber grid lines
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.035)';
      ctx.lineWidth = 1;
      for (let c = 1; c < COLS; c++) {
        ctx.beginPath();
        ctx.moveTo(c * TILE, 0);
        ctx.lineTo(c * TILE, CANVAS_H);
        ctx.stroke();
      }
      for (let r = 1; r < ROWS; r++) {
        ctx.beginPath();
        ctx.moveTo(0, r * TILE);
        ctx.lineTo(CANVAS_W, r * TILE);
        ctx.stroke();
      }

      // Draw Maze Walls (Neon Cyan / Magenta connected edges)
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const ch = g.grid[r][c];
          const x = c * TILE;
          const y = r * TILE;

          if (ch === '#') {
            ctx.fillStyle = wallFlash ? 'rgba(212, 255, 0, 0.16)' : 'rgba(18, 28, 56, 0.72)';
            ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);

            ctx.save();
            ctx.strokeStyle = wallFlash ? '#D4FF00' : '#22D3EE';
            ctx.shadowColor = wallFlash ? '#D4FF00' : '#22D3EE';
            ctx.shadowBlur = 7;
            ctx.lineWidth = 2;

            const upWall = r > 0 && g.grid[r - 1][c] === '#';
            const downWall = r < ROWS - 1 && g.grid[r + 1][c] === '#';
            const leftWall = c > 0 && g.grid[r][c - 1] === '#';
            const rightWall = c < COLS - 1 && g.grid[r][c + 1] === '#';

            ctx.beginPath();
            if (!upWall) {
              ctx.moveTo(x + 2, y + 2);
              ctx.lineTo(x + TILE - 2, y + 2);
            }
            if (!downWall) {
              ctx.moveTo(x + 2, y + TILE - 2);
              ctx.lineTo(x + TILE - 2, y + TILE - 2);
            }
            if (!leftWall) {
              ctx.moveTo(x + 2, y + 2);
              ctx.lineTo(x + 2, y + TILE - 2);
            }
            if (!rightWall) {
              ctx.moveTo(x + TILE - 2, y + 2);
              ctx.lineTo(x + TILE - 2, y + TILE - 2);
            }
            ctx.stroke();
            ctx.restore();
          } else if (ch === '-') {
            // Ghost house gate
            ctx.save();
            ctx.strokeStyle = '#F02E97';
            ctx.shadowColor = '#F02E97';
            ctx.shadowBlur = 8;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(x, y + TILE / 2);
            ctx.lineTo(x + TILE, y + TILE / 2);
            ctx.stroke();
            ctx.restore();
          } else if (ch === '.') {
            ctx.fillStyle = '#FDE68A';
            ctx.beginPath();
            ctx.arc(x + TILE / 2, y + TILE / 2, 2.3, 0, Math.PI * 2);
            ctx.fill();
          } else if (ch === 'o') {
            const pulse = 4.2 + Math.sin(nowPerf * 0.008) * 1.4;
            ctx.save();
            ctx.fillStyle = '#D4FF00';
            ctx.shadowColor = '#D4FF00';
            ctx.shadowBlur = 10;
            ctx.beginPath();
            ctx.arc(x + TILE / 2, y + TILE / 2, pulse, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }
      }

      // Draw Bonus Cherry Fruit
      if (g.fruitActive) {
        const fx = 9 * TILE + TILE / 2;
        const fy = 11 * TILE + TILE / 2;
        ctx.save();
        ctx.strokeStyle = '#4ADE80';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(fx, fy - 7);
        ctx.lineTo(fx - 3.5, fy + 2);
        ctx.moveTo(fx, fy - 7);
        ctx.lineTo(fx + 3.5, fy + 3);
        ctx.stroke();
        ctx.fillStyle = '#FF2E63';
        ctx.shadowColor = '#FF2E63';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(fx - 3.5, fy + 3, 3.6, 0, Math.PI * 2);
        ctx.arc(fx + 3.5, fy + 4, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw Pac-Man
      const pac = g.pacman;
      const px = pac.x * TILE + TILE / 2;
      const py = pac.y * TILE + TILE / 2;
      const pacAngleBase =
        pac.dir === 'RIGHT'
          ? 0
          : pac.dir === 'DOWN'
          ? Math.PI / 2
          : pac.dir === 'LEFT'
          ? Math.PI
          : -Math.PI / 2;
      const mouthOpen =
        g.hurtFreezeUntilMs > 0
          ? 0.95
          : 0.14 + Math.abs(Math.sin(pac.mouthPhase)) * 0.55;

      ctx.save();
      ctx.fillStyle = '#FACC15';
      ctx.shadowColor = 'rgba(250, 204, 21, 0.85)';
      ctx.shadowBlur = 11;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.arc(px, py, TILE * 0.43, pacAngleBase + mouthOpen, pacAngleBase + Math.PI * 2 - mouthOpen);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Draw Ghosts
      const frightRemaining = g.frightenedUntilMs - nowPerf;
      for (const gh of g.ghosts) {
        const gx = gh.x * TILE + TILE / 2;
        const gy = gh.y * TILE + TILE / 2;
        const r = TILE * 0.42;

        if (gh.mode !== 'EATEN') {
          let bodyColor = gh.color;
          if (gh.mode === 'FRIGHTENED') {
            const blinking = frightRemaining < 2000 && Math.floor(nowPerf / 160) % 2 === 0;
            bodyColor = blinking ? '#F8FAFC' : '#3B82F6';
          }

          ctx.save();
          ctx.fillStyle = bodyColor;
          ctx.shadowColor = bodyColor;
          ctx.shadowBlur = 9;
          ctx.beginPath();
          ctx.arc(gx, gy - 1, r, Math.PI, 0, false);
          ctx.lineTo(gx + r, gy + r);
          const waveW = (r * 2) / 3;
          ctx.lineTo(gx + r - waveW * 0.5, gy + r - 3);
          ctx.lineTo(gx + r - waveW, gy + r);
          ctx.lineTo(gx, gy + r - 3);
          ctx.lineTo(gx - r + waveW, gy + r);
          ctx.lineTo(gx - r + waveW * 0.5, gy + r - 3);
          ctx.lineTo(gx - r, gy + r);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Eyes
        const dv = DIR_VEC[gh.dir];
        const eyeOffsetX = dv.dx * 1.8;
        const eyeOffsetY = dv.dy * 1.8;
        if (gh.mode === 'FRIGHTENED') {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(gx - 3.5, gy - 2.5, 2.2, 2.2);
          ctx.fillRect(gx + 1.5, gy - 2.5, 2.2, 2.2);
        } else {
          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(gx - 3.2, gy - 2, 2.6, 0, Math.PI * 2);
          ctx.arc(gx + 3.2, gy - 2, 2.6, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#0F172A';
          ctx.beginPath();
          ctx.arc(gx - 3.2 + eyeOffsetX * 0.6, gy - 2 + eyeOffsetY * 0.6, 1.35, 0, Math.PI * 2);
          ctx.arc(gx + 3.2 + eyeOffsetX * 0.6, gy - 2 + eyeOffsetY * 0.6, 1.35, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw Floating Score Popups
      for (const p of g.popups) {
        ctx.save();
        ctx.font = 'bold 11px "IBM Plex Mono", monospace';
        ctx.fillStyle = p.color;
        ctx.textAlign = 'center';
        ctx.fillText(p.text, p.x * TILE + TILE / 2, p.y * TILE);
        ctx.restore();
      }
    };

    const tick = (nowPerf: number) => {
      const dtMs = nowPerf - lastTime;
      lastTime = nowPerf;
      stepGame(dtMs, nowPerf);
      drawGame(nowPerf);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPassable, playTone, resetPositions, startNextLevel]);

  return (
    <div dir="ltr" className="w-full max-w-[390px] mx-auto select-none flex flex-col gap-2.5">
      {/* Unobtrusive Top Arcade HUD (Zero-Pill Unboxed Metadata) */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-3 font-mono-num text-xs">
          <div>
            <span className="text-[10px] font-bold text-slate-400 me-1">SCORE</span>
            <span className="font-black text-[#D4FF00] tabular-nums">{score}</span>
          </div>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <div>
            <span className="text-[10px] font-bold text-slate-400 me-1">HIGH</span>
            <span className="font-black text-[#22D3EE] tabular-nums">{highScore}</span>
          </div>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-[11px] font-bold text-[#F02E97] tabular-nums">
            L{level}
          </span>
        </div>

        {/* Lives + Controls */}
        <div className="flex items-center gap-1.5">
          <div
            className="flex items-center gap-1 me-1"
            aria-label={isAr ? `المحاولات: ${lives}` : `Lives: ${lives}`}
          >
            {[0, 1, 2].map((idx) => (
              <span
                key={idx}
                className={`inline-block w-3 h-3 rounded-full transition-opacity ${
                  idx < lives ? 'bg-[#FACC15] shadow-[0_0_6px_rgba(250,204,21,0.75)]' : 'bg-white/10'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            aria-label={isAr ? 'تبديل الصوت' : 'Toggle Sound'}
            className="w-8 h-8 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#22D3EE]/60 text-slate-200 flex items-center justify-center transition-colors shrink-0"
          >
            {soundEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-[#22D3EE]" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-slate-500" />
            )}
          </button>

          {phase === 'PLAYING' || phase === 'PAUSED' ? (
            <button
              type="button"
              onClick={() => setPhase((p) => (p === 'PLAYING' ? 'PAUSED' : 'PLAYING'))}
              aria-label={
                phase === 'PLAYING'
                  ? isAr
                    ? 'إيقاف مؤقت'
                    : 'Pause'
                  : isAr
                  ? 'استكمال'
                  : 'Resume'
              }
              className="w-8 h-8 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#D4FF00]/60 text-slate-200 flex items-center justify-center transition-colors shrink-0"
            >
              {phase === 'PLAYING' ? (
                <Pause className="w-3.5 h-3.5 text-[#D4FF00]" />
              ) : (
                <Play className="w-3.5 h-3.5 text-[#D4FF00]" />
              )}
            </button>
          ) : null}

          <button
            type="button"
            onClick={startNewGame}
            aria-label={isAr ? 'إعادة اللعبة' : 'Restart Game'}
            className="w-8 h-8 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#F02E97]/60 text-slate-200 flex items-center justify-center transition-colors shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#F02E97]" />
          </button>
        </div>
      </div>

      {/* Playable Neon Maze Viewport */}
      <div
        className="relative rounded-2xl border-2 border-[#22D3EE]/55 bg-[#070913] p-1.5 shadow-[0_0_32px_rgba(34,211,238,0.22),0_0_24px_rgba(240,46,151,0.16)] overflow-hidden touch-none"
        onTouchStart={(e) => {
          const t = e.touches[0];
          swipeStartRef.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          const start = swipeStartRef.current;
          swipeStartRef.current = null;
          if (!start) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (Math.hypot(dx, dy) < 18) return;
          if (Math.abs(dx) > Math.abs(dy)) {
            queueDirection(dx > 0 ? 'RIGHT' : 'LEFT');
          } else {
            queueDirection(dy > 0 ? 'DOWN' : 'UP');
          }
        }}
      >
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          className="w-full h-auto block rounded-xl"
        />

        {/* Overlay: Title / Paused / Level Clear / Game Over */}
        {phase !== 'PLAYING' && (
          <div
            dir={isAr ? 'rtl' : 'ltr'}
            className="absolute inset-0 bg-[#070811]/75 backdrop-blur-[2px] flex flex-col items-center justify-center p-4 text-center"
          >
            {phase === 'TITLE' && (
              <>
                <div className="font-display text-2xl sm:text-3xl font-black tracking-wide text-[#FACC15] drop-shadow-[0_0_16px_rgba(250,204,21,0.6)]">
                  PAC-MAN
                </div>
                <p className="mt-1.5 text-xs text-slate-200 max-w-[240px]">
                  {isAr
                    ? 'اجمع النقاط وتجنب الأشباح لحين انتهاء الصيانة!'
                    : 'Eat all neon dots and dodge ghosts while we finish updates!'}
                </p>
                <button
                  type="button"
                  onClick={startNewGame}
                  className="mt-4 min-h-[42px] px-6 py-2 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-black tracking-wide whitespace-nowrap flex items-center gap-2 shadow-[0_0_22px_rgba(212,255,0,0.45)] transition-colors"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>{isAr ? 'ابدأ اللعب' : 'Start Game'}</span>
                </button>
              </>
            )}

            {phase === 'PAUSED' && (
              <>
                <div className="font-display text-xl font-black text-[#22D3EE]">
                  {isAr ? 'اللعبة متوقفة مؤقتًا' : 'Game Paused'}
                </div>
                <button
                  type="button"
                  onClick={() => setPhase('PLAYING')}
                  className="mt-3 min-h-[42px] px-6 py-2 rounded-xl bg-[#22D3EE] hover:bg-[#38BDF8] text-[#070811] text-xs font-black whitespace-nowrap flex items-center gap-2 transition-colors"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>{isAr ? 'استكمال' : 'Resume'}</span>
                </button>
              </>
            )}

            {phase === 'LEVEL_CLEAR' && (
              <div className="font-display text-xl font-black text-[#D4FF00] drop-shadow-[0_0_14px_rgba(212,255,0,0.65)]">
                {isAr ? `أحسنت! المرحلة ${level} اكتملت` : `Level ${level} Clear!`}
              </div>
            )}

            {phase === 'GAME_OVER' && (
              <>
                <div className="font-display text-2xl font-black text-[#FF2E63] drop-shadow-[0_0_16px_rgba(255,46,99,0.65)]">
                  {isAr ? 'انتهت اللعبة' : 'Game Over'}
                </div>
                <div className="mt-2 font-mono-num text-xs text-slate-200">
                  {isAr ? 'النتيجة:' : 'Score:'}{' '}
                  <span className="font-black text-[#D4FF00]">{score}</span>
                  {' · '}
                  {isAr ? 'الأعلى:' : 'Best:'}{' '}
                  <span className="font-black text-[#22D3EE]">{highScore}</span>
                </div>
                <button
                  type="button"
                  onClick={startNewGame}
                  className="mt-4 min-h-[42px] px-6 py-2 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-black whitespace-nowrap flex items-center gap-2 shadow-[0_0_22px_rgba(212,255,0,0.45)] transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>{isAr ? 'العب مرة أخرى' : 'Play Again'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Compact Controls Row: Keyboard hint on Desktop + Touch D-Pad for Mobile / Mouse */}
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[11px] text-slate-400">
          {isAr ? 'الأسهم أو WASD أو السحب' : 'Arrows, WASD, or Swipe'}
        </span>

        <div className="flex items-center gap-1" dir="ltr">
          <button
            type="button"
            onClick={() => queueDirection('LEFT')}
            aria-label="Left"
            className="w-9 h-9 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#22D3EE]/60 active:bg-[#22D3EE]/20 text-slate-200 flex items-center justify-center transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => queueDirection('UP')}
            aria-label="Up"
            className="w-9 h-9 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#22D3EE]/60 active:bg-[#22D3EE]/20 text-slate-200 flex items-center justify-center transition-colors"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => queueDirection('DOWN')}
            aria-label="Down"
            className="w-9 h-9 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#22D3EE]/60 active:bg-[#22D3EE]/20 text-slate-200 flex items-center justify-center transition-colors"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => queueDirection('RIGHT')}
            aria-label="Right"
            className="w-9 h-9 rounded-lg bg-[#0E1222] border border-white/15 hover:border-[#22D3EE]/60 active:bg-[#22D3EE]/20 text-slate-200 flex items-center justify-center transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
