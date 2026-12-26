import { useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  PieChart as PieChartIcon,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computeGroupStandings, getGroupsForTournament } from '../data/seed.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import { translateGroupName } from '../i18n/helpers.ts';
import { useTheme } from '../theme/ThemeContext.tsx';
import type { BracketParticipant, Tournament } from '../types.ts';
import { isFreeEntryFee, isParticipantFeeSettled } from '../utils/fees.ts';

interface TournamentChartsPanelProps {
  tournament: Tournament;
}

type WinnerMetricKey = 'wins' | 'points' | 'goalsFor';
type GroupChartMode = 'slots' | 'share' | 'progress';

interface PlayerStatRow {
  id: string;
  name: string;
  shortName: string;
  groupName: string;
  wins: number;
  draws: number;
  losses: number;
  matchesPlayed: number;
  goalsFor: number;
  points: number;
  seed: number;
}

interface GroupDistRow {
  key: string;
  name: string;
  shortName: string;
  registered: number;
  available: number;
  paidCount: number;
  pendingCount: number;
  completedMatches: number;
  remainingMatches: number;
  totalMatches: number;
}

function truncateLabel(value: string, maxLen = 16): string {
  const clean = String(value || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function TournamentChartsPanel({ tournament }: TournamentChartsPanelProps) {
  const { lang, isAr } = useLanguage();
  const { isLight } = useTheme();
  const [winnerMetric, setWinnerMetric] = useState<WinnerMetricKey>('wins');
  const [groupMode, setGroupMode] = useState<GroupChartMode>('slots');

  const {
    playerStats,
    groupDist,
    totalEntrants,
    totalMatches,
    completedMatches,
    topWinner,
    settledEntrantsCount,
  } = useMemo(() => {
    const activeGroups = getGroupsForTournament(tournament);
    const standings = computeGroupStandings(tournament);

    const participantsMap = new Map<string, BracketParticipant>();
    const statsMap = new Map<string, PlayerStatRow>();

    const ensureParticipantRow = (p: BracketParticipant | null | undefined) => {
      if (!p || !p.id) return null;
      if (!participantsMap.has(p.id)) {
        participantsMap.set(p.id, p);
      }
      if (!statsMap.has(p.id)) {
        const displayName = p.teamName || p.name || `@${p.username}`;
        statsMap.set(p.id, {
          id: p.id,
          name: displayName,
          shortName: truncateLabel(displayName, 16),
          groupName: p.groupName,
          wins: 0,
          draws: 0,
          losses: 0,
          matchesPlayed: 0,
          goalsFor: 0,
          points: 0,
          seed: p.seed || 999,
        });
      }
      return statsMap.get(p.id)!;
    };

    // Seed with group standings participants first
    for (const gn of activeGroups) {
      for (const row of standings[gn] || []) {
        ensureParticipantRow(row.participant);
      }
    }

    let matchTotal = 0;
    let matchCompleted = 0;

    for (const round of tournament.rounds || []) {
      for (const match of round.matches || []) {
        if (match.participantA) ensureParticipantRow(match.participantA);
        if (match.participantB) ensureParticipantRow(match.participantB);

        if (match.participantA || match.participantB) {
          matchTotal += 1;
        }
        if (
          match.status === 'completed' &&
          match.participantA &&
          match.participantB &&
          match.scoreA !== null &&
          match.scoreB !== null
        ) {
          matchCompleted += 1;
          const rowA = ensureParticipantRow(match.participantA)!;
          const rowB = ensureParticipantRow(match.participantB)!;

          rowA.matchesPlayed += 1;
          rowB.matchesPlayed += 1;
          rowA.goalsFor += match.scoreA;
          rowB.goalsFor += match.scoreB;

          const aWon =
            match.winnerId === match.participantA.id || match.scoreA > match.scoreB;
          const bWon =
            match.winnerId === match.participantB.id || match.scoreB > match.scoreA;

          if (aWon) {
            rowA.wins += 1;
            rowA.points += 3;
            rowB.losses += 1;
          } else if (bWon) {
            rowB.wins += 1;
            rowB.points += 3;
            rowA.losses += 1;
          } else {
            rowA.draws += 1;
            rowB.draws += 1;
            rowA.points += 1;
            rowB.points += 1;
          }
        }
      }
    }

    const statsList = Array.from(statsMap.values());
    const topByWins = [...statsList]
      .filter((r) => r.wins > 0)
      .sort((a, b) => b.wins - a.wins || b.points - a.points || b.goalsFor - a.goalsFor)[0] || null;

    const round0Matches = tournament.rounds?.[0]?.matches || [];
    const groupsData: GroupDistRow[] = activeGroups.map((gn) => {
      const groupRows = standings[gn] || [];
      const registered = groupRows.length;
      const available = Math.max(0, 4 - registered);
      const paidCount = groupRows.filter((r) =>
        isParticipantFeeSettled(r.participant, tournament.entryFee)
      ).length;
      const groupMatches = round0Matches.filter((m) => m.groupName === gn);
      const done = groupMatches.filter((m) => m.status === 'completed').length;
      const total = groupMatches.length;
      const translated = translateGroupName(gn, lang);
      return {
        key: gn,
        name: translated,
        shortName: truncateLabel(translated.replace('المجموعة ', 'م·').replace('Group ', 'G·'), 12),
        registered,
        available,
        paidCount,
        pendingCount: Math.max(0, registered - paidCount),
        completedMatches: done,
        remainingMatches: Math.max(0, total - done),
        totalMatches: total,
      };
    });

    const settledCount = Array.from(participantsMap.values()).filter((p) =>
      isParticipantFeeSettled(p, tournament.entryFee)
    ).length;

    return {
      playerStats: statsList,
      groupDist: groupsData,
      totalEntrants: participantsMap.size,
      totalMatches: matchTotal,
      completedMatches: matchCompleted,
      topWinner: topByWins,
      settledEntrantsCount: settledCount,
    };
  }, [tournament, lang]);

  const sortedTopPlayers = useMemo(() => {
    return [...playerStats]
      .sort((a, b) => {
        if (winnerMetric === 'wins') {
          return (
            b.wins - a.wins ||
            b.points - a.points ||
            b.goalsFor - a.goalsFor ||
            a.seed - b.seed
          );
        }
        if (winnerMetric === 'points') {
          return (
            b.points - a.points ||
            b.wins - a.wins ||
            b.goalsFor - a.goalsFor ||
            a.seed - b.seed
          );
        }
        return (
          b.goalsFor - a.goalsFor ||
          b.wins - a.wins ||
          b.points - a.points ||
          a.seed - b.seed
        );
      })
      .slice(0, 8);
  }, [playerStats, winnerMetric]);

  const pieGroupData = useMemo(
    () => groupDist.filter((g) => g.registered > 0),
    [groupDist]
  );

  // Palette tuned for both Dark & Light backgrounds
  const palette = isLight
    ? {
        tick: '#475569',
        grid: 'rgba(15, 23, 42, 0.09)',
        tooltipBg: '#FFFFFF',
        tooltipBorder: '#CBD5E1',
        tooltipTitle: '#0F172A',
        tooltipText: '#334155',
        primaryBar: '#65A30D',
        secondaryBar: '#0284C7',
        tertiaryBar: '#DB2777',
        mutedBar: '#CBD5E1',
        pieColors: [
          '#0284C7',
          '#65A30D',
          '#DB2777',
          '#D97706',
          '#7C3AED',
          '#059669',
          '#E11D48',
          '#2563EB',
        ],
      }
    : {
        tick: '#94A3B8',
        grid: 'rgba(255, 255, 255, 0.08)',
        tooltipBg: '#070811',
        tooltipBorder: 'rgba(255, 255, 255, 0.14)',
        tooltipTitle: '#F8FAFC',
        tooltipText: '#CBD5E1',
        primaryBar: '#D4FF00',
        secondaryBar: '#22D3EE',
        tertiaryBar: '#F472B6',
        mutedBar: 'rgba(148, 163, 184, 0.25)',
        pieColors: [
          '#22D3EE',
          '#D4FF00',
          '#F472B6',
          '#F59E0B',
          '#A78BFA',
          '#10B981',
          '#FB7185',
          '#38BDF8',
        ],
      };

  const activeMetricColor =
    winnerMetric === 'wins'
      ? palette.primaryBar
      : winnerMetric === 'points'
      ? palette.secondaryBar
      : palette.tertiaryBar;

  const activeMetricLabel =
    winnerMetric === 'wins'
      ? isAr
        ? 'الانتصارات'
        : 'Wins'
      : winnerMetric === 'points'
      ? isAr
        ? 'النقاط'
        : 'Points'
      : isAr
      ? 'الأهداف / الأشواط'
      : 'Goals / Frames';

  const hasAnyCompletedMatch = completedMatches > 0;
  const fillRatePercent =
    tournament.maxSlots > 0
      ? Math.min(100, Math.round((totalEntrants / tournament.maxSlots) * 100))
      : 0;
  const isPaidTournament = !isFreeEntryFee(tournament.entryFee);

  return (
    <section className="space-y-6">
      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-4 space-y-1">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#22D3EE]" />
            <span>{isAr ? 'نسبة اكتمال المشاركين' : 'Entrant Fill Rate'}</span>
          </div>
          <div className="text-2xl font-extrabold font-mono-num tabular-nums text-white">
            {totalEntrants}
            <span className="text-sm font-semibold text-slate-400"> / {tournament.maxSlots}</span>
          </div>
          <div className="text-[11px] font-mono-num text-[#22D3EE]">
            {isAr ? `${fillRatePercent}% ممتلئة` : `${fillRatePercent}% filled`}
          </div>
        </div>

        <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-4 space-y-1">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-[#D4FF00]" />
            <span>{isAr ? 'الأكثر فوزاً بالبطولة' : 'Current Win Leader'}</span>
          </div>
          <div className="text-lg font-extrabold text-white truncate">
            {topWinner ? topWinner.name : isAr ? 'لم تُحسم بعد' : 'Pending results'}
          </div>
          <div className="text-[11px] font-mono-num text-[#D4FF00]">
            {topWinner
              ? isAr
                ? `${topWinner.wins} انتصارات · ${topWinner.points} نقطة`
                : `${topWinner.wins} wins · ${topWinner.points} pts`
              : isAr
              ? 'بانتظار اعتماد أول مباراة'
              : 'Awaiting first verified match'}
          </div>
        </div>

        <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-4 space-y-1">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Swords className="w-3.5 h-3.5 text-[#F472B6]" />
            <span>{isAr ? 'المباريات المكتملة' : 'Completed Matches'}</span>
          </div>
          <div className="text-2xl font-extrabold font-mono-num tabular-nums text-white">
            {completedMatches}
            <span className="text-sm font-semibold text-slate-400"> / {totalMatches}</span>
          </div>
          <div className="text-[11px] font-mono-num text-slate-400">
            {totalMatches > 0
              ? isAr
                ? `${Math.round((completedMatches / totalMatches) * 100)}% من جدول الماتشات`
                : `${Math.round((completedMatches / totalMatches) * 100)}% of bracket`
              : isAr
              ? 'لا توجد ماتشات مجدولة'
              : 'No matches scheduled'}
          </div>
        </div>

        <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-4 space-y-1">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              {isPaidTournament
                ? isAr
                  ? 'حالة سداد الاشتراكات'
                  : 'Settled Entry Fees'
                : isAr
                ? 'المجموعات النشطة'
                : 'Active Groups'}
            </span>
          </div>
          <div className="text-2xl font-extrabold font-mono-num tabular-nums text-white">
            {isPaidTournament ? (
              <>
                {settledEntrantsCount}
                <span className="text-sm font-semibold text-slate-400"> / {totalEntrants}</span>
              </>
            ) : (
              groupDist.length
            )}
          </div>
          <div className="text-[11px] font-mono-num text-emerald-400">
            {isPaidTournament
              ? isAr
                ? `${Math.max(0, totalEntrants - settledEntrantsCount)} بانتظار التأكيد`
                : `${Math.max(0, totalEntrants - settledEntrantsCount)} pending`
              : isAr
              ? `${groupDist.length} مجموعات × 4 مقاعد`
              : `${groupDist.length} groups × 4 slots`}
          </div>
        </div>
      </div>

      {/* Main 2-Column Charts Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Chart 1: Top Winning Players / Teams */}
        <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <div>
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#D4FF00] shrink-0" />
                <span>
                  {isAr
                    ? 'إحصائيات اللاعبين والفرق الأكثر فوزاً'
                    : 'Top Winning Players & Teams'}
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                {isAr
                  ? 'مقارنة أعلى 8 متنافسين بناءً على النتائج المعتمدة عبر أدوار البطولة.'
                  : 'Top 8 contenders ranked by verified results across tournament rounds.'}
              </p>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              {(
                [
                  { id: 'wins', label: isAr ? 'الأكثر فوزاً' : 'Most Wins' },
                  { id: 'points', label: isAr ? 'النقاط' : 'Points' },
                  { id: 'goalsFor', label: isAr ? 'الأهداف' : 'Scored' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setWinnerMetric(m.id)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                    winnerMetric === m.id
                      ? 'bg-[#D4FF00] text-[#070811]'
                      : 'bg-[#070811] text-slate-300 border border-white/[0.08] hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {!hasAnyCompletedMatch || sortedTopPlayers.length === 0 ? (
            <div className="min-h-[290px] flex flex-col items-center justify-center text-center px-4 py-8 rounded-xl bg-[#070811]/70 border border-dashed border-white/[0.1] space-y-2">
              <Trophy className="w-8 h-8 text-amber-400/70" />
              <div className="text-sm font-bold text-white">
                {sortedTopPlayers.length === 0
                  ? isAr
                    ? 'لا يوجد مشاركون مسجلون بعد'
                    : 'No participants registered yet'
                  : isAr
                  ? 'لم تُحسم أي مباراة بعد لعرض الأكثر فوزاً'
                  : 'No completed matches yet to rank top winners'}
              </div>
              <p className="text-xs text-slate-400 max-w-sm leading-relaxed">
                {isAr
                  ? 'بمجرد اعتماد أول نتيجة مباراة في شجرة الماتشات، سيظهر هنا ترتيب اللاعبين والفرق الأكثر فوزاً ونقاطاً بالرسم البياني.'
                  : 'Once the first match result is verified, top winning players and point leaders will automatically appear here.'}
              </p>
            </div>
          ) : (
            <div dir="ltr" className="w-full h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={sortedTopPlayers}
                  layout="vertical"
                  margin={{ top: 8, right: 20, left: 10, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    axisLine={{ stroke: palette.grid }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="shortName"
                    width={118}
                    tick={{ fill: palette.tick, fontSize: 11, fontWeight: 600 }}
                    axisLine={{ stroke: palette.grid }}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: isLight ? 'rgba(15,23,42,0.04)' : 'rgba(255,255,255,0.04)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0].payload as PlayerStatRow;
                      return (
                        <div
                          dir={isAr ? 'rtl' : 'ltr'}
                          className="rounded-xl p-3 shadow-xl border text-xs space-y-1.5 min-w-[170px]"
                          style={{
                            backgroundColor: palette.tooltipBg,
                            borderColor: palette.tooltipBorder,
                            color: palette.tooltipText,
                          }}
                        >
                          <div className="font-extrabold text-sm" style={{ color: palette.tooltipTitle }}>
                            {item.name}
                          </div>
                          <div className="text-[11px] opacity-80">
                            {translateGroupName(item.groupName, lang)}
                          </div>
                          <div className="pt-1 border-t border-white/10 grid grid-cols-2 gap-x-3 gap-y-1 font-mono-num">
                            <span>{isAr ? 'الفوز:' : 'Wins:'}</span>
                            <span className="font-bold text-end">{item.wins}</span>
                            <span>{isAr ? 'النقاط:' : 'Points:'}</span>
                            <span className="font-bold text-end">{item.points}</span>
                            <span>{isAr ? 'الأهداف:' : 'Goals:'}</span>
                            <span className="font-bold text-end">{item.goalsFor}</span>
                            <span>{isAr ? 'لعب:' : 'Played:'}</span>
                            <span className="font-bold text-end">{item.matchesPlayed}</span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey={winnerMetric}
                    name={activeMetricLabel}
                    fill={activeMetricColor}
                    radius={[0, 6, 6, 0]}
                    barSize={20}
                  >
                    {sortedTopPlayers.map((entry, idx) => (
                      <Cell
                        key={entry.id}
                        fill={idx === 0 ? activeMetricColor : idx === 1 ? palette.secondaryBar : activeMetricColor}
                        fillOpacity={idx === 0 ? 1 : Math.max(0.55, 0.92 - idx * 0.06)}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 2: Participation Distribution by Groups */}
        <div className="bg-[#0E1222] border border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
            <div>
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-[#22D3EE] shrink-0" />
                <span>
                  {isAr
                    ? 'توزيع المشاركات حسب المجموعات'
                    : 'Participation Distribution by Group'}
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                {isAr
                  ? 'رصد توزيع الفرق واللاعبين عبر المجموعات ونسبة اكتمال كل مجموعة (4 مقاعد).'
                  : 'Track entrant counts, open slots per group (4 seats each), and match completion.'}
              </p>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              {(
                [
                  { id: 'slots', label: isAr ? 'المشاركون والمقاعد' : 'Entrants vs Open' },
                  { id: 'share', label: isAr ? 'النسبة الدائرية' : 'Group Share' },
                  { id: 'progress', label: isAr ? 'تقدم المباريات' : 'Match Progress' },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setGroupMode(mode.id)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                    groupMode === mode.id
                      ? 'bg-[#22D3EE] text-[#070811]'
                      : 'bg-[#070811] text-slate-300 border border-white/[0.08] hover:text-white'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          {groupDist.length === 0 ? (
            <div className="min-h-[290px] flex items-center justify-center text-xs text-slate-400">
              {isAr ? 'لا توجد مجموعات مفعّلة في هذه البطولة.' : 'No active groups found.'}
            </div>
          ) : groupMode === 'share' ? (
            pieGroupData.length === 0 ? (
              <div className="min-h-[290px] flex flex-col items-center justify-center text-center px-4 py-8 rounded-xl bg-[#070811]/70 border border-dashed border-white/[0.1] space-y-2">
                <Users className="w-8 h-8 text-[#22D3EE]/70" />
                <div className="text-sm font-bold text-white">
                  {isAr ? 'لا توجد مشاركات مسجلة بالمجموعات بعد' : 'No group entrants yet'}
                </div>
                <p className="text-xs text-slate-400">
                  {isAr
                    ? 'ستظهر النسبة الدائرية لتوزيع المجموعات بمجرد تسجيل أول مشارك.'
                    : 'The group share chart will populate once the first player registers.'}
                </p>
              </div>
            ) : (
              <div dir="ltr" className="w-full h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieGroupData}
                      dataKey="registered"
                      nameKey="name"
                      cx="50%"
                      cy="48%"
                      innerRadius={58}
                      outerRadius={96}
                      paddingAngle={3}
                    >
                      {pieGroupData.map((entry, idx) => (
                        <Cell
                          key={entry.key}
                          fill={palette.pieColors[idx % palette.pieColors.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const item = payload[0].payload as GroupDistRow;
                        const sharePct =
                          totalEntrants > 0
                            ? Math.round((item.registered / totalEntrants) * 100)
                            : 0;
                        return (
                          <div
                            dir={isAr ? 'rtl' : 'ltr'}
                            className="rounded-xl p-3 shadow-xl border text-xs space-y-1 min-w-[160px]"
                            style={{
                              backgroundColor: palette.tooltipBg,
                              borderColor: palette.tooltipBorder,
                              color: palette.tooltipText,
                            }}
                          >
                            <div className="font-extrabold" style={{ color: palette.tooltipTitle }}>
                              {item.name}
                            </div>
                            <div className="font-mono-num flex justify-between gap-4">
                              <span>{isAr ? 'المشاركون:' : 'Entrants:'}</span>
                              <span className="font-bold">
                                {item.registered} / 4 ({sharePct}%)
                              </span>
                            </div>
                            <div className="font-mono-num flex justify-between gap-4">
                              <span>{isAr ? 'المباريات:' : 'Matches:'}</span>
                              <span className="font-bold">
                                {item.completedMatches} / {item.totalMatches}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                      formatter={(value) => (
                        <span style={{ color: palette.tick }}>{String(value)}</span>
                      )}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )
          ) : (
            <div dir="ltr" className="w-full h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={groupDist}
                  margin={{ top: 10, right: 16, left: 0, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                  <XAxis
                    dataKey="shortName"
                    tick={{ fill: palette.tick, fontSize: 11, fontWeight: 600 }}
                    axisLine={{ stroke: palette.grid }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    axisLine={{ stroke: palette.grid }}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: isLight ? 'rgba(15,23,42,0.04)' : 'rgba(255,255,255,0.04)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0].payload as GroupDistRow;
                      return (
                        <div
                          dir={isAr ? 'rtl' : 'ltr'}
                          className="rounded-xl p-3 shadow-xl border text-xs space-y-1.5 min-w-[175px]"
                          style={{
                            backgroundColor: palette.tooltipBg,
                            borderColor: palette.tooltipBorder,
                            color: palette.tooltipText,
                          }}
                        >
                          <div className="font-extrabold text-sm" style={{ color: palette.tooltipTitle }}>
                            {item.name}
                          </div>
                          <div className="pt-1 border-t border-white/10 grid grid-cols-2 gap-x-3 gap-y-1 font-mono-num">
                            <span>{isAr ? 'المسجلون:' : 'Registered:'}</span>
                            <span className="font-bold text-end">{item.registered} / 4</span>
                            <span>{isAr ? 'مقاعد متاحة:' : 'Open slots:'}</span>
                            <span className="font-bold text-end">{item.available}</span>
                            {isPaidTournament && (
                              <>
                                <span>{isAr ? 'سدد الرسوم:' : 'Fee settled:'}</span>
                                <span className="font-bold text-end">{item.paidCount}</span>
                              </>
                            )}
                            <span>{isAr ? 'مباريات مكتملة:' : 'Matches done:'}</span>
                            <span className="font-bold text-end">
                              {item.completedMatches} / {item.totalMatches}
                            </span>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                    formatter={(value) => (
                      <span style={{ color: palette.tick }}>{String(value)}</span>
                    )}
                  />
                  {groupMode === 'slots' ? (
                    <>
                      <Bar
                        dataKey="registered"
                        name={isAr ? 'المشاركون المسجلون' : 'Registered'}
                        stackId="slots"
                        fill={palette.secondaryBar}
                        radius={[0, 0, 0, 0]}
                        barSize={26}
                      />
                      <Bar
                        dataKey="available"
                        name={isAr ? 'مقاعد متاحة' : 'Open Slots'}
                        stackId="slots"
                        fill={palette.mutedBar}
                        radius={[6, 6, 0, 0]}
                        barSize={26}
                      />
                    </>
                  ) : (
                    <>
                      <Bar
                        dataKey="completedMatches"
                        name={isAr ? 'مباريات مكتملة' : 'Completed'}
                        stackId="matches"
                        fill={palette.primaryBar}
                        radius={[0, 0, 0, 0]}
                        barSize={26}
                      />
                      <Bar
                        dataKey="remainingMatches"
                        name={isAr ? 'مباريات متبقية' : 'Remaining'}
                        stackId="matches"
                        fill={palette.tertiaryBar}
                        radius={[6, 6, 0, 0]}
                        barSize={26}
                      />
                    </>
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
