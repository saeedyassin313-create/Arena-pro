import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase.ts';
import type {
  AdminPlayerSummary,
  BracketParticipant,
  FeeStatus,
  FeeVerificationState,
  FriendChatMessage,
  FriendRequest,
  GameInfo,
  LiveFeedItem,
  PaymentMethod,
  PlatformState,
  PlayerProfile,
  ResultSubmission,
  TeamMember,
  Tournament,
} from '../types.ts';
import { filterOutDummyLiveFeed, isDummyLiveFeedItem } from './dummyFeed.ts';

const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'saeedyassin313@gmail.com',
  'arenapro185@gmail.com',
]);

function isValidFirebaseDocId(id?: string): id is string {
  return Boolean(id && /^[a-zA-Z0-9_-]{1,128}$/.test(id));
}

function sanitizeId(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
}

function isPlaceholderHandle(handle?: string): boolean {
  const clean = String(handle || '').trim().toLowerCase();
  return !clean || clean === 'player_guest' || clean === 'guest';
}

function isPlaceholderCode(code?: string): boolean {
  const clean = String(code || '').trim().toLowerCase();
  return !clean || clean === 'arena-0000' || clean === 'guest';
}

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate?: unknown }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  return new Date().toISOString();
}

export function buildDirectoryLookupKey(prefix: 'h' | 'c', rawValue: string): string {
  const clean = String(rawValue || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
  return clean ? `${prefix}_${clean}` : '';
}

export function buildAdminEmailKey(email: string): string {
  return String(email || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
}

export async function isCurrentUserFirestoreAdmin(): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  const email = (user.email || '').trim().toLowerCase();
  if (BOOTSTRAPPED_ADMIN_EMAILS.has(email)) return true;

  try {
    if (isValidFirebaseDocId(user.uid)) {
      const adminSnap = await getDoc(doc(db, 'admins', user.uid));
      if (adminSnap.exists()) return true;
    }
    if (email) {
      const emailKey = buildAdminEmailKey(email);
      if (isValidFirebaseDocId(emailKey)) {
        const emailSnap = await getDoc(doc(db, 'adminEmails', emailKey));
        if (emailSnap.exists()) {
          const data = emailSnap.data() as { email?: string };
          if ((data.email || '').trim().toLowerCase() === email) return true;
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

export async function syncProfileAndDirectoryToFirestore(profile: PlayerProfile): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isValidFirebaseDocId(user.uid)) return;

  const displayName = (profile.displayName || '').trim().slice(0, 80);
  const handle = (profile.handle || '').trim().replace(/^@+/, '').slice(0, 50);
  if (!displayName || !handle || isPlaceholderHandle(handle)) return;

  const playerCode = (profile.playerCode || '').trim().slice(0, 32);
  const email = (profile.email || user.email || '').trim().slice(0, 120);
  const whatsappNumber = (profile.whatsappNumber || profile.phoneOrDiscord || '').trim().slice(0, 32);
  const city = (profile.city || 'القاهرة').trim().slice(0, 60);

  const userPath = `users/${user.uid}`;
  try {
    await setDoc(
      doc(db, 'users', user.uid),
      {
        uid: user.uid,
        displayName,
        handle,
        ...(playerCode ? { playerCode } : {}),
        ...(email ? { email } : {}),
        whatsappNumber,
        city,
        onboardingCompleted: Boolean(profile.onboardingCompleted),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }

  const keys: string[] = [];
  const hKey = buildDirectoryLookupKey('h', handle);
  if (hKey && isValidFirebaseDocId(hKey)) keys.push(hKey);
  if (playerCode && !isPlaceholderCode(playerCode)) {
    const cKey = buildDirectoryLookupKey('c', playerCode);
    if (cKey && isValidFirebaseDocId(cKey)) keys.push(cKey);
  }

  for (const lookupKey of keys) {
    const dirPath = `playerDirectory/${lookupKey}`;
    try {
      await setDoc(doc(db, 'playerDirectory', lookupKey), {
        lookupKey,
        uid: user.uid,
        displayName,
        handle,
        playerCode: playerCode || 'ARENA-USER',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore if another account already holds this lookup key
    }
  }
}

export async function lookupDirectoryInFirestore(rawQuery: string): Promise<{
  uid: string;
  handle: string;
  displayName: string;
  playerCode: string;
} | null> {
  if (!auth.currentUser) return null;
  const clean = rawQuery.trim().replace(/^@+/, '');
  if (!clean || isPlaceholderHandle(clean) || isPlaceholderCode(clean)) return null;

  const candidates = [
    buildDirectoryLookupKey('h', clean),
    buildDirectoryLookupKey('c', clean),
  ].filter((k) => Boolean(k) && isValidFirebaseDocId(k));

  for (const key of candidates) {
    try {
      const snap = await getDoc(doc(db, 'playerDirectory', key));
      if (snap.exists()) {
        const d = snap.data() as {
          uid?: string;
          handle?: string;
          displayName?: string;
          playerCode?: string;
        };
        if (d.uid && d.handle) {
          return {
            uid: d.uid,
            handle: d.handle,
            displayName: d.displayName || d.handle,
            playerCode: d.playerCode || '',
          };
        }
      }
    } catch {
      // continue to next candidate
    }
  }
  return null;
}

export async function mirrorFriendRequestCreateToFirestore(req: FriendRequest): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || req.fromUid !== user.uid) return;
  const requestId = sanitizeId(req.id);
  if (!isValidFirebaseDocId(requestId) || !isValidFirebaseDocId(req.fromUid) || !isValidFirebaseDocId(req.toUid)) {
    return;
  }

  const reqPath = `friendRequests/${requestId}`;
  try {
    await setDoc(doc(db, 'friendRequests', requestId), {
      id: requestId,
      fromUid: req.fromUid,
      fromHandle: (req.fromHandle || '').slice(0, 50),
      fromName: (req.fromName || req.fromHandle || '').slice(0, 80),
      ...(req.fromPlayerCode ? { fromPlayerCode: req.fromPlayerCode.slice(0, 32) } : {}),
      toUid: req.toUid,
      toHandle: (req.toHandle || '').slice(0, 50),
      toName: (req.toName || req.toHandle || '').slice(0, 80),
      ...(req.toPlayerCode ? { toPlayerCode: req.toPlayerCode.slice(0, 32) } : {}),
      ...(req.role ? { role: req.role.slice(0, 40) } : {}),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, reqPath);
  }
}

export async function mirrorFriendRequestRespondToFirestore(
  reqId: string,
  status: 'accepted' | 'rejected' | 'declined'
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const requestId = sanitizeId(reqId);
  if (!isValidFirebaseDocId(requestId)) return;

  const normalizedStatus = status === 'accepted' ? 'accepted' : 'declined';
  const reqPath = `friendRequests/${requestId}`;
  try {
    await updateDoc(doc(db, 'friendRequests', requestId), {
      status: normalizedStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, reqPath);
  }
}

export async function mirrorFriendEdgeToFirestore(
  ownerUid: string,
  member: {
    uid: string;
    handle: string;
    name: string;
    playerCode?: string;
    role?: string;
    requestId?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== ownerUid) return;
  if (!isValidFirebaseDocId(ownerUid) || !isValidFirebaseDocId(member.uid) || ownerUid === member.uid) {
    return;
  }

  const edgePath = `users/${ownerUid}/friends/${member.uid}`;
  try {
    await setDoc(doc(db, 'users', ownerUid, 'friends', member.uid), {
      uid: member.uid,
      handle: (member.handle || '').slice(0, 50),
      name: (member.name || member.handle || '').slice(0, 80),
      ...(member.role ? { role: member.role.slice(0, 40) } : {}),
      ...(member.playerCode ? { playerCode: member.playerCode.slice(0, 32) } : {}),
      ...(member.requestId ? { requestId: member.requestId.slice(0, 128) } : {}),
      addedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, edgePath);
  }
}

export async function deleteFriendEdgeFromFirestore(
  ownerUid: string,
  friendUid: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== ownerUid) return;
  if (!isValidFirebaseDocId(ownerUid) || !isValidFirebaseDocId(friendUid)) return;

  const edgePath = `users/${ownerUid}/friends/${friendUid}`;
  try {
    await deleteDoc(doc(db, 'users', ownerUid, 'friends', friendUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, edgePath);
  }
}

export async function loadCloudUserBundle(uid: string): Promise<{
  friends: TeamMember[];
  friendRequests: FriendRequest[];
}> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || !isValidFirebaseDocId(uid)) {
    return { friends: [], friendRequests: [] };
  }

  const friends: TeamMember[] = [];
  const friendRequests: FriendRequest[] = [];
  const seenReqIds = new Set<string>();

  try {
    const friendsSnap = await getDocs(
      query(collection(db, 'users', uid, 'friends'), limit(100))
    );
    for (const d of friendsSnap.docs) {
      const data = d.data() as {
        uid?: string;
        handle?: string;
        name?: string;
        role?: string;
        playerCode?: string;
      };
      if (data.uid && data.handle) {
        friends.push({
          id: d.id,
          uid: data.uid,
          handle: data.handle,
          name: data.name || data.handle,
          role: data.role || 'عضو',
          verified: true,
        });
      }
    }
  } catch {
    // non-fatal
  }

  for (const field of ['fromUid', 'toUid'] as const) {
    try {
      const reqSnap = await getDocs(
        query(collection(db, 'friendRequests'), where(field, '==', uid), limit(100))
      );
      for (const d of reqSnap.docs) {
        if (seenReqIds.has(d.id)) continue;
        seenReqIds.add(d.id);
        const r = d.data() as Record<string, unknown>;
        friendRequests.push({
          id: String(r.id || d.id),
          fromUid: String(r.fromUid || ''),
          fromHandle: String(r.fromHandle || ''),
          fromName: String(r.fromName || ''),
          fromPlayerCode: typeof r.fromPlayerCode === 'string' ? r.fromPlayerCode : '',
          toUid: String(r.toUid || ''),
          toHandle: String(r.toHandle || ''),
          toName: String(r.toName || ''),
          toPlayerCode: typeof r.toPlayerCode === 'string' ? r.toPlayerCode : '',
          ...(typeof r.role === 'string' ? { role: r.role } : {}),
          status: r.status === 'accepted' ? 'accepted' : r.status === 'declined' ? 'declined' : 'pending',
          createdAt: tsToIso(r.createdAt),
        });
      }
    } catch {
      // non-fatal
    }
  }

  return { friends, friendRequests };
}

export async function syncTournamentToFirestore(tournament: Tournament): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const tid = sanitizeId(tournament.id);
  if (!isValidFirebaseDocId(tid)) return;

  const docPath = `tournaments/${tid}`;
  try {
    const existing = await getDoc(doc(db, 'tournaments', tid));
    await setDoc(doc(db, 'tournaments', tid), {
      id: tid,
      title: (tournament.title || '').slice(0, 160),
      gameSlug: tournament.gameSlug,
      ...(tournament.customGameName ? { customGameName: tournament.customGameName.slice(0, 120) } : {}),
      modeTag: tournament.modeTag,
      ...(tournament.formatLabel ? { formatLabel: tournament.formatLabel.slice(0, 120) } : {}),
      ...(tournament.venueName ? { venueName: tournament.venueName.slice(0, 160) } : {}),
      ...(tournament.prizePool ? { prizePool: tournament.prizePool.slice(0, 120) } : {}),
      ...(tournament.entryFee !== undefined ? { entryFee: tournament.entryFee ? tournament.entryFee.slice(0, 60) : null } : {}),
      ...(tournament.feePaymentNote !== undefined ? { feePaymentNote: tournament.feePaymentNote ? tournament.feePaymentNote.slice(0, 240) : null } : {}),
      maxSlots: Math.max(4, Math.min(64, Number(tournament.maxSlots) || 16)),
      registeredCount: Math.max(0, Math.min(64, Number(tournament.registeredCount) || 0)),
      registrationOpen: Boolean(tournament.registrationOpen),
      resultsEntryOpen: Boolean(tournament.resultsEntryOpen),
      ...(tournament.lastAiMatchupSummary ? { lastAiMatchupSummary: tournament.lastAiMatchupSummary.slice(0, 1000) } : {}),
      status: tournament.status,
      isFeatured: Boolean(tournament.isFeatured),
      entryType: tournament.entryType,
      rules: Array.isArray(tournament.rules) ? tournament.rules.slice(0, 40).map((r) => String(r).slice(0, 300)) : [],
      ...(tournament.winnerName ? { winnerName: tournament.winnerName.slice(0, 120) } : {}),
      rounds: Array.isArray(tournament.rounds) ? tournament.rounds.slice(0, 10) : [],
      updatedAtMs: Date.now(),
      createdAt: existing.exists() && existing.data().createdAt ? existing.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteLiveFeedItemsFromFirestore(feedIds: string[]): Promise<void> {
  if (!feedIds.length || !(await isCurrentUserFirestoreAdmin())) return;
  try {
    const batch = writeBatch(db);
    for (const id of feedIds.slice(0, 200)) {
      const cleanId = sanitizeId(id);
      if (isValidFirebaseDocId(cleanId)) {
        batch.delete(doc(db, 'liveFeed', cleanId));
      }
    }
    await batch.commit();
  } catch {
    // non-fatal
  }
}

export async function deleteAllLiveFeedFromFirestore(tournamentId?: string): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  try {
    const q = tournamentId
      ? query(collection(db, 'liveFeed'), where('tournamentId', '==', tournamentId), limit(200))
      : query(collection(db, 'liveFeed'), limit(200));
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch {
    // non-fatal
  }
}

export async function purgeDummyLiveFeedFromFirestore(tournaments: Tournament[] = []): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  try {
    const snap = await getDocs(query(collection(db, 'liveFeed'), limit(200)));
    const idsToDelete: string[] = [];
    for (const d of snap.docs) {
      const item = { id: d.id, ...(d.data() as Record<string, unknown>) } as unknown as LiveFeedItem;
      if (isDummyLiveFeedItem(item, tournaments)) {
        idsToDelete.push(d.id);
      }
    }
    if (idsToDelete.length > 0) {
      await deleteLiveFeedItemsFromFirestore(idsToDelete);
    }
  } catch {
    // non-fatal
  }
}

export async function deleteTournamentFromFirestore(tournamentId: string): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const tid = sanitizeId(tournamentId);
  if (!isValidFirebaseDocId(tid)) return;
  try {
    await deleteDoc(doc(db, 'tournaments', tid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tournaments/${tid}`);
  }
}

export async function syncGameToFirestore(game: GameInfo): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const slug = sanitizeId(game.slug);
  if (!isValidFirebaseDocId(slug)) return;
  try {
    await setDoc(doc(db, 'games', slug), {
      slug: game.slug,
      nameAr: (game.nameAr || '').slice(0, 80),
      nameEn: (game.nameEn || '').slice(0, 80),
      ...(game.modeLabel ? { modeLabel: game.modeLabel.slice(0, 120) } : {}),
      ...(game.scoringSystem ? { scoringSystem: game.scoringSystem.slice(0, 160) } : {}),
      ...(typeof game.teamSize === 'number' ? { teamSize: game.teamSize } : {}),
      ...(game.imageUrl ? { imageUrl: game.imageUrl.slice(0, 400) } : {}),
      ...(typeof game.activePlayersCount === 'number' ? { activePlayersCount: game.activePlayersCount } : {}),
      ...(game.summary ? { summary: game.summary.slice(0, 500) } : {}),
      rulesHighlights: Array.isArray(game.rulesHighlights)
        ? game.rulesHighlights.slice(0, 40).map((r) => String(r).slice(0, 300))
        : [],
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `games/${slug}`);
  }
}

export async function syncLiveFeedItemToFirestore(item: LiveFeedItem): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const id = sanitizeId(item.id);
  const tid = sanitizeId(item.tournamentId);
  if (!isValidFirebaseDocId(id) || !isValidFirebaseDocId(tid)) return;
  try {
    await setDoc(doc(db, 'liveFeed', id), {
      id,
      tournamentId: tid,
      tournamentTitle: (item.tournamentTitle || '').slice(0, 160),
      gameName: (item.gameName || '').slice(0, 100),
      roundName: (item.roundName || '').slice(0, 100),
      matchNumber: Number(item.matchNumber) || 1,
      groupName: (item.groupName || '').slice(0, 60),
      participantAName: (item.participantAName || '').slice(0, 120),
      participantBName: (item.participantBName || '').slice(0, 120),
      scoreA: Number(item.scoreA) || 0,
      scoreB: Number(item.scoreB) || 0,
      winnerName: (item.winnerName || '').slice(0, 120),
      approvedAt: (item.approvedAt || new Date().toISOString()).slice(0, 60),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `liveFeed/${id}`);
  }
}

export interface CloudRegistrationRecord {
  id: string;
  tournamentId: string;
  registeredByUid: string;
  participant: BracketParticipant;
  assignedSeatIndex?: number;
}

function sanitizeParticipantForCloud(
  participant: BracketParticipant,
  includePaymentMeta: boolean
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    participantId: participant.id.slice(0, 128),
    name: (participant.name || '').slice(0, 120),
    ...(participant.teamName ? { teamName: participant.teamName.slice(0, 120) } : {}),
    username: (participant.username || '').slice(0, 50),
    ...(participant.teammateUsername ? { teammateUsername: participant.teammateUsername.slice(0, 50) } : {}),
    ...(Array.isArray(participant.rosterMembers) ? { rosterMembers: participant.rosterMembers.slice(0, 6) } : {}),
    ...(Array.isArray(participant.checkedInHandles) ? { checkedInHandles: participant.checkedInHandles.slice(0, 6) } : {}),
    groupName: (participant.groupName || 'Group A').slice(0, 60),
    seed: Math.max(1, Math.min(128, Number(participant.seed) || 1)),
    ...(participant.gameId ? { gameId: participant.gameId.slice(0, 50) } : {}),
    isTeam: Boolean(participant.isTeam),
  };
  if (includePaymentMeta) {
    if (participant.feeStatus) base.feeStatus = participant.feeStatus;
    if (participant.paymentMethod) base.paymentMethod = participant.paymentMethod;
    if (participant.paymentRef) base.paymentRef = participant.paymentRef.slice(0, 80);
    if (participant.feeConfirmedAt) base.feeConfirmedAt = participant.feeConfirmedAt.slice(0, 60);
    if (participant.feeVerificationState) base.feeVerificationState = participant.feeVerificationState;
    if (participant.feeVerificationNote) base.feeVerificationNote = participant.feeVerificationNote.slice(0, 240);
    if (participant.feeRejectionReason) base.feeRejectionReason = participant.feeRejectionReason.slice(0, 200);
    if (participant.paymentProofSubmittedAt) base.paymentProofSubmittedAt = participant.paymentProofSubmittedAt.slice(0, 60);
  }
  return base;
}

export async function syncRegistrationToFirestore(
  tournamentId: string,
  participant: BracketParticipant,
  assignedSeatIndex?: number
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isValidFirebaseDocId(tournamentId)) return;
  const regId = sanitizeId(participant.id);
  if (!isValidFirebaseDocId(regId)) return;

  const isAdmin = await isCurrentUserFirestoreAdmin();
  const regRef = doc(db, 'tournaments', tournamentId, 'registrations', regId);
  try {
    const existing = await getDoc(regRef);
    const base = sanitizeParticipantForCloud(participant, isAdmin);
    await setDoc(regRef, {
      id: regId,
      tournamentId,
      registeredByUid: existing.exists() && typeof existing.data().registeredByUid === 'string'
        ? existing.data().registeredByUid
        : user.uid,
      ...base,
      ...(typeof assignedSeatIndex === 'number' ? { assignedSeatIndex } : {}),
      createdAt: existing.exists() && existing.data().createdAt ? existing.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tournaments/${tournamentId}/registrations/${regId}`);
  }
}

export async function syncSubmissionCreateToFirestore(submission: ResultSubmission): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const id = sanitizeId(submission.id);
  const tid = sanitizeId(submission.tournamentId);
  if (!isValidFirebaseDocId(id) || !isValidFirebaseDocId(tid)) return;
  try {
    await setDoc(doc(db, 'submissions', id), {
      id,
      tournamentId: tid,
      ...(submission.tournamentTitle ? { tournamentTitle: submission.tournamentTitle.slice(0, 160) } : {}),
      matchId: submission.matchId.slice(0, 128),
      ...(submission.matchLabel ? { matchLabel: submission.matchLabel.slice(0, 240) } : {}),
      submittedBy: (submission.submittedBy || '').slice(0, 80),
      submittedByUid: user.uid,
      claimedWinnerId: submission.claimedWinnerId.slice(0, 128),
      claimedWinnerName: submission.claimedWinnerName.slice(0, 120),
      scoreA: Number(submission.scoreA) || 0,
      scoreB: Number(submission.scoreB) || 0,
      screenshotUrl: (submission.screenshotUrl || '').slice(0, 250000),
      ...(submission.note ? { note: submission.note.slice(0, 400) } : {}),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `submissions/${id}`);
  }
}

export async function syncSubmissionStatusToFirestore(
  submissionId: string,
  status: ResultSubmission['status']
): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const id = sanitizeId(submissionId);
  if (!isValidFirebaseDocId(id)) return;
  try {
    await updateDoc(doc(db, 'submissions', id), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `submissions/${id}`);
  }
}

export async function syncAdminEmailToFirestore(email: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !(await isCurrentUserFirestoreAdmin())) return;
  const cleanEmail = email.trim().toLowerCase();
  const key = buildAdminEmailKey(cleanEmail);
  if (!isValidFirebaseDocId(key)) return;
  try {
    await setDoc(doc(db, 'adminEmails', key), {
      emailKey: key,
      email: cleanEmail,
      addedByUid: user.uid,
      ...(user.email ? { addedByEmail: user.email } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `adminEmails/${key}`);
  }
}

export async function removeAdminEmailFromFirestore(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (BOOTSTRAPPED_ADMIN_EMAILS.has(cleanEmail)) return;
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const key = buildAdminEmailKey(cleanEmail);
  if (!isValidFirebaseDocId(key)) return;
  try {
    await deleteDoc(doc(db, 'adminEmails', key));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `adminEmails/${key}`);
  }
}

export async function syncAdminHandlesToFirestore(handles: string[]): Promise<void> {
  const user = auth.currentUser;
  if (!user || !(await isCurrentUserFirestoreAdmin())) return;
  try {
    await setDoc(doc(db, 'platformConfig', 'adminHandles'), {
      id: 'adminHandles',
      handles: handles.slice(0, 50).map((h) => String(h).trim().slice(0, 120)),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platformConfig/adminHandles');
  }
}

export async function loadAllPlayerProfilesFromFirestore(): Promise<AdminPlayerSummary[]> {
  if (!(await isCurrentUserFirestoreAdmin())) return [];
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(200)));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.uid || d.id),
        displayName: String(data.displayName || ''),
        handle: String(data.handle || ''),
        playerCode: String(data.playerCode || ''),
        email: String(data.email || ''),
        whatsappNumber: String(data.whatsappNumber || ''),
        city: String(data.city || ''),
        onboardingCompleted: Boolean(data.onboardingCompleted),
        tournamentsCount: Array.isArray(data.registeredTournamentIds)
          ? data.registeredTournamentIds.length
          : 0,
      };
    });
  } catch {
    return [];
  }
}

let lastPublicPlatformLoadAt = 0;
let lastPublicPlatformResult: {
  games: GameInfo[];
  tournaments: Tournament[];
  registrationsByTournament: Record<string, CloudRegistrationRecord[]>;
  liveFeed: LiveFeedItem[];
} | null = null;
let pendingPublicPlatformLoad: Promise<{
  games: GameInfo[];
  tournaments: Tournament[];
  registrationsByTournament: Record<string, CloudRegistrationRecord[]>;
  liveFeed: LiveFeedItem[];
}> | null = null;

export async function loadPublicPlatformFromFirestore(): Promise<{
  games: GameInfo[];
  tournaments: Tournament[];
  registrationsByTournament: Record<string, CloudRegistrationRecord[]>;
  liveFeed: LiveFeedItem[];
}> {
  if (lastPublicPlatformResult && Date.now() - lastPublicPlatformLoadAt < 4000) {
    return lastPublicPlatformResult;
  }
  if (pendingPublicPlatformLoad) {
    return pendingPublicPlatformLoad;
  }

  pendingPublicPlatformLoad = (async () => {
    const games: GameInfo[] = [];
    const tournaments: Tournament[] = [];
    const registrationsByTournament: Record<string, CloudRegistrationRecord[]> = {};
    const liveFeed: LiveFeedItem[] = [];

    try {
      const gamesSnap = await getDocs(query(collection(db, 'games'), limit(20)));
      for (const d of gamesSnap.docs) {
        const g = d.data() as unknown as GameInfo;
        if ((g.slug as string) !== 'pool8') games.push(g);
      }
    } catch {
      // non-fatal
    }

    try {
      const tSnap = await getDocs(query(collection(db, 'tournaments'), limit(50)));
      for (const d of tSnap.docs) {
        tournaments.push({ id: d.id, ...(d.data() as Record<string, unknown>) } as unknown as Tournament);
      }
    } catch {
      // non-fatal
    }

    const currentUid = auth.currentUser?.uid || '';
    if (currentUid) {
      const isAdmin = await isCurrentUserFirestoreAdmin();
      for (const t of tournaments) {
        try {
          const regQ = isAdmin
            ? query(collection(db, 'tournaments', t.id, 'registrations'), limit(100))
            : query(
                collection(db, 'tournaments', t.id, 'registrations'),
                where('registeredByUid', '==', currentUid),
                limit(50)
              );
          const regSnap = await getDocs(regQ);
          registrationsByTournament[t.id] = regSnap.docs.map((rd) => {
            const r = rd.data() as Record<string, unknown>;
            return {
              id: String(r.id || rd.id),
              tournamentId: t.id,
              registeredByUid: String(r.registeredByUid || ''),
              assignedSeatIndex: typeof r.assignedSeatIndex === 'number' ? r.assignedSeatIndex : undefined,
              participant: {
                id: String(r.participantId || rd.id),
                name: String(r.name || ''),
                ...(typeof r.teamName === 'string' ? { teamName: r.teamName } : {}),
                username: String(r.username || ''),
                ...(typeof r.teammateUsername === 'string' ? { teammateUsername: r.teammateUsername } : {}),
                ...(Array.isArray(r.rosterMembers) ? { rosterMembers: r.rosterMembers } : {}),
                ...(Array.isArray(r.checkedInHandles) ? { checkedInHandles: r.checkedInHandles } : {}),
                groupName: String(r.groupName || 'Group A'),
                seed: Number(r.seed) || 1,
                isTeam: Boolean(r.isTeam),
                ...(typeof r.feeStatus === 'string' ? { feeStatus: r.feeStatus as FeeStatus } : {}),
                ...(typeof r.paymentMethod === 'string' ? { paymentMethod: r.paymentMethod as PaymentMethod } : {}),
                ...(typeof r.paymentRef === 'string' ? { paymentRef: r.paymentRef } : {}),
                ...(typeof r.feeVerificationState === 'string' ? { feeVerificationState: r.feeVerificationState as FeeVerificationState } : {}),
                ...(typeof r.feeVerificationNote === 'string' ? { feeVerificationNote: r.feeVerificationNote } : {}),
              } as BracketParticipant,
            };
          });
        } catch {
          // non-fatal
        }
      }
    }

    try {
      const feedSnap = await getDocs(query(collection(db, 'liveFeed'), limit(50)));
      const rawFeed = feedSnap.docs.map(
        (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as unknown as LiveFeedItem
      );
      liveFeed.push(...filterOutDummyLiveFeed(rawFeed, tournaments));
    } catch {
      // non-fatal
    }

    const result = { games, tournaments, registrationsByTournament, liveFeed };
    lastPublicPlatformResult = result;
    lastPublicPlatformLoadAt = Date.now();
    return result;
  })();

  try {
    return await pendingPublicPlatformLoad;
  } finally {
    pendingPublicPlatformLoad = null;
  }
}

export interface CloudPaymentProofRecord {
  id: string;
  tournamentId: string;
  participantId: string;
  submittedByUid: string;
  paymentMethod?: PaymentMethod;
  paymentRef?: string;
  receiptImageUrl?: string;
  verificationState: FeeVerificationState;
  verificationNote?: string;
}

export async function loadAdminCloudExtras(): Promise<{
  adminHandles: string[];
  submissions: ResultSubmission[];
  paymentProofs: CloudPaymentProofRecord[];
}> {
  if (!(await isCurrentUserFirestoreAdmin())) {
    return { adminHandles: [], submissions: [], paymentProofs: [] };
  }

  let adminHandles: string[] = [];
  const submissions: ResultSubmission[] = [];
  const paymentProofs: CloudPaymentProofRecord[] = [];

  try {
    const cfgSnap = await getDoc(doc(db, 'platformConfig', 'adminHandles'));
    if (cfgSnap.exists()) {
      const data = cfgSnap.data() as { handles?: unknown };
      if (Array.isArray(data.handles)) {
        adminHandles = data.handles.map((h) => String(h)).filter(Boolean);
      }
    }
  } catch {
    // non-fatal
  }

  try {
    const subSnap = await getDocs(query(collection(db, 'submissions'), limit(100)));
    for (const d of subSnap.docs) {
      submissions.push({ id: d.id, ...(d.data() as Record<string, unknown>) } as unknown as ResultSubmission);
    }
  } catch {
    // non-fatal
  }

  try {
    const proofSnap = await getDocs(query(collection(db, 'paymentProofs'), limit(100)));
    for (const d of proofSnap.docs) {
      const p = d.data() as Record<string, unknown>;
      paymentProofs.push({
        id: String(p.id || d.id),
        tournamentId: String(p.tournamentId || ''),
        participantId: String(p.participantId || ''),
        submittedByUid: String(p.submittedByUid || ''),
        ...(typeof p.paymentMethod === 'string' ? { paymentMethod: p.paymentMethod as PaymentMethod } : {}),
        ...(typeof p.paymentRef === 'string' ? { paymentRef: p.paymentRef } : {}),
        ...(typeof p.receiptImageUrl === 'string' ? { receiptImageUrl: p.receiptImageUrl } : {}),
        verificationState: (p.verificationState as FeeVerificationState) || 'under_review',
        ...(typeof p.verificationNote === 'string' ? { verificationNote: p.verificationNote } : {}),
      });
    }
  } catch {
    // non-fatal
  }

  return { adminHandles, submissions, paymentProofs };
}

export async function syncAdminSnapshotToFirestore(state: PlatformState): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  for (const g of state.games || []) {
    await syncGameToFirestore(g).catch(() => {});
  }
  for (const t of state.tournaments || []) {
    await syncTournamentToFirestore(t).catch(() => {});
  }
  if (Array.isArray(state.adminHandles)) {
    await syncAdminHandlesToFirestore(state.adminHandles).catch(() => {});
  }
}

export async function syncRegistrationCheckInToFirestore(
  tournamentId: string,
  participant: BracketParticipant
): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const regId = sanitizeId(participant.id);
  if (!isValidFirebaseDocId(tournamentId) || !isValidFirebaseDocId(regId)) return;
  try {
    await updateDoc(doc(db, 'tournaments', tournamentId, 'registrations', regId), {
      checkedInHandles: Array.isArray(participant.checkedInHandles)
        ? participant.checkedInHandles.slice(0, 6)
        : [],
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tournaments/${tournamentId}/registrations/${regId}`);
  }
}

export async function syncRegistrationFeeToFirestore(
  tournamentId: string,
  participantOrId: BracketParticipant | string,
  updates?: {
    feeStatus?: FeeStatus;
    feeVerificationState?: FeeVerificationState;
    paymentMethod?: PaymentMethod;
    paymentRef?: string;
    feeNote?: string;
  }
): Promise<void> {
  if (!(await isCurrentUserFirestoreAdmin())) return;
  const regId = sanitizeId(typeof participantOrId === 'string' ? participantOrId : participantOrId.id);
  if (!isValidFirebaseDocId(tournamentId) || !isValidFirebaseDocId(regId)) return;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof participantOrId === 'object') {
    if (participantOrId.feeStatus) payload.feeStatus = participantOrId.feeStatus;
    if (participantOrId.feeVerificationState) payload.feeVerificationState = participantOrId.feeVerificationState;
    if (participantOrId.paymentMethod) payload.paymentMethod = participantOrId.paymentMethod;
    if (participantOrId.paymentRef) payload.paymentRef = participantOrId.paymentRef.slice(0, 80);
    if (participantOrId.feeVerificationNote) payload.feeVerificationNote = participantOrId.feeVerificationNote.slice(0, 240);
    if (participantOrId.feeRejectionReason) payload.feeRejectionReason = participantOrId.feeRejectionReason.slice(0, 200);
    if (participantOrId.feeConfirmedAt) payload.feeConfirmedAt = participantOrId.feeConfirmedAt.slice(0, 60);
  } else if (updates) {
    if (updates.feeStatus) payload.feeStatus = updates.feeStatus;
    if (updates.feeVerificationState) payload.feeVerificationState = updates.feeVerificationState;
    if (updates.paymentMethod) payload.paymentMethod = updates.paymentMethod;
    if (updates.paymentRef) payload.paymentRef = updates.paymentRef.slice(0, 80);
    if (updates.feeNote) payload.feeVerificationNote = updates.feeNote.slice(0, 240);
  }
  try {
    await updateDoc(doc(db, 'tournaments', tournamentId, 'registrations', regId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tournaments/${tournamentId}/registrations/${regId}`);
  }
}

export async function syncChatMessageCreateToFirestore(msg: FriendChatMessage): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const id = sanitizeId(msg.id);
  if (!isValidFirebaseDocId(id)) return;
  try {
    await setDoc(doc(db, 'chatMessages', id), {
      id,
      ...(msg.clientMsgId ? { clientMsgId: msg.clientMsgId.slice(0, 128) } : {}),
      channelId: (msg.channelId || 'team-group').slice(0, 260),
      senderUid: user.uid,
      senderHandle: (msg.senderHandle || '').slice(0, 50),
      senderName: (msg.senderName || msg.senderHandle || '').slice(0, 80),
      recipientUid: (msg.recipientUid || 'team-group').slice(0, 128),
      recipientHandle: (msg.recipientHandle || '').slice(0, 50),
      text: (msg.text || '').slice(0, 1000),
      readBy: Array.isArray(msg.readBy) ? msg.readBy.slice(0, 50) : [user.uid],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chatMessages/${id}`);
  }
}

export async function markChatMessagesReadInFirestore(
  messagesOrIds: FriendChatMessage[] | string[],
  readerUid?: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !messagesOrIds.length) return;
  const uid = readerUid || user.uid;
  try {
    const batch = writeBatch(db);
    for (const item of messagesOrIds.slice(0, 50)) {
      const id = sanitizeId(typeof item === 'string' ? item : item.id);
      if (!isValidFirebaseDocId(id)) continue;
      const existingRead = typeof item === 'object' && Array.isArray(item.readBy) ? item.readBy : [];
      if (existingRead.includes(uid)) continue;
      batch.update(doc(db, 'chatMessages', id), {
        readBy: [...existingRead, uid].slice(0, 50),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // non-fatal
  }
}

export function subscribeToPublicPlatform(handlers: {
  onGames?: (games: GameInfo[]) => void;
  onTournaments?: (tournaments: Tournament[]) => void;
  onLiveFeed?: (liveFeed: LiveFeedItem[]) => void;
}): () => void {
  const unsubs: (() => void)[] = [];

  if (handlers.onGames) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'games'), limit(20)),
        (snap) => {
          const games: GameInfo[] = [];
          for (const d of snap.docs) {
            const g = d.data() as unknown as GameInfo;
            if ((g.slug as string) !== 'pool8') games.push(g);
          }
          handlers.onGames?.(games);
        },
        () => {}
      )
    );
  }

  if (handlers.onTournaments) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'tournaments'), limit(50)),
        (snap) => {
          const list = snap.docs.map(
            (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as unknown as Tournament
          );
          handlers.onTournaments?.(list);
        },
        () => {}
      )
    );
  }

  if (handlers.onLiveFeed) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'liveFeed'), limit(50)),
        (snap) => {
          const list = snap.docs.map(
            (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as unknown as LiveFeedItem
          );
          handlers.onLiveFeed?.(filterOutDummyLiveFeed(list));
        },
        () => {}
      )
    );
  }

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

export function subscribeToUserRealtime(
  uid: string,
  handlers: {
    onFriends?: (friends: TeamMember[]) => void;
    onFriendRequests?: (requests: FriendRequest[]) => void;
    onChatMessages?: (messages: FriendChatMessage[]) => void;
  }
): () => void {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || !isValidFirebaseDocId(uid)) {
    return () => {};
  }

  const unsubs: (() => void)[] = [];

  if (handlers.onFriends) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users', uid, 'friends'), limit(100)),
        (snap) => {
          const list: TeamMember[] = [];
          for (const d of snap.docs) {
            const data = d.data() as {
              uid?: string;
              handle?: string;
              name?: string;
              role?: string;
              playerCode?: string;
            };
            if (data.uid && data.handle) {
              list.push({
                id: d.id,
                uid: data.uid,
                handle: data.handle,
                name: data.name || data.handle,
                role: data.role || 'عضو',
                verified: true,
              });
            }
          }
          handlers.onFriends?.(list);
        },
        () => {}
      )
    );
  }

  if (handlers.onChatMessages) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'chatMessages'), where('channelId', '==', 'team-group'), limit(50)),
        (snap) => {
          const msgs = snap.docs.map((d) => {
            const m = d.data() as Record<string, unknown>;
            return {
              id: String(m.id || d.id),
              ...(typeof m.clientMsgId === 'string' ? { clientMsgId: m.clientMsgId } : {}),
              channelId: String(m.channelId || 'team-group'),
              senderUid: String(m.senderUid || ''),
              senderHandle: String(m.senderHandle || ''),
              senderName: String(m.senderName || ''),
              recipientUid: String(m.recipientUid || ''),
              recipientHandle: String(m.recipientHandle || ''),
              text: String(m.text || ''),
              readBy: Array.isArray(m.readBy) ? (m.readBy as string[]) : [],
              createdAt: tsToIso(m.createdAt),
            } as FriendChatMessage;
          });
          handlers.onChatMessages?.(msgs);
        },
        () => {}
      )
    );
  }

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

export async function syncPaymentProofToFirestore(
  tournamentIdOrProof:
    | string
    | {
        tournamentId: string;
        participantId: string;
        paymentMethod?: PaymentMethod;
        paymentRef?: string;
        receiptImageUrl?: string;
        verificationState?: FeeVerificationState;
        verificationNote?: string;
      },
  participant?: BracketParticipant
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const isObj = typeof tournamentIdOrProof === 'object';
  const tournamentId = sanitizeId(isObj ? tournamentIdOrProof.tournamentId : tournamentIdOrProof);
  const participantId = sanitizeId(isObj ? tournamentIdOrProof.participantId : participant?.id || '');
  if (!isValidFirebaseDocId(tournamentId) || !isValidFirebaseDocId(participantId)) return;

  const proofId = sanitizeId(`${tournamentId}_${participantId}`);
  const isAdmin = await isCurrentUserFirestoreAdmin();
  const stateVal: FeeVerificationState = isObj
    ? tournamentIdOrProof.verificationState || 'under_review'
    : participant?.feeVerificationState || 'under_review';
  const safeState: FeeVerificationState = isAdmin ? stateVal : 'under_review';

  try {
    const ref = doc(db, 'paymentProofs', proofId);
    const existing = await getDoc(ref);
    await setDoc(ref, {
      id: proofId,
      tournamentId,
      participantId,
      submittedByUid: existing.exists() && typeof existing.data().submittedByUid === 'string'
        ? existing.data().submittedByUid
        : user.uid,
      ...((isObj ? tournamentIdOrProof.paymentMethod : participant?.paymentMethod)
        ? { paymentMethod: isObj ? tournamentIdOrProof.paymentMethod : participant?.paymentMethod }
        : {}),
      ...((isObj ? tournamentIdOrProof.paymentRef : participant?.paymentRef)
        ? { paymentRef: String(isObj ? tournamentIdOrProof.paymentRef : participant?.paymentRef).slice(0, 80) }
        : {}),
      ...((isObj ? tournamentIdOrProof.receiptImageUrl : participant?.paymentProofUrl)
        ? { receiptImageUrl: String(isObj ? tournamentIdOrProof.receiptImageUrl : participant?.paymentProofUrl).slice(0, 250000) }
        : {}),
      verificationState: safeState,
      ...((isObj ? tournamentIdOrProof.verificationNote : participant?.feeVerificationNote)
        ? { verificationNote: String(isObj ? tournamentIdOrProof.verificationNote : participant?.feeVerificationNote).slice(0, 240) }
        : {}),
      createdAt: existing.exists() && existing.data().createdAt ? existing.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `paymentProofs/${proofId}`);
  }
}

export async function syncOwnerRegistrationProofMetaToFirestore(
  tournamentId: string,
  participantId: string,
  meta: {
    paymentMethod?: PaymentMethod;
    paymentRef?: string;
    verificationNote?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const regId = sanitizeId(participantId);
  if (!isValidFirebaseDocId(tournamentId) || !isValidFirebaseDocId(regId)) return;
  try {
    await updateDoc(doc(db, 'tournaments', tournamentId, 'registrations', regId), {
      ...(meta.paymentMethod ? { paymentMethod: meta.paymentMethod } : {}),
      ...(meta.paymentRef ? { paymentRef: meta.paymentRef.slice(0, 80) } : {}),
      ...(meta.verificationNote ? { feeVerificationNote: meta.verificationNote.slice(0, 240) } : {}),
      feeVerificationState: 'under_review',
      paymentProofSubmittedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tournaments/${tournamentId}/registrations/${regId}`);
  }
}

export interface MaintenanceCloudState {
  maintenanceMode: boolean;
  updatedAtMs: number;
  maintenanceEndsAtMs: number;
  maintenanceDurationMs: number;
  maintenanceShowPacman: boolean;
}

export async function syncMaintenanceModeToFirestore(
  maintenanceMode: boolean,
  updatedAtMs: number,
  maintenanceEndsAtMs = 0,
  maintenanceDurationMs = 0,
  maintenanceShowPacman = true
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !(await isCurrentUserFirestoreAdmin())) return;
  try {
    await setDoc(doc(db, 'siteSettings', 'maintenance'), {
      id: 'maintenance',
      maintenanceMode: Boolean(maintenanceMode),
      maintenanceEndsAtMs: Math.max(0, Number(maintenanceEndsAtMs) || 0),
      maintenanceDurationMs: Math.max(0, Number(maintenanceDurationMs) || 0),
      maintenanceShowPacman: Boolean(maintenanceShowPacman),
      updatedAtMs: Math.max(0, Number(updatedAtMs) || Date.now()),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'siteSettings/maintenance');
  }
}

export async function loadMaintenanceModeFromFirestore(): Promise<MaintenanceCloudState | null> {
  try {
    const snap = await getDoc(doc(db, 'siteSettings', 'maintenance'));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    return {
      maintenanceMode: Boolean(d.maintenanceMode),
      updatedAtMs: Number(d.updatedAtMs) || 0,
      maintenanceEndsAtMs: Math.max(0, Number(d.maintenanceEndsAtMs) || 0),
      maintenanceDurationMs: Math.max(0, Number(d.maintenanceDurationMs) || 0),
      maintenanceShowPacman: d.maintenanceShowPacman !== false,
    };
  } catch {
    return null;
  }
}

export function subscribeMaintenanceModeInFirestore(
  onUpdate: (data: MaintenanceCloudState) => void
): () => void {
  try {
    return onSnapshot(
      doc(db, 'siteSettings', 'maintenance'),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Record<string, unknown>;
        onUpdate({
          maintenanceMode: Boolean(d.maintenanceMode),
          updatedAtMs: Number(d.updatedAtMs) || 0,
          maintenanceEndsAtMs: Math.max(0, Number(d.maintenanceEndsAtMs) || 0),
          maintenanceDurationMs: Math.max(0, Number(d.maintenanceDurationMs) || 0),
          maintenanceShowPacman: d.maintenanceShowPacman !== false,
        });
      },
      () => {}
    );
  } catch {
    return () => {};
  }
}
