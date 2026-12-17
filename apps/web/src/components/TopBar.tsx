import React from 'react';
import {
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Pin,
  Plus,
  Search,
  Settings,
  Smartphone,
  X,
} from 'lucide-react';

export type WorkspaceTab = 'stream' | 'pinned' | 'images';

interface TopBarProps {
  brandName: string;
  connectionStatus: 'connected' | 'connecting' | 'reconnecting' | 'offline';
  queuedCount: number;
  deviceCount: number;
  activeTab: WorkspaceTab;
  counts: { stream: number; pinned: number; images: number };
  searchQuery: string;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSearchChange: (q: string) => void;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenPair: () => void;
  onOpenCompose: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  brandName,
  connectionStatus,
  queuedCount,
  deviceCount,
  activeTab,
  counts,
  searchQuery,
  searchInputRef,
  onSearchChange,
  onSelectTab,
  onOpenPair,
  onOpenCompose,
  onOpenSettings,
  onOpenShortcuts,
}) => {
  const statusConfig =
    connectionStatus === 'connected'
      ? { dot: 'bg-emerald-400', label: queuedCount > 0 ? `Syncing · ${queuedCount}` : 'Synced' }
      : connectionStatus === 'connecting' || connectionStatus === 'reconnecting'
        ? { dot: 'bg-amber-400 animate-pulse', label: 'Reconnecting' }
        : {
            dot: 'bg-zinc-500',
            label: queuedCount > 0 ? `Offline · ${queuedCount} queued` : 'Offline',
          };

  const tabs: ReadonlyArray<{
    id: WorkspaceTab;
    label: string;
    count: number;
    icon: React.ReactNode;
  }> = [
    { id: 'stream', label: 'Stream', count: counts.stream, icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'pinned', label: 'Pinned', count: counts.pinned, icon: <Pin className="h-3.5 w-3.5" /> },
    { id: 'images', label: 'Images', count: counts.images, icon: <ImageIcon className="h-3.5 w-3.5" /> },
  ];

  return (
    <header className="sticky top-0 z-30 pt-3 pb-2">
      <div className="glass-bar mx-auto flex max-w-4xl flex-col gap-2.5 rounded-3xl px-3 py-2.5 sm:px-4">
        {/* Primary Row: Brand + Status, Search, Actions */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          {/* Brand & Live Sync Pill (compact dot stays visible on narrow screens) */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="relative">
              <img
                src="/icons/icon.svg"
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 rounded-lg shadow-sm"
              />
              <span
                aria-hidden="true"
                title={statusConfig.label}
                className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0c0d14] sm:hidden ${statusConfig.dot}`}
              />
            </div>
            <div className="hidden sm:flex sm:items-center sm:gap-2">
              <span className="text-sm font-semibold tracking-tight text-white">{brandName}</span>
              <span
                data-testid="sync-status-pill"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] font-medium text-zinc-300"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusConfig.dot}`} />
                {statusConfig.label}
              </span>
            </div>
          </div>

          {/* Instant Local Search */}
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search clips, #tags, domains…"
              aria-label="Search clips"
              className="h-9 w-full rounded-xl border border-white/10 bg-white/[0.05] pr-9 pl-8 text-xs text-white placeholder-zinc-500 transition-colors focus:border-[var(--accent-border)] focus:bg-white/[0.08] focus:outline-none sm:pr-12 sm:text-sm"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-zinc-300 hover:bg-white/20 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            ) : (
              <div className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 items-center gap-1 md:flex">
                <kbd className="kbd-cap">/</kbd>
              </div>
            )}
          </div>

          {/* Right Controls */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={onOpenPair}
              aria-label="Pair iPhone"
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors sm:px-3 ${
                deviceCount <= 1
                  ? 'accent-badge hover:brightness-110'
                  : 'border-white/10 bg-white/[0.05] text-zinc-200 hover:border-white/20 hover:bg-white/[0.1]'
              }`}
              title="Pair iPhone via QR code or 10-character code"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Pair iPhone</span>
            </button>

            <button
              type="button"
              onClick={onOpenCompose}
              aria-label="New encrypted note"
              title="Compose note (N)"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.1] hover:text-white"
            >
              <Plus className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open settings"
              title="Vault & appearance settings"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.1] hover:text-white"
            >
              <Settings className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onOpenShortcuts}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              className="hidden h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-400 transition-colors hover:border-white/20 hover:bg-white/[0.1] hover:text-white sm:flex"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Secondary Row: Segmented View Tabs + Mobile Status */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2">
          <nav aria-label="Clipboard views" className="flex items-center gap-1 overflow-x-auto">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-all sm:px-3 ${
                    active
                      ? 'accent-badge shadow-xs'
                      : 'border-transparent text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      active ? 'bg-white/15 text-white' : 'bg-white/[0.06] text-zinc-500'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </nav>

          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-zinc-400 sm:hidden">
            <span className={`h-1.5 w-1.5 rounded-full ${statusConfig.dot}`} />
            {statusConfig.label}
          </span>

          <div className="hidden items-center gap-2 text-[11px] text-zinc-500 sm:flex">
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">Ctrl</kbd>
              <kbd className="kbd-cap">V</kbd>
              <span>capture</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">1</kbd>–<kbd className="kbd-cap">9</kbd>
              <span>copy</span>
            </span>
          </div>
        </div>
      </div>
    </header>
  );
};
