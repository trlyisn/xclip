import React from 'react';

interface AuroraCanvasProps {
  enabled: boolean;
  suppressed?: boolean;
}

/**
 * GPU-accelerated drifting multi-stop radial Aurora orbs over pure #000000 OLED canvas.
 * Automatically disabled when user toggles Aurora off, when prefers-reduced-motion is active,
 * or while fullscreen image lightbox is open so media stays 100% distraction-free.
 */
export const AuroraCanvas: React.FC<AuroraCanvasProps> = ({ enabled, suppressed = false }) => {
  if (!enabled || suppressed) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      data-testid="aurora-canvas"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Top-left primary ambient orb */}
      <div
        className="aurora-orb-a absolute -top-[22%] -left-[10%] h-[58vh] w-[58vw] max-w-[820px] rounded-full blur-[96px] opacity-[0.26]"
        style={{
          background:
            'radial-gradient(circle at 40% 40%, var(--aurora-a) 0%, var(--aurora-b) 45%, transparent 74%)',
        }}
      />
      {/* Top-right secondary refraction orb */}
      <div
        className="aurora-orb-b absolute -top-[14%] right-[-14%] h-[50vh] w-[52vw] max-w-[740px] rounded-full blur-[110px] opacity-[0.20]"
        style={{
          background:
            'radial-gradient(circle at 55% 45%, var(--aurora-b) 0%, var(--aurora-c) 48%, transparent 76%)',
        }}
      />
      {/* Deep bottom ambient whisper */}
      <div
        className="aurora-orb-c absolute bottom-[-28%] left-[24%] h-[44vh] w-[56vw] max-w-[780px] rounded-full blur-[120px] opacity-[0.18]"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, var(--aurora-c) 0%, var(--aurora-a) 35%, transparent 74%)',
        }}
      />
      {/* Subtle obsidian vignette so edges remain pure #000000 */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 85% 75% at 50% 20%, transparent 45%, rgba(0, 0, 0, 0.72) 100%)',
        }}
      />
    </div>
  );
};
