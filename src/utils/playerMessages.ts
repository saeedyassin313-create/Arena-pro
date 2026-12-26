import { computeGroupStandings } from '../data/seed.ts';
import type {
  BracketParticipant,
  PaymentLogRecord,
  PlayerNotification,
  PlayerProfile,
  Tournament,
} from '../types.ts';
import { getTeamCheckInSummary, normalizeCheckInKey } from './checkin.ts';
import { getPlayerTournamentPlacement } from './tournamentPlacement.ts';

export type PlayerMilestoneKind =
  | 'booked'
  | 'schedule_ready'
  | 'player_ready'
  | 'team_ready'
  | 'match_time'
  | 'match_won'
  | 'match_lost'
  | 'qualified'
  | 'podium_rank1'
  | 'podium_rank2'
  | 'podium_rank3'
  | 'top_scorer'
  | 'admin_notice';

export type PlayerMessageTone =
  | 'gold'
  | 'silver'
  | 'bronze'
  | 'win'
  | 'loss'
  | 'qualified'
  | 'goals'
  | 'schedule'
  | 'default';

export interface PlayerStatusMessage {
  id: string;
  kind: PlayerMilestoneKind;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  tournamentId?: string;
  tournamentTitle?: string;
  metaLabel?: string;
  actionType?: 'open_schedule' | 'open_bracket';
  accentTone?: PlayerMessageTone;
  priority: number;
}

function isProfileParticipant(
  p: BracketParticipant | null | undefined,
  profile: PlayerProfile
): boolean {
  if (!p || p.isDummy) return false;
  if (p.registeredByUid && profile.id && p.registeredByUid === profile.id) return true;
  const myHandle = normalizeCheckInKey(profile.handle);
  const myCode = normalizeCheckInKey(profile.playerCode);
  const myName = normalizeCheckInKey(profile.displayName);
  const myEmail = (profile.email || '').trim().toLowerCase();

  if (myEmail && p.email && p.email.trim().toLowerCase() === myEmail) return true;
  if (
    myHandle &&
    (normalizeCheckInKey(p.username) === myHandle ||
      normalizeCheckInKey(p.teammateUsername) === myHandle)
  ) {
    return true;
  }
  if (
    myCode &&
    (normalizeCheckInKey(p.username) === myCode ||
      normalizeCheckInKey(p.teammateUsername) === myCode)
  ) {
    return true;
  }
  if (
    (p.rosterMembers || []).some(
      (rm) =>
        (myHandle && normalizeCheckInKey(rm.username) === myHandle) ||
        (myCode && normalizeCheckInKey(rm.username) === myCode) ||
        (myName && normalizeCheckInKey(rm.name) === myName)
    )
  ) {
    return true;
  }
  return false;
}

function findMyParticipantInTournament(
  t: Tournament,
  profile: PlayerProfile
): BracketParticipant | null {
  for (const r of t.rounds || []) {
    for (const m of r.matches || []) {
      if (isProfileParticipant(m.participantA, profile)) return m.participantA;
      if (isProfileParticipant(m.participantB, profile)) return m.participantB;
    }
  }
  return null;
}

function participantTeamKey(p: BracketParticipant): string {
  const handle = normalizeCheckInKey(p.username);
  const team = normalizeCheckInKey(p.teamName || p.name);
  if (handle && team) return `${team}::${handle}`;
  return p.id || team || handle;
}

function isSameTeamParticipant(
  candidate: BracketParticipant | null | undefined,
  myParticipant: BracketParticipant,
  profile: PlayerProfile
): boolean {
  if (!candidate || candidate.isDummy) return false;
  if (isProfileParticipant(candidate, profile)) return true;
  if (candidate.id === myParticipant.id) return true;
  return participantTeamKey(candidate) === participantTeamKey(myParticipant);
}

export function buildPlayerStatusMessages({
  profile,
  tournaments,
  notifications = [],
  paymentLogs = [],
  nowMs = Date.now(),
}: {
  profile: PlayerProfile;
  tournaments: Tournament[];
  notifications?: PlayerNotification[];
  paymentLogs?: PaymentLogRecord[];
  nowMs?: number;
}): PlayerStatusMessage[] {
  const out: PlayerStatusMessage[] = [];
  const seenIds = new Set<string>();
  const myHandle = normalizeCheckInKey(profile.handle);
  const myCode = normalizeCheckInKey(profile.playerCode);
  const myName = normalizeCheckInKey(profile.displayName);

  const pushUnique = (msg: PlayerStatusMessage) => {
    if (seenIds.has(msg.id)) return;
    seenIds.add(msg.id);
    out.push(msg);
  };

  for (const t of tournaments) {
    const participant = findMyParticipantInTournament(t, profile);
    const hasBookingLog = paymentLogs.some((l) => l.tournamentId === t.id);
    const isBooked =
      Boolean(participant) ||
      profile.registeredTournamentIds.includes(t.id) ||
      hasBookingLog;

    // 1. Booking Confirmed: "تم الحجز"
    if (isBooked) {
      pushUnique({
        id: `booked:${t.id}`,
        kind: 'booked',
        titleAr: 'تم الحجز ✓',
        titleEn: 'Booking Confirmed ✓',
        bodyAr: `تم تأكيد حجزك في بطولة ${t.title}${participant?.groupName ? ` · ${participant.groupName}` : ''}`,
        bodyEn: `Your registration is confirmed for ${t.title}${participant?.groupName ? ` · ${participant.groupName}` : ''}`,
        tournamentId: t.id,
        tournamentTitle: t.title,
        priority: 30,
      });
    }

    if (!isBooked && !participant) continue;

    // Track matches, wins, losses, scheduled fixtures & goals across the tournament
    const myScheduledMatches: {
      matchId: string;
      matchNumber: number;
      opponentName: string;
      scheduledAt: string;
      scheduledAtMs?: number;
      status: string;
    }[] = [];
    const seenMatchIds = new Set<string>();
    const teamGoalsMap = new Map<string, { label: string; goals: number }>();
    let totalAssignableMatches = 0;
    let totalScheduledMatches = 0;
    let completedNonDummyMatches = 0;

    for (const r of t.rounds || []) {
      for (const m of r.matches || []) {
        const hasRealA = Boolean(m.participantA && !m.participantA.isDummy);
        const hasRealB = Boolean(m.participantB && !m.participantB.isDummy);
        if (hasRealA && hasRealB) {
          totalAssignableMatches += 1;
          if (m.scheduledAt && m.scheduledAt !== 'لم يتحدد') {
            totalScheduledMatches += 1;
          }
        }

        // Accumulate goals for top-scoring team detection
        if (
          m.status === 'completed' &&
          hasRealA &&
          hasRealB &&
          typeof m.scoreA === 'number' &&
          typeof m.scoreB === 'number'
        ) {
          completedNonDummyMatches += 1;
          const pA = m.participantA!;
          const pB = m.participantB!;
          const kA = participantTeamKey(pA);
          const kB = participantTeamKey(pB);
          const prevA = teamGoalsMap.get(kA) || {
            label: pA.teamName || pA.name,
            goals: 0,
          };
          prevA.goals += Math.max(0, Number(m.scoreA) || 0);
          teamGoalsMap.set(kA, prevA);

          const prevB = teamGoalsMap.get(kB) || {
            label: pB.teamName || pB.name,
            goals: 0,
          };
          prevB.goals += Math.max(0, Number(m.scoreB) || 0);
          teamGoalsMap.set(kB, prevB);
        }

        const inA = isProfileParticipant(m.participantA, profile);
        const inB = isProfileParticipant(m.participantB, profile);
        if (!inA && !inB) continue;
        if (seenMatchIds.has(m.id)) continue;
        seenMatchIds.add(m.id);

        const mySide = inA ? m.participantA! : m.participantB!;
        const opp = inA ? m.participantB : m.participantA;
        const oppName = opp?.teamName || opp?.name || (opp ? opp.name : 'TBD');

        if (m.scheduledAt && m.scheduledAt !== 'لم يتحدد') {
          const computedMs =
            typeof m.scheduledAtMs === 'number' && Number.isFinite(m.scheduledAtMs)
              ? m.scheduledAtMs
              : m.scheduledDate
              ? new Date(`${m.scheduledDate}T12:00:00`).getTime()
              : undefined;
          myScheduledMatches.push({
            matchId: m.id,
            matchNumber: m.matchNumber,
            opponentName: oppName,
            scheduledAt: m.scheduledAt,
            scheduledAtMs: Number.isFinite(computedMs) ? computedMs : undefined,
            status: m.status,
          });
        }

        // Win / Loss notification per completed match
        if (m.status === 'completed' && opp && !opp.isDummy) {
          const hasScores = typeof m.scoreA === 'number' && typeof m.scoreB === 'number';
          const myScore = inA ? m.scoreA : m.scoreB;
          const oppScore = inA ? m.scoreB : m.scoreA;
          const scoreLabel =
            typeof myScore === 'number' && typeof oppScore === 'number'
              ? `${myScore} - ${oppScore}`
              : '';

          let wonMatch: boolean | null = null;
          if (m.winnerId) {
            wonMatch = m.winnerId === mySide.id;
          } else if (hasScores && m.scoreA !== m.scoreB) {
            wonMatch = (myScore as number) > (oppScore as number);
          } else if (m.tieWinnerId) {
            wonMatch = m.tieWinnerId === mySide.id;
          }

          if (wonMatch === true) {
            pushUnique({
              id: `match-won:${t.id}:${m.id}`,
              kind: 'match_won',
              accentTone: 'win',
              titleAr: 'انت كسبت المباراة! 🏆',
              titleEn: 'You Won the Match! 🏆',
              bodyAr: `ألف مبروك! فوز مستحق في مباراة #${m.matchNumber} أمام ${oppName}${scoreLabel ? ` (${scoreLabel})` : ''} · ${r.nameAr} (${t.title})`,
              bodyEn: `Congrats! You won Match #${m.matchNumber} vs ${oppName}${scoreLabel ? ` (${scoreLabel})` : ''} · ${r.nameAr} (${t.title})`,
              tournamentId: t.id,
              tournamentTitle: t.title,
              metaLabel: scoreLabel || r.nameAr,
              actionType: 'open_bracket',
              priority: 72,
            });
          } else if (wonMatch === false) {
            pushUnique({
              id: `match-lost:${t.id}:${m.id}`,
              kind: 'match_lost',
              accentTone: 'loss',
              titleAr: 'انت خسرت المباراة 💔',
              titleEn: 'Match Lost 💔',
              bodyAr: `هاردلك! خسرت مباراة #${m.matchNumber} أمام ${oppName}${scoreLabel ? ` (${scoreLabel})` : ''} · ${r.nameAr} (${t.title}) — الجاي أحسن!`,
              bodyEn: `Hard luck! You lost Match #${m.matchNumber} vs ${oppName}${scoreLabel ? ` (${scoreLabel})` : ''} · ${r.nameAr} (${t.title})`,
              tournamentId: t.id,
              tournamentTitle: t.title,
              metaLabel: scoreLabel || r.nameAr,
              actionType: 'open_bracket',
              priority: 70,
            });
          }
        }
      }
    }

    // 2. Matches Schedule Ready / Full Schedule Completed ("شوف الجدول بتاعك")
    const tournamentScheduleDone =
      totalAssignableMatches > 0 && totalScheduledMatches >= totalAssignableMatches;

    if (myScheduledMatches.length > 0) {
      const nextMatch =
        myScheduledMatches.find((m) => m.status !== 'completed') || myScheduledMatches[0];
      pushUnique({
        id: `schedule-ready:${t.id}`,
        kind: 'schedule_ready',
        accentTone: 'schedule',
        titleAr: tournamentScheduleDone
          ? 'الجدول خلص بالكامل — شوف الجدول بتاعك 📅'
          : 'ماتشاتك جاهزة — شوف الجدول بتاعك 📅',
        titleEn: tournamentScheduleDone
          ? 'Full Schedule Ready — View Your Schedule 📅'
          : 'Your Matches Are Ready — View Schedule 📅',
        bodyAr: tournamentScheduleDone
          ? `اكتمل جدول بطولة ${t.title} وتم تحديد ${myScheduledMatches.length} مباراة لك · أقرب موعد: ${nextMatch.scheduledAt}. اضغط «شوف الجدول بتاعك» لفتحه.`
          : `تم تحديد ${myScheduledMatches.length} مباراة لك في ${t.title} · أقرب موعد: ${nextMatch.scheduledAt}. اضغط «شوف الجدول بتاعك».`,
        bodyEn: `${myScheduledMatches.length} match(es) scheduled in ${t.title} · Next: ${nextMatch.scheduledAt}. Tap to view your schedule.`,
        tournamentId: t.id,
        tournamentTitle: t.title,
        metaLabel: nextMatch.scheduledAt,
        actionType: 'open_schedule',
        priority: 45,
      });
    }

    // 3. Match Time Reached: notify for every match whose scheduled time has arrived
    for (const sm of myScheduledMatches) {
      if (sm.status === 'completed') continue;
      if (typeof sm.scheduledAtMs === 'number' && nowMs >= sm.scheduledAtMs) {
        pushUnique({
          id: `match-due:${t.id}:${sm.matchId}`,
          kind: 'match_time',
          titleAr: 'حان وقت مباراتك الآن ⏰',
          titleEn: "It's Your Match Time Now ⏰",
          bodyAr: `مباراة #${sm.matchNumber} ضد ${sm.opponentName} في ${t.title} (${sm.scheduledAt})`,
          bodyEn: `Match #${sm.matchNumber} vs ${sm.opponentName} in ${t.title} (${sm.scheduledAt})`,
          tournamentId: t.id,
          tournamentTitle: t.title,
          metaLabel: sm.scheduledAt,
          actionType: 'open_schedule',
          priority: 95,
        });
      }
    }

    // 4 & 5. QR Scan Check-In ("أنت جاهز") and Full Team Ready ("التيم جاهز")
    if (participant) {
      const summary = getTeamCheckInSummary(participant, t.modeTag);
      const checkedHandlesSet = new Set(
        (participant.checkedInHandles || []).map((h) => normalizeCheckInKey(h)).filter(Boolean)
      );
      const checkedSelf =
        summary.members.some(
          (m) =>
            m.checkedIn &&
            ((myHandle && normalizeCheckInKey(m.handle) === myHandle) ||
              (myCode && normalizeCheckInKey(m.handle) === myCode) ||
              (myName && normalizeCheckInKey(m.name) === myName))
        ) ||
        (Boolean(myHandle) && checkedHandlesSet.has(myHandle)) ||
        (Boolean(myCode) && checkedHandlesSet.has(myCode)) ||
        (Boolean(myName) && checkedHandlesSet.has(myName));
      const isSingleOrCaptainChecked =
        checkedSelf ||
        (checkedHandlesSet.size > 0 &&
          (t.modeTag === '1v1' ||
            (participant.registeredByUid && participant.registeredByUid === profile.id) ||
            summary.arrivedCount > 0));

      if (isSingleOrCaptainChecked) {
        pushUnique({
          id: `player-ready:${t.id}`,
          kind: 'player_ready',
          titleAr: 'أنت جاهز ✓',
          titleEn: 'You Are Ready ✓',
          bodyAr: `تم مسح كود حضورك (Scan) بنجاح في ${t.title}.`,
          bodyEn: `Your QR check-in scan is confirmed for ${t.title}.`,
          tournamentId: t.id,
          tournamentTitle: t.title,
          priority: 60,
        });
      }

      if (summary.requiredCount > 1 && summary.status === 'team_ready') {
        const teamLabel = participant.teamName || participant.name;
        pushUnique({
          id: `team-ready:${t.id}`,
          kind: 'team_ready',
          titleAr: 'التيم جاهز 🔥',
          titleEn: 'Team Ready 🔥',
          bodyAr: `اكتمل حضور وجاهزية كل أعضاء فريق ${teamLabel} (${summary.arrivedCount}/${summary.requiredCount}) في ${t.title}!`,
          bodyEn: `All members of ${teamLabel} (${summary.arrivedCount}/${summary.requiredCount}) are checked in for ${t.title}!`,
          tournamentId: t.id,
          tournamentTitle: t.title,
          priority: 75,
        });
      }

      // 6. Qualified to Knockout / Specific Round ("اتأهل ل دور كذا")
      const rounds = t.rounds || [];
      const groupRound = rounds.find((r) => r.roundIndex === 0);
      if (groupRound) {
        const groupMatches = groupRound.matches.filter(
          (m) => m.groupName === participant.groupName && m.participantA && m.participantB
        );
        const groupFinished =
          groupMatches.length > 0 && groupMatches.every((m) => m.status === 'completed');
        if (groupFinished) {
          const standings = computeGroupStandings(t)[participant.groupName] || [];
          const rankIdx = standings.findIndex((row) =>
            isSameTeamParticipant(row.participant, participant, profile)
          );
          if (rankIdx === 0 || rankIdx === 1) {
            const nextRound = rounds.find((r) => r.roundIndex === 1);
            const targetRoundName = nextRound?.nameAr || 'الأدوار الإقصائية';
            pushUnique({
              id: `qualified-group:${t.id}:1`,
              kind: 'qualified',
              accentTone: 'qualified',
              titleAr: `تأهلت إلى ${targetRoundName}! 🎯`,
              titleEn: `Qualified for ${targetRoundName}! 🎯`,
              bodyAr: `تصدّرت ${rankIdx === 0 ? 'المركز الأول' : 'المركز الثاني'} في ${participant.groupName} وتأهلت رسمياً إلى ${targetRoundName} في ${t.title}!`,
              bodyEn: `Finished #${rankIdx + 1} in ${participant.groupName} and advanced to ${targetRoundName} in ${t.title}!`,
              tournamentId: t.id,
              tournamentTitle: t.title,
              metaLabel: targetRoundName,
              actionType: 'open_bracket',
              priority: 82,
            });
          }
        }
      }

      for (const r of rounds) {
        if (r.roundIndex < 1) continue;
        const inNonThirdPlaceRound = r.matches.some(
          (m) =>
            !m.isThirdPlace &&
            (isProfileParticipant(m.participantA, profile) ||
              isProfileParticipant(m.participantB, profile))
        );
        if (inNonThirdPlaceRound) {
          const roundTitle =
            r.nameAr === 'دور الـ 4' ? 'نصف النهائي (دور الـ 4)' : r.nameAr;
          pushUnique({
            id: `qualified-round:${t.id}:${r.roundIndex}`,
            kind: 'qualified',
            accentTone: 'qualified',
            titleAr: `تأهلت إلى ${roundTitle}! 🎯`,
            titleEn: `Reached ${r.nameAr}! 🎯`,
            bodyAr: `أنت الآن ضمن المتأهلين في ${roundTitle} ببطولة ${t.title} — بالتوفيق!`,
            bodyEn: `You are competing in ${r.nameAr} of ${t.title} — good luck!`,
            tournamentId: t.id,
            tournamentTitle: t.title,
            metaLabel: roundTitle,
            actionType: 'open_bracket',
            priority: 80 + r.roundIndex,
          });
        }
      }

      // 7. Top 3 Placement Colored Messages (1st Gold, 2nd Silver, 3rd Bronze)
      const placement = getPlayerTournamentPlacement(t, profile);
      if (placement) {
        if (placement.outcome === 'rank1') {
          pushUnique({
            id: `podium-rank1:${t.id}`,
            kind: 'podium_rank1',
            accentTone: 'gold',
            titleAr: '🥇 المركز الأول — بطل البطولة!',
            titleEn: '🥇 1st Place — Tournament Champion!',
            bodyAr: `إنجاز ذهبي! توّجت بالمركز الأول في ${t.title}${placement.detailAr ? ` · ${placement.detailAr}` : ''}`,
            bodyEn: `Golden finish! You won 1st Place in ${t.title}${placement.detailEn ? ` · ${placement.detailEn}` : ''}`,
            tournamentId: t.id,
            tournamentTitle: t.title,
            metaLabel: 'المركز الأول · Gold',
            actionType: 'open_bracket',
            priority: 100,
          });
        } else if (placement.outcome === 'rank2') {
          pushUnique({
            id: `podium-rank2:${t.id}`,
            kind: 'podium_rank2',
            accentTone: 'silver',
            titleAr: '🥈 المركز الثاني — الوصيف!',
            titleEn: '🥈 2nd Place — Runner-Up!',
            bodyAr: `أداء فضي رائع! حصدت المركز الثاني في ${t.title}${placement.detailAr ? ` · ${placement.detailAr}` : ''}`,
            bodyEn: `Silver finish! You secured 2nd Place in ${t.title}${placement.detailEn ? ` · ${placement.detailEn}` : ''}`,
            tournamentId: t.id,
            tournamentTitle: t.title,
            metaLabel: 'المركز الثاني · Silver',
            actionType: 'open_bracket',
            priority: 98,
          });
        } else if (placement.outcome === 'rank3') {
          pushUnique({
            id: `podium-rank3:${t.id}`,
            kind: 'podium_rank3',
            accentTone: 'bronze',
            titleAr: '🥉 المركز الثالث — الميدالية البرونزية!',
            titleEn: '🥉 3rd Place — Bronze Medal!',
            bodyAr: `مبروك البوديوم! حصدت المركز الثالث في ${t.title}${placement.detailAr ? ` · ${placement.detailAr}` : ''}`,
            bodyEn: `Bronze podium! You finished 3rd Place in ${t.title}${placement.detailEn ? ` · ${placement.detailEn}` : ''}`,
            tournamentId: t.id,
            tournamentTitle: t.title,
            metaLabel: 'المركز الثالث · Bronze',
            actionType: 'open_bracket',
            priority: 96,
          });
        }
      }

      // 8. Top-Scoring Team / Player ("أكثر فرقة جابت أجوال")
      if (completedNonDummyMatches > 0 && teamGoalsMap.size > 0) {
        const myKey = participantTeamKey(participant);
        const myGoalEntry = teamGoalsMap.get(myKey);
        let maxGoals = 0;
        for (const entry of teamGoalsMap.values()) {
          if (entry.goals > maxGoals) maxGoals = entry.goals;
        }
        if (myGoalEntry && maxGoals > 0 && myGoalEntry.goals === maxGoals) {
          const isTeamFormat = t.modeTag !== '1v1' || participant.isTeam;
          pushUnique({
            id: `top-scorer:${t.id}:${maxGoals}`,
            kind: 'top_scorer',
            accentTone: 'goals',
            titleAr: isTeamFormat
              ? '⚽ أنتم أكثر فرقة جابت أجوال!'
              : '⚽ أنت أكثر لاعب جاب أجوال!',
            titleEn: isTeamFormat
              ? '⚽ Highest-Scoring Team!'
              : '⚽ Top Goal Scorer!',
            bodyAr: isTeamFormat
              ? `قوة هجومية خارقة! فريق ${myGoalEntry.label} هو أكثر فرقة سجلت أهدافاً في ${t.title} برصيد ${myGoalEntry.goals} هدف!`
              : `قوة هجومية خارقة! ${myGoalEntry.label} هو صاحب أعلى رصيد أهداف في ${t.title} برصيد ${myGoalEntry.goals} هدف!`,
            bodyEn: `${myGoalEntry.label} currently leads ${t.title} in total goals scored (${myGoalEntry.goals} goals)!`,
            tournamentId: t.id,
            tournamentTitle: t.title,
            metaLabel: `${myGoalEntry.goals} هدف`,
            actionType: 'open_bracket',
            priority: 88,
          });
        }
      }
    }
  }

  // Include explicit admin schedule notifications
  for (const n of notifications) {
    pushUnique({
      id: `notif:${n.id}`,
      kind: 'admin_notice',
      titleAr: n.opponentName
        ? `تنبيه موعد ماتش ضد ${n.opponentName}`
        : `تنبيه جدول ${n.tournamentTitle}`,
      titleEn: n.opponentName
        ? `Match Alert vs ${n.opponentName}`
        : `Schedule Alert · ${n.tournamentTitle}`,
      bodyAr: `${n.tournamentTitle} · ${n.scheduledAt}`,
      bodyEn: `${n.tournamentTitle} · ${n.scheduledAt}`,
      tournamentId: n.tournamentId,
      tournamentTitle: n.tournamentTitle,
      metaLabel: n.scheduledAt,
      actionType: 'open_schedule',
      priority: 20,
    });
  }

  return out.sort((a, b) => b.priority - a.priority);
}
