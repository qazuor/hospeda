# Cron System Documentation

Comprehensive guide to the Hospeda API cron system for scheduling and managing recurring jobs across multiple deployment environments.

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [Configuration](#configuration)
- [Deployment Environments](#deployment-environments)
- [Security](#security)
- [Adding New Jobs](#adding-new-jobs)
- [Testing & Monitoring](#testing--monitoring)
- [Registered Jobs](#registered-jobs)
- [Troubleshooting](#troubleshooting)

---

## Architecture Overview

The cron system uses a flexible adapter pattern to support multiple deployment environments while maintaining a single codebase.

### System Components

```
┌─────────────────────────────────────────────────────────────┐
│                     API Server Startup                       │
│                    (apps/api/src/index.ts)                   │
└───────────────────────────┬─────────────────────────────────┘
                            │
                            │ if NODE_ENV !== 'test'
                            ▼
┌─────────────────────────────────────────────────────────────┐
│                    Cron Bootstrap                            │
│                (apps/api/src/cron/bootstrap.ts)              │
│                                                              │
│  1. Read HOSPEDA_CRON_ADAPTER from environment               │
│  2. Load enabled jobs from registry                         │
│  3. Select and initialize adapter                           │
└───────────────────────────┬─────────────────────────────────┘
                            │
                            │
         ┌──────────────────┼──────────────────┐
         │                  │                  │
         ▼                  ▼                  ▼
    ┌─────────┐      ┌────────────┐     ┌─────────┐
    │ manual  │      │ node-cron  │     │ vercel  │
    └─────────┘      └────────────┘     └─────────┘
         │                  │                  │
         │                  │                  │
         ▼                  ▼                  ▼
    No scheduling    In-process         External
    (HTTP only)      scheduling      (Vercel Cron)
```

### Data Flow

#### Job Registration (Registry Pattern)

```
Job Definition Files          →    Registry         →    Bootstrap
────────────────────               ──────────            ──────────
trial-machine-expiry.job.ts        cronJobs[]           Load enabled jobs
billing-reconciliation-sweep.job.ts getCronJob()        Select adapter
notification-schedule.job.ts       getEnabledCronJobs() Schedule jobs
subscription-window-expiry.job.ts
```

#### Job Execution Flow

```
Trigger Source                     →    Authentication    →    Handler
──────────────                          ────────────           ────────
Vercel Cron (external)                  Verify X-Cron-Secret   Execute job logic
node-cron scheduler (internal)          Return 401 if invalid  Return CronJobResult
Manual HTTP request
```

#### Job Handler Pattern

Every job handler receives a `CronJobContext` and returns a `CronJobResult`:

```typescript
interface CronJobContext {
  logger: Logger;
  startedAt: Date;
  runId: string;         // fresh UUID per run (HOS-1424)
  correlationId: string; // the run's correlation (HOS-1424)
  dryRun: boolean;
}

interface CronJobResult {
  success: boolean;
  message: string;
  processed: number;
  errors: number;
  durationMs: number;
  details?: Record<string, unknown>;
}
```

#### Time zone: schedules are read on the Buenos Aires wall clock (HOS-1424)

Every schedule is registered with node-cron's per-task option
`{ timezone: 'America/Argentina/Buenos_Aires' }` (`MARKET_TIMEZONE` from
`@repo/utils`), so `0 8 * * *` fires at **08:00 in Buenos Aires** (11:00 UTC)
whatever zone the process runs in. `TZ` is never set or read. The admin panel's
"next run" is computed in the same zone.

Before HOS-1424 the scheduler fixed no zone, so on the VPS (UTC) every
expression was read in UTC. The expressions were **not** compensated when the
zone was fixed (owner decision): every job with a fixed hour now runs three
hours later in real time than it used to. Jobs that only use the minute field
(`* * * * *`, `*/5 * * * *`, `0 * * * *`) are unaffected.

Windows expressed in days ("three days before", "today so far") are computed on
the same calendar with `startOfMarketDay()` from `@repo/utils`; instants are
always stored in UTC (NUCLEO/07 §3).

#### Run id and correlation (HOS-1424)

Each scheduled tick and each manual trigger gets a fresh `runId` and a run
`correlationId`; both are stamped on every log line of the run, so a run can be
read whole. A manual trigger uses the correlation of the admin request that
started it (echoed in the `X-Correlation-ID` response header). A job that
processes items also carries, per item, **the item's own** correlation: the one
stored on the entity (e.g. `email_outbox.correlation_id`), or one minted for the
item when the entity has none. `cron_runs` is unchanged and does not store either
id.

---

## Configuration

### Environment Variables

#### Required

```bash
# HOSPEDA_CRON_SECRET - Required for all adapters except when HOSPEDA_DISABLE_AUTH=true
# Use a strong random secret (32+ characters recommended)
HOSPEDA_CRON_SECRET=change-me-to-a-random-secret
```

**How to generate a secure secret:**

```bash
# Option 1: OpenSSL
openssl rand -hex 32

# Option 2: Node.js
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Option 3: Online generator (use with caution)
# https://www.random.org/strings/
```

#### Optional

```bash
# HOSPEDA_CRON_ADAPTER - Determines how jobs are scheduled
# Options: 'manual' (default), 'node-cron', 'vercel', 'qstash'
HOSPEDA_CRON_ADAPTER=qstash

# HOSPEDA_DISABLE_AUTH - Disable authentication (DEVELOPMENT ONLY!)
# WARNING: NEVER set to true in production
# Default: false
HOSPEDA_DISABLE_AUTH=false

# QStash credentials (only when HOSPEDA_CRON_ADAPTER=qstash)
# Get them at https://console.upstash.com/qstash:
#   - QSTASH_TOKEN: bearer token used by scripts/setup-qstash-schedules.ts
#     to provision schedules. NOT consumed at runtime.
#   - QSTASH_CURRENT_SIGNING_KEY: verifies the Upstash-Signature header
#     on every incoming production cron request.
#   - QSTASH_NEXT_SIGNING_KEY: accepted during scheduled key rotation.
QSTASH_TOKEN=<bearer token>
QSTASH_CURRENT_SIGNING_KEY=sig_xxx
QSTASH_NEXT_SIGNING_KEY=sig_xxx
```

The Zod schema in `apps/api/src/utils/env.ts` cross-validates these:
setting `HOSPEDA_CRON_ADAPTER=qstash` requires both signing keys, and
setting one signing key without the other fails startup with a clear
message. The bearer token (`QSTASH_TOKEN`) is only needed by the
provisioning script — it is not validated at runtime.

### HOSPEDA_CRON_ADAPTER Options

| Adapter | When to Use | Scheduling Behavior | Requirements |
|---------|-------------|---------------------|--------------|
| `manual` | Local development, debugging | None — manual trigger only | None |
| `node-cron` | VPS, self-hosted, Docker | In-process automatic scheduling | `node-cron` package |
| `vercel` | Vercel deployment, daily-only schedules on the Hobby plan | External via Vercel Cron | `crons` array in `vercel.json` |
| `qstash` | Vercel deployment with sub-daily schedules, multi-platform | External via Upstash QStash, signed requests | QStash account, signing keys, `setup-qstash-schedules.ts` |

---

## Deployment Environments

### Local Development (manual)

**Best for:** Quick testing, debugging individual jobs

**Setup:**

```bash
# .env.local
HOSPEDA_CRON_ADAPTER=manual  # or omit (defaults to manual)
HOSPEDA_CRON_SECRET=dev-secret-123  # Use simple secret for dev

# Optional: Disable auth for easier testing
HOSPEDA_DISABLE_AUTH=true
```

**Usage:**

```bash
# Start server
pnpm dev

# Manually trigger jobs
curl -X POST http://localhost:3001/api/v1/admin/cron/trial-machine-expiry \
  -H "Cookie: $ADMIN_SESSION_COOKIE"

# Test in dry-run mode
curl -X POST "http://localhost:3001/api/v1/admin/cron/trial-machine-expiry?dryRun=true" \
  -H "Cookie: $ADMIN_SESSION_COOKIE"
```

**Expected logs:**

```
[CRON] Initializing cron scheduler (adapter: manual)
[CRON] Using manual adapter - no in-process scheduling needed
```

---

### VPS / Self-Hosted (node-cron)

**Best for:** Traditional VPS hosting, long-running server processes, Docker containers

**Setup:**

```bash
# 1. Install node-cron
pnpm add -D node-cron

# 2. Configure environment
# .env.production
HOSPEDA_CRON_ADAPTER=node-cron
HOSPEDA_CRON_SECRET=<your-production-secret>
NODE_ENV=production
```

**Behavior:**

- Jobs automatically schedule when server starts
- Uses `node-cron` library for in-process scheduling
- Each job triggers via internal HTTP request to `/api/v1/cron/:jobName`
- Includes `X-Cron-Secret` header for authentication

**Expected logs:**

```
[CRON] Initializing cron scheduler (adapter: node-cron)
[CRON] Scheduled job: trial-machine-expiry (schedule: */15 * * * *)
[CRON] Scheduled job: billing-reconciliation-sweep (schedule: 10 2,3,4 * * *)
[CRON] Scheduled job: notification-schedule (schedule: 0 8 * * *)
[CRON] Scheduled job: subscription-window-expiry (schedule: 7-59/15 * * * *)
[CRON] Scheduler started with 4 jobs
```

**Docker Example:**

```dockerfile
FROM node:20-alpine

WORKDIR /app

# Install dependencies
COPY package.json pnpm-lock.yaml ./
RUN npm install -g pnpm && pnpm install

# Copy source
COPY . .

# Build
RUN pnpm build

# Environment
ENV NODE_ENV=production
ENV HOSPEDA_CRON_ADAPTER=node-cron
ENV HOSPEDA_CRON_SECRET=will-be-overridden-by-docker-compose

# Start
CMD ["pnpm", "start"]
```

---

### Vercel (vercel)

**Best for:** Serverless deployment on Vercel platform

**Setup:**

```bash
# 1. Configure environment in Vercel dashboard
HOSPEDA_CRON_ADAPTER=vercel
HOSPEDA_CRON_SECRET=<your-vercel-secret>
```

**2. Create `vercel.json` in API root:**

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "buildCommand": "pnpm build",
  "devCommand": "pnpm dev",
  "installCommand": "pnpm install",
  "framework": null,
  "outputDirectory": "dist",

  "crons": [
    {
      "path": "/api/v1/cron/trial-machine-expiry",
      "schedule": "0 2 * * *"
    },
    {
      "path": "/api/v1/cron/billing-reconciliation-sweep",
      "schedule": "0 */1 * * *"
    },
    {
      "path": "/api/v1/cron/notification-schedule",
      "schedule": "0 8 * * *"
    },
    {
      "path": "/api/v1/cron/subscription-window-expiry",
      "schedule": "0 5 * * *"
    }
  ],

  "env": {
    "NODE_ENV": "production",
    "HOSPEDA_CRON_ADAPTER": "vercel",
    "HOSPEDA_CRON_SECRET": "@cron-secret"
  },

  "headers": [
    {
      "source": "/api/v1/cron/(.*)",
      "headers": [
        {
          "key": "X-Robots-Tag",
          "value": "noindex, nofollow"
        }
      ]
    }
  ]
}
```

**Important Notes:**

- Vercel Cron Jobs must match exactly with registered job names
- Schedule format is standard cron (5-field format)
- Vercel automatically adds `X-Cron-Secret` header from environment
- Maximum 12 cron jobs per project on Hobby plan
- See [Vercel Cron Docs](https://vercel.com/docs/cron-jobs) for limits

**Expected logs:**

```
[CRON] Initializing cron scheduler (adapter: vercel)
[CRON] Using vercel adapter - no in-process scheduling needed
```

---

### Upstash QStash (qstash)

**Best for:** Vercel deployments that need sub-daily schedules without paying for the Pro plan, multi-platform deployments, and any environment where a managed external scheduler is preferable to in-process timers.

**Why QStash:** Vercel's Hobby plan caps cron jobs at daily granularity. QStash is a hosted scheduler that hits arbitrary HTTPS endpoints on a cron expression with sub-minute precision, signed retries, and a free tier of 500 messages per day.

**Setup:**

1. Create a free Upstash account at <https://upstash.com>.
2. In the Upstash Console open **QStash** → copy three values:
   - `QSTASH_TOKEN` — bearer token (under "Tokens").
   - `QSTASH_CURRENT_SIGNING_KEY` — current verification key.
   - `QSTASH_NEXT_SIGNING_KEY` — rotation pair.
3. Add the three to the API's environment in production. For Vercel:

   ```bash
   cd apps/api
   echo "<token>" | vercel env add QSTASH_TOKEN production
   echo "<current key>" | vercel env add QSTASH_CURRENT_SIGNING_KEY production
   echo "<next key>" | vercel env add QSTASH_NEXT_SIGNING_KEY production
   ```

4. Set `HOSPEDA_CRON_ADAPTER=qstash` in the API's production env.
5. Deploy the API at least once so the public URL exists.
6. Provision the schedules from the cron registry:

   ```bash
   QSTASH_TOKEN=<token> \
   HOSPEDA_API_URL=https://<your-api>.vercel.app \
   pnpm tsx scripts/setup-qstash-schedules.ts --dry-run

   # Once the dry-run output looks correct:
   pnpm tsx scripts/setup-qstash-schedules.ts
   ```

   The script reads `apps/api/src/cron/registry.ts` and creates one
   QStash schedule per enabled job, targeting
   `${HOSPEDA_API_URL}/api/v1/cron/<job-name>` with the `schedule` field
   declared on the job definition.

**How it works:**

- Each scheduled firing sends a `POST` request to the cron endpoint with an `Upstash-Signature` JWT header.
- The cron auth middleware (`apps/api/src/cron/middleware.ts`) accepts EITHER a verified `Upstash-Signature` (production) OR the legacy `HOSPEDA_CRON_SECRET` Bearer/`X-Cron-Secret` header (dev/manual). When a signature is present, an invalid one fails closed without falling back to the secret path.
- The signature is verified using the `@upstash/qstash` `Receiver` class with both signing keys, so key rotation is seamless.
- QStash retries failed deliveries up to 3 times by default and exposes a dead-letter queue in the dashboard.

**Keeping schedules in sync:**

The `setup-qstash-schedules.ts` script is **idempotent**: it creates new schedules, replaces ones whose cron expression changed, and removes orphans whose endpoint is no longer in the registry. The CD workflow (`.github/workflows/cd-production.yml`) re-runs it after every successful API deploy when `QSTASH_TOKEN` is configured as a secret, so the source of truth stays in code.

**Limits and cost:**

- Free tier: 500 messages per day.
- Hospeda's projected load with all 16 enabled jobs is ≈ 470 msgs/day; the heaviest is `conversation-notification` (`*/5 * * * *` = 288/day).
- The first paid tier costs ~$1/month and covers ~10× the load.
- Schedules and dead-letter inspection are exposed in the QStash dashboard.

**Expected logs (API):**

```
[CRON:trial-machine-expiry] Completed { success: true, processed: 0, errors: 0, durationMs: 24, dryRun: false }
```

The cron adapter itself does not log anything specific to QStash — the signing-key verification happens transparently inside `cronAuthMiddleware`. Failed signatures show up as `Invalid Upstash-Signature on cron request` 401 responses.

---

## Security

### Authentication Middleware

All cron endpoints are protected by `cronAuthMiddleware`
(`apps/api/src/cron/middleware.ts`). It accepts authentication through
**either** path — at least one must be configured for cron requests to
succeed:

1. **Upstash QStash signature** — production schedulers send an
   `Upstash-Signature` JWT header. The middleware verifies it with the
   current and next signing keys via the `@upstash/qstash` `Receiver`.
   When the header is present but invalid, the request is rejected
   (no fallback to the shared secret).
2. **Shared secret** (`HOSPEDA_CRON_SECRET`) — a long random value
   provided as a `Bearer` token in the `Authorization` header **or** as
   an `X-Cron-Secret` header. Used for local dev, the admin panel's
   manual trigger, and operators reaching the API directly.

If neither QStash signing keys nor `HOSPEDA_CRON_SECRET` is configured,
cron endpoints return `503` with a configuration error instead of `401`.

### Best Practices

#### DO ✅

- Use a strong random secret (32+ characters, hex or base64)
- Store secret in environment variables (never in code)
- Rotate secrets periodically (every 90 days recommended)
- Use different secrets for staging and production
- Add `X-Robots-Tag: noindex` header to cron endpoints
- Monitor failed authentication attempts

#### DON'T ❌

- Commit secrets to version control
- Use weak/predictable secrets (e.g., "secret123")
- Share secrets between environments
- Disable authentication in production (`HOSPEDA_DISABLE_AUTH=true`)
- Expose cron endpoints publicly without authentication
- Log the secret value (log "secret present" or "secret missing")

### Development Mode

For local development convenience, you can disable authentication:

```bash
# .env.local (NEVER in production!)
HOSPEDA_DISABLE_AUTH=true
```

**When disabled:**

- No `X-Cron-Secret` header required
- Jobs can be triggered without authentication
- Logs will show warning: `[CRON] Authentication disabled (development mode)`

---

## Adding New Jobs

### Step-by-Step Guide

#### 1. Create Job Definition File

Create a new file in `apps/api/src/cron/jobs/`:

```typescript
// apps/api/src/cron/jobs/cleanup-sessions.ts

/**
 * Session Cleanup Cron Job
 *
 * Removes expired user sessions from the database.
 * Runs daily at 3 AM to clean up sessions older than 30 days.
 *
 * Features:
 * - Finds sessions with last_activity > 30 days ago
 * - Deletes expired sessions in batches of 100
 * - Logs cleanup statistics for monitoring
 *
 * @module cron/jobs/cleanup-sessions
 */

import { getDb, sessions, lt } from '@repo/db';
import type { CronJobDefinition } from '../types.js';

/**
 * Session cleanup cron job definition
 *
 * Schedule: Daily at 03:00 Buenos Aires time
 * Purpose: Remove expired sessions to maintain database health
 */
export const cleanupSessionsJob: CronJobDefinition = {
  name: 'cleanup-sessions',
  description: 'Clean up expired user sessions',
  schedule: '0 3 * * *', // Daily at 3 AM
  enabled: true,
  timeoutMs: 60000, // 1 minute timeout

  handler: async (ctx) => {
    const { logger, startedAt, dryRun } = ctx;

    logger.info('Starting session cleanup', {
      dryRun,
      startedAt: startedAt.toISOString()
    });

    let processed = 0;
    let errors = 0;

    try {
      const db = getDb();
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      if (dryRun) {
        // Dry run: count expired sessions
        const expiredSessions = await db
          .select()
          .from(sessions)
          .where(lt(sessions.lastActivity, thirtyDaysAgo));

        processed = expiredSessions.length;

        logger.info('Dry run - would delete sessions', {
          count: processed
        });

        return {
          success: true,
          message: `Dry run - Would delete ${processed} expired sessions`,
          processed,
          errors: 0,
          durationMs: Date.now() - startedAt.getTime(),
          details: { dryRun: true }
        };
      }

      // Production: delete expired sessions
      const result = await db
        .delete(sessions)
        .where(lt(sessions.lastActivity, thirtyDaysAgo));

      processed = result.rowCount || 0;

      logger.info('Session cleanup completed', {
        deleted: processed,
        durationMs: Date.now() - startedAt.getTime()
      });

      return {
        success: true,
        message: `Successfully deleted ${processed} expired sessions`,
        processed,
        errors: 0,
        durationMs: Date.now() - startedAt.getTime(),
        details: {
          deletedSessions: processed,
          cutoffDate: thirtyDaysAgo.toISOString()
        }
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      errors++;

      logger.error('Session cleanup failed', {
        error: errorMessage,
        stack: error instanceof Error ? error.stack : undefined
      });

      return {
        success: false,
        message: `Failed to cleanup sessions: ${errorMessage}`,
        processed,
        errors,
        durationMs: Date.now() - startedAt.getTime(),
        details: { error: errorMessage }
      };
    }
  }
};
```

#### 2. Export from Jobs Index

Add to `apps/api/src/cron/jobs/index.ts`:

```typescript
// Export all job definitions
export { trialMachineExpiryJob } from './trial-machine-expiry.job.js';
export { billingReconciliationSweepJob } from './billing-reconciliation-sweep.job.js';
export { notificationScheduleJob } from './notification-schedule.job.js';
export { subscriptionWindowExpiryJob } from './subscription-window-expiry.job.js';
export { cleanupSessionsJob } from './cleanup-sessions.js'; // ADD THIS
```

#### 3. Register in Registry

Add to `apps/api/src/cron/registry.ts`:

```typescript
import {
  trialMachineExpiryJob,
  billingReconciliationSweepJob,
  notificationScheduleJob,
  subscriptionWindowExpiryJob,
  cleanupSessionsJob // IMPORT
} from './jobs/index.js';

export const cronJobs: CronJobDefinition[] = [
  trialMachineExpiryJob,
  billingReconciliationSweepJob,
  notificationScheduleJob,
  subscriptionWindowExpiryJob,
  cleanupSessionsJob // REGISTER
];
```

#### 4. Add to Vercel Configuration (if deploying to Vercel)

Update `vercel.json`:

```json
{
  "crons": [
    {
      "path": "/api/v1/cron/trial-machine-expiry",
      "schedule": "0 2 * * *"
    },
    {
      "path": "/api/v1/cron/billing-reconciliation-sweep",
      "schedule": "0 */1 * * *"
    },
    {
      "path": "/api/v1/cron/notification-schedule",
      "schedule": "0 8 * * *"
    },
    {
      "path": "/api/v1/cron/subscription-window-expiry",
      "schedule": "0 5 * * *"
    },
    {
      "path": "/api/v1/cron/cleanup-sessions",
      "schedule": "0 3 * * *"
    }
  ]
}
```

#### 5. Test the Job

```bash
# Test in dry-run mode
curl -X POST "http://localhost:3001/api/v1/admin/cron/cleanup-sessions?dryRun=true" \
  -H "Cookie: $ADMIN_SESSION_COOKIE"

# Test actual execution
curl -X POST http://localhost:3001/api/v1/admin/cron/cleanup-sessions \
  -H "Cookie: $ADMIN_SESSION_COOKIE"
```

### Job Definition Interface

```typescript
interface CronJobDefinition {
  /** Unique name (used in API endpoint: /api/v1/cron/:name) */
  name: string;

  /** Human-readable description */
  description: string;

  /** Cron schedule expression (5-field format) */
  schedule: string;

  /** Whether job is enabled for scheduling */
  enabled: boolean;

  /** Maximum execution time in milliseconds (default: 30000) */
  timeoutMs?: number;

  /** Handler function to execute */
  handler: CronJobHandler;
}
```

### Cron Schedule Syntax

Cron expressions use 5 fields:

```
┌─────────── minute (0 - 59)
│ ┌───────── hour (0 - 23)
│ │ ┌─────── day of month (1 - 31)
│ │ │ ┌───── month (1 - 12)
│ │ │ │ ┌─── day of week (0 - 6) (Sunday = 0)
│ │ │ │ │
* * * * *
```

**Common Examples:**

| Schedule | Description | Use Case |
|----------|-------------|----------|
| `0 0 * * *` | Daily at midnight | Daily cleanup tasks |
| `0 */6 * * *` | Every 6 hours | Periodic syncs |
| `*/15 * * * *` | Every 15 minutes | Frequent checks |
| `0 2 * * *` | Daily at 2 AM | Off-peak maintenance |
| `0 8 * * 1` | Mondays at 8 AM | Weekly reports |
| `0 0 1 * *` | First day of month | Monthly aggregations |

**Tools:**

- [Crontab.guru](https://crontab.guru/) - Visual cron expression editor
- [Cron Expression Generator](https://www.freeformatter.com/cron-expression-generator-quartz.html)

---

## Testing & Monitoring

### Manual Testing

#### Dry-Run Mode

Test job logic without making actual changes:

```bash
curl -X POST "http://localhost:3001/api/v1/admin/cron/trial-machine-expiry?dryRun=true" \
  -H "X-Cron-Secret: your-secret" \
  -H "Content-Type: application/json"
```

**Expected Response:**

```json
{
  "success": true,
  "message": "Dry run - Would process 5 expired trials",
  "processed": 5,
  "errors": 0,
  "durationMs": 123,
  "details": {
    "dryRun": true,
    "totalSubscriptions": 20
  }
}
```

#### Production Mode

Execute job with actual changes:

```bash
curl -X POST http://localhost:3001/api/v1/admin/cron/trial-machine-expiry \
  -H "X-Cron-Secret: your-secret" \
  -H "Content-Type: application/json"
```

**Expected Response:**

```json
{
  "success": true,
  "message": "Processed 5 expired trials",
  "processed": 5,
  "errors": 0,
  "durationMs": 234,
  "details": {
    "blockedCount": 5
  }
}
```

### Monitoring Job Execution

#### Log Patterns

All cron operations are logged with `[CRON]` prefix:

```
# Startup
[CRON] Initializing cron scheduler (adapter: node-cron)
[CRON] Scheduled job: trial-machine-expiry (schedule: */15 * * * *)
[CRON] Scheduler started with 4 jobs

# Execution
[CRON] Triggering scheduled job: trial-machine-expiry
[CRON] Job completed: trial-machine-expiry (result: { success: true, processed: 10, ... })

# Errors
[CRON] Job failed: trial-machine-expiry (status: 500, error: Database connection failed)
[CRON] Failed to trigger job: billing-reconciliation-sweep (error: Connection timeout)
```

#### Job Status Endpoint

Check job status via API:

```bash
# Get all registered jobs
curl http://localhost:3001/api/v1/admin/cron \
  -H "Cookie: $ADMIN_SESSION_COOKIE"
```

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "name": "trial-machine-expiry",
      "description": "Process trials whose window has elapsed",
      "schedule": "0 2 * * *",
      "enabled": true
    },
    {
      "name": "billing-reconciliation-sweep",
      "description": "Reconcile billing rows against the provider",
      "schedule": "0 */1 * * *",
      "enabled": true
    }
  ]
}
```

### Metrics Collection

Monitor job performance:

```typescript
// Custom metrics tracking (example)
const metrics = {
  jobName: 'trial-machine-expiry',
  executionTime: result.durationMs,
  processed: result.processed,
  errors: result.errors,
  success: result.success,
  timestamp: new Date()
};

// Send to monitoring service (e.g., DataDog, Sentry)
await sendMetrics(metrics);
```

---

## Registered Jobs

### Overview

The authoritative list is `apps/api/src/cron/schedules.manifest.ts` (`CRON_SCHEDULES`: name, category, schedule, description). Each handler lives in `apps/api/src/cron/jobs/<name>.job.ts` and is registered in `apps/api/src/cron/registry.ts`; a sync test (`apps/api/test/cron/schedules-manifest.test.ts`) fails if the two drift. Schedules are cron expressions as written in the manifest. For what the `billing` jobs do and how they fit the billing model, see the [root CLAUDE.md → Billing and verticals](../../../CLAUDE.md#billing-and-verticals-hos-1352).

| Job name | Category | Schedule (cron) | File |
|----------|----------|-----------------|------|
| `archive-expired-promotions` | billing | `0 * * * *` | `apps/api/src/cron/jobs/archive-expired-promotions.job.ts` |
| `billing-creations-sweep` | billing | `1-59/5 * * * *` | `apps/api/src/cron/jobs/billing-creations-sweep.job.ts` |
| `billing-deferred-cancellation-retry` | billing | `4-59/5 * * * *` | `apps/api/src/cron/jobs/billing-deferred-cancellation-retry.job.ts` |
| `billing-promo-ending-notice` | billing | `0 9 * * *` | `apps/api/src/cron/jobs/billing-promo-ending-notice.job.ts` |
| `billing-reconciliation-summary` | billing | `*/5 * * * *` | `apps/api/src/cron/jobs/billing-reconciliation-summary.job.ts` |
| `billing-reconciliation-sweep` | billing | `10 2,3,4 * * *` | `apps/api/src/cron/jobs/billing-reconciliation-sweep.job.ts` |
| `payment-window-expiry` | billing | `23 * * * *` | `apps/api/src/cron/jobs/payment-window-expiry.job.ts` |
| `plan-migration-notice` | billing | `17 9 * * *` | `apps/api/src/cron/jobs/plan-migration-notice.job.ts` |
| `plan-migration-application` | billing | `28 * * * *` | `apps/api/src/cron/jobs/plan-migration-application.job.ts` (HOS-1614, AC:B12:4-5) |
| `manual-installment-open` | billing | `13 * * * *` | `apps/api/src/cron/jobs/manual-installment-open.job.ts` (HOS-1541, AC:B5:13, MP5) |
| `manual-grace-expiry` | billing | `43 * * * *` | `apps/api/src/cron/jobs/manual-grace-expiry.job.ts` (HOS-1542, AC:B5:17, MP3) |
| `provider-notification-retention` | billing | `30 3 * * *` | `apps/api/src/cron/jobs/provider-notification-retention.job.ts` |
| `provider-watch-battery` | billing | `17 7 * * *` | `apps/api/src/cron/jobs/provider-watch-battery.job.ts` |
| `subscription-grace-reminder` | billing | `0 9 * * *` | `apps/api/src/cron/jobs/subscription-grace-reminder.job.ts` |
| `subscription-renewal-notice` | billing | `0 9 * * *` | `apps/api/src/cron/jobs/subscription-renewal-notice.job.ts` |
| `subscription-pause-end` | billing | `47 * * * *` | `apps/api/src/cron/jobs/subscription-pause-end.job.ts` (HOS-1573, AC:B8b:3) |
| `subscription-scheduled-change` | billing | `53 * * * *` | `apps/api/src/cron/jobs/subscription-scheduled-change.job.ts` (HOS-1577, AC:B8b:15) |
| `subscription-succession-reevaluation` | billing | `33 * * * *` | `apps/api/src/cron/jobs/subscription-succession-reevaluation.job.ts` (HOS-1579, AC:B8b:8) |
| `subscription-service-end` | billing | `12-59/15 * * * *` | `apps/api/src/cron/jobs/subscription-service-end.job.ts` |
| `subscription-window-expiry` | billing | `7-59/15 * * * *` | `apps/api/src/cron/jobs/subscription-window-expiry.job.ts` |
| `trial-machine-expiry` | billing | `*/15 * * * *` | `apps/api/src/cron/jobs/trial-machine-expiry.job.ts` |
| `calendar-sync-google` | content | `0 */6 * * *` | `apps/api/src/cron/jobs/calendar-sync-google.job.ts` |
| `calendar-sync-ical` | content | `0 */6 * * *` | `apps/api/src/cron/jobs/calendar-sync-ical.job.ts` |
| `destination-weather-fetch` | content | `0 6,18 * * *` | `apps/api/src/cron/jobs/destination-weather-fetch.job.ts` |
| `host-trade-stats-reconcile` | content | `0 5 * * 1` | `apps/api/src/cron/jobs/host-trade-stats-reconcile.job.ts` |
| `host-trade-usage-expiry` | content | `15 4 * * *` | `apps/api/src/cron/jobs/host-trade-usage-expiry.job.ts` |
| `venue-reservation-expiry` | content | `*/15 * * * *` | `apps/api/src/cron/jobs/venue-reservation-expiry.job.ts` (HOS-2275) |
| `poll-apify-reputation-runs` | content | `*/2 * * * *` | `apps/api/src/cron/jobs/poll-apify-reputation-runs.job.ts` |
| `refresh-external-reputation` | content | `0 2 * * 1` | `apps/api/src/cron/jobs/refresh-external-reputation.job.ts` |
| `cloudinary-e2e-cleanup` | media | `0 2 * * 0` | `apps/api/src/cron/jobs/cloudinary-e2e-cleanup.job.ts` |
| `cloudinary-usage-watch` | media | `17 * * * *` | `apps/api/src/cron/jobs/cloudinary-usage-watch.job.ts` |
| `media-orphan-cleanup` | media | `0 0 * * 0` | `apps/api/src/cron/jobs/media-orphan-cleanup.job.ts` |
| `ai-questions-weekly-digest` | notifications | `0 9 * * 1` | `apps/api/src/cron/jobs/ai-questions-weekly-digest.job.ts` |
| `alerts-digest` | notifications | `0 8 * * *` | `apps/api/src/cron/jobs/alerts-digest.job.ts` |
| `conversation-notification` | notifications | `*/5 * * * *` | `apps/api/src/cron/jobs/conversation-notification.job.ts` |
| `conversation-token-reminder` | notifications | `0 9 * * *` | `apps/api/src/cron/jobs/conversation-token-reminder.job.ts` |
| `direct-email-group-sender` | notifications | `* * * * *` | `apps/api/src/cron/jobs/direct-email-group-sender.job.ts` |
| `email-outbox-sender` | notifications | `* * * * *` | `apps/api/src/cron/jobs/email-outbox-sender.job.ts` |
| `host-trade-usage-reminder` | notifications | `30 4 * * *` | `apps/api/src/cron/jobs/host-trade-usage-reminder.job.ts` |
| `lead-intake-backstop` | notifications | `20 */4 * * *` | `apps/api/src/cron/jobs/lead-intake-backstop.job.ts` |
| `mail-delivery-event-retention` | notifications | `40 4 * * *` | `apps/api/src/cron/jobs/mail-delivery-event-retention.job.ts` (HOS-3783: hard-deletes `mail_delivery_event` rows received more than 180 days ago, in batches of 1000; `email_outbox` and its unique `dedup_key` are never touched, and neither are the webhook-born bounces of `notification_log`) |
| `newsletter-close-campaigns` | notifications | `*/5 * * * *` | `apps/api/src/cron/jobs/newsletter-close-campaigns.job.ts` |
| `newsletter-schedule-tick` | notifications | `*/5 * * * *` | `apps/api/src/cron/jobs/newsletter-schedule-tick.job.ts` |
| `notification-log-purge` | notifications | `0 3 * * *` | `apps/api/src/cron/jobs/notification-log-purge.job.ts` |
| `notification-schedule` | notifications | `0 8 * * *` | `apps/api/src/cron/jobs/notification-schedule.job.ts` |
| `page-revalidation` | search-cache | `0 * * * *` | `apps/api/src/cron/jobs/page-revalidation.job.ts` |
| `search-index-refresh` | search-cache | `0 */6 * * *` | `apps/api/src/cron/jobs/search-index-refresh.job.ts` |
| `ai-listing-questions-retention` | system | `45 3 * * *` | `apps/api/src/cron/jobs/ai-listing-questions-retention.job.ts` |
| `commercial-proposal-retention` | system | `40 4 * * *` | `apps/api/src/cron/jobs/commercial-proposal-retention.job.ts` (HOS-3323: erase the personal data of proposals inactive for 24 months) |
| `venue-reservation-retention` | system | `30 4 * * *` | `apps/api/src/cron/jobs/venue-reservation-retention.job.ts` (HOS-2275) |
| `app-log-purge` | system | `0 5 * * *` | `apps/api/src/cron/jobs/app-log-purge.job.ts` |
| `conversation-token-cleanup` | system | `0 3 * * *` | `apps/api/src/cron/jobs/conversation-token-cleanup.job.ts` |
| `db-timeouts-probe-budget` | system | manual only (`scheduled: false`) | `apps/api/src/cron/jobs/db-timeouts-probe-budget.job.ts` (HOS-2950: runs `pg_sleep` under `withStatementBudget` and expects SQLSTATE 57014, then an exhausted budget that refuses SQL. Touches no data. Dispatch: `hops --target=staging cron-trigger db-timeouts-probe-budget --yes`) |
| `db-timeouts-probe-idle` | system | manual only (`scheduled: false`) | `apps/api/src/cron/jobs/db-timeouts-probe-idle.job.ts` (HOS-2950: holds a transaction idle for 35s on the API pool and expects `idle_in_transaction_session_timeout` to terminate it, SQLSTATE 25P03. Touches no data. Dispatch: `hops --target=staging cron-trigger db-timeouts-probe-idle --yes`) |
| `cron-run-purge` | system | `0 4 * * *` | `apps/api/src/cron/jobs/cron-run-purge.job.ts` |
| `entity-views-purge` | system | `30 3 * * *` | `apps/api/src/cron/jobs/entity-views-purge.job.ts` |
| `exchange-rate-fetch` | system | `0 */3 * * *` | `apps/api/src/cron/jobs/exchange-rate-fetch.job.ts` |
| `integration-relay` | system | `* * * * *` | `apps/api/src/cron/jobs/integration-relay.job.ts` (HOS-2780: translates `integration_fact` into `integration_event` under the relay advisory lock; warns when the oldest fact is older than 10 minutes) |
| `accommodation-video-cleanup` | system | `15 * * * *` | `apps/api/src/cron/jobs/accommodation-video-cleanup.job.ts` (HOS-2033: provider removal of deleted, failed and abandoned own MP4s, retried until acknowledged) |
| `integration-event-retention` | system | `50 3 * * *` | `apps/api/src/cron/jobs/integration-event-retention.job.ts` (HOS-2780: deletes `integration_event` rows older than 400 days whose deliveries are all `delivered`/`dead`, under `app.integration_retention`) |
| `listing-coverage-reconciler` | system | `0 5 * * *` | `apps/api/src/cron/jobs/listing-coverage-reconciler.job.ts` |
| `listing-inactivity-archive` | system | `30 5 * * *` | `apps/api/src/cron/jobs/listing-inactivity-archive.job.ts` |
| `listing-remote-deletion-retry` | system | `45 5 * * *` | `apps/api/src/cron/jobs/listing-remote-deletion-retry.job.ts` |
| `listing-retention-pass` | system | `10 2 * * *` | `apps/api/src/cron/jobs/listing-retention-pass.job.ts` |
| `mcp-audit-retention` | system | `20 4 * * *` | `apps/api/src/cron/jobs/mcp-audit-retention.job.ts` (HOS-2335 D-13: `mcp.tool.call` rows older than 12 months only) |
| `unclaimed-account-sweep` | system | `20 10 * * *` | `apps/api/src/cron/jobs/unclaimed-account-sweep.job.ts` (HOS-354: reminds at 30 days and removes at 60 the accounts nobody claimed) |
| `account-write-audit-retention` | system | `50 4 * * *` | `apps/api/src/cron/jobs/account-write-audit-retention.job.ts` (HOS-354: `account.write` rows older than 12 months only) |
| `admin-mutation-audit-retention` | system | `40 4 * * *` | `apps/api/src/cron/jobs/admin-mutation-audit-retention.job.ts` (HOS-3789: `admin.mutation` rows older than 12 months only, in batches of 1000) |
| `view-monthly-rollup` | system | `10 4 * * *` | `apps/api/src/cron/jobs/view-monthly-rollup.job.ts` |
| `public-stats-snapshot` | system | `50 2 * * *` | `apps/api/src/cron/jobs/public-stats-snapshot.job.ts` (HOS-3217: daily snapshot of the public sales stats page, 4 scopes x 7 ranges = 28 rows for the last full market day, written in ONE transaction; Umami failure after 2 retries writes nothing, keeps the previous snapshot and fails the run; needs `HOSPEDA_UMAMI_URL`, `HOSPEDA_UMAMI_WEBSITE_ID_WEB` and `HOSPEDA_UMAMI_API_KEY`: skips with a warning when unset, fails the run in production; purges rows older than 35 days after a successful write; runs before `entity-views-purge` at 03:30 because that purge deletes the live rows it reads) |
| `session-recording-retention` | system | `25 4 * * *` | `apps/api/src/cron/jobs/session-recording-retention.job.ts` (HOS-2347: Umami replays (saved ones included), heatmaps and saved pointers older than the configured 14/30/60 days; needs `HOSPEDA_UMAMI_DATABASE_URL`: skips with a warning when unset, fails the run in production; skips when another purge holds the advisory lock) |
| `venue-events-past-cleanup` | system | `15 4 * * *` | `apps/api/src/cron/jobs/venue-events-past-cleanup.job.ts` (HOS-2254) |
| `venue-guest-list-retention` | system | `20 4 * * *` | `apps/api/src/cron/jobs/venue-guest-list-retention.job.ts` (HOS-2274: overwrites the guest's name with `-` and sets `anonymized_at` on every guest-list entry (any status, soft-deleted included) whose occurrence date is more than 90 days behind, in batches of 500 through the partial retention index. Idempotent: an anonymized row is never selected again. The rows stay for the venue headcount. A dry run changes nothing) |
| `whatsapp-inbound-recovery` | system | `* * * * *` | `apps/api/src/cron/jobs/whatsapp-inbound-recovery.job.ts` (HOS-2185: backstop for the fire-and-forget processing of inbound WhatsApp messages. Re-runs rows left `pending` or stuck under an expired 2 minute lease, oldest first and one at a time, up to 5 attempts; past the cap it marks the row `failed` and sends ONE apology if the 24 h window is still open. Does nothing while `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off. See [whatsapp-assistant.md](whatsapp-assistant.md)) |
| `whatsapp-message-retention` | system | `35 4 * * *` | `apps/api/src/cron/jobs/whatsapp-message-retention.job.ts` (HOS-2185: hard-deletes inbound and outbound messages and the assistant's conversation history (`ai_messages` of the WhatsApp channel, then the empty `ai_conversations` of its feature) older than 30 days, and link codes used or expired and pending actions resolved or expired more than 1 day ago. Never touches `whatsapp_link`, which is the consent record. A dry run deletes nothing) |

`subscription-scheduled-change` walks every due queue row in keyset pages of `limit`, so one
failed row can no longer starve the rows behind it. Each failure increments that row's
`attempt_count` and records `last_error_at`/`last_error` outside the rolled-back transaction
(migration `0224`). When a row reaches `SCHEDULED_CHANGE_MAX_ATTEMPTS` (5), it leaves the batch,
raises one Sentry event through the logger capture hook, and is reported as `EXHAUSTED` (with
`exhausted` in the run summary) on every run until it is re-enabled. Re-enable an exhausted row
with the owner's approval, from `hops psql` on the target environment:

```sql
UPDATE subscription_scheduled_change SET attempt_count = 0 WHERE id = '<id>';
```

---

### newsletter-schedule-tick

Every five minutes, the tick processes up to 50 due recurring newsletter schedules in order.
Overlapping API containers coordinate through PostgreSQL's unique schedule/slot claim and
compare-and-set status updates. A tick that loses a claim defers other dispatches for that slot
while the winner is working, so its pending deliveries count toward the soft-cap.

- **Dry run:** uses the live tick's eligibility rules without writing or initializing delivery. `details.claimed` means **would attempt**: a concurrent tick can still win the claim. Dry runs see committed in-flight runs but do not reconcile stale runs or predict send outcomes.
- **Delivery unavailable:** the live job reports failure without claiming slots when Redis or the email API key is missing.
- **Stale runs:** after 15 minutes, the tick checks the original delivery reservations. It may submit a complete, untouched reservation set with the same job IDs used by the original sender; it never creates a new campaign or reruns `send()`. A run is recorded as sent only with delivery evidence. An ambiguous or partial dispatch without confirmation fails and raises a `stale_claim` alert; a queue outage leaves the run for a later tick and raises a reconciliation error. Scheduled handoffs use fixed batches of up to 100 to keep job IDs and payloads stable across rollouts.

### notification-schedule

**File:** `apps/api/src/cron/jobs/notification-schedule.job.ts`

**Schedule:** `0 8 * * *`

**Purpose:** retries notification deliveries that the mail service queued in the shared Redis retry queue (`RetryService.processRetries()`). The legacy trial and renewal dispatch was removed with the old billing system. A notification that exhausts its retries is marked `permanently_failed` in `notification_log`.

---

### email-outbox-sender

**File:** `apps/api/src/cron/jobs/email-outbox-sender.job.ts` (wiring) and
`packages/notifications/src/services/outbox/` (the batch and the suppression evaluator).

**Schedule:** every minute (`* * * * *`). Lease of a claimed row: 5 minutes. Batch: 50 rows.
Both are code constants (`EMAIL_OUTBOX_SENDER_SCHEDULE`, `EMAIL_OUTBOX_LEASE_MS`,
`EMAIL_OUTBOX_BATCH_SIZE`), not env vars.

**Purpose:** the sending half of the HOS-1352 unit `U2` outbox. A domain transition enqueues a
row in `email_outbox` inside its own transaction; this job sends it outside.

**What it does, per run** (`now` is `ctx.startedAt`, used for every lease, window and record):

1. `recoverExpired` — every `processing` row whose lease expired goes back to `pending`.
2. `claim` — up to 50 `pending`/`retry` rows move to `processing` with this run as owner
   (`FOR UPDATE SKIP LOCKED`, so parallel runs never share a row).
3. **Suppression, in order** (NUCLEO/07 §4.2), evaluated by the pure
   `evaluateOutboxSuppression`:
   1. hard bounce (a `bounced` row for the address in `notification_log`) — suppresses
      everything, transactional included;
   2. deleted account — `users.deleted_at` earlier than the row's `created_at` (a row enqueued
      before the deletion still goes out, to the address it captured);
   3. opt-out (`PreferenceService`) — commercial only;
   4. daily cap — commercial only, **1** sent commercial mail per recipient in a **rolling 24 h**
      window (becomes the Buenos Aires calendar day in U2.3).

   The class comes from `OUTBOX_TEMPLATE_CLASS`: only the five post-trial win-back templates are
   commercial; every other template, including an unknown one, is transactional.
4. Render (`OUTBOX_MAIL_RENDERERS`, empty until the units that enqueue register theirs) and send.
5. Record **one** `notification_log` row per attempt (`sent`, `failed`, `bounced`), or one
   `suppressed` row. `notification_log` is the only attempt record; `email_outbox` is queue
   state; the Redis `RetryService` is not used.

**Failures:** a refused send returns the row to `retry`; the fifth refused attempt
(`EMAIL_OUTBOX_CONSTANTS.MAX_ATTEMPTS`) leaves it `failed`. A hard bounce leaves it `failed` at
once. "Undeliverable" is `failed` plus a `last_error` marker: `undeliverable:retries_exhausted`
or `undeliverable:hard_bounce`; a suppressed row carries `suppressed:<cause>`.

**Escalation:** a **transactional** mail that is undeliverable (retries exhausted or hard
bounce) writes an extra `notification_log` row with status `undeliverable` and is logged with
`capture: true` (Sentry) on the cron logger. It never blocks the domain transaction that
enqueued it. The `domain_event` record of it is U2.3.

**Without `HOSPEDA_EMAIL_API_KEY`:** the run only releases expired leases and leaves the queue
untouched.

---

### direct-email-group-sender

**File:** `apps/api/src/cron/jobs/direct-email-group-sender.job.ts` (wiring) and
`packages/service-core/src/services/direct-email/direct-email-group-sender.ts` (the engine).

**Schedule:** every minute (`* * * * *`), and never more often: a run takes people for up to 40
seconds and holds the send for 55, so a run inside that time finds it taken and ends `idle`.

**Purpose:** sends the active direct email to a group (HOS-3827). The limit of 50 attempts per
minute is counted in the database, so a manual run shares it with the scheduled one.

**What it does, per run:**

1. Applies the `delivered`, `soft_bounce` and `hard_bounce` notices of the last hour that arrived
   before the id of their email was saved (HOS-3824). It runs again at the end, and also without
   an active send.
2. Takes people one by one and sends, until nobody waits, the minute is full, Brevo keeps failing
   or the time is over.

**History:** `details` has `endedBy`, `sent`, `failed`, `unconfirmed`, `skipped` and `waiting`,
never an address. Rejected or unconfirmed emails make the run `partial`; an error on our side
makes it `failed`.

**Dry run:** only counts who is waiting (`details.waiting`).

**Without `HOSPEDA_EMAIL_API_KEY`:** warns and leaves the send untouched.

---

---

## Troubleshooting

### Common Issues

#### 1. Jobs Not Running Automatically

**Symptoms:**

- Server starts but jobs never execute
- No `[CRON] Triggering scheduled job` logs

**Checklist:**

1. ✅ Is `HOSPEDA_CRON_ADAPTER=node-cron`?

   ```bash
   echo $HOSPEDA_CRON_ADAPTER
   ```

2. ✅ Is `HOSPEDA_CRON_SECRET` set?

   ```bash
   echo $HOSPEDA_CRON_SECRET
   ```

3. ✅ Is `NODE_ENV !== 'test'`?

   ```bash
   echo $NODE_ENV
   ```

4. ✅ Is the job enabled in registry?

   ```typescript
   // Check apps/api/src/cron/jobs/[job-name].ts
   enabled: true
   ```

5. ✅ Are there error logs?

   ```bash
   # Check server logs for [CRON] errors
   grep -i "CRON.*error" logs/api.log
   ```

**Solutions:**

- Set `HOSPEDA_CRON_ADAPTER=node-cron` in environment
- Set `HOSPEDA_CRON_SECRET` to a secure random value
- Ensure `NODE_ENV` is not `test`
- Enable job in definition file
- Check server logs for specific error messages

---

#### 2. "node-cron not installed"

**Symptoms:**

```
[CRON] node-cron not installed - in-process scheduling disabled.
Install with: pnpm add -D node-cron
```

**Solution:**

```bash
pnpm add -D node-cron
```

**Why this happens:**

- `node-cron` is an optional dependency (not required for `manual` or `vercel` adapters)
- Dynamic import fails if package is not installed

---

#### 3. "HOSPEDA_CRON_SECRET not configured"

**Symptoms:**

```
[CRON] HOSPEDA_CRON_SECRET not configured - cannot schedule jobs
```

**Solution:**

```bash
# Add to .env or .env.local
HOSPEDA_CRON_SECRET=$(openssl rand -hex 32)

# Or manually set
HOSPEDA_CRON_SECRET=your-secure-random-secret
```

**Why this happens:**

- `node-cron` adapter requires `HOSPEDA_CRON_SECRET` for authentication
- Jobs trigger via internal HTTP requests that need authentication

---

#### 4. Authentication Failures (401 Unauthorized)

**Symptoms:**

```json
{
  "success": false,
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Invalid or missing cron secret"
  }
}
```

**Checklist:**

1. ✅ Secret matches in environment and request?

   ```bash
   # Server
   echo $HOSPEDA_CRON_SECRET

   # Request
   curl -H "Cookie: $ADMIN_SESSION_COOKIE" ...
   ```

2. ✅ Header name is correct?

   ```bash
   # Correct
   -H "Cookie: $ADMIN_SESSION_COOKIE"

   # Wrong
   -H "Cron-Secret: your-secret"
   -H "X-Secret: your-secret"
   ```

3. ✅ Auth is not disabled?

   ```bash
   # Check .env
   HOSPEDA_DISABLE_AUTH=false  # Should be false or unset
   ```

**Solutions:**

- Verify secret matches exactly (case-sensitive)
- Use correct header name: `X-Cron-Secret`
- Ensure `HOSPEDA_DISABLE_AUTH` is not set to `true` in production

---

#### 5. Job Not Found (404 Not Found)

**Symptoms:**

```json
{
  "success": false,
  "error": {
    "code": "NOT_FOUND",
    "message": "Cron job not found: cleanup-sessions"
  }
}
```

**Checklist:**

1. ✅ Is job registered in registry?

   ```typescript
   // Check apps/api/src/cron/registry.ts
   export const cronJobs: CronJobDefinition[] = [
     cleanupSessionsJob // Should be here
   ];
   ```

2. ✅ Is job exported from jobs index?

   ```typescript
   // Check apps/api/src/cron/jobs/index.ts
   export { cleanupSessionsJob } from './cleanup-sessions.js';
   ```

3. ✅ Is job name correct?

   ```typescript
   // Job definition
   name: 'cleanup-sessions'

   // API request (must match exactly)
   /api/v1/cron/cleanup-sessions
   ```

**Solutions:**

- Add job to registry
- Export job from jobs index
- Verify job name matches exactly (case-sensitive, hyphen-separated)

---

#### 6. Vercel Cron Not Triggering

**Symptoms:**

- Jobs don't run on schedule in Vercel deployment
- No execution logs in Vercel dashboard

**Checklist:**

1. ✅ Is `vercel.json` in the API root?

   ```bash
   ls apps/api/vercel.json
   ```

2. ✅ Do cron paths match job names?

   ```json
   {
     "crons": [
       {
         "path": "/api/v1/cron/trial-machine-expiry",  // Must match job name
         "schedule": "0 2 * * *"
       }
     ]
   }
   ```

3. ✅ Is schedule syntax correct?

   ```
   # Correct (5 fields)
   0 2 * * *

   # Wrong (6 fields - includes seconds)
   0 0 2 * * *
   ```

4. ✅ Is `HOSPEDA_CRON_SECRET` set in Vercel environment?

   ```bash
   # Check Vercel dashboard > Settings > Environment Variables
   HOSPEDA_CRON_SECRET=your-secret
   ```

5. ✅ Check Vercel Cron logs
   - Vercel dashboard > Deployments > [Your deployment] > Logs
   - Filter by "cron" or "/api/v1/cron"

**Solutions:**

- Add `vercel.json` to API root
- Ensure cron paths match registered job names exactly
- Use 5-field cron syntax (no seconds field)
- Set `HOSPEDA_CRON_SECRET` in Vercel environment variables
- Check Vercel logs for specific errors

---

### Debugging Tips

#### Enable Debug Logging

```typescript
// Temporarily add debug logs to job handler
handler: async (ctx) => {
  ctx.logger.debug('Job started with context', {
    dryRun: ctx.dryRun,
    startedAt: ctx.startedAt
  });

  // ... job logic ...

  ctx.logger.debug('Job completed', {
    processed,
    errors
  });
};
```

#### Test Job Isolation

```bash
# Test individual job without affecting others
curl -X POST "http://localhost:3001/api/v1/admin/cron/trial-machine-expiry?dryRun=true" \
  -H "Cookie: $ADMIN_SESSION_COOKIE"
```

#### Monitor Job Performance

```bash
# Check job execution time
grep "Job completed: trial-machine-expiry" logs/api.log | tail -10

# Example output:
[CRON] Job completed: trial-machine-expiry (result: { success: true, durationMs: 234 })
```

#### Verify Job Registration

```bash
# List all registered jobs
curl http://localhost:3001/api/v1/admin/cron \
  -H "Cookie: $ADMIN_SESSION_COOKIE"
```

---

## Additional Resources

- **Cron Expression Syntax:** [Crontab.guru](https://crontab.guru/)
- **Vercel Cron Jobs:** [Vercel Docs](https://vercel.com/docs/cron-jobs)
- **node-cron Documentation:** [GitHub](https://github.com/node-cron/node-cron)
- **Related Documentation:** see also [Cron Management Guide](../../../docs/guides/cron-management.md) for operational procedures.

---

## Quick Reference

### Environment Variables

| Variable | Required | Default | Values |
|----------|----------|---------|--------|
| `HOSPEDA_CRON_SECRET` | Yes* | - | Strong random string (32+ chars) |
| `HOSPEDA_CRON_ADAPTER` | No | `manual` | `manual`, `node-cron`, `vercel` |
| `HOSPEDA_DISABLE_AUTH` | No | `false` | `true` (dev only), `false` |

*Required for all adapters except when `HOSPEDA_DISABLE_AUTH=true`

### API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/v1/admin/cron` | GET | List all registered jobs |
| `/api/v1/admin/cron/:jobName` | POST | Trigger specific job |
| `/api/v1/admin/cron/:jobName?dryRun=true` | POST | Trigger in dry-run mode |
| `/api/v1/admin/cron/:jobName?dryRun=false` | POST | Trigger a real run (`dryRun` accepts only `true` or `false`; omitting it is also a real run) |
| `/api/v1/admin/cron/billing-reconciliation-sweep?newCycle=true` | POST | Start a fresh sweep cycle; accepted exclusive runs answer `202 { runId }`, overlapping runs answer `409 { holderRunId }` |

`newCycle` accepts only `true` or `false` and is rejected with `400 VALIDATION_ERROR` for jobs that do not support it. Exclusive manual triggers return `202` with a `runId`; a conflicting run returns `409` with the holder's `runId`. Read completion from `cron_runs`. The manual trigger needs an admin session holding `SYSTEM_MAINTENANCE_MODE` (send the session cookie). The old `X-Cron-Secret` endpoint at `/api/v1/cron/*` no longer exists.

### Common Commands

```bash
# Generate secret
openssl rand -hex 32

# Test job (dry-run)
curl -X POST "http://localhost:3001/api/v1/admin/cron/trial-machine-expiry?dryRun=true" \
  -H "Cookie: $ADMIN_SESSION_COOKIE"

# Test job (production)
curl -X POST http://localhost:3001/api/v1/admin/cron/trial-machine-expiry \
  -H "Cookie: $ADMIN_SESSION_COOKIE"

# List all jobs
curl http://localhost:3001/api/v1/admin/cron \
  -H "Cookie: $ADMIN_SESSION_COOKIE"
```

---

**Last Updated:** 2026-01-31
**Version:** 1.0.0
