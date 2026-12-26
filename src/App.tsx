import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  ArrowUp,
  Check,
  Gamepad2,
  Home,
  MessageCircle,
  QrCode,
  Shield,
  Swords,
  Trophy,
  Unlock,
  User as UserIcon,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import {
  auth,
  clearGmailAccessToken,
  connectGmailSender,
  consumeGoogleRedirectResult,
  db,
  getGmailAccessToken,
  getGmailSenderEmail,
  signInWithGoogleSmart,
} from './firebase.ts';
import { sendEmailViaGmailApi, type EmailDispatchTarget } from './utils/gmailSender.ts';
import { authFetch, getFreshIdToken } from './utils/apiAuth.ts';
import { AdminDashboardView, type AdminSectionTab } from './components/AdminDashboardView.tsx';
import { ArenaIntroSplash } from './components/ArenaIntroSplash.tsx';
import { AuthButton, type CachedAuthUserHint } from './components/AuthButton.tsx';
import type { ChatContact } from './components/FriendsChatPanel.tsx';
import { FawaterakReturnView } from './components/FawaterakReturnView.tsx';
import { GamesHubView } from './components/GamesHubView.tsx';
import { HomeView } from './components/HomeView.tsx';
import { InvoiceCheckoutView } from './components/InvoiceCheckoutView.tsx';
import { MaintenanceScreen } from './components/MaintenanceScreen.tsx';
import { MessagesModeModal } from './components/MessagesModeModal.tsx';
import {
  RegisterModal,
  UsernamePromptModal,
  VerifyPaymentModal,
} from './components/Modals.tsx';
import { PendingDuesBlockerModal } from './components/PendingDuesBlockerModal.tsx';
import { ProfileTeamView } from './components/ProfileTeamView.tsx';
import { QrCodeModal } from './components/QrCodeModal.tsx';
import type { Sha7nawyConfirmedPayload } from './components/Sha7nawyCheckoutButton.tsx';
import { TournamentBracketView } from './components/TournamentBracketView.tsx';
import { syncTournamentScheduledStatuses } from './data/seed.ts';
import { useLanguage } from './i18n/LanguageContext.tsx';
import { translateGroupName } from './i18n/helpers.ts';
import {
  deleteAllLiveFeedFromFirestore,
  deleteFriendEdgeFromFirestore,
  deleteLiveFeedItemsFromFirestore,
  deleteTournamentFromFirestore,
  isCurrentUserFirestoreAdmin,
  loadAdminCloudExtras,
  loadAllPlayerProfilesFromFirestore,
  loadCloudUserBundle,
  loadMaintenanceModeFromFirestore,
  loadPublicPlatformFromFirestore,
  lookupDirectoryInFirestore,
  markChatMessagesReadInFirestore,
  type MaintenanceCloudState,
  mirrorFriendEdgeToFirestore,
  mirrorFriendRequestCreateToFirestore,
  mirrorFriendRequestRespondToFirestore,
  purgeDummyLiveFeedFromFirestore,
  removeAdminEmailFromFirestore,
  subscribeMaintenanceModeInFirestore,
  subscribeToPublicPlatform,
  subscribeToUserRealtime,
  syncAdminEmailToFirestore,
  syncAdminHandlesToFirestore,
  syncAdminSnapshotToFirestore,
  syncChatMessageCreateToFirestore,
  syncGameToFirestore,
  syncLiveFeedItemToFirestore,
  syncMaintenanceModeToFirestore,
  syncPaymentProofToFirestore,
  syncProfileAndDirectoryToFirestore,
  syncRegistrationCheckInToFirestore,
  syncRegistrationFeeToFirestore,
  syncRegistrationToFirestore,
  syncTournamentToFirestore,
} from './utils/firestoreSync.ts';
import { filterOutDummyLiveFeed } from './utils/dummyFeed.ts';
import { extractScannedIdentifier } from './utils/checkin.ts';
import { buildPlayerStatusMessages } from './utils/playerMessages.ts';
import {
  hasTripleName,
  isValidEmailAddress,
  isValidWhatsappNumber,
  normalizeEmail,
  sanitizeWhatsappInput,
} from './utils/validation.ts';
import type {
  ActiveView,
  AdminPlayerSummary,
  BracketMatch,
  BracketParticipant,
  DiscountCodeRecord,
  FeeStatus,
  FriendChatMessage,
  FriendRequest,
  GameSlug,
  MatchFormatTag,
  PaymentCoverageMode,
  PaymentMethod,
  PlatformState,
  PlayerProfile,
  TeamRosterMember,
  Tournament,
} from './types.ts';

function getOrCreateClientId(): string {
  if (typeof window === 'undefined') return 'player-main';
  try {
    const existing = window.localStorage.getItem('arena_client_id');
    if (existing) return existing;
    const generated = `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem('arena_client_id', generated);
    return generated;
  } catch {
    return 'player-main';
  }
}

function parseInvoiceRouteFromPathname(
  pathname: string
): { invoiceId: string; invoiceRef: string } | null {
  const match = String(pathname || '').match(
    /^\/invoice\/([A-Za-z0-9]{6,24})\/([A-Za-z0-9]{10,32})\/?$/
  );
  if (!match) return null;
  return { invoiceId: match[1], invoiceRef: match[2] };
}

interface FawaterakReturnRoute {
  outcome: 'success' | 'fail' | 'pending' | 'cancelled';
  provider?: 'sha7nawy' | 'fawaterak';
  bookingId?: string;
  transactionId?: string;
  gatewayStatusHint?: string;
  invoiceId?: string;
  intentKey?: string;
}

function parseFawaterakReturnFromLocation(
  pathname: string,
  search: string
): FawaterakReturnRoute | null {
  const sp = new URLSearchParams(search || '');
  const bookingId =
    sp.get('booking')?.trim() ||
    sp.get('bookingId')?.trim() ||
    sp.get('order_id')?.trim() ||
    sp.get('orderId')?.trim() ||
    undefined;
  const transactionId =
    sp.get('transaction_id')?.trim() ||
    sp.get('transactionId')?.trim() ||
    sp.get('tx_id')?.trim() ||
    undefined;
  const invoiceId = sp.get('invoice_id')?.trim() || sp.get('invoiceId')?.trim() || undefined;
  const intentKey = sp.get('intent_key')?.trim() || sp.get('intentKey')?.trim() || undefined;
  const rawProvider = sp.get('provider')?.trim().toLowerCase();
  const rawStatus = sp.get('status')?.trim().toLowerCase();
  const provider: 'sha7nawy' | 'fawaterak' | undefined =
    rawProvider === 'sha7nawy' || bookingId?.startsWith('shn_') || (transactionId && !invoiceId && !intentKey)
      ? 'sha7nawy'
      : rawProvider === 'fawaterak'
      ? 'fawaterak'
      : undefined;

  if (/^\/payment\/return\/?$/i.test(pathname) || /^\/payment\/success\/?$/i.test(pathname)) {
    const outcome =
      rawStatus === 'cancelled' || rawStatus === 'canceled'
        ? 'cancelled'
        : rawStatus === 'failed' || rawStatus === 'error'
        ? 'fail'
        : sp.get('pending') === '1' || rawStatus === 'pending'
        ? 'pending'
        : 'success';
    return {
      outcome,
      provider,
      bookingId,
      transactionId,
      gatewayStatusHint: rawStatus || undefined,
      invoiceId,
      intentKey,
    };
  }
  if (/^\/payment\/fail\/?$/i.test(pathname)) {
    const outcome = rawStatus === 'cancelled' || rawStatus === 'canceled' ? 'cancelled' : 'fail';
    return {
      outcome,
      provider,
      bookingId,
      transactionId,
      gatewayStatusHint: rawStatus || undefined,
      invoiceId,
      intentKey,
    };
  }

  const fwOutcome = sp.get('fawaterak')?.trim().toLowerCase();
  if (fwOutcome === 'success' || fwOutcome === 'fail' || fwOutcome === 'pending') {
    return {
      outcome: fwOutcome,
      provider: 'fawaterak',
      bookingId,
      invoiceId,
      intentKey,
    };
  }

  const shnOutcome = sp.get('sha7nawy')?.trim().toLowerCase();
  if (
    shnOutcome === 'success' ||
    shnOutcome === 'fail' ||
    shnOutcome === 'pending' ||
    shnOutcome === 'cancelled'
  ) {
    return {
      outcome: shnOutcome,
      provider: 'sha7nawy',
      bookingId,
      transactionId,
      gatewayStatusHint: rawStatus || shnOutcome,
    };
  }
  return null;
}

export default function App() {
  const { lang, isAr } = useLanguage();
  const prefersReduced = useReducedMotion();
  const [state, setState] = useState<PlatformState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cachedAuthHint, setCachedAuthHint] = useState<CachedAuthUserHint | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem('arena_last_signed_user');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CachedAuthUserHint;
      return parsed && parsed.uid ? parsed : null;
    } catch {
      return null;
    }
  });
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [authReady, setAuthReady] = useState(() => Boolean(auth.currentUser));
  const [adminLockedManually, setAdminLockedManually] = useState(false);
  const [cloudAdminVerified, setCloudAdminVerified] = useState(false);
  const [gmailConnectedEmail, setGmailConnectedEmail] = useState<string | null>(() =>
    getGmailSenderEmail()
  );
  const [showUsernamePrompt, setShowUsernamePrompt] = useState(false);
  const [checkingAuthProfile, setCheckingAuthProfile] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [messagesModalOpen, setMessagesModalOpen] = useState(false);
  const [messagesModalTab, setMessagesModalTab] = useState<'chat' | 'alerts'>('alerts');
  const [statusClockNowMs, setStatusClockNowMs] = useState(() => Date.now());
  const [readStatusIds, setReadStatusIds] = useState<Set<string>>(() => new Set());
  const toastedStatusIdsRef = useRef<Set<string>>(new Set());
  const initialStatusLoadedRef = useRef<boolean>(false);
  const [pendingQrFriendQuery, setPendingQrFriendQuery] = useState('');
  const [adminPlayers, setAdminPlayers] = useState<AdminPlayerSummary[]>([]);
  const [loadingAdminPlayers, setLoadingAdminPlayers] = useState(false);
  const [cloudMaintenance, setCloudMaintenance] = useState<MaintenanceCloudState | null>(null);
  const [maintClockNowMs, setMaintClockNowMs] = useState(() => Date.now());
  const wasBlockedByMaintenanceRef = useRef(false);

  const savedUserProfileRef = useRef<PlayerProfile | null>(null);
  const activeHandleRef = useRef<string>('');
  const hasHydratedCloudRef = useRef(false);
  useEffect(() => {
    activeHandleRef.current =
      savedUserProfileRef.current?.handle || state?.profile.handle || '';
  }, [state?.profile.handle]);

  const [activeInvoiceRoute, setActiveInvoiceRoute] = useState<{
    invoiceId: string;
    invoiceRef: string;
  } | null>(() =>
    typeof window !== 'undefined'
      ? parseInvoiceRouteFromPathname(window.location.pathname)
      : null
  );
  const [activeFawaterakReturn, setActiveFawaterakReturn] =
    useState<FawaterakReturnRoute | null>(() =>
      typeof window !== 'undefined'
        ? parseFawaterakReturnFromLocation(window.location.pathname, window.location.search)
        : null
    );
  const [activeView, setActiveView] = useState<ActiveView>('home');
  const [introFinished, setIntroFinished] = useState(false);
  const [adminSection, setAdminSection] = useState<AdminSectionTab>('booking');
  const [selectedGame, setSelectedGame] = useState<GameSlug>('fc27');
  const [selectedTournamentId, setSelectedTournamentId] = useState<string>('t-arena-pro');

  const [registerModalTournament, setRegisterModalTournament] = useState<Tournament | null>(null);
  const [verifyPaymentTarget, setVerifyPaymentTarget] = useState<{
    tournament: Tournament;
    participant: BracketParticipant;
  } | null>(null);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(
    null
  );
  const [chatContacts, setChatContacts] = useState<ChatContact[]>([]);
  const [selectedChatTarget, setSelectedChatTarget] = useState<string>('team-group');
  const [chatVisibleInView, setChatVisibleInView] = useState<boolean>(false);
  const [topChatBanner, setTopChatBanner] = useState<FriendChatMessage | null>(null);
  const [topFriendRequestBanner, setTopFriendRequestBanner] = useState<FriendRequest | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const chatSectionRef = useRef<HTMLElement | null>(null);
  const activeViewRef = useRef<ActiveView>(activeView);
  const selectedChatTargetRef = useRef<string>(selectedChatTarget);
  const chatVisibleRef = useRef<boolean>(chatVisibleInView);
  const messagesModalOpenRef = useRef<boolean>(messagesModalOpen);
  const seenIncomingMsgIdsRef = useRef<Set<string>>(new Set());
  const seenIncomingReqIdsRef = useRef<Set<string>>(new Set());
  const initialChatLoadedRef = useRef<boolean>(false);
  const topBannerTimerRef = useRef<number | null>(null);
  const topFriendBannerTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);
  useEffect(() => {
    selectedChatTargetRef.current = selectedChatTarget;
  }, [selectedChatTarget]);
  useEffect(() => {
    chatVisibleRef.current = chatVisibleInView;
  }, [chatVisibleInView]);
  useEffect(() => {
    messagesModalOpenRef.current = messagesModalOpen;
  }, [messagesModalOpen]);

  useEffect(() => {
    const onPopState = () => {
      setActiveInvoiceRoute(parseInvoiceRouteFromPathname(window.location.pathname));
      setActiveFawaterakReturn(
        parseFawaterakReturnFromLocation(window.location.pathname, window.location.search)
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openInvoicePage = (invoiceId: string, invoiceRef: string) => {
    const targetPath = `/invoice/${invoiceId}/${invoiceRef}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setActiveInvoiceRoute({ invoiceId, invoiceRef });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeInvoicePage = (tournamentId?: string) => {
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    setActiveInvoiceRoute(null);
    if (tournamentId) {
      setSelectedTournamentId(tournamentId);
      setActiveView('tournaments');
    }
    fetchState(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeFawaterakReturnPage = (tournamentId?: string) => {
    if (window.location.pathname !== '/' || window.location.search) {
      window.history.pushState({}, '', '/');
    }
    setActiveFawaterakReturn(null);
    if (tournamentId) {
      setSelectedTournamentId(tournamentId);
      setActiveView('tournaments');
    }
    fetchState(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  };

  const isPlaceholderHandleStr = (val?: string) => {
    const k = String(val || '').trim().replace(/^@+/, '').toLowerCase();
    return !k || k === 'player_guest' || k === 'player';
  };

  const isProfileComplete = (p: {
    displayName?: string;
    handle?: string;
    whatsappNumber?: string;
    phoneOrDiscord?: string;
    email?: string;
  }) => {
    const phone = sanitizeWhatsappInput(p.whatsappNumber || p.phoneOrDiscord || '');
    return (
      hasTripleName(p.displayName) &&
      Boolean(p.handle && !isPlaceholderHandleStr(p.handle)) &&
      isValidWhatsappNumber(phone) &&
      isValidEmailAddress(p.email)
    );
  };

  const getAdminAuthHeaders = (): Record<string, string> => {
    return {};
  };

  const getViewerHeaders = (): Record<string, string> => {
    return {};
  };

  const mergeWithSavedProfile = (
    data: PlatformState,
    prev?: PlatformState | null
  ): PlatformState => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      const cached = savedUserProfileRef.current;
      if (
        cached &&
        cached.onboardingCompleted &&
        !data.profile.onboardingCompleted
      ) {
        return {
          ...data,
          isViewerAdmin: false,
          profile: {
            ...data.profile,
            id: getEffectiveUid(),
            displayName: cached.displayName || data.profile.displayName,
            handle: cached.handle || data.profile.handle,
            email: cached.email || data.profile.email,
            whatsappNumber: cached.whatsappNumber || data.profile.whatsappNumber,
            phoneOrDiscord: cached.whatsappNumber || cached.phoneOrDiscord || data.profile.phoneOrDiscord,
            onboardingCompleted: isProfileComplete(cached),
          },
        };
      }
      return { ...data, isViewerAdmin: false };
    }

    const existing =
      savedUserProfileRef.current?.id === currentUser.uid
        ? savedUserProfileRef.current
        : prev?.profile.id === currentUser.uid
        ? prev.profile
        : data.profile.id === currentUser.uid
        ? data.profile
        : null;

    const googleDisplayName =
      currentUser.displayName || currentUser.email?.split('@')[0] || 'Google Player';
    const googleHandle =
      currentUser.email?.split('@')[0] || `user_${currentUser.uid.slice(0, 6)}`;

    const preservedWhatsapp =
      existing?.whatsappNumber ||
      existing?.phoneOrDiscord ||
      data.profile.whatsappNumber ||
      data.profile.phoneOrDiscord ||
      '';

    const keepAdminFlag = Boolean(
      currentUser.emailVerified && (data.isViewerAdmin ?? prev?.isViewerAdmin)
    );

    return {
      ...data,
      isViewerAdmin: keepAdminFlag,
      adminHandles:
        data.adminHandles && data.adminHandles.length > 0
          ? data.adminHandles
          : prev?.adminHandles || [],
      profile: {
        ...data.profile,
        id: currentUser.uid,
        displayName: existing?.displayName || googleDisplayName,
        handle: existing?.handle || googleHandle,
        email: existing?.email || currentUser.email || undefined,
        whatsappNumber: preservedWhatsapp,
        phoneOrDiscord: preservedWhatsapp,
        city: existing?.city || data.profile.city,
        onboardingCompleted: existing?.onboardingCompleted ?? data.profile.onboardingCompleted,
        photoURL: currentUser.photoURL || existing?.photoURL || undefined,
        isGoogleSignedIn: true,
      },
    };
  };

  const getEffectiveUid = () => auth.currentUser?.uid || getOrCreateClientId();
  const getEffectiveHandle = () =>
    activeHandleRef.current || savedUserProfileRef.current?.handle || '';
  const getEffectiveEmail = () =>
    (auth.currentUser?.email || savedUserProfileRef.current?.email || '').trim();

  const buildViewerQuery = () => '';

  const triggerFriendRequestBannerIfNew = (req: FriendRequest) => {
    const myUid = getEffectiveUid();
    if (!req || !req.id || req.status !== 'pending' || req.toUid !== myUid) return;
    if (seenIncomingReqIdsRef.current.has(req.id)) return;
    seenIncomingReqIdsRef.current.add(req.id);
    setTopFriendRequestBanner(req);
    if (topFriendBannerTimerRef.current) {
      window.clearTimeout(topFriendBannerTimerRef.current);
    }
    topFriendBannerTimerRef.current = window.setTimeout(() => {
      setTopFriendRequestBanner((prev) => (prev?.id === req.id ? null : prev));
    }, 15000);
  };

  const handleSendFriendRequest = async (
    targetQuery: string,
    role?: string
  ): Promise<boolean> => {
    try {
      const uid = getEffectiveUid();
      const fromHandle = getEffectiveHandle();
      const fromName = state?.profile.displayName || fromHandle;

      if (auth.currentUser) {
        try {
          const cloudMatch = await lookupDirectoryInFirestore(
            extractScannedIdentifier(targetQuery)
          );
          if (cloudMatch) {
            await authFetch('/api/sync/hydrate-player', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(cloudMatch),
            }).catch(() => {});
          }
        } catch {
          // Non-fatal
        }
      }

      const res = await authFetch('/api/friends/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getViewerHeaders() },
        body: JSON.stringify({
          fromUid: uid,
          fromHandle,
          fromName,
          targetQuery,
          role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر إرسال طلب الصداقة.' : 'Unable to send friend request.'),
          'error'
        );
        return false;
      }

      if (data.state) {
        setState((prev) => mergeWithSavedProfile(data.state, prev));
      }

      const reqObj = data.request as FriendRequest | undefined;
      if (data.autoAccepted && reqObj) {
        mirrorFriendRequestRespondToFirestore(reqObj.id, 'accepted').catch(() => {});
        mirrorFriendEdgeToFirestore(uid, {
          uid: reqObj.fromUid === uid ? reqObj.toUid : reqObj.fromUid,
          handle: reqObj.fromUid === uid ? reqObj.toHandle : reqObj.fromHandle,
          name: reqObj.fromUid === uid ? reqObj.toName : reqObj.fromName,
          playerCode: reqObj.fromUid === uid ? reqObj.toPlayerCode : reqObj.fromPlayerCode,
          role: reqObj.role,
          requestId: reqObj.id,
        }).catch(() => {});
        showToast(
          isAr
            ? 'قبلتما الصداقة تلقائياً وأصبحتم أصدقاء الآن!'
            : 'You are now mutual friends!'
        );
      } else if (reqObj) {
        mirrorFriendRequestCreateToFirestore(reqObj).catch(() => {});
        showToast(
          isAr
            ? `تم إرسال طلب صداقة إلى @${reqObj.toHandle} وبانتظار موافقته.`
            : `Friend request sent to @${reqObj.toHandle}.`
        );
      }
      fetchChatMessages(true);
      return true;
    } catch {
      showToast(isAr ? 'تعذر إرسال طلب الصداقة.' : 'Unable to send friend request.', 'error');
      return false;
    }
  };

  const handleRespondFriendRequest = async (
    requestId: string,
    action: 'accept' | 'decline'
  ): Promise<boolean> => {
    try {
      const uid = getEffectiveUid();
      const res = await authFetch('/api/friends/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getViewerHeaders() },
        body: JSON.stringify({ viewerUid: uid, requestId, action }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر الرد على طلب الصداقة.' : 'Unable to respond to request.'),
          'error'
        );
        return false;
      }
      setTopFriendRequestBanner((prev) => (prev?.id === requestId ? null : prev));
      if (data.state) {
        setState((prev) => mergeWithSavedProfile(data.state, prev));
      }

      const reqObj = data.request as FriendRequest | undefined;
      if (reqObj) {
        mirrorFriendRequestRespondToFirestore(
          reqObj.id,
          action === 'accept' ? 'accepted' : 'declined'
        ).catch(() => {});
        if (action === 'accept') {
          const isSender = reqObj.fromUid === uid;
          mirrorFriendEdgeToFirestore(uid, {
            uid: isSender ? reqObj.toUid : reqObj.fromUid,
            handle: isSender ? reqObj.toHandle : reqObj.fromHandle,
            name: isSender ? reqObj.toName : reqObj.fromName,
            playerCode: isSender ? reqObj.toPlayerCode : reqObj.fromPlayerCode,
            role: reqObj.role,
            requestId: reqObj.id,
          }).catch(() => {});
        }
      }

      fetchChatMessages(true);
      showToast(
        action === 'accept'
          ? isAr
            ? 'تمت الموافقة على طلب الصداقة وأصبحتم أصدقاء الآن!'
            : 'Friend request accepted!'
          : isAr
          ? 'تم رفض/إلغاء طلب الصداقة.'
          : 'Friend request declined.'
      );
      return true;
    } catch {
      showToast(isAr ? 'تعذر الرد على طلب الصداقة.' : 'Unable to respond to request.', 'error');
      return false;
    }
  };

  const fetchState = async (silent = false) => {
    try {
      if (!silent) setLoadError(null);
      const res = await authFetch('/api/state');
      if (!res.ok) throw new Error('تعذر تحميل بيانات المنصة.');
      const data: PlatformState = await res.json();

      const myUid = getEffectiveUid();
      if (Array.isArray(data.friendRequests)) {
        for (const r of data.friendRequests) {
          if (r.toUid === myUid && r.status === 'pending') {
            triggerFriendRequestBannerIfNew(r);
          }
        }
      }

      setState((prev) => mergeWithSavedProfile(data, prev));
      if (data.tournaments[0] && !data.tournaments.some((t) => t.id === selectedTournamentId)) {
        setSelectedTournamentId(data.tournaments[0].id);
      }
      if (data.games[0] && !data.games.some((g) => g.slug === selectedGame)) {
        setSelectedGame(data.games[0].slug);
      }
      if (!silent) setLoading(false);

      if (!hasHydratedCloudRef.current) {
        hasHydratedCloudRef.current = true;
        Promise.all([
          loadPublicPlatformFromFirestore(),
          loadMaintenanceModeFromFirestore(),
        ])
          .then(async ([cloudPublic, cloudMaint]) => {
            if (cloudMaint) {
              setCloudMaintenance(cloudMaint);
            }
            if (!data.isViewerAdmin) return;
            const hasCloudContent =
              cloudPublic.games.length > 0 ||
              cloudPublic.tournaments.length > 0 ||
              cloudPublic.liveFeed.length > 0 ||
              Object.keys(cloudPublic.registrationsByTournament).length > 0 ||
              Boolean(cloudMaint);
            if (!hasCloudContent) return;
            const hydrateRes = await authFetch('/api/sync/hydrate-platform', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                games: cloudPublic.games,
                tournaments: cloudPublic.tournaments,
                registrationsByTournament: cloudPublic.registrationsByTournament,
                liveFeed: cloudPublic.liveFeed,
                ...(cloudMaint
                  ? {
                      maintenanceMode: cloudMaint.maintenanceMode,
                      maintenanceUpdatedAtMs: cloudMaint.updatedAtMs,
                      maintenanceEndsAtMs: cloudMaint.maintenanceEndsAtMs,
                      maintenanceDurationMs: cloudMaint.maintenanceDurationMs,
                      maintenanceShowPacman: cloudMaint.maintenanceShowPacman,
                    }
                  : {}),
              }),
            });
            if (hydrateRes.ok) {
              const hData = await hydrateRes.json();
              if (hData.state) {
                setState((prev) => mergeWithSavedProfile(hData.state, prev));
              }
            }
          })
          .catch(() => {});
      }
    } catch (err) {
      if (!silent) {
        setLoadError(
          err instanceof Error
            ? err.message
            : isAr
            ? 'تعذر تحميل بيانات المنصة.'
            : 'Unable to load platform data.'
        );
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const getChannelIdForTarget = (target: string, myUid: string) =>
    target === 'team-group' ? 'team-group' : [myUid, target].sort().join('::');

  const triggerTopChatAlertIfOutside = (msg: FriendChatMessage) => {
    const myUid = getEffectiveUid();
    if (!msg || !msg.id || msg.senderUid === myUid) return;
    if (seenIncomingMsgIdsRef.current.has(msg.id)) return;
    seenIncomingMsgIdsRef.current.add(msg.id);

    const activeChannelId = getChannelIdForTarget(selectedChatTargetRef.current, myUid);
    const isInsideThisChat =
      ((activeViewRef.current === 'profile' && chatVisibleRef.current) ||
        messagesModalOpenRef.current) &&
      activeChannelId === msg.channelId &&
      !document.hidden;

    if (!isInsideThisChat) {
      setTopChatBanner(msg);
      if (topBannerTimerRef.current) {
        window.clearTimeout(topBannerTimerRef.current);
      }
      topBannerTimerRef.current = window.setTimeout(() => {
        setTopChatBanner((prev) => (prev?.id === msg.id ? null : prev));
      }, 7500);
    }
  };

  const fetchChatMessages = async (silent = true) => {
    try {
      const uid = getEffectiveUid();
      const res = await authFetch('/api/chat/messages');
      if (!res.ok) return;
      const data = (await res.json()) as {
        messages?: FriendChatMessage[];
        contacts?: ChatContact[];
      };
      if (Array.isArray(data.contacts)) {
        setChatContacts(data.contacts);
      }
      if (!Array.isArray(data.messages)) return;
      const msgs = data.messages;
      if (!initialChatLoadedRef.current) {
        for (const m of msgs) seenIncomingMsgIdsRef.current.add(m.id);
        initialChatLoadedRef.current = true;
      } else {
        for (const m of msgs) {
          if (m.senderUid !== uid && !(m.readBy || []).includes(uid)) {
            triggerTopChatAlertIfOutside(m);
          } else {
            seenIncomingMsgIdsRef.current.add(m.id);
          }
        }
      }
      setState((prev) => (prev ? { ...prev, friendMessages: msgs } : prev));
    } catch {
      if (!silent) {
        showToast(isAr ? 'تعذر تحديث المحادثة.' : 'Unable to refresh chat.', 'error');
      }
    }
  };

  const handleMarkChatRead = async (channelId: string) => {
    const viewerUid = getEffectiveUid();
    if (!viewerUid || viewerUid === 'player-main' || !channelId) return;
    const unreadInChannel = (state?.friendMessages || []).filter(
      (m) =>
        m.channelId === channelId &&
        m.senderUid !== viewerUid &&
        !(m.readBy || []).includes(viewerUid)
    );
    setState((prev) => {
      if (!prev || !prev.friendMessages) return prev;
      return {
        ...prev,
        friendMessages: prev.friendMessages.map((m) =>
          m.channelId === channelId && m.senderUid !== viewerUid && !(m.readBy || []).includes(viewerUid)
            ? { ...m, readBy: [...(m.readBy || []), viewerUid] }
            : m
        ),
      };
    });
    try {
      await authFetch('/api/chat/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerUid, channelId }),
      });
    } catch {
      // ignore
    }
    if (firebaseUser?.emailVerified && unreadInChannel.length > 0) {
      markChatMessagesReadInFirestore(unreadInChannel, viewerUid).catch(() => {});
    }
  };

  const handleSendChatMessage = async (
    target: string,
    text: string,
    targetHandle?: string
  ): Promise<boolean> => {
    const cleanText = text.trim();
    if (!cleanText) return false;
    try {
      const senderUid = getEffectiveUid();
      const senderHandle = getEffectiveHandle();
      const clientMsgId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const res = await authFetch('/api/chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderUid,
          senderHandle,
          recipientUid: target,
          recipientHandle: targetHandle || target,
          text: cleanText,
          clientMsgId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر إرسال الرسالة.' : 'Unable to send message.'), 'error');
        return false;
      }
      if (data.message) {
        const msg = data.message as FriendChatMessage;
        seenIncomingMsgIdsRef.current.add(msg.id);
        setState((prev) => {
          if (!prev) return prev;
          const prevMsgs = prev.friendMessages || [];
          if (prevMsgs.some((m) => m.id === msg.id)) return prev;
          return { ...prev, friendMessages: [...prevMsgs, msg].slice(-150) };
        });
        if (firebaseUser?.emailVerified) {
          syncChatMessageCreateToFirestore(msg).catch(() => {});
        }
      }
      return true;
    } catch {
      showToast(isAr ? 'تعذر إرسال الرسالة.' : 'Unable to send message.', 'error');
      return false;
    }
  };

  const handleOpenChatFromBanner = (msg: FriendChatMessage) => {
    const nextTarget = msg.channelId === 'team-group' ? 'team-group' : msg.senderUid;
    setSelectedChatTarget(nextTarget);
    setTopChatBanner(null);
    handleMarkChatRead(msg.channelId);
    setMessagesModalTab('chat');
    setMessagesModalOpen(true);
  };

  useEffect(() => {
    fetchState(false);
    fetchChatMessages(true);
    try {
      const sp = new URLSearchParams(window.location.search);
      const qrFriend = sp.get('addFriend')?.trim();
      if (qrFriend && !activeFawaterakReturn) {
        setPendingQrFriendQuery(qrFriend);
        setActiveView('profile');
        window.history.replaceState({}, '', window.location.pathname);
        showToast(
          isAr
            ? `تم مسح QR للاعب (${qrFriend}) — أرسل له طلب صداقة من هنا!`
            : `Scanned QR for (${qrFriend}) — send a friend request below!`
        );
      }
    } catch {
      // ignore
    }

    const timer = window.setInterval(() => {
      fetchState(true);
    }, 15000);

    const scheduleTicker = window.setInterval(() => {
      const nowMs = Date.now();
      setState((prev) => {
        if (!prev) return prev;
        let anyChanged = false;
        const nextTournaments = prev.tournaments.map((t) => {
          const res = syncTournamentScheduledStatuses(t, nowMs);
          if (res.changed) {
            anyChanged = true;
            return res.tournament;
          }
          return t;
        });
        return anyChanged ? { ...prev, tournaments: nextTournaments } : prev;
      });
    }, 15000);

    const handlePageHide = () => {
      const h = getEffectiveHandle();
      if (!h || !navigator.sendBeacon) return;
      const blob = new Blob([JSON.stringify({ handle: h })], { type: 'application/json' });
      navigator.sendBeacon('/api/activity/offline', blob);
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(scheduleTicker);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  // Live WebSocket for Instant Chat & Friend Requests
  const effectiveUidForWs = firebaseUser?.uid || state?.profile.id || '';
  const effectiveHandleForWs = state?.profile.handle || '';
  useEffect(() => {
    if (!effectiveUidForWs) return;
    let closedByCleanup = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const connectWs = () => {
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${proto}//${window.location.host}/ws/chat`;
        const sock = new WebSocket(wsUrl);
        wsRef.current = sock;

        sock.onopen = () => {
          void getFreshIdToken(false).then((token) => {
            if (token && sock.readyState === WebSocket.OPEN) {
              sock.send(JSON.stringify({ type: 'auth', token }));
            } else {
              fetchChatMessages(true);
            }
          });
          pingTimer = window.setInterval(() => {
            if (sock.readyState === WebSocket.OPEN) {
              sock.send(JSON.stringify({ type: 'ping' }));
            }
          }, 25000);
        };

        sock.onerror = () => {
          // Non-fatal: mobile networks or restricted WebViews may close WS cleanly via onclose
        };

        sock.onmessage = (evt) => {
          try {
            const payload = JSON.parse(evt.data as string) as {
              type?: string;
              message?: FriendChatMessage;
              request?: FriendRequest;
              viewerUid?: string;
              channelId?: string;
            };
            if (payload.type === 'auth:ok') {
              fetchChatMessages(true);
              return;
            }
            if (payload.type === 'chat:message' && payload.message) {
              const msg = payload.message;
              setState((prev) => {
                if (!prev) return prev;
                const prevMsgs = prev.friendMessages || [];
                if (prevMsgs.some((m) => m.id === msg.id)) return prev;
                return { ...prev, friendMessages: [...prevMsgs, msg].slice(-150) };
              });
              triggerTopChatAlertIfOutside(msg);
            } else if (payload.type === 'chat:read' && payload.viewerUid && payload.channelId) {
              const rUid = payload.viewerUid;
              const rChannel = payload.channelId;
              setState((prev) => {
                if (!prev || !prev.friendMessages) return prev;
                return {
                  ...prev,
                  friendMessages: prev.friendMessages.map((m) =>
                    m.channelId === rChannel && !(m.readBy || []).includes(rUid)
                      ? { ...m, readBy: [...(m.readBy || []), rUid] }
                      : m
                  ),
                };
              });
            } else if (payload.type === 'friend:request' && payload.request) {
              const reqObj = payload.request;
              setState((prev) => {
                if (!prev) return prev;
                const existing = prev.friendRequests || [];
                const idx = existing.findIndex((r) => r.id === reqObj.id);
                const nextReqs =
                  idx === -1
                    ? [reqObj, ...existing]
                    : existing.map((r) => (r.id === reqObj.id ? reqObj : r));
                return { ...prev, friendRequests: nextReqs };
              });
              triggerFriendRequestBannerIfNew(reqObj);
            } else if (payload.type === 'friend:updated') {
              if (payload.request) {
                const reqObj = payload.request;
                setTopFriendRequestBanner((prev) => (prev?.id === reqObj.id ? null : prev));
              }
              fetchState(true);
              fetchChatMessages(true);
            } else if (payload.type === 'friend:removed') {
              fetchState(true);
              fetchChatMessages(true);
            } else if (
              payload.type === 'fawaterak_booking_confirmed' ||
              payload.type === 'sha7nawy_booking_confirmed' ||
              payload.type === 'friend_due_created' ||
              payload.type === 'friend_due_settled'
            ) {
              fetchState(true);
            } else if (payload.type === 'maintenance:updated') {
              const p = payload as {
                maintenanceMode?: boolean;
                maintenanceEndsAtMs?: number;
                maintenanceDurationMs?: number;
                maintenanceShowPacman?: boolean;
                updatedAtMs?: number;
              };
              const nextEnabled = Boolean(p.maintenanceMode);
              const nextEndsAt = nextEnabled ? Math.max(0, Number(p.maintenanceEndsAtMs) || 0) : 0;
              const nextDur = nextEnabled ? Math.max(0, Number(p.maintenanceDurationMs) || 0) : 0;
              const nextShowPacman = p.maintenanceShowPacman !== false;
              const nextTs = Number(p.updatedAtMs) || Date.now();
              setState((prev) =>
                prev
                  ? {
                      ...prev,
                      maintenanceMode: nextEnabled,
                      maintenanceUpdatedAtMs: nextTs,
                      maintenanceEndsAtMs: nextEndsAt,
                      maintenanceDurationMs: nextDur,
                      maintenanceShowPacman: nextShowPacman,
                    }
                  : prev
              );
            }
          } catch {
            // ignore
          }
        };

        sock.onclose = () => {
          if (pingTimer) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          if (!closedByCleanup) {
            reconnectTimer = window.setTimeout(connectWs, 4000);
          }
        };
      } catch {
        // Fallback safely if WebSocket constructor is blocked in a mobile WebView
      }
    };

    connectWs();
    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      try {
        if (wsRef.current) {
          wsRef.current.close();
          wsRef.current = null;
        }
      } catch {
        wsRef.current = null;
      }
    };
  }, [effectiveUidForWs, effectiveHandleForWs]);

  // Real-time Firestore public platform listener (Games, Tournaments, LiveFeed)
  useEffect(() => {
    const unsubscribe = subscribeToPublicPlatform({
      onGames: (games) => {
        setState((prev) => (prev ? { ...prev, games } : prev));
      },
      onTournaments: (tournaments) => {
        setState((prev) => {
          if (!prev) return prev;
          const prevMap = new Map<string, BracketParticipant>();
          for (const pt of prev.tournaments || []) {
            for (const r of pt.rounds || []) {
              for (const m of r.matches || []) {
                if (m.participantA) prevMap.set(m.participantA.id, m.participantA);
                if (m.participantB) prevMap.set(m.participantB.id, m.participantB);
              }
            }
          }
          const mergedTournaments = tournaments.map((t) => ({
            ...t,
            rounds: (t.rounds || []).map((r) => ({
              ...r,
              matches: (r.matches || []).map((m) => ({
                ...m,
                participantA: m.participantA
                  ? {
                      ...m.participantA,
                      ...(prevMap.get(m.participantA.id)?.paymentProofUrl &&
                      !m.participantA.paymentProofUrl
                        ? { paymentProofUrl: prevMap.get(m.participantA.id)!.paymentProofUrl }
                        : {}),
                      ...(prevMap.get(m.participantA.id)?.invoiceId && !m.participantA.invoiceId
                        ? {
                            invoiceId: prevMap.get(m.participantA.id)!.invoiceId,
                            invoiceRef: prevMap.get(m.participantA.id)!.invoiceRef,
                            invoiceCreatedAt: prevMap.get(m.participantA.id)!.invoiceCreatedAt,
                            invoiceExpiresAt: prevMap.get(m.participantA.id)!.invoiceExpiresAt,
                          }
                        : {}),
                    }
                  : null,
                participantB: m.participantB
                  ? {
                      ...m.participantB,
                      ...(prevMap.get(m.participantB.id)?.paymentProofUrl &&
                      !m.participantB.paymentProofUrl
                        ? { paymentProofUrl: prevMap.get(m.participantB.id)!.paymentProofUrl }
                        : {}),
                      ...(prevMap.get(m.participantB.id)?.invoiceId && !m.participantB.invoiceId
                        ? {
                            invoiceId: prevMap.get(m.participantB.id)!.invoiceId,
                            invoiceRef: prevMap.get(m.participantB.id)!.invoiceRef,
                            invoiceCreatedAt: prevMap.get(m.participantB.id)!.invoiceCreatedAt,
                            invoiceExpiresAt: prevMap.get(m.participantB.id)!.invoiceExpiresAt,
                          }
                        : {}),
                    }
                  : null,
              })),
            })),
          }));
          return { ...prev, tournaments: mergedTournaments };
        });
      },
      onLiveFeed: (liveFeed) => {
        setState((prev) =>
          prev
            ? { ...prev, liveFeed: filterOutDummyLiveFeed(liveFeed, prev.tournaments || []) }
            : prev
        );
      },
    });
    const unsubscribeMaint = subscribeMaintenanceModeInFirestore((m) => {
      setCloudMaintenance(m);
    });
    return () => {
      unsubscribe();
      unsubscribeMaint();
    };
  }, []);

  // Real-time Firestore private user listener (Friends, Friend Requests & Instant Chat)
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) return;
    const uid = firebaseUser.uid;
    const unsubscribe = subscribeToUserRealtime(uid, {
      onFriends: (friends) => {
        setState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            friendsByUid: { ...(prev.friendsByUid || {}), [uid]: friends },
            team: { ...prev.team, members: friends },
          };
        });
      },
      onFriendRequests: (friendRequests) => {
        for (const r of friendRequests) {
          if (r.toUid === uid && r.status === 'pending') {
            triggerFriendRequestBannerIfNew(r);
          } else if (r.status !== 'pending') {
            setTopFriendRequestBanner((prev) => (prev?.id === r.id ? null : prev));
          }
        }
        setState((prev) => {
          if (!prev) return prev;
          const reqMap = new Map<string, FriendRequest>();
          for (const r of prev.friendRequests || []) reqMap.set(r.id, r);
          for (const r of friendRequests) reqMap.set(r.id, r);
          return { ...prev, friendRequests: Array.from(reqMap.values()) };
        });
      },
      onChatMessages: (messages) => {
        if (!initialChatLoadedRef.current) {
          for (const m of messages) seenIncomingMsgIdsRef.current.add(m.id);
          initialChatLoadedRef.current = true;
        } else {
          for (const m of messages) {
            if (m.senderUid !== uid && !(m.readBy || []).includes(uid)) {
              triggerTopChatAlertIfOutside(m);
            } else {
              seenIncomingMsgIdsRef.current.add(m.id);
            }
          }
        }
        setState((prev) => {
          if (!prev) return prev;
          const msgMap = new Map<string, FriendChatMessage>();
          for (const m of prev.friendMessages || []) msgMap.set(m.id, m);
          for (const m of messages) msgMap.set(m.id, m);
          return {
            ...prev,
            friendMessages: Array.from(msgMap.values())
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
              .slice(-150),
          };
        });
      },
    });
    return () => unsubscribe();
  }, [firebaseUser?.uid, firebaseUser?.emailVerified]);

  // Reactive safety guard: any signed-in user missing triple name or WhatsApp must complete onboarding
  useEffect(() => {
    if (!authReady || !firebaseUser || checkingAuthProfile || !state) return;
    const phone = sanitizeWhatsappInput(
      state.profile.whatsappNumber || state.profile.phoneOrDiscord || ''
    );
    const hasNameAndPhone =
      state.profile.onboardingCompleted !== false &&
      hasTripleName(state.profile.displayName) &&
      isValidWhatsappNumber(phone) &&
      !isPlaceholderHandleStr(state.profile.handle);
    if (!hasNameAndPhone) {
      setShowUsernamePrompt(true);
    }
  }, [
    authReady,
    firebaseUser,
    checkingAuthProfile,
    state?.profile.onboardingCompleted,
    state?.profile.displayName,
    state?.profile.whatsappNumber,
    state?.profile.phoneOrDiscord,
    state?.profile.handle,
  ]);

  // Listen for Firebase Sign-In (including mobile redirect results) and enforce first-time-only onboarding
  useEffect(() => {
    void consumeGoogleRedirectResult();

    const readCachedUserProfile = (uid: string) => {
      try {
        const localDone = window.localStorage.getItem(`arena_onboarding_done_${uid}`) === '1';
        const rawCached = window.localStorage.getItem(`arena_user_profile_${uid}`);
        const parsed = rawCached
          ? (JSON.parse(rawCached) as {
              displayName?: string;
              handle?: string;
              whatsappNumber?: string;
              email?: string;
              city?: string;
              onboardingCompleted?: boolean;
            })
          : null;
        return { localDone, parsed };
      } catch {
        return { localDone: false, parsed: null };
      }
    };

    const writeCachedAuthHint = (hint: CachedAuthUserHint | null) => {
      setCachedAuthHint(hint);
      try {
        if (hint) {
          window.localStorage.setItem('arena_last_signed_user', JSON.stringify(hint));
        } else {
          window.localStorage.removeItem('arena_last_signed_user');
        }
      } catch {
        // ignore
      }
    };

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        writeCachedAuthHint(null);
        setCloudAdminVerified(false);
        setGmailConnectedEmail(null);
        setCheckingAuthProfile(false);
        let dismissedGuest = false;
        try {
          dismissedGuest = window.sessionStorage.getItem('arena_guest_prompt_dismissed') === '1';
        } catch {
          dismissedGuest = false;
        }
        setShowUsernamePrompt(!dismissedGuest);
        return;
      }

      try {
        window.sessionStorage.removeItem('arena_guest_prompt_dismissed');
      } catch {
        // ignore
      }

      const googleDisplayName = user.displayName || user.email?.split('@')[0] || '';
      const localDoneKey = `arena_onboarding_done_${user.uid}`;
      const localProfileKey = `arena_user_profile_${user.uid}`;
      const { localDone, parsed: localCachedProfile } = readCachedUserProfile(user.uid);

      const optimisticDisplayName =
        localDone && localCachedProfile?.displayName
          ? localCachedProfile.displayName
          : '';
      const optimisticHandle =
        localDone &&
        localCachedProfile?.handle &&
        !isPlaceholderHandleStr(localCachedProfile.handle)
          ? localCachedProfile.handle
          : '';
      const optimisticWhatsapp = localDone
        ? sanitizeWhatsappInput(localCachedProfile?.whatsappNumber || '')
        : '';
      const optimisticEmail = localCachedProfile?.email || user.email || '';

      // Immediately announce who is signed in to Header/AuthButton & UI state (0ms delay)
      writeCachedAuthHint({
        uid: user.uid,
        displayName: optimisticDisplayName || googleDisplayName,
        email: optimisticEmail,
        photoURL: user.photoURL || undefined,
      });

      setState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          profile: {
            ...prev.profile,
            id: user.uid,
            displayName: optimisticDisplayName || 'لاعب ضيف',
            handle: optimisticHandle || 'Player_Guest',
            email: optimisticEmail || prev.profile.email,
            whatsappNumber: optimisticWhatsapp,
            phoneOrDiscord: optimisticWhatsapp,
            photoURL: user.photoURL || prev.profile.photoURL,
            isGoogleSignedIn: true,
            onboardingCompleted: Boolean(localDone),
          },
        };
      });

      if (user.emailVerified) {
        isCurrentUserFirestoreAdmin()
          .then((isAdm) => {
            setCloudAdminVerified(isAdm);
            if (isAdm) {
              setAdminLockedManually(false);
              setIntroFinished(true);
              purgeDummyLiveFeedFromFirestore(state?.tournaments || []).catch(() => {});
            }
          })
          .catch(() => {
            setCloudAdminVerified(false);
          });
      } else {
        setCloudAdminVerified(false);
      }

      const cachedAlreadyComplete = Boolean(
        localDone &&
          localCachedProfile &&
          isProfileComplete({
            displayName: localCachedProfile.displayName,
            handle: localCachedProfile.handle,
            whatsappNumber: localCachedProfile.whatsappNumber,
            email: localCachedProfile.email || user.email || '',
          })
      );

      if (cachedAlreadyComplete) {
        setShowUsernamePrompt(false);
        setCheckingAuthProfile(false);
      } else {
        setCheckingAuthProfile(true);
      }

      let srvProfileResult: { profile?: PlayerProfile | null } | null = null;
      let cloudSnapResult: Awaited<ReturnType<typeof getDoc>> | null = null;

      try {
        // Race server profile & Firestore profile with tight independent timeouts so neither stalls login recognition
        const serverCheckPromise = Promise.race([
          authFetch(`/api/profile/${encodeURIComponent(user.uid)}`)
            .then((r) => (r.ok ? (r.json() as Promise<{ profile?: PlayerProfile | null }>) : null))
            .catch(() => null),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1200)),
        ]);

        const firestoreCheckPromise = user.emailVerified
          ? Promise.race([
              getDoc(doc(db, 'users', user.uid)).catch((err) => {
                console.warn('Firestore user profile check warning:', err);
                return null;
              }),
              new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
            ])
          : Promise.resolve(null);

        // If local server responds quickly with a complete profile, don't block on cold Firestore
        srvProfileResult = await serverCheckPromise;
        const srvProfile = srvProfileResult?.profile || null;
        const srvComplete = Boolean(
          srvProfile &&
            isProfileComplete({
              displayName: srvProfile.displayName,
              handle: srvProfile.handle,
              whatsappNumber: srvProfile.whatsappNumber || srvProfile.phoneOrDiscord,
              email: srvProfile.email || user.email || '',
            }) &&
            (srvProfile.onboardingCompleted === true ||
              (hasTripleName(srvProfile.displayName) &&
                isValidWhatsappNumber(srvProfile.whatsappNumber || srvProfile.phoneOrDiscord)))
        );

        if (srvComplete) {
          // Immediately unblock UI while Firestore syncs in background
          cloudSnapResult = null;
        } else {
          cloudSnapResult = await firestoreCheckPromise;
        }
      } finally {
        setCheckingAuthProfile(false);
      }

      const sp = srvProfileResult?.profile || null;
      const d =
        cloudSnapResult && cloudSnapResult.exists()
          ? (cloudSnapResult.data() as {
              displayName?: string;
              handle?: string;
              whatsappNumber?: string;
              email?: string;
              city?: string;
              onboardingCompleted?: boolean;
            })
          : null;

      const hasStoredCompletion = Boolean(
        sp?.onboardingCompleted === true ||
          d?.onboardingCompleted === true ||
          localDone ||
          (d && hasTripleName(d.displayName) && isValidWhatsappNumber(d.whatsappNumber)) ||
          (sp &&
            hasTripleName(sp.displayName) &&
            isValidWhatsappNumber(sp.whatsappNumber || sp.phoneOrDiscord))
      );

      const resolvedDisplayName = hasStoredCompletion
        ? [d?.displayName, sp?.displayName, localCachedProfile?.displayName].find((name) =>
            hasTripleName(name)
          ) ||
          d?.displayName ||
          sp?.displayName ||
          localCachedProfile?.displayName ||
          ''
        : '';

      const resolvedHandle = hasStoredCompletion
        ? [d?.handle, sp?.handle, localCachedProfile?.handle].find(
            (h) => h && !isPlaceholderHandleStr(h)
          ) || ''
        : '';

      const resolvedWhatsapp = hasStoredCompletion
        ? [d?.whatsappNumber, sp?.whatsappNumber, sp?.phoneOrDiscord, localCachedProfile?.whatsappNumber]
            .map((w) => sanitizeWhatsappInput(w))
            .find((w) => isValidWhatsappNumber(w)) ||
          sanitizeWhatsappInput(
            d?.whatsappNumber ||
              sp?.whatsappNumber ||
              sp?.phoneOrDiscord ||
              localCachedProfile?.whatsappNumber ||
              ''
          )
        : '';

      const resolvedEmail =
        user.email || d?.email || sp?.email || localCachedProfile?.email || '';
      const resolvedCity = d?.city || sp?.city || localCachedProfile?.city || 'القاهرة';

      writeCachedAuthHint({
        uid: user.uid,
        displayName: resolvedDisplayName || googleDisplayName,
        email: resolvedEmail,
        photoURL: user.photoURL || undefined,
      });

      const hasRequiredFields = isProfileComplete({
        displayName: resolvedDisplayName,
        handle: resolvedHandle,
        whatsappNumber: resolvedWhatsapp,
        email: resolvedEmail,
      });

      const isCompleted = hasRequiredFields && hasStoredCompletion;

      if (isCompleted) {
        try {
          window.localStorage.setItem(localDoneKey, '1');
          window.localStorage.setItem('arena_onboarding_done', '1');
          window.localStorage.setItem(
            localProfileKey,
            JSON.stringify({
              displayName: resolvedDisplayName,
              handle: resolvedHandle,
              whatsappNumber: resolvedWhatsapp,
              email: resolvedEmail,
              city: resolvedCity,
              onboardingCompleted: true,
            })
          );
        } catch {
          // ignore
        }
        setShowUsernamePrompt(false);
      } else {
        // Brand-new or incomplete profile: leave all fields blank except Gmail
        setShowUsernamePrompt(true);
      }

      try {
        const res = await authFetch('/api/profile', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            displayName: isCompleted ? resolvedDisplayName : 'لاعب ضيف',
            handle: isCompleted ? resolvedHandle : 'Player_Guest',
            whatsappNumber: isCompleted ? resolvedWhatsapp : '',
            phoneOrDiscord: isCompleted ? resolvedWhatsapp : '',
            photoURL: user.photoURL || undefined,
            isGoogleSignedIn: true,
            onboardingCompleted: isCompleted,
            city: resolvedCity,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.state) {
            setAdminLockedManually(false);
            savedUserProfileRef.current = data.state.profile;
            setState(data.state);
            fetchChatMessages(true);

            if (user.emailVerified) {
              syncProfileAndDirectoryToFirestore(data.state.profile).catch(() => {});

              loadCloudUserBundle(user.uid)
                .then(async (cloudBundle) => {
                  const serverReqs: FriendRequest[] = data.state.friendRequests || [];
                  for (const sr of serverReqs) {
                    if (sr.fromUid === user.uid) {
                      mirrorFriendRequestCreateToFirestore(sr).catch(() => {});
                    }
                  }
                  if (cloudBundle.friends.length > 0 || cloudBundle.friendRequests.length > 0) {
                    const hydrateRes = await authFetch('/api/sync/hydrate', {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                      },
                      body: JSON.stringify({
                        friends: cloudBundle.friends,
                        friendRequests: cloudBundle.friendRequests,
                      }),
                    });
                    if (hydrateRes.ok) {
                      const hData = await hydrateRes.json();
                      if (hData.state) {
                        setState((prev) => mergeWithSavedProfile(hData.state, prev));
                        fetchChatMessages(true);
                      }
                    }
                  }
                })
                .catch(() => {});

              if (data.state.isViewerAdmin) {
                Promise.all([loadPublicPlatformFromFirestore(), loadAdminCloudExtras()])
                  .then(async ([cloudPublic, cloudExtras]) => {
                    let latestForAdmin: PlatformState = data.state;
                    const hasPlatformData =
                      cloudPublic.games.length > 0 ||
                      cloudPublic.tournaments.length > 0 ||
                      cloudPublic.liveFeed.length > 0 ||
                      Object.keys(cloudPublic.registrationsByTournament).length > 0 ||
                      cloudExtras.adminHandles.length > 0 ||
                      cloudExtras.submissions.length > 0 ||
                      cloudExtras.paymentProofs.length > 0;

                    if (hasPlatformData) {
                      const hydratePlatRes = await authFetch('/api/sync/hydrate-platform', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                          adminHandles: cloudExtras.adminHandles,
                          games: cloudPublic.games,
                          tournaments: cloudPublic.tournaments,
                          registrationsByTournament: cloudPublic.registrationsByTournament,
                          liveFeed: cloudPublic.liveFeed,
                          submissions: cloudExtras.submissions,
                          paymentProofs: cloudExtras.paymentProofs,
                        }),
                      });
                      if (hydratePlatRes.ok) {
                        const hpData = await hydratePlatRes.json();
                        if (hpData.state) {
                          latestForAdmin = hpData.state;
                          setState((prev) => mergeWithSavedProfile(hpData.state, prev));
                        }
                      }
                    }

                    if (latestForAdmin.isViewerAdmin) {
                      purgeDummyLiveFeedFromFirestore(latestForAdmin.tournaments || []).catch(() => {});
                      syncAdminSnapshotToFirestore(latestForAdmin).catch(() => {});
                    }
                  })
                  .catch(() => {});
              }
            }
          }
        }
      } catch {
        // Non-fatal fallback
      }
    });

    return () => unsubscribe();
  }, []);

  const handleSignedOut = async () => {
    clearGmailAccessToken();
    setGmailConnectedEmail(null);
    setCachedAuthHint(null);
    try {
      window.localStorage.removeItem('arena_last_signed_user');
    } catch {
      // ignore
    }
    setCheckingAuthProfile(false);
    setShowUsernamePrompt(true);
    setAdminLockedManually(false);
    setCloudAdminVerified(false);
    setAdminPlayers([]);
    savedUserProfileRef.current = null;
    if (activeView === 'admin') {
      setActiveView('home');
    }
    try {
      const res = await authFetch('/api/state');
      if (res.ok) {
        const data = await res.json();
        setState({ ...data, isViewerAdmin: false });
      }
    } catch {
      // ignore
    }
    showToast(isAr ? 'تم تسجيل الخروج من حساب Google.' : 'Signed out of Google account.');
  };

  const canUnlockAdmin =
    Boolean(firebaseUser?.emailVerified) &&
    (Boolean(state?.isViewerAdmin) || cloudAdminVerified);
  const isAdmin = !adminLockedManually && canUnlockAdmin;
  const isAdminLocked = adminLockedManually && canUnlockAdmin;

  const handleUnlockAdmin = () => {
    setAdminLockedManually(false);
    setIntroFinished(true);
    setActiveView('admin');
    showToast(isAr ? 'تم فتح لوحة الإدارة.' : 'Admin panel unlocked.');
  };

  const fetchAdminPlayers = async () => {
    if (!auth.currentUser?.emailVerified) return;
    setLoadingAdminPlayers(true);
    try {
      const [srvRes, cloudList] = await Promise.all([
        authFetch('/api/admin/players', { headers: getAdminAuthHeaders() }).catch(() => null),
        loadAllPlayerProfilesFromFirestore().catch(() => [] as AdminPlayerSummary[]),
      ]);
      const srvPlayers: AdminPlayerSummary[] = [];
      if (srvRes && srvRes.ok) {
        const srvJson = (await srvRes.json()) as { players?: AdminPlayerSummary[] };
        if (Array.isArray(srvJson.players)) srvPlayers.push(...srvJson.players);
      }

      const byKey = new Map<string, AdminPlayerSummary>();
      for (const p of [...cloudList, ...srvPlayers]) {
        if (!p.id) continue;
        const existing = byKey.get(p.id);
        if (!existing) {
          byKey.set(p.id, p);
        } else {
          byKey.set(p.id, {
            ...existing,
            ...p,
            displayName: p.displayName || existing.displayName,
            whatsappNumber: p.whatsappNumber || existing.whatsappNumber,
            email: p.email || existing.email,
            tournamentsCount: Math.max(p.tournamentsCount || 0, existing.tournamentsCount || 0),
          });
        }
      }
      const consolidatedPlayers = Array.from(byKey.values()).sort((a, b) =>
        (b.updatedAt || '').localeCompare(a.updatedAt || '') ||
        a.displayName.localeCompare(b.displayName, 'ar')
      );
      setAdminPlayers(consolidatedPlayers);

      if (cloudList.length > 0) {
        authFetch('/api/admin/players/sync-profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
          body: JSON.stringify({ players: cloudList }),
        }).catch(() => {});
      }
    } finally {
      setLoadingAdminPlayers(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      fetchAdminPlayers();
    } else {
      setAdminPlayers([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, firebaseUser?.uid]);

  useEffect(() => {
    if (isAdmin && activeView === 'admin' && adminSection === 'players') {
      fetchAdminPlayers();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, activeView, adminSection]);

  useEffect(() => {
    if (!isAdmin && activeView === 'admin') {
      setActiveView('home');
    }
  }, [isAdmin, activeView]);

  const navigateTo = (view: ActiveView) => {
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenGame = (slug: GameSlug) => {
    setSelectedGame(slug);
    navigateTo('games');
  };

  const handleOpenBracket = (tournamentId: string) => {
    setSelectedTournamentId(tournamentId);
    navigateTo('tournaments');
  };

  const handleQuickRegister = (t: Tournament) => {
    const isRegistered = state?.profile.registeredTournamentIds.includes(t.id) ?? false;
    if (isRegistered) {
      showToast(
        isAr
          ? 'أنت مسجل بالفعل في هذه البطولة — مقعدك محجوز في المجموعات.'
          : 'You are already registered in this tournament.'
      );
      return;
    }
    if (t.registeredCount >= t.maxSlots) {
      showToast(
        isAr
          ? 'البطولة مكتملة (Full) — تم حجز جميع المقاعد المتاحة.'
          : 'Tournament is Full — all slots are taken.',
        'error'
      );
      return;
    }
    if (!t.registrationOpen) {
      showToast(
        isAr
          ? 'التسجيل مغلق حالياً من الإدارة — يرجى فتح زر التسجيل من لوحة الإدارة أولاً.'
          : 'Registration is currently closed by Admin.',
        'error'
      );
      return;
    }
    setRegisterModalTournament(t);
  };

  const handleDismissGuestPrompt = () => {
    if (auth.currentUser || firebaseUser) return;
    try {
      window.sessionStorage.setItem('arena_guest_prompt_dismissed', '1');
    } catch {
      // ignore
    }
    setShowUsernamePrompt(false);
  };

  const handleGooglePopupSignIn = async () => {
    try {
      setCheckingAuthProfile(true);
      const result = await signInWithGoogleSmart();
      if (result.status === 'redirected') {
        return;
      }
      if (result.status === 'signed_in' && result.credential?.user) {
        const signedInUser = result.credential.user;
        const hint: CachedAuthUserHint = {
          uid: signedInUser.uid,
          displayName: signedInUser.displayName || signedInUser.email?.split('@')[0] || '',
          email: signedInUser.email || '',
          photoURL: signedInUser.photoURL || undefined,
        };
        setCachedAuthHint(hint);
        try {
          window.localStorage.setItem('arena_last_signed_user', JSON.stringify(hint));
        } catch {
          // ignore
        }
        setFirebaseUser(signedInUser);
        setAuthReady(true);
        if (signedInUser.emailVerified) {
          isCurrentUserFirestoreAdmin()
            .then((isAdm) => {
              setCloudAdminVerified(isAdm);
              if (isAdm) {
                setAdminLockedManually(false);
                setIntroFinished(true);
              }
            })
            .catch(() => {});
        }
      }
      // onAuthStateChanged resolves server + Firestore profile quickly and toggles prompt cleanly
    } catch (err: unknown) {
      setCheckingAuthProfile(false);
      const code = (err as { code?: string })?.code;
      if (code === 'auth/in-app-browser' || code === 'auth/operation-not-supported-in-this-environment') {
        showToast(
          isAr
            ? 'المتصفح الداخلي يمنع دخول Google. افتح الرابط في Chrome أو Safari أو تصفح كزائر.'
            : 'In-app browser blocks Google login. Open in Chrome/Safari or browse as guest.',
          'error'
        );
      } else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        showToast(
          isAr ? 'تعذر إتمام تسجيل الدخول عبر Google.' : 'Unable to complete Google Sign-In.',
          'error'
        );
      }
    }
  };

  const handleConfirmRegistration = async (
    tournamentId: string,
    payload: {
      mode: 'solo' | 'team';
      paymentCoverage?: PaymentCoverageMode;
      teamName: string;
      members: TeamRosterMember[];
      username: string;
      teammateUsername?: string;
      email?: string;
      isSelfCaptain?: boolean;
      captainDisplayName?: string;
      payerName?: string;
      payerPhone?: string;
      paymentMethod?: PaymentMethod;
      paymentRef?: string;
      proofImageUrl?: string;
      smsText?: string;
      verifiedTokenId?: string;
      discountCode?: string;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const uid = getEffectiveUid();
      const res = await authFetch(`/api/tournaments/${tournamentId}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getViewerHeaders() },
        body: JSON.stringify({ ...payload, uid }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data.error || (isAr ? 'تعذر إتمام التسجيل.' : 'Unable to complete registration.');
        if (Array.isArray(data.pendingDues) && data.pendingDues.length > 0) {
          fetchState(true);
        }
        showToast(errMsg, 'error');
        return { ok: false, error: errMsg };
      }

      const nextState: PlatformState = data.state;
      setState((prev) => mergeWithSavedProfile(nextState, prev));

      if (firebaseUser?.emailVerified && data.participant) {
        const updatedTournament = nextState.tournaments?.find((t) => t.id === tournamentId);
        (async () => {
          if (updatedTournament) {
            await syncTournamentToFirestore(updatedTournament).catch(() => {});
          }
          await syncRegistrationToFirestore(
            tournamentId,
            data.participant as BracketParticipant,
            typeof data.assignedSeatIndex === 'number' ? data.assignedSeatIndex : 0
          ).catch(() => {});
          if (data.participant.paymentProofUrl || data.participant.paymentRef) {
            await syncPaymentProofToFirestore(
              tournamentId,
              data.participant as BracketParticipant
            ).catch(() => {});
          }
          if (nextState.profile) {
            await syncProfileAndDirectoryToFirestore(nextState.profile).catch(() => {});
          }
        })().catch(() => {});
      }

      setRegisterModalTournament(null);
      const paymentStatusNote =
        data.participant?.feeStatus === 'paid' && data.participant?.feeVerificationState === 'auto_verified'
          ? isAr
            ? ' — وتم تأكيد الدفع تلقائياً ✓'
            : ' — Payment auto-verified ✓'
          : data.participant?.feeVerificationState === 'under_review'
          ? isAr
            ? ' — وإيصال الدفع قيد مراجعة الإدارة.'
            : ' — Payment receipt is under admin review.'
          : '';
      const emailPart =
        data.emailDeliveryStatus === 'sent'
          ? isAr
            ? ' وتم إرسال رسالة التأكيد لبريدك.'
            : ' Confirmation email sent.'
          : payload.email
          ? isAr
            ? ' وتم حفظ التنبيه لمجموعتك ومواعيدك.'
            : ' Group & schedule alert saved.'
          : '';
      if (data.capacityCompleted) {
        showToast(
          isAr
            ? `تم تسجيلك واكتمل عدد البطولة! فُتحت الماتشات وإدخال النتائج في إدارة الماتشات${paymentStatusNote}${emailPart}`
            : `Registered and tournament is now full! Matches & score entry are open in Matches Admin${paymentStatusNote}${emailPart}`
        );
      } else {
        const groupDisplay = data.assignedGroup
          ? translateGroupName(data.assignedGroup, lang)
          : isAr
          ? 'مجموعة عشوائية'
          : 'a random group';
        showToast(
          isAr
            ? `تم تسجيلك بنجاح وإدراجك في ${groupDisplay}${paymentStatusNote}${emailPart}`
            : `Registered successfully and placed in ${groupDisplay}${paymentStatusNote}${emailPart}`
        );
      }

      if (
        data.invoice?.invoiceId &&
        data.invoice?.invoiceRef &&
        data.participant?.feeStatus !== 'paid' &&
        data.participant?.feeStatus !== 'waived'
      ) {
        openInvoicePage(data.invoice.invoiceId, data.invoice.invoiceRef);
      }
      return { ok: true };
    } catch {
      const errMsg = isAr ? 'حدث خطأ أثناء التسجيل.' : 'Error during registration.';
      showToast(errMsg, 'error');
      return { ok: false, error: errMsg };
    }
  };

  const handleSaveProfile = async (updated: Partial<PlayerProfile>): Promise<boolean> => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 8000);
    try {
      const activeUser = auth.currentUser || firebaseUser;
      const effectiveUid = activeUser?.uid || getOrCreateClientId();
      const cleanWhatsapp =
        updated.whatsappNumber !== undefined
          ? sanitizeWhatsappInput(updated.whatsappNumber)
          : updated.phoneOrDiscord !== undefined
          ? sanitizeWhatsappInput(updated.phoneOrDiscord)
          : undefined;
      const res = await authFetch('/api/profile', {
        method: 'PUT',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...getAdminAuthHeaders(),
        },
        body: JSON.stringify({
          ...updated,
          ...(cleanWhatsapp !== undefined
            ? { whatsappNumber: cleanWhatsapp, phoneOrDiscord: cleanWhatsapp }
            : {}),
          emailVerified: Boolean(activeUser?.emailVerified),
          isGoogleSignedIn: Boolean(activeUser),
          id: effectiveUid,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر حفظ الملف.' : 'Unable to save profile.'), 'error');
        return false;
      }

      const nextState: PlatformState = data.state;
      savedUserProfileRef.current = nextState.profile;
      setState(nextState);
      if (activeUser) {
        try {
          if (nextState.profile.onboardingCompleted) {
            window.localStorage.setItem(`arena_onboarding_done_${activeUser.uid}`, '1');
            window.localStorage.setItem('arena_onboarding_done', '1');
          }
          window.localStorage.setItem(
            `arena_user_profile_${activeUser.uid}`,
            JSON.stringify({
              displayName: nextState.profile.displayName,
              handle: nextState.profile.handle,
              whatsappNumber: nextState.profile.whatsappNumber || '',
              email: nextState.profile.email || activeUser.email || '',
              city: nextState.profile.city || 'القاهرة',
              onboardingCompleted: Boolean(nextState.profile.onboardingCompleted),
            })
          );
          const nextHint: CachedAuthUserHint = {
            uid: activeUser.uid,
            displayName: nextState.profile.displayName,
            email: nextState.profile.email || activeUser.email || '',
            photoURL: activeUser.photoURL || nextState.profile.photoURL || undefined,
          };
          setCachedAuthHint(nextHint);
          window.localStorage.setItem('arena_last_signed_user', JSON.stringify(nextHint));
        } catch {
          // ignore
        }
      }

      // Background cloud sync so saving finishes immediately even on slow mobile connections
      if (activeUser && activeUser.emailVerified) {
        void setDoc(
          doc(db, 'users', activeUser.uid),
          {
            uid: activeUser.uid,
            displayName: nextState.profile.displayName.slice(0, 80),
            handle: nextState.profile.handle.slice(0, 50),
            email: (nextState.profile.email || activeUser.email || '').slice(0, 120),
            whatsappNumber: sanitizeWhatsappInput(
              nextState.profile.whatsappNumber || nextState.profile.phoneOrDiscord || ''
            ),
            city: (nextState.profile.city || 'القاهرة').slice(0, 60),
            onboardingCompleted: Boolean(nextState.profile.onboardingCompleted),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch((err) => {
          console.warn('Firestore profile sync warning:', err);
        });
        syncProfileAndDirectoryToFirestore(nextState.profile).catch(() => {});
      }

      showToast(
        isAr
          ? 'تم حفظ الاسم ثلاثي واليوزر نيم ورقم الواتساب بنجاح.'
          : 'Triple name, username & WhatsApp saved successfully.'
      );
      return true;
    } catch {
      showToast(isAr ? 'تعذر حفظ الملف.' : 'Unable to save profile.', 'error');
      return false;
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const handleUsernamePromptSubmit = async (payload: {
    displayName: string;
    username: string;
    whatsappNumber: string;
    email: string;
  }) => {
    const activeUser = auth.currentUser || firebaseUser;
    if (!activeUser) {
      showToast(
        isAr ? 'يجب تسجيل الدخول عبر Google أولاً.' : 'Please sign in with Google first.',
        'error'
      );
      return;
    }

    const enteredDisplayName = payload.displayName.trim().replace(/\s+/g, ' ');
    const enteredUsername = payload.username.trim().replace(/^@+/, '');
    const enteredWhatsapp = sanitizeWhatsappInput(payload.whatsappNumber);
    const enteredEmail = (payload.email || activeUser.email || '').trim();

    const saved = await handleSaveProfile({
      displayName: enteredDisplayName,
      handle: enteredUsername,
      whatsappNumber: enteredWhatsapp,
      phoneOrDiscord: enteredWhatsapp,
      email: enteredEmail,
      isGoogleSignedIn: true,
      onboardingCompleted: true,
    });
    if (!saved) return;

    try {
      window.localStorage.setItem('arena_onboarding_done', '1');
      window.localStorage.setItem(`arena_onboarding_done_${activeUser.uid}`, '1');
      window.localStorage.setItem(
        `arena_user_profile_${activeUser.uid}`,
        JSON.stringify({
          displayName: enteredDisplayName,
          handle: enteredUsername,
          whatsappNumber: enteredWhatsapp,
          email: enteredEmail,
          onboardingCompleted: true,
        })
      );
    } catch {
      // ignore
    }
    setShowUsernamePrompt(false);
  };

  const handleUpdateTeam = async (payload: {
    name?: string;
    tag?: string;
    removeMemberId?: string;
    regenerateCode?: boolean;
  }): Promise<boolean> => {
    try {
      const uid = getEffectiveUid();
      const removedTarget =
        payload.removeMemberId && state?.team.members
          ? state.team.members.find(
              (m) => m.id === payload.removeMemberId || m.uid === payload.removeMemberId
            )
          : undefined;
      const res = await authFetch('/api/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getViewerHeaders() },
        body: JSON.stringify({
          ...payload,
          viewerUid: uid,
          viewerHandle: getEffectiveHandle(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تحديث الفريق.' : 'Unable to update team.'), 'error');
        return false;
      }
      if (removedTarget?.uid && firebaseUser?.emailVerified) {
        deleteFriendEdgeFromFirestore(firebaseUser.uid, removedTarget.uid).catch(() => {});
      }
      setState(data.state);
      fetchChatMessages(true);
      showToast(
        isAr ? 'تم تحديث بيانات الفريق والأصدقاء بنجاح.' : 'Team & friends updated successfully.'
      );
      return true;
    } catch {
      showToast(isAr ? 'تعذر تحديث الفريق.' : 'Unable to update team.', 'error');
      return false;
    }
  };

  const handleAddAdminHandle = async (adminHandle: string) => {
    const cleanEmail = normalizeEmail(adminHandle);
    if (!isValidEmailAddress(cleanEmail)) {
      showToast(isAr ? 'يرجى إدخال بريد Gmail صحيح.' : 'Please enter a valid Gmail address.', 'error');
      return;
    }
    try {
      const res = await authFetch('/api/admin/handle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminAuthHeaders(),
        },
        body: JSON.stringify({ adminHandle: cleanEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'خطأ', 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      syncAdminEmailToFirestore(cleanEmail).catch(() => {});
      if (Array.isArray(data.state?.adminHandles)) {
        syncAdminHandlesToFirestore(data.state.adminHandles).catch(() => {});
      }
      showToast(
        isAr
          ? `تمت إضافة "${cleanEmail}" إلى صلاحيات الإدارة.`
          : `Added "${cleanEmail}" to Admin permissions.`
      );
    } catch {
      showToast(isAr ? 'تعذر إضافة البريد للإدارة.' : 'Unable to add Admin email.', 'error');
    }
  };

  const handleRemoveAdminHandle = async (email: string) => {
    const cleanEmail = normalizeEmail(email);
    try {
      const res = await authFetch('/api/admin/handle', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminAuthHeaders(),
        },
        body: JSON.stringify({ adminHandle: cleanEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'خطأ', 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      removeAdminEmailFromFirestore(cleanEmail).catch(() => {});
      if (Array.isArray(data.state?.adminHandles)) {
        syncAdminHandlesToFirestore(data.state.adminHandles).catch(() => {});
      }
      showToast(
        isAr
          ? `تمت إزالة "${cleanEmail}" من صلاحيات الإدارة.`
          : `Removed "${cleanEmail}" from Admin permissions.`
      );
    } catch {
      showToast(isAr ? 'تعذر إزالة البريد من الإدارة.' : 'Unable to remove Admin email.', 'error');
    }
  };

  const handleToggleMaintenanceMode = async (
    enabled: boolean,
    options?: { durationMs?: number; showPacman?: boolean }
  ) => {
    const updatedAtMs = Date.now();
    const durationMs = enabled ? Math.max(0, Number(options?.durationMs) || 0) : 0;
    const endsAtMs = enabled && durationMs > 0 ? updatedAtMs + durationMs : 0;
    const showPacman = options?.showPacman !== false;
    try {
      const res = await authFetch('/api/admin/maintenance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminAuthHeaders(),
        },
        body: JSON.stringify({
          maintenanceMode: enabled,
          maintenanceEndsAtMs: endsAtMs,
          maintenanceDurationMs: durationMs,
          maintenanceShowPacman: showPacman,
          updatedAtMs,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error ||
            (isAr ? 'تعذر تغيير وضع الصيانة.' : 'Unable to update maintenance mode.'),
          'error'
        );
        return;
      }
      if (data.state) {
        setState((prev) => mergeWithSavedProfile(data.state, prev));
      } else {
        setState((prev) =>
          prev
            ? {
                ...prev,
                maintenanceMode: enabled,
                maintenanceUpdatedAtMs: updatedAtMs,
                maintenanceEndsAtMs: endsAtMs,
                maintenanceDurationMs: durationMs,
                maintenanceShowPacman: showPacman,
              }
            : prev
        );
      }
      setCloudMaintenance({
        maintenanceMode: enabled,
        updatedAtMs,
        maintenanceEndsAtMs: endsAtMs,
        maintenanceDurationMs: durationMs,
        maintenanceShowPacman: showPacman,
      });
      syncMaintenanceModeToFirestore(
        enabled,
        updatedAtMs,
        endsAtMs,
        durationMs,
        showPacman
      ).catch(() => {});
      showToast(
        enabled
          ? isAr
            ? 'تم تفعيل وضع الصيانة — الموقع مغلق الآن على الجميع ومفتوح للمشرفين فقط.'
            : 'Maintenance mode enabled — locked for everyone except Admins.'
          : isAr
          ? 'تم إيقاف وضع الصيانة — الموقع مفتوح للجميع الآن ✓'
          : 'Maintenance mode disabled — platform is live for everyone ✓'
      );
    } catch {
      showToast(
        isAr ? 'تعذر تحديث وضع الصيانة.' : 'Unable to update maintenance mode.',
        'error'
      );
    }
  };

  const handleCreateDiscountCode = async (payload: {
    discountPercent: number;
    customCode?: string;
    maxUses?: number | null;
    tournamentId?: string | null;
    note?: string;
  }): Promise<DiscountCodeRecord | null> => {
    try {
      const res = await authFetch('/api/admin/discount-codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminAuthHeaders(),
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر توليد كود الخصم.' : 'Unable to generate discount code.'),
          'error'
        );
        return null;
      }
      if (data.state) {
        setState((prev) => mergeWithSavedProfile(data.state, prev));
      }
      const created = data.discountCode as DiscountCodeRecord;
      showToast(
        isAr
          ? `تم توليد كود الخصم ${created.code} بنسبة ${created.discountPercent}% بنجاح ✓`
          : `Generated ${created.discountPercent}% code ${created.code} ✓`
      );
      return created;
    } catch {
      showToast(isAr ? 'تعذر الاتصال بالخادم لتوليد الكود.' : 'Failed to generate discount code.', 'error');
      return null;
    }
  };

  const handleToggleDiscountCode = async (id: string, active: boolean) => {
    try {
      const res = await authFetch(`/api/admin/discount-codes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminAuthHeaders(),
        },
        body: JSON.stringify({ active }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تحديث الكود.' : 'Unable to update code.'), 'error');
        return;
      }
      if (data.state) {
        setState((prev) => mergeWithSavedProfile(data.state, prev));
      }
      showToast(
        active
          ? isAr
            ? 'تم تفعيل كود الخصم ✓'
            : 'Discount code activated ✓'
          : isAr
          ? 'تم إيقاف كود الخصم مؤقتاً'
          : 'Discount code paused'
      );
    } catch {
      showToast(isAr ? 'تعذر تحديث حالة كود الخصم.' : 'Failed to update discount code.', 'error');
    }
  };

  const handleDeleteDiscountCode = async (id: string) => {
    try {
      const res = await authFetch(`/api/admin/discount-codes/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: {
          ...getAdminAuthHeaders(),
        },
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر حذف الكود.' : 'Unable to delete code.'), 'error');
        return;
      }
      if (data.state) {
        setState((prev) => mergeWithSavedProfile(data.state, prev));
      }
      showToast(isAr ? 'تم حذف كود الخصم.' : 'Discount code deleted.');
    } catch {
      showToast(isAr ? 'تعذر حذف كود الخصم.' : 'Failed to delete discount code.', 'error');
    }
  };

  const handleCreateTournament = async (payload: {
    title: string;
    gameSlug: GameSlug;
    customGameName?: string;
    modeTag: MatchFormatTag;
    venueName: string;
    prizePool: string;
    entryFee?: string;
    feePaymentNote?: string;
    maxSlots: 4 | 8 | 16 | 32 | 64;
    rulesText: string;
    openImmediately?: boolean;
  }) => {
    try {
      const res = await authFetch('/api/tournaments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر إنشاء البطولة.' : 'Unable to create tournament.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      setSelectedTournamentId(data.tournament.id);
      syncTournamentToFirestore(data.tournament).catch(() => {});
      showToast(
        payload.openImmediately
          ? isAr
            ? 'تم إنشاء البطولة وفتح باب التسجيل الآن.'
            : 'Tournament created and registration opened immediately.'
          : isAr
          ? 'تم إنشاء البطولة (التسجيل مغلق افتراضياً حتى تقوم بفتحه).'
          : 'Tournament created (registration is closed by default until you open it).'
      );
    } catch {
      showToast(isAr ? 'تعذر إنشاء البطولة.' : 'Unable to create tournament.', 'error');
    }
  };

  const handleDeleteTournament = async (tournamentId: string) => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}`, {
        method: 'DELETE',
        headers: { ...getAdminAuthHeaders() },
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر حذف البطولة.' : 'Unable to delete tournament.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      deleteTournamentFromFirestore(tournamentId).catch(() => {});
      if (selectedTournamentId === tournamentId) {
        setSelectedTournamentId(data.state.tournaments[0]?.id || '');
      }
      if (registerModalTournament?.id === tournamentId) {
        setRegisterModalTournament(null);
      }
      if (verifyPaymentTarget?.tournament.id === tournamentId) {
        setVerifyPaymentTarget(null);
      }
      showToast(isAr ? 'تم حذف البطولة نهائياً من المنصة.' : 'Tournament removed from the platform.');
    } catch {
      showToast(isAr ? 'تعذر حذف البطولة.' : 'Unable to delete tournament.', 'error');
    }
  };

  const handleClearLiveFeed = async (feedId?: string, tournamentId?: string) => {
    try {
      const qs = new URLSearchParams();
      if (feedId) qs.set('id', feedId);
      else if (tournamentId) qs.set('tournamentId', tournamentId);
      const qStr = qs.toString();
      const res = await authFetch(`/api/admin/live-feed${qStr ? `?${qStr}` : ''}`, {
        method: 'DELETE',
        headers: { ...getAdminAuthHeaders() },
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر مسح سجل البث الحي.' : 'Unable to clear Live Feed.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      if (feedId) {
        deleteLiveFeedItemsFromFirestore([feedId]).catch(() => {});
      } else {
        deleteAllLiveFeedFromFirestore(tournamentId).catch(() => {});
      }
      showToast(
        feedId
          ? isAr
            ? 'تم حذف نتيجة المباراة من البث الحي.'
            : 'Match result removed from Live Feed.'
          : isAr
          ? 'تم مسح سجل البث الحي بالكامل.'
          : 'Live Feed cleared.'
      );
    } catch {
      showToast(isAr ? 'تعذر مسح سجل البث الحي.' : 'Unable to clear Live Feed.', 'error');
    }
  };

  const handleUpdateTournamentMeta = async (
    tournamentId: string,
    payload: {
      registrationOpen?: boolean;
      resultsEntryOpen?: boolean;
      title?: string;
      venueName?: string;
      prizePool?: string;
      entryFee?: string;
      feePaymentNote?: string;
      status?: Tournament['status'];
      modeTag?: MatchFormatTag;
      rulesText?: string;
    }
  ) => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تحديث البطولة.' : 'Unable to update tournament.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedT = data.tournament || data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedT) syncTournamentToFirestore(updatedT).catch(() => {});

      if (typeof payload.registrationOpen === 'boolean') {
        showToast(
          payload.registrationOpen
            ? isAr
              ? 'تم فتح التسجيل (سجل الآن) في البطولة.'
              : 'Tournament registration is now open.'
            : isAr
            ? 'تم قفل زر (سجل الآن) من قبل الليدر.'
            : 'Tournament registration closed by Leader.'
        );
      } else if (typeof payload.resultsEntryOpen === 'boolean') {
        showToast(
          payload.resultsEntryOpen
            ? isAr
              ? 'تم فتح إدارة الماتشات وتسجيل النتائج لهذه البطولة.'
              : 'Matches & score entry opened for this tournament.'
            : isAr
            ? 'تم إغلاق تسجيل النتائج لهذه البطولة.'
            : 'Score entry closed for this tournament.'
        );
      } else {
        showToast(
          isAr
            ? 'تم حفظ تعديلات البطولة والقوانين بنجاح.'
            : 'Tournament settings & rules saved successfully.'
        );
      }
    } catch {
      showToast(isAr ? 'تعذر تحديث البطولة.' : 'Unable to update tournament.', 'error');
    }
  };

  const handleUpdateGameRules = async (
    slug: GameSlug,
    payload: {
      rulesText: string;
      summary?: string;
      scoringSystem?: string;
      modeLabel?: string;
    }
  ) => {
    try {
      const res = await authFetch(`/api/admin/games/${slug}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر حفظ القوانين.' : 'Unable to save rules.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      if (data.game) syncGameToFirestore(data.game).catch(() => {});
      showToast(
        isAr
          ? 'تم حفظ قوانين اللعبة بواسطة الإدارة بنجاح.'
          : 'Game rules updated by Admin successfully.'
      );
    } catch {
      showToast(isAr ? 'تعذر حفظ القوانين.' : 'Unable to save rules.', 'error');
    }
  };

  const handleUpdateMatchup = async (
    tournamentId: string,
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
      pairTargetId?: string;
      teammateUsername?: string;
    }
  ) => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/matchup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تحديث المباراة.' : 'Unable to update match.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      if (data.tournament) syncTournamentToFirestore(data.tournament).catch(() => {});

      if (payload.shuffle) {
        showToast(isAr ? 'تم إعادة توزيع اللاعبين على مجموعات عشوائية.' : 'Players shuffled across random groups.');
      } else if (payload.reorderMatches) {
        showToast(isAr ? 'تم إعادة ترتيب الماتشات بنجاح.' : 'Matches reordered.');
      } else if (payload.moveToGroup) {
        showToast(
          isAr
            ? `تم نقل اللاعب إلى ${payload.moveToGroup.targetGroup}.`
            : `Player moved to ${translateGroupName(payload.moveToGroup.targetGroup, lang)}.`
        );
      } else if (payload.swapSlots) {
        showToast(isAr ? 'تم تبديل مواقع اللاعبين في الماتشات.' : 'Player slots swapped.');
      } else {
        showToast(isAr ? 'تم تحديث أطراف المباراة بنجاح.' : 'Match updated successfully.');
      }
    } catch {
      showToast(isAr ? 'تعذر تحديث المباراة.' : 'Unable to update match.', 'error');
    }
  };

  const handleAddDummyPlayers = async (
    tournamentId: string,
    payload: { count?: number; fillRemaining?: boolean; customNames?: string }
  ): Promise<boolean> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/dummy-players`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر إضافة اللاعبين الوهميين.' : 'Unable to add dummy players.'),
          'error'
        );
        return false;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      if (data.tournament) syncTournamentToFirestore(data.tournament).catch(() => {});
      const added = Number(data.addedCount) || 0;
      showToast(
        isAr
          ? `تمت إضافة ${added} لاعب وهمي للبطولة بنجاح.`
          : `Added ${added} dummy participant(s) to tournament.`
      );
      return true;
    } catch {
      showToast(
        isAr ? 'تعذر إضافة اللاعبين الوهميين.' : 'Unable to add dummy players.',
        'error'
      );
      return false;
    }
  };

  const handleClearDummyPlayers = async (
    tournamentId: string,
    participantId?: string
  ): Promise<boolean> => {
    try {
      const qs = participantId ? `?participantId=${encodeURIComponent(participantId)}` : '';
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/dummy-players${qs}`, {
        method: 'DELETE',
        headers: { ...getAdminAuthHeaders() },
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر حذف اللاعبين الوهميين.' : 'Unable to clear dummy players.'),
          'error'
        );
        return false;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      if (data.tournament) syncTournamentToFirestore(data.tournament).catch(() => {});
      purgeDummyLiveFeedFromFirestore(data.state?.tournaments || []).catch(() => {});
      const removed = Number(data.removedCount) || 0;
      showToast(
        isAr
          ? `تم حذف ${removed} لاعب وهمي وتحديث الجدول.`
          : `Removed ${removed} dummy participant(s).`
      );
      return true;
    } catch {
      showToast(
        isAr ? 'تعذر حذف اللاعبين الوهميين.' : 'Unable to clear dummy players.',
        'error'
      );
      return false;
    }
  };

  const handleSimulateDummyGroupResults = async (
    tournamentId: string,
    options?: { groupName?: string; overwriteCompleted?: boolean }
  ): Promise<boolean> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/dummy-group-results`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(options || {}),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error ||
            (isAr
              ? 'تعذر إضافة نتائج وهمية لماتشات المجموعات.'
              : 'Unable to add dummy group match results.'),
          'error'
        );
        return false;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      if (data.tournament) syncTournamentToFirestore(data.tournament).catch(() => {});
      const filled = Number(data.filledCount) || 0;
      const qualifiedGroups = Array.isArray(data.completedGroups) ? data.completedGroups.length : 0;
      showToast(
        isAr
          ? qualifiedGroups > 0
            ? `تمت إضافة نتائج وهمية لـ ${filled} مباراة وتأهل أول وثاني ${qualifiedGroups} مجموعات تلقائياً ✓`
            : `تمت إضافة نتائج وهمية لـ ${filled} مباراة في المجموعات ✓`
          : qualifiedGroups > 0
          ? `Simulated ${filled} group match results and auto-qualified Top 2 from ${qualifiedGroups} group(s) ✓`
          : `Simulated ${filled} group match results ✓`
      );
      return true;
    } catch {
      showToast(
        isAr
          ? 'تعذر إضافة نتائج وهمية لماتشات المجموعات.'
          : 'Unable to add dummy group match results.',
        'error'
      );
      return false;
    }
  };

  const handleAdminCheckIn = async (
    tournamentId: string,
    payload: {
      code: string;
      participantId?: string;
      action?: 'checkin' | 'undo' | 'toggle';
      resolvedHandle?: string;
      resolvedPlayerCode?: string;
      markFeePaid?: boolean;
    }
  ) => {
    try {
      let resolvedHandle = payload.resolvedHandle;
      let resolvedPlayerCode = payload.resolvedPlayerCode;

      if (!resolvedHandle && payload.code && auth.currentUser) {
        const scanned = extractScannedIdentifier(payload.code);
        if (scanned) {
          try {
            const cloudMatch = await lookupDirectoryInFirestore(scanned);
            if (cloudMatch) {
              resolvedHandle = cloudMatch.handle;
              resolvedPlayerCode = cloudMatch.playerCode;
            }
          } catch {
            // fallback to server lookup
          }
        }
      }

      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({
          ...payload,
          resolvedHandle,
          resolvedPlayerCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data.error || (isAr ? 'تعذر تسجيل حضور اللاعب.' : 'Unable to check in player.');
        showToast(errMsg, 'error');
        return { ok: false as const, error: errMsg };
      }

      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedTournament = data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedTournament) {
        syncTournamentToFirestore(updatedTournament).catch(() => {});
      }
      if (data.participant) {
        syncRegistrationCheckInToFirestore(tournamentId, data.participant as BracketParticipant).catch(
          () => {}
        );
      }

      const teamLabel = data.participant?.teamName || data.participant?.name || '';
      const playerLabel = data.matchedMember?.name || data.matchedMember?.handle || '';
      if (data.actionApplied === 'undo') {
        showToast(
          isAr
            ? `تم إلغاء تحضير ${playerLabel} (${teamLabel}) — ${data.badge}`
            : `Reverted check-in for ${playerLabel} (${teamLabel}) — ${data.badge}`
        );
      } else if (data.status === 'team_ready') {
        showToast(
          isAr
            ? `TEAM READY — اكتمل حضور فريق «${teamLabel}» (${data.arrivedCount}/${data.requiredCount})!`
            : `TEAM READY — «${teamLabel}» is fully checked in (${data.arrivedCount}/${data.requiredCount})!`
        );
      } else if (data.status === 'one_ready') {
        showToast(
          isAr
            ? `ONE READY — حضر ${playerLabel} من فريق «${teamLabel}» (${data.arrivedCount}/${data.requiredCount})`
            : `ONE READY — ${playerLabel} arrived for «${teamLabel}» (${data.arrivedCount}/${data.requiredCount})`
        );
      } else {
        showToast(
          isAr
            ? `${data.badge} — حضر ${playerLabel} من فريق «${teamLabel}»`
            : `${data.badge} — ${playerLabel} checked in for «${teamLabel}»`
        );
      }

      return {
        ok: true as const,
        badge: data.badge,
        status: data.status,
        arrivedCount: data.arrivedCount,
        requiredCount: data.requiredCount,
        participant: data.participant,
        matchedMember: data.matchedMember,
        alreadyCheckedIn: data.alreadyCheckedIn,
        actionApplied: data.actionApplied,
      };
    } catch {
      const errMsg = isAr ? 'تعذر تسجيل حضور اللاعب.' : 'Unable to check in player.';
      showToast(errMsg, 'error');
      return { ok: false as const, error: errMsg };
    }
  };

  const handleUpdateParticipantFeeStatus = async (
    tournamentId: string,
    participantId: string,
    payload: {
      feeStatus: FeeStatus;
      paymentMethod?: PaymentMethod;
      paymentRef?: string;
      rejectProof?: boolean;
      rejectionReason?: string;
    }
  ): Promise<boolean> => {
    try {
      const res = await authFetch(
        `/api/admin/tournaments/${tournamentId}/participants/${participantId}/fee`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر تحديث حالة الدفع.' : 'Unable to update fee status.'),
          'error'
        );
        return false;
      }

      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedTournament =
        data.tournament ||
        data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedTournament) {
        syncTournamentToFirestore(updatedTournament).catch(() => {});
      }
      if (data.participant) {
        syncRegistrationFeeToFirestore(
          tournamentId,
          data.participant as BracketParticipant
        ).catch(() => {});
        syncPaymentProofToFirestore(
          tournamentId,
          data.participant as BracketParticipant
        ).catch(() => {});
      }

      const teamName = data.participant?.teamName || data.participant?.name || '';
      showToast(
        payload.rejectProof
          ? isAr
            ? `تم رفض إيصال الدفع لـ «${teamName}» وإبلاغه بإعادة الرفع.`
            : `Rejected payment receipt for "${teamName}".`
          : payload.feeStatus === 'paid'
          ? isAr
            ? `تم تأكيد دفع رسوم الاشتراك لـ «${teamName}».`
            : `Confirmed entry fee payment for "${teamName}".`
          : payload.feeStatus === 'waived'
          ? isAr
            ? `تم إعفاء «${teamName}» من رسوم الاشتراك.`
            : `Waived entry fee for "${teamName}".`
          : isAr
          ? `تم إعادة حالة الدفع لـ «${teamName}» إلى بانتظار الدفع.`
          : `Marked "${teamName}" entry fee as pending.`
      );
      return true;
    } catch {
      showToast(isAr ? 'تعذر تحديث حالة الدفع.' : 'Unable to update fee status.', 'error');
      return false;
    }
  };

  const handleEnsureParticipantInvoice = async (
    tournamentId: string,
    participantId: string
  ): Promise<{ invoiceId: string; invoiceRef: string } | null> => {
    try {
      const res = await authFetch(
        `/api/admin/tournaments/${tournamentId}/participants/${participantId}/invoice`,
        {
          method: 'POST',
          headers: { ...getAdminAuthHeaders() },
        }
      );
      const data = await res.json();
      if (!res.ok || !data.invoiceId || !data.invoiceRef) {
        showToast(
          data.error || (isAr ? 'تعذر إصدار رابط الفاتورة.' : 'Unable to issue invoice link.'),
          'error'
        );
        return null;
      }
      if (data.state) {
        setState((prev) => mergeWithSavedProfile(data.state, prev));
      }
      showToast(isAr ? 'تم نسخ رابط الفاتورة الإلكترونية ✓' : 'Digital invoice link copied ✓');
      return { invoiceId: data.invoiceId, invoiceRef: data.invoiceRef };
    } catch {
      showToast(isAr ? 'تعذر إصدار رابط الفاتورة.' : 'Unable to issue invoice link.', 'error');
      return null;
    }
  };

  const handleAiSchedule = async (
    tournamentId: string,
    customPrompt?: string
  ): Promise<{ ok: boolean; summaryAr?: string }> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/ai-schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({ customPrompt }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر توليد الجدول.' : 'Unable to generate schedule.'), 'error');
        return { ok: false };
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedT = data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedT) syncTournamentToFirestore(updatedT).catch(() => {});
      showToast(
        isAr
          ? `تم تحديد ${data.matchesCount} مباراة ذهاب وعودة بالـ AI (الموعد: لم يتحدد).`
          : `AI scheduled ${data.matchesCount} Home & Away matches (Schedule: TBD).`
      );
      return { ok: true, summaryAr: data.summaryAr };
    } catch {
      showToast(isAr ? 'تعذر الاتصال بخدمة الذكاء الاصطناعي.' : 'Unable to reach AI scheduling service.', 'error');
      return { ok: false };
    }
  };

  const handleConnectGmailSender = async (): Promise<string | null> => {
    try {
      const { email } = await connectGmailSender();
      const resolved = email || firebaseUser?.email || 'Gmail';
      setGmailConnectedEmail(resolved);
      showToast(
        isAr
          ? `تم ربط بريد ${resolved} للإرسال المباشر بنجاح.`
          : `Connected ${resolved} for direct email sending.`
      );
      return resolved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        showToast(
          isAr
            ? 'تعذر ربط حساب Gmail. تأكد من السماح بالنافذة المنبثقة وصلاحية الإرسال.'
            : 'Unable to connect Gmail. Please allow the popup and grant send permission.',
          'error'
        );
      }
      return null;
    }
  };

  const handleDisconnectGmailSender = () => {
    clearGmailAccessToken();
    setGmailConnectedEmail(null);
    showToast(isAr ? 'تم فصل الإرسال المباشر عبر Gmail.' : 'Disconnected direct Gmail sender.');
  };

  const handleSendViaGmailOAuth = async (
    targets: EmailDispatchTarget[]
  ): Promise<{ sent: number; failed: number }> => {
    if (!targets.length) return { sent: 0, failed: 0 };

    let token = getGmailAccessToken();
    let senderEmail = getGmailSenderEmail() || gmailConnectedEmail || firebaseUser?.email || null;

    if (!token) {
      try {
        const connected = await connectGmailSender();
        token = connected.accessToken;
        senderEmail = connected.email || senderEmail;
        setGmailConnectedEmail(senderEmail);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (!msg.includes('popup-closed-by-user')) {
          showToast(
            isAr
              ? 'يرجى الموافقة على ربط حساب Gmail لإتمام الإرسال المباشر.'
              : 'Please grant Gmail permission to send directly.',
            'error'
          );
        }
        return { sent: 0, failed: targets.length };
      }
    }

    let sent = 0;
    let failed = 0;
    let tokenExpired = false;

    for (const target of targets) {
      const res = await sendEmailViaGmailApi({
        accessToken: token,
        to: target.email,
        subject: target.subject,
        text: target.text,
        html: target.html,
        fromEmail: senderEmail,
      });
      if (res.ok) {
        sent += 1;
      } else {
        failed += 1;
        if (res.status === 401 || res.status === 403) {
          tokenExpired = true;
          clearGmailAccessToken();
          setGmailConnectedEmail(null);
          break;
        }
      }
    }

    if (tokenExpired) {
      showToast(
        isAr
          ? 'انتهت جلسة صلاحية Gmail. اضغط «ربط Gmail للإرسال المباشر» وأعد المحاولة.'
          : 'Gmail authorization expired. Please reconnect Gmail and try again.',
        'error'
      );
    } else if (sent > 0 && failed === 0) {
      showToast(
        isAr
          ? `تم إرسال الرسالة مباشرة عبر Gmail (${senderEmail || 'حسابك'}) إلى ${sent} لاعب!`
          : `Sent directly via Gmail (${senderEmail || 'your account'}) to ${sent} player(s)!`
      );
    } else if (sent > 0 && failed > 0) {
      showToast(
        isAr
          ? `تم الإرسال إلى ${sent} لاعب، وتعذر الإرسال إلى ${failed}.`
          : `Sent to ${sent} player(s), failed for ${failed}.`,
        'error'
      );
    } else {
      showToast(
        isAr
          ? 'تعذر إرسال البريد عبر Gmail. تأكد من صلاحيات الحساب وأعد المحاولة.'
          : 'Failed to send email via Gmail API.',
        'error'
      );
    }

    return { sent, failed };
  };

  const handleUpdateMatchSchedule = async (
    tournamentId: string,
    matchId: string,
    scheduledAt: string,
    leg?: BracketMatch['leg'],
    scheduleMeta?: {
      scheduledDate?: string;
      scheduledTime?: string;
      scheduledPeriod?: BracketMatch['scheduledPeriod'];
      scheduledDay?: string;
      scheduledAtMs?: number;
    }
  ): Promise<{
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  } | void> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/matches/${matchId}/schedule`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({
          scheduledAt,
          leg,
          ...(scheduleMeta || {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تحديث الموعد.' : 'Unable to update schedule.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedT = data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedT) syncTournamentToFirestore(updatedT).catch(() => {});
      let updatedMatchStatus: BracketMatch['status'] | undefined;
      let hasBothParticipants = false;
      if (updatedT) {
        for (const r of updatedT.rounds || []) {
          const found = r.matches.find((m: BracketMatch) => m.id === matchId);
          if (found) {
            updatedMatchStatus = found.status;
            hasBothParticipants = Boolean(found.participantA && found.participantB);
            break;
          }
        }
      }
      const cleanAt = scheduledAt.trim();
      const emailTargets = Array.isArray(data.emailTargets)
        ? (data.emailTargets as EmailDispatchTarget[])
        : [];
      const serverSentCount = Number(data.sentCount) || 0;
      let autoGmailSent = 0;

      if (
        cleanAt &&
        cleanAt !== 'لم يتحدد' &&
        emailTargets.length > 0 &&
        !data.state?.emailServiceConfigured &&
        getGmailAccessToken()
      ) {
        const gmailRes = await handleSendViaGmailOAuth(emailTargets);
        autoGmailSent = gmailRes.sent;
      }

      if (autoGmailSent === 0) {
        showToast(
          cleanAt && cleanAt !== 'لم يتحدد'
            ? !hasBothParticipants
              ? isAr
                ? `تم تحديد الموعد المسبق (${cleanAt}) — بانتظار المتأهل`
                : `Pre-schedule saved (${cleanAt}) — Awaiting Qualifier`
              : serverSentCount > 0
              ? isAr
                ? `تم حفظ الموعد (${cleanAt}) وإرسال جدول المباريات تلقائياً إلى ${serverSentCount} لاعب`
                : `Schedule saved (${cleanAt}) and auto-emailed to ${serverSentCount} player(s)`
              : updatedMatchStatus === 'live'
              ? isAr
                ? `تم تحديد الموعد (${cleanAt}) وأصبحت المباراة جارية الآن`
                : `Schedule set (${cleanAt}) — Match is now Live!`
              : isAr
              ? `تم حفظ الموعد (${cleanAt}) — الحالة «قائمة» وستصبح «جارية» عند حلول وقتها`
              : `Schedule saved (${cleanAt}) — Upcoming until match time`
            : isAr
            ? 'تم إعادة الموعد إلى: لم يتحدد (قائمة).'
            : 'Match schedule reset to TBD.'
        );
      }
      return {
        mailtoLinks: data.mailtoLinks,
        emailTargets: autoGmailSent > 0 ? [] : emailTargets,
      };
    } catch {
      showToast(isAr ? 'تعذر تحديث الموعد.' : 'Unable to update schedule.', 'error');
    }
  };

  const handleUpdateRoundSchedule = async (
    tournamentId: string,
    roundIndex: number,
    options: {
      scheduledAt: string;
      scheduledDate?: string;
      scheduledTime?: string;
      scheduledPeriod?: BracketMatch['scheduledPeriod'];
      scheduledDay?: string;
      scheduledAtMs?: number;
      groupName?: string;
      leg?: BracketMatch['leg'] | 'all';
      onlyUnscheduled?: boolean;
    }
  ): Promise<{
    updatedCount: number;
    sentCount?: number;
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  }> => {
    try {
      const res = await authFetch(
        `/api/admin/tournaments/${tournamentId}/rounds/${roundIndex}/schedule`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
          body: JSON.stringify(options),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر تحديد مواعيد الدور.' : 'Unable to schedule round.'),
          'error'
        );
        return { updatedCount: 0 };
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedT =
        data.tournament ||
        data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedT) syncTournamentToFirestore(updatedT).catch(() => {});
      const updatedCount = Number(data.updatedCount) || 0;
      const serverSentCount = Number(data.sentCount) || 0;
      const recipientsCount = Number(data.recipientsCount) || 0;
      const emailTargets = Array.isArray(data.emailTargets)
        ? (data.emailTargets as EmailDispatchTarget[])
        : [];
      const cleanAt = (options.scheduledAt || '').trim();

      let autoGmailSent = 0;
      if (
        cleanAt &&
        cleanAt !== 'لم يتحدد' &&
        emailTargets.length > 0 &&
        !data.state?.emailServiceConfigured &&
        getGmailAccessToken()
      ) {
        const gmailRes = await handleSendViaGmailOAuth(emailTargets);
        autoGmailSent = gmailRes.sent;
      }

      if (autoGmailSent === 0) {
        showToast(
          cleanAt && cleanAt !== 'لم يتحدد'
            ? serverSentCount > 0
              ? isAr
                ? `تم جدولة ${updatedCount} مباراة وإرسال جدول المواجهات تلقائياً إلى ${serverSentCount} لاعب/زميل (${cleanAt})`
                : `Scheduled ${updatedCount} match(es) & auto-emailed ${serverSentCount} player(s)/teammate(s)`
              : recipientsCount > 0
              ? isAr
                ? `تم جدولة ${updatedCount} مباراة وحفظ جدول المواجهات لـ ${recipientsCount} لاعب وزميل`
                : `Scheduled ${updatedCount} match(es) & saved schedule alerts for ${recipientsCount} player(s)/teammate(s)`
              : isAr
              ? `تم تحديد موعد ${updatedCount} مباراة (${cleanAt})`
              : `Scheduled ${updatedCount} match(es) (${cleanAt})`
            : isAr
            ? `تمت إعادة ضبط مواعيد ${updatedCount} مباراة إلى لم يتحدد`
            : `Reset ${updatedCount} match schedule(s) to TBD`
        );
      }
      return {
        updatedCount,
        sentCount: serverSentCount + autoGmailSent,
        mailtoLinks: data.mailtoLinks,
        emailTargets: autoGmailSent > 0 ? [] : emailTargets,
      };
    } catch {
      showToast(
        isAr ? 'تعذر تحديث مواعيد الدور.' : 'Unable to update round schedule.',
        'error'
      );
      return { updatedCount: 0 };
    }
  };

  const handleNotifyAllSchedules = async (
    tournamentId: string
  ): Promise<{
    ok: boolean;
    teamsCount?: number;
    recipientsCount?: number;
    sentCount?: number;
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  }> => {
    try {
      const res = await authFetch(
        `/api/admin/tournaments/${tournamentId}/notify-all-schedules`,
        {
          method: 'POST',
          headers: { ...getAdminAuthHeaders() },
        }
      );
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error || (isAr ? 'تعذر إرسال جداول المواعيد.' : 'Unable to send match schedules.'),
          'error'
        );
        return { ok: false };
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const emailTargets = Array.isArray(data.emailTargets)
        ? (data.emailTargets as EmailDispatchTarget[])
        : [];
      const serverSentCount = Number(data.sentCount) || 0;
      const recipientsCount = Number(data.recipientsCount) || 0;
      const teamsCount = Number(data.teamsCount) || 0;

      let autoGmailSent = 0;
      if (
        emailTargets.length > 0 &&
        !data.state?.emailServiceConfigured &&
        getGmailAccessToken()
      ) {
        const gmailRes = await handleSendViaGmailOAuth(emailTargets);
        autoGmailSent = gmailRes.sent;
      }

      if (autoGmailSent === 0) {
        if (recipientsCount === 0) {
          showToast(
            isAr
              ? 'لا توجد مباريات محددة بموعد بعد في هذه البطولة.'
              : 'No scheduled matches found in this tournament yet.',
            'error'
          );
        } else if (serverSentCount > 0) {
          showToast(
            isAr
              ? `تم إرسال جدول المواعيد تلقائياً إلى ${serverSentCount} لاعب/زميل (${teamsCount} فريق).`
              : `Auto-emailed schedule to ${serverSentCount} player(s)/teammate(s) across ${teamsCount} team(s).`
          );
        } else {
          showToast(
            isAr
              ? `تم تجهيز جدول المواعيد وحفظه داخل حسابات ${recipientsCount} لاعب وزميل (${teamsCount} فريق).`
              : `Saved schedule alerts for ${recipientsCount} player(s)/teammate(s) across ${teamsCount} team(s).`
          );
        }
      }

      return {
        ok: true,
        teamsCount,
        recipientsCount,
        sentCount: serverSentCount + autoGmailSent,
        mailtoLinks: data.mailtoLinks,
        emailTargets: autoGmailSent > 0 ? [] : emailTargets,
      };
    } catch {
      showToast(
        isAr ? 'تعذر إرسال جداول المواعيد.' : 'Unable to send match schedules.',
        'error'
      );
      return { ok: false };
    }
  };

  const handleGenerateGroupMatches = async (
    tournamentId: string,
    mode: 'single' | 'home_away' = 'home_away'
  ): Promise<boolean> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/group-matches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({ mode, preserveResults: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(
          data.error ||
            (isAr ? 'تعذر إنشاء مباريات المجموعات.' : 'Unable to create group matches.'),
          'error'
        );
        return false;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      if (data.tournament) syncTournamentToFirestore(data.tournament).catch(() => {});
      const count = Number(data.matchesCount) || 0;
      showToast(
        isAr
          ? mode === 'home_away'
            ? `تم تجهيز ماتشات كل المجموعات (ذهاب وعودة · ${count} مباراة جاهزة للنتائج).`
            : `تم تجهيز ماتشات كل المجموعات (${count} مباراة جاهزة لكتابة النتائج).`
          : `Group matches generated (${count} ready for scoring).`
      );
      return true;
    } catch {
      showToast(
        isAr ? 'تعذر إنشاء مباريات المجموعات.' : 'Unable to create group matches.',
        'error'
      );
      return false;
    }
  };

  const handleNotifyMatch = async (
    tournamentId: string,
    matchId: string
  ): Promise<{
    ok: boolean;
    mailtoLinks?: { name: string; email: string; url: string }[];
    emailTargets?: EmailDispatchTarget[];
  }> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/matches/${matchId}/notify`, {
        method: 'POST',
        headers: { ...getAdminAuthHeaders() },
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر إرسال التنبيهات.' : 'Unable to send notifications.'), 'error');
        return { ok: false };
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const emailTargets = Array.isArray(data.emailTargets)
        ? (data.emailTargets as EmailDispatchTarget[])
        : [];
      const serverSentCount = Number(data.sentCount) || 0;
      let autoGmailSent = 0;

      if (
        emailTargets.length > 0 &&
        !data.state?.emailServiceConfigured &&
        getGmailAccessToken()
      ) {
        const gmailRes = await handleSendViaGmailOAuth(emailTargets);
        autoGmailSent = gmailRes.sent;
      }

      if (autoGmailSent === 0) {
        if (serverSentCount > 0) {
          showToast(
            isAr
              ? `تم إرسال جدول المواعيد بالبريد إلى ${serverSentCount} لاعب وزميل.`
              : `Sent fixture schedule email to ${serverSentCount} player(s) and teammate(s).`
          );
        } else {
          showToast(
            isAr
              ? 'تم حفظ تنبيه جدول المواعيد للاعبين والزملاء.'
              : 'Schedule notification saved for players and teammates.'
          );
        }
      }
      return {
        ok: true,
        mailtoLinks: data.mailtoLinks,
        emailTargets: autoGmailSent > 0 ? [] : emailTargets,
      };
    } catch {
      showToast(isAr ? 'تعذر إرسال التنبيهات.' : 'Unable to send notifications.', 'error');
      return { ok: false };
    }
  };

  const handleSaveMatchResult = async (
    tournamentId: string,
    matchId: string,
    payload: {
      scoreA: number;
      scoreB: number;
      penaltyA?: number | null;
      penaltyB?: number | null;
      decidedByPenalties?: boolean;
      winnerId?: string | null;
      tieWinnerId?: string | null;
      autoAiRank?: boolean;
    }
  ): Promise<{ ok: boolean; aiSummaryAr?: string }> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/matches/${matchId}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تسجيل النتيجة.' : 'Unable to save score.'), 'error');
        return { ok: false };
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedT = data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedT) syncTournamentToFirestore(updatedT).catch(() => {});
      if (data.state?.liveFeed?.[0]) syncLiveFeedItemToFirestore(data.state.liveFeed[0]).catch(() => {});
      if (data.aiSummaryAr) {
        showToast(data.aiSummaryAr);
      } else {
        showToast(
          isAr
            ? 'تم تسجيل نتيجة المباراة وتحديث الترتيب وفارق الأهداف.'
            : 'Match result saved and standings & goal difference updated.'
        );
      }
      return { ok: true, aiSummaryAr: data.aiSummaryAr };
    } catch {
      showToast(isAr ? 'تعذر تسجيل النتيجة.' : 'Unable to save score.', 'error');
      return { ok: false };
    }
  };

  const handleAiDirectMatchups = async (
    tournamentId: string,
    customPrompt?: string
  ): Promise<{ ok: boolean; summaryAr?: string }> => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/ai-direct-matchups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({ customPrompt }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تحديد الماتشات.' : 'Unable to place matches.'), 'error');
        return { ok: false };
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedT = data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedT) syncTournamentToFirestore(updatedT).catch(() => {});
      showToast(
        isAr
          ? `تم تأهيل وتجهيز ${data.matchupsCount} مباراة في الأدوار الإقصائية بناءً على ترتيب المجموعات.`
          : `Placed ${data.matchupsCount} knockout matches based on group standings.`
      );
      return { ok: true, summaryAr: data.summaryAr };
    } catch {
      showToast(isAr ? 'تعذر تحديث الماتشات.' : 'Unable to update matches.', 'error');
      return { ok: false };
    }
  };

  const handleDeclareWinner = async (tournamentId: string, winnerName: string) => {
    try {
      const res = await authFetch(`/api/admin/tournaments/${tournamentId}/winner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({ winnerName }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || (isAr ? 'تعذر تتويج البطل.' : 'Unable to crown champion.'), 'error');
        return;
      }
      setState((prev) => mergeWithSavedProfile(data.state, prev));
      const updatedT = data.state?.tournaments?.find((t: Tournament) => t.id === tournamentId);
      if (updatedT) syncTournamentToFirestore(updatedT).catch(() => {});
      showToast(
        isAr
          ? `تم تتويج ${winnerName} بطلاً رسمياً للبطولة.`
          : `${winnerName} crowned official tournament champion.`
      );
    } catch {
      showToast(isAr ? 'تعذر تتويج البطل.' : 'Unable to crown champion.', 'error');
    }
  };

  const handleGatewayPaymentConfirmed = (
    result: Sha7nawyConfirmedPayload,
    sourceProvider: 'sha7nawy' | 'fawaterak' = 'sha7nawy'
  ) => {
    if (result.state) {
      const nextState = result.state;
      setState((prev) => mergeWithSavedProfile(nextState, prev));
      if (firebaseUser?.emailVerified && result.participant && result.tournamentId) {
        const updatedTournament = nextState.tournaments?.find(
          (t) => t.id === result.tournamentId
        );
        (async () => {
          if (updatedTournament) {
            await syncTournamentToFirestore(updatedTournament).catch(() => {});
          }
          await syncRegistrationToFirestore(
            result.tournamentId!,
            result.participant!,
            0
          ).catch(() => {});
          await syncPaymentProofToFirestore(
            result.tournamentId!,
            result.participant!
          ).catch(() => {});
          if (nextState.profile) {
            await syncProfileAndDirectoryToFirestore(nextState.profile).catch(() => {});
          }
        })().catch(() => {});
      }
    } else {
      fetchState(true);
    }
    setRegisterModalTournament(null);
    setVerifyPaymentTarget(null);
    const grpLabel = result.assignedGroup
      ? translateGroupName(result.assignedGroup, lang)
      : '';
    const gwAr = sourceProvider === 'sha7nawy' ? 'شحناوي' : 'فواتيرك';
    const gwEn = sourceProvider === 'sha7nawy' ? 'Sha7nawy' : 'Fawaterak';
    showToast(
      isAr
        ? `تم تأكيد الدفع عبر ${gwAr} وإدراجك في ${grpLabel || 'البطولة'} بنجاح ✓`
        : `${gwEn} payment verified! Order confirmed in ${grpLabel || 'tournament'} ✓`
    );
  };

  const serverMaintTs = state?.maintenanceUpdatedAtMs || 0;
  const cloudMaintTs = cloudMaintenance?.updatedAtMs || 0;
  const useCloudMaint = Boolean(cloudMaintenance && cloudMaintTs > serverMaintTs);
  const rawMaintenanceMode = useCloudMaint
    ? cloudMaintenance!.maintenanceMode
    : Boolean(state?.maintenanceMode);
  const effectiveMaintenanceEndsAtMs = rawMaintenanceMode
    ? useCloudMaint
      ? cloudMaintenance!.maintenanceEndsAtMs
      : Number(state?.maintenanceEndsAtMs) || 0
    : 0;
  const effectiveMaintenanceDurationMs = rawMaintenanceMode
    ? useCloudMaint
      ? cloudMaintenance!.maintenanceDurationMs
      : Number(state?.maintenanceDurationMs) || 0
    : 0;
  const effectiveMaintenanceShowPacman = rawMaintenanceMode
    ? useCloudMaint
      ? cloudMaintenance!.maintenanceShowPacman
      : state?.maintenanceShowPacman !== false
    : true;

  useEffect(() => {
    if (!rawMaintenanceMode || !effectiveMaintenanceEndsAtMs) return;
    setMaintClockNowMs(Date.now());
    const id = window.setInterval(() => setMaintClockNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [rawMaintenanceMode, effectiveMaintenanceEndsAtMs]);

  const maintenanceTimerExpired =
    rawMaintenanceMode &&
    effectiveMaintenanceEndsAtMs > 0 &&
    maintClockNowMs >= effectiveMaintenanceEndsAtMs;
  const effectiveMaintenanceMode = rawMaintenanceMode && !maintenanceTimerExpired;
  const isBlockedByMaintenance = Boolean(
    !loading && authReady && state && effectiveMaintenanceMode && !isAdmin
  );

  useEffect(() => {
    if (isBlockedByMaintenance) {
      wasBlockedByMaintenanceRef.current = true;
    } else if (wasBlockedByMaintenanceRef.current && !effectiveMaintenanceMode) {
      wasBlockedByMaintenanceRef.current = false;
      setIntroFinished(false);
    }
  }, [isBlockedByMaintenance, effectiveMaintenanceMode]);

  useEffect(() => {
    if (isAdmin && maintenanceTimerExpired) {
      const nowMs = Date.now();
      setCloudMaintenance({
        maintenanceMode: false,
        updatedAtMs: nowMs,
        maintenanceEndsAtMs: 0,
        maintenanceDurationMs: 0,
        maintenanceShowPacman: true,
      });
      syncMaintenanceModeToFirestore(false, nowMs, 0, 0, true).catch(() => {});
    }
  }, [isAdmin, maintenanceTimerExpired]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setStatusClockNowMs(Date.now());
    }, 20000);
    return () => window.clearInterval(timer);
  }, []);

  const activeStatusUid = firebaseUser?.uid || state?.profile.id || getOrCreateClientId();
  useEffect(() => {
    try {
      const rawRead = window.localStorage.getItem(`arena_read_sys_msgs_${activeStatusUid}`);
      setReadStatusIds(rawRead ? new Set(JSON.parse(rawRead) as string[]) : new Set());
      const rawToasted = window.localStorage.getItem(`arena_toasted_sys_msgs_${activeStatusUid}`);
      toastedStatusIdsRef.current = rawToasted
        ? new Set(JSON.parse(rawToasted) as string[])
        : new Set();
      initialStatusLoadedRef.current = false;
    } catch {
      setReadStatusIds(new Set());
    }
  }, [activeStatusUid]);

  const playerStatusMessages = state
    ? buildPlayerStatusMessages({
        profile: state.profile,
        tournaments: state.tournaments,
        notifications: state.notifications || [],
        paymentLogs: state.paymentLogs || [],
        nowMs: statusClockNowMs,
      })
    : [];

  useEffect(() => {
    if (!state) return;
    if (playerStatusMessages.length === 0) {
      initialStatusLoadedRef.current = true;
      return;
    }

    const storageKey = `arena_toasted_sys_msgs_${activeStatusUid}`;
    let changed = false;

    if (!initialStatusLoadedRef.current) {
      initialStatusLoadedRef.current = true;
      // On initial load, immediately alert only if a match is currently due and hasn't been alerted yet
      for (const msg of playerStatusMessages) {
        if (toastedStatusIdsRef.current.has(msg.id)) continue;
        if (msg.kind === 'match_time') {
          showToast(isAr ? `${msg.titleAr} — ${msg.bodyAr}` : `${msg.titleEn} — ${msg.bodyEn}`);
        }
        toastedStatusIdsRef.current.add(msg.id);
        changed = true;
      }
    } else {
      for (const msg of playerStatusMessages) {
        if (toastedStatusIdsRef.current.has(msg.id)) continue;
        toastedStatusIdsRef.current.add(msg.id);
        changed = true;
        showToast(isAr ? `${msg.titleAr} — ${msg.bodyAr}` : `${msg.titleEn} — ${msg.bodyEn}`);
      }
    }

    if (changed) {
      try {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify(Array.from(toastedStatusIdsRef.current).slice(-120))
        );
      } catch {
        // ignore
      }
    }
  }, [playerStatusMessages.map((m) => m.id).join('|'), activeStatusUid]);

  const markStatusMessagesAsRead = () => {
    if (playerStatusMessages.length === 0) return;
    setReadStatusIds((prev) => {
      const next = new Set(prev);
      let added = false;
      for (const m of playerStatusMessages) {
        if (!next.has(m.id)) {
          next.add(m.id);
          added = true;
        }
      }
      if (!added) return prev;
      try {
        window.localStorage.setItem(
          `arena_read_sys_msgs_${activeStatusUid}`,
          JSON.stringify(Array.from(next).slice(-150))
        );
      } catch {
        // ignore
      }
      return next;
    });
  };

  const unreadStatusMessagesCount = playerStatusMessages.filter(
    (m) => !readStatusIds.has(m.id)
  ).length;

  if (activeFawaterakReturn) {
    return (
      <FawaterakReturnView
        outcome={activeFawaterakReturn.outcome}
        provider={activeFawaterakReturn.provider}
        bookingId={activeFawaterakReturn.bookingId}
        transactionId={activeFawaterakReturn.transactionId}
        gatewayStatusHint={activeFawaterakReturn.gatewayStatusHint}
        invoiceId={activeFawaterakReturn.invoiceId}
        intentKey={activeFawaterakReturn.intentKey}
        onExitToTournament={closeFawaterakReturnPage}
        onVerified={(result) =>
          handleGatewayPaymentConfirmed(result, activeFawaterakReturn.provider || 'fawaterak')
        }
      />
    );
  }

  if (isBlockedByMaintenance && state) {
    const maintenanceUserName =
      state.profile.displayName &&
      state.profile.displayName !== 'لاعب ضيف' &&
      !isPlaceholderHandleStr(state.profile.handle)
        ? state.profile.displayName
        : undefined;
    return (
      <MaintenanceScreen
        user={firebaseUser}
        authReady={authReady}
        displayName={maintenanceUserName}
        endsAtMs={effectiveMaintenanceEndsAtMs}
        durationMs={effectiveMaintenanceDurationMs}
        showLeftGame={effectiveMaintenanceShowPacman}
        isAdminLocked={isAdminLocked}
        onUnlockAdmin={handleUnlockAdmin}
        onGoogleSignIn={handleGooglePopupSignIn}
        onSignOut={async () => {
          await signOut(auth);
          await handleSignedOut();
        }}
      />
    );
  }

  if (activeInvoiceRoute) {
    return (
      <InvoiceCheckoutView
        invoiceId={activeInvoiceRoute.invoiceId}
        invoiceRef={activeInvoiceRoute.invoiceRef}
        onExitToTournament={closeInvoicePage}
        onStateUpdated={(nextState) =>
          setState((prev) => mergeWithSavedProfile(nextState, prev))
        }
      />
    );
  }

  const introOverlay =
    !introFinished && !activeFawaterakReturn && !activeInvoiceRoute ? (
      <ArenaIntroSplash isAr={isAr} onComplete={() => setIntroFinished(true)} />
    ) : null;

  const navLinks: {
    key: string;
    id: ActiveView;
    label: string;
    section?: AdminSectionTab;
  }[] = [
    { key: 'home', id: 'home', label: isAr ? 'الرئيسية' : 'Home' },
    { key: 'games', id: 'games', label: isAr ? 'الألعاب' : 'Games' },
    { key: 'tournaments', id: 'tournaments', label: isAr ? 'الماتشات' : 'Matches' },
    ...(isAdmin
      ? [
          {
            key: 'admin-booking',
            id: 'admin' as ActiveView,
            label: isAr ? 'إدارة البطولات' : 'Admin',
            section: 'booking' as const,
          },
          {
            key: 'admin-matches',
            id: 'admin' as ActiveView,
            label: isAr ? 'إدارة الماتشات' : 'Matches Admin',
            section: 'matches' as const,
          },
          {
            key: 'admin-checkin',
            id: 'admin' as ActiveView,
            label: isAr ? 'سكان الحضور (QR)' : 'QR Check-In',
            section: 'checkin' as const,
          },
          {
            key: 'admin-players',
            id: 'admin' as ActiveView,
            label: isAr ? 'أرقام اللاعبين' : 'Players',
            section: 'players' as const,
          },
        ]
      : []),
  ];

  const mobileTabs: {
    key: string;
    id: ActiveView | 'qr_center';
    label: string;
    icon: typeof Home;
    section?: AdminSectionTab;
    isCenterQr?: boolean;
  }[] = [
    { key: 'home', id: 'home', label: isAr ? 'الرئيسية' : 'Home', icon: Home },
    { key: 'games', id: 'games', label: isAr ? 'الألعاب' : 'Games', icon: Gamepad2 },
    ...(isAdmin
      ? [
          { key: 'tournaments', id: 'tournaments' as ActiveView, label: isAr ? 'الماتشات' : 'Matches', icon: Trophy },
          { key: 'qr_center', id: 'qr_center' as const, label: 'QR', icon: QrCode, isCenterQr: true },
          { key: 'profile', id: 'profile' as ActiveView, label: isAr ? 'حسابي' : 'Profile', icon: UserIcon },
          {
            key: 'admin-booking',
            id: 'admin' as ActiveView,
            label: isAr ? 'الإدارة' : 'Admin',
            icon: Shield,
            section: 'booking' as const,
          },
          {
            key: 'admin-matches',
            id: 'admin' as ActiveView,
            label: isAr ? 'الماتشات' : 'Matches',
            icon: Swords,
            section: 'matches' as const,
          },
        ]
      : [
          { key: 'qr_center', id: 'qr_center' as const, label: 'QR', icon: QrCode, isCenterQr: true },
          { key: 'tournaments', id: 'tournaments' as ActiveView, label: isAr ? 'الماتشات' : 'Matches', icon: Trophy },
          { key: 'profile', id: 'profile' as ActiveView, label: isAr ? 'حسابي' : 'Profile', icon: UserIcon },
        ]),
  ];

  return (
    <>
      {introOverlay}
      {loading ? (
        <div className="min-h-screen bg-[#070811] flex items-center justify-center p-6">
          <div className="w-full max-w-md space-y-4">
            <div className="h-6 w-40 bg-white/10 rounded animate-pulse mx-auto" />
            <div className="h-44 bg-[#0E1222] rounded-2xl border border-white/[0.08] animate-pulse" />
          </div>
        </div>
      ) : loadError || !state ? (
        <div className="min-h-screen bg-[#070811] flex items-center justify-center p-6 text-center">
          <div className="bg-[#0E1222] border border-white/10 rounded-2xl p-6 max-w-md space-y-4">
            <p className="text-sm text-rose-300">
              {loadError || (isAr ? 'تعذر تشغيل المنصة.' : 'Unable to launch platform.')}
            </p>
            <button
              type="button"
              onClick={() => fetchState(false)}
              className="min-h-[44px] px-5 rounded-xl bg-[#D4FF00] text-[#070811] text-sm font-extrabold"
            >
              {isAr ? 'إعادة المحاولة' : 'Retry'}
            </button>
          </div>
        </div>
      ) : (
        <div className="relative min-h-screen bg-[#070811] text-[#F8FAFC] flex flex-col overflow-x-clip">
      {/* Global Dark-Mode Ambient Neon Backdrop Orbs */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div className="absolute -top-32 start-[-8%] w-[26rem] h-[26rem] rounded-full bg-[#F02E97]/10 blur-3xl arena-orbit-glow" />
        <div
          className="absolute top-1/3 end-[-10%] w-[28rem] h-[28rem] rounded-full bg-[#06B6D4]/10 blur-3xl arena-orbit-glow"
          style={{ animationDelay: '-3.5s' }}
        />
        <div
          className="absolute bottom-[-12%] start-1/4 w-[24rem] h-[24rem] rounded-full bg-[#7C3AED]/10 blur-3xl arena-orbit-glow"
          style={{ animationDelay: '-6s' }}
        />
      </div>

      {/* Admin Maintenance Mode Active Banner */}
      {effectiveMaintenanceMode && isAdmin && (
        <div className="relative z-40 bg-rose-950/95 border-b border-rose-500/45 px-3 sm:px-6 py-2">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-rose-100 font-bold">
              <Wrench className="w-3.5 h-3.5 text-rose-300 shrink-0" />
              <span>
                {isAr
                  ? 'وضع الصيانة مُفعّل — الموقع مغلق حالياً على جميع اللاعبين ومفتوح للمشرفين فقط.'
                  : 'Maintenance Mode Active — site is locked for players and open to Admins only.'}
              </span>
              {effectiveMaintenanceEndsAtMs > 0 && (
                <span
                  dir="ltr"
                  className="px-2 py-0.5 rounded-md bg-black/40 border border-rose-400/40 font-mono-num text-[11px] text-[#22D3EE]"
                >
                  {(() => {
                    const sec = Math.max(0, Math.ceil((effectiveMaintenanceEndsAtMs - maintClockNowMs) / 1000));
                    const h = Math.floor(sec / 3600);
                    const m = Math.floor((sec % 3600) / 60);
                    const s = sec % 60;
                    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
                  })()}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleToggleMaintenanceMode(false, { durationMs: 0 })}
              className="px-3 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#070811] text-[11px] font-black transition-colors shrink-0"
            >
              {isAr ? 'إنهاء الصيانة وفتح الموقع' : 'Reopen Site'}
            </button>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#070811]/90 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-1.5 sm:gap-2 md:gap-8">
          <motion.button
            type="button"
            whileHover={prefersReduced ? undefined : { scale: 1.02 }}
            whileTap={prefersReduced ? undefined : { scale: 0.97 }}
            onClick={() => navigateTo('home')}
            className="flex items-center gap-1.5 sm:gap-2.5 whitespace-nowrap shrink-0 group min-w-0"
          >
            <div className="w-8 h-8 sm:w-9 sm:h-9 md:w-10 md:h-10 rounded-xl p-[1.5px] arena-gradient-bar-animated shadow-lg shadow-[#F02E97]/15 shrink-0">
              <img
                src="/assets/aistudio/Gemini_Generated_Image_c646y6c646y6c646_31bc66c8.jpeg"
                alt="Arena Pro"
                referrerPolicy="no-referrer"
                className="w-full h-full rounded-[10px] object-cover"
              />
            </div>
            <span className="font-display text-sm sm:text-lg md:text-xl font-extrabold tracking-tight text-white flex items-center gap-1 sm:gap-1.5">
              <span>{isAr ? 'أرينا' : 'ARENA'}</span>
              <span className="px-1.5 py-0.5 rounded-md bg-[#D4FF00] text-[#070811] text-[11px] sm:text-sm md:text-base font-black leading-none arena-volt-badge">
                {isAr ? 'برو' : 'PRO'}
              </span>
            </span>
          </motion.button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navLinks.map((link) => {
              const isActive =
                activeView === link.id && (!link.section || adminSection === link.section);
              return (
                <motion.button
                  key={link.key}
                  type="button"
                  whileTap={prefersReduced ? undefined : { scale: 0.96 }}
                  onClick={() => {
                    if (link.section) setAdminSection(link.section);
                    navigateTo(link.id);
                  }}
                  className={`relative py-2 whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'text-white font-bold'
                      : 'text-slate-400 hover:text-[#22D3EE]'
                  }`}
                >
                  <span>{link.label}</span>
                  {isActive && (
                    <motion.span
                      layoutId="desktopNavUnderline"
                      transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                      className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#D4FF00] shadow-[0_0_8px_rgba(212,255,0,0.65)]"
                    />
                  )}
                </motion.button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {(() => {
              const myUid = getEffectiveUid();
              const unreadMsgs = (state.friendMessages || []).filter(
                (m) => m.senderUid !== myUid && !(m.readBy || []).includes(myUid)
              ).length;
              const pendingReqs = (state.friendRequests || []).filter(
                (r) => r.toUid === myUid && r.status === 'pending'
              ).length;
              const topBadgeTotal = unreadMsgs + pendingReqs + unreadStatusMessagesCount;
              return (
                <button
                  type="button"
                  onClick={() => {
                    setMessagesModalTab(
                      unreadStatusMessagesCount > 0 || pendingReqs > 0 || unreadMsgs === 0
                        ? 'alerts'
                        : 'chat'
                    );
                    setMessagesModalOpen(true);
                  }}
                  aria-label={isAr ? 'رسايلك وإشعاراتك' : 'Your Messages & Alerts'}
                  title={isAr ? 'رسايل' : 'Messages'}
                  className="relative min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-[#D4FF00]/40 hover:border-[#D4FF00] bg-[#0E1222] text-xs font-extrabold text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-[#D4FF00] shrink-0" />
                  <span>{isAr ? 'رسايل' : 'Messages'}</span>
                  {topBadgeTotal > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-[#F02E97] text-white text-[10px] font-black font-mono-num leading-none">
                      {topBadgeTotal}
                    </span>
                  )}
                </button>
              );
            })()}

            {isAdminLocked && (
              <button
                type="button"
                onClick={handleUnlockAdmin}
                aria-label={isAr ? 'فتح لوحة الإدارة' : 'Unlock Admin Panel'}
                title={isAr ? 'فتح لوحة الإدارة' : 'Unlock Admin Panel'}
                className="min-h-[38px] sm:min-h-[40px] px-2 sm:px-3.5 py-1.5 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-lg shadow-[#D4FF00]/20"
              >
                <Unlock className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">{isAr ? 'الإدارة' : 'Admin'}</span>
                <span className="hidden sm:inline">{isAr ? 'فتح الإدارة' : 'Unlock Admin'}</span>
              </button>
            )}

            <AuthButton
              user={firebaseUser}
              authReady={authReady}
              cachedUser={cachedAuthHint}
              profileDisplayName={state.profile.displayName}
              showSignOutButton={false}
              onAuthError={(msg) => showToast(msg, 'error')}
              onSignedIn={() => setCheckingAuthProfile(true)}
              onSignedOut={handleSignedOut}
            />

            <button
              type="button"
              onClick={() => navigateTo('profile')}
              className="arena-cta-shine hidden md:inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-[#D4FF00] hover:bg-[#E2FF4D] text-[#070811] text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors shadow-lg shadow-[#D4FF00]/15"
            >
              <span>{isAr ? 'ملفي وفريقي' : 'Profile & Team'}</span>
              {(() => {
                const myUid = getEffectiveUid();
                const unreadMsgs = (state.friendMessages || []).filter(
                  (m) => m.senderUid !== myUid && !(m.readBy || []).includes(myUid)
                ).length;
                const pendingReqs = (state.friendRequests || []).filter(
                  (r) => r.toUid === myUid && r.status === 'pending'
                ).length;
                const badgeTotal = unreadMsgs + pendingReqs;
                return badgeTotal > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#F02E97] text-white text-[10px] font-bold font-mono-num leading-none">
                    {badgeTotal}
                  </span>
                ) : null;
              })()}
            </button>
          </div>
        </div>
        <div className="h-[2px] w-full arena-gradient-bar-animated opacity-85" />
      </header>

      {/* Main Content Container */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 pt-5 sm:pt-6 pb-8 md:pb-12">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeView}
            initial={prefersReduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
        {activeView === 'home' && (
          <HomeView
            tournaments={state.tournaments}
            games={state.games}
            liveFeed={filterOutDummyLiveFeed(state.liveFeed || [], state.tournaments)}
            notifications={state.notifications || []}
            profile={state.profile}
            onQuickRegister={handleQuickRegister}
            onOpenBracket={handleOpenBracket}
            onOpenGame={handleOpenGame}
          />
        )}

        {activeView === 'games' && (
          <GamesHubView
            games={state.games}
            tournaments={state.tournaments}
            selectedGame={selectedGame}
            profile={state.profile}
            onSelectGame={setSelectedGame}
            onQuickRegister={handleQuickRegister}
            onOpenBracket={handleOpenBracket}
          />
        )}

        {activeView === 'tournaments' && (
          <TournamentBracketView
            tournaments={state.tournaments}
            games={state.games}
            liveFeed={filterOutDummyLiveFeed(state.liveFeed || [], state.tournaments)}
            notifications={state.notifications || []}
            selectedTournamentId={selectedTournamentId}
            profile={state.profile}
            team={state.team}
            friendRequests={state.friendRequests || []}
            isAdmin={isAdmin}
            onClearLiveFeed={handleClearLiveFeed}
            onSendFriendRequest={handleSendFriendRequest}
            onRespondFriendRequest={handleRespondFriendRequest}
            onSelectTournament={setSelectedTournamentId}
            onQuickRegister={handleQuickRegister}
            onOpenVerifyPayment={(t, p) =>
              setVerifyPaymentTarget({ tournament: t, participant: p })
            }
            onOpenInvoice={openInvoicePage}
          />
        )}

        {activeView === 'profile' && (
          <ProfileTeamView
            profile={state.profile}
            team={state.team}
            games={state.games}
            tournaments={state.tournaments}
            notifications={state.notifications || []}
            paymentLogs={state.paymentLogs || []}
            friendMessages={state.friendMessages || []}
            friendRequests={state.friendRequests || []}
            chatContacts={chatContacts}
            selectedChatTarget={selectedChatTarget}
            initialFriendQuery={pendingQrFriendQuery}
            onClearInitialFriendQuery={() => setPendingQrFriendQuery('')}
            onOpenQrModal={() => setQrModalOpen(true)}
            onOpenTournament={handleOpenBracket}
            onOpenInvoice={openInvoicePage}
            onSelectChatTarget={setSelectedChatTarget}
            onSendChatMessage={handleSendChatMessage}
            onMarkChatRead={handleMarkChatRead}
            chatSectionRef={chatSectionRef}
            onChatVisibilityChange={setChatVisibleInView}
            onSaveProfile={handleSaveProfile}
            onSendFriendRequest={handleSendFriendRequest}
            onRespondFriendRequest={handleRespondFriendRequest}
            onUpdateTeam={handleUpdateTeam}
            canUnlockAdmin={canUnlockAdmin}
            isAdminLocked={isAdminLocked}
            onUnlockAdmin={handleUnlockAdmin}
            onSignOut={async () => {
              await signOut(auth);
              await handleSignedOut();
            }}
            onGoogleSignIn={handleGooglePopupSignIn}
          />
        )}

        {activeView === 'admin' && isAdmin && (
          <AdminDashboardView
            isAdmin={isAdmin}
            controlledSection={adminSection}
            onSectionChange={setAdminSection}
            emailServiceConfigured={state.emailServiceConfigured}
            adminEmails={state.adminHandles}
            playersDirectory={adminPlayers}
            loadingPlayers={loadingAdminPlayers}
            onRefreshPlayers={fetchAdminPlayers}
            games={state.games}
            tournaments={state.tournaments}
            onGoogleSignIn={handleGooglePopupSignIn}
            onLockAdmin={() => {
              setAdminLockedManually(true);
              setActiveView('home');
              showToast(
                isAr
                  ? 'تم قفل لوحة الإدارة. اضغط «فتح الإدارة» بالأعلى لإعادة فتحها في أي وقت.'
                  : 'Admin panel locked. Click "Unlock Admin" in the top bar anytime to reopen it.'
              );
            }}
            onAddAdminHandle={handleAddAdminHandle}
            onRemoveAdminHandle={handleRemoveAdminHandle}
            onCreateTournament={handleCreateTournament}
            onDeleteTournament={handleDeleteTournament}
            onUpdateTournamentMeta={handleUpdateTournamentMeta}
            onUpdateGameRules={handleUpdateGameRules}
            onUpdateMatchup={handleUpdateMatchup}
            onAiSchedule={handleAiSchedule}
            onGenerateGroupMatches={handleGenerateGroupMatches}
            onUpdateMatchSchedule={handleUpdateMatchSchedule}
            onUpdateRoundSchedule={handleUpdateRoundSchedule}
            onNotifyMatch={handleNotifyMatch}
            onNotifyAllSchedules={handleNotifyAllSchedules}
            onSaveMatchResult={handleSaveMatchResult}
            onAiDirectMatchups={handleAiDirectMatchups}
            onDeclareWinner={handleDeclareWinner}
            onCheckInPlayer={handleAdminCheckIn}
            onUpdateParticipantFeeStatus={handleUpdateParticipantFeeStatus}
            onOpenInvoice={openInvoicePage}
            onEnsureParticipantInvoice={handleEnsureParticipantInvoice}
            confirmedBookings={state.confirmedBookings || []}
            discountCodes={state.discountCodes || []}
            onCreateDiscountCode={handleCreateDiscountCode}
            onToggleDiscountCode={handleToggleDiscountCode}
            onDeleteDiscountCode={handleDeleteDiscountCode}
            onAddDummyPlayers={handleAddDummyPlayers}
            onClearDummyPlayers={handleClearDummyPlayers}
            onSimulateDummyGroupResults={handleSimulateDummyGroupResults}
            gmailConnectedEmail={gmailConnectedEmail}
            onConnectGmailSender={handleConnectGmailSender}
            onDisconnectGmailSender={handleDisconnectGmailSender}
            onSendViaGmailOAuth={handleSendViaGmailOAuth}
            maintenanceMode={effectiveMaintenanceMode}
            maintenanceEndsAtMs={effectiveMaintenanceEndsAtMs}
            onToggleMaintenanceMode={handleToggleMaintenanceMode}
          />
        )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Animated Arena Pro Brand Footer (Desktop & Mobile) */}
      <footer className="relative overflow-hidden border-t border-white/[0.08] bg-[#070811]/90 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-8">
        <div className="h-[3px] w-full arena-gradient-bar-animated" />

        {/* Ambient Neon Backdrop Orbs */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 start-8 w-56 h-56 rounded-full bg-[#F02E97]/15 blur-3xl arena-orbit-glow"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 end-8 w-64 h-64 rounded-full bg-[#06B6D4]/15 blur-3xl arena-orbit-glow"
          style={{ animationDelay: '-3.5s' }}
        />

        {/* Continuous Kinetic Site-Name Marquee Ticker */}
        <div
          dir="ltr"
          aria-hidden="true"
          className="arena-marquee-shell border-y border-white/[0.07] bg-[#0E1222]/60 py-2.5"
        >
          <div className="arena-marquee-track">
            {[0, 1].map((dup) => (
              <div key={dup} className="flex items-center gap-6 px-3 shrink-0">
                <span className="font-display text-xs sm:text-sm font-black tracking-[0.2em] arena-footer-wordmark">
                  ARENA PRO
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#D4FF00]" />
                <span className="font-display text-xs sm:text-sm font-black text-white">
                  أرينا برو
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#F02E97]" />
                <span className="text-[11px] font-extrabold tracking-[0.22em] text-[#22D3EE]">
                  GAME ON · NEXT LEVEL
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#7C3AED]" />
                <span className="text-[11px] font-bold tracking-wider text-slate-400">
                  CRASH TEAM RACING
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#06B6D4]" />
                <span className="text-[11px] font-bold tracking-wider text-slate-400">
                  EA SPORTS FC 27
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#D4FF00]" />
                <span className="text-[11px] font-mono-num font-bold text-[#F472B6]">
                  1v1 · 2v2 · 4v4
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#22D3EE]" />
              </div>
            ))}
          </div>
        </div>

        {/* Clean Bottom Meta Row */}
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 pt-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {isAr
              ? '© أرينا برو — منصة بطولات الألعاب التنافسية'
              : '© Arena Pro — Competitive Gaming Tournaments'}
          </span>
          <span className="text-[#22D3EE] font-semibold">Crash Team Racing · EA Sports FC 27</span>
        </div>

        {/* Transparent Arena Pro Emblem at the Very Bottom */}
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-2 flex justify-center">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label={isAr ? 'العودة للأعلى — شعار أرينا برو' : 'Back to top — Arena Pro emblem'}
            className="bg-transparent border-0 p-0 focus:outline-none group"
          >
            <img
              src="/assets/aistudio/arena_pro_bottom_logo.png"
              alt="Arena Pro — Game On Next Level"
              referrerPolicy="no-referrer"
              className="w-48 sm:w-64 h-auto object-contain bg-transparent pointer-events-none select-none arena-float drop-shadow-[0_14px_30px_rgba(240,46,151,0.28)] transition-transform duration-300 group-hover:scale-105"
            />
          </button>
        </div>
      </footer>

      {/* Mobile Bottom Thumb Navigation Bar with Raised Center QR */}
      <nav
        className={`md:hidden fixed bottom-0 inset-x-0 z-40 h-auto min-h-[3.5rem] pb-[env(safe-area-inset-bottom)] px-1 bg-[#070811]/95 backdrop-blur-md border-t border-white/10 grid ${
          isAdmin ? 'grid-cols-7' : 'grid-cols-5'
        } items-center`}
        aria-label={isAr ? 'التنقل السريع' : 'Quick navigation'}
      >
        {mobileTabs.map((tab) => {
          const Icon = tab.icon;
          if (tab.isCenterQr) {
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setQrModalOpen(true)}
                aria-label={isAr ? 'كود QR حسابك' : 'Your Account QR Code'}
                className="relative -mt-6 mx-auto flex flex-col items-center justify-center group"
              >
                <span className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#D4FF00] via-[#22D3EE] to-[#F02E97] p-[2px] shadow-[0_8px_24px_rgba(34,211,238,0.45)] group-active:scale-95 transition-transform flex items-center justify-center">
                  <span className="w-full h-full rounded-[14px] bg-[#0E1222] flex items-center justify-center text-[#D4FF00]">
                    <QrCode className="w-5 h-5" />
                  </span>
                </span>
                <span className="text-[9px] font-black text-[#D4FF00] leading-tight mt-0.5">
                  QR
                </span>
              </button>
            );
          }

          const navViewId = tab.id as ActiveView;
          const active = activeView === navViewId && (!tab.section || adminSection === tab.section);
          const myUid = getEffectiveUid();
          const unreadForProfile =
            navViewId === 'profile'
              ? (state.friendMessages || []).filter(
                  (m) => m.senderUid !== myUid && !(m.readBy || []).includes(myUid)
                ).length +
                (state.friendRequests || []).filter(
                  (r) => r.toUid === myUid && r.status === 'pending'
                ).length
              : 0;
          return (
            <motion.button
              key={tab.key}
              type="button"
              whileTap={prefersReduced ? undefined : { scale: 0.92 }}
              onClick={() => {
                if (tab.section) setAdminSection(tab.section);
                navigateTo(navViewId);
              }}
              className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-0.5 min-w-0 transition-colors ${
                active ? 'text-[#D4FF00]' : 'text-slate-400 hover:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="mobileBottomNavBar"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                  className="absolute top-0 inset-x-3 h-[2px] rounded-full bg-[#D4FF00] shadow-[0_0_8px_rgba(212,255,0,0.65)]"
                />
              )}
              <motion.div
                animate={
                  prefersReduced
                    ? undefined
                    : active
                    ? { y: -1, scale: 1.06 }
                    : { y: 0, scale: 1 }
                }
                transition={{ duration: 0.16 }}
                className="relative"
              >
                <Icon className="w-4 h-4 shrink-0" />
                {unreadForProfile > 0 && (
                  <span className="absolute -top-1.5 -end-2 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#F02E97] text-white text-[9px] font-bold font-mono-num flex items-center justify-center leading-none">
                    {unreadForProfile}
                  </span>
                )}
              </motion.div>
              <span className="text-[9px] leading-tight font-medium truncate max-w-full">
                {tab.label}
              </span>
            </motion.button>
          );
        })}
      </nav>

      {/* Interactive Modals */}
      <UsernamePromptModal
        open={showUsernamePrompt}
        isSignedIn={Boolean(firebaseUser)}
        checkingProfile={checkingAuthProfile}
        displayName={
          firebaseUser?.displayName || state.profile.displayName || (isAr ? 'لاعب أرينا' : 'Arena Player')
        }
        initialDisplayName=""
        initialUsername=""
        initialWhatsapp=""
        initialEmail={firebaseUser?.email || state.profile.email || ''}
        onClose={handleDismissGuestPrompt}
        onGoogleSignIn={handleGooglePopupSignIn}
        onSubmitUsername={handleUsernamePromptSubmit}
      />

      <AnimatePresence>
        {registerModalTournament && (
          <RegisterModal
            key={registerModalTournament.id}
            tournament={
              state.tournaments.find((t) => t.id === registerModalTournament.id) ||
              registerModalTournament
            }
            profile={state.profile}
            team={state.team}
            fawaterakConfigured={state.fawaterakConfigured}
            sha7nawyConfigured={state.sha7nawyConfigured}
            onClose={() => setRegisterModalTournament(null)}
            onGoogleSignIn={handleGooglePopupSignIn}
            onPaymentConfirmed={(result) => handleGatewayPaymentConfirmed(result, 'sha7nawy')}
            onConfirm={handleConfirmRegistration}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {verifyPaymentTarget && (
          <VerifyPaymentModal
            key={verifyPaymentTarget.participant.id}
            tournament={
              state.tournaments.find((t) => t.id === verifyPaymentTarget.tournament.id) ||
              verifyPaymentTarget.tournament
            }
            participant={verifyPaymentTarget.participant}
            fawaterakConfigured={state.fawaterakConfigured}
            sha7nawyConfigured={state.sha7nawyConfigured}
            onPaymentConfirmed={(result) => handleGatewayPaymentConfirmed(result, 'sha7nawy')}
            onClose={() => setVerifyPaymentTarget(null)}
          />
        )}
      </AnimatePresence>

      {/* Desktop Bottom Dock: QR Code & Quick Messages */}
      <div
        aria-label={isAr ? 'مود الرسايل و QR' : 'Messages Mode & QR Dock'}
        className="hidden md:flex fixed bottom-5 end-5 z-30 items-center gap-2 bg-[#070811]/90 backdrop-blur-xl border border-white/15 rounded-2xl p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.55)]"
      >
        <button
          type="button"
          onClick={() => {
            const myUid = getEffectiveUid();
            const unreadMsgs = (state.friendMessages || []).filter(
              (m) => m.senderUid !== myUid && !(m.readBy || []).includes(myUid)
            ).length;
            const pendingReqs = (state.friendRequests || []).filter(
              (r) => r.toUid === myUid && r.status === 'pending'
            ).length;
            setMessagesModalTab(
              unreadStatusMessagesCount > 0 || pendingReqs > 0 || unreadMsgs === 0
                ? 'alerts'
                : 'chat'
            );
            setMessagesModalOpen(true);
          }}
          aria-label={isAr ? 'فتح مود الرسايل' : 'Open Messages Mode'}
          className="relative min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#0E1222] hover:bg-[#151B33] border border-[#D4FF00]/40 hover:border-[#D4FF00] text-xs font-extrabold text-white flex items-center gap-1.5 transition-colors"
        >
          <MessageCircle className="w-4 h-4 text-[#D4FF00] shrink-0" />
          <span>{isAr ? 'الرسايل' : 'Messages'}</span>
          {(() => {
            const myUid = getEffectiveUid();
            const unreadMsgs = (state.friendMessages || []).filter(
              (m) => m.senderUid !== myUid && !(m.readBy || []).includes(myUid)
            ).length;
            const pendingReqs = (state.friendRequests || []).filter(
              (r) => r.toUid === myUid && r.status === 'pending'
            ).length;
            const totalBadge = unreadMsgs + pendingReqs + unreadStatusMessagesCount;
            return totalBadge > 0 ? (
              <span className="px-1.5 py-0.5 rounded-md bg-[#F02E97] text-white text-[10px] font-black font-mono-num leading-none">
                {totalBadge}
              </span>
            ) : null;
          })()}
        </button>

        <button
          type="button"
          onClick={() => setQrModalOpen(true)}
          aria-label={isAr ? 'عرض QR Code حسابك' : 'Show Account QR Code'}
          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#0E1222] hover:bg-[#151B33] border border-[#22D3EE]/40 hover:border-[#22D3EE] text-xs font-extrabold text-white flex items-center gap-1.5 transition-colors"
        >
          <QrCode className="w-4 h-4 text-[#22D3EE] shrink-0" />
          <span>QR</span>
        </button>
      </div>

      <MessagesModeModal
        open={messagesModalOpen}
        onClose={() => setMessagesModalOpen(false)}
        onOpenQr={() => setQrModalOpen(true)}
        profile={state.profile}
        teamMembers={state.team.members}
        chatContacts={chatContacts}
        messages={state.friendMessages || []}
        friendRequests={state.friendRequests || []}
        statusMessages={playerStatusMessages}
        unreadStatusIds={new Set(playerStatusMessages.filter((m) => !readStatusIds.has(m.id)).map((m) => m.id))}
        onMarkStatusMessagesRead={markStatusMessagesAsRead}
        onOpenTournament={(tournamentId) => handleOpenBracket(tournamentId)}
        onOpenSchedule={() => {
          navigateTo('profile');
          window.setTimeout(() => {
            document
              .getElementById('personal-schedule-board')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 220);
        }}
        selectedTarget={selectedChatTarget}
        onSelectTarget={setSelectedChatTarget}
        onSendMessage={handleSendChatMessage}
        onMarkChannelRead={handleMarkChatRead}
        onSendFriendRequest={handleSendFriendRequest}
        onRespondFriendRequest={handleRespondFriendRequest}
        initialTab={messagesModalTab}
      />

      <QrCodeModal
        open={qrModalOpen}
        profile={state.profile}
        onClose={() => setQrModalOpen(false)}
        onOpenProfile={() => navigateTo('profile')}
        onOpenMessages={() => {
          setMessagesModalTab('alerts');
          setMessagesModalOpen(true);
        }}
        onQuickAddFriend={(query) => handleSendFriendRequest(query)}
      />

      {!isAdmin && (state.pendingDues || []).length > 0 && (
        <PendingDuesBlockerModal
          dues={state.pendingDues || []}
          profile={state.profile}
          fawaterakConfigured={state.fawaterakConfigured}
          sha7nawyConfigured={state.sha7nawyConfigured}
          viewerHeaders={getViewerHeaders()}
          onStateUpdated={(nextState) =>
            setState((prev) => mergeWithSavedProfile(nextState, prev))
          }
          onSignOut={async () => {
            if (firebaseUser) {
              await signOut(auth).catch(() => {});
            } else {
              setShowUsernamePrompt(true);
            }
          }}
        />
      )}

      {/* Top Floating Friend Request & Chat Notification Stack */}
      <AnimatePresence>
        {(topFriendRequestBanner || topChatBanner) && (
          <motion.div
            key="top-notification-stack"
            initial={prefersReduced ? false : { opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? undefined : { opacity: 0, y: -10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed top-3 inset-x-3 sm:top-4 sm:inset-x-auto sm:start-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-md z-50 flex flex-col gap-2"
          >
            {topFriendRequestBanner && (
              <div
                role="alert"
                className="bg-[#0E1222]/95 backdrop-blur-xl border border-[#D4FF00]/60 rounded-2xl p-3 shadow-2xl flex items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-9 h-9 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/40 flex items-center justify-center text-[#D4FF00] shrink-0">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-extrabold text-white truncate">
                      {isAr ? 'طلب صداقة جديد من ' : 'Friend request from '}
                      <span className="text-[#D4FF00]">{topFriendRequestBanner.fromName}</span>
                    </div>
                    <div className="text-[11px] font-mono-num text-[#22D3EE] truncate">
                      @{topFriendRequestBanner.fromHandle} · {topFriendRequestBanner.fromPlayerCode}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRespondFriendRequest(topFriendRequestBanner.id, 'accept')}
                    aria-label={isAr ? 'موافقة على طلب الصداقة' : 'Accept friend request'}
                    className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#070811] text-[11px] font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isAr ? 'موافق' : 'Accept'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondFriendRequest(topFriendRequestBanner.id, 'decline')}
                    aria-label={isAr ? 'رفض طلب الصداقة' : 'Decline friend request'}
                    className="min-h-[34px] px-2.5 rounded-lg border border-rose-500/45 text-rose-300 hover:bg-rose-500/15 text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{isAr ? 'رفض' : 'Decline'}</span>
                  </button>
                </div>
              </div>
            )}

            {topChatBanner && (
              <div
                role="alert"
                className="bg-[#0E1222]/95 backdrop-blur-xl border border-[#22D3EE]/50 rounded-2xl p-3 shadow-2xl flex items-center justify-between gap-3 transition-transform"
              >
                <button
                  type="button"
                  onClick={() => handleOpenChatFromBanner(topChatBanner)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-start"
                >
                  <div className="w-9 h-9 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/40 flex items-center justify-center text-[#D4FF00] shrink-0">
                    <MessageCircle className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-white truncate">
                      {isAr
                        ? `رسالة من ${topChatBanner.senderName}`
                        : `Message from ${topChatBanner.senderName}`}{' '}
                      <span className="font-mono-num text-[#22D3EE]">@{topChatBanner.senderHandle}</span>
                      {topChatBanner.channelId === 'team-group' && (
                        <span className="text-[10px] text-slate-400">
                          {' '}
                          · {isAr ? 'جروب الأصدقاء' : 'Friends Group'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-300 truncate mt-0.5">{topChatBanner.text}</div>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleOpenChatFromBanner(topChatBanner)}
                    className="min-h-[34px] px-3 rounded-lg bg-[#D4FF00] hover:bg-[#e5ff4d] text-[#070811] text-[11px] font-extrabold whitespace-nowrap shrink-0 transition-colors"
                  >
                    {isAr ? 'رد الآن' : 'Reply'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopChatBanner(null)}
                    aria-label={isAr ? 'إغلاق الإشعار' : 'Dismiss notification'}
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Non-blocking Action Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.message}
            initial={prefersReduced ? false : { opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? undefined : { opacity: 0, y: -8, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            className={`fixed top-16 md:top-20 inset-x-4 sm:inset-x-auto sm:end-6 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-semibold shadow-2xl ${
              toast.type === 'error'
                ? 'bg-rose-950/95 border-rose-500/40 text-rose-100 arena-toast-error'
                : 'bg-[#0E1222]/95 border-[#D4FF00]/50 text-white'
            }`}
          >
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>
        </div>
      )}
    </>
  );
}
