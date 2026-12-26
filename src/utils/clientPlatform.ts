import {
  autoAdvanceCompletedGroupsToKnockout,
  buildGroupStageMatches,
  computeGroupStandings,
  createInitialState,
  generateBracketRounds,
  getGroupStageLabel,
  getGroupsForTournament,
  resolveKnockoutProgression,
  simulateDummyGroupResults,
} from '../data/seed.ts';
import { suggestMatchStatusFromSchedule } from './scheduling.ts';
import { getTeamCheckInSummary, normalizeCheckInKey, extractScannedIdentifier } from './checkin.ts';
import { buildPlayerEmailTemplate } from './emailTemplate.ts';
import { filterOutDummyLiveFeed, isDummyLiveFeedItem } from './dummyFeed.ts';
import type { EmailDispatchTarget } from './gmailSender.ts';
import { isValidEmailAddress, normalizeEmail } from './validation.ts';
import type {
  BracketMatch,
  BracketParticipant,
  GameSlug,
  LiveFeedItem,
  MatchFormatTag,
  PlatformState,
  PlayerNotification,
  PlayerProfile,
  ResultSubmission,
  TeamRosterMember,
  Tournament,
} from '../types.ts';

export const STATIC_BOOTSTRAPPED_ADMINS = new Set([
  'saeedyassin313@gmail.com',
  'arenapro185@gmail.com',
]);

const SPA_STORAGE_KEY = 'arena_pro_spa_state_v1';

export function normalizeKey(val?: string): string {
  return (val || '').trim().replace(/^@+/, '').toLowerCase();
}

export function generateDeterministicCode(uid: string): string {
  if (!uid || uid === 'player-main') return 'ARENA-1042';
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
  }
  return `ARENA-${1000 + (hash % 9000)}`;
}

export function isAdminEmailAllowed(email?: string | null, adminHandles?: string[]): boolean {
  const clean = normalizeEmail(email || '');
  if (!clean) return false;
  if (STATIC_BOOTSTRAPPED_ADMINS.has(clean)) return true;
  return (adminHandles || []).some((h) => normalizeEmail(h) === clean);
}

export function loadPersistedSpaState(): PlatformState {
  const base = createInitialState();
  if (typeof window === 'undefined') return base;
  try {
    const raw = window.localStorage.getItem(SPA_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<PlatformState> | null;
    if (!parsed || typeof parsed !== 'object') return base;
    const parsedTeam = parsed.team && typeof parsed.team === 'object' ? parsed.team : null;
    const loadedTournaments = Array.isArray(parsed.tournaments) ? parsed.tournaments : base.tournaments;
    const rawFeed = Array.isArray(parsed.liveFeed) ? parsed.liveFeed : base.liveFeed;
    return {
      ...base,
      games: Array.isArray(parsed.games) && parsed.games.length > 0 ? parsed.games : base.games,
      tournaments: loadedTournaments,
      submissions: Array.isArray(parsed.submissions) ? parsed.submissions : base.submissions,
      liveFeed: filterOutDummyLiveFeed(rawFeed, loadedTournaments),
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : base.notifications,
      team: parsedTeam
        ? {
            ...base.team,
            ...parsedTeam,
            members: Array.isArray(parsedTeam.members) ? parsedTeam.members : base.team.members,
          }
        : base.team,
      adminHandles:
        Array.isArray(parsed.adminHandles) && parsed.adminHandles.length > 0
          ? Array.from(new Set([...STATIC_BOOTSTRAPPED_ADMINS, ...parsed.adminHandles]))
          : base.adminHandles,
      friendRequests: Array.isArray(parsed.friendRequests) ? parsed.friendRequests : [],
      friendMessages: Array.isArray(parsed.friendMessages) ? parsed.friendMessages : [],
    };
  } catch {
    return base;
  }
}

export function savePersistedSpaState(state: PlatformState): void {
  if (typeof window === 'undefined') return;
  try {
    const snapshot: Partial<PlatformState> = {
      schemaVersion: state.schemaVersion,
      games: state.games,
      tournaments: state.tournaments,
      submissions: (state.submissions || []).slice(0, 60),
      liveFeed: filterOutDummyLiveFeed(state.liveFeed || [], state.tournaments || []).slice(0, 30),
      notifications: (state.notifications || []).slice(0, 40),
      team: state.team,
      adminHandles: state.adminHandles,
      friendRequests: (state.friendRequests || []).slice(0, 60),
      friendMessages: (state.friendMessages || []).slice(-100),
    };
    window.localStorage.setItem(SPA_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage quota or privacy-mode errors
  }
}

export function getAllParticipantsFromTournament(t: Tournament): BracketParticipant[] {
  const seen = new Map<string, BracketParticipant>();
  for (const r of t.rounds || []) {
    for (const m of r.matches || []) {
      if (m.participantA && !seen.has(m.participantA.id)) {
        seen.set(m.participantA.id, m.participantA);
      }
      if (m.participantB && !seen.has(m.participantB.id)) {
        seen.set(m.participantB.id, m.participantB);
      }
    }
  }
  return Array.from(seen.values());
}

export function getGroupSeatsMapFromTournament(t: Tournament) {
  const groupsOrder = getGroupsForTournament(t);
  const groupSeatsMap = new Map<string, (BracketParticipant | null)[]>();
  for (const gn of groupsOrder) {
    groupSeatsMap.set(gn, [null, null, null, null]);
  }
  const round0 = t.rounds[0];
  if (round0) {
    for (const m of round0.matches) {
      const gn = groupsOrder.includes(m.groupName) ? m.groupName : groupsOrder[0];
      const seats = groupSeatsMap.get(gn) || [null, null, null, null];
      if (m.participantA && typeof m.seatA === 'number' && m.seatA >= 0 && m.seatA < 4) {
        seats[m.seatA] = m.participantA;
      } else if (m.participantA && !seats.some((s) => s?.id === m.participantA?.id)) {
        const freeIdx = seats.findIndex((s) => s === null);
        if (freeIdx !== -1) seats[freeIdx] = m.participantA;
      }
      if (m.participantB && typeof m.seatB === 'number' && m.seatB >= 0 && m.seatB < 4) {
        seats[m.seatB] = m.participantB;
      } else if (m.participantB && !seats.some((s) => s?.id === m.participantB?.id)) {
        const freeIdx = seats.findIndex((s) => s === null);
        if (freeIdx !== -1) seats[freeIdx] = m.participantB;
      }
      groupSeatsMap.set(gn, seats);
    }
  }
  return { groupsOrder, groupSeatsMap };
}

function updateParticipantEverywhere(
  t: Tournament,
  updatedParticipant: BracketParticipant
): Tournament {
  const nextRounds = t.rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => ({
      ...m,
      participantA:
        m.participantA?.id === updatedParticipant.id ? updatedParticipant : m.participantA,
      participantB:
        m.participantB?.id === updatedParticipant.id ? updatedParticipant : m.participantB,
    })),
  }));
  return { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
}

function getRequiredTeamSize(modeTag: MatchFormatTag): number {
  if (modeTag === '4v4') return 4;
  if (modeTag === '2v2') return 2;
  return 1;
}

export function createClientTournament(payload: {
  title: string;
  gameSlug: GameSlug;
  customGameName?: string;
  modeTag: MatchFormatTag;
  venueName: string;
  prizePool: string;
  maxSlots: 4 | 8 | 16 | 32 | 64;
  rulesText: string;
  openImmediately?: boolean;
}): Tournament {
  const id = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const modeTag: MatchFormatTag = payload.modeTag || '1v1';
  const entryType: 'solo' | 'team' = modeTag === '1v1' ? 'solo' : 'team';
  const maxSlots = payload.maxSlots || 32;
  const { rounds } = generateBracketRounds(
    id,
    maxSlots,
    0,
    entryType === 'team',
    false,
    modeTag === '2v2'
  );
  const numGroups = Math.max(1, Math.ceil(maxSlots / 4));

  return {
    id,
    title: payload.title.trim(),
    gameSlug: payload.gameSlug || 'fc27',
    customGameName: payload.customGameName?.trim() || undefined,
    modeTag,
    formatLabel:
      modeTag === '4v4'
        ? `فرق 4 ضد 4 · ${numGroups} مجموعات`
        : modeTag === '2v2'
        ? `ثنائيات 2 ضد 2 · ${numGroups} مجموعات`
        : `فردي 1 ضد 1 · ${numGroups} مجموعات`,
    venueName: payload.venueName?.trim() || 'Arena Hall',
    prizePool: payload.prizePool?.trim() || '5,000 EGP',
    maxSlots,
    registeredCount: 0,
    registrationOpen: Boolean(payload.openImmediately),
    resultsEntryOpen: false,
    status: 'open',
    isFeatured: true,
    entryType,
    rules: (payload.rulesText || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    winnerName: null,
    rounds,
    updatedAtMs: Date.now(),
  };
}

export function registerParticipantClientSide(
  state: PlatformState,
  tournamentId: string,
  payload: {
    uid?: string;
    mode: 'solo' | 'team';
    teamName?: string;
    members?: TeamRosterMember[];
    username: string;
    teammateUsername?: string;
    email?: string;
    isSelfCaptain?: boolean;
    captainDisplayName?: string;
  }
):
  | {
      ok: true;
      state: PlatformState;
      tournament: Tournament;
      participant: BracketParticipant;
      assignedGroup: string;
      assignedSeatIndex: number;
      capacityCompleted: boolean;
    }
  | { ok: false; error: string } {
  const tIdx = state.tournaments.findIndex((t) => t.id === tournamentId);
  if (tIdx === -1) return { ok: false, error: 'البطولة غير موجودة.' };

  const t = state.tournaments[tIdx];
  if (!t.registrationOpen) {
    return { ok: false, error: 'التسجيل مغلق حالياً من قبل الإدارة.' };
  }
  if (t.registeredCount >= t.maxSlots) {
    return { ok: false, error: 'اكتمل العدد الأقصى للمشاركين في هذه البطولة.' };
  }

  const uid = payload.uid || state.profile.id;
  const cleanUsername = (payload.username || '').trim().replace(/^@+/, '');
  if (!cleanUsername) {
    return { ok: false, error: 'يرجى إدخال اليوزر نيم للمتابعة.' };
  }

  const existingParticipants = getAllParticipantsFromTournament(t);
  if (
    existingParticipants.some(
      (p) =>
        (p.registeredByUid && p.registeredByUid === uid) ||
        normalizeKey(p.username) === normalizeKey(cleanUsername)
    )
  ) {
    return { ok: false, error: 'أنت مسجل بالفعل في هذه البطولة.' };
  }

  const requiredSize = getRequiredTeamSize(t.modeTag);
  const roster =
    Array.isArray(payload.members) && payload.members.length > 0
      ? payload.members.slice(0, requiredSize)
      : [{ name: payload.captainDisplayName || cleanUsername, username: cleanUsername }];

  if (requiredSize > 1 && roster.length < requiredSize) {
    return {
      ok: false,
      error: `يتطلب نظام ${t.modeTag} إدخال ${requiredSize} لاعبين في الفريق.`,
    };
  }

  const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
  const availableSlots: { groupName: string; seatIdx: number; occupied: number }[] = [];
  for (const gn of groupsOrder) {
    const seats = groupSeatsMap.get(gn) || [null, null, null, null];
    const occupied = seats.filter(Boolean).length;
    seats.forEach((s, idx) => {
      if (!s) availableSlots.push({ groupName: gn, seatIdx: idx, occupied });
    });
  }

  if (availableSlots.length === 0) {
    return { ok: false, error: 'لا توجد مقاعد متاحة في المجموعات.' };
  }

  const minOccupied = Math.min(...availableSlots.map((a) => a.occupied));
  const balancedSlots = availableSlots.filter((a) => a.occupied === minOccupied);
  const chosen = balancedSlots[Math.floor(Math.random() * balancedSlots.length)];

  const participantId = `${t.id}-p-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  const isTeam = t.modeTag !== '1v1' || payload.mode === 'team';
  const displayName =
    isTeam && payload.teamName?.trim()
      ? payload.teamName.trim()
      : payload.captainDisplayName?.trim() || cleanUsername;
  const resolvedEmail = payload.email?.trim() || state.profile.email || undefined;

  const newParticipant: BracketParticipant = {
    id: participantId,
    name: displayName,
    teamName: isTeam ? payload.teamName?.trim() || displayName : undefined,
    username: cleanUsername,
    email: resolvedEmail,
    hasEmail: Boolean(resolvedEmail),
    teammateUsername:
      payload.teammateUsername?.trim().replace(/^@+/, '') ||
      roster[1]?.username ||
      roster[1]?.name ||
      undefined,
    rosterMembers: roster,
    registeredByUid: uid,
    groupName: chosen.groupName,
    seed: existingParticipants.length + 1,
    gameId:
      state.profile.gameIds?.[
        t.gameSlug === 'ctr' ? 'ctr' : 'fc27'
      ] || '',
    isTeam,
    checkedInHandles: [],
  };

  const seats = [...(groupSeatsMap.get(chosen.groupName) || [null, null, null, null])];
  seats[chosen.seatIdx] = newParticipant;
  groupSeatsMap.set(chosen.groupName, seats);

  const rebuiltRound0Matches = buildGroupStageMatches(
    t.id,
    groupSeatsMap,
    groupsOrder,
    false,
    true
  );
  const prevRound0Matches = t.rounds[0]?.matches || [];
  const mergedRound0Matches = rebuiltRound0Matches.map((nm) => {
    const oldMatch = prevRound0Matches.find(
      (om) =>
        (nm.pairKey && om.pairKey && om.pairKey === nm.pairKey) ||
        (om.groupName === nm.groupName &&
          om.seatA === nm.seatA &&
          om.seatB === nm.seatB &&
          (om.leg === nm.leg || (om.leg === 'مباراة واحدة' && nm.leg === 'ذهاب'))) ||
        (om.id === nm.id && om.leg === nm.leg)
    );
    if (!oldMatch) return nm;
    const samePair =
      oldMatch.participantA?.id === nm.participantA?.id &&
      oldMatch.participantB?.id === nm.participantB?.id;
    if (!samePair) return nm;
    const nextScheduledAt = oldMatch.scheduledAt || nm.scheduledAt;
    const isMatchScheduled = Boolean(nextScheduledAt && nextScheduledAt !== 'لم يتحدد');
    return {
      ...nm,
      scheduledAt: nextScheduledAt,
      ...(oldMatch.scheduledDate ? { scheduledDate: oldMatch.scheduledDate } : {}),
      ...(oldMatch.scheduledTime ? { scheduledTime: oldMatch.scheduledTime } : {}),
      ...(oldMatch.scheduledPeriod ? { scheduledPeriod: oldMatch.scheduledPeriod } : {}),
      ...(oldMatch.scheduledDay ? { scheduledDay: oldMatch.scheduledDay } : {}),
      leg: nm.leg || oldMatch.leg,
      scoreA: oldMatch.scoreA,
      scoreB: oldMatch.scoreB,
      winnerId: oldMatch.winnerId,
      status: (
        oldMatch.status === 'completed' || oldMatch.status === 'pending_review'
          ? oldMatch.status
          : nm.participantA && nm.participantB && isMatchScheduled
          ? 'live'
          : 'upcoming'
      ) as BracketMatch['status'],
    };
  });

  const nextRegisteredCount = Math.min(t.maxSlots, existingParticipants.length + 1);
  const capacityCompleted = nextRegisteredCount >= t.maxSlots;

  const updatedTournament: Tournament = {
    ...t,
    registeredCount: nextRegisteredCount,
    status: capacityCompleted ? 'ongoing' : t.status,
    resultsEntryOpen: t.resultsEntryOpen || capacityCompleted,
    rounds: t.rounds.map((r, idx) =>
      idx === 0 ? { ...r, matches: mergedRound0Matches } : r
    ),
    updatedAtMs: Date.now(),
  };

  const gameObj = state.games.find((g) => g.slug === t.gameSlug);
  const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const template = buildPlayerEmailTemplate({
    playerName: displayName,
    tournamentTitle: t.title,
    gameName,
    groupName: chosen.groupName,
    scheduledAt: 'لم يتحدد',
    venueName: t.venueName,
    prizePool: t.prizePool,
    appUrl,
  });

  const notif: PlayerNotification = {
    id: `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    tournamentId: t.id,
    tournamentTitle: t.title,
    participantId: newParticipant.id,
    recipientName: displayName,
    recipientEmail: resolvedEmail,
    groupName: chosen.groupName,
    scheduledAt: 'لم يتحدد',
    subject: template.subject,
    message: template.text,
    deliveryStatus: resolvedEmail ? 'not_configured' : 'no_email',
    deliveryNote: resolvedEmail
      ? 'جاهز للإرسال المباشر عبر Gmail من لوحة الإدارة.'
      : 'لا يوجد بريد إلكتروني صالح للمشارك.',
    createdAt: new Date().toISOString(),
  };

  const nextTournaments = [...state.tournaments];
  nextTournaments[tIdx] = updatedTournament;

  const updatedProfile: PlayerProfile = {
    ...state.profile,
    registeredTournamentIds: Array.from(
      new Set([...(state.profile.registeredTournamentIds || []), t.id])
    ),
  };

  return {
    ok: true,
    tournament: updatedTournament,
    participant: newParticipant,
    assignedGroup: chosen.groupName,
    assignedSeatIndex: chosen.seatIdx,
    capacityCompleted,
    state: {
      ...state,
      tournaments: nextTournaments,
      notifications: [notif, ...(state.notifications || [])].slice(0, 60),
      profile: updatedProfile,
    },
  };
}

export function updateTournamentMatchupClientSide(
  t: Tournament,
  payload: {
    shuffle?: boolean;
    reorderMatches?: { fromMatchId: string; toMatchId: string };
    swapSlots?: {
      fromMatchId: string;
      fromSide: 'A' | 'B';
      toMatchId: string;
      toSide: 'A' | 'B';
    };
    moveToGroup?: { participantId: string; targetGroup: string };
    matchId?: string;
    participantAId?: string | null;
    participantBId?: string | null;
    groupName?: string;
  }
): { ok: true; tournament: Tournament } | { ok: false; error: string } {
  let nextT = t;

  if (payload.shuffle) {
    const allParticipants = getAllParticipantsFromTournament(t);
    for (let i = allParticipants.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [allParticipants[i], allParticipants[j]] = [allParticipants[j], allParticipants[i]];
    }
    const groupsOrder = getGroupsForTournament(t);
    const groupSeatsMap = new Map<string, (BracketParticipant | null)[]>();
    for (const gn of groupsOrder) groupSeatsMap.set(gn, [null, null, null, null]);

    allParticipants.forEach((p, idx) => {
      const gn = groupsOrder[Math.floor(idx / 4) % groupsOrder.length];
      const seatIdx = idx % 4;
      groupSeatsMap.get(gn)![seatIdx] = { ...p, groupName: gn };
    });

    const matches = buildGroupStageMatches(t.id, groupSeatsMap, groupsOrder, false, true);
    nextT = {
      ...t,
      rounds: t.rounds.map((r, idx) => (idx === 0 ? { ...r, matches } : r)),
      updatedAtMs: Date.now(),
    };
  } else if (payload.moveToGroup) {
    const { participantId, targetGroup } = payload.moveToGroup;
    const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
    if (!groupsOrder.includes(targetGroup)) {
      return { ok: false, error: 'المجموعة المستهدفة غير صالحة.' };
    }

    let movedParticipant: BracketParticipant | null = null;
    let sourceGroup = '';
    let sourceSeat = -1;

    for (const gn of groupsOrder) {
      const seats = groupSeatsMap.get(gn) || [null, null, null, null];
      const sIdx = seats.findIndex((s) => s?.id === participantId);
      if (sIdx !== -1) {
        movedParticipant = seats[sIdx];
        sourceGroup = gn;
        sourceSeat = sIdx;
        break;
      }
    }

    if (!movedParticipant) {
      return { ok: false, error: 'اللاعب غير موجود في المجموعات.' };
    }

    const targetSeats = [...(groupSeatsMap.get(targetGroup) || [null, null, null, null])];
    const freeIdx = targetSeats.findIndex((s) => s === null);
    if (freeIdx !== -1) {
      const sourceSeats = [...(groupSeatsMap.get(sourceGroup) || [null, null, null, null])];
      sourceSeats[sourceSeat] = null;
      groupSeatsMap.set(sourceGroup, sourceSeats);
      targetSeats[freeIdx] = { ...movedParticipant, groupName: targetGroup };
      groupSeatsMap.set(targetGroup, targetSeats);
    } else {
      const swapped = targetSeats[0];
      const sourceSeats = [...(groupSeatsMap.get(sourceGroup) || [null, null, null, null])];
      sourceSeats[sourceSeat] = swapped ? { ...swapped, groupName: sourceGroup } : null;
      groupSeatsMap.set(sourceGroup, sourceSeats);
      targetSeats[0] = { ...movedParticipant, groupName: targetGroup };
      groupSeatsMap.set(targetGroup, targetSeats);
    }

    const matches = buildGroupStageMatches(t.id, groupSeatsMap, groupsOrder, false, true);
    nextT = {
      ...t,
      rounds: t.rounds.map((r, idx) => (idx === 0 ? { ...r, matches } : r)),
      updatedAtMs: Date.now(),
    };
  } else if (payload.reorderMatches) {
    const { fromMatchId, toMatchId } = payload.reorderMatches;
    const nextRounds = t.rounds.map((r) => {
      const idxA = r.matches.findIndex((m) => m.id === fromMatchId);
      const idxB = r.matches.findIndex((m) => m.id === toMatchId);
      if (idxA === -1 || idxB === -1) return r;
      const copy = [...r.matches];
      const tmp = copy[idxA];
      copy[idxA] = copy[idxB];
      copy[idxB] = tmp;
      return {
        ...r,
        matches: copy.map((m, idx) => ({ ...m, matchNumber: idx + 1 })),
      };
    });
    nextT = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
  } else if (payload.swapSlots) {
    const { fromMatchId, fromSide, toMatchId, toSide } = payload.swapSlots;
    let pFrom: BracketParticipant | null = null;
    let pTo: BracketParticipant | null = null;
    for (const r of t.rounds) {
      for (const m of r.matches) {
        if (m.id === fromMatchId) pFrom = fromSide === 'A' ? m.participantA : m.participantB;
        if (m.id === toMatchId) pTo = toSide === 'A' ? m.participantA : m.participantB;
      }
    }
    const nextRounds = t.rounds.map((r) => ({
      ...r,
      matches: r.matches.map((m) => {
        const nextM = { ...m };
        if (m.id === fromMatchId) {
          if (fromSide === 'A') nextM.participantA = pTo;
          else nextM.participantB = pTo;
        }
        if (m.id === toMatchId) {
          if (toSide === 'A') nextM.participantA = pFrom;
          else nextM.participantB = pFrom;
        }
        return nextM;
      }),
    }));
    nextT = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
  } else if (payload.matchId) {
    const allParticipants = getAllParticipantsFromTournament(t);
    const byId = new Map(allParticipants.map((p) => [p.id, p]));
    const nextRounds = t.rounds.map((r) => ({
      ...r,
      matches: r.matches.map((m) => {
        if (m.id !== payload.matchId) return m;
        const nextA =
          payload.participantAId !== undefined
            ? payload.participantAId
              ? byId.get(payload.participantAId) || null
              : null
            : m.participantA;
        const nextB =
          payload.participantBId !== undefined
            ? payload.participantBId
              ? byId.get(payload.participantBId) || null
              : null
            : m.participantB;
        return {
          ...m,
          participantA: nextA,
          participantB: nextB,
          groupName: payload.groupName || m.groupName,
          status: (
            m.status === 'completed'
              ? 'completed'
              : nextA && nextB
              ? 'live'
              : 'upcoming'
          ) as BracketMatch['status'],
        };
      }),
    }));
    nextT = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };
  }

  return { ok: true, tournament: nextT };
}

export function applyCheckInClientSide(
  t: Tournament,
  payload: {
    code: string;
    participantId?: string;
    action?: 'checkin' | 'undo' | 'toggle';
    resolvedHandle?: string;
    resolvedPlayerCode?: string;
  }
) {
  const participants = getAllParticipantsFromTournament(t);
  if (participants.length === 0) {
    return { ok: false as const, error: 'لا يوجد مشاركون مسجلون في هذه البطولة بعد.' };
  }

  const scannedRaw = extractScannedIdentifier(payload.code || '');
  const candidateKeys = [
    normalizeCheckInKey(scannedRaw),
    normalizeCheckInKey(payload.resolvedHandle),
    normalizeCheckInKey(payload.resolvedPlayerCode),
  ].filter(Boolean);

  let matchedParticipant: BracketParticipant | null = null;
  let matchedMember: { name: string; handle: string } | null = null;

  if (payload.participantId) {
    matchedParticipant = participants.find((p) => p.id === payload.participantId) || null;
  }

  if (matchedParticipant) {
    const roster =
      Array.isArray(matchedParticipant.rosterMembers) &&
      matchedParticipant.rosterMembers.length > 0
        ? matchedParticipant.rosterMembers
        : [{ name: matchedParticipant.name, username: matchedParticipant.username }];

    for (const rm of roster) {
      const rmHandle = normalizeCheckInKey(rm.username || rm.name);
      const rmName = normalizeCheckInKey(rm.name);
      if (candidateKeys.includes(rmHandle) || candidateKeys.includes(rmName)) {
        matchedMember = {
          name: rm.name || rm.username || matchedParticipant.username,
          handle: rm.username || rm.name || matchedParticipant.username,
        };
        break;
      }
    }
    if (!matchedMember) {
      const first = roster[0];
      matchedMember = {
        name: first?.name || matchedParticipant.name,
        handle: first?.username || matchedParticipant.username,
      };
    }
  } else {
    for (const p of participants) {
      const roster =
        Array.isArray(p.rosterMembers) && p.rosterMembers.length > 0
          ? p.rosterMembers
          : [{ name: p.username || p.name, username: p.username }];

      for (const rm of roster) {
        const rmHandle = normalizeCheckInKey(rm.username);
        const rmName = normalizeCheckInKey(rm.name);
        if (
          (rmHandle && candidateKeys.includes(rmHandle)) ||
          (rmName && candidateKeys.includes(rmName))
        ) {
          matchedParticipant = p;
          matchedMember = {
            name: rm.name || rm.username || p.username,
            handle: rm.username || rm.name || p.username,
          };
          break;
        }
      }
      if (matchedParticipant) break;

      if (
        (p.username && candidateKeys.includes(normalizeCheckInKey(p.username))) ||
        (p.teammateUsername && candidateKeys.includes(normalizeCheckInKey(p.teammateUsername))) ||
        (p.gameId && candidateKeys.includes(normalizeCheckInKey(p.gameId))) ||
        (p.teamName && candidateKeys.includes(normalizeCheckInKey(p.teamName)))
      ) {
        matchedParticipant = p;
        matchedMember = {
          name: p.name || p.username,
          handle: p.username,
        };
        break;
      }
    }
  }

  if (!matchedParticipant || !matchedMember) {
    return {
      ok: false as const,
      error: `لم يتم العثور على لاعب مسجل في هذه البطولة يطابق "${scannedRaw || payload.code}".`,
    };
  }

  const memberKey = normalizeCheckInKey(matchedMember.handle || matchedMember.name);
  const currentHandles = [...(matchedParticipant.checkedInHandles || [])];
  const alreadyCheckedIn = currentHandles.some((h) => normalizeCheckInKey(h) === memberKey);

  let actionApplied: 'checkin' | 'undo' = 'checkin';
  if (payload.action === 'undo') actionApplied = 'undo';
  else if (payload.action === 'toggle') actionApplied = alreadyCheckedIn ? 'undo' : 'checkin';

  let nextHandles: string[];
  if (actionApplied === 'undo') {
    nextHandles = currentHandles.filter(
      (h) =>
        normalizeCheckInKey(h) !== memberKey &&
        normalizeCheckInKey(h) !== normalizeCheckInKey(matchedMember!.name)
    );
  } else {
    nextHandles = alreadyCheckedIn
      ? currentHandles
      : [...currentHandles, matchedMember.handle || matchedMember.name];
  }

  const updatedParticipant: BracketParticipant = {
    ...matchedParticipant,
    checkedInHandles: nextHandles,
  };
  const updatedTournament = updateParticipantEverywhere(t, updatedParticipant);
  const summary = getTeamCheckInSummary(updatedParticipant, updatedTournament.modeTag);

  return {
    ok: true as const,
    tournament: updatedTournament,
    participant: updatedParticipant,
    matchedMember,
    badge: summary.badge,
    status: summary.status,
    arrivedCount: summary.arrivedCount,
    requiredCount: summary.requiredCount,
    alreadyCheckedIn,
    actionApplied,
  };
}

export function buildHomeAwayScheduleClientSide(t: Tournament) {
  const { groupsOrder, groupSeatsMap } = getGroupSeatsMapFromTournament(t);
  const allMatches: BracketMatch[] = [];
  let matchNumber = 1;

  for (const gn of groupsOrder) {
    const players = (groupSeatsMap.get(gn) || []).filter(
      (p): p is BracketParticipant => Boolean(p)
    );
    if (players.length < 2) continue;
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const pA = { ...players[i], groupName: gn };
        const pB = { ...players[j], groupName: gn };
        allMatches.push({
          id: `${t.id}-r0-m${matchNumber}`,
          roundIndex: 0,
          matchNumber: matchNumber++,
          groupName: gn,
          leg: 'ذهاب',
          scheduledAt: 'لم يتحدد',
          pairKey: `${pA.id}__${pB.id}__leg1`,
          participantA: pA,
          participantB: pB,
          scoreA: null,
          scoreB: null,
          winnerId: null,
          status: 'live',
        });
        allMatches.push({
          id: `${t.id}-r0-m${matchNumber}`,
          roundIndex: 0,
          matchNumber: matchNumber++,
          groupName: gn,
          leg: 'عودة',
          scheduledAt: 'لم يتحدد',
          pairKey: `${pB.id}__${pA.id}__leg2`,
          participantA: pB,
          participantB: pA,
          scoreA: null,
          scoreB: null,
          winnerId: null,
          status: 'live',
        });
      }
    }
  }

  if (allMatches.length === 0) {
    return {
      ok: false as const,
      error: 'يجب تسجيل لاعبين اثنين على الأقل في نفس المجموعة لتوليد جدول الذهاب والعودة.',
    };
  }

  const summaryAr = `تم إنشاء جدول ذهاب وعودة رسمي بإجمالي ${allMatches.length} مباراة موزعة على ${groupsOrder.length} مجموعات (الموعد الافتراضي: لم يتحدد).`;
  const updatedTournament: Tournament = {
    ...t,
    resultsEntryOpen: true,
    status: 'ongoing',
    lastAiMatchupSummary: summaryAr,
    rounds: t.rounds.map((r, idx) =>
      idx === 0
        ? {
            ...r,
            nameAr: getGroupStageLabel(groupsOrder.length),
            matches: allMatches,
          }
        : r
    ),
    updatedAtMs: Date.now(),
  };

  return {
    ok: true as const,
    tournament: updatedTournament,
    matchesCount: allMatches.length,
    summaryAr,
  };
}

export function buildEmailDispatchDataForMatch(
  t: Tournament,
  m: BracketMatch,
  gameName: string,
  fallbackProfile?: PlayerProfile
): {
  mailtoLinks: { name: string; email: string; url: string }[];
  emailTargets: EmailDispatchTarget[];
} {
  const mailtoLinks: { name: string; email: string; url: string }[] = [];
  const emailTargets: EmailDispatchTarget[] = [];
  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  for (const [player, opponent] of [
    [m.participantA, m.participantB],
    [m.participantB, m.participantA],
  ] as [BracketParticipant | null, BracketParticipant | null][]) {
    if (!player) continue;
    let resolvedEmail = player.email && isValidEmailAddress(player.email) ? player.email.trim() : '';
    if (
      !resolvedEmail &&
      fallbackProfile &&
      (player.registeredByUid === fallbackProfile.id ||
        normalizeKey(player.username) === normalizeKey(fallbackProfile.handle)) &&
      fallbackProfile.email &&
      isValidEmailAddress(fallbackProfile.email)
    ) {
      resolvedEmail = fallbackProfile.email.trim();
    }
    if (!resolvedEmail) continue;

    const tpl = buildPlayerEmailTemplate({
      playerName: player.name,
      tournamentTitle: t.title,
      gameName,
      groupName: m.groupName,
      scheduledAt: m.scheduledAt || 'لم يتحدد',
      matchLabel: `مباراة #${m.matchNumber}${m.leg ? ` (${m.leg})` : ''}`,
      opponentName: opponent?.name || 'بانتظار تحديد الخصم',
      venueName: t.venueName,
      prizePool: t.prizePool,
      appUrl,
    });
    mailtoLinks.push({
      name: player.name,
      email: resolvedEmail,
      url: `mailto:${encodeURIComponent(resolvedEmail)}?subject=${encodeURIComponent(
        tpl.subject
      )}&body=${encodeURIComponent(tpl.text)}`,
    });
    emailTargets.push({
      name: player.name,
      email: resolvedEmail,
      subject: tpl.subject,
      text: tpl.text,
      html: tpl.html,
    });
  }

  return { mailtoLinks, emailTargets };
}

export function applyMatchResultClientSide(
  state: PlatformState,
  tournamentId: string,
  matchId: string,
  scoreA: number,
  scoreB: number,
  winnerId?: string | null,
  autoAiRank = true,
  tieWinnerId?: string | null
):
  | { ok: true; state: PlatformState; tournament: Tournament; feedItem: LiveFeedItem; aiSummaryAr?: string }
  | { ok: false; error: string } {
  const tIdx = state.tournaments.findIndex((t) => t.id === tournamentId);
  if (tIdx === -1) return { ok: false, error: 'البطولة غير موجودة.' };

  const t = state.tournaments[tIdx];
  const sA = Number(scoreA) || 0;
  const sB = Number(scoreB) || 0;

  let completedMatch: BracketMatch | null = null;
  let completedRoundName = '';
  let winningParticipant: BracketParticipant | null = null;

  let nextRounds = t.rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => {
      if (m.id !== matchId) return m;
      let resolvedWinnerId: string | null = winnerId ?? null;
      if (!resolvedWinnerId && m.participantA && m.participantB) {
        if (sA > sB) resolvedWinnerId = m.participantA.id;
        else if (sB > sA) resolvedWinnerId = m.participantB.id;
      }
      winningParticipant =
        resolvedWinnerId && m.participantA?.id === resolvedWinnerId
          ? m.participantA
          : resolvedWinnerId && m.participantB?.id === resolvedWinnerId
          ? m.participantB
          : null;
      completedRoundName = r.nameAr;
      completedMatch = {
        ...m,
        scoreA: sA,
        scoreB: sB,
        winnerId: resolvedWinnerId,
        ...(tieWinnerId !== undefined ? { tieWinnerId } : {}),
        status: 'completed',
      };
      return completedMatch;
    }),
  }));

  if (!completedMatch) return { ok: false, error: 'المباراة غير موجودة.' };
  const cm = completedMatch as BracketMatch;

  let aiSummaryAr: string | undefined;
  let nextWinnerName = t.winnerName;
  let nextStatus: Tournament['status'] = t.status === 'open' ? 'ongoing' : t.status;

  if (cm.roundIndex >= 1) {
    const prog = resolveKnockoutProgression(
      nextRounds,
      cm,
      tieWinnerId ?? cm.tieWinnerId ?? null
    );
    nextRounds = prog.rounds;
    if (prog.tieSummaryAr) aiSummaryAr = prog.tieSummaryAr;
    if (prog.championParticipant) {
      nextWinnerName = prog.championParticipant.teamName || prog.championParticipant.name;
      nextStatus = 'completed';
    }
  }

  let updatedTournament: Tournament = {
    ...t,
    rounds: nextRounds,
    winnerName: nextWinnerName,
    status: nextStatus,
    ...(aiSummaryAr ? { lastAiMatchupSummary: aiSummaryAr } : {}),
    updatedAtMs: Date.now(),
  };

  if (cm.roundIndex === 0) {
    const adv = autoAdvanceCompletedGroupsToKnockout(updatedTournament);
    updatedTournament = adv.tournament;
    const standings = computeGroupStandings(updatedTournament);
    const groupRows = standings[cm.groupName] || [];
    const round1Name = updatedTournament.rounds[1]?.nameAr || 'الدور الإقصائي';
    if (adv.completedGroups.includes(cm.groupName) && groupRows.length >= 2) {
      const leader = groupRows[0];
      const runnerUp = groupRows[1];
      aiSummaryAr = adv.allGroupsCompleted
        ? `اكتمل دور المجموعات بالكامل (${adv.completedGroups.length} مجموعات) وتأهل أول فريقين من كل مجموعة مباشرة إلى ${round1Name}!`
        : `اكتملت مباريات ${cm.groupName}: تأهل الأول «${leader.participant.name}» والوصيف «${runnerUp.participant.name}» مباشرة إلى ${round1Name}!`;
      updatedTournament = {
        ...updatedTournament,
        lastAiMatchupSummary: aiSummaryAr,
      };
    } else if (autoAiRank && groupRows.length > 0) {
      const leader = groupRows[0];
      const runnerUp = groupRows[1];
      const gd = leader.goalsFor - leader.goalsAgainst;
      aiSummaryAr = runnerUp
        ? `ترتيب ${cm.groupName}: المتصدر «${leader.participant.name}» (${leader.points} نقاط، فارق ${gd >= 0 ? `+${gd}` : gd}) والوصيف «${runnerUp.participant.name}» (${runnerUp.points} نقاط).`
        : `ترتيب ${cm.groupName}: المتصدر «${leader.participant.name}» (${leader.points} نقاط).`;
      updatedTournament = {
        ...updatedTournament,
        lastAiMatchupSummary: aiSummaryAr,
      };
    }
  }

  const gameObj = state.games.find((g) => g.slug === t.gameSlug);
  const gameName = t.customGameName || gameObj?.nameAr || t.gameSlug;
  const feedItem: LiveFeedItem = {
    id: `feed_${cm.id}`,
    tournamentId: t.id,
    tournamentTitle: t.title,
    gameName,
    roundName: completedRoundName,
    matchNumber: cm.matchNumber,
    groupName: cm.groupName,
    participantAName: cm.participantA?.name || 'لاعب 1',
    participantBName: cm.participantB?.name || 'لاعب 2',
    scoreA: sA,
    scoreB: sB,
    winnerName: winningParticipant ? (winningParticipant as BracketParticipant).name : 'تعادل',
    approvedAt: new Date().toISOString(),
  };

  const nextTournaments = [...state.tournaments];
  nextTournaments[tIdx] = updatedTournament;
  const skipDummyFeed =
    Boolean(cm.participantA?.isDummy || cm.participantB?.isDummy) ||
    isDummyLiveFeedItem(feedItem, [updatedTournament]);
  const baseFeed = filterOutDummyLiveFeed(state.liveFeed || [], nextTournaments);

  return {
    ok: true,
    tournament: updatedTournament,
    feedItem,
    aiSummaryAr,
    state: {
      ...state,
      tournaments: nextTournaments,
      liveFeed: skipDummyFeed
        ? baseFeed
        : [feedItem, ...baseFeed.filter((f) => f.id !== feedItem.id)].slice(0, 30),
    },
  };
}

export function buildAiDirectMatchupsClientSide(t: Tournament) {
  if (t.rounds.length < 2) {
    return { ok: false as const, error: 'لا توجد مرحلة مواجهات مباشرة لهذه البطولة.' };
  }

  const standings = computeGroupStandings(t);
  const groupsOrder = getGroupsForTournament(t);
  const pairings: { pA: BracketParticipant | null; pB: BracketParticipant | null }[] = [];

  for (let i = 0; i < groupsOrder.length; i += 2) {
    const g1 = groupsOrder[i];
    const g2 = groupsOrder[i + 1];
    const rows1 = standings[g1] || [];
    const rows2 = g2 ? standings[g2] || [] : [];
    if (g2) {
      pairings.push({ pA: rows1[0]?.participant || null, pB: rows2[1]?.participant || null });
      pairings.push({ pA: rows2[0]?.participant || null, pB: rows1[1]?.participant || null });
    } else {
      pairings.push({ pA: rows1[0]?.participant || null, pB: rows1[1]?.participant || null });
    }
  }

  const round1 = t.rounds[1];
  const hasTwoLegs = round1.matches.some(
    (m) => typeof m.tieIndex === 'number' || m.leg === 'ذهاب' || m.leg === 'عودة'
  );
  const nowMs = Date.now();
  const updatedRound1Matches = round1.matches.map((m, idx) => {
    const tieIdx =
      typeof m.tieIndex === 'number'
        ? m.tieIndex
        : hasTwoLegs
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
    return {
      ...m,
      participantA: nextA,
      participantB: nextB,
      status: (
        m.status === 'completed'
          ? 'completed'
          : nextA && nextB && isScheduled
          ? suggestMatchStatusFromSchedule({
              date: m.scheduledDate,
              time: m.scheduledTime,
              period: m.scheduledPeriod,
              scheduledAtMs: m.scheduledAtMs,
              nowMs,
            })
          : 'upcoming'
      ) as BracketMatch['status'],
    };
  });

  const placedCount = updatedRound1Matches.filter((m) => m.participantA && m.participantB).length;
  const summaryAr = `تم تحديد ${placedCount} مواجهة إقصائية مباشرة (نظام الأول × الثاني من المجموعات المتقابلة) في ${round1.nameAr}.`;

  const updatedTournament: Tournament = {
    ...t,
    lastAiMatchupSummary: summaryAr,
    rounds: t.rounds.map((r, idx) =>
      idx === 1 ? { ...r, matches: updatedRound1Matches } : r
    ),
    updatedAtMs: Date.now(),
  };

  return {
    ok: true as const,
    tournament: updatedTournament,
    matchupsCount: placedCount,
    summaryAr,
  };
}

export function submitScreenshotClientSide(
  state: PlatformState,
  tournamentId: string,
  matchId: string,
  payload: {
    claimedWinnerId: string;
    scoreA: number;
    scoreB: number;
    screenshotUrl: string;
    note?: string;
    submittedBy?: string;
  }
): { ok: true; state: PlatformState; submission: ResultSubmission } | { ok: false; error: string } {
  const tIdx = state.tournaments.findIndex((t) => t.id === tournamentId);
  if (tIdx === -1) return { ok: false, error: 'البطولة غير موجودة.' };

  const t = state.tournaments[tIdx];
  let targetMatch: BracketMatch | null = null;
  let targetRoundName = '';

  const nextRounds = t.rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => {
      if (m.id !== matchId) return m;
      targetMatch = m;
      targetRoundName = r.nameAr;
      return { ...m, status: 'pending_review' as const };
    }),
  }));

  if (!targetMatch) return { ok: false, error: 'المباراة غير موجودة.' };
  const m = targetMatch as BracketMatch;

  const claimedWinner =
    m.participantA?.id === payload.claimedWinnerId
      ? m.participantA
      : m.participantB?.id === payload.claimedWinnerId
      ? m.participantB
      : m.participantA;

  const submission: ResultSubmission = {
    id: `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    tournamentId: t.id,
    tournamentTitle: t.title,
    matchId: m.id,
    matchLabel: `${targetRoundName} · ${m.participantA?.name || '؟'} ضد ${m.participantB?.name || '؟'}`,
    submittedBy:
      payload.submittedBy || state.profile.handle || state.profile.displayName || 'Player',
    claimedWinnerId: claimedWinner?.id || payload.claimedWinnerId || '',
    claimedWinnerName: claimedWinner?.name || 'فائز',
    scoreA: Number(payload.scoreA) || 0,
    scoreB: Number(payload.scoreB) || 0,
    screenshotUrl: payload.screenshotUrl || '/assets/aistudio/FC27-ut-guide_09aef642.jpg',
    note: payload.note?.trim() || '',
    status: 'pending',
  };

  const nextTournaments = [...state.tournaments];
  nextTournaments[tIdx] = { ...t, rounds: nextRounds, updatedAtMs: Date.now() };

  return {
    ok: true,
    submission,
    state: {
      ...state,
      tournaments: nextTournaments,
      submissions: [submission, ...(state.submissions || [])],
    },
  };
}

export function simulateDummyGroupResultsClientSide(
  state: PlatformState,
  tournamentId: string,
  options: { groupName?: string; overwriteCompleted?: boolean } = {}
):
  | {
      ok: true;
      state: PlatformState;
      tournament: Tournament;
      filledCount: number;
      completedGroups: string[];
      allGroupsCompleted: boolean;
    }
  | { ok: false; error: string } {
  const tIdx = state.tournaments.findIndex((t) => t.id === tournamentId);
  if (tIdx === -1) return { ok: false, error: 'البطولة غير موجودة.' };

  const simRes = simulateDummyGroupResults(state.tournaments[tIdx], options);
  if (!simRes.ok) {
    return simRes;
  }

  const nextTournaments = [...state.tournaments];
  nextTournaments[tIdx] = simRes.tournament;

  return {
    ok: true,
    tournament: simRes.tournament,
    filledCount: simRes.filledCount,
    completedGroups: simRes.completedGroups,
    allGroupsCompleted: simRes.allGroupsCompleted,
    state: {
      ...state,
      tournaments: nextTournaments,
    },
  };
}
