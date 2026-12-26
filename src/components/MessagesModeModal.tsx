import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Award,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Flame,
  Loader2,
  Medal,
  MessageCircle,
  QrCode,
  ShieldCheck,
  Ticket,
  TrendingUp,
  Trophy,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import type {
  FriendChatMessage,
  FriendRequest,
  PlayerProfile,
  TeamMember,
} from '../types.ts';
import type { PlayerStatusMessage } from '../utils/playerMessages.ts';
import { usePlayerLookup } from '../utils/playerLookup.ts';
import { FriendsChatPanel, type ChatContact } from './FriendsChatPanel.tsx';

interface MessagesModeModalProps {
  open: boolean;
  onClose: () => void;
  onOpenQr: () => void;
  profile: PlayerProfile;
  teamMembers: TeamMember[];
  chatContacts: ChatContact[];
  messages: FriendChatMessage[];
  friendRequests: FriendRequest[];
  statusMessages: PlayerStatusMessage[];
  unreadStatusIds?: Set<string>;
  onMarkStatusMessagesRead?: () => void;
  onOpenTournament?: (tournamentId: string) => void;
  onOpenSchedule?: () => void;
  selectedTarget: string;
  onSelectTarget: (target: string) => void;
  onSendMessage: (target: string, text: string, targetHandle?: string) => Promise<boolean>;
  onMarkChannelRead: (channelId: string) => void;
  onSendFriendRequest: (targetQuery: string, role?: string) => Promise<boolean>;
  onRespondFriendRequest: (requestId: string, action: 'accept' | 'decline') => Promise<boolean>;
  initialTab?: 'chat' | 'alerts';
}

export function MessagesModeModal({
  open,
  onClose,
  onOpenQr,
  profile,
  teamMembers,
  chatContacts,
  messages,
  friendRequests,
  statusMessages,
  unreadStatusIds,
  onMarkStatusMessagesRead,
  onOpenTournament,
  onOpenSchedule,
  selectedTarget,
  onSelectTarget,
  onSendMessage,
  onMarkChannelRead,
  onSendFriendRequest,
  onRespondFriendRequest,
  initialTab = 'alerts',
}: MessagesModeModalProps) {
  const { isAr } = useLanguage();
  const prefersReduced = useReducedMotion();
  const [activeTab, setActiveTab] = useState<'chat' | 'alerts'>(initialTab);
  const [friendQuery, setFriendQuery] = useState('');
  const [sendingRequest, setSendingRequest] = useState(false);
  const [respondingReqId, setRespondingReqId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (open && activeTab === 'alerts') {
      onMarkStatusMessagesRead?.();
    }
  }, [open, activeTab, statusMessages.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const unreadMessagesCount = messages.filter(
    (m) => m.senderUid !== profile.id && !(m.readBy || []).includes(profile.id)
  ).length;
  const incomingPending = friendRequests.filter(
    (r) => r.toUid === profile.id && r.status === 'pending'
  );
  const outgoingPending = friendRequests.filter(
    (r) => r.fromUid === profile.id && r.status === 'pending'
  );

  const friendLookup = usePlayerLookup(friendQuery);
  const isSelfLookup =
    friendLookup.status === 'valid' &&
    Boolean(friendLookup.user) &&
    (friendLookup.user!.handle.trim().toLowerCase() === (profile.handle || '').trim().toLowerCase() ||
      friendLookup.user!.playerCode.trim().toLowerCase() ===
        (profile.playerCode || '').trim().toLowerCase());
  const isAlreadyFriend =
    friendLookup.status === 'valid' &&
    Boolean(friendLookup.user) &&
    teamMembers.some(
      (m) => m.handle.trim().toLowerCase() === friendLookup.user!.handle.trim().toLowerCase()
    );
  const isAlreadyPendingOutgoing =
    friendLookup.status === 'valid' &&
    Boolean(friendLookup.user) &&
    outgoingPending.some(
      (r) => r.toHandle.trim().toLowerCase() === friendLookup.user!.handle.trim().toLowerCase()
    );
  const canSendRequest =
    friendLookup.status === 'valid' &&
    Boolean(friendLookup.user) &&
    !isSelfLookup &&
    !isAlreadyFriend &&
    !isAlreadyPendingOutgoing;

  const handleSendReq = async () => {
    if (!canSendRequest || !friendLookup.user) return;
    setSendingRequest(true);
    try {
      const ok = await onSendFriendRequest(
        friendLookup.user.handle,
        isAr ? 'شريك 2v2' : '2v2 Partner'
      );
      if (ok) setFriendQuery('');
    } finally {
      setSendingRequest(false);
    }
  };

  const handleDecision = async (reqId: string, action: 'accept' | 'decline') => {
    setRespondingReqId(reqId);
    try {
      await onRespondFriendRequest(reqId, action);
    } finally {
      setRespondingReqId(null);
    }
  };

  const unreadStatusCount = unreadStatusIds
    ? statusMessages.filter((m) => unreadStatusIds.has(m.id)).length
    : 0;
  const alertsBadge = incomingPending.length + unreadStatusCount;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="messages-mode-backdrop"
          initial={prefersReduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={prefersReduced ? undefined : { opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="messages-mode-title"
          onClick={onClose}
        >
          <motion.div
            initial={prefersReduced ? false : { opacity: 0, scale: 0.96, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={prefersReduced ? undefined : { opacity: 0, scale: 0.96, y: 14 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="w-full sm:max-w-4xl bg-[#0E1222] border border-[#22D3EE]/35 rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl max-h-[92dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-[3px] w-full arena-gradient-bar-animated shrink-0" />

            {/* Modal Header */}
            <div className="px-4 sm:px-6 py-3.5 bg-[#070811] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#D4FF00]/15 border border-[#D4FF00]/40 flex items-center justify-center text-[#D4FF00] shrink-0">
                  <MessageCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 id="messages-mode-title" className="text-sm sm:text-base font-extrabold text-white truncate">
                    {isAr ? 'مود الرسايل والطلبات' : 'Messages & Requests'}
                  </h2>
                  <p className="text-[11px] text-slate-400 truncate">
                    {isAr
                      ? 'شات مباشر مع الأصدقاء وتنبيهات المواعيد وطلبات الصداقة'
                      : 'Direct friend chat, match schedule alerts & friend requests'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenQr();
                  }}
                  className="min-h-[36px] px-3 rounded-xl bg-[#22D3EE]/15 hover:bg-[#22D3EE]/25 border border-[#22D3EE]/40 text-[#22D3EE] text-xs font-extrabold flex items-center gap-1.5 transition-colors"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>{isAr ? 'كود QR' : 'My QR'}</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                  className="min-h-[36px] min-w-[36px] rounded-xl text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Sub-Tabs */}
            <div className="px-4 sm:px-6 py-2.5 bg-[#070811]/70 border-b border-white/[0.06] flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('alerts')}
                className={`min-h-[36px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors ${
                  activeTab === 'alerts'
                    ? 'bg-[#D4FF00] text-[#070811] font-extrabold'
                    : 'bg-[#0E1222] border border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{isAr ? 'رسايل البطولات والطلبات' : 'Tournament Alerts & Requests'}</span>
                {alertsBadge > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#F02E97] text-white text-[10px] font-mono-num leading-none">
                    {alertsBadge}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('chat')}
                className={`min-h-[36px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors ${
                  activeTab === 'chat'
                    ? 'bg-[#22D3EE] text-[#070811] font-extrabold'
                    : 'bg-[#0E1222] border border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>{isAr ? 'شات الأصدقاء' : 'Friends Chat'}</span>
                {unreadMessagesCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#F02E97] text-white text-[10px] font-mono-num leading-none">
                    {unreadMessagesCount}
                  </span>
                )}
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto">
              {activeTab === 'chat' ? (
                <FriendsChatPanel
                  compactModal
                  profile={profile}
                  teamMembers={teamMembers}
                  chatContacts={chatContacts}
                  messages={messages}
                  selectedTarget={selectedTarget}
                  onSelectTarget={onSelectTarget}
                  onSendMessage={onSendMessage}
                  onMarkChannelRead={onMarkChannelRead}
                />
              ) : (
                <div className="p-4 sm:p-6 space-y-5">
                  {/* Quick Add Friend by Username / Player ID */}
                  <div className="bg-[#070811] border border-white/[0.08] rounded-xl p-4 space-y-2.5">
                    <div className="text-xs font-extrabold text-[#D4FF00] flex items-center gap-1.5">
                      <UserPlus className="w-4 h-4" />
                      <span>
                        {isAr ? 'أضف صديق باليوزر نيم أو كود اللاعب' : 'Add Friend by Username or ID'}
                      </span>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={friendQuery}
                        onChange={(e) => setFriendQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && canSendRequest && !sendingRequest) {
                            void handleSendReq();
                          }
                        }}
                        placeholder={
                          isAr
                            ? 'اكتب @username أو ARENA-XXXX'
                            : 'Enter @username or ARENA-XXXX'
                        }
                        className="flex-1 min-h-[42px] bg-[#0E1222] border border-white/15 rounded-xl px-3.5 text-xs text-white font-mono-num focus:outline-none focus:border-[#D4FF00]"
                      />
                      <button
                        type="button"
                        disabled={!canSendRequest || sendingRequest}
                        onClick={() => void handleSendReq()}
                        className="min-h-[42px] px-4 rounded-xl bg-[#D4FF00] hover:bg-[#e5ff4d] disabled:bg-slate-800 disabled:text-slate-500 text-[#070811] text-xs font-extrabold flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{isAr ? 'إرسال طلب' : 'Send Request'}</span>
                      </button>
                    </div>

                    {friendLookup.status === 'checking' && (
                      <div className="flex items-center gap-1.5 text-[11px] text-[#22D3EE]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{isAr ? 'جاري البحث...' : 'Searching...'}</span>
                      </div>
                    )}
                    {friendLookup.status === 'valid' &&
                      friendLookup.user &&
                      !isSelfLookup &&
                      !isAlreadyFriend &&
                      !isAlreadyPendingOutgoing && (
                        <div className="flex items-center gap-2 text-xs text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {friendLookup.user.displayName} (@{friendLookup.user.handle})
                          </span>
                        </div>
                      )}
                    {(friendLookup.status === 'invalid' ||
                      isSelfLookup ||
                      isAlreadyFriend ||
                      isAlreadyPendingOutgoing) && (
                      <div className="flex items-center gap-1.5 text-[11px] text-amber-300">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isSelfLookup
                            ? isAr
                              ? 'لا يمكنك إرسال طلب لنفسك.'
                              : 'Cannot add yourself.'
                            : isAlreadyFriend
                            ? isAr
                              ? 'هذا اللاعب صديقك بالفعل.'
                              : 'Already your friend.'
                            : isAlreadyPendingOutgoing
                            ? isAr
                              ? 'تم إرسال طلب صداقة له بالفعل.'
                              : 'Request already sent.'
                            : isAr
                            ? 'لم يتم العثور على هذا اللاعب.'
                            : 'Player not found.'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Incoming Friend Requests */}
                  {incomingPending.length > 0 && (
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-extrabold text-white flex items-center gap-1.5">
                        <UserCheck className="w-4 h-4 text-[#D4FF00]" />
                        <span>
                          {isAr
                            ? `طلبات صداقة واردة (${incomingPending.length})`
                            : `Incoming Requests (${incomingPending.length})`}
                        </span>
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {incomingPending.map((req) => {
                          const busy = respondingReqId === req.id;
                          return (
                            <div
                              key={req.id}
                              className="bg-[#070811] border border-[#D4FF00]/30 rounded-xl p-3 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate">
                                  {req.fromName}
                                </div>
                                <div className="text-[11px] font-mono-num text-[#22D3EE] truncate">
                                  @{req.fromHandle} · {req.fromPlayerCode}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDecision(req.id, 'accept')}
                                  className="min-h-[32px] px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#070811] text-[11px] font-extrabold flex items-center gap-1"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>{isAr ? 'قبول' : 'Accept'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDecision(req.id, 'decline')}
                                  className="min-h-[32px] px-2.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/15 text-[11px] font-bold"
                                >
                                  {isAr ? 'رفض' : 'Decline'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Automated Player Status & Match Time Messages */}
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-extrabold text-white flex items-center gap-1.5">
                      <Bell className="w-4 h-4 text-[#D4FF00]" />
                      <span>
                        {isAr
                          ? `رسايلك وإشعارات الماتشات (${statusMessages.length})`
                          : `Your Status & Match Messages (${statusMessages.length})`}
                      </span>
                    </h3>
                    {statusMessages.length === 0 ? (
                      <div className="bg-[#070811] border border-white/[0.06] rounded-xl p-4 text-center text-xs text-slate-400">
                        {isAr
                          ? 'بمجرد حجزك في بطولة أو نزول الجدول أو مسح كود الحضور ستظهر رسايلك هنا تلقائياً.'
                          : 'Booking confirmations, schedule readiness, QR check-ins & match-time alerts appear here automatically.'}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {statusMessages.map((msg) => {
                          const isRank1 = msg.kind === 'podium_rank1';
                          const isRank2 = msg.kind === 'podium_rank2';
                          const isRank3 = msg.kind === 'podium_rank3';
                          const isWon = msg.kind === 'match_won';
                          const isLost = msg.kind === 'match_lost';
                          const isQualified = msg.kind === 'qualified';
                          const isTopScorer = msg.kind === 'top_scorer';
                          const isMatchDue = msg.kind === 'match_time';
                          const isTeamReady = msg.kind === 'team_ready';
                          const isPlayerReady = msg.kind === 'player_ready';
                          const isSchedReady = msg.kind === 'schedule_ready';
                          const isBooked = msg.kind === 'booked';

                          const cardBorder = isRank1
                            ? 'border-amber-400/80 bg-gradient-to-br from-amber-400/20 via-yellow-500/10 to-[#070811] shadow-[0_0_24px_rgba(251,191,36,0.16)]'
                            : isRank2
                            ? 'border-slate-300/70 bg-gradient-to-br from-slate-300/20 via-slate-400/10 to-[#070811] shadow-[0_0_20px_rgba(226,232,240,0.12)]'
                            : isRank3
                            ? 'border-orange-500/75 bg-gradient-to-br from-orange-600/20 via-amber-700/10 to-[#070811] shadow-[0_0_20px_rgba(249,115,22,0.14)]'
                            : isTopScorer
                            ? 'border-[#D4FF00]/70 bg-gradient-to-br from-[#D4FF00]/15 via-[#F02E97]/10 to-[#070811]'
                            : isQualified
                            ? 'border-[#22D3EE]/60 bg-[#22D3EE]/12'
                            : isWon
                            ? 'border-emerald-400/60 bg-emerald-500/12'
                            : isLost
                            ? 'border-rose-500/55 bg-rose-500/12'
                            : isMatchDue
                            ? 'border-[#F02E97]/55 bg-[#F02E97]/10'
                            : isTeamReady
                            ? 'border-[#D4FF00]/50 bg-[#D4FF00]/10'
                            : isPlayerReady
                            ? 'border-emerald-500/45 bg-emerald-500/10'
                            : isSchedReady
                            ? 'border-[#22D3EE]/45 bg-[#22D3EE]/10'
                            : 'border-white/[0.1] bg-[#070811]';

                          const Icon = isRank1
                            ? Crown
                            : isRank2
                            ? Medal
                            : isRank3
                            ? Award
                            : isTopScorer
                            ? Flame
                            : isQualified
                            ? TrendingUp
                            : isWon
                            ? Trophy
                            : isLost
                            ? XCircle
                            : isMatchDue
                            ? Clock
                            : isTeamReady
                            ? Flame
                            : isPlayerReady
                            ? ShieldCheck
                            : isSchedReady
                            ? Calendar
                            : isBooked
                            ? Ticket
                            : Bell;

                          const iconColor = isRank1
                            ? 'text-amber-300'
                            : isRank2
                            ? 'text-slate-200'
                            : isRank3
                            ? 'text-orange-400'
                            : isTopScorer
                            ? 'text-[#D4FF00]'
                            : isQualified
                            ? 'text-[#22D3EE]'
                            : isWon
                            ? 'text-emerald-300'
                            : isLost
                            ? 'text-rose-400'
                            : isMatchDue
                            ? 'text-[#F02E97]'
                            : isTeamReady
                            ? 'text-[#D4FF00]'
                            : isPlayerReady
                            ? 'text-emerald-400'
                            : isSchedReady
                            ? 'text-[#22D3EE]'
                            : 'text-[#D4FF00]';

                          const titleColor = isRank1
                            ? 'text-amber-200'
                            : isRank2
                            ? 'text-slate-100'
                            : isRank3
                            ? 'text-orange-200'
                            : isWon
                            ? 'text-emerald-200'
                            : isLost
                            ? 'text-rose-200'
                            : isQualified
                            ? 'text-[#22D3EE]'
                            : isTopScorer
                            ? 'text-[#D4FF00]'
                            : 'text-white';

                          const canOpenSchedule = msg.actionType === 'open_schedule' && Boolean(onOpenSchedule);

                          return (
                            <div
                              key={msg.id}
                              className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${cardBorder}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
                                  <span className={`font-black truncate ${titleColor}`}>
                                    {isAr ? msg.titleAr : msg.titleEn}
                                  </span>
                                </div>
                                {canOpenSchedule ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onOpenSchedule!();
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-[#D4FF00] hover:bg-[#e5ff4d] text-[#070811] text-[10px] font-black shrink-0 transition-colors shadow-sm"
                                  >
                                    {isAr ? 'شوف الجدول بتاعك' : 'View Schedule'}
                                  </button>
                                ) : (
                                  msg.tournamentId &&
                                  onOpenTournament && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        onOpenTournament(msg.tournamentId!);
                                      }}
                                      className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-bold text-[#D4FF00] shrink-0 transition-colors"
                                    >
                                      {isAr ? 'عرض' : 'Open'}
                                    </button>
                                  )
                                )}
                              </div>
                              <p className="text-slate-200 leading-relaxed">
                                {isAr ? msg.bodyAr : msg.bodyEn}
                              </p>
                              {msg.metaLabel && (
                                <div
                                  className={`text-[11px] font-mono-num font-bold ${
                                    isRank1
                                      ? 'text-amber-300'
                                      : isRank2
                                      ? 'text-slate-200'
                                      : isRank3
                                      ? 'text-orange-300'
                                      : isLost
                                      ? 'text-rose-300'
                                      : isWon
                                      ? 'text-emerald-300'
                                      : 'text-[#22D3EE]'
                                  }`}
                                >
                                  {msg.metaLabel}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
