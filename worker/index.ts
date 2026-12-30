import { isReviewBearerRequest } from "../src/lib/store-review-identity";
import { drainCustomerHubEmails } from "../src/lib/customer-hub-email-server";
import handler from "vinext/server/app-router-entry";
import { getD1 } from "../db";
import { getCustomerProjectEvidenceBucket } from "../src/lib/customer-project-evidence-bucket";
import { dispatchAdminNotificationDeliveries } from "../src/lib/admin-notification-delivery";
import { adminNotificationStatement } from "../src/lib/admin-notifications";
import { createSharedLeadRateLimiter } from "../src/lib/lead-rate-limit.mjs";
import { securityActivity, securityNotice } from "../src/lib/security-activity";
import { processCreditexAuditCallRecordings } from "../src/lib/creditex-audit-call-server";
import { syncCertificatePriceHistory } from "../src/lib/certificate-prices-server";
import {
  CUSTOMER_OPPORTUNITY_DISPATCH_HEADER,
  drainCustomerOpportunityDispatchJobs,
} from "../src/lib/customer-opportunity-dispatch-server";
import {
  CUSTOMER_PROJECT_ACTIVITY_DISPATCH_HEADER,
  drainCustomerProjectActivityDeliveries,
} from "../src/lib/customer-project-activity-notification-server";
import {
  OPPORTUNITY_NOTIFICATION_DISPATCH_HEADER,
  drainOpportunityNotificationDeliveries,
  drainOpportunityNotificationDeliveriesForOpportunity,
} from "../src/lib/opportunity-notification-server";
import {
  shouldDrainOpportunityNotificationBacklog,
  takeOpportunityNotificationDispatch,
} from "../src/lib/opportunity-notification-retry";
import {
  drainPublicPlanQuotePhotoCleanup,
  shouldDrainPublicPlanQuotePhotoCleanup,
} from "../src/lib/public-plan-quote-photo-cleanup";
import { drainPublicPlanDeliveries } from "../src/lib/public-plan-delivery-server";
import {
  PUBLIC_PLAN_DELIVERY_DISPATCH_HEADER,
  shouldDrainPublicPlanDeliveryBacklog,
  takePublicPlanDeliveryDispatch,
} from "../src/lib/public-plan-delivery-retry";
import { createOpportunityFromLead } from "../src/lib/opportunity-server";
import {
  type CreditexSresArtifactStore,
} from "../src/lib/creditex-sres-registry-server";
import {
  type CreditexOfficialProductArtifactStore,
} from "../src/lib/creditex-official-product-registry-server";
import {
  CREDITEX_PRODUCT_REGISTRY_FLEET_LEASE_CODE,
} from "../src/lib/creditex-official-product-registry";
import {
  CREDITEX_PRODUCT_REGISTRY_DISPATCH_HEADER,
  creditexAutomaticProductRegistryMaintenanceTargets,
  drainCreditexProductRegistryMaintenance,
} from "../src/lib/creditex-product-registry-maintenance";
import { ensureTlinkSchemaGuards } from "../src/lib/tlink-schema-guards";
import { generateDueServiceJobs } from "../src/lib/trade-recurring-jobs-server";
import { cleanupUnreferencedTradeIssuedDocuments } from "../src/lib/trade-issued-document-cleanup";
import { cleanupExpiredTradeMapLocations } from "../src/lib/trade-map-location-cache";
import { drainTradeMapPreparation, queueTradeMapPreparation } from "../src/lib/trade-map-preparation";
import { queueTradeMapMaintenance } from "../src/lib/trade-map-maintenance";
import { clearExpiredFleetShares } from "../src/lib/trade-fleet-server";
import { getGnafDirectory } from "../src/lib/gnaf-directory-server";
import { drainTradeCrmJobMediaCleanup } from "../src/lib/trade-crm-job-media-cleanup";
import {
  drainTradeTeamMemberFileCleanup,
  type TradeTeamMemberCleanupBucket,
} from "../src/lib/trade-team-member-file-cleanup";
import {
  drainTradeTeamDocumentExpiryEmails,
  enqueueTradeTeamDocumentExpiryWarnings,
} from "../src/lib/trade-team-document-expiry-server";
import {
  sendServiceReminderProviderMessage,
  serviceReminderProviderConfiguration,
} from "../src/lib/service-reminder-delivery";
import { drainTradeQuoteDeliveries } from "../src/lib/trade-quote-delivery-server";
import { queueTradeQuoteDeliveryDispatch } from "../src/lib/trade-quote-delivery-dispatch";
import { queueAccountingDispatch } from "../src/lib/trade-accounting-automation-dispatch";
import { drainAccountingDispatches } from "../src/lib/trade-accounting-automation";
import { exportAcceptedInvoiceAutomatically } from "../src/lib/trade-accounting-server";
import { drainAcceptedInvoiceEmails } from "../src/lib/trade-accepted-invoice-delivery-server";
import { processBusinessFollowUps } from "../src/lib/trade-follow-ups-runtime";
import { processSmsAutomations } from "../src/lib/trade-sms-automation-runtime";
import { processManagedSmsRentals } from "../src/lib/trade-sms-account-server";
import {
  canonicalPublicTarget,
  publicRedirectTarget,
  shouldApplyCanonicalHostRedirect,
} from "../src/lib/public-redirects.mjs";
import { releaseIdentityFromEnvironment } from "../src/lib/release-identity.mjs";
import { publicPageCacheKey, publicPageCacheResponse } from "../src/lib/public-page-cache.mjs";
import { removeExpiredIntegrationStates } from "../src/lib/myob-security-audit";
import { resolveCouncilPublicHost, isCouncilPlatformHost, COUNCIL_PUBLIC_REFERENCE_HEADER, type CouncilPublicHostDecision } from "../src/lib/council-public-branding";
import { runCouncilMonthlyReports, hasDueCouncilMonthlyReports, drainCouncilMonthlyReportEmails, type CouncilMonthlyArtifactStore } from "../src/lib/council-monthly-report-server";

const HTML_CACHE_CONTROL = "public, max-age=0, s-maxage=120, stale-while-revalidate=600";
const PRIVATE_HTML_CACHE_CONTROL = "private, no-store, max-age=0";
const NOTIFICATION_DELIVERY_CRON = "* * * * *";
const DAILY_MAINTENANCE_CRON = "15 20 * * *";

type RuntimeCacheStorage = CacheStorage & { default?: Cache };

function secureResponse(response: Response, request: Request, environment?: unknown) {
  const headers = new Headers(response.headers);
  const pathname = new URL(request.url).pathname;
  const safetyCustomerReport = pathname === "/reports/safety" || pathname.startsWith("/reports/safety/")
    || pathname === "/api/trade-safety-check-report";
  if (
    (pathname === "/account" || pathname.startsWith("/account/") || pathname.startsWith("/direct-trade/") || safetyCustomerReport)
    && (headers.get("content-type") || "").includes("text/html")
  ) {
    headers.set("Cache-Control", PRIVATE_HTML_CACHE_CONTROL);
  }
  if (pathname.startsWith("/api/") && (request.headers.has("authorization") || request.headers.has("cookie")
    || headers.has("set-cookie") || response.status === 401 || response.status === 403)) {
    headers.set("Cache-Control", PRIVATE_HTML_CACHE_CONTROL);
    headers.set("CDN-Cache-Control", "no-store");
  }
  const assessmentPage = /^\/direct-trade\/(dashboard|team)\/?$/.test(pathname);
  const teamMediaPage = assessmentPage || /^\/direct-trade\/messages\/?$/.test(pathname);
  const microphonePolicy = teamMediaPage || pathname === "/council" || pathname === "/council/" || pathname === "/creditex/compliance"
    || pathname === "/creditex/compliance/" ? "(self)" : "()";
  headers.set("Permissions-Policy", `camera=${teamMediaPage ? "(self)" : "()"}, geolocation=${assessmentPage ? "(self)" : "()"}, microphone=${microphonePolicy}`);
  headers.set("Referrer-Policy", safetyCustomerReport ? "no-referrer" : "strict-origin-when-cross-origin");
  if (safetyCustomerReport) headers.set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  // Baseline document restrictions; Firebase sign-in and existing embeds keep their own sources.
  headers.append("Content-Security-Policy", "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
  if (pathname === "/api/health") {
    const releaseId = releaseIdentityFromEnvironment(environment);
    if (releaseId) headers.set("X-Release-Id", releaseId);
  }
  if (new URL(request.url).protocol === "https:") {
    headers.set("Strict-Transport-Security", "max-age=31536000");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function queueCustomerOpportunityDispatch(
  response: Response,
  ctx: ExecutionContext,
) {
  const jobId = response.headers.get(CUSTOMER_OPPORTUNITY_DISPATCH_HEADER) || "";
  if (!jobId) return response;
  const headers = new Headers(response.headers);
  headers.delete(CUSTOMER_OPPORTUNITY_DISPATCH_HEADER);
  ctx.waitUntil(
    drainCustomerOpportunityDispatchJobs({ jobId }).then(() => undefined).catch((error) => {
      console.error(
        "Customer opportunity dispatch failed.",
        error instanceof Error ? error.message : "Unknown error",
      );
    }),
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function queueCustomerProjectActivityDispatch(
  response: Response,
  ctx: ExecutionContext,
) {
  const deliveryId =
    response.headers.get(CUSTOMER_PROJECT_ACTIVITY_DISPATCH_HEADER) || "";
  if (!deliveryId) return response;
  const headers = new Headers(response.headers);
  headers.delete(CUSTOMER_PROJECT_ACTIVITY_DISPATCH_HEADER);
  ctx.waitUntil(
    drainCustomerProjectActivityDeliveries({ deliveryId })
      .then(() => undefined)
      .catch((error) => {
        console.error(
          "Customer project activity delivery failed.",
          error instanceof Error ? error.message : "Unknown error",
        );
      }),
  );
  ctx.waitUntil(
    dispatchAdminNotificationDeliveries()
      .then(() => undefined)
      .catch((error) => {
        console.error(
          "Admin notification delivery failed.",
          error instanceof Error ? error.message : "Unknown error",
        );
      }),
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function queueOpportunityNotificationDispatch(
  response: Response,
  ctx: ExecutionContext,
) {
  const dispatch = takeOpportunityNotificationDispatch(
    response,
    OPPORTUNITY_NOTIFICATION_DISPATCH_HEADER,
  );
  const { opportunityId } = dispatch;
  if (!opportunityId) return response;
  ctx.waitUntil(
    drainOpportunityNotificationDeliveriesForOpportunity({ opportunityId })
      .then((result) => {
        if (result.failed > 0 || result.waitingForChannel > 0) {
          console.error("Opportunity notification delivery remains pending.", {
            attempted: result.attempted,
            failed: result.failed,
            waitingForChannel: result.waitingForChannel,
          });
        }
      })
      .catch((error) => {
        console.error(
          "Opportunity notification delivery failed.",
          error instanceof Error ? error.message : "Unknown error",
        );
      }),
  );
  return dispatch.response;
}

function queuePublicPlanDeliveryDispatch(
  response: Response,
  ctx: ExecutionContext,
) {
  const dispatch = takePublicPlanDeliveryDispatch(
    response,
    PUBLIC_PLAN_DELIVERY_DISPATCH_HEADER,
  );
  if (!dispatch.intakeId) return response;
  ctx.waitUntil(
    drainPublicPlanDeliveries({
      intakeId: dispatch.intakeId,
      createOpportunityFromLead,
      dispatchOpportunityNotifications: (opportunityId) =>
        drainOpportunityNotificationDeliveriesForOpportunity({ opportunityId }),
    }).then(() => undefined).catch((error) => {
      console.error(
        "Public plan delivery failed.",
        error instanceof Error ? error.message : "Unknown error",
      );
    }),
  );
  return dispatch.response;
}

function queueCreditexProductRegistryDispatch(
  response: Response,
  ctx: ExecutionContext,
  request: Request,
  workerEnv: unknown,
) {
  const registryCode =
    response.headers.get(CREDITEX_PRODUCT_REGISTRY_DISPATCH_HEADER) || "";
  if (!registryCode) return response;
  const headers = new Headers(response.headers);
  headers.delete(CREDITEX_PRODUCT_REGISTRY_DISPATCH_HEADER);
  const artifactStore = (workerEnv as {
    EVIDENCE?: CreditexOfficialProductArtifactStore & CreditexSresArtifactStore;
  }).EVIDENCE;
  ctx.waitUntil(
    drainCreditexProductRegistryMaintenance({
      database: getD1(),
      preferredRegistryCode: registryCode,
      targets: creditexAutomaticProductRegistryMaintenanceTargets({
        artifactStore,
        environment: workerEnv as Readonly<Record<string, unknown>>,
      }),
    }).then(async (result) => {
      if (result.continuationRequired) {
        await requestCreditexProductRegistryContinuation(
          request,
          registryCode,
          result.continuationDelayMs,
        );
      }
    }).catch((error) => {
      console.error(
        `Official product registry ${registryCode} recovery failed.`,
        error instanceof Error ? error.message : "Unknown error",
      );
    }),
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function requestCreditexProductRegistryContinuation(
  request: Request,
  registryCode: string,
  delayMs = 0,
) {
  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(
      resolve,
      Math.min(Math.max(delayMs, 0), 3_000),
    ));
  }
  const continuationUrl = new URL(
    "/api/creditex/official-products",
    request.url,
  );
  continuationUrl.searchParams.set("continueRegistry", registryCode);
  const response = await fetch(continuationUrl, {
    cache: "no-store",
    headers: {
      Accept: "application/json",
      Origin: continuationUrl.origin,
    },
    method: "GET",
    redirect: "manual",
  });
  await response.text();
  if (!response.ok) {
    throw new Error(
      `Official product registry continuation returned ${response.status}.`,
    );
  }
}

const counterOptions = { env: process.env, getDatabase: getD1, windowMs: 3_600_000 };
const securityCounters = {
  access: createSharedLeadRateLimiter({ ...counterOptions, limit: 12 }),
  files: createSharedLeadRateLimiter({ ...counterOptions, limit: 40 }),
};

function queueBackgroundDispatches(
  response: Response,
  ctx: ExecutionContext,
  request: Request,
  workerEnv: unknown,
) {
  const url = new URL(request.url);
  const activity = securityActivity(url.pathname, request.method, response);
  if (activity) {
    ctx.waitUntil(securityNotice(activity, request, securityCounters).then(async notice => {
      if (notice) await adminNotificationStatement(getD1(), notice).run();
    }).catch(() => console.error("Security activity notice could not be recorded.")));
  }
  const drainsNotificationBacklog = shouldDrainOpportunityNotificationBacklog({
    method: request.method,
    pathname: url.pathname,
    responseOk: response.ok,
  });
  if (drainsNotificationBacklog) {
    ctx.waitUntil(
      drainOpportunityNotificationDeliveries()
        .then((result) => {
          if (result.failed > 0 || result.waitingForChannel > 0) {
            console.error("Opportunity notification backlog remains pending.", {
              attempted: result.attempted,
              failed: result.failed,
              waitingForChannel: result.waitingForChannel,
            });
          }
        })
        .catch((error) => {
          console.error(
            "Opportunity notification backlog delivery failed.",
            error instanceof Error ? error.message : "Unknown error",
          );
        }),
    );
  }
  if (shouldDrainPublicPlanDeliveryBacklog({
    method: request.method,
    pathname: url.pathname,
    responseOk: response.ok,
  })) {
    ctx.waitUntil(
      drainPublicPlanDeliveries({
        createOpportunityFromLead,
        dispatchOpportunityNotifications: (opportunityId) =>
          drainOpportunityNotificationDeliveriesForOpportunity({ opportunityId }),
      })
        .then(() => undefined)
        .catch((error) => {
          console.error(
            "Public plan delivery backlog failed.",
            error instanceof Error ? error.message : "Unknown error",
          );
        }),
    );
  }
  if (shouldDrainPublicPlanQuotePhotoCleanup({
    method: request.method,
    pathname: url.pathname,
    responseOk: response.ok,
  })) {
    ctx.waitUntil(
      drainPublicPlanQuotePhotoCleanup({
        db: getD1(),
        bucket: getCustomerProjectEvidenceBucket(),
      })
        .then(() => undefined)
        .catch((error) => {
          console.error(
            "Public quote photo cleanup failed.",
            error instanceof Error ? error.message : "Unknown error",
          );
        }),
    );
  }
  if (request.method === "GET" && url.pathname === "/api/health" && response.ok) {
    const database = getD1();
    ctx.waitUntil(cleanupExpiredTradeMapLocations(database).catch((error) => {
      console.error("Map location retention cleanup failed.", error instanceof Error ? error.message : "Unknown error");
    }));
    ctx.waitUntil(
      drainTradeQuoteDeliveries({ db: database, limit: 10 })
        .then(() => undefined)
        .catch((error) => {
          console.error(
            "Trade quote delivery recovery failed.",
            error instanceof Error ? error.message : "Unknown error",
          );
        }),
    );
    ctx.waitUntil(
      cleanupUnreferencedTradeIssuedDocuments().then(() => undefined).catch((error) => {
        console.error("Issued document cleanup failed.", error instanceof Error ? error.message : "Unknown error");
      }),
    );
    const bucket = (workerEnv as { EVIDENCE?: TradeTeamMemberCleanupBucket }).EVIDENCE;
    const registryArtifactStore = (workerEnv as {
      EVIDENCE?: CreditexOfficialProductArtifactStore & CreditexSresArtifactStore;
    }).EVIDENCE;
    ctx.waitUntil(
      drainCreditexProductRegistryMaintenance({
        database,
        targets: creditexAutomaticProductRegistryMaintenanceTargets({
          artifactStore: registryArtifactStore,
          environment: workerEnv as Readonly<Record<string, unknown>>,
        }),
      }).then(async (result) => {
        if (result.continuationRequired) {
          await requestCreditexProductRegistryContinuation(
            request,
            CREDITEX_PRODUCT_REGISTRY_FLEET_LEASE_CODE,
            result.continuationDelayMs,
          );
        }
      }).catch((error) => {
        console.error(
          "Official product registry health recovery failed.",
          error instanceof Error ? error.message : "Unknown error",
        );
      }),
    );
    if (bucket) {
      ctx.waitUntil(
        drainTradeTeamMemberFileCleanup({ db: database, bucket })
          .then(() => undefined)
          .catch((error) => {
            console.error("Team member file cleanup failed.", error instanceof Error ? error.message : "Unknown error");
          }),
      );
      ctx.waitUntil(
        drainTradeCrmJobMediaCleanup({ db: database, bucket })
          .then(() => undefined)
          .catch((error) => {
            console.error("Accepted job file cleanup failed.", error instanceof Error ? error.message : "Unknown error");
          }),
      );
    }
  }
  response = queueAccountingDispatch(response, {
    waitUntil: (promise) => ctx.waitUntil(promise),
    drain: (invoiceId) => Promise.all([
      drainAccountingDispatches({ db: getD1(), invoiceId, exportInvoice: exportAcceptedInvoiceAutomatically }),
      drainAcceptedInvoiceEmails({ db: getD1(), invoiceId }),
    ]),
    onError: () => console.error("Automatic invoice dispatch failed; the durable queues will retry."),
  });
  response = queueTradeMapPreparation(response, {
    waitUntil: (promise) => ctx.waitUntil(promise),
    drain: (ownerUid) => drainTradeMapPreparation({ db: getD1(), getDirectory: getGnafDirectory, ownerUid }).then((result) => {
      if (result.failed) console.error("Automatic map preparation is waiting for a directory retry.");
    }),
    onError: () => console.error("Automatic map preparation will resume from the durable queue."),
  });
  response = queueTradeMapMaintenance(request, response, {
    waitUntil: (promise) => ctx.waitUntil(promise),
    drain: async () => {
      const db = getD1();
      await ensureTlinkSchemaGuards(db);
      const result = await drainTradeMapPreparation({ db, getDirectory: getGnafDirectory, maxBatches: 1 });
      console.info("Automatic map maintenance completed.", result);
      return result;
    },
    onError: () => console.error("Automatic map maintenance remains queued for retry."),
  });
  return queueTradeQuoteDeliveryDispatch(queuePublicPlanDeliveryDispatch(queueCreditexProductRegistryDispatch(queueCustomerProjectActivityDispatch(
    queueOpportunityNotificationDispatch(
      queueCustomerOpportunityDispatch(response, ctx),
      ctx,
    ),
    ctx,
  ), ctx, request, workerEnv), ctx), {
    waitUntil: (promise) => ctx.waitUntil(promise),
    drain: (deliveryId) => drainTradeQuoteDeliveries({ db: getD1(), deliveryId }),
    onError: (error) => {
      console.error(
        "Trade quote delivery dispatch failed.",
        error instanceof Error ? error.message : "Unknown error",
      );
    },
  });
}

function canonicalHostRedirect(request: Request, environment: unknown) {
  if (!shouldApplyCanonicalHostRedirect(request.url, environment)) return null;
  const target = canonicalPublicTarget(request.url, request.method);
  return target
    ? secureResponse(Response.redirect(target, 308), request)
    : null;
}

function legacyPathRedirect(request: Request) {
  if (!["GET", "HEAD"].includes(request.method)) return null;
  const target = publicRedirectTarget(request.url);
  return target
    ? secureResponse(Response.redirect(target, 308), request)
    : null;
}

const worker = {
  async fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
    const ingressHeaders = new Headers(request.headers);
    ingressHeaders.delete(COUNCIL_PUBLIC_REFERENCE_HEADER);
    request = new Request(request, { headers: ingressHeaders });
    let publicHost: CouncilPublicHostDecision = { kind: "platform" };
    if (!isCouncilPlatformHost(request.url)) {
      try {
        publicHost = await resolveCouncilPublicHost(getD1(), request.url, request.method);
      } catch {
        publicHost = { kind: "deny" };
      }
    }
    if (publicHost.kind === "deny") {
      return secureResponse(new Response("This council journey is unavailable.", { status: 404, headers: { "Cache-Control": PRIVATE_HTML_CACHE_CONTROL } }), request, env);
    }
    if (publicHost.kind === "council") {
      const headers = new Headers(request.headers);
      headers.delete("cookie");
      headers.delete("authorization");
      headers.set(COUNCIL_PUBLIC_REFERENCE_HEADER, publicHost.code);
      const target = new URL(request.url);
      if (publicHost.rewritePath) target.pathname = publicHost.rewritePath;
      const routedRequest = new Request(target, new Request(request, { headers }));
      const handled = await handler.fetch(routedRequest, env as never, ctx as never);
      const response = secureResponse(queueBackgroundDispatches(handled, ctx, routedRequest, env), routedRequest, env);
      const publicHeaders = new Headers(response.headers);
      publicHeaders.set("Cache-Control", PRIVATE_HTML_CACHE_CONTROL);
      publicHeaders.delete("Set-Cookie");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: publicHeaders });
    }
    const pathRedirect = legacyPathRedirect(request);
    if (pathRedirect) return pathRedirect;
    const redirect = canonicalHostRedirect(request, env);
    if (redirect) return redirect;

    if (request.method === "GET" && new URL(request.url).pathname === "/api/health") {
      await ensureTlinkSchemaGuards(getD1());
    }
    // Review tokens use a dot, which the live TLinkField token parser rejects.
    if (request.headers.get("authorization")?.startsWith("TLinkField review.") || await isReviewBearerRequest(request)) {
      const { routeStoreReview } = await import("../src/lib/store-review-gateway");
      return secureResponse(await routeStoreReview(request), request, env);
    }
    const cacheKey = publicPageCacheKey(request, env);
    if (!cacheKey) {
      const handled = await handler.fetch(request, env as never, ctx as never);
      return secureResponse(queueBackgroundDispatches(handled, ctx, request, env), request, env);
    }

    const cache = (globalThis as unknown as { caches?: RuntimeCacheStorage }).caches?.default;
    if (cache) {
      const cached = await cache.match(cacheKey).catch((error) => {
        console.warn("Public document cache lookup failed.", error instanceof Error ? error.message : "Unknown error");
        return undefined;
      });
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("Cache-Control", HTML_CACHE_CONTROL);
        headers.set("X-AEA-Document-Cache", "hit");
        return secureResponse(new Response(cached.body, { status: cached.status, headers }), request);
      }
    }

    const handled = await handler.fetch(request, env as never, ctx as never);
    const response = secureResponse(queueBackgroundDispatches(handled, ctx, request, env), request);
    const cacheable = publicPageCacheResponse(response.clone());
    if (!cacheable) return response;
    if (cache) ctx.waitUntil(cache.put(cacheKey, cacheable).catch((error) => {
      console.warn("Public document cache write failed.", error instanceof Error ? error.message : "Unknown error");
    }));
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", HTML_CACHE_CONTROL);
    headers.set("X-AEA-Document-Cache", cache ? "miss" : "unavailable");
    return new Response(response.body, { status: response.status, headers });
  },
  async scheduled(controller: ScheduledController, workerEnv: unknown, ctx: ExecutionContext) {
    const tasks: Promise<unknown>[] = [];
    if (controller.cron === NOTIFICATION_DELIVERY_CRON) {
      tasks.push(clearExpiredFleetShares(getD1(), Date.now())
        .catch(() => console.error("Expired location shares could not be cleared.")));
      const councilArtifactStore = (workerEnv as { EVIDENCE?: CouncilMonthlyArtifactStore }).EVIDENCE;
      if (councilArtifactStore) tasks.push(drainCouncilMonthlyReportEmails({ db: getD1(), artifactStore: councilArtifactStore })
        .catch(() => console.error("Council monthly report email queue could not be processed.")));
      if (councilArtifactStore) tasks.push(hasDueCouncilMonthlyReports(getD1()).then(async due => {
        if (!due) return;
        await runCouncilMonthlyReports({ db: getD1(), artifactStore: councilArtifactStore, buildPdf: async bundle => {
          const { createCouncilMonthlyReportPdf } = await import("../src/lib/council-monthly-report-pdf");
          return createCouncilMonthlyReportPdf(bundle);
        } });
      }).catch(() => console.error("Council monthly report generation queue could not be processed.")));
      const teamMemberBucket = (workerEnv as { EVIDENCE?: TradeTeamMemberCleanupBucket }).EVIDENCE;
      const documentExpiryEmail = serviceReminderProviderConfiguration().email;
      const registryArtifactStore = (workerEnv as {
        EVIDENCE?: CreditexOfficialProductArtifactStore
          & CreditexSresArtifactStore;
      }).EVIDENCE;
      const registryEnvironment = workerEnv as Readonly<Record<string, unknown>>;
      tasks.push(
        ensureTlinkSchemaGuards(getD1()).then(() => drainTradeMapPreparation({ db: getD1(), getDirectory: getGnafDirectory, maxBatches: 20 })).then((result) => {
          if (result.failed) console.error("Automatic map preparation is waiting for a directory retry.");
        }).catch(() => console.error("Automatic map preparation queue could not be processed.")),
        processBusinessFollowUps(getD1()).catch(() => {
          console.error("Business follow-up reminders could not be processed.");
        }),
        processSmsAutomations(getD1()).catch(() => {
          console.error("Automatic SMS reminders could not be processed.");
        }),
        processManagedSmsRentals(getD1()).catch(() => {
          console.error("Managed SMS number rentals could not be processed.");
        }),
        drainAcceptedInvoiceEmails({ db: getD1() }).catch(() => {
          console.error("Automatic accepted invoice email queue could not be processed.");
        }),
        drainAccountingDispatches({ db: getD1(), exportInvoice: exportAcceptedInvoiceAutomatically }).catch(() => {
          console.error("Automatic invoice accounting queue could not be processed.");
        }),
        removeExpiredIntegrationStates(getD1()).catch(() => {
          console.error("Integration state retention cleanup failed.", { code: "OAUTH_STATE_CLEANUP_FAILED" });
        }),
        processCreditexAuditCallRecordings(getD1()).catch(() => {
          console.error("Creditex audit recording custody retry failed.");
        }),
        drainCreditexProductRegistryMaintenance({
          database: getD1(),
          scheduled: true,
          targets: creditexAutomaticProductRegistryMaintenanceTargets({
            artifactStore: registryArtifactStore,
            environment: registryEnvironment,
          }),
        }).catch((error) => {
          console.error(
            "Official product registry scheduled refresh failed.",
            error instanceof Error ? error.message : "Unknown error",
          );
        }),
        ensureTlinkSchemaGuards(getD1()).catch((error) => {
          console.error("TLink schema guard installation failed.", error instanceof Error ? error.message : "Unknown error");
          throw error;
        }),
        drainCustomerOpportunityDispatchJobs().catch((error) => {
          console.error("Customer opportunity dispatch failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        drainOpportunityNotificationDeliveries().catch((error) => {
          console.error("Opportunity notification delivery failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        drainCustomerProjectActivityDeliveries().catch((error) => {
          console.error("Customer project activity delivery failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        dispatchAdminNotificationDeliveries().catch((error) => {
          console.error("Admin notification delivery failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        drainPublicPlanQuotePhotoCleanup({
          db: getD1(),
          bucket: getCustomerProjectEvidenceBucket(),
        }).catch((error) => {
          console.error("Public quote photo cleanup failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        drainCustomerHubEmails(getD1()).catch(() => console.error("Customer Q&A email dispatch failed.")),
        drainPublicPlanDeliveries({
          createOpportunityFromLead,
          dispatchOpportunityNotifications: (opportunityId) =>
            drainOpportunityNotificationDeliveriesForOpportunity({ opportunityId }),
        }).catch((error) => {
          console.error("Public plan delivery failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        drainTradeQuoteDeliveries({ db: getD1() }).catch((error) => {
          console.error("Trade quote delivery failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        cleanupUnreferencedTradeIssuedDocuments().catch((error) => {
          console.error("Issued document cleanup failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        enqueueTradeTeamDocumentExpiryWarnings({ db: getD1() })
          .then(() => drainTradeTeamDocumentExpiryEmails({
            db: getD1(),
            emailConfigured: documentExpiryEmail.configured,
            sendEmail: (message) => sendServiceReminderProviderMessage(message),
          }))
          .catch((error) => {
            console.error("Team document expiry notification failed.", error instanceof Error ? error.message : "Unknown error");
          }),
      );
      if (teamMemberBucket) {
        tasks.push(drainTradeTeamMemberFileCleanup({ db: getD1(), bucket: teamMemberBucket }).catch((error) => {
          console.error("Team member file cleanup failed.", error instanceof Error ? error.message : "Unknown error");
        }));
        tasks.push(drainTradeCrmJobMediaCleanup({ db: getD1(), bucket: teamMemberBucket }).catch((error) => {
          console.error("Accepted job file cleanup failed.", error instanceof Error ? error.message : "Unknown error");
        }));
      }
    }
    if (controller.cron === DAILY_MAINTENANCE_CRON) {
      const db = getD1();
      const councilArtifactStore = (workerEnv as { EVIDENCE?: CouncilMonthlyArtifactStore }).EVIDENCE;
      if (councilArtifactStore) tasks.push(runCouncilMonthlyReports({ db, artifactStore: councilArtifactStore, buildPdf: async bundle => {
        const { createCouncilMonthlyReportPdf } = await import("../src/lib/council-monthly-report-pdf");
        return createCouncilMonthlyReportPdf(bundle);
      } })
        .catch(() => console.error("Council monthly report generation could not be processed.")));
      tasks.push(
        cleanupExpiredTradeMapLocations(db).catch((error) => {
          console.error("Map location retention cleanup failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        generateDueServiceJobs(db, { limit: 200 }).catch((error) => {
          console.error("Recurring service job generation failed.", error instanceof Error ? error.message : "Unknown error");
        }),
        syncCertificatePriceHistory(db).catch((error) => {
          console.error("Certificate price refresh failed.", error instanceof Error ? error.message : "Unknown error");
        }),
      );
    }
    ctx.waitUntil(Promise.all(tasks).then(() => undefined));
  },
};

export default worker;
