/**
 * Backend-enforced subscription & plan entitlements for DataLens BI Workspace.
 * Keeps existing workspaces working smoothly while exposing a single authoritative
 * server boundary for Free vs. Premium gates.
 *
 * Set `DATALENS_DEFAULT_PLAN=free` in production when billing enforcement is active.
 */

export type WorkspacePlan = "free" | "premium";

export type PlanLimits = {
  plan: WorkspacePlan;
  maxDashboardPages: number;
  allowTemplates: boolean;
  allowBookmarks: boolean;
  allowAdvancedVisuals: boolean;
  allowExport: boolean;
  allowCustomThemes: boolean;
};

const FREE_LIMITS: PlanLimits = {
  plan: "free",
  maxDashboardPages: 1,
  allowTemplates: false,
  allowBookmarks: false,
  allowAdvancedVisuals: false,
  allowExport: false,
  allowCustomThemes: false,
};

const PREMIUM_LIMITS: PlanLimits = {
  plan: "premium",
  maxDashboardPages: 50,
  allowTemplates: true,
  allowBookmarks: true,
  allowAdvancedVisuals: true,
  allowExport: true,
  allowCustomThemes: true,
};

export function getWorkspacePlanLimits(): PlanLimits {
  const configured = (process.env.DATALENS_DEFAULT_PLAN || "premium").trim().toLowerCase();
  return configured === "free" ? FREE_LIMITS : PREMIUM_LIMITS;
}

export function checkDashboardPageQuota(currentPageCount: number): {
  allowed: boolean;
  limits: PlanLimits;
  reason?: string;
} {
  const limits = getWorkspacePlanLimits();
  if (currentPageCount >= limits.maxDashboardPages) {
    return {
      allowed: false,
      limits,
      reason: `Your ${limits.plan} plan allows up to ${limits.maxDashboardPages} dashboard page(s). Upgrade to Premium for multi-page BI workspaces.`,
    };
  }
  return { allowed: true, limits };
}
