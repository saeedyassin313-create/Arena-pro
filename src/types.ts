export type GameSlug = 'ctr' | 'fc27' | 'custom';

export type ActiveView =
  | 'home'
  | 'games'
  | 'tournaments'
  | 'profile'
  | 'admin';

export type MatchFormatTag = '1v1' | '2v2' | '4v4';

export interface GameInfo {
  slug: GameSlug;
  nameAr: string;
  nameEn: string;
  modeLabel: string;
  scoringSystem: string;
  teamSize: number;
  imageUrl: string;
  activePlayersCount: number;
  summary: string;
  rulesHighlights: string[];
  updatedAtMs?: number;
}

export interface TeamRosterMember {
  name: string;
  username?: string;
  role?: string;
}

export type FeeStatus = 'pending' | 'paid' | 'waived';

export type PaymentMethod = 'cash' | 'instapay' | 'vodafone_cash' | 'fawaterak' | 'sha7nawy' | 'free';

export type FeeVerificationState =
  | 'unverified'
  | 'under_review'
  | 'auto_verified'
  | 'admin_verified'
  | 'rejected';

export interface PaymentProofVerificationResult {
  verdict: 'auto_verified' | 'needs_review' | 'mismatch' | 'duplicate';
  reasonAr: string;
  verifiedTokenId?: string;
  detectedMethod?: PaymentMethod;
  detectedAmount?: number;
  extractedRef?: string;
  recipientMatched?: boolean;
  amountMatched?: boolean;
}

export type PaymentCoverageMode = 'full_team' | 'self_only' | 'solo';

export interface BracketParticipant {
  id: string;
  name: string;
  teamName?: string;
  username: string;
  email?: string;
  hasEmail?: boolean;
  teammateUsername?: string;
  rosterMembers?: TeamRosterMember[];
  registeredByUid?: string;
  groupName: string;
  seed: number;
  gameId: string;
  isTeam: boolean;
  checkedInHandles?: string[];
  feeStatus?: FeeStatus;
  paymentMethod?: PaymentMethod;
  paymentRef?: string;
  payerName?: string;
  payerPhone?: string;
  paymentCoverage?: PaymentCoverageMode;
  feeConfirmedAt?: string;
  feeVerificationState?: FeeVerificationState;
  feeVerificationNote?: string;
  feeRejectionReason?: string;
  paymentProofUrl?: string;
  paymentProofSubmittedAt?: string;
  invoiceId?: string;
  invoiceRef?: string;
  invoiceCreatedAt?: string;
  invoiceExpiresAt?: string;
  appliedDiscountCode?: string;
  appliedDiscountPercent?: number;
  isDummy?: boolean;
}

export interface InvoiceDetails {
  invoiceId: string;
  invoiceRef: string;
  tournamentId: string;
  tournamentTitle: string;
  gameName: string;
  venueName: string;
  modeTag: MatchFormatTag;
  participantId: string;
  customerName: string;
  username: string;
  maskedEmail?: string;
  groupName: string;
  entryFee: string;
  amountNumeric: number;
  feePaymentNote?: string;
  officialTransferNumber: string;
  feeStatus: FeeStatus;
  feeVerificationState: FeeVerificationState;
  feeVerificationNote?: string;
  feeRejectionReason?: string;
  paymentMethod?: PaymentMethod;
  paymentRef?: string;
  payerName?: string;
  payerPhone?: string;
  paymentCoverage?: PaymentCoverageMode;
  bookingConfirmed?: boolean;
  hasProofImage?: boolean;
  invoiceCreatedAt: string;
  invoiceExpiresAt: string;
  paymentProofSubmittedAt?: string;
  feeConfirmedAt?: string;
  appliedDiscountCode?: string;
  appliedDiscountPercent?: number;
}

export interface BracketMatch {
  id: string;
  roundIndex: number;
  matchNumber: number;
  groupName: string;
  seatA?: number;
  seatB?: number;
  tieIndex?: number;
  isThirdPlace?: boolean;
  leg?: 'ذهاب' | 'عودة' | 'مباراة واحدة';
  scheduledAt?: string;
  scheduledAtMs?: number;
  scheduledDate?: string;
  scheduledTime?: string;
  scheduledPeriod?: 'صباحاً' | 'الضهر' | 'العصر' | 'مساءً';
  scheduledDay?: string;
  pairKey?: string;
  participantA: BracketParticipant | null;
  participantB: BracketParticipant | null;
  scoreA: number | null;
  scoreB: number | null;
  penaltyA?: number | null;
  penaltyB?: number | null;
  decidedByPenalties?: boolean;
  winnerId: string | null;
  tieWinnerId?: string | null;
  status: 'upcoming' | 'live' | 'pending_review' | 'completed';
}

export interface BracketRound {
  roundIndex: number;
  nameAr: string;
  matches: BracketMatch[];
}

export interface Tournament {
  id: string;
  title: string;
  gameSlug: GameSlug;
  customGameName?: string;
  modeTag: MatchFormatTag;
  formatLabel: string;
  venueName: string;
  prizePool: string;
  entryFee?: string;
  feePaymentNote?: string;
  maxSlots: 4 | 8 | 16 | 32 | 64;
  registeredCount: number;
  registrationOpen: boolean;
  resultsEntryOpen?: boolean;
  lastAiMatchupSummary?: string;
  status: 'open' | 'ongoing' | 'completed';
  isFeatured: boolean;
  entryType: 'solo' | 'team';
  rules: string[];
  winnerName: string | null;
  rounds: BracketRound[];
  updatedAtMs?: number;
}

export interface GroupStandingRow {
  participant: BracketParticipant;
  groupName: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
}

export interface ResultSubmission {
  id: string;
  tournamentId: string;
  tournamentTitle: string;
  matchId: string;
  matchLabel: string;
  submittedBy: string;
  submittedByUid?: string;
  claimedWinnerId: string;
  claimedWinnerName: string;
  scoreA: number;
  scoreB: number;
  screenshotUrl: string;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
}

export interface GameIdsMap {
  ctr?: string;
  pool8?: string;
  fc27: string;
}

export interface TeamMember {
  id: string;
  uid?: string;
  name: string;
  role: string;
  handle: string;
  verified: boolean;
  isOnline?: boolean;
  lastActiveAt?: string;
}

export interface TeamClan {
  id: string;
  name: string;
  tag: string;
  inviteCode: string;
  captainName: string;
  members: TeamMember[];
}

export interface PlayerProfile {
  id: string;
  playerCode: string;
  displayName: string;
  handle: string;
  email?: string;
  photoURL?: string;
  isGoogleSignedIn?: boolean;
  onboardingCompleted?: boolean;
  city: string;
  whatsappNumber?: string;
  phoneOrDiscord: string;
  gameIds: GameIdsMap;
  registeredTournamentIds: string[];
  lastActiveAt?: string;
}

export interface AdminPlayerSummary {
  id: string;
  displayName: string;
  handle: string;
  playerCode: string;
  email: string;
  whatsappNumber: string;
  city: string;
  onboardingCompleted?: boolean;
  updatedAt?: string;
  tournamentsCount?: number;
}

export interface LiveFeedItem {
  id: string;
  tournamentId: string;
  tournamentTitle: string;
  gameName: string;
  roundName: string;
  matchNumber: number;
  groupName: string;
  participantAName: string;
  participantBName: string;
  scoreA: number;
  scoreB: number;
  winnerName: string;
  approvedAt: string;
}

export interface ScheduledFixtureMatchItem {
  matchId: string;
  matchNumber: number;
  roundName: string;
  groupName: string;
  leg?: BracketMatch['leg'];
  teamAName: string;
  teamBName: string;
  opponentName: string;
  scheduledAt: string;
  scheduledDate?: string;
  scheduledTime?: string;
  scheduledPeriod?: BracketMatch['scheduledPeriod'];
  scheduledDay?: string;
  scheduledAtMs?: number;
  status: BracketMatch['status'];
  isNextUpcoming?: boolean;
}

export interface PlayerNotification {
  id: string;
  tournamentId: string;
  tournamentTitle: string;
  participantId: string;
  recipientName: string;
  recipientEmail?: string;
  recipientHandle?: string;
  recipientUid?: string;
  groupName: string;
  matchId?: string;
  matchLabel?: string;
  opponentName?: string;
  scheduledAt: string;
  subject: string;
  message: string;
  fixtures?: ScheduledFixtureMatchItem[];
  deliveryStatus: 'sent' | 'not_configured' | 'no_email' | 'failed';
  deliveryNote: string;
  createdAt: string;
}

export interface FriendChatMessage {
  id: string;
  clientMsgId?: string;
  channelId: string;
  senderUid: string;
  senderHandle: string;
  senderName: string;
  recipientUid: string;
  recipientHandle: string;
  text: string;
  createdAt: string;
  readBy?: string[];
}

export interface FriendRequest {
  id: string;
  fromUid: string;
  fromHandle: string;
  fromName: string;
  fromPlayerCode: string;
  toUid: string;
  toHandle: string;
  toName: string;
  toPlayerCode: string;
  role?: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: string;
  respondedAt?: string;
}

export interface ConfirmedBookingRecord {
  bookingId: string;
  tournamentId: string;
  tournamentTitle: string;
  participantId: string;
  customerName: string;
  username: string;
  groupName: string;
  amountNumeric: number;
  currency: string;
  paymentMethod: PaymentMethod;
  fawaterakInvoiceId?: string | number;
  fawaterakInvoiceKey?: string;
  sha7nawyTransactionId?: string;
  referenceNumber?: string;
  confirmedAt: string;
}

export interface FriendFeeDue {
  id: string;
  tournamentId: string;
  tournamentTitle: string;
  participantId: string;
  invoiceId?: string;
  invoiceRef?: string;
  captainUid: string;
  captainName: string;
  captainHandle: string;
  debtorUid?: string;
  debtorHandle: string;
  debtorName: string;
  amountNumeric: number;
  currency: string;
  status: 'pending' | 'paid';
  createdAt: string;
  paidAt?: string;
  paidByPhone?: string;
  paidByName?: string;
  paymentMethod?: PaymentMethod;
  paymentRef?: string;
}

export interface PaymentLogRecord {
  id: string;
  orderId?: string;
  reference?: string;
  invoiceId?: string;
  invoiceRef?: string;
  tournamentId?: string;
  tournamentTitle: string;
  participantId?: string;
  uid?: string;
  payerName: string;
  payerUsername?: string;
  payerPhone: string;
  beneficiaryHandles?: string[];
  beneficiaryUids?: string[];
  amountNumeric: number;
  currency: string;
  paymentMethod: PaymentMethod;
  walletSubMethod?: 'vf_cash' | 'or_cash' | 'et_cash';
  coverageMode?: 'full_team' | 'self_only' | 'solo' | 'friend_due';
  status: 'paid' | 'under_review' | 'pending' | 'failed';
  invoiceTitle: string;
  bookingConfirmed: boolean;
  createdAt: string;
  confirmedAt?: string;
}

export interface DiscountCodeRecord {
  id: string;
  code: string;
  discountPercent: number;
  maxUses?: number | null;
  usedCount: number;
  active: boolean;
  tournamentId?: string | null;
  note?: string;
  createdAt: string;
  createdBy?: string;
}

export interface PlatformState {
  schemaVersion?: number;
  games: GameInfo[];
  tournaments: Tournament[];
  submissions: ResultSubmission[];
  liveFeed: LiveFeedItem[];
  notifications?: PlayerNotification[];
  friendMessages?: FriendChatMessage[];
  friendRequests?: FriendRequest[];
  friendsByUid?: Record<string, TeamMember[]>;
  isViewerAdmin?: boolean;
  profile: PlayerProfile;
  profilesByUid?: Record<string, PlayerProfile>;
  activityByHandle?: Record<string, string>;
  team: TeamClan;
  adminHandles: string[];
  emailServiceConfigured?: boolean;
  fawaterakConfigured?: boolean;
  sha7nawyConfigured?: boolean;
  confirmedBookings?: ConfirmedBookingRecord[];
  paymentLogs?: PaymentLogRecord[];
  pendingDues?: FriendFeeDue[];
  friendDues?: FriendFeeDue[];
  discountCodes?: DiscountCodeRecord[];
  maintenanceMode?: boolean;
  maintenanceUpdatedAtMs?: number;
  maintenanceEndsAtMs?: number;
  maintenanceDurationMs?: number;
  maintenanceShowPacman?: boolean;
}
