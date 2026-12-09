import type { StatementLineStatus, StatementMapping, StatementMatchKind } from '@azza/shared';
import type {
  BatchStatus,
  CourseLevel,
  CourseStatus,
  CourseType,
  DisplayCurrency,
  EarningStatus,
  EnrollmentStatus,
  HandQueueEvent,
  Locale,
  MarketingChannel,
  OrderStatus,
  PaymentMethod,
  PayoutRunStatus,
  PayoutStatus,
  Role,
  SessionLanguage,
  SessionStatus,
  SubscriptionPlan,
  SubscriptionStatus,
} from '@azza/shared';

/**
 * Response shapes of the Azza API, derived from what the API services/repositories actually return
 * (dates arrive as ISO strings). Resource modules unwrap `{ items }` envelopes where a screen only needs the list.
 */
export type ISODate = string;
export type CoverStyle = 'sun' | 'sky' | 'sage' | 'peach';

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface Items<T> {
  items: T[];
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  locale: Locale;
  timezone: string;
  displayCurrency: DisplayCurrency;
  phone?: string | null;
  image?: string | null;
  emailVerified?: boolean;
  banned?: boolean;
  createdAt?: ISODate;
}

export interface Me extends User {
  counts: { activeEnrollments: number; unreadNotifications: number; teachingBatches: number; upcomingSessions: number };
}

export interface PersonRef {
  id: string;
  name: string;
  image?: string | null;
  email?: string;
}

export interface CourseModule {
  id: string;
  courseId: string;
  order: number;
  titleEn: string;
  titleAr: string | null;
  descriptionEn: string | null;
  descriptionAr: string | null;
  /** Lesson titles (the public syllabus preview); bodies come from `learningApi.lessons`. */
  lessons?: Array<{ id: string; order: number; titleEn: string; titleAr: string | null }>;
}

/** Managed course category, as embedded on a course (`categoryRef`). */
export interface CategoryRef {
  slug: string;
  nameEn: string;
  nameAr: string | null;
  /** A lucide icon name (kebab-case), e.g. `book-open`. */
  icon: string | null;
  /** Uploaded picture (admin-managed); the icon is the fallback. */
  imageUrl?: string | null;
}

/** GET /categories item. `courseCount` = published courses. */
export interface Category extends CategoryRef {
  order: number;
  active: boolean;
  courseCount: number;
}

export interface CourseFaq {
  qEn: string;
  aEn: string;
  qAr?: string;
  aAr?: string;
}

export interface Course {
  id: string;
  slug: string;
  titleEn: string;
  titleAr: string | null;
  descriptionEn: string;
  descriptionAr: string | null;
  /** Category slug; show `categoryRef` names to people. */
  category: string;
  categoryRef: CategoryRef | null;
  level: CourseLevel;
  coverStyle: CoverStyle | string;
  /** `/media/...` path or absolute URL; null = typographic cover. Resolve with `mediaUrl`. */
  coverImageUrl: string | null;
  /** Uploaded video URL, or a YouTube / Vimeo / direct https link; null = none. Classify with `parseCourseVideoUrl`. */
  introVideoUrl: string | null;
  /** "From" price: the lowest price among open (ENROLLING/FULL/RUNNING) batches; null when none. */
  priceFils: number | null;
  /** LIVE = batches and live sessions; RECORDED = lessons on a monthly or yearly plan. Fixed at creation. */
  type: CourseType;
  /** RECORDED only, before VAT, in fils of AED; null on LIVE courses. */
  monthlyPriceFils: number | null;
  yearlyPriceFils: number | null;
  /** The same plan prices with VAT, as the learner pays them; shown to learners. Null/absent = fall back to the pre-VAT price. */
  monthlyTotalFils?: number | null;
  yearlyTotalFils?: number | null;
  /** The one lesson anyone can watch without a plan; null = none. */
  previewLessonId: string | null;
  appleProducts: { monthly: string | null; yearly: string | null } | null;
  /** Result of the last App Store product sync (admin). Absent or null = never synced. */
  appleSyncStatus?: AppleSyncStatus | null;
  appleSyncedAt?: ISODate | null;
  /** Per-course override of the teacher's cut (percent); null = the platform default. Admin-facing. */
  teacherCutPercent?: number | null;
  outcomesEn: string[];
  outcomesAr: string[];
  requirementsEn: string[];
  requirementsAr: string[];
  audienceEn: string[];
  audienceAr: string[];
  faq: CourseFaq[];
  /** Position on the featured rail; null = not featured. */
  featuredRank: number | null;
  /** Average of visible reviews (0 when none). */
  ratingAvg: number;
  ratingCount: number;
  status: CourseStatus;
  /** Teacher who proposed the course; null for admin-made courses. */
  createdById: string | null;
  /** Admin's note when a proposal was sent back; cleared on approval. */
  reviewNote: string | null;
  submittedAt: ISODate | null;
  modules: CourseModule[];
  createdAt: ISODate;
  updatedAt: ISODate;
}

/** A bank transfer waiting on the learner or on us (first payment or a renewal). */
export interface PendingTransferPayment {
  id: string;
  reference: string;
  amountFils: number;
  status: 'AWAITING_RECEIPT' | 'AWAITING_REVIEW' | 'REJECTED';
  expiresAt: ISODate | null;
  /** Our note when a transfer was rejected. */
  reviewNote: string | null;
  /** The account to pay into, when the API sends it. */
  bankAccount?: BankAccount | null;
}

/** A subscription row on `GET /me/subscriptions`. */
export interface MySubscription {
  id: string;
  course: { id: string; slug: string; titleEn: string; titleAr: string | null; coverImageUrl: string | null };
  plan: SubscriptionPlan;
  provider: 'STRIPE' | 'APPLE' | 'BANK_TRANSFER';
  status: SubscriptionStatus;
  currentPeriodEnd: ISODate | null;
  cancelAtPeriodEnd: boolean;
  priceFils: number;
  hasAccess: boolean;
  /** Bank-transfer rows only (API Task 6b); absent until then. */
  pendingPayment?: PendingTransferPayment | null;
}

/** `GET /courses/:slug`. */
export type CourseDetail = Course;

export type CourseRef = Pick<Course, 'id' | 'slug' | 'titleEn' | 'titleAr' | 'coverStyle' | 'coverImageUrl'>;

export interface ScheduleRule {
  id: string;
  batchId: string;
  weekdays: number[];
  startTime: string;
  durationMin: number;
  sessionCount: number;
  skipDates: string[];
}

/** GET /batches item. */
export interface BatchSummary {
  id: string;
  code: string;
  courseId: string;
  teacherId: string;
  capacity: number;
  language: SessionLanguage;
  timezone: string;
  /** Seat price; pricing lives on the batch. */
  priceFils: number;
  waitlistEnabled: boolean;
  minStudents: number;
  enrollmentOpensOn: ISODate | null;
  enrollmentClosesOn: ISODate | null;
  status: BatchStatus;
  /** Admin's note when a teacher's proposal was sent back. */
  reviewNote: string | null;
  submittedAt: ISODate | null;
  startsOn: ISODate;
  endsOn: ISODate;
  createdAt: ISODate;
  updatedAt: ISODate;
  course: CourseRef & Pick<Course, 'priceFils' | 'category'>;
  teacher: PersonRef;
  schedule: ScheduleRule | null;
  /** `enrollments` = ACTIVE enrollments */
  _count: { enrollments: number; sessions: number };
}

export interface AgendaItem {
  minute: number;
  label: string;
}

export interface LiveSession {
  id: string;
  batchId: string;
  number: number;
  title: string;
  agenda: AgendaItem[] | null;
  notes: string | null;
  startsAt: ISODate;
  endsAt: ISODate;
  status: SessionStatus;
  movedFrom: ISODate | null;
  moveReason: string | null;
  hostId: string | null;
  roomName: string;
  startedAt: ISODate | null;
  endedAt: ISODate | null;
  recordingUrl: string | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

/** GET /batches/:id */
export interface BatchDetail extends BatchSummary {
  sessions: LiveSession[];
  seatsTaken: number;
  seatsLeft: number;
}

export type ClassroomRole = 'host' | 'student' | 'observer';

/** GET /sessions/:id */
export interface SessionDetail extends LiveSession {
  host: PersonRef | null;
  batch: Pick<BatchSummary, 'id' | 'code' | 'teacherId' | 'timezone' | 'language' | 'status'> & {
    course: CourseRef;
    teacher: PersonRef;
  };
  materials: Material[];
  assignments: Assignment[];
  myRole: ClassroomRole | null;
}

/** Session as returned by /me/schedule — with enough batch context to render a slate row. */
export interface ScheduleItem extends LiveSession {
  batch: Pick<BatchSummary, 'id' | 'code' | 'timezone' | 'language'> & { course: CourseRef; teacher: PersonRef };
}

export interface ScheduleResponse {
  from: ISODate;
  to: ISODate;
  items: ScheduleItem[];
}

export interface SchedulePreview {
  sessions: Array<{ number: number; localDate: string; startsAt: ISODate; endsAt: ISODate }>;
  skipped: string[];
  endsOn: string;
  conflicts: Array<{ sessionNumber: number; localDate: string; withBatch: string }>;
}

/** GET /me/enrollments item. */
export interface Enrollment {
  id: string;
  userId: string;
  batchId: string;
  status: EnrollmentStatus;
  createdAt: ISODate;
  updatedAt: ISODate;
  batch: Pick<BatchSummary, 'id' | 'code' | 'status' | 'language' | 'timezone' | 'startsOn' | 'endsOn' | 'capacity'> & {
    course: CourseRef & { category: string };
    teacher: PersonRef;
    schedule: Pick<ScheduleRule, 'weekdays' | 'startTime' | 'durationMin' | 'sessionCount'> | null;
  };
  latestOrder: Pick<Order, 'id' | 'reference' | 'status' | 'method' | 'totalFils' | 'expiresAt' | 'createdAt'> | null;
  nextSession: Pick<LiveSession, 'id' | 'number' | 'title' | 'startsAt' | 'endsAt' | 'status'> | null;
  progress: { sessionsDone: number; sessionsTotal: number; sessionsAttended: number; percent: number };
}

/** GET /batches/:id/enrollments item (admin). */
export interface BatchEnrollment {
  id: string;
  userId: string;
  batchId: string;
  status: EnrollmentStatus;
  createdAt: ISODate;
  updatedAt: ISODate;
  user: PersonRef & { email: string };
  orders: Array<Pick<Order, 'id' | 'reference' | 'method' | 'status' | 'totalFils' | 'refundedFils' | 'paidAt' | 'createdAt'>>;
}

export interface RosterEntry {
  enrollmentId: string;
  enrolledAt: ISODate;
  user: PersonRef & { email: string; phone: string | null; locale: Locale };
  sessionsAttended: number;
  /** ENDED sessions this student attended (for the per-session grid). */
  attendedSessionIds: string[];
  secondsAttended: number;
  /** `null` before the first session has ended. */
  attendancePercent: number | null;
}

/** GET /batches/:id/roster */
export interface Roster {
  batchId: string;
  endedSessions: number;
  averageAttendancePercent: number | null;
  items: RosterEntry[];
}

export type SessionRef = Pick<LiveSession, 'id' | 'number' | 'title'>;

export interface Material {
  id: string;
  batchId: string;
  sessionId: string | null;
  title: string;
  url: string;
  kind: 'SLIDES' | 'FILE' | 'LINK' | 'VIDEO';
  createdAt: ISODate;
  session?: SessionRef | null;
}

export interface Assignment {
  id: string;
  batchId: string;
  sessionId: string | null;
  title: string;
  description: string;
  dueAt: ISODate;
  maxScore: number;
  createdAt: ISODate;
  session?: SessionRef | null;
  submissionCount?: number;
  /** Only for students: their own submission. */
  mySubmission?: Submission | null;
}

/** A file stored by `POST /assignments/:id/submission/file` or `POST /batches/:id/materials/file`. */
export interface UploadedFile {
  url: string;
  name: string;
  size: number;
  type: string;
}

export interface Submission {
  id: string;
  assignmentId: string;
  userId: string;
  url: string | null;
  text: string | null;
  /** Attached files (`[]` when none). */
  files?: UploadedFile[];
  score: number | null;
  feedback: string | null;
  submittedAt: ISODate;
  gradedAt: ISODate | null;
  late?: boolean;
  user?: PersonRef;
}

/** GET /me/recordings item. */
export interface Recording {
  id: string;
  number: number;
  title: string;
  startsAt: ISODate;
  endedAt: ISODate | null;
  recordingUrl: string;
  batch: { id: string; code: string; course: Pick<Course, 'id' | 'titleEn' | 'titleAr' | 'coverStyle' | 'coverImageUrl'> };
}

export interface Notification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  readAt: ISODate | null;
  createdAt: ISODate;
  data?: Record<string, string> | null;
}

export interface NotificationPage extends Paged<Notification> {
  unread: number;
}

export interface JoinTicket {
  serverUrl: string;
  token: string;
  roomName: string;
  role: ClassroomRole;
  canPublish: boolean;
  sessionStatus: SessionStatus;
}

/** The host has a waiting room on: the student waits for `waiting:admitted`, then joins again. */
export interface WaitingTicket {
  waiting: true;
  role: ClassroomRole;
  sessionStatus: SessionStatus;
}

export const isWaitingTicket = (t: JoinTicket | WaitingTicket): t is WaitingTicket => 'waiting' in t && t.waiting === true;

export interface ChatMessage {
  id: string;
  sessionId: string;
  userId?: string;
  user: { id: string; name: string; role: string; image?: string | null };
  body: string;
  pinned?: boolean;
  createdAt: ISODate;
}

export type HandQueue = HandQueueEvent;

export interface AttendanceRow {
  user: PersonRef;
  attended: boolean;
  firstJoinedAt: ISODate | null;
  lastLeftAt: ISODate | null;
  seconds: number;
  joins: number;
}

/** GET /sessions/:id/attendance */
export interface AttendanceReport {
  sessionId: string;
  total: number;
  present: number;
  percent: number;
  items: AttendanceRow[];
}

// ---------- Money ----------
/** One currency in GET /currencies (enabled only) and GET /admin/currencies (all). */
export interface Currency {
  code: string;
  nameEn: string;
  nameAr: string;
  symbol: string | null;
  decimals: number;
  ratePerAed: number;
  sortOrder: number;
}

/** GET /currencies: the display currencies people can pick, AED is always the base. */
export interface CurrencyList {
  base: 'AED';
  items: Currency[];
}

export interface AdminCurrency extends Currency {
  enabled: boolean;
  updatedAt: ISODate;
}

export interface CurrencyInput {
  code: string;
  nameEn: string;
  nameAr: string;
  symbol?: string | null;
  decimals: number;
  ratePerAed: number;
  enabled?: boolean;
  sortOrder?: number;
}

export type CurrencyPatch = Partial<Omit<CurrencyInput, 'code'>>;

export interface Quote {
  subtotalFils: number;
  discountFils: number;
  vatFils: number;
  totalFils: number;
  couponCode: string | null;
  display: { currency: DisplayCurrency; amount: number; rate: number };
}

export interface BankAccount {
  id: string;
  bankName: string;
  accountName: string;
  iban: string;
  swift: string;
  branch: string | null;
  instructions: string | null;
  currency: 'AED';
  active: boolean;
  sortOrder: number;
}

export interface Order {
  id: string;
  reference: string;
  enrollmentId: string;
  userId: string;
  method: PaymentMethod;
  status: OrderStatus;
  subtotalFils: number;
  discountFils: number;
  vatFils: number;
  totalFils: number;
  receivedFils: number | null;
  refundedFils: number;
  feeFils: number;
  displayCurrency: DisplayCurrency;
  fxRate: number;
  couponCode: string | null;
  bankAccountId: string | null;
  /** Lists include `{ id, bankName, iban }`; GET /orders/:id includes the full account. */
  bankAccount: (Pick<BankAccount, 'id' | 'bankName' | 'iban'> & Partial<BankAccount>) | null;
  receiptUrl: string | null;
  receiptUploadedAt: ISODate | null;
  expiresAt: ISODate | null;
  verifiedAt: ISODate | null;
  rejectionReason: string | null;
  paidAt: ISODate | null;
  createdAt: ISODate;
  updatedAt: ISODate;
  user: PersonRef & { email: string };
  verifiedBy: { id: string; name: string } | null;
  enrollment: {
    id: string;
    status: EnrollmentStatus;
    batch: { id: string; code: string; course: Pick<Course, 'id' | 'titleEn' | 'titleAr'> };
  };
}

/** Order as created by POST /checkout (no relations). */
export type CreatedOrder = Omit<Order, 'user' | 'verifiedBy' | 'enrollment' | 'bankAccount'>;

export interface EnrollmentRecord {
  id: string;
  userId: string;
  batchId: string;
  status: EnrollmentStatus;
  createdAt: ISODate;
}

export type CheckoutResult =
  /** STRIPE / TABBY: redirect to the hosted page; the order turns PAID only once the API confirmed the payment. */
  | { waitlisted: false; order: CreatedOrder; enrollment: EnrollmentRecord; quote: Quote; checkoutUrl: string }
  | { waitlisted: false; order: CreatedOrder; enrollment: EnrollmentRecord; quote: Quote; bankAccount: BankAccount; reference: string; expiresAt: ISODate }
  | { waitlisted: true; enrollment: EnrollmentRecord };

export type CouponStatus = 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'PAUSED' | 'EXHAUSTED';

export interface Coupon {
  id: string;
  code: string;
  percentOff: number | null;
  amountOffFils: number | null;
  maxRedemptions: number | null;
  redemptions: number;
  perUserLimit: number | null;
  minOrderFils: number | null;
  startsOn: ISODate | null;
  expiresOn: ISODate | null;
  /** Pause switch. */
  active: boolean;
  stackable: boolean;
  courseId: string | null;
  batchId: string | null;
  course: { id: string; titleEn: string; titleAr: string | null } | null;
  batch: { id: string; code: string; course: { id: string; titleEn: string; titleAr: string | null } } | null;
  /** Derived server-side. */
  status: CouponStatus;
  createdAt: ISODate;
}

export interface CouponUsage {
  coupon: { id: string; code: string; redemptions: number; maxRedemptions: number | null };
  totalDiscountFils: number;
  items: Array<{
    id: string;
    createdAt: ISODate;
    discountFils: number;
    student: { id: string; name: string; email: string };
    /** The seat order, or the plan payment by bank transfer. */
    order: { id: string; reference: string; totalFils: number };
    /** Set for a plan payment (no batch). */
    plan: 'MONTHLY' | 'YEARLY' | null;
    batch: { id: string; code: string; courseTitleEn: string; courseTitleAr: string | null } | null;
    course: { titleEn: string; titleAr: string | null } | null;
  }>;
}

// ---------- Earnings & payouts ----------
export interface EarningsBatch {
  batchId: string;
  code: string;
  status: BatchStatus;
  course: { id: string; titleEn: string; titleAr: string | null };
  startsOn: ISODate;
  endsOn: ISODate;
  activeStudents: number;
  sessionCount: number;
  sessionsDelivered: number;
  grossFils: number;
  refundsFils: number;
  vatFils: number;
  feesFils: number;
  /** gross − refunds − VAT − fees */
  netRevenueFils: number;
  perSessionFils: number;
  earnedFils: number;
  projectedTotalFils: number;
}

export interface LedgerEntry {
  id: string;
  kind: 'SESSION' | 'REFUND_ADJUSTMENT' | 'TRUE_UP' | 'BONUS' | 'DEDUCTION' | string;
  amountFils: number;
  status: EarningStatus;
  availableAt: ISODate;
  createdAt: ISODate;
  note: string | null;
  payoutId: string | null;
  /** Null on recorded-course (subscription) earnings. */
  batch: { id: string; code: string; course: { titleEn: string; titleAr: string | null } } | null;
  /** Recorded-course earnings carry the course instead of a batch. */
  course: { id: string; titleEn: string; titleAr: string | null } | null;
  session: { id: string; number: number; title: string; endedAt: ISODate | null } | null;
}

/** GET /teacher/earnings */
export interface EarningsSummary {
  summary: {
    earnedThisMonthFils: number;
    scheduledRestOfMonthFils: number;
    availableFils: number;
    pendingFils: number;
    lifetimePaidFils: number;
    nextPayout: { expectedOn: string; estimatedFils: number };
  };
  batches: EarningsBatch[];
  /** Recorded (subscription) earnings, grouped by course. */
  courses: Array<{ courseId: string; titleEn: string; titleAr: string | null; earnedFils: number }>;
  ledger: LedgerEntry[];
}

export interface TeacherBankDetails {
  id: string;
  userId: string;
  bankName: string;
  accountHolder: string;
  iban: string;
  swift: string;
  verified: boolean;
  verifiedAt: ISODate | null;
  /** Stripe Connect connected account for provider payouts (admin-set). */
  stripeAccountId?: string | null;
  updatedAt: ISODate;
}

export interface Payout {
  id: string;
  runId: string;
  teacherId: string;
  amountFils: number;
  adjustmentsFils: number;
  /** amountFils + adjustmentsFils */
  totalFils: number;
  status: PayoutStatus;
  holdReason: string | null;
  transferReference: string | null;
  paidAt: ISODate | null;
  createdAt: ISODate;
  /** Payout provider (e.g. "stripe_connect") once sent through it. */
  provider?: string | null;
  providerTransferId?: string | null;
  providerStatus?: 'PENDING' | 'IN_TRANSIT' | 'PAID' | 'FAILED' | null;
  providerFailureReason?: string | null;
  providerAttempts?: number;
}

/** GET /admin/payout-provider */
export interface PayoutProviderInfo {
  enabled: boolean;
  name: string | null;
  label: string | null;
}

/** GET /teacher/payouts item. */
export interface TeacherPayout extends Payout {
  run: { id: string; periodStart: ISODate; periodEnd: ISODate; status: PayoutRunStatus };
}

/** Payout inside GET /admin/payout-runs/:id */
export interface RunPayout extends Payout {
  teacher: PersonRef & { email: string; bankDetails: TeacherBankDetails | null };
  _count: { earnings: number };
  /** Recorded-course lines that make up this payout. */
  courses?: Array<{ courseId: string; titleEn: string; titleAr: string | null; amountFils: number }>;
}

interface PayoutRunBase {
  id: string;
  periodStart: ISODate;
  periodEnd: ISODate;
  status: PayoutRunStatus;
  approvedAt: ISODate | null;
  paidAt: ISODate | null;
  createdAt: ISODate;
}

/** GET /admin/payout-runs item. */
export interface PayoutRun extends PayoutRunBase {
  _count: { payouts: number };
  totalFils: number;
  readyFils: number;
  heldCount: number;
}

/** GET /admin/payout-runs/:id */
export interface PayoutRunDetail extends PayoutRunBase {
  payouts: RunPayout[];
  /** Who created, adjusted, approved, exported and paid the run, oldest first. */
  audit?: Array<{ id: string; action: string; actorId: string | null; actorName: string | null; createdAt: ISODate; data: Record<string, unknown> }>;
  totals: { totalFils: number; readyFils: number; [k: string]: number };
}

// ---------- Admin ----------
export type DashboardAlertType = 'TRANSFERS_TO_VERIFY' | 'SEAT_HOLDS_EXPIRING' | 'TEACHER_BANK_UNVERIFIED' | 'PAYOUTS_HELD';

export interface DashboardSession {
  id: string;
  number: number;
  title: string;
  status: SessionStatus;
  startsAt: ISODate;
  endsAt: ISODate;
  movedFrom: ISODate | null;
  batch: { id: string; code: string; course: { titleEn: string }; teacher: { id: string; name: string } };
}

/** GET /admin/dashboard */
export interface AdminDashboard {
  date: string;
  liveRooms: number;
  sessionsToday: { count: number; items: DashboardSession[] };
  activeBatches: number;
  seats: { held: number; capacity: number; filledPercent: number };
  revenueMonth: { grossFils: number; refundedFils: number; vatFils: number; appleVatFils?: number; netFils: number; orders: number };
  alerts: Array<{ type: DashboardAlertType; severity: 'info' | 'warning'; count: number }>;
}

export interface LiveRoomStat {
  session: {
    id: string;
    number: number;
    title: string;
    status: SessionStatus;
    roomName: string;
    startsAt: ISODate;
    endsAt: ISODate;
    startedAt: ISODate | null;
    batch: {
      id: string;
      code: string;
      capacity: number;
      course: { titleEn: string; titleAr: string | null };
      teacher: { id: string; name: string };
      _count: { enrollments: number };
    };
  };
  roomName: string;
  participants: number;
  recording: boolean;
  roomOpen: boolean;
  roomCreatedAt: ISODate | null;
}

/** GET /admin/live-rooms */
export interface LiveRooms {
  items: LiveRoomStat[];
  orphanRooms: Array<{ name: string; numParticipants: number }>;
  at: string;
}

/** GET /admin/settings */
/** GET/PUT /admin/settings/cuts: the teacher's default share, in percent. */
export interface PlatformCuts {
  liveCutPercent: number;
  recordedCutPercent: number;
}

export type { RuleSettingsInput, ContactSettingsInput, SiteSettings, TeachingTerms, SocialNetwork as SocialKey } from '@azza/shared';
export type PlatformSettings = import('@azza/shared').AdminSettings;
export type RuleKey = keyof import('@azza/shared').RuleSettings;

export interface AdminUser extends User {
  _count: { enrollments: number; teaching: number };
}

/** GET /api/v1/stats/live (public) */
export interface LiveNow {
  liveSessions: number;
  participants: number;
}

/** GET /api/v1/me/calendar */
export interface CalendarFeed {
  url: string;
  webcalUrl: string;
}

// ---------- Certificates ----------
export type CertificateCourse = Pick<Course, 'id' | 'slug' | 'titleEn' | 'titleAr' | 'coverImageUrl'>;

/** GET /me/certificates item — attendance frozen at issue. */
export interface Certificate {
  id: string;
  code: string;
  /** RECORDED certificates have no batch, dates or attendance. */
  kind: 'LIVE' | 'RECORDED';
  issuedAt: ISODate;
  attended: number;
  total: number;
  batchId: string | null;
  batchCode: string | null;
  course: CertificateCourse;
  courseTitle: string;
  /** Null when a recorded course's author is gone. */
  teacherName: string | null;
  startsOn: ISODate | null;
  endsOn: ISODate | null;
}

/** ACTIVE batch that is not over yet: `required` sessions to attend, `needed` still to attend. */
export interface CertificateProgress {
  batchId: string;
  batchCode: string;
  course: CertificateCourse;
  courseTitle: string;
  teacherName: string;
  startsOn: ISODate;
  endsOn: ISODate;
  attended: number;
  total: number;
  required: number;
  needed: number;
  sessionsEnded: number;
  reachable: boolean;
}

export interface MyCertificates {
  items: Certificate[];
  inProgress: CertificateProgress[];
}

/** GET /certificates/:code (public). */
export interface CertificateVerification extends Omit<Certificate, 'id'> {
  valid: true;
  holderName: string;
}

// ---------- Public teacher profile ----------
export interface TeacherProfileBatch {
  id: string;
  code: string;
  courseId: string;
  courseTitle: string;
  courseTitleAr: string | null;
  courseSlug: string;
  language: SessionLanguage;
  timezone: string;
  startsOn: ISODate;
  /** "Tue & Thu · 19:00 · 12 sessions" (English, from the API). */
  scheduleSummary: string;
  seatsLeft: number;
  status: Extract<BatchStatus, 'ENROLLING' | 'FULL'>;
  priceFils: number;
}

/** GET /teachers/:id (public). */
export interface TeacherProfile {
  id: string;
  name: string;
  image: string | null;
  headline: string | null;
  bio: string | null;
  languages: SessionLanguage[];
  courses: Array<CertificateCourse & { category: string }>;
  upcomingBatches: TeacherProfileBatch[];
}

// ---------- Waitlist ----------
export interface WaitlistEntry {
  enrollmentId: string;
  joinedAt: ISODate;
  batchId: string;
  batchCode: string;
  batchStatus: BatchStatus;
  startsOn: ISODate;
  course: CertificateCourse;
  courseTitle: string;
  /** 1-based place in line. */
  position: number;
  total: number;
}

/** A seat offered from the waitlist: check out before `holdExpiresAt`. */
export interface WaitlistPromotion {
  enrollmentId: string;
  batchId: string;
  batchCode: string;
  batchStatus: BatchStatus;
  startsOn: ISODate;
  course: CertificateCourse;
  courseTitle: string;
  promotedAt: ISODate;
  holdExpiresAt: ISODate;
}

/** GET /me/waitlist */
export interface MyWaitlist {
  items: WaitlistEntry[];
  promoted: WaitlistPromotion[];
}

// ---------- Admin reports ----------
export interface ReportKpis {
  revenueFils: number;
  newEnrollments: number;
  /** 0–1 */
  fillRate: number;
  attendanceRate: number;
  completionRate: number;
  refundsFils: number;
}

export interface RecordedRevenue {
  grossFils: number;
  refundsFils: number;
  feesFils: number;
  vatFils: number;
  /** The part of `vatFils` Apple collects and pays on App Store sales. */
  appleVatFils?: number;
  netFils: number;
}

/** GET /admin/growth?days */
export interface AdminGrowth {
  range: { from: ISODate; to: ISODate; days: number };
  plans: { mrrFils: number; arrFils: number; live: number; churn: { atStart: number; ended: number; rate: number | null } };
  customers: {
    total: number;
    repeat90: { eligible: number; repeated: number; rate: number | null };
    cohorts: Array<{ month: string; customers: number; returned: number; rate: number | null }>;
  };
  teachers: { totalFils: number; topFiveShare: number | null; teachers: Array<{ teacherId: string; name: string; amountFils: number; share: number }> };
  signups: { total: number; sources: Array<{ source: string; signups: number }> };
}

/** Where a paying customer came from (first touch): a paid channel, `referral`, `organic` or `direct`. */
export type CustomerChannel = MarketingChannel | 'referral' | 'organic' | 'direct';

/** GET /admin/investors?months — months are `YYYY-MM` (UTC); money is fils of AED. */
export interface AdminInvestors {
  range: { from: string; to: string; months: number };
  monthly: Array<{
    month: string;
    partial: boolean;
    grossFils: number;
    vatFils: number;
    refundsFils: number;
    netRevenueFils: number;
    feesFils: number;
    teacherFils: number;
    grossMarginFils: number;
    grossMarginRate: number | null;
    activeCustomers: number;
    newCustomers: number;
    newByChannel: Partial<Record<CustomerChannel, number>>;
    spendFils: number;
    blendedCacFils: number | null;
  }>;
  nrr: {
    cohorts: Array<{ month: string; customers: number; baseFils: number; m3: number | null; m6: number | null; m12: number | null }>;
    overall: { m3: number | null; m6: number | null; m12: number | null };
  };
  unitEconomics: {
    customers: number;
    historicalLtvFils: number | null;
    monthlyMarginPerActiveFils: number | null;
    monthlyChurn: number | null;
    expectedLifetimeMonths: number | null;
    projectedLtvFils: number | null;
    newCustomers: number;
    spendFils: number;
    blendedCacFils: number | null;
    paidCacFils: number | null;
    ltvCac: number | null;
    paybackMonths: number | null;
  };
  channels: Array<{
    channel: CustomerChannel;
    paid: boolean;
    newCustomers: number;
    share: number;
    spendFils: number;
    cacFils: number | null;
    historicalLtvFils: number | null;
    ltvCac: number | null;
    paybackMonths: number | null;
  }>;
  /** Plan revenue spread over the months it covers (yearly plans in 12 slices), net of VAT and refunds. */
  revenueRecognition: {
    deferredFils: number;
    collectedFils: number;
    recognisedToDateFils: number;
    months: Array<{ month: string; collectedFils: number; recognisedFils: number }>;
    upcoming: Array<{ month: string; recognisedFils: number }>;
  };
}

/** GET /admin/marketing-spend */
export interface MarketingSpend {
  id: string;
  month: string;
  channel: MarketingChannel;
  amountFils: number;
  note: string | null;
  updatedAt: ISODate;
}

/** GET /admin/reports?from&to */
export interface AdminReport {
  range: { from: string; to: string; days: number; timezone: string };
  previousRange: { from: string; to: string; days: number };
  kpis: ReportKpis;
  previous: ReportKpis;
  /** Recorded-course subscription revenue as its own line. Absent until the API sends it. */
  recorded?: RecordedRevenue;
  revenueByCourse: Array<{ courseId: string; title: string; revenueFils: number }>;
  batches: Array<{
    id: string;
    code: string;
    courseId: string;
    courseTitle: string;
    teacherId: string;
    teacherName: string;
    capacity: number;
    seatsHeld: number;
    status: BatchStatus;
    waitlistCount: number;
  }>;
  attendanceBatch: { id: string; code: string; courseTitle: string } | null;
  attendanceBySession: Array<{ number: number; rate: number }>;
  teachers: Array<{ id: string; name: string; sessionsRun: number; avgAttendance: number; onTimeStartRate: number }>;
}

export interface CourseReview {
  id: string;
  courseId: string;
  userId: string;
  rating: number;
  body: string;
  teacherReply: string | null;
  repliedAt: ISODate | null;
  /** Only admins ever see hidden reviews. */
  hidden: boolean;
  /** The learner agreed that Azza may quote this review on its website. */
  quoteConsent?: boolean;
  /** Set while an admin features it as a testimonial. */
  featuredAt?: ISODate | null;
  createdAt: ISODate;
  updatedAt: ISODate;
  user: { id: string; name: string; image: string | null };
}

export interface RatingSummary {
  ratingAvg: number;
  ratingCount: number;
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
}

/** GET /courses/:idOrSlug/reviews */
export interface CourseReviewPage {
  items: CourseReview[];
  total: number;
  page: number;
  pageSize: number;
  summary: RatingSummary;
  mine: CourseReview | null;
  canReview: boolean;
}

/** GET /me/saved-courses item. */
export type SavedCourse = Course & { savedAt: ISODate };

// ---------- Recorded courses: admin ----------

/** A row of `GET /admin/transfers`. Subscription payments sit in the same inbox as seat orders. */
export type TransferItem = Omit<Order, 'enrollment'> & {
  /** Absent on older API builds; treat missing as SEAT. */
  kind?: 'SEAT' | 'SUBSCRIPTION';
  /** SEAT orders only. */
  enrollment?: Order['enrollment'] | null;
  /** SUBSCRIPTION payments only. */
  course?: { id: string; slug?: string; titleEn: string; titleAr: string | null } | null;
  plan?: SubscriptionPlan | null;
};

/** A row of `GET /admin/subscriptions`. */
export interface AdminSubscription {
  id: string;
  user: PersonRef & { email: string };
  course: { id: string; slug: string; titleEn: string; titleAr: string | null };
  plan: SubscriptionPlan;
  provider: 'STRIPE' | 'APPLE' | 'BANK_TRANSFER';
  status: SubscriptionStatus;
  currentPeriodEnd: ISODate | null;
  cancelAtPeriodEnd: boolean;
  lastPayment: { id: string; totalFils: number; status: string; paidAt: ISODate | null } | null;
}

/** GET /teacher/courses/:id/subscribers */
export interface CourseSubscribers {
  active: number;
  cancelling: number;
  pastDue: number;
  total: number;
}

/** POST /admin/subscriptions/:id/cancel */
export interface CancelSubscriptionResult {
  closedPayments?: Array<{ id: string; reference: string; status: string; receiptUploaded: boolean }>;
}

export type AppleSyncStatus = 'SYNCED' | 'SKIPPED' | 'FAILED';

/** GET /admin/app-store/status */
export interface AppStoreStatus {
  configured: boolean;
  seats: Array<{ priceFils: number; productId: string; status: AppleSyncStatus; detail: string | null; syncedAt: ISODate | null }>;
  courses: Array<{ id: string; slug: string; titleEn: string; titleAr: string | null; status: AppleSyncStatus | null; detail: string | null; syncedAt: ISODate | null }>;
}

export interface AdminSubscriptionParams {
  courseId?: string;
  status?: SubscriptionStatus;
  provider?: 'STRIPE' | 'APPLE' | 'BANK_TRANSFER';
  page?: number;
  pageSize?: number;
}

/** A bank transfer as shown next to a statement line. */
export interface StatementTransfer {
  kind: 'SEAT' | 'PLAN';
  id: string;
  reference: string;
  totalFils: number;
  status: string;
  userName: string;
  createdAt: string;
}

export interface StatementImport {
  id: string;
  bankAccountId: string;
  bankName: string;
  fileName: string;
  creditCount: number;
  newCount: number;
  duplicateCount: number;
  skippedCount: number;
  openCount: number;
  createdAt: string;
}

export interface StatementLine {
  id: string;
  row: number;
  postedOn: string;
  amountFils: number;
  description: string;
  status: StatementLineStatus;
  outcome: string | null;
  decidedAt: string | null;
  match: StatementMatchKind | null;
  transfer: StatementTransfer | null;
  suggestions: (StatementTransfer & { score: number })[];
}

export type StatementImportDetail = StatementImport & { lines: StatementLine[] };

export interface StatementPreview {
  headers: string[];
  mapping: StatementMapping | null;
  savedMappingFits: boolean;
  sample: string[][];
}
