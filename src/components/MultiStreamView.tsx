import React, { useState } from 'react';
import { MonitorPlay, Plus, ShieldAlert } from 'lucide-react';
import {
  ActiveStreamSession,
  CatalogTitle,
  PlanTier,
  SubscriptionPlan,
  UserAccount,
  UserProfile,
} from '../types';
import { api, ApiError } from '../utils/api';
import { CinemaCanvasPlayer } from './CinemaCanvasPlayer';

interface MultiStreamTile {
  title: CatalogTitle;
  session: ActiveStreamSession;
}

interface MultiStreamViewProps {
  catalog: CatalogTitle[];
  user: UserAccount | null;
  token: string | null;
  activeProfile: UserProfile | null;
  currentPlan: SubscriptionPlan;
  onRequireAuth: () => void;
  onNavigatePlans: (plan?: PlanTier) => void;
  onRefreshState: () => Promise<void>;
}

export const MultiStreamView: React.FC<MultiStreamViewProps> = ({
  catalog,
  user,
  token,
  activeProfile,
  currentPlan,
  onRequireAuth,
  onNavigatePlans,
  onRefreshState,
}) => {
  const safeCatalog = Array.isArray(catalog) ? catalog : [];
  const [tiles, setTiles] = useState<MultiStreamTile[]>([]);
  const [selectedTitleId, setSelectedTitleId] = useState<string>(
    safeCatalog[0]?.id || 'sovereign-capital'
  );
  const [loading, setLoading] = useState(false);
  const [conflictError, setConflictError] = useState<{
    message: string;
    activeStreams?: ActiveStreamSession[];
    requiredTier?: PlanTier;
  } | null>(null);

  const handleAddStream = async (titleIdToLaunch?: string) => {
    if (!token || !user) {
      onRequireAuth();
      return;
    }
    const targetId = titleIdToLaunch || selectedTitleId;
    const title = safeCatalog.find((t) => t.id === targetId);
    if (!title) return;

    setConflictError(null);
    setLoading(true);
    try {
      const res = await api.authorizeStream(token, {
        titleId: title.id,
        profileId: activeProfile?.id,
        deviceLabel: `Multiview Tile ${tiles.length + 1}`,
        quality: user.planId === 'premier' ? '4K 2160p' : user.planId === 'plus' ? '1080p' : '720p',
      });
      setTiles((prev) => [...prev, { title, session: res.session }]);
      await onRefreshState();
    } catch (err) {
      if (err instanceof ApiError) {
        setConflictError({
          message: err.message,
          activeStreams: err.activeStreams,
          requiredTier: err.requiredTier,
        });
      } else {
        setConflictError({
          message: err instanceof Error ? err.message : 'Unable to launch stream.',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCloseTile = async (sessionId: string) => {
    setTiles((prev) => prev.filter((t) => t.session.sessionId !== sessionId));
    if (token) {
      await api.releaseStream(token, sessionId).catch(() => {});
      await onRefreshState();
    }
  };

  const handleTerminateAndRetry = async (sessionIdToKill: string) => {
    if (!token) return;
    await api.releaseStream(token, sessionIdToKill).catch(() => {});
    setTiles((prev) => prev.filter((t) => t.session.sessionId !== sessionIdToKill));
    await onRefreshState();
    await handleAddStream();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-white md:text-3xl">
            Multi-Stream Broadcast Workspace
          </h2>
          <p className="mt-1.5 text-sm text-slate-400">
            Watch live market briefings, sports feeds, and cinema simultaneously. Enforces your plan concurrency cap in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedTitleId}
            onChange={(e) => setSelectedTitleId(e.target.value)}
            aria-label="Select stream title"
            className="rounded-lg border border-slate-700 bg-[#12161F] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
          >
            {safeCatalog.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.accessTier.toUpperCase()})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={loading}
            onClick={() => handleAddStream()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{loading ? 'Authorizing...' : 'Launch Stream Tile'}</span>
          </button>
        </div>
      </div>

      {/* Plan Concurrency Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#10131A] px-5 py-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-slate-300">
          <span>
            Active Plan:{' '}
            <strong className="text-white">{currentPlan.name}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">
            Tiles Open: {tiles.length} / {currentPlan.maxConcurrentStreams} max streams
          </span>
          <span aria-hidden="true">·</span>
          <span>Profile: {activeProfile?.name || 'Guest'}</span>
        </div>

        {currentPlan.id !== 'premier' && (
          <button
            type="button"
            onClick={() => onNavigatePlans('premier')}
            className="text-xs font-semibold text-amber-400 hover:text-amber-300 whitespace-nowrap shrink-0"
          >
            Unlock 4 Simultaneous 4K Streams →
          </button>
        )}
      </div>

      {/* Concurrency / Tier Enforcement Alert */}
      {conflictError && (
        <div className="rounded-xl border border-amber-500/50 bg-[#161922] p-5">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div className="flex-1 space-y-3">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Stream Authorization Blocked
                </h3>
                <p className="mt-1 text-sm text-slate-300">{conflictError.message}</p>
              </div>

              {conflictError.activeStreams && conflictError.activeStreams.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-400">
                    End an active session to free a slot immediately:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {conflictError.activeStreams.map((s) => (
                      <button
                        key={s.sessionId}
                        type="button"
                        onClick={() => handleTerminateAndRetry(s.sessionId)}
                        className="rounded-md border border-slate-700 bg-[#0B0D11] px-3 py-1.5 text-xs text-slate-200 hover:border-amber-500 hover:text-white transition-colors"
                      >
                        End "{s.titleName}" ({s.deviceLabel}) & Retry
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onNavigatePlans(conflictError.requiredTier || 'premier')
                  }
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
                >
                  Upgrade Plan or Finance via EMI
                </button>
                <button
                  type="button"
                  onClick={() => setConflictError(null)}
                  className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Stream Grid */}
      {tiles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-[#10131A]/50 p-12 text-center">
          <MonitorPlay className="mx-auto h-10 w-10 text-slate-500" />
          <h3 className="mt-4 font-display text-lg font-semibold text-white">
            No streams running in Multi-Stream Grid
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-400">
            Launch two or more streams side-by-side to experience concurrent playback and test real-time plan slot limits.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => handleAddStream('sovereign-capital')}
              className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              Launch Sovereign Capital (Free)
            </button>
            <button
              type="button"
              onClick={() => handleAddStream('central-bank-briefing')}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Launch Global Macro Feed (Free)
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`grid gap-5 ${
            tiles.length === 1 ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'
          }`}
        >
          {tiles.map((tile) => (
            <CinemaCanvasPlayer
              key={tile.session.sessionId}
              title={tile.title}
              session={tile.session}
              token={token!}
              planId={currentPlan.id}
              compact={tiles.length > 1}
              onClose={() => handleCloseTile(tile.session.sessionId)}
            />
          ))}
        </div>
      )}
    </div>
  );
};
