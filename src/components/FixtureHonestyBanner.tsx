import React from "react";

interface FixtureHonestyBannerProps {
  surface: string;
}

/**
 * Labels session-only mock surfaces so they cannot be read as live recruiting data.
 */
export const FixtureHonestyBanner: React.FC<FixtureHonestyBannerProps> = ({ surface }) => {
  return (
    <div
      role="status"
      className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs font-bold uppercase tracking-wider text-amber-200 min-h-[44px] flex items-center"
    >
      FIXTURE DATA — {surface} is local sample data, not live recruiting records.
    </div>
  );
};
