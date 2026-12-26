import type { ReactNode } from 'react';
import { Calendar, Clock, Mail, MapPin } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import {
  translateGroupName,
  translateLeg,
  translateNotificationDeliveryNote,
  translateRoundName,
  translateSchedule,
} from '../i18n/helpers.ts';
import type {
  BracketParticipant,
  PlayerNotification,
  PlayerProfile,
  ScheduledFixtureMatchItem,
  Tournament,
} from '../types.ts';
import { parseFixtureDateParts } from '../utils/emailTemplate.ts';

function normKey(v?: string): string {
  return String(v || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

function isPlayerInParticipant(p: BracketParticipant | null, profile: PlayerProfile): boolean {
  if (!p || p.isDummy) return false;
  if (p.registeredByUid && profile.id && p.registeredByUid === profile.id) return true;
  const myHandle = normKey(profile.handle);
  const myCode = normKey(profile.playerCode);
  const myName = normKey(profile.displayName);
  const myEmail = (profile.email || '').trim().toLowerCase();

  if (myEmail && p.email && p.email.trim().toLowerCase() === myEmail) return true;
  if (myHandle && (normKey(p.username) === myHandle || normKey(p.teammateUsername) === myHandle)) {
    return true;
  }
  if (myCode && (normKey(p.username) === myCode || normKey(p.teammateUsername) === myCode)) {
    return true;
  }
  if (
    (p.rosterMembers || []).some(
      (rm) =>
        (myHandle && normKey(rm.username) === myHandle) ||
        (myCode && normKey(rm.username) === myCode) ||
        (myName && normKey(rm.name) === myName)
    )
  ) {
    return true;
  }
  return false;
}

interface TeamTournamentFixtureGroup {
  tournament: Tournament;
  teamName: string;
  fixtures: ScheduledFixtureMatchItem[];
  latestNotification?: PlayerNotification;
}

export function FixtureScheduleBoard({
  profile,
  tournaments,
  notifications = [],
  focusTournamentId,
  onOpenTournament,
  emptyFallback = null,
}: {
  profile: PlayerProfile;
  tournaments: Tournament[];
  notifications?: PlayerNotification[];
  focusTournamentId?: string;
  onOpenTournament?: (tournamentId: string) => void;
  emptyFallback?: ReactNode;
}) {
  const { lang, isAr } = useLanguage();

  const targetTournaments = focusTournamentId
    ? tournaments.filter((t) => t.id === focusTournamentId)
    : tournaments;

  const groups: TeamTournamentFixtureGroup[] = [];

  for (const t of targetTournaments) {
    let matchedTeamName = '';
    const collected: {
      item: ScheduledFixtureMatchItem;
      roundIdx: number;
      matchNum: number;
    }[] = [];
    const seenMatchIds = new Set<string>();

    for (const r of t.rounds || []) {
      for (const m of r.matches || []) {
        const inA = isPlayerInParticipant(m.participantA, profile);
        const inB = isPlayerInParticipant(m.participantB, profile);
        if (!inA && !inB) continue;

        const selfSide = inA ? m.participantA : m.participantB;
        const oppSide = inA ? m.participantB : m.participantA;
        if (!matchedTeamName && selfSide) {
          matchedTeamName = (selfSide.teamName || selfSide.name).trim();
        }
        if (seenMatchIds.has(m.id)) continue;

        const hasSchedule = Boolean(m.scheduledAt && m.scheduledAt !== 'لم يتحدد');
        if (!hasSchedule) continue;
        seenMatchIds.add(m.id);

        const computedMs =
          typeof m.scheduledAtMs === 'number' && Number.isFinite(m.scheduledAtMs)
            ? m.scheduledAtMs
            : m.scheduledDate
            ? new Date(`${m.scheduledDate}T12:00:00`).getTime()
            : undefined;

        collected.push({
          item: {
            matchId: m.id,
            matchNumber: m.matchNumber,
            roundName: r.nameAr,
            groupName: m.groupName || selfSide?.groupName || 'عام',
            leg: m.leg,
            teamAName: m.participantA?.name || (isAr ? 'بانتظار المتأهل' : 'TBD'),
            teamBName: m.participantB?.name || (isAr ? 'بانتظار المتأهل' : 'TBD'),
            opponentName: oppSide?.name || (isAr ? 'بانتظار المتأهل' : 'TBD'),
            scheduledAt: m.scheduledAt || 'لم يتحدد',
            scheduledDate: m.scheduledDate,
            scheduledTime: m.scheduledTime,
            scheduledPeriod: m.scheduledPeriod,
            scheduledDay: m.scheduledDay,
            scheduledAtMs: Number.isFinite(computedMs) ? computedMs : undefined,
            status: m.status,
            isNextUpcoming: false,
          },
          roundIdx: r.roundIndex,
          matchNum: m.matchNumber,
        });
      }
    }

    collected.sort((a, b) => {
      const aMs = a.item.scheduledAtMs ?? Number.MAX_SAFE_INTEGER;
      const bMs = b.item.scheduledAtMs ?? Number.MAX_SAFE_INTEGER;
      if (aMs !== bMs) return aMs - bMs;
      const aDate = a.item.scheduledDate || '9999-9-9';
      const bDate = b.item.scheduledDate || '9999-9-9';
      if (aDate !== bDate) return aDate.localeCompare(bDate);
      if (a.roundIdx !== b.roundIdx) return a.roundIdx - b.roundIdx;
      return a.matchNum - b.matchNum;
    });

    const fixtures = collected.map((c) => c.item);
    const nextIdx = fixtures.findIndex((fx) => fx.status !== 'completed');
    if (nextIdx !== -1) {
      fixtures[nextIdx] = { ...fixtures[nextIdx], isNextUpcoming: true };
    }

    const latestNotif = notifications.find((n) => n.tournamentId === t.id);

    if (fixtures.length > 0) {
      groups.push({
        tournament: t,
        teamName: matchedTeamName || profile.displayName,
        fixtures,
        latestNotification: latestNotif,
      });
    }
  }

  if (groups.length === 0) return <>{emptyFallback}</>;

  return (
    <div className="space-y-4">
      {groups.map(({ tournament, teamName, fixtures, latestNotification }) => {
        const months = Array.from(
          new Set(
            fixtures
              .map((fx) => parseFixtureDateParts(fx, lang))
              .filter((p) => p.hasDate && p.monthLabel)
              .map((p) => p.monthLabel)
          )
        );
        const spanSubtitle =
          months.length > 0 ? months.join(isAr ? ' و' : ' & ') : tournament.title;

        return (
          <div
            key={tournament.id}
            className="rounded-2xl border border-[#D4FF00]/25 bg-[#0E1222] overflow-hidden shadow-lg"
          >
            <div className="h-[3px] w-full arena-gradient-bar" />
            {/* Header Banner matching Arena Pro palette */}
            <div className="px-4 sm:px-6 py-4 bg-[#070811] border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-slate-400 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#D4FF00]" />
                  <span>{tournament.title}</span>
                  {tournament.venueName && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-[#22D3EE]" />
                        {tournament.venueName}
                      </span>
                    </>
                  )}
                </div>
                <h3 className="text-base sm:text-lg font-black text-white">
                  {isAr ? (
                    <>
                      مباريات <span className="text-[#D4FF00]">{teamName}</span> القادمة
                    </>
                  ) : (
                    <>
                      Upcoming Matches for <span className="text-[#D4FF00]">{teamName}</span>
                    </>
                  )}
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1 rounded-md bg-[#22D3EE]/10 border border-[#22D3EE]/30 text-[#22D3EE] text-[11px] font-bold">
                  {spanSubtitle}
                </span>
                {onOpenTournament && (
                  <button
                    type="button"
                    onClick={() => onOpenTournament(tournament.id)}
                    className="min-h-[32px] px-3 rounded-lg bg-[#D4FF00]/10 hover:bg-[#D4FF00]/20 border border-[#D4FF00]/35 text-[11px] font-bold text-[#D4FF00] transition-colors"
                  >
                    {isAr ? 'عرض جدول البطولة' : 'Open Bracket'}
                  </button>
                )}
              </div>
            </div>

            {/* Chronological Fixture Strips */}
            <div className="p-3 sm:p-4 space-y-3">
              {fixtures.map((fx) => {
                const parsed = parseFixtureDateParts(fx, lang);
                const roundLabel = translateRoundName(fx.roundName, lang);
                const groupLabel = translateGroupName(fx.groupName, lang);
                const legLabel = fx.leg ? translateLeg(fx.leg, lang) : '';
                const footerMeta = [roundLabel, groupLabel, legLabel, tournament.venueName]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <div key={fx.matchId} className="space-y-0">
                    {fx.isNextUpcoming && (
                      <div className={`flex ${isAr ? 'justify-end' : 'justify-start'} px-2`}>
                        <span className="px-3 py-0.5 rounded-t-lg bg-[#D4FF00] text-[#070811] text-[10px] font-extrabold tracking-wide">
                          {isAr ? 'المباراة القادمة' : 'Next Match'}
                        </span>
                      </div>
                    )}

                    <div
                      className={`rounded-xl overflow-hidden border flex items-stretch bg-[#070811] text-white ${
                        fx.isNextUpcoming
                          ? 'border-[#D4FF00]/50 shadow-[0_0_18px_rgba(212,255,0,0.14)]'
                          : 'border-white/[0.08]'
                      }`}
                    >
                      {/* Right-hand (in RTL) Date Block in Arena Pro dark neon */}
                      <div className="w-[82px] sm:w-[96px] shrink-0 bg-gradient-to-b from-[#151B33] to-[#0B0F1E] border-e border-white/[0.08] text-white flex flex-col items-center justify-center px-2 py-2.5 text-center">
                        <span className="text-[10px] font-bold text-[#22D3EE] leading-tight">
                          {parsed.dayOfWeek}
                        </span>
                        <span className="text-2xl sm:text-[26px] font-black font-mono-num text-[#D4FF00] leading-none my-0.5">
                          {parsed.dayNumber}
                        </span>
                        <span className="text-[10px] font-bold text-slate-200 leading-tight truncate max-w-full">
                          {parsed.monthLabel}
                        </span>
                      </div>

                      {/* Matchup + Time + Bottom Strip */}
                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div className="px-3 py-2.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                          <div className="text-center font-extrabold text-xs sm:text-sm text-white truncate">
                            {fx.teamAName}
                          </div>

                          <div className="flex flex-col items-center justify-center px-1">
                            <span className="text-base sm:text-lg font-black italic text-[#F02E97] leading-none tracking-wider">
                              VS
                            </span>
                            <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#22D3EE]/15 border border-[#22D3EE]/35 text-[#22D3EE] text-[10px] font-bold whitespace-nowrap">
                              <Clock className="w-2.5 h-2.5" />
                              <span>{parsed.timeLabel}</span>
                            </span>
                          </div>

                          <div className="text-center font-extrabold text-xs sm:text-sm text-white truncate">
                            {fx.teamBName}
                          </div>
                        </div>

                        <div className="bg-[#11162B] border-t border-white/[0.06] text-slate-300 text-[10px] sm:text-[11px] font-bold text-center px-3 py-1.5 truncate">
                          {footerMeta || translateSchedule(fx.scheduledAt, lang)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {latestNotification && (
                <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-[#D4FF00]" />
                    <span>{translateNotificationDeliveryNote(latestNotification, lang)}</span>
                  </span>
                  {latestNotification.recipientEmail && (
                    <span dir="ltr" className="font-mono-num text-emerald-300">
                      {latestNotification.recipientEmail}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
