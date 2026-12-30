"use client";

import { useEffect } from "react";

/**
 * Holds the global NavigationProgress top bar active while `active` is true,
 * and cleanly releases it when `active` becomes false or the component unmounts.
 */
export function useNavLoadingHold(active: boolean) {
  useEffect(() => {
    if (!active) return;
    window.dispatchEvent(new Event("datalens:nav-hold"));
    return () => {
      window.dispatchEvent(new Event("datalens:nav-release"));
    };
  }, [active]);
}
