import React from "react";
import { isDemoMode } from "../lib/demoMode";

/**
 * Persistent DEMO DATA banner. Renders only when VITE_DEMO_MODE is on,
 * so fixture data can never be mistaken for live recruiting data.
 */
export const DemoDataBanner: React.FC = () => {
  if (!isDemoMode()) return null;
  return (
    <div
      role="status"
      className="sticky top-0 z-[60] bg-amber-400 text-slate-950 text-center text-xs font-black uppercase tracking-widest px-4 py-2 min-h-[44px] flex items-center justify-center"
    >
      Demo data — fictional sample records for testing only. Not live recruiting data.
    </div>
  );
};
