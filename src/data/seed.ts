import type {
  BracketMatch,
  BracketParticipant,
  BracketRound,
  GameInfo,
  GroupStandingRow,
  PlatformState,
  Tournament,
} from '../types.ts';

import { suggestMatchStatusFromSchedule } from '../utils/scheduling.ts';

const ROUND_LABELS: Record<number, string> = {
  64: 'دور الـ 64',
  32: 'دور الـ 32',
  16: 'دور الـ 16',
  8: 'دور الـ 8',
  4: 'دور الـ 4',
  2: 'النهائي',
};

export const GROUP_NAMES = [
  'المجموعة أ',
  'المجموعة ب',
  'المجموعة ج',
  'المجموعة د',
  'المجموعة هـ',
  'المجموعة و',
  'المجموعة ز',
  'المجموعة ح',
  'المجموعة ط',
  'المجموعة ي',
  'المجموعة ك',
  'المجموعة ل',
  'المجموعة م',
  'المجموعة ن',
  'المجموعة س',
  'المجموعة ع',
];

export function getGroupsForTournament(tournament: Tournament): string[] {
  const needed = Math.max(1, Math.ceil(tournament.maxSlots / 4));
  const groups = GROUP_NAMES.slice(0, Math.min(needed, GROUP_NAMES.length));
  const round0 = tournament.rounds[0];
  if (round0) {
    for (const m of round0.matches) {
      if (m.groupName && !groups.includes(m.groupName)) groups.push(m.groupName);
      if (m.participantA?.groupName && !groups.includes(m.participantA.groupName)) {
        groups.push(m.participantA.groupName);
      }
      if (m.participantB?.groupName && !groups.includes(m.participantB.groupName)) {
        groups.push(m.participantB.groupName);
      }
    }
  }
  return groups;
}

const ARABIC_TEAM_NAMES = [
  'صقور النيل',
  'ذئاب الرياض',
  'فرسان القاهرة',
  'نخبة جدة',
  'عاصفة الشام',
  'أبطال الدلتا',
  'رعد الخليج',
  'حراس الإسكندرية',
  'نسور الأردن',
  'شباب الدار',
  'فيلق الميدان',
  'كتيبة النصر',
  'أسياد الساحة',
  'نجوم المتوسط',
  'فرقة الصاعقة',
  'مغاوير العرب',
  'درع الشرق',
  'أشبال الرافدين',
  'قناصة الصحراء',
  'تحدي الجيزة',
  'فخر الكويت',
  'موج البحرين',
  'أسود الأطلس',
  'برق دبي',
  'أبطال عمان',
  'سهام اليمن',
  'نار التحدي',
  'وحدة النخبة',
  'صناع المجد',
  'رواد الأرينا',
  'كتيبة الفجر',
  'محاربو السحاب',
  'قوة الطليعة',
  'عشيرة الصقر',
  'تحالف القمة',
  'فرسان المعادي',
  'نخبة الدوحة',
  'أبطال طنطا',
  'ذئاب الشمال',
  'سواعد المنصورة',
  'حلف النجوم',
  'طلائع السويس',
  'أساطير الكأس',
  'نادي الأبطال',
  'فرقة الهجوم',
  'عاصفة الجنوب',
  'رماة القمة',
  'درع العاصمة',
  'صقور حلب',
  'أجنحة الفوز',
  'قافلة النصر',
  'نجوم الزمالك',
  'فريق البركان',
  'شعلة التحدي',
  'ميدان الفرسان',
  'كتيبة السهم',
  'حراس المرمى',
  'نخبة الباتل',
  'أبطال القاعة',
  'فرسان الفجر',
  'صقور الغرب',
  'تيار القمة',
  'وادي الملوك',
  'حلف الميدان',
];

export const GROUP_ROUND_ROBIN_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [2, 3],
  [0, 2],
  [1, 3],
  [0, 3],
  [1, 2],
];

export function getGroupStageLabel(numGroups: number): string {
  if (numGroups === 8) return 'دور المجموعات (8 مجموعات × 4 فرق)';
  if (numGroups === 1) return 'دور المجموعات (مجموعة واحدة × 4 فرق)';
  return `دور المجموعات (${numGroups} مجموعات × 4 فرق)`;
}

export function buildGroupStageMatches(
  tournamentId: string,
  groupSeatsMap: Map<string, (BracketParticipant | null)[]>,
  groupsOrder: string[],
  preAdvanceSample = false,
  homeAndAway = true
): BracketMatch[] {
  const matches: BracketMatch[] = [];
  let matchNumber = 1;

  for (let gIdx = 0; gIdx < groupsOrder.length; gIdx++) {
    const groupName = groupsOrder[gIdx];
    const seats = groupSeatsMap.get(groupName) || [null, null, null, null];

    const pushLeg = (
      seatA: number,
      seatB: number,
      leg: BracketMatch['leg'],
      pIdx: number,
      legSuffix: string
    ) => {
      const participantA = seats[seatA] ? { ...seats[seatA]!, groupName } : null;
      const participantB = seats[seatB] ? { ...seats[seatB]!, groupName } : null;

      let scoreA: number | null = null;
      let scoreB: number | null = null;
      let winnerId: string | null = null;
      let status: BracketMatch['status'] = 'upcoming';

      if (participantA && participantB && preAdvanceSample) {
        const aWins = (gIdx + pIdx) % 2 === 0;
        scoreA = aWins ? 2 : 1;
        scoreB = aWins ? 1 : 2;
        winnerId = aWins ? participantA.id : participantB.id;
        status = 'completed';
      }

      matches.push({
        id: `${tournamentId}-r0-m${matchNumber}`,
        roundIndex: 0,
        matchNumber,
        groupName,
        seatA,
        seatB,
        leg,
        scheduledAt: 'لم يتحدد',
        ...(participantA && participantB
          ? { pairKey: `${participantA.id}__${participantB.id}__${legSuffix}` }
          : {}),
        participantA,
        participantB,
        scoreA,
        scoreB,
        winnerId,
        status,
      });
      matchNumber++;
    };

    for (let pIdx = 0; pIdx < GROUP_ROUND_ROBIN_PAIRS.length; pIdx++) {
      const [seatA, seatB] = GROUP_ROUND_ROBIN_PAIRS[pIdx];
      pushLeg(seatA, seatB, homeAndAway ? 'ذهاب' : 'مباراة واحدة', pIdx, 'leg1');
      if (homeAndAway) {
        pushLeg(seatB, seatA, 'عودة', pIdx, 'leg2');
      }
    }
  }

  return matches;
}

export function generateBracketRounds(
  tournamentId: string,
  maxSlots: 4 | 8 | 16 | 32 | 64,
  filledCount: number,
  isTeam: boolean,
  preAdvanceSample = false,
  is2v2 = false
): { rounds: BracketRound[]; participants: BracketParticipant[] } {
  const numGroups = Math.max(1, Math.ceil(maxSlots / 4));
  const groupsOrder = GROUP_NAMES.slice(0, Math.min(numGroups, GROUP_NAMES.length));
  const participants: BracketParticipant[] = [];

  for (let i = 0; i < filledCount; i++) {
    const baseName = ARABIC_TEAM_NAMES[i % ARABIC_TEAM_NAMES.length];
    const suffix = i >= ARABIC_TEAM_NAMES.length ? ` ${i + 1}` : '';
    const groupName = groupsOrder[Math.floor(i / 4) % groupsOrder.length];
    const username = `player_${i + 101}`;
    participants.push({
      id: `${tournamentId}-p-${i + 1}`,
      name: `${baseName}${suffix}`,
      username,
      teammateUsername: is2v2 ? `mate_${i + 201}` : undefined,
      groupName,
      seed: i + 1,
      gameId: `${518200 + i * 137}`,
      isTeam,
    });
  }

  const groupSeatsMap = new Map<string, (BracketParticipant | null)[]>();
  for (const gn of groupsOrder) {
    groupSeatsMap.set(gn, [null, null, null, null]);
  }
  participants.forEach((p, idx) => {
    const gn = groupsOrder[Math.floor(idx / 4) % groupsOrder.length];
    const seatIdx = idx % 4;
    p.groupName = gn;
    const seats = groupSeatsMap.get(gn)!;
    seats[seatIdx] = p;
  });

  // Round 0: Group Stage (4 teams per group, 12 Home & Away matches per group = 96 matches for 8 groups)
  const round0Matches = buildGroupStageMatches(
    tournamentId,
    groupSeatsMap,
    groupsOrder,
    preAdvanceSample,
    true
  );

  const rounds: BracketRound[] = [
    {
      roundIndex: 0,
      nameAr: getGroupStageLabel(numGroups),
      matches: round0Matches,
    },
  ];

  // Knockout Stage starts from top 2 of each group (e.g. 8 groups × 2 = 16 -> Round of 16!)
  // Knockout rounds up to Semifinals (R16, R8, R4) are Home & Away (ذهاب وإياب / عودة),
  // whereas BOTH 3rd & 4th place and the Final (النهائي) are Single Match (مباراة واحدة).
  let currentRoundSize = Math.max(2, numGroups * 2);
  let roundIndex = 1;
  const hasSemifinal = currentRoundSize >= 4;

  while (currentRoundSize >= 2) {
    if (currentRoundSize === 2 && hasSemifinal) {
      rounds.push({
        roundIndex,
        nameAr: 'المركز الثالث والرابع',
        matches: [
          {
            id: `${tournamentId}-r${roundIndex}-m1`,
            roundIndex,
            matchNumber: 1,
            tieIndex: 0,
            isThirdPlace: true,
            groupName: 'المركز الثالث والرابع',
            leg: 'مباراة واحدة',
            scheduledAt: 'لم يتحدد',
            participantA: null,
            participantB: null,
            scoreA: null,
            scoreB: null,
            winnerId: null,
            status: 'upcoming',
          },
        ],
      });
      roundIndex++;
    }

    const isFinalRound = currentRoundSize === 2;
    const tieCount = currentRoundSize / 2;
    const matches: BracketMatch[] = [];
    let matchNumber = 1;

    if (isFinalRound) {
      matches.push({
        id: `${tournamentId}-r${roundIndex}-m1`,
        roundIndex,
        matchNumber: 1,
        tieIndex: 0,
        groupName: 'النهائي',
        leg: 'مباراة واحدة',
        scheduledAt: 'لم يتحدد',
        participantA: null,
        participantB: null,
        scoreA: null,
        scoreB: null,
        winnerId: null,
        status: 'upcoming',
      });
    } else {
      for (let tieIdx = 0; tieIdx < tieCount; tieIdx++) {
        matches.push({
          id: `${tournamentId}-r${roundIndex}-m${matchNumber}`,
          roundIndex,
          matchNumber,
          tieIndex: tieIdx,
          groupName: 'الماتشات المباشرة',
          leg: 'ذهاب',
          scheduledAt: 'لم يتحدد',
          participantA: null,
          participantB: null,
          scoreA: null,
          scoreB: null,
          winnerId: null,
          status: 'upcoming',
        });
        matchNumber++;

        matches.push({
          id: `${tournamentId}-r${roundIndex}-m${matchNumber}`,
          roundIndex,
          matchNumber,
          tieIndex: tieIdx,
          groupName: 'الماتشات المباشرة',
          leg: 'عودة',
          scheduledAt: 'لم يتحدد',
          participantA: null,
          participantB: null,
          scoreA: null,
          scoreB: null,
          winnerId: null,
          status: 'upcoming',
        });
        matchNumber++;
      }
    }

    rounds.push({
      roundIndex,
      nameAr: ROUND_LABELS[currentRoundSize] || `الدور ${roundIndex + 1}`,
      matches,
    });

    currentRoundSize = currentRoundSize / 2;
    roundIndex++;
  }

  return { rounds, participants };
}

export function computeGroupStandings(
  tournament: Tournament
): Record<string, GroupStandingRow[]> {
  const result: Record<string, GroupStandingRow[]> = {};
  for (const gn of getGroupsForTournament(tournament)) {
    result[gn] = [];
  }

  const round0 = tournament.rounds[0];
  if (!round0) return result;

  const map = new Map<string, GroupStandingRow>();
  const ensureRow = (p: BracketParticipant, fallbackGroup: string): GroupStandingRow => {
    const existing = map.get(p.id);
    if (existing) return existing;
    const gn = GROUP_NAMES.includes(p.groupName) ? p.groupName : fallbackGroup;
    const row: GroupStandingRow = {
      participant: p,
      groupName: gn,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      points: 0,
    };
    map.set(p.id, row);
    return row;
  };

  for (const m of round0.matches) {
    if (m.participantA) ensureRow(m.participantA, m.groupName);
    if (m.participantB) ensureRow(m.participantB, m.groupName);

    if (
      m.status === 'completed' &&
      m.participantA &&
      m.participantB &&
      m.scoreA !== null &&
      m.scoreB !== null
    ) {
      const rowA = ensureRow(m.participantA, m.groupName);
      const rowB = ensureRow(m.participantB, m.groupName);
      const sA = Number(m.scoreA) || 0;
      const sB = Number(m.scoreB) || 0;

      rowA.played += 1;
      rowB.played += 1;
      rowA.goalsFor += sA;
      rowA.goalsAgainst += sB;
      rowB.goalsFor += sB;
      rowB.goalsAgainst += sA;

      if (m.winnerId === m.participantA.id || sA > sB) {
        rowA.wins += 1;
        rowA.points += 3;
        rowB.losses += 1;
      } else if (m.winnerId === m.participantB.id || sB > sA) {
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

  for (const row of map.values()) {
    if (!result[row.groupName]) result[row.groupName] = [];
    result[row.groupName].push(row);
  }

  for (const gn of Object.keys(result)) {
    result[gn].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      const diffA = a.goalsFor - a.goalsAgainst;
      const diffB = b.goalsFor - b.goalsAgainst;
      if (diffB !== diffA) return diffB - diffA;
      if (b.goalsFor !== a.goalsFor) return b.goalsFor - a.goalsFor;
      return a.participant.seed - b.participant.seed;
    });
  }

  return result;
}

export function autoAdvanceCompletedGroupsToKnockout(tournament: Tournament): {
  tournament: Tournament;
  completedGroups: string[];
  allGroupsCompleted: boolean;
} {
  if (!tournament.rounds || tournament.rounds.length < 2) {
    return { tournament, completedGroups: [], allGroupsCompleted: false };
  }

  const groupsOrder = getGroupsForTournament(tournament);
  const round0Matches = tournament.rounds[0]?.matches || [];
  const standings = computeGroupStandings(tournament);

  const completedGroupSet = new Set<string>();
  let groupsWithPopulatedMatches = 0;

  for (const gn of groupsOrder) {
    const populated = round0Matches.filter(
      (m) => m.groupName === gn && m.participantA && m.participantB
    );
    if (populated.length === 0) continue;
    groupsWithPopulatedMatches++;
    if (populated.every((m) => m.status === 'completed')) {
      completedGroupSet.add(gn);
    }
  }

  const pairings: { pA: BracketParticipant | null; pB: BracketParticipant | null }[] = [];
  if (groupsOrder.length >= 2) {
    for (let i = 0; i < groupsOrder.length; i += 2) {
      const g1 = groupsOrder[i];
      const g2 = groupsOrder[i + 1];
      const rows1 = standings[g1] || [];
      const rows2 = g2 ? standings[g2] || [] : [];
      const g1Done = completedGroupSet.has(g1);
      const g2Done = Boolean(g2 && completedGroupSet.has(g2));

      if (g2) {
        pairings.push({
          pA: g1Done ? rows1[0]?.participant || null : null,
          pB: g2Done ? rows2[1]?.participant || null : null,
        });
        pairings.push({
          pA: g2Done ? rows2[0]?.participant || null : null,
          pB: g1Done ? rows1[1]?.participant || null : null,
        });
      } else {
        pairings.push({
          pA: g1Done ? rows1[0]?.participant || null : null,
          pB: g1Done ? rows1[1]?.participant || null : null,
        });
      }
    }
  } else if (groupsOrder.length === 1) {
    const g1 = groupsOrder[0];
    const rows1 = standings[g1] || [];
    const g1Done = completedGroupSet.has(g1);
    pairings.push({
      pA: g1Done ? rows1[0]?.participant || null : null,
      pB: g1Done ? rows1[1]?.participant || null : null,
    });
  }

  const round1 = tournament.rounds[1];
  const hasTwoLeggedTies = round1.matches.some(
    (m) => typeof m.tieIndex === 'number' || m.leg === 'ذهاب' || m.leg === 'عودة'
  );
  const nowMs = Date.now();

  const updatedRound1Matches = round1.matches.map((m, idx) => {
    if (m.status === 'completed') return m;
    const tieIdx =
      typeof m.tieIndex === 'number'
        ? m.tieIndex
        : hasTwoLeggedTies
        ? Math.floor(idx / 2)
        : idx;
    const pair = pairings[tieIdx];
    if (!pair) return m;

    const isSecondLeg = m.leg === 'عودة';
    const nextA = (isSecondLeg ? pair.pB : pair.pA) ?? null;
    const nextB = (isSecondLeg ? pair.pA : pair.pB) ?? null;
    const isScheduled = Boolean(
      (m.scheduledAt && m.scheduledAt !== 'لم يتحدد') ||
        m.scheduledDate ||
        typeof m.scheduledAtMs === 'number'
    );
    const nextStatus =
      nextA && nextB && isScheduled
        ? suggestMatchStatusFromSchedule({
            date: m.scheduledDate,
            time: m.scheduledTime,
            period: m.scheduledPeriod,
            scheduledAtMs: m.scheduledAtMs,
            nowMs,
          })
        : 'upcoming';

    return {
      ...m,
      participantA: nextA,
      participantB: nextB,
      status: nextStatus,
    };
  });

  const nextTournament: Tournament = {
    ...tournament,
    rounds: tournament.rounds.map((r, idx) =>
      idx === 1 ? { ...r, matches: updatedRound1Matches } : r
    ),
  };

  return {
    tournament: nextTournament,
    completedGroups: Array.from(completedGroupSet),
    allGroupsCompleted:
      groupsWithPopulatedMatches > 0 && completedGroupSet.size === groupsWithPopulatedMatches,
  };
}

function generateRealisticDummyScore(): [number, number] {
  const outcomes: readonly [number, number][] = [
    [2, 1],
    [3, 1],
    [2, 0],
    [1, 0],
    [3, 0],
    [3, 2],
    [4, 1],
    [4, 2],
    [1, 2],
    [1, 3],
    [0, 2],
    [0, 1],
    [0, 3],
    [2, 3],
    [1, 4],
    [1, 1],
    [2, 2],
    [0, 0],
  ];
  return outcomes[Math.floor(Math.random() * outcomes.length)];
}

export function simulateDummyGroupResults(
  tournament: Tournament,
  options: { groupName?: string; overwriteCompleted?: boolean } = {}
):
  | {
      ok: true;
      tournament: Tournament;
      filledCount: number;
      completedGroups: string[];
      allGroupsCompleted: boolean;
    }
  | { ok: false; error: string } {
  const seenParticipants = new Map<string, BracketParticipant>();
  for (const r of tournament.rounds || []) {
    for (const m of r.matches || []) {
      if (m.participantA) seenParticipants.set(m.participantA.id, m.participantA);
      if (m.participantB) seenParticipants.set(m.participantB.id, m.participantB);
    }
  }

  const hasDummyPlayers = Array.from(seenParticipants.values()).some((p) => Boolean(p.isDummy));
  if (!hasDummyPlayers) {
    return {
      ok: false,
      error: 'هذه الميزة متاحة فقط للبطولات التي تحتوي على لاعبين وهميين.',
    };
  }

  const round0 = tournament.rounds?.[0];
  if (!round0) {
    return { ok: false, error: 'لا يوجد دور مجموعات لهذه البطولة.' };
  }

  const groupsOrder = getGroupsForTournament(tournament);
  const targetGroup =
    typeof options.groupName === 'string' &&
    options.groupName.trim() &&
    options.groupName.trim() !== 'all'
      ? options.groupName.trim()
      : '';

  if (targetGroup && !groupsOrder.includes(targetGroup)) {
    return { ok: false, error: 'المجموعة المحددة غير صالحة.' };
  }

  // Ensure full 12-match-per-group Home & Away structure (96 matches for 8 groups)
  let baseRound0Matches = [...round0.matches];
  const expectedTotal = groupsOrder.length * GROUP_ROUND_ROBIN_PAIRS.length * 2;
  if (baseRound0Matches.length < expectedTotal) {
    const groupSeatsMap = new Map<string, (BracketParticipant | null)[]>();
    for (const gn of groupsOrder) {
      groupSeatsMap.set(gn, [null, null, null, null]);
    }
    const assignedIds = new Set<string>();
    for (const m of baseRound0Matches) {
      if (!groupsOrder.includes(m.groupName)) continue;
      const seats = groupSeatsMap.get(m.groupName)!;
      if (m.participantA && !assignedIds.has(m.participantA.id)) {
        const sIdx =
          typeof m.seatA === 'number' && m.seatA >= 0 && m.seatA < 4 && !seats[m.seatA]
            ? m.seatA
            : seats.findIndex((s) => s === null);
        if (sIdx !== -1) {
          seats[sIdx] = { ...m.participantA, groupName: m.groupName };
          assignedIds.add(m.participantA.id);
        }
      }
      if (m.participantB && !assignedIds.has(m.participantB.id)) {
        const sIdx =
          typeof m.seatB === 'number' && m.seatB >= 0 && m.seatB < 4 && !seats[m.seatB]
            ? m.seatB
            : seats.findIndex((s) => s === null);
        if (sIdx !== -1) {
          seats[sIdx] = { ...m.participantB, groupName: m.groupName };
          assignedIds.add(m.participantB.id);
        }
      }
    }
    const rebuilt = buildGroupStageMatches(tournament.id, groupSeatsMap, groupsOrder, false, true);
    baseRound0Matches = rebuilt.map((nm) => {
      const oldMatch = baseRound0Matches.find(
        (om) =>
          (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
          (om.groupName === nm.groupName &&
            om.seatA === nm.seatA &&
            om.seatB === nm.seatB &&
            (om.leg === nm.leg || (om.leg === 'مباراة واحدة' && nm.leg === 'ذهاب')))
      );
      if (!oldMatch) return nm;
      const samePair =
        oldMatch.participantA?.id === nm.participantA?.id &&
        oldMatch.participantB?.id === nm.participantB?.id;
      if (!samePair) return nm;
      return {
        ...nm,
        scheduledAt: oldMatch.scheduledAt || nm.scheduledAt,
        ...(oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
        ...(oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
        ...(oldMatch.scheduledPeriod ? { scheduledPeriod: oldMatch.scheduledPeriod } : {}),
        ...(oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
        ...(typeof oldMatch.scheduledAtMs === 'number'
          ? { scheduledAtMs: oldMatch.scheduledAtMs }
          : {}),
        scoreA: oldMatch.scoreA,
        scoreB: oldMatch.scoreB,
        winnerId: oldMatch.winnerId,
        status: oldMatch.status,
      };
    });
  }

  let filledCount = 0;
  const overwrite = Boolean(options.overwriteCompleted);

  const scoredRound0Matches = baseRound0Matches.map((m) => {
    if (targetGroup && m.groupName !== targetGroup) return m;
    if (!m.participantA || !m.participantB) return m;
    if (!overwrite && m.status === 'completed') return m;
    const [sA, sB] = generateRealisticDummyScore();
    const winnerId = sA > sB ? m.participantA.id : sB > sA ? m.participantB.id : null;
    filledCount++;
    return {
      ...m,
      scoreA: sA,
      scoreB: sB,
      winnerId,
      status: 'completed' as const,
    };
  });

  if (filledCount === 0) {
    return {
      ok: false,
      error: targetGroup
        ? 'جميع ماتشات هذه المجموعة مكتملة النتائج بالفعل.'
        : 'جميع ماتشات المجموعات مكتملة النتائج بالفعل.',
    };
  }

  const baseTournament: Tournament = {
    ...tournament,
    resultsEntryOpen: true,
    status: tournament.status === 'open' ? 'ongoing' : tournament.status,
    rounds: tournament.rounds.map((r, idx) =>
      idx === 0
        ? {
            ...r,
            nameAr: getGroupStageLabel(groupsOrder.length),
            matches: scoredRound0Matches,
          }
        : r
    ),
    updatedAtMs: Date.now(),
  };

  const adv = autoAdvanceCompletedGroupsToKnockout(baseTournament);
  return {
    ok: true,
    tournament: adv.tournament,
    filledCount,
    completedGroups: adv.completedGroups,
    allGroupsCompleted: adv.allGroupsCompleted,
  };
}

export function computeTieAggregate(
  tieMatches: BracketMatch[],
  teamA: BracketParticipant | null,
  teamB: BracketParticipant | null
): {
  goalsA: number;
  goalsB: number;
  penaltiesA: number | null;
  penaltiesB: number | null;
  decidedByPenalties: boolean;
  isTiedAggregate: boolean;
  allCompleted: boolean;
  winner: BracketParticipant | null;
  loser: BracketParticipant | null;
} {
  if (!teamA || !teamB || tieMatches.length === 0) {
    return {
      goalsA: 0,
      goalsB: 0,
      penaltiesA: null,
      penaltiesB: null,
      decidedByPenalties: false,
      isTiedAggregate: false,
      allCompleted: false,
      winner: null,
      loser: null,
    };
  }
  const allCompleted = tieMatches.every((m) => m.status === 'completed');
  let goalsA = 0;
  let goalsB = 0;
  for (const m of tieMatches) {
    if (m.status !== 'completed') continue;
    const sA = Number(m.scoreA) || 0;
    const sB = Number(m.scoreB) || 0;
    if (m.participantA?.id === teamA.id) goalsA += sA;
    else if (m.participantA?.id === teamB.id) goalsB += sA;
    if (m.participantB?.id === teamA.id) goalsA += sB;
    else if (m.participantB?.id === teamB.id) goalsB += sB;
  }

  let penaltiesA: number | null = null;
  let penaltiesB: number | null = null;
  const penaltyMatch = [...tieMatches]
    .reverse()
    .find(
      (m) =>
        m.status === 'completed' &&
        typeof m.penaltyA === 'number' &&
        typeof m.penaltyB === 'number' &&
        m.penaltyA !== null &&
        m.penaltyB !== null
    );
  if (penaltyMatch) {
    const pA = Number(penaltyMatch.penaltyA);
    const pB = Number(penaltyMatch.penaltyB);
    const flipped =
      penaltyMatch.participantA?.id === teamB.id &&
      penaltyMatch.participantB?.id === teamA.id;
    penaltiesA = flipped ? pB : pA;
    penaltiesB = flipped ? pA : pB;
  }

  let winner: BracketParticipant | null = null;
  let loser: BracketParticipant | null = null;
  let decidedByPenalties = false;
  const isTiedAggregate = Boolean(allCompleted && goalsA === goalsB);

  if (allCompleted) {
    if (goalsA > goalsB) {
      winner = teamA;
      loser = teamB;
      penaltiesA = null;
      penaltiesB = null;
    } else if (goalsB > goalsA) {
      winner = teamB;
      loser = teamA;
      penaltiesA = null;
      penaltiesB = null;
    } else if (penaltiesA !== null && penaltiesB !== null && penaltiesA !== penaltiesB) {
      winner = penaltiesA > penaltiesB ? teamA : teamB;
      loser = penaltiesA > penaltiesB ? teamB : teamA;
      decidedByPenalties = true;
    } else {
      const explicitMatch =
        tieMatches.length === 1
          ? tieMatches[0]
          : [...tieMatches].reverse().find((m) => Boolean(m.tieWinnerId));
      const decidedId =
        tieMatches.length === 1
          ? explicitMatch?.tieWinnerId || explicitMatch?.winnerId
          : explicitMatch?.tieWinnerId;
      if (decidedId === teamA.id) {
        winner = teamA;
        loser = teamB;
        decidedByPenalties = true;
      } else if (decidedId === teamB.id) {
        winner = teamB;
        loser = teamA;
        decidedByPenalties = true;
      }
    }
  }
  return {
    goalsA,
    goalsB,
    penaltiesA,
    penaltiesB,
    decidedByPenalties,
    isTiedAggregate,
    allCompleted,
    winner,
    loser,
  };
}

export function resolveKnockoutProgression(
  rounds: BracketRound[],
  completedMatch: BracketMatch,
  explicitTieWinnerId?: string | null
): {
  rounds: BracketRound[];
  championParticipant: BracketParticipant | null;
  tieSummaryAr?: string;
} {
  if (completedMatch.roundIndex < 1) {
    return { rounds, championParticipant: null };
  }

  const nextRounds = rounds.map((r) => ({ ...r, matches: [...r.matches] }));
  const currentRound = nextRounds[completedMatch.roundIndex];
  if (!currentRound) return { rounds: nextRounds, championParticipant: null };

  if (completedMatch.isThirdPlace) {
    const tpAgg = computeTieAggregate(
      [completedMatch],
      completedMatch.participantA,
      completedMatch.participantB
    );
    const decidedThird =
      tpAgg.winner ||
      (explicitTieWinnerId && completedMatch.participantA?.id === explicitTieWinnerId
        ? completedMatch.participantA
        : explicitTieWinnerId && completedMatch.participantB?.id === explicitTieWinnerId
        ? completedMatch.participantB
        : null);
    if (tpAgg.allCompleted && tpAgg.isTiedAggregate && !decidedThird) {
      return {
        rounds: nextRounds,
        championParticipant: null,
        tieSummaryAr: `تعادل مباراة المركز الثالث (${tpAgg.goalsA} - ${tpAgg.goalsB}) — أدخل نتيجة البنلتي لحسم المركز الثالث.`,
      };
    }
    if (tpAgg.allCompleted && decidedThird) {
      const penNote =
        tpAgg.penaltiesA !== null && tpAgg.penaltiesB !== null
          ? ` (بنلتي: ${tpAgg.penaltiesA} - ${tpAgg.penaltiesB})`
          : tpAgg.decidedByPenalties
          ? ' (بركلات الترجيح)'
          : '';
      return {
        rounds: nextRounds,
        championParticipant: null,
        tieSummaryAr: `حسم «${decidedThird.teamName || decidedThird.name}» المركز الثالث بنتيجة (${tpAgg.goalsA} - ${tpAgg.goalsB})${penNote}!`,
      };
    }
    return { rounds: nextRounds, championParticipant: null };
  }

  const hasTwoLeggedTie = currentRound.matches.some(
    (m) => m.leg === 'ذهاب' || m.leg === 'عودة'
  );

  const tieIdx =
    typeof completedMatch.tieIndex === 'number'
      ? completedMatch.tieIndex
      : hasTwoLeggedTie
      ? Math.floor((completedMatch.matchNumber - 1) / 2)
      : completedMatch.matchNumber - 1;

  const tieMatches = hasTwoLeggedTie
    ? currentRound.matches.filter((m, idx) => {
        const mTie = typeof m.tieIndex === 'number' ? m.tieIndex : Math.floor(idx / 2);
        return mTie === tieIdx && !m.isThirdPlace;
      })
    : [completedMatch];

  const isSingleMatch = tieMatches.length === 1;
  const firstLeg = tieMatches[0] || completedMatch;
  const team1 = firstLeg.participantA;
  const team2 = firstLeg.participantB;
  if (!team1 || !team2) {
    return { rounds: nextRounds, championParticipant: null };
  }

  const aggInfo = computeTieAggregate(tieMatches, team1, team2);
  let tieWinner = aggInfo.winner;
  let tieLoser = aggInfo.loser;

  if (aggInfo.allCompleted && !tieWinner && explicitTieWinnerId) {
    if (explicitTieWinnerId === team1.id) {
      tieWinner = team1;
      tieLoser = team2;
    } else if (explicitTieWinnerId === team2.id) {
      tieWinner = team2;
      tieLoser = team1;
    }
  }

  if (!aggInfo.allCompleted || !tieWinner || !tieLoser) {
    return {
      rounds: nextRounds,
      championParticipant: null,
      tieSummaryAr: aggInfo.allCompleted
        ? isSingleMatch
          ? `تعادل المباراة (${aggInfo.goalsA} - ${aggInfo.goalsB}) — أدخل نتيجة البنلتي لحسم المواجهة.`
          : `تعادل مجموع الذهاب والإياب (${aggInfo.goalsA} - ${aggInfo.goalsB}) — أدخل نتيجة البنلتي لحسم المتأهل.`
        : undefined,
    };
  }

  const penaltySuffixAr =
    aggInfo.penaltiesA !== null && aggInfo.penaltiesB !== null
      ? ` (بنلتي: ${aggInfo.penaltiesA} - ${aggInfo.penaltiesB})`
      : aggInfo.decidedByPenalties
      ? ' (بركلات الترجيح)'
      : '';

  const nowMs = Date.now();
  const mainKnockoutRounds = nextRounds.filter(
    (r) => r.roundIndex >= 1 && !r.matches.every((m) => m.isThirdPlace)
  );
  const currMainPos = mainKnockoutRounds.findIndex(
    (r) => r.roundIndex === completedMatch.roundIndex
  );

  // Check if this is the Final tie
  if (currMainPos !== -1 && currMainPos === mainKnockoutRounds.length - 1) {
    return {
      rounds: nextRounds,
      championParticipant: tieWinner,
      tieSummaryAr: isSingleMatch
        ? `تُوج «${tieWinner.teamName || tieWinner.name}» بطلاً للبطولة بنتيجة (${aggInfo.goalsA} - ${aggInfo.goalsB})${penaltySuffixAr}!`
        : `تُوج «${tieWinner.teamName || tieWinner.name}» بطلاً للبطولة (${aggInfo.goalsA} - ${aggInfo.goalsB} في المجموع)${penaltySuffixAr}!`,
    };
  }

  // Advance tieWinner to the next main knockout round
  if (currMainPos !== -1 && currMainPos + 1 < mainKnockoutRounds.length) {
    const nextMainRound = mainKnockoutRounds[currMainPos + 1];
    const targetTieIdx = Math.floor(tieIdx / 2);
    const isSlotA = tieIdx % 2 === 0;
    const targetHasTwoLegs = nextMainRound.matches.some(
      (m) => m.leg === 'ذهاب' || m.leg === 'عودة'
    );

    nextMainRound.matches = nextMainRound.matches.map((m, idx) => {
      if (m.isThirdPlace || m.status === 'completed') return m;
      const mTie =
        typeof m.tieIndex === 'number'
          ? m.tieIndex
          : targetHasTwoLegs
          ? Math.floor(idx / 2)
          : idx;
      if (mTie !== targetTieIdx) return m;

      const isReturnLeg = m.leg === 'عودة';
      const putInA = isReturnLeg ? !isSlotA : isSlotA;
      const nextA = putInA ? tieWinner! : m.participantA;
      const nextB = putInA ? m.participantB : tieWinner!;
      const isScheduled = Boolean(
        (m.scheduledAt && m.scheduledAt !== 'لم يتحدد') ||
          m.scheduledDate ||
          typeof m.scheduledAtMs === 'number'
      );
      const nextStatus =
        nextA && nextB && isScheduled
          ? suggestMatchStatusFromSchedule({
              date: m.scheduledDate,
              time: m.scheduledTime,
              period: m.scheduledPeriod,
              scheduledAtMs: m.scheduledAtMs,
              nowMs,
            })
          : 'upcoming';
      return {
        ...m,
        participantA: nextA,
        participantB: nextB,
        status: nextStatus,
      };
    });

    // If nextMainRound is the Final, current round is Semifinals -> place tieLoser in 3rd & 4th place match!
    const isSemifinal = currMainPos + 1 === mainKnockoutRounds.length - 1;
    if (isSemifinal) {
      const thirdPlaceRound = nextRounds.find((r) =>
        r.matches.some((m) => m.isThirdPlace)
      );
      if (thirdPlaceRound && thirdPlaceRound.matches[0] && thirdPlaceRound.matches[0].status !== 'completed') {
        const tp = thirdPlaceRound.matches[0];
        const nextA = isSlotA ? tieLoser : tp.participantA;
        const nextB = isSlotA ? tp.participantB : tieLoser;
        const isScheduled = Boolean(
          (tp.scheduledAt && tp.scheduledAt !== 'لم يتحدد') ||
            tp.scheduledDate ||
            typeof tp.scheduledAtMs === 'number'
        );
        const nextStatus =
          nextA && nextB && isScheduled
            ? suggestMatchStatusFromSchedule({
                date: tp.scheduledDate,
                time: tp.scheduledTime,
                period: tp.scheduledPeriod,
                scheduledAtMs: tp.scheduledAtMs,
                nowMs,
              })
            : 'upcoming';
        thirdPlaceRound.matches = [
          {
            ...tp,
            participantA: nextA,
            participantB: nextB,
            status: nextStatus,
          },
        ];
      }
    }

    return {
      rounds: nextRounds,
      championParticipant: null,
      tieSummaryAr: isSingleMatch
        ? `تأهل «${tieWinner.teamName || tieWinner.name}» إلى ${nextMainRound.nameAr} بنتيجة (${aggInfo.goalsA} - ${aggInfo.goalsB})${penaltySuffixAr}!`
        : `تأهل «${tieWinner.teamName || tieWinner.name}» إلى ${nextMainRound.nameAr} بمجموع (${aggInfo.goalsA} - ${aggInfo.goalsB})${penaltySuffixAr}!`,
    };
  }

  return { rounds: nextRounds, championParticipant: null };
}

export function normalizeFinalRoundSingleMatch(tournament: Tournament): {
  tournament: Tournament;
  changed: boolean;
} {
  const originalRounds = tournament.rounds || [];
  let changed = false;
  let workingRounds = [...originalRounds];

  if (workingRounds.length === 1 && tournament.maxSlots >= 8) {
    const generated = generateBracketRounds(
      tournament.id,
      tournament.maxSlots,
      0,
      false,
      false,
      false
    ).rounds;
    if (generated.length > 1) {
      workingRounds = [workingRounds[0], ...generated.slice(1)];
      changed = true;
    }
  }

  const mainRoundsBefore = workingRounds.filter(
    (r) => r.roundIndex >= 1 && !r.matches.every((m) => m.isThirdPlace)
  );
  const hasThirdPlaceRound = workingRounds.some(
    (r) => r.nameAr === 'المركز الثالث والرابع' || r.matches.some((m) => m.isThirdPlace)
  );

  // If tournament has Semifinals (at least 2 main knockout rounds) but lacks 3rd & 4th place round, restore it before Final
  if (mainRoundsBefore.length >= 2 && !hasThirdPlaceRound) {
    const sfRound = mainRoundsBefore[mainRoundsBefore.length - 2];
    const finalIdxInArr = workingRounds.findIndex(
      (r) => r.roundIndex === mainRoundsBefore[mainRoundsBefore.length - 1].roundIndex
    );
    if (finalIdxInArr !== -1) {
      let loser0: BracketParticipant | null = null;
      let loser1: BracketParticipant | null = null;
      if (sfRound) {
        for (const tIdx of [0, 1]) {
          const sfMatches = sfRound.matches.filter(
            (m, i) => (typeof m.tieIndex === 'number' ? m.tieIndex : Math.floor(i / 2)) === tIdx
          );
          const teamA = sfMatches[0]?.participantA || null;
          const teamB = sfMatches[0]?.participantB || null;
          const agg = computeTieAggregate(sfMatches, teamA, teamB);
          if (agg.allCompleted && agg.loser) {
            if (tIdx === 0) loser0 = agg.loser;
            else loser1 = agg.loser;
          }
        }
      }

      const tpRound: BracketRound = {
        roundIndex: finalIdxInArr,
        nameAr: 'المركز الثالث والرابع',
        matches: [
          {
            id: `${tournament.id}-r-third-place-m1`,
            roundIndex: finalIdxInArr,
            matchNumber: 1,
            tieIndex: 0,
            isThirdPlace: true,
            groupName: 'المركز الثالث والرابع',
            leg: 'مباراة واحدة',
            scheduledAt: 'لم يتحدد',
            participantA: loser0,
            participantB: loser1,
            scoreA: null,
            scoreB: null,
            winnerId: null,
            status: 'upcoming',
          },
        ],
      };
      workingRounds.splice(finalIdxInArr, 0, tpRound);
      changed = true;
    }
  }

  const rounds = workingRounds.map((r, seqIdx) => {
    const needsReindex = r.roundIndex !== seqIdx || r.matches.some((m) => m.roundIndex !== seqIdx);
    if (!needsReindex) return r;
    changed = true;
    return {
      ...r,
      roundIndex: seqIdx,
      matches: r.matches.map((m) => (m.roundIndex === seqIdx ? m : { ...m, roundIndex: seqIdx })),
    };
  });

  const mainKnockoutRounds = rounds.filter(
    (r) => r.roundIndex >= 1 && !r.matches.every((m) => m.isThirdPlace)
  );
  if (mainKnockoutRounds.length === 0) {
    return changed ? { tournament: { ...tournament, rounds }, changed: true } : { tournament, changed: false };
  }

  const finalRound = mainKnockoutRounds[mainKnockoutRounds.length - 1];
  if (!finalRound || finalRound.matches.length === 0) {
    return changed ? { tournament: { ...tournament, rounds }, changed: true } : { tournament, changed: false };
  }

  if (finalRound.matches.length === 1) {
    const only = finalRound.matches[0];
    if (only.leg === 'مباراة واحدة' && only.tieIndex === 0) {
      return changed ? { tournament: { ...tournament, rounds }, changed: true } : { tournament, changed: false };
    }
    const normalizedMatch: BracketMatch = {
      ...only,
      tieIndex: 0,
      matchNumber: 1,
      groupName: only.groupName || 'النهائي',
      leg: 'مباراة واحدة',
    };
    return {
      tournament: {
        ...tournament,
        rounds: rounds.map((r) =>
          r.roundIndex === finalRound.roundIndex ? { ...r, matches: [normalizedMatch] } : r
        ),
      },
      changed: true,
    };
  }

  const firstLeg = finalRound.matches[0];
  const secondLeg = finalRound.matches[1];
  // Leave untouched only if both legs were already played and completed historically
  if (firstLeg.status === 'completed' && secondLeg?.status === 'completed') {
    return changed ? { tournament: { ...tournament, rounds }, changed: true } : { tournament, changed: false };
  }

  const chosenBase =
    firstLeg.status === 'completed'
      ? firstLeg
      : secondLeg?.status === 'completed'
      ? secondLeg
      : firstLeg;
  const singleMatch: BracketMatch = {
    ...chosenBase,
    matchNumber: 1,
    tieIndex: 0,
    groupName: 'النهائي',
    leg: 'مباراة واحدة',
    participantA:
      chosenBase.participantA ?? firstLeg.participantA ?? secondLeg?.participantB ?? null,
    participantB:
      chosenBase.participantB ?? firstLeg.participantB ?? secondLeg?.participantA ?? null,
  };

  let nextRounds = rounds.map((r) =>
    r.roundIndex === finalRound.roundIndex ? { ...r, matches: [singleMatch] } : r
  );
  let nextWinnerName = tournament.winnerName;
  let nextStatus = tournament.status;
  if (singleMatch.status === 'completed') {
    const prog = resolveKnockoutProgression(
      nextRounds,
      singleMatch,
      singleMatch.tieWinnerId ?? singleMatch.winnerId ?? null
    );
    nextRounds = prog.rounds;
    if (prog.championParticipant) {
      nextWinnerName = prog.championParticipant.teamName || prog.championParticipant.name;
      nextStatus = 'completed';
    }
  }

  return {
    tournament: {
      ...tournament,
      rounds: nextRounds,
      winnerName: nextWinnerName,
      status: nextStatus,
    },
    changed: true,
  };
}

export function syncTournamentScheduledStatuses(
  tournament: Tournament,
  nowMs: number = Date.now()
): { tournament: Tournament; changed: boolean } {
  let changed = false;
  let hasLiveMatch = false;

  const nextRounds = (tournament.rounds || []).map((r) => {
    let roundChanged = false;
    const nextMatches = r.matches.map((m) => {
      if (m.status === 'completed' || m.status === 'pending_review') {
        return m;
      }
      const hasScheduleMeta = Boolean(
        typeof m.scheduledAtMs === 'number' ||
          (m.scheduledDate && m.scheduledTime)
      );
      if (!hasScheduleMeta) {
        if (m.status === 'live') hasLiveMatch = true;
        return m;
      }
      const expected = suggestMatchStatusFromSchedule({
        date: m.scheduledDate,
        time: m.scheduledTime,
        period: m.scheduledPeriod,
        scheduledAtMs: m.scheduledAtMs,
        hasWinner: Boolean(m.winnerId),
        scoreA: m.scoreA,
        scoreB: m.scoreB,
        nowMs,
      });
      if (expected === 'live') hasLiveMatch = true;
      if (expected !== m.status) {
        changed = true;
        roundChanged = true;
        return { ...m, status: expected };
      }
      return m;
    });
    return roundChanged ? { ...r, matches: nextMatches } : r;
  });

  let nextStatus = tournament.status;
  let nextResultsOpen = tournament.resultsEntryOpen;
  if (hasLiveMatch && tournament.status === 'open') {
    nextStatus = 'ongoing';
    nextResultsOpen = true;
    changed = true;
  }

  if (!changed) {
    return { tournament, changed: false };
  }

  return {
    tournament: {
      ...tournament,
      status: nextStatus,
      resultsEntryOpen: nextResultsOpen,
      rounds: nextRounds,
    },
    changed: true,
  };
}

export function createInitialState(): PlatformState {
  const games: GameInfo[] = [
    {
      slug: 'ctr',
      nameAr: 'كراش تيم ريسينج (CTR)',
      nameEn: 'Crash Team Racing Nitro-Fueled',
      modeLabel: 'سباقات 1v1 و 2v2',
      scoringSystem: 'خروج المغلوب / نقاط السباق',
      teamSize: 1,
      imageUrl: '/assets/aistudio/54604e9a2dfd69c7cacef0faf07b2189b9f31c746655590e011a533eb7f79b8d_090c4a40.jpeg',
      activePlayersCount: 1640,
      summary: 'سباقات وتحديات Crash Team Racing Nitro-Fueled الفردية 1v1 والثنائية 2v2 على الحلبات الكلاسيكية.',
      rulesHighlights: [],
    },
    {
      slug: 'fc27',
      nameAr: 'EA Sports FC 27',
      nameEn: 'EA Sports FC 27',
      modeLabel: '1 ضد 1 و ثنائيات 2v2',
      scoringSystem: 'إقصاء مباشر (الأفضل من مباراتين)',
      teamSize: 1,
      imageUrl: '/assets/aistudio/FC27-ut-guide_09aef642.jpg',
      activePlayersCount: 2490,
      summary: 'تحديات الكؤوس الفردية 1v1 والثنائية 2v2 في أماكن التحدي وأونلاين.',
      rulesHighlights: [],
    },
  ];

  const tournaments: Tournament[] = [];
  const submissions: PlatformState['submissions'] = [];
  const liveFeed: PlatformState['liveFeed'] = [];

  const profile = {
    id: 'player-main',
    playerCode: 'ARENA-1042',
    displayName: 'لاعب ضيف',
    handle: 'Player_Guest',
    city: 'القاهرة',
    whatsappNumber: '',
    phoneOrDiscord: '',
    gameIds: {
      ctr: '',
      fc27: '',
    },
    registeredTournamentIds: [],
  };

  const team = {
    id: 'team-nisoor',
    name: 'نسور أرينا برو',
    tag: 'PRO',
    inviteCode: 'ARENA-PRO-2026',
    captainName: 'لاعب ضيف',
    members: [],
  };

  return {
    schemaVersion: 8,
    games,
    tournaments,
    submissions,
    liveFeed,
    notifications: [],
    profile,
    team,
    adminHandles: ['saeedyassin313@gmail.com', 'arenapro185@gmail.com'],
  };
}
