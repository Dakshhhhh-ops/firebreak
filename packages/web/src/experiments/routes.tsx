// The experiment pages #/risk and #/resilience: never deployed, and not part of the lock. They stay reachable because
// docs/OPERATIONS.md and the browser checks open them, and #/archive lists them under "Experiments". App.tsx marks them.
import { lazy } from "react";

export const experimentPages = {
  risk: {
    name: "Risk",
    title: "Market risk",
    experiment: true,
    Page: lazy(() => import("./Risk").then((m) => ({ default: m.Risk }))),
  },
  resilience: {
    name: "Resilience Lab",
    title: "Resilience Lab",
    experiment: true,
    Page: lazy(() => import("./Resilience").then((m) => ({ default: m.Resilience }))),
  },
} as const;
