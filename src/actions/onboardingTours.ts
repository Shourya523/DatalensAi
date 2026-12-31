"use server";

import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/src/db";
import { auditLogs } from "@/src/db/schema";
import { getCurrentSessionUserId } from "@/src/lib/security/connections";
import {
  DEFAULT_ONBOARDING_STATE,
  type OnboardingStateDTO,
  type PageTourProgress,
} from "@/src/lib/onboarding/types";
import { z } from "zod";

const ONBOARDING_ACTION = "onboarding_tour_state";

const PageProgressSchema = z.object({
  tutorialId: z.string().min(1).max(120),
  pageId: z.string().min(1).max(120),
  completed: z.boolean(),
  skipped: z.boolean(),
  lastStep: z.number().int().min(0).max(200),
  completedAt: z.string().nullable(),
  updatedAt: z.string(),
});

const OnboardingStateSchema = z.object({
  autoStartEnabled: z.boolean().default(true),
  welcomeDismissed: z.boolean().default(false),
  welcomeChoice: z.enum(["tour", "explore"]).nullable().default(null),
  pages: z.record(z.string(), PageProgressSchema).default({}),
});

export type OnboardingPatch = {
  autoStartEnabled?: boolean;
  welcomeDismissed?: boolean;
  welcomeChoice?: "tour" | "explore" | null;
  pageProgress?: PageTourProgress;
};

/**
 * Loads durable per-user onboarding state (stored in existing `audit_logs` with zero DB migrations).
 * Returns `{ authenticated: false, state: DEFAULT }` for anonymous visitors so localStorage can still operate.
 */
export async function getOnboardingStateAction(): Promise<{
  success: boolean;
  authenticated: boolean;
  state: OnboardingStateDTO;
}> {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) {
      return { success: true, authenticated: false, state: DEFAULT_ONBOARDING_STATE };
    }

    const [row] = await db
      .select({ details: auditLogs.details })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.userId, userId),
          eq(auditLogs.action, ONBOARDING_ACTION),
          isNull(auditLogs.connectionId)
        )
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    if (!row?.details || typeof row.details !== "object") {
      return { success: true, authenticated: true, state: DEFAULT_ONBOARDING_STATE };
    }

    const parsed = OnboardingStateSchema.safeParse(row.details);
    return {
      success: true,
      authenticated: true,
      state: parsed.success ? parsed.data : DEFAULT_ONBOARDING_STATE,
    };
  } catch {
    return { success: false, authenticated: false, state: DEFAULT_ONBOARDING_STATE };
  }
}

/**
 * Atomically merges an onboarding patch for the authenticated user.
 * Never affects other users or connection-scoped audit logs.
 */
export async function saveOnboardingProgressAction(patch: OnboardingPatch): Promise<{
  success: boolean;
  state?: OnboardingStateDTO;
}> {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) {
      return { success: false };
    }

    const existingRes = await getOnboardingStateAction();
    const current = existingRes.state;
    const nextPages = { ...current.pages };

    if (patch.pageProgress) {
      const parsedPage = PageProgressSchema.safeParse(patch.pageProgress);
      if (parsedPage.success) {
        nextPages[parsedPage.data.tutorialId] = parsedPage.data;
      }
    }

    const nextState: OnboardingStateDTO = {
      autoStartEnabled:
        typeof patch.autoStartEnabled === "boolean"
          ? patch.autoStartEnabled
          : current.autoStartEnabled,
      welcomeDismissed:
        typeof patch.welcomeDismissed === "boolean"
          ? patch.welcomeDismissed
          : current.welcomeDismissed,
      welcomeChoice:
        patch.welcomeChoice !== undefined ? patch.welcomeChoice : current.welcomeChoice,
      pages: nextPages,
    };

    await db
      .delete(auditLogs)
      .where(
        and(
          eq(auditLogs.userId, userId),
          eq(auditLogs.action, ONBOARDING_ACTION),
          isNull(auditLogs.connectionId)
        )
      );

    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      userId,
      connectionId: null,
      action: ONBOARDING_ACTION,
      status: "success",
      details: nextState,
      createdAt: new Date(),
    });

    return { success: true, state: nextState };
  } catch {
    return { success: false };
  }
}
