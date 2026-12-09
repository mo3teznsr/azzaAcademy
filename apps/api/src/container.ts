// Composition root: the only place that knows concrete classes. Everything else
// receives its dependencies through constructors (DIP), so tests swap adapters freely.

import { createAuth, type OnUserCreated } from './auth/auth';
import { BetterAuthUserProvisioner, InviteRegistry } from './auth/user-provisioner';
import { msUntilUtcHour, type Job } from './jobs/scheduler';
import { mediaConvertConfigured, resolveCloudFrontSigning, tabbyConfigured, type AppConfig } from './core/config';
import { fileURLToPath } from 'node:url';
import type { AppleSignedDataVerifier, Clock, DocumentConverter, FileStorage, LlmClientFactory, Mailer, MediaUrlSigner, PaymentGateway, PushNotifier, TabbyGateway, VideoProvider, VideoTranscoder } from './core/ports';
import { AppError } from './core/errors';
import { HttpLlmClientFactory } from './infrastructure/ai/llm-clients';
import { createSecretBox, type SecretBox } from './infrastructure/crypto/secret-box';
import { PrismaAiRepository } from './modules/ai/ai.repository';
import { AiGateway } from './modules/ai/ai-gateway';
import { AiSettingsService } from './modules/ai/ai-settings.service';
import { BreakoutStore } from './modules/classroom/breakouts';
import { ClassroomService } from './modules/classroom/classroom.service';
import { PrismaPollRepository } from './modules/classroom/poll.repository';
import { PrismaRecapRepository, RecapService } from './modules/classroom/recap.service';
import { WhiteboardStore } from './modules/classroom/whiteboard';
import { PageMessagingChannel, UnconfiguredChannel, WebsiteChannel, WhatsAppChannel } from './infrastructure/messaging/meta';
import { PrismaCrmRepository } from './modules/crm/crm.repository';
import { CrmService } from './modules/crm/crm.service';
import { CrmAgentService } from './modules/crm/agent/crm-agent.service';
import { PrismaAgentSettingsRepository, PrismaCourseCatalog } from './modules/crm/agent/agent-data';
import { MarkItDownConverter, PlainTextConverter } from './infrastructure/converter/document-converters';
import { findUserByEmail, PrismaKnowledgeContent } from './modules/knowledge/knowledge-content';
import { PrismaKnowledgeRepository } from './modules/knowledge/knowledge.repository';
import { KnowledgeService } from './modules/knowledge/knowledge.service';
import { PrismaAssistantRepository } from './modules/assistant/assistant.repository';
import { AssistantService } from './modules/assistant/assistant.service';
import { adminTools } from './modules/assistant/tools/admin.tools';
import { knowledgeTools } from './modules/assistant/tools/knowledge.tools';
import { studentTools } from './modules/assistant/tools/student.tools';
import { teacherTools } from './modules/assistant/tools/teacher.tools';
import { CloudFrontUrlSigner, UnsignedUrls } from './infrastructure/cdn/cloudfront-url-signer';
import { DisabledVideoTranscoder, MediaConvertTranscoder } from './infrastructure/video/mediaconvert-transcoder';
import { DownloadLinkSigner } from './modules/lessons/download-link';
import { PrismaLessonStreamRepository } from './modules/lessons/lesson-stream.repository';
import { LessonStreamingService } from './modules/lessons/lesson-streaming.service';
import { HttpTabbyGateway } from './infrastructure/payments/tabby-gateway';
import { systemClock } from './infrastructure/clock';
import { createDb, type Db } from './infrastructure/db';
import { ConsoleMailer, NodemailerMailer } from './infrastructure/mail/mailers';
import { AppStoreSignedDataVerifier } from './infrastructure/payments/apple-store-verifier';
import { FakePaymentGateway, StripePaymentGateway } from './infrastructure/payments/stripe-gateway';
import { FirebasePushNotifier, LogPushNotifier } from './infrastructure/push/push-notifiers';
import { SocketIoBroadcaster } from './infrastructure/realtime/realtime';
import { LocalDiskStorage } from './infrastructure/storage/local-disk-storage';
import { S3FileStorage } from './infrastructure/storage/s3-storage';
import { DisabledVideoProvider, LiveKitVideoProvider } from './infrastructure/video/livekit-provider';
import { AppStoreConnectClient } from './infrastructure/appstore/app-store-connect-client';
import { AppStoreSyncService } from './modules/appstore-sync/appstore-sync.service';
import type { AppStoreCatalog } from './modules/appstore-sync/appstore-sync.port';
import { AppStoreSyncCoordinator, DisabledAppStoreSync, PrismaAppleSyncStore, type AppStoreSyncer } from './modules/appstore-sync/appstore-sync.coordinator';
import { PrismaBatchRepository } from './modules/batches/batch.repository';
import { BatchService } from './modules/batches/batch.service';
import { ScheduleGenerator } from './modules/batches/schedule-generator';
import { PrismaCourseRepository } from './modules/courses/course.repository';
import { CourseService } from './modules/courses/course.service';
import { CategoryService, PrismaCategoryRepository } from './modules/categories/category.service';
import { PrismaReviewRepository } from './modules/reviews/review.repository';
import { ReviewService } from './modules/reviews/review.service';
import { SavedCourseService } from './modules/reviews/saved-course.service';
import { BlogService } from './modules/blog/blog.service';
import { PrismaBlogRepository } from './modules/blog/blog.repository';
import { InstructorApplicationService } from './modules/instructors/instructor-application.service';
import { PrismaApplicationRepository } from './modules/instructors/instructor-application.repository';
import { PrismaAdminRepository } from './modules/admin/admin.repository';
import { AdminService } from './modules/admin/admin.service';
import { CourseMediaService } from './modules/admin/course-media.service';
import { BatchAccessPolicy, PrismaBatchAccessRepository } from './modules/batches/batch-access';
import { PrismaContentRepository } from './modules/content/content.repository';
import { PrismaLessonRepository } from './modules/lessons/lesson.repository';
import { LessonService } from './modules/lessons/lesson.service';
import { PrismaQuizRepository } from './modules/quizzes/quiz.repository';
import { QuizService } from './modules/quizzes/quiz.service';
import { ContentService } from './modules/content/content.service';
import { PrismaMeRepository } from './modules/me/me.repository';
import { CalendarTokenSigner } from './modules/me/calendar-token';
import { CalendarService } from './modules/me/calendar.service';
import { MeService } from './modules/me/me.service';
import { EmailChannel } from './modules/notifications/channels/email.channel';
import { InAppChannel } from './modules/notifications/channels/in-app.channel';
import { PushChannel } from './modules/notifications/channels/push.channel';
import { RealtimeChannel } from './modules/notifications/channels/realtime.channel';
import { PrismaNotificationRepository } from './modules/notifications/notification.repository';
import { NotificationService } from './modules/notifications/notification.service';
import { PrismaBankAccountRepository, PrismaCouponRepository } from './modules/payments/catalog-admin.repository';
import { BankAccountService, CouponService } from './modules/payments/catalog-admin.service';
import { AppleIapService } from './modules/payments/apple/apple-iap.service';
import { AppleIapCheckout } from './modules/payments/checkout/apple-iap-checkout';
import { BankTransferCheckout } from './modules/payments/checkout/bank-transfer-checkout';
import { CheckoutStrategyRegistry } from './modules/payments/checkout/checkout-strategy';
import { StripeCheckout } from './modules/payments/checkout/stripe-checkout';
import { TabbyCheckout } from './modules/payments/checkout/tabby-checkout';
import { TabbyPaymentService } from './modules/payments/tabby/tabby-payment.service';
import { CheckoutService } from './modules/payments/checkout.service';
import { EnrollmentLifecycle } from './modules/payments/enrollment-lifecycle';
import { EnrollmentStateMachine } from './modules/payments/enrollment-state';
import { FinanceAdminService } from './modules/payments/finance-admin.service';
import { FxService } from './modules/payments/fx.service';
import { OrderQueries } from './modules/payments/order.queries';
import { PrismaPaymentsRepository } from './modules/payments/payments.repository';
import { PriceCalculator } from './modules/payments/price-calculator';
import { ReceiptUploadService } from './modules/payments/receipt-upload.service';
import { ReferenceGenerator } from './modules/payments/reference-generator';
import { CertificateCodeGenerator } from './modules/certificates/certificate-code';
import { PrismaCertificateRepository } from './modules/certificates/certificate.repository';
import { CertificateService } from './modules/certificates/certificate.service';
import { WaitlistQueries } from './modules/payments/waitlist.queries';
import { PrismaReportRepository } from './modules/reports/report.repository';
import { ReportService } from './modules/reports/report.service';
import { PrismaTeacherRepository } from './modules/teachers/teacher.repository';
import { TeacherService } from './modules/teachers/teacher.service';
import { PrismaStatsRepository } from './modules/stats/stats.repository';
import { StatsService } from './modules/stats/stats.service';
import { PrismaSettingsRepository } from './modules/settings/settings.repository';
import { SettingsService } from './modules/settings/settings.service';
import { PrismaSiteSettingsRepository } from './modules/settings/site-settings.repository';
import { SiteSettingsService } from './modules/settings/site-settings.service';
import { CurrencyService, PrismaCurrencyRepository } from './modules/currencies/currency.service';
import { EarningsCalculator } from './modules/payouts/earnings-calculator';
import { PrismaPayoutRepository } from './modules/payouts/payout.repository';
import { PayoutService } from './modules/payouts/payout.service';
import { PayoutDispatchService } from './modules/payouts/payout-dispatch.service';
import { StripeConnectPayoutProvider } from './infrastructure/payments/stripe-connect-payouts';
import { ClassroomState } from './modules/sessions/classroom-state';
import { JoinPolicy } from './modules/sessions/join-policy';
import { DemoReviewers } from './modules/sessions/demo-reviewers';
import { PrismaSessionRepository } from './modules/sessions/session.repository';
import { SessionService } from './modules/sessions/session.service';
import { PrismaRescheduleRequestRepository } from './modules/sessions/reschedule-request.repository';
import { RescheduleRequestService } from './modules/sessions/reschedule-request.service';
import { PrismaAnnouncementRepository } from './modules/announcements/announcement.repository';
import { AnnouncementService } from './modules/announcements/announcement.service';
import { PrismaConversationRepository } from './modules/conversations/conversation.repository';
import { ConversationService } from './modules/conversations/conversation.service';
import { PrismaSupportRepository } from './modules/support/support.repository';
import { SupportService } from './modules/support/support.service';
import { PrismaSubscriptionRepository } from './modules/subscriptions/subscription.repository';
import { PrismaAllAccessRepository } from './modules/all-access/all-access.repository';
import { AllAccessEarningsService } from './modules/all-access/all-access-earnings.service';
import { AllAccessPlanService } from './modules/all-access/all-access-plan.service';
import { SubscriptionService } from './modules/subscriptions/subscription.service';
import { SubscriptionTransferQueries } from './modules/subscriptions/transfer-queries';
import { PrismaReferralRepository } from './modules/referrals/referral.repository';
import { ReferralService } from './modules/referrals/referral.service';
import { PrismaSessionReminderRepository, SessionReminderService } from './modules/sessions/session-reminders';
import { GrowthService, PrismaGrowthRepository } from './modules/growth/growth.service';
import { InvestorService, PrismaInvestorRepository } from './modules/growth/investor.service';
import { PrismaAuditLog } from './modules/audit/audit-log';
import { PrismaReconciliationRepository } from './modules/reconciliation/reconciliation.repository';
import { ReconciliationService } from './modules/reconciliation/reconciliation.service';
import { LifecycleService, PrismaLifecycleRepository } from './modules/lifecycle/lifecycle.service';
import { PrismaProgressRepository } from './modules/progress/progress.repository';
import { ProgressService } from './modules/progress/progress.service';
import { TaxDocumentService } from './modules/invoices/tax-document.service';
import { PrismaLessonQaRepository } from './modules/lesson-qa/qa.repository';
import { LessonQaService } from './modules/lesson-qa/qa.service';
import { PrismaCourseAnalyticsRepository } from './modules/course-analytics/analytics.repository';
import { CourseAnalyticsService } from './modules/course-analytics/analytics.service';
import { OrganizationService } from './modules/organizations/organization.service';
import { PrismaOrganizationRepository } from './modules/organizations/organization.repository';

export interface Adapters {
  db: Db;
  clock: Clock;
  mailer: Mailer;
  push: PushNotifier;
  video: VideoProvider;
  payments: PaymentGateway;
  apple: AppleSignedDataVerifier;
  realtime: SocketIoBroadcaster;
  storage: FileStorage;
  /** App Store Connect; null when no API key is configured (the sync is then off). */
  appStore?: AppStoreCatalog | null;
  /** What the gateway's PriceCalculator reads the VAT from; createContainer points it at the site settings. */
  vat?: VatHolder;
  /** Tabby "pay in 4"; null/absent when not configured (the method is then not offered). */
  tabby?: TabbyGateway | null;
  /** HLS transcoding of lesson videos; absent = disabled (lessons play their uploaded MP4). */
  transcoder?: VideoTranscoder;
  /** CloudFront signed URLs for lesson videos and streams; absent = URLs are served as stored. */
  urlSigner?: MediaUrlSigner;
  /** AI provider clients; absent = real HTTP clients (tests pass fakes). */
  llm?: LlmClientFactory;
  /** Encrypts saved AI keys; absent = built from AI_KEYS_ENCRYPTION_KEY. */
  secretBox?: SecretBox;
  /** CRM channel senders; absent = built from the Meta settings. */
  messaging?: Partial<Record<'WEBSITE' | 'WHATSAPP' | 'MESSENGER' | 'INSTAGRAM', import('./core/ports').MessagingChannel>>;
  /** Document → Markdown for the knowledge base; absent = MarkItDown when CONVERTER_URL is set, else text files only. */
  converter?: DocumentConverter;
}

/** `apps/api/uploads/` regardless of the process cwd. */
const DEFAULT_UPLOADS_DIR = fileURLToPath(new URL('../uploads/', import.meta.url));

/**
 * The VAT percent in effect, read at every quote. Adapters are built before the container, so the gateway's
 * PriceCalculator reads through this holder, which createContainer points at the admin-editable rule.
 */
export interface VatHolder {
  current: () => number;
}

export function createAdapters(config: AppConfig, vat: VatHolder = { current: () => config.VAT_PERCENT }): Adapters {
  const prices = new PriceCalculator(() => vat.current());
  return {
    db: createDb(config.DATABASE_URL),
    clock: systemClock,
    mailer: config.SMTP_HOST
      ? new NodemailerMailer({ host: config.SMTP_HOST, port: config.SMTP_PORT, user: config.SMTP_USER, pass: config.SMTP_PASS }, config.MAIL_FROM)
      : new ConsoleMailer(),
    push:
      config.FIREBASE_PROJECT_ID && config.FIREBASE_CLIENT_EMAIL && config.FIREBASE_PRIVATE_KEY
        ? new FirebasePushNotifier({
            projectId: config.FIREBASE_PROJECT_ID,
            clientEmail: config.FIREBASE_CLIENT_EMAIL,
            privateKey: config.FIREBASE_PRIVATE_KEY,
          })
        : new LogPushNotifier(),
    video:
      config.LIVEKIT_API_KEY && config.LIVEKIT_API_SECRET && config.LIVEKIT_URL
        ? new LiveKitVideoProvider(config.LIVEKIT_URL, config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET)
        : new DisabledVideoProvider(),
    payments: config.STRIPE_SECRET_KEY
      ? new StripePaymentGateway(config.STRIPE_SECRET_KEY, config.STRIPE_WEBHOOK_SECRET, prices)
      : new FakePaymentGateway(prices),
    vat,
    tabby: tabbyConfigured(config)
      ? new HttpTabbyGateway({
          secretKey: config.TABBY_SECRET_KEY!.trim(),
          merchantCode: config.TABBY_MERCHANT_CODE!.trim(),
          webhookHeader: config.TABBY_WEBHOOK_HEADER,
          webhookSecret: config.TABBY_WEBHOOK_SECRET,
          baseUrl: config.TABBY_API_URL,
        })
      : null,
    transcoder: mediaConvertConfigured(config)
      ? new MediaConvertTranscoder({
          region: config.MEDIACONVERT_REGION?.trim() || config.AWS_REGION,
          roleArn: config.MEDIACONVERT_ROLE_ARN!.trim(),
          bucket: config.S3_BUCKET!.trim(),
          cdnBaseUrl: config.CLOUDFRONT_URL!,
          streamsPrefix: config.STREAMS_PREFIX,
          endpoint: config.MEDIACONVERT_ENDPOINT || undefined,
          queueArn: config.MEDIACONVERT_QUEUE_ARN?.trim() || undefined,
          snsTopicArn: config.MEDIACONVERT_SNS_TOPIC_ARN?.trim() || undefined,
        })
      : new DisabledVideoTranscoder(),
    urlSigner: (() => {
      const signing = resolveCloudFrontSigning(config);
      return signing ? new CloudFrontUrlSigner(signing) : new UnsignedUrls();
    })(),
    apple: new AppStoreSignedDataVerifier({
      bundleId: config.APPLE_BUNDLE_ID,
      environments: config.appleEnvironments,
      appAppleId: config.APPLE_APP_APPLE_ID,
      // OCSP revocation checks of Apple's signing certificates (network) outside dev/test.
      onlineChecks: config.NODE_ENV === 'production',
    }),
    realtime: new SocketIoBroadcaster(),
    appStore: config.appStoreConnect
      ? new AppStoreConnectClient({
          issuerId: config.appStoreConnect.issuerId,
          keyId: config.appStoreConnect.keyId,
          privateKey: config.appStoreConnect.privateKey,
          appAppleId: config.appStoreConnect.appAppleId,
        })
      : null,
    storage:
      config.S3_BUCKET && config.CLOUDFRONT_URL
        ? new S3FileStorage(config.S3_BUCKET, config.AWS_REGION, config.CLOUDFRONT_URL)
        : new LocalDiskStorage(config.UPLOADS_DIR ?? DEFAULT_UPLOADS_DIR, `${config.API_URL.replace(/\/$/, '')}/uploads`),
  };
}

export function createContainer(config: AppConfig, adapters: Adapters = createAdapters(config)) {
  const { db, clock, mailer, push, video, payments, realtime } = adapters;
  const invites = new InviteRegistry();
  const currencies = new CurrencyService(new PrismaCurrencyRepository(db));
  // New accounts are linked to whoever invited them; the referral service is built below.
  let onUserCreated: OnUserCreated = async () => undefined;
  const auth = createAuth(db, config, mailer, invites, currencies, (user) => onUserCreated(user));

  // repositories
  const courseRepo = new PrismaCourseRepository(db);
  const categories = new CategoryService(new PrismaCategoryRepository(db), adapters.storage);
  const batchRepo = new PrismaBatchRepository(db);
  const notificationRepo = new PrismaNotificationRepository(db);
  const paymentsRepo = new PrismaPaymentsRepository(db);

  // notifications: channels composed, not hard-coded (OCP)
  const notifications = new NotificationService(
    notificationRepo,
    [new InAppChannel(notificationRepo), new RealtimeChannel(realtime), new EmailChannel(mailer), new PushChannel(push, notificationRepo)],
    clock,
  );

  const access = new BatchAccessPolicy(new PrismaBatchAccessRepository(db));

  const settings = new SettingsService(new PrismaSettingsRepository(db));
  // Business rules are admin-editable (env = fallback) and read at use time: everything below reads them through
  // getters on this service's 30 s cache, which an admin update replaces at once.
  let resyncRecordedPrices: () => Promise<unknown> = async () => null;
  const siteSettings = new SiteSettingsService(new PrismaSiteSettingsRepository(db), {
    defaults: {
      vatPercent: config.VAT_PERCENT,
      earningHoldDays: config.EARNING_HOLD_DAYS,
      minPayoutAed: config.MIN_PAYOUT_AED,
      bankTransferHoldHours: config.BANK_TRANSFER_HOLD_HOURS,
      appleCommissionPercent: config.APPLE_COMMISSION_PERCENT,
    },
    integrations: {
      stripe: !!config.STRIPE_SECRET_KEY,
      appleIap: config.appleEnvironments.length > 0,
      livekit: !!(config.LIVEKIT_API_KEY && config.LIVEKIT_API_SECRET && config.LIVEKIT_URL),
      smtp: !!config.SMTP_HOST,
      push: !!(config.FIREBASE_PROJECT_ID && config.FIREBASE_CLIENT_EMAIL && config.FIREBASE_PRIVATE_KEY),
      appStoreConnect: !!config.appStoreConnect,
      tabby: !!adapters.tabby,
    },
    cuts: () => settings.cuts(),
    onVatChanged: () => resyncRecordedPrices(),
  });
  // Money paths await the effective rules (30 s TTL cache, refreshed before use once stale). The sync snapshot is only for
  // code that cannot await (the PriceCalculator inside the payment gateway and the App Store sync); the
  // `refresh-site-settings` job keeps it at most ~40 s old on every instance.
  const rules = () => siteSettings.rules();
  const vatPercentNow = async () => (await rules()).vatPercent;
  const holdHours = async () => (await rules()).bankTransferHoldHours;
  const appleCommission = async () => (await rules()).appleCommissionPercent;
  const vatSnapshot = () => siteSettings.ruleSnapshot().vatPercent;
  if (adapters.vat) adapters.vat.current = vatSnapshot;
  const prices = new PriceCalculator(vatSnapshot);
  const referrals = new ReferralService(new PrismaReferralRepository(db), notifications, clock, {
    holdDays: async () => (await rules()).earningHoldDays,
    webUrl: config.WEB_URL,
  });
  onUserCreated = (user) => referrals.linkNewUser(user.id, user.acquisition);
  const payouts = new PayoutService(
    new PrismaPayoutRepository(db),
    new EarningsCalculator(),
    settings,
    notifications,
    clock,
    async () => {
      const r = await rules();
      return { earningHoldDays: r.earningHoldDays, minPayoutFils: Math.round(r.minPayoutAed * 100) };
    },
    new PrismaAuditLog(db),
  );
  const payoutKey = (config.STRIPE_PAYOUTS_SECRET_KEY ?? config.STRIPE_SECRET_KEY)?.trim();
  const payoutDispatch = new PayoutDispatchService(
    new PrismaPayoutRepository(db),
    config.PAYOUT_PROVIDER === 'stripe_connect' && payoutKey
      ? new StripeConnectPayoutProvider({ secretKey: payoutKey, webhookSecret: config.STRIPE_PAYOUTS_WEBHOOK_SECRET?.trim() || undefined })
      : null,
    notifications,
    clock,
    new PrismaAuditLog(db),
  );

  const rescheduleRequestRepo = new PrismaRescheduleRequestRepository(db);
  const sessionsClassroomState = new ClassroomState();
  const sessionRepo = new PrismaSessionRepository(db);
  const sessions = new SessionService(
    sessionRepo,
    new JoinPolicy(),
    sessionsClassroomState,
    video,
    realtime,
    notifications,
    payouts,
    clock,
    rescheduleRequestRepo,
    DemoReviewers.fromCsv(config.DEMO_REVIEWER_EMAILS),
  );

  // Live-class tools (whiteboard, polls, breakouts, locks, waiting room) and the AI class recap; wired into sessions as hooks below.
  const classroomState = sessionsClassroomState;
  const machine = new EnrollmentStateMachine();
  const lifecycle = new EnrollmentLifecycle(paymentsRepo, machine, notifications, realtime, clock, config.WEB_URL);
  const fx = new FxService(currencies);
  const strategies = new CheckoutStrategyRegistry([
    new StripeCheckout(payments, config.WEB_URL),
    new BankTransferCheckout(paymentsRepo, notifications, holdHours),
    new AppleIapCheckout(),
    // Offered only when configured: without keys TABBY checkouts answer PAYMENT_METHOD_UNAVAILABLE.
    ...(adapters.tabby ? [new TabbyCheckout(adapters.tabby, config.WEB_URL)] : []),
  ]);
  const checkout = new CheckoutService(
    paymentsRepo,
    strategies,
    prices,
    fx,
    machine,
    lifecycle,
    new ReferenceGenerator(),
    notifications,
    vatPercentNow,
    config.WEB_URL,
  );

  const finance = new FinanceAdminService(paymentsRepo, lifecycle, payments, payouts, notifications, holdHours, adapters.tabby ?? null);
  const tabby = new TabbyPaymentService(
    paymentsRepo,
    adapters.tabby ?? null,
    checkout,
    lifecycle,
    config.TABBY_MERCHANT_CODE ? { merchantCode: config.TABBY_MERCHANT_CODE.trim(), publicKey: config.TABBY_PUBLIC_KEY?.trim() || undefined } : null,
  );

  const subscriptionRepo = new PrismaSubscriptionRepository(db);
  const allAccessRepo = new PrismaAllAccessRepository(db);
  const allAccessPlan = new AllAccessPlanService(allAccessRepo, payments, (f) => prices.inclusive(f));
  const allAccessEarnings = new AllAccessEarningsService(allAccessRepo, new EarningsCalculator(), settings, clock, async () => (await rules()).earningHoldDays);
  const subscriptions = new SubscriptionService(
    subscriptionRepo,
    payments,
    notifications,
    // Per-course charges accrue at once; all-access charges are settled when their period ends (job below). Each
    // reverser ignores the other's payments, so a refund goes through both.
    {
      accrueForSubscriptionPayment: (id) => payouts.accrueForSubscriptionPayment(id),
      reverseSubscriptionPayment: async (id, refundedFils) => {
        await payouts.reverseSubscriptionPayment(id, refundedFils);
        await allAccessEarnings.reversePayment(id, refundedFils);
      },
    },
    clock,
    new ReferenceGenerator(),
    prices,
    config.WEB_URL,
    undefined,
    adapters.apple,
    undefined,
    { repo: subscriptionRepo, bankAccounts: paymentsRepo, holdHours, coupons: paymentsRepo },
    subscriptionRepo,
    appleCommission,
  );

  const appStoreSyncer: AppStoreSyncer = adapters.appStore
    ? (() => {
        const engine = new AppStoreSyncService(adapters.appStore, prices, appleCommission);
        return {
          configured: true,
          syncSeatPrice: (priceFils) => engine.syncSeatPrice(priceFils),
          syncRecordedCourse: (course) => engine.syncRecordedCourse(course),
        };
      })()
    : new DisabledAppStoreSync();
  const appStoreSync = new AppStoreSyncCoordinator(appStoreSyncer, new PrismaAppleSyncStore(db), courseRepo, clock);

  const meService = new MeService(new PrismaMeRepository(db), clock, lifecycle, adapters.storage, currencies);
  const certificates = new CertificateService(new PrismaCertificateRepository(db), new CertificateCodeGenerator(), undefined, notifications, config.WEB_URL);
  const courses = new CourseService(courseRepo, notifications, clock, categories, payments, appStoreSync, (f) => prices.inclusive(f));
  resyncRecordedPrices = async () => {
    const r = await courses.resyncRecordedStripePrices();
    await allAccessPlan.resyncStripePrices().catch((e) => console.error('[stripe] re-syncing the all-access prices failed', e));
    return r;
  };
  const taxDocuments = new TaxDocumentService(db, clock);
  // Lessons tell streaming when a video is saved; streaming reads the lesson read rule back (hence the late binding).
  let lessonStreaming: LessonStreamingService;
  const lessons = new LessonService(
    new PrismaLessonRepository(db),
    clock,
    (userId, courseId) => certificates.issueRecordedIfEligible(userId, courseId),
    (lessonId, videoUrl) => lessonStreaming.onVideoChanged(lessonId, videoUrl),
  );
  lessonStreaming = new LessonStreamingService(
    new PrismaLessonStreamRepository(db),
    adapters.transcoder ?? new DisabledVideoTranscoder(),
    lessons,
    new DownloadLinkSigner(config.BETTER_AUTH_SECRET),
    clock,
    { transcodeOnUpload: config.VIDEO_TRANSCODE_ON_UPLOAD === 'true', offlineMaxDays: config.OFFLINE_DOWNLOAD_MAX_DAYS, apiUrl: config.API_URL },
    adapters.urlSigner ? { signer: adapters.urlSigner, playlistLinks: new DownloadLinkSigner(config.BETTER_AUTH_SECRET, 'azza:lesson-streams:v1') } : undefined,
  );

  const organizations = new OrganizationService(
    new PrismaOrganizationRepository(db),
    paymentsRepo,
    lifecycle,
    new BetterAuthUserProvisioner(auth, invites, config.WEB_URL),
    new PrismaAuditLog(db),
    notifications,
    clock,
    vatPercentNow,
  );
  const progress = new ProgressService(new PrismaProgressRepository(db), notifications, clock, config.WEB_URL);
  // AI: admin-chosen providers and keys; every feature calls through the gateway (budget, limits, fallback, usage).
  const aiRepo = new PrismaAiRepository(db);
  const llm = adapters.llm ?? new HttpLlmClientFactory();
  const secretBox = adapters.secretBox ?? createSecretBox(config);
  const aiGateway = new AiGateway(aiRepo, llm, secretBox, clock);
  const ai = new AiSettingsService(aiRepo, llm, secretBox, new PrismaAuditLog(db), aiGateway, clock);
  const contentService = new ContentService(new PrismaContentRepository(db), access, notifications, clock, adapters.storage);
  const quizService = new QuizService(new PrismaQuizRepository(db), access, notifications, clock, (userId, courseId) => certificates.issueRecordedIfEligible(userId, courseId));
  const announcementService = new AnnouncementService(new PrismaAnnouncementRepository(db), access, notifications, config.WEB_URL);
  const classroom = new ClassroomService(
    sessions,
    classroomState,
    new WhiteboardStore(),
    new BreakoutStore(),
    new PrismaPollRepository(db),
    video,
    realtime,
    clock,
    adapters.storage,
    (batchId, sessionId, title, url, teacherId) => contentService.addMaterial(batchId, { sessionId, title, url, kind: 'FILE' }, { id: teacherId, role: 'TEACHER' }),
  );
  const recaps = new RecapService(
    new PrismaRecapRepository(db, (id) => sessionRepo.findCore(id)),
    aiGateway,
    {
      postAnnouncement: (batchId, input, teacherId) => announcementService.postToBatch(batchId, input, { id: teacherId, role: 'TEACHER' }) as Promise<{ id: string }>,
      createQuiz: (batchId, input, teacherId) => quizService.create(batchId, input, { id: teacherId, role: 'TEACHER' }) as Promise<{ id: string }>,
      fetchAudio: async (url) => {
        const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) throw new AppError(`Could not download the recording (${res.status})`, 502, 'RECAP_DOWNLOAD_FAILED');
        return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get('content-type') ?? 'audio/ogg' };
      },
    },
    notifications,
    clock,
  );
  sessions.setHooks({ onEnded: (s) => classroom.onEnded(s), onAudioRecording: (s, url) => recaps.onAudioRecording(s, url) });
  // CRM inbox: website chat + Meta channels (each on only when its settings are present).
  const v = config.META_GRAPH_VERSION;
  const crm = new CrmService(
    new PrismaCrmRepository(db),
    {
      WEBSITE: adapters.messaging?.WEBSITE ?? new WebsiteChannel(),
      WHATSAPP:
        adapters.messaging?.WHATSAPP ??
        (config.WHATSAPP_PHONE_NUMBER_ID && config.WHATSAPP_ACCESS_TOKEN ? new WhatsAppChannel({ phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID, token: config.WHATSAPP_ACCESS_TOKEN, version: v }) : new UnconfiguredChannel('WHATSAPP')),
      MESSENGER: adapters.messaging?.MESSENGER ?? (config.META_PAGE_ACCESS_TOKEN ? new PageMessagingChannel('MESSENGER', { token: config.META_PAGE_ACCESS_TOKEN, version: v }) : new UnconfiguredChannel('MESSENGER')),
      INSTAGRAM:
        adapters.messaging?.INSTAGRAM ??
        (config.META_PAGE_ACCESS_TOKEN && config.META_INSTAGRAM_ACCOUNT_ID ? new PageMessagingChannel('INSTAGRAM', { token: config.META_PAGE_ACCESS_TOKEN, version: v }) : new UnconfiguredChannel('INSTAGRAM')),
    },
    realtime,
    new PrismaAuditLog(db),
    clock,
  );
  // Knowledge base: app content + admin articles/files → chunks → hybrid search filtered by what each user can open.
  const converter =
    adapters.converter ?? (config.CONVERTER_URL && config.CONVERTER_TOKEN ? new MarkItDownConverter(config.CONVERTER_URL, config.CONVERTER_TOKEN) : new PlainTextConverter());
  const knowledge = new KnowledgeService(new PrismaKnowledgeRepository(db), new PrismaKnowledgeContent(db, adapters.storage), converter, adapters.storage, aiGateway, new PrismaAuditLog(db), clock);
  const findKnowledgeUser = (email: string) => findUserByEmail(db, email);
  // CRM AI agent: answers inbound messages per channel mode, from the catalog and public knowledge; hands off to people.
  const crmAgent = new CrmAgentService(
    new PrismaCrmRepository(db),
    crm,
    new PrismaAgentSettingsRepository(db),
    aiGateway,
    knowledge,
    new PrismaCourseCatalog(db, (f) => prices.inclusive(f), config.WEB_URL, () => clock.now()),
    realtime,
    notifications,
    new PrismaAuditLog(db),
    clock,
  );
  crm.onInbound(crmAgent.onInbound);
  crm.setAgentStatus(() => crmAgent.configured());
  const services = {
    crm,
    crmAgent,
    classroom,
    recaps,
    ai,
    aiGateway,
    knowledge,
    findKnowledgeUser,
    settings,
    siteSettings,
    currencies,
    appStoreSync,
    courses,
    categories,
    reviews: new ReviewService(new PrismaReviewRepository(db), notifications, () => clock.now()),
    savedCourses: new SavedCourseService(db, (f) => prices.inclusive(f)),
    blog: new BlogService(new PrismaBlogRepository(db), () => clock.now()),
    instructorApplications: new InstructorApplicationService(new PrismaApplicationRepository(db), notifications, () => clock.now()),
    batches: new BatchService(batchRepo, courseRepo, new ScheduleGenerator(), access, notifications, clock, appStoreSync),
    notifications,
    me: meService,
    calendar: new CalendarService(meService, new PrismaMeRepository(db), new CalendarTokenSigner(config.BETTER_AUTH_SECRET), clock, {
      api: config.API_URL,
      web: config.WEB_URL,
    }),
    stats: new StatsService(new PrismaStatsRepository(db), video),
    receipts: new ReceiptUploadService(adapters.storage, checkout, subscriptions),
    subscriptionTransfers: new SubscriptionTransferQueries(db),
    sessions,
    rescheduleRequests: new RescheduleRequestService(rescheduleRequestRepo, sessions, notifications, clock),
    payouts,
    payoutDispatch,
    checkout,
    subscriptions,
    allAccessPlan,
    allAccessEarnings,
    finance,
    appleIap: new AppleIapService(paymentsRepo, adapters.apple, checkout, finance, subscriptions, appleCommission),
    tabby,
    fx,
    bankAccounts: new BankAccountService(new PrismaBankAccountRepository(db)),
    coupons: new CouponService(new PrismaCouponRepository(db)),
    orders: new OrderQueries(db),
    waitlist: new WaitlistQueries(db),
    certificates,
    reports: new ReportService(new PrismaReportRepository(db), clock),
    growth: new GrowthService(new PrismaGrowthRepository(db), clock),
    investors: new InvestorService(new PrismaInvestorRepository(db), clock, new PrismaAuditLog(db)),
    taxDocuments,
    organizations,
    referrals,
    reconciliation: new ReconciliationService(new PrismaReconciliationRepository(db), finance, subscriptions, new PrismaAuditLog(db), clock),
    teachers: new TeacherService(new PrismaTeacherRepository(db)),
    content: contentService,
    lessons,
    progress,
    lessonQa: new LessonQaService(new PrismaLessonQaRepository(db), lessons, notifications, clock, config.WEB_URL),
    courseAnalytics: new CourseAnalyticsService(new PrismaCourseAnalyticsRepository(db), lessons, clock),
    lessonStreaming,
    quizzes: quizService,
    courseMedia: new CourseMediaService(adapters.storage),
    announcements: announcementService,
    conversations: new ConversationService(new PrismaConversationRepository(db), realtime, notifications, clock),
    support: new SupportService(new PrismaSupportRepository(db), notifications, clock, config.WEB_URL),
    admin: new AdminService(new PrismaAdminRepository(db), new BetterAuthUserProvisioner(auth, invites, config.WEB_URL), video, clock),
  };

  const lifecycleMessages = new LifecycleService(new PrismaLifecycleRepository(db), notifications, clock, config.WEB_URL);
  const sessionReminders = new SessionReminderService(new PrismaSessionReminderRepository(db), notifications, clock, config.WEB_URL);

  /** Background jobs (started by index.ts only, never in tests). */
  const jobs: Job[] = [
    { name: 'expire-stale-orders', everyMs: 5 * 60_000, run: () => checkout.expireStaleOrders() },
    { name: 'remind-expiring-transfers', everyMs: 15 * 60_000, run: () => checkout.remindExpiringTransfers() },
    { name: 'expire-transfer-payments', everyMs: 5 * 60_000, run: () => subscriptions.expireStaleTransferPayments() },
    // Before the expiry job, so a plan ending today is still reminded.
    { name: 'remind-renewals', everyMs: 24 * 3_600_000, run: () => subscriptions.remindRenewals() },
    { name: 'expire-transfer-subscriptions', everyMs: 24 * 3_600_000, run: () => subscriptions.expireTransferSubscriptions() },
    // Sequential and slow on purpose (Apple rate limits); a no-op without an App Store Connect key. First run at 03:00 UAE (23:00 UTC), never at boot: a restart must not hit Apple.
    { name: 'sync-app-store-catalog', everyMs: 24 * 3_600_000, firstRunInMs: msUntilUtcHour(clock.now(), 23), run: () => appStoreSync.syncAppStoreCatalog() },
    // Keeps the sync rule snapshot fresh (reloads once the 30 s cache is stale), so no instance prices with an old VAT for long.
    {
      name: 'refresh-site-settings',
      everyMs: 10_000,
      runAtBoot: false, // index.ts warms the cache before serving
      run: async () => {
        await siteSettings.rules();
        return null; // quiet: the scheduler logs non-zero results
      },
    },
    // UAE tax invoices for new payments and credit notes for refunds (nothing until a TRN is set).
    { name: 'issue-tax-documents', everyMs: 10 * 60_000, run: () => taxDocuments.issuePending() },
    // Recorded-course seats from organization packs whose access has ended.
    { name: 'expire-organization-seats', everyMs: 60 * 60_000, run: () => organizations.expireSeats() },
    // Welcome, inactivity nudges and win-back messages (each sent once per user and key).
    { name: 'lifecycle-messages', everyMs: 60 * 60_000, run: () => lifecycleMessages.run() },
    // Badges for recently active learners and the one late-week goal reminder (each once).
    { name: 'learning-progress', everyMs: 60 * 60_000, run: () => progress.run() },
    // Live class reminders (24 h, 1 h, 10 min before) and the missed-class notice with the recording.
    { name: 'remind-sessions', everyMs: 5 * 60_000, run: () => sessionReminders.run() },
    // Referral rewards once the friend's first payment has passed the earning hold without a refund.
    { name: 'referral-rewards', everyMs: 60 * 60_000, run: () => referrals.run() },
    // All-access teacher shares, once per paid period after it ends (split by minutes watched). Idempotent.
    { name: 'settle-all-access-periods', everyMs: 60 * 60_000, run: () => allAccessEarnings.run() },
    // Lesson videos still encoding at the video service (webhooks can be lost). A no-op without MediaConvert.
    { name: 'sync-lesson-streams', everyMs: 2 * 60_000, run: () => lessonStreaming.syncProcessing() },
    ...(config.VIDEO_TRANSCODE_BACKFILL === 'true' && adapters.transcoder?.enabled
      ? [{ name: 'backfill-lesson-streams', everyMs: 60 * 60_000, runAtBoot: false, run: () => lessonStreaming.backfill(5) }]
      : []),
    // Provider payouts still in flight (webhooks can be lost). A no-op without a payout provider.
    { name: 'poll-provider-payouts', everyMs: 15 * 60_000, run: () => payoutDispatch.poll() },
    // AI class recaps from the audio recordings (a no-op until Transcription and General chat models are set).
    { name: 'session-recaps', everyMs: 5 * 60_000, run: async () => {
      const r = await recaps.processPending(2);
      return r.ready + r.skipped + r.failed ? r : null;
    } },
    // Knowledge base: find new, changed and deleted content, then index a few sources at a time (embedding calls are rate-limited).
    { name: 'knowledge-sync', everyMs: 10 * 60_000, run: () => knowledge.sync() },
    {
      name: 'knowledge-index',
      everyMs: 60_000,
      run: async () => {
        const r = await knowledge.indexPending(5);
        return r.indexed + r.unchanged + r.failed ? r : null;
      },
    },
    { name: 'release-matured-earnings', everyMs: 60 * 60_000, run: async () => ({ released: await payouts.releaseMatured() }) },
  ];

  // AI assistant: every tool calls the services above as the signed-in user.
  const assistant = new AssistantService(
    new PrismaAssistantRepository(db),
    aiGateway,
    [
      ...knowledgeTools(knowledge),
      ...studentTools(services),
      ...teacherTools(services),
      ...adminTools({
        ...services,
        pendingTransfers: async () => {
          const statuses = ['VERIFYING', 'AMOUNT_MISMATCH'] as const;
          const [seats, plans] = await Promise.all([
            services.orders.list({ statuses: [...statuses], method: 'BANK_TRANSFER', skip: 0, take: 20 }),
            services.subscriptionTransfers.list({ statuses: [...statuses], skip: 0, take: 20 }),
          ]);
          return { seats: seats.items, plans: plans.items, total: seats.total + plans.total };
        },
      }),
    ],
    new PrismaAuditLog(db),
    clock,
  );

  return { config, auth, adapters, services: { ...services, assistant }, jobs };
}

export type Container = ReturnType<typeof createContainer>;
