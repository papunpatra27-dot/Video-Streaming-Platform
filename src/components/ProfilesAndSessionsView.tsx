import React, { useState } from 'react';
import { Lock, Monitor, Plus, Trash2, UserCheck } from 'lucide-react';
import {
  ActiveStreamSession,
  MaturityRating,
  SubscriptionPlan,
  UserAccount,
  UserProfile,
} from '../types';
import { api } from '../utils/api';

interface ProfilesAndSessionsViewProps {
  user: UserAccount | null;
  token: string | null;
  profiles: UserProfile[];
  activeProfileId: string | null;
  activeStreams: ActiveStreamSession[];
  currentPlan: SubscriptionPlan;
  onSelectProfile: (profileId: string) => void;
  onRequireAuth: () => void;
  onRefreshState: () => Promise<void>;
}

const AVATAR_COLORS = ['#D97706', '#0284C7', '#059669', '#DC2626', '#7C3AED'];

export const ProfilesAndSessionsView: React.FC<ProfilesAndSessionsViewProps> = ({
  user,
  token,
  profiles,
  activeProfileId,
  activeStreams,
  currentPlan,
  onSelectProfile,
  onRequireAuth,
  onRefreshState,
}) => {
  const [name, setName] = useState('');
  const [isKids, setIsKids] = useState(false);
  const [maxMaturity, setMaxMaturity] = useState<MaturityRating>('R');
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[1]);
  const [pin, setPin] = useState('');
  const [creating, setCreating] = useState(false);
  const [pinPromptProfile, setPinPromptProfile] = useState<UserProfile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  if (!user || !token) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#10131A] p-10 text-center">
        <h2 className="font-display text-2xl font-semibold text-white">
          Household Profiles & Concurrent Stream Slots
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-slate-400">
          Sign in to manage up to 5 multi-user household profiles with Kids maturity filters, PIN locks, and live concurrent device streams.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="mt-6 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
        >
          Sign In to Manage Profiles
        </button>
      </div>
    );
  }

  const handleCreateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setCreating(true);
    try {
      await api.createProfile(token, {
        name,
        isKids,
        maxMaturity: isKids ? 'U' : maxMaturity,
        avatarColor,
        pin: pin.trim() || undefined,
      });
      setName('');
      setPin('');
      setIsKids(false);
      await onRefreshState();
      setMessage({ type: 'ok', text: 'Household profile created.' });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not create profile.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteProfile = async (id: string) => {
    setMessage(null);
    try {
      await api.deleteProfile(token, id);
      await onRefreshState();
      setMessage({ type: 'ok', text: 'Profile removed.' });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not remove profile.',
      });
    }
  };

  const handleProfileSwitch = (p: UserProfile) => {
    if (p.hasPin && p.id !== activeProfileId) {
      setPinPromptProfile(p);
      setPinInput('');
      return;
    }
    onSelectProfile(p.id);
    setMessage({ type: 'ok', text: `Switched active viewer to ${p.name}.` });
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinPromptProfile) return;
    try {
      await api.verifyProfilePin(token, pinPromptProfile.id, pinInput);
      onSelectProfile(pinPromptProfile.id);
      setMessage({
        type: 'ok',
        text: `Unlocked and switched to ${pinPromptProfile.name}.`,
      });
      setPinPromptProfile(null);
      setPinInput('');
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Invalid PIN.',
      });
    }
  };

  const handleTerminateStream = async (sessionId: string) => {
    setMessage(null);
    try {
      await api.releaseStream(token, sessionId);
      await onRefreshState();
      setMessage({ type: 'ok', text: 'Stream session terminated and slot released.' });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not terminate session.',
      });
    }
  };

  return (
    <div className="space-y-10">
      <div className="border-b border-slate-800 pb-6">
        <h2 className="font-display text-2xl font-semibold tracking-tight text-white md:text-3xl">
          Multi-User Profiles & Device Sessions
        </h2>
        <p className="mt-1.5 text-sm text-slate-400">
          Account: {user.email} · Plan: {currentPlan.name} ({activeStreams.length}/
          {currentPlan.maxConcurrentStreams} active concurrent streams)
        </p>
      </div>

      {message && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs ${
            message.type === 'ok'
              ? 'border-emerald-800/80 bg-emerald-950/40 text-emerald-200'
              : 'border-red-800/80 bg-red-950/40 text-red-200'
          }`}
        >
          {message.text}
        </div>
      )}

      {pinPromptProfile && (
        <form
          onSubmit={handleVerifyPin}
          className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/50 bg-[#141923] p-4"
        >
          <Lock className="h-4 w-4 text-amber-400" />
          <span className="text-sm text-white">
            Enter 4-digit PIN for {pinPromptProfile.name}:
          </span>
          <input
            type="password"
            maxLength={4}
            pattern="\d{4}"
            required
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="0000"
            className="w-24 rounded-md border border-slate-700 bg-[#0B0D11] px-3 py-1.5 font-mono-tabular text-sm text-white focus:border-amber-500 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-md bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
          >
            Unlock
          </button>
          <button
            type="button"
            onClick={() => setPinPromptProfile(null)}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
        </form>
      )}

      <div className="grid gap-8 lg:grid-cols-12">
        {/* Profiles List & Creation */}
        <div className="lg:col-span-7 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            {profiles.map((p) => {
              const isActive = p.id === activeProfileId;
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between gap-4 rounded-xl border p-4 transition-colors ${
                    isActive
                      ? 'border-amber-500/80 bg-[#141923]'
                      : 'border-slate-800 bg-[#10131A]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleProfileSwitch(p)}
                    className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                  >
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg font-display text-base font-bold text-white"
                      style={{ backgroundColor: p.avatarColor }}
                    >
                      {p.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-white">
                          {p.name}
                        </span>
                        {p.hasPin && <Lock className="h-3 w-3 text-slate-400" />}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-400">
                        {p.isKids ? 'Kids Mode' : 'Standard'} · Max {p.maxMaturity}
                        {isActive ? ' · Active' : ''}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isActive && <UserCheck className="h-4 w-4 text-amber-400" />}
                    {profiles.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteProfile(p.id)}
                        aria-label={`Delete ${p.name}`}
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-800 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <form
            onSubmit={handleCreateProfile}
            className="rounded-xl border border-slate-800 bg-[#10131A] p-5 space-y-4"
          >
            <h3 className="font-display text-base font-semibold text-white">
              Add Household Profile
            </h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Profile Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Guest or Family Member"
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Maturity Ceiling
                </label>
                <select
                  value={isKids ? 'U' : maxMaturity}
                  disabled={isKids}
                  onChange={(e) => setMaxMaturity(e.target.value as MaturityRating)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none disabled:opacity-60"
                >
                  <option value="U">U · All Ages</option>
                  <option value="PG-13">PG-13 · Teen & Adult</option>
                  <option value="R">R · Unrestricted</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isKids}
                    onChange={(e) => setIsKids(e.target.checked)}
                    className="h-4 w-4 accent-amber-500"
                  />
                  <span>Kids Safe Mode (Locks to U)</span>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">PIN (optional):</span>
                <input
                  type="password"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="4 digits"
                  className="w-24 rounded-md border border-slate-700 bg-[#0B0D11] px-2.5 py-1.5 font-mono-tabular text-xs text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="flex items-center gap-2">
                {AVATAR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarColor(c)}
                    aria-label={`Select color ${c}`}
                    className={`h-6 w-6 rounded-md transition-transform ${
                      avatarColor === c ? 'ring-2 ring-white scale-110' : 'opacity-70'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-white disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{creating ? 'Adding...' : 'Create Profile'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Active Concurrent Stream Sessions (Redis Slot Limiter) */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#10131A] p-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-lg font-semibold text-white">
              Active Concurrent Streams
            </h3>
            <span className="font-mono-tabular text-xs text-amber-400">
              {activeStreams.length} / {currentPlan.maxConcurrentStreams} slots
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Enforced via Redis TTL session slots with 12-second playback heartbeats.
          </p>

          {activeStreams.length === 0 ? (
            <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
              No active playback sessions right now. Start a stream from Browse or Multi-Stream to see live slot locking.
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {activeStreams.map((s) => (
                <div
                  key={s.sessionId}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B0D11] p-3.5"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Monitor className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-white">
                        {s.titleName}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-slate-400">
                        {s.profileName} · {s.deviceLabel}
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                        {s.quality} · {s.bitrateMbps.toFixed(1)} Mbps
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleTerminateStream(s.sessionId)}
                    className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:border-red-500/60 hover:text-red-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    End Stream
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
