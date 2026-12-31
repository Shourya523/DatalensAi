"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import {
  getOnboardingStateAction,
  saveOnboardingProgressAction,
} from "@/src/actions/onboardingTours";
import {
  getTutorialById,
  resolveTutorialForPathname,
  TUTORIAL_REGISTRY,
} from "@/src/lib/onboarding/tutorial-registry";
import {
  DEFAULT_ONBOARDING_STATE,
  type OnboardingStateDTO,
  type PageTourProgress,
  type TutorialDefinition,
} from "@/src/lib/onboarding/types";
import { GuidedTourOverlay } from "./GuidedTourOverlay";
import { WelcomeDialog } from "./WelcomeDialog";
import { LearningCenterDialog } from "./LearningCenterDialog";

const STORAGE_KEY = "datalens:onboarding-state:v1";

type ActiveTour = {
  tutorial: TutorialDefinition;
  stepIndex: number;
  isReplay: boolean;
};

type OnboardingContextValue = {
  hydrated: boolean;
  state: OnboardingStateDTO;
  activeTour: ActiveTour | null;
  currentPageTutorial?: TutorialDefinition;
  completedCount: number;
  totalCount: number;
  startTutorial: (tutorialId: string, opts?: { isReplay?: boolean }) => void;
  replayCurrentTutorial: () => void;
  openLearningCenter: () => void;
  setAutoStartEnabled: (enabled: boolean) => void;
};

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function useOnboarding() {
  const ctx = useContext(OnboardingContext);
  if (!ctx) {
    return {
      hydrated: false,
      state: DEFAULT_ONBOARDING_STATE,
      activeTour: null,
      currentPageTutorial: undefined,
      completedCount: 0,
      totalCount: TUTORIAL_REGISTRY.length,
      startTutorial: () => {},
      replayCurrentTutorial: () => {},
      openLearningCenter: () => {},
      setAutoStartEnabled: () => {},
    };
  }
  return ctx;
}

function readLocalState(): OnboardingStateDTO {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_ONBOARDING_STATE;
    const parsed = JSON.parse(raw) as Partial<OnboardingStateDTO>;
    return {
      autoStartEnabled:
        typeof parsed.autoStartEnabled === "boolean" ? parsed.autoStartEnabled : true,
      welcomeDismissed: Boolean(parsed.welcomeDismissed),
      welcomeChoice: parsed.welcomeChoice ?? null,
      pages: parsed.pages && typeof parsed.pages === "object" ? parsed.pages : {},
    };
  } catch {
    return DEFAULT_ONBOARDING_STATE;
  }
}

function writeLocalState(next: OnboardingStateDTO): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function hasOpenModal(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector('[role="dialog"][data-state="open"], [data-radix-dialog-content]')
  );
}

export function OnboardingProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const [state, setState] = useState<OnboardingStateDTO>(DEFAULT_ONBOARDING_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [activeTour, setActiveTour] = useState<ActiveTour | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [learningOpen, setLearningOpen] = useState(false);

  // Prevent repeated auto-launches on the same pathname mount
  const checkedPathsRef = useRef<Set<string>>(new Set());

  const currentPageTutorial = useMemo(
    () => resolveTutorialForPathname(pathname),
    [pathname]
  );

  // Hydrate instantly from localStorage, then reconcile with durable server state
  useEffect(() => {
    const local = readLocalState();
    setState(local);

    let cancelled = false;
    getOnboardingStateAction().then((res) => {
      if (cancelled) return;
      setIsAuthenticated(res.authenticated);
      if (res.success && res.authenticated) {
        // Merge safely so completed flags from either device/tab are preserved
        const mergedPages: Record<string, PageTourProgress> = { ...local.pages };
        for (const [id, remoteProg] of Object.entries(res.state.pages)) {
          const localProg = mergedPages[id];
          if (!localProg || remoteProg.updatedAt >= localProg.updatedAt || remoteProg.completed) {
            mergedPages[id] = remoteProg;
          }
        }
        const merged: OnboardingStateDTO = {
          autoStartEnabled: res.state.autoStartEnabled,
          welcomeDismissed: res.state.welcomeDismissed || local.welcomeDismissed,
          welcomeChoice: res.state.welcomeChoice ?? local.welcomeChoice,
          pages: mergedPages,
        };
        setState(merged);
        writeLocalState(merged);
      }
      setHydrated(true);
    });

    // Cross-tab synchronization
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setState(readLocalState());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const persistPatch = useCallback(
    (nextState: OnboardingStateDTO, patch: Parameters<typeof saveOnboardingProgressAction>[0]) => {
      setState(nextState);
      writeLocalState(nextState);
      if (isAuthenticated) {
        void saveOnboardingProgressAction(patch);
      }
    },
    [isAuthenticated]
  );

  const setAutoStartEnabled = useCallback(
    (enabled: boolean) => {
      const next: OnboardingStateDTO = { ...state, autoStartEnabled: enabled };
      persistPatch(next, { autoStartEnabled: enabled });
    },
    [state, persistPatch]
  );

  const startTutorial = useCallback((tutorialId: string, opts?: { isReplay?: boolean }) => {
    const tutorial = getTutorialById(tutorialId);
    if (!tutorial || tutorial.steps.length === 0) return;
    setWelcomeOpen(false);
    setLearningOpen(false);
    setActiveTour({
      tutorial,
      stepIndex: 0,
      isReplay: Boolean(opts?.isReplay),
    });
  }, []);

  const replayCurrentTutorial = useCallback(() => {
    if (currentPageTutorial) {
      startTutorial(currentPageTutorial.id, {
        isReplay: Boolean(state.pages[currentPageTutorial.id]?.completed),
      });
    } else {
      setLearningOpen(true);
    }
  }, [currentPageTutorial, startTutorial, state.pages]);

  const finishCurrentTour = useCallback(() => {
    if (!activeTour) return;
    const { tutorial, isReplay } = activeTour;
    setActiveTour(null);
    if (isReplay) return; // Replay must never wipe existing completion status

    const now = new Date().toISOString();
    const progress: PageTourProgress = {
      tutorialId: tutorial.id,
      pageId: tutorial.pageId,
      completed: true,
      skipped: false,
      lastStep: tutorial.steps.length - 1,
      completedAt: now,
      updatedAt: now,
    };
    const next: OnboardingStateDTO = {
      ...state,
      pages: { ...state.pages, [tutorial.id]: progress },
    };
    persistPatch(next, { pageProgress: progress });
  }, [activeTour, state, persistPatch]);

  const skipCurrentTour = useCallback(() => {
    if (!activeTour) return;
    const { tutorial, stepIndex, isReplay } = activeTour;
    setActiveTour(null);
    if (isReplay) return;

    const existing = state.pages[tutorial.id];
    if (existing?.completed) return;

    const now = new Date().toISOString();
    const progress: PageTourProgress = {
      tutorialId: tutorial.id,
      pageId: tutorial.pageId,
      completed: false,
      skipped: true,
      lastStep: stepIndex,
      completedAt: null,
      updatedAt: now,
    };
    const next: OnboardingStateDTO = {
      ...state,
      pages: { ...state.pages, [tutorial.id]: progress },
    };
    persistPatch(next, { pageProgress: progress });
  }, [activeTour, state, persistPatch]);

  const handleWelcomeChoice = useCallback(
    (choice: "tour" | "explore") => {
      setWelcomeOpen(false);
      const next: OnboardingStateDTO = {
        ...state,
        welcomeDismissed: true,
        welcomeChoice: choice,
      };
      persistPatch(next, { welcomeDismissed: true, welcomeChoice: choice });
      if (choice === "tour") {
        startTutorial("welcome-platform", { isReplay: false });
      }
    },
    [state, persistPatch, startTutorial]
  );

  // Smart auto-launch: only inside app routes (/dashboard/* or /connect), never over open modals,
  // never twice simultaneously, and independent per page!
  useEffect(() => {
    if (!hydrated) return;
    if (activeTour || welcomeOpen || learningOpen) return;
    if (!state.autoStartEnabled) return;
    if (!pathname.startsWith("/dashboard") && pathname !== "/connect") return;

    const timer = setTimeout(() => {
      if (hasOpenModal()) return;

      // Show short initial Welcome dialog once for genuinely new users entering /dashboard
      if (pathname === "/dashboard" && !state.welcomeDismissed) {
        checkedPathsRef.current.add(pathname);
        setWelcomeOpen(true);
        return;
      }

      if (!currentPageTutorial || !currentPageTutorial.autoStart) return;
      if (checkedPathsRef.current.has(currentPageTutorial.id)) return;

      const prog = state.pages[currentPageTutorial.id];
      if (prog?.completed || prog?.skipped) return;

      checkedPathsRef.current.add(currentPageTutorial.id);
      setActiveTour({
        tutorial: currentPageTutorial,
        stepIndex: 0,
        isReplay: false,
      });
    }, 650);

    return () => clearTimeout(timer);
  }, [
    hydrated,
    pathname,
    currentPageTutorial,
    state.autoStartEnabled,
    state.welcomeDismissed,
    state.pages,
    activeTour,
    welcomeOpen,
    learningOpen,
  ]);

  const completedCount = useMemo(
    () => TUTORIAL_REGISTRY.filter((t) => Boolean(state.pages[t.id]?.completed)).length,
    [state.pages]
  );

  const ctxValue = useMemo<OnboardingContextValue>(
    () => ({
      hydrated,
      state,
      activeTour,
      currentPageTutorial,
      completedCount,
      totalCount: TUTORIAL_REGISTRY.length,
      startTutorial,
      replayCurrentTutorial,
      openLearningCenter: () => setLearningOpen(true),
      setAutoStartEnabled,
    }),
    [
      hydrated,
      state,
      activeTour,
      currentPageTutorial,
      completedCount,
      startTutorial,
      replayCurrentTutorial,
      setAutoStartEnabled,
    ]
  );

  return (
    <OnboardingContext.Provider value={ctxValue}>
      {children}

      {activeTour && (
        <GuidedTourOverlay
          tutorial={activeTour.tutorial}
          stepIndex={activeTour.stepIndex}
          isReplay={activeTour.isReplay}
          autoStartEnabled={state.autoStartEnabled}
          onNext={() =>
            setActiveTour((prev) =>
              prev
                ? { ...prev, stepIndex: Math.min(prev.tutorial.steps.length - 1, prev.stepIndex + 1) }
                : null
            )
          }
          onPrev={() =>
            setActiveTour((prev) =>
              prev ? { ...prev, stepIndex: Math.max(0, prev.stepIndex - 1) } : null
            )
          }
          onSkip={skipCurrentTour}
          onFinish={finishCurrentTour}
          onToggleAutoStart={setAutoStartEnabled}
        />
      )}

      <WelcomeDialog
        open={welcomeOpen}
        onStartTour={() => handleWelcomeChoice("tour")}
        onExplore={() => handleWelcomeChoice("explore")}
      />

      <LearningCenterDialog
        open={learningOpen}
        onOpenChange={setLearningOpen}
        currentPageTutorial={currentPageTutorial}
        state={state}
        onStartTutorial={startTutorial}
        onToggleAutoStart={setAutoStartEnabled}
      />
    </OnboardingContext.Provider>
  );
}
