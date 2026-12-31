export type TourPlacement = "top" | "bottom" | "left" | "right" | "center";

export type TutorialModule =
  | "Platform Basics"
  | "Workspace"
  | "Intelligence"
  | "Engineering"
  | "Governance";

export type TutorialStep = {
  id: string;
  /** Stable selector targeting `[data-tour="..."]` attributes. Omit for centered welcome/summary card. */
  targetSelector?: string;
  title: string;
  description: string;
  /** Optional "Why you might need it" or short practical example. */
  example?: string;
  placement?: TourPlacement;
  /** Allow clicking/interacting directly inside the highlighted element cutout. */
  allowInteract?: boolean;
  /** When true, missing target renders as a centered step instead of skipping. */
  fallbackToCenter?: boolean;
};

export type TutorialDefinition = {
  id: string;
  pageId: string;
  module: TutorialModule;
  title: string;
  description: string;
  estimatedMinutes: number;
  recommended?: boolean;
  /** Route matchers (exact or regex prefix) used for auto-start and current-page replay. */
  matchesPath: (pathname: string) => boolean;
  /** Whether visiting this route for the first time auto-launches the tutorial. */
  autoStart?: boolean;
  steps: TutorialStep[];
};

export type PageTourProgress = {
  tutorialId: string;
  pageId: string;
  completed: boolean;
  skipped: boolean;
  lastStep: number;
  completedAt: string | null;
  updatedAt: string;
};

export type OnboardingStateDTO = {
  autoStartEnabled: boolean;
  welcomeDismissed: boolean;
  welcomeChoice: "tour" | "explore" | null;
  pages: Record<string, PageTourProgress>;
};

export const DEFAULT_ONBOARDING_STATE: OnboardingStateDTO = {
  autoStartEnabled: true,
  welcomeDismissed: false,
  welcomeChoice: null,
  pages: {},
};
