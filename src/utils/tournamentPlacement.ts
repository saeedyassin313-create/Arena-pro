import { computeGroupStandings, computeTieAggregate } from '../data/seed.ts';
import type {
  BracketMatch,
  BracketParticipant,
  PlayerProfile,
  Tournament,
} from '../types.ts';

export interface BracketTieSummary {
  tieKey: string;
  tieIndex: number;
  matches: BracketMatch[];
  teamA: BracketParticipant | null;
  teamB: BracketParticipant | null;
  goalsA: number | null;
  goalsB: number | null;
  penaltiesA: number | null;
  penaltiesB: number | null;
  decidedByPenalties: boolean;
  leg1Scores: { a: number | null; b: number | null } | null;
  leg2Scores: { a: number | null; b: number | null } | null;
  winner: BracketParticipant | null;
  allCompleted: boolean;
  hasLive: boolean;
  isTiedAggregate: boolean;
  isThirdPlace: boolean;
  groupName: string;
  syntheticMatch: BracketMatch;
}

export function buildRoundTies(matches: BracketMatch[]): BracketTieSummary[] {
  const hasTwoLegs = matches.some(
    (m) => !m.isThirdPlace && (typeof m.tieIndex === 'number' || m.leg === 'ذهاب' || m.leg === 'عودة')
  );
  const groups = new Map<string, BracketMatch[]>();
  matches.forEach((m, idx) => {
    const tieIdx = m.isThirdPlace
      ? idx
      : typeof m.tieIndex === 'number'
      ? m.tieIndex
      : hasTwoLegs
      ? Math.floor(idx / 2)
      : idx;
    const key = m.isThirdPlace ? `tp-${m.id}` : `tie-${tieIdx}`;
    const list = groups.get(key) || [];
    list.push(m);
    groups.set(key, list);
  });

  const result: BracketTieSummary[] = [];
  let seq = 0;
  for (const [tieKey, tieMatches] of groups.entries()) {
    const firstLeg = tieMatches[0];
    const secondLeg = tieMatches[1] || null;
    const teamA = firstLeg.participantA || null;
    const teamB = firstLeg.participantB || null;
    const agg = computeTieAggregate(tieMatches, teamA, teamB);
    let winner = agg.winner;
    const explicitTieWinnerId = tieMatches.find((m) => m.tieWinnerId)?.tieWinnerId || null;
    if (agg.allCompleted && !winner && explicitTieWinnerId) {
      if (teamA && explicitTieWinnerId === teamA.id) winner = teamA;
      else if (teamB && explicitTieWinnerId === teamB.id) winner = teamB;
    }

    const hasLive = tieMatches.some((m) => m.status === 'live' || m.status === 'pending_review');
    const anyScore = tieMatches.some((m) => m.scoreA !== null && m.scoreB !== null);
    const leg1Scores = firstLeg ? { a: firstLeg.scoreA, b: firstLeg.scoreB } : null;
    let leg2Scores: { a: number | null; b: number | null } | null = null;
    if (secondLeg && teamA && teamB) {
      const flipped =
        secondLeg.participantA?.id === teamB.id && secondLeg.participantB?.id === teamA.id;
      leg2Scores = {
        a: flipped ? secondLeg.scoreB : secondLeg.scoreA,
        b: flipped ? secondLeg.scoreA : secondLeg.scoreB,
      };
    }

    const syntheticMatch: BracketMatch = {
      ...firstLeg,
      winnerId: winner?.id || (tieMatches.length === 1 ? firstLeg.winnerId : null),
      status: agg.allCompleted && winner ? 'completed' : hasLive ? 'live' : firstLeg.status,
    };

    const isTiedAndUndecided = Boolean(agg.allCompleted && !winner);
    const decidedByPenalties = Boolean(
      agg.decidedByPenalties ||
        (agg.isTiedAggregate && winner) ||
        (agg.penaltiesA !== null && agg.penaltiesB !== null)
    );

    result.push({
      tieKey,
      tieIndex: typeof firstLeg.tieIndex === 'number' ? firstLeg.tieIndex : seq,
      matches: tieMatches,
      teamA,
      teamB,
      goalsA: anyScore ? agg.goalsA : null,
      goalsB: anyScore ? agg.goalsB : null,
      penaltiesA: agg.penaltiesA,
      penaltiesB: agg.penaltiesB,
      decidedByPenalties,
      leg1Scores,
      leg2Scores,
      winner,
      allCompleted: agg.allCompleted,
      hasLive,
      isTiedAggregate: isTiedAndUndecided,
      isThirdPlace: Boolean(firstLeg.isThirdPlace),
      groupName: firstLeg.groupName,
      syntheticMatch,
    });
    seq += 1;
  }
  return result;
}

export type PlayerPlacementOutcome = 'rank1' | 'rank2' | 'rank3' | 'eliminated' | 'active';
export type PlayerPlacementTone = 'gold' | 'silver' | 'bronze' | 'closed' | 'active';

export interface PlayerTournamentPlacement {
  tournament: Tournament;
  participant: BracketParticipant;
  outcome: PlayerPlacementOutcome;
  tone: PlayerPlacementTone;
  headlineAr: string;
  headlineEn: string;
  detailAr: string;
  detailEn: string;
  badgeTextAr: string;
  badgeTextEn: string;
}

function normalizeHandleKey(value?: string): string {
  return (value || '').trim().replace(/^@+/, '').toLowerCase();
}

export function isParticipantMatchingProfile(
  p: BracketParticipant | null | undefined,
  profile: PlayerProfile
): boolean {
  if (!p) return false;
  if (p.registeredByUid && profile.id && p.registeredByUid === profile.id) {
    return true;
  }
  const myHandle = normalizeHandleKey(profile.handle);
  if (!myHandle) return false;
  if (normalizeHandleKey(p.username) === myHandle) return true;
  if (normalizeHandleKey(p.teammateUsername) === myHandle) return true;
  if (Array.isArray(p.rosterMembers)) {
    if (p.rosterMembers.some((rm) => normalizeHandleKey(rm.username) === myHandle)) {
      return true;
    }
  }
  return false;
}

export function findPlayerParticipantInTournament(
  tournament: Tournament,
  profile: PlayerProfile
): BracketParticipant | null {
  for (const r of tournament.rounds || []) {
    for (const m of r.matches || []) {
      if (isParticipantMatchingProfile(m.participantA, profile)) return m.participantA!;
      if (isParticipantMatchingProfile(m.participantB, profile)) return m.participantB!;
    }
  }
  return null;
}

function sameTeam(a: BracketParticipant | null | undefined, b: BracketParticipant): boolean {
  if (!a) return false;
  if (a.id === b.id) return true;
  const ah = normalizeHandleKey(a.username);
  const bh = normalizeHandleKey(b.username);
  return Boolean(ah && bh && ah === bh && (a.teamName || a.name) === (b.teamName || b.name));
}

function formatScoreSuffix(tie: BracketTieSummary, isTeamA: boolean): string {
  if (tie.goalsA === null || tie.goalsB === null) return '';
  const myGoals = isTeamA ? tie.goalsA : tie.goalsB;
  const oppGoals = isTeamA ? tie.goalsB : tie.goalsA;
  if (tie.decidedByPenalties && tie.penaltiesA !== null && tie.penaltiesB !== null) {
    const myPens = isTeamA ? tie.penaltiesA : tie.penaltiesB;
    const oppPens = isTeamA ? tie.penaltiesB : tie.penaltiesA;
    return `(${myGoals}-${oppGoals} · بنلتي ${myPens}-${oppPens})`;
  }
  return `(${myGoals}-${oppGoals})`;
}

export function getPlayerTournamentPlacement(
  tournament: Tournament,
  profile: PlayerProfile
): PlayerTournamentPlacement | null {
  const participant = findPlayerParticipantInTournament(tournament, profile);
  if (!participant) return null;

  const rounds = tournament.rounds || [];
  const mainKnockoutRounds = rounds.filter(
    (r) => r.roundIndex >= 1 && !r.matches.every((m) => m.isThirdPlace)
  );
  const thirdPlaceRound =
    rounds.find((r) => r.matches.length > 0 && r.matches.every((m) => m.isThirdPlace)) || null;
  const finalRound = mainKnockoutRounds[mainKnockoutRounds.length - 1] || null;
  const prelimRounds = mainKnockoutRounds.slice(0, -1);

  // 1. Check Final (1st Gold / 2nd Silver)
  if (finalRound) {
    const finalTie = buildRoundTies(finalRound.matches)[0];
    if (finalTie && (sameTeam(finalTie.teamA, participant) || sameTeam(finalTie.teamB, participant))) {
      const isTeamA = sameTeam(finalTie.teamA, participant);
      const opponent = isTeamA ? finalTie.teamB : finalTie.teamA;
      const oppName = opponent?.teamName || opponent?.name || '';
      const scoreSuffix = formatScoreSuffix(finalTie, isTeamA);

      if (finalTie.allCompleted && finalTie.winner) {
        if (sameTeam(finalTie.winner, participant)) {
          return {
            tournament,
            participant,
            outcome: 'rank1',
            tone: 'gold',
            headlineAr: 'المركز الأول · بطل البطولة',
            headlineEn: '1st Place · Tournament Champion',
            detailAr: oppName
              ? `فاز في النهائي أمام ${oppName} ${scoreSuffix}`.trim()
              : 'تُوّج باللقب الرسمي في النهائي',
            detailEn: oppName ? `Won Final vs ${oppName} ${scoreSuffix}`.trim() : 'Official Champion',
            badgeTextAr: '#1 جولد',
            badgeTextEn: '#1 Gold',
          };
        }
        return {
          tournament,
          participant,
          outcome: 'rank2',
          tone: 'silver',
          headlineAr: 'المركز الثاني · الوصيف',
          headlineEn: '2nd Place · Runner-Up',
          detailAr: oppName
            ? `وصل للنهائي وحصد المركز الثاني أمام ${oppName} ${scoreSuffix}`.trim()
            : 'حصد الميدالية الفضية في النهائي',
          detailEn: oppName ? `Final Runner-Up vs ${oppName} ${scoreSuffix}`.trim() : 'Silver Medal',
          badgeTextAr: '#2 سيلفر',
          badgeTextEn: '#2 Silver',
        };
      }

      return {
        tournament,
        participant,
        outcome: 'active',
        tone: 'active',
        headlineAr: 'متأهل إلى النهائي الآن',
        headlineEn: 'In the Grand Final',
        detailAr: oppName ? `المباراة النهائية أمام ${oppName}` : 'بانتظار حسم النهائي',
        detailEn: oppName ? `Final matchup vs ${oppName}` : 'Awaiting Final Result',
        badgeTextAr: 'النهائي',
        badgeTextEn: 'Final',
      };
    }
  }

  // 2. Check 3rd & 4th Place Match (3rd Bronze / 4th Eliminated Closed)
  if (thirdPlaceRound) {
    const tpTie = buildRoundTies(thirdPlaceRound.matches)[0];
    if (tpTie && (sameTeam(tpTie.teamA, participant) || sameTeam(tpTie.teamB, participant))) {
      const isTeamA = sameTeam(tpTie.teamA, participant);
      const opponent = isTeamA ? tpTie.teamB : tpTie.teamA;
      const oppName = opponent?.teamName || opponent?.name || '';
      const scoreSuffix = formatScoreSuffix(tpTie, isTeamA);

      if (tpTie.allCompleted && tpTie.winner) {
        if (sameTeam(tpTie.winner, participant)) {
          return {
            tournament,
            participant,
            outcome: 'rank3',
            tone: 'bronze',
            headlineAr: 'المركز الثالث · الميدالية البرونزية',
            headlineEn: '3rd Place · Bronze Medal',
            detailAr: oppName
              ? `فاز في مباراة المركز الثالث أمام ${oppName} ${scoreSuffix}`.trim()
              : 'حسم المركز الثالث بنجاح',
            detailEn: oppName
              ? `Won 3rd Place match vs ${oppName} ${scoreSuffix}`.trim()
              : '3rd Place Winner',
            badgeTextAr: '#3 برونز',
            badgeTextEn: '#3 Bronze',
          };
        }
        return {
          tournament,
          participant,
          outcome: 'eliminated',
          tone: 'closed',
          headlineAr: 'خرج من دور الـ 4 · المركز الرابع',
          headlineEn: '4th Place · Eliminated in 3rd Place Match',
          detailAr: oppName
            ? `خسر مباراة المركز الثالث أمام ${oppName} ${scoreSuffix}`.trim()
            : 'أنهى البطولة في المركز الرابع',
          detailEn: oppName ? `Lost 3rd Place vs ${oppName} ${scoreSuffix}`.trim() : '4th Place',
          badgeTextAr: 'المركز 4 · خرج',
          badgeTextEn: '4th · Out',
        };
      }

      return {
        tournament,
        participant,
        outcome: 'active',
        tone: 'active',
        headlineAr: 'في مباراة المركز الثالث والرابع',
        headlineEn: 'Playing 3rd Place Match',
        detailAr: oppName ? `أمام ${oppName}` : 'بانتظار حسم المركز الثالث',
        detailEn: oppName ? `vs ${oppName}` : 'Awaiting 3rd Place Match',
        badgeTextAr: 'المركز 3/4',
        badgeTextEn: '3rd/4th',
      };
    }
  }

  // 3. Check Preliminary Knockout Rounds (from latest round backwards: R4 -> R8 -> R16)
  for (let i = prelimRounds.length - 1; i >= 0; i--) {
    const r = prelimRounds[i];
    const ties = buildRoundTies(r.matches);
    const myTie = ties.find((t) => sameTeam(t.teamA, participant) || sameTeam(t.teamB, participant));
    if (!myTie) continue;

    const isTeamA = sameTeam(myTie.teamA, participant);
    const opponent = isTeamA ? myTie.teamB : myTie.teamA;
    const oppName = opponent?.teamName || opponent?.name || '';
    const scoreSuffix = formatScoreSuffix(myTie, isTeamA);

    if (myTie.allCompleted && myTie.winner && !sameTeam(myTie.winner, participant)) {
      const roundLabelAr =
        r.nameAr === 'دور الـ 4' ? 'نصف النهائي (دور الـ 4)' : r.nameAr;
      return {
        tournament,
        participant,
        outcome: 'eliminated',
        tone: 'closed',
        headlineAr: `خرج من ${roundLabelAr}`,
        headlineEn: `Eliminated in ${r.nameAr}`,
        detailAr: oppName
          ? `خسر أمام ${oppName} ${scoreSuffix}`.trim()
          : `انتهت مشاركته في ${roundLabelAr}`,
        detailEn: oppName ? `Lost vs ${oppName} ${scoreSuffix}`.trim() : `Exited at ${r.nameAr}`,
        badgeTextAr: `خرج · ${r.nameAr}`,
        badgeTextEn: 'Eliminated',
      };
    }

    if (myTie.winner && sameTeam(myTie.winner, participant)) {
      return {
        tournament,
        participant,
        outcome: 'active',
        tone: 'active',
        headlineAr: `تأهل من ${r.nameAr}`,
        headlineEn: `Advanced from ${r.nameAr}`,
        detailAr: oppName ? `تغلب على ${oppName} ${scoreSuffix}`.trim() : 'لا يزال في المنافسة',
        detailEn: oppName ? `Won vs ${oppName} ${scoreSuffix}`.trim() : 'Still competing',
        badgeTextAr: 'متأهل',
        badgeTextEn: 'Qualified',
      };
    }

    return {
      tournament,
      participant,
      outcome: 'active',
      tone: 'active',
      headlineAr: `يلعب حالياً في ${r.nameAr}`,
      headlineEn: `Active in ${r.nameAr}`,
      detailAr: oppName ? `مواجهة ${oppName}` : 'بانتظار المنافس في هذا الدور',
      detailEn: oppName ? `Facing ${oppName}` : 'Awaiting opponent',
      badgeTextAr: r.nameAr,
      badgeTextEn: 'Active',
    };
  }

  // 4. Fallback: Tournament winnerName direct match (if manually set)
  const myTeamLabel = (participant.teamName || participant.name || '').trim().toLowerCase();
  if (
    tournament.status === 'completed' &&
    tournament.winnerName &&
    myTeamLabel &&
    tournament.winnerName.trim().toLowerCase() === myTeamLabel
  ) {
    return {
      tournament,
      participant,
      outcome: 'rank1',
      tone: 'gold',
      headlineAr: 'المركز الأول · بطل البطولة',
      headlineEn: '1st Place · Champion',
      detailAr: 'تُوّج بطل البطولة الرسمي',
      detailEn: 'Official Tournament Champion',
      badgeTextAr: '#1 جولد',
      badgeTextEn: '#1 Gold',
    };
  }

  // 5. Check Group Stage (roundIndex === 0)
  const groupRound = rounds[0];
  if (groupRound && groupRound.roundIndex === 0) {
    const groupMatches = groupRound.matches.filter(
      (m) => m.groupName === participant.groupName && m.participantA && m.participantB
    );
    const groupFinished =
      groupMatches.length > 0 && groupMatches.every((m) => m.status === 'completed');
    const standings = computeGroupStandings(tournament)[participant.groupName] || [];
    const rankIdx = standings.findIndex((row) => sameTeam(row.participant, participant));

    if (groupFinished && rankIdx >= 2) {
      const row = standings[rankIdx];
      return {
        tournament,
        participant,
        outcome: 'eliminated',
        tone: 'closed',
        headlineAr: `خرج من دور المجموعات (${participant.groupName})`,
        headlineEn: `Eliminated in Group Stage (${participant.groupName})`,
        detailAr: row
          ? `المركز ${rankIdx + 1} في المجموعة برصيد ${row.points} نقطة`
          : 'لم يتأهل إلى دور الـ 16',
        detailEn: row ? `Ranked #${rankIdx + 1} with ${row.points} pts` : 'Did not advance',
        badgeTextAr: 'خرج · مجموعات',
        badgeTextEn: 'Group Exit',
      };
    }

    if (groupFinished && (rankIdx === 0 || rankIdx === 1)) {
      const row = standings[rankIdx];
      return {
        tournament,
        participant,
        outcome: tournament.status === 'completed' ? 'eliminated' : 'active',
        tone: tournament.status === 'completed' ? 'closed' : 'active',
        headlineAr:
          tournament.status === 'completed'
            ? `انتهت البطولة · تأهل من ${participant.groupName}`
            : `متأهل من ${participant.groupName} (${rankIdx === 0 ? 'الأول' : 'الثاني'})`,
        headlineEn:
          tournament.status === 'completed'
            ? `Completed · Qualified from ${participant.groupName}`
            : `Qualified from ${participant.groupName} (#${rankIdx + 1})`,
        detailAr: row ? `${row.points} نقطة · ${row.wins} فوز` : 'تأهل للأدوار الإقصائية',
        detailEn: row ? `${row.points} pts · ${row.wins}W` : 'Advanced to Knockouts',
        badgeTextAr: tournament.status === 'completed' ? 'انتهت' : 'متأهل',
        badgeTextEn: tournament.status === 'completed' ? 'Ended' : 'Qualified',
      };
    }

    if (tournament.status === 'completed') {
      return {
        tournament,
        participant,
        outcome: 'eliminated',
        tone: 'closed',
        headlineAr: 'انتهت مشاركته في البطولة',
        headlineEn: 'Tournament Participation Ended',
        detailAr: `${participant.groupName}`,
        detailEn: participant.groupName,
        badgeTextAr: 'خرج',
        badgeTextEn: 'Ended',
      };
    }

    return {
      tournament,
      participant,
      outcome: 'active',
      tone: 'active',
      headlineAr: `يشارك في ${participant.groupName}`,
      headlineEn: `Competing in ${participant.groupName}`,
      detailAr: 'مباريات دور المجموعات جارية',
      detailEn: 'Group stage matches ongoing',
      badgeTextAr: 'مشارك',
      badgeTextEn: 'Active',
    };
  }

  return {
    tournament,
    participant,
    outcome: tournament.status === 'completed' ? 'eliminated' : 'active',
    tone: tournament.status === 'completed' ? 'closed' : 'active',
    headlineAr: tournament.status === 'completed' ? 'انتهت البطولة' : 'مسجل في البطولة',
    headlineEn: tournament.status === 'completed' ? 'Completed' : 'Registered',
    detailAr: participant.groupName,
    detailEn: participant.groupName,
    badgeTextAr: tournament.status === 'completed' ? 'انتهت' : 'مسجل',
    badgeTextEn: tournament.status === 'completed' ? 'Done' : 'Joined',
  };
}
