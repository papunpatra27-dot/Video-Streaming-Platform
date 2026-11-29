import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Lock,
  LogOut,
  Play,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { CinemaCanvasPlayer } from './components/CinemaCanvasPlayer';
import { MultiStreamView } from './components/MultiStreamView';
import { PlansAndFinanceView } from './components/PlansAndFinanceView';
import { PlatformArchitectureView } from './components/PlatformArchitectureView';
import { ProfilesAndSessionsView } from './components/ProfilesAndSessionsView';
import { TitleArtwork } from './components/TitleArtwork';
import {
  ActiveStreamSession,
  CatalogTitle,
  FinancingContract,
  InvoiceRecord,
  PlanTier,
  SubscriptionPlan,
  UserAccount,
  UserProfile,
} from './types';
import { api, ApiError, AuthResponse, ClientInterface, setClientInterface } from './utils/api';

type AppTab = 'browse' | 'multi-stream' | 'plans' | 'profiles' | 'architecture';
type CatalogFilter =
  | 'All'
  | 'Free'
  | 'Premium'
  | 'Finance & Markets'
  | 'Cinema'
  | 'Live Sports'
  | 'Tech & Sci-Fi';

const FILTERS: CatalogFilter[] = [
  'All',
  'Free',
  'Premium',
  'Finance & Markets',
  'Cinema',
  'Live Sports',
  'Tech & Sci-Fi',
];

const PLAN_RANK: Record<PlanTier, number> = {
  free: 0,
  plus: 1,
  premier: 2,
};

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('browse');
  const [clientInterface, setActiveClientInterface] = useState<ClientInterface>('web-cinema');
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [catalog, setCatalog] = useState<CatalogTitle[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);

  // Auth token kept strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [activeStreams, setActiveStreams] = useState<ActiveStreamSession[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [financingContracts, setFinancingContracts] = useState<FinancingContract[]>([]);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [plansPreselect, setPlansPreselect] = useState<PlanTier>('premier');

  // Browse filtering & detail / player state
  const [filter, setFilter] = useState<CatalogFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTitle, setSelectedTitle] = useState<CatalogTitle | null>(null);
  const [activePlayback, setActivePlayback] = useState<{
    title: CatalogTitle;
    session: ActiveStreamSession;
  } | null>(null);

  const [gateModal, setGateModal] = useState<{
    title: CatalogTitle;
    reason: 'auth' | 'tier' | 'maturity' | 'concurrency';
    message: string;
    activeStreams?: ActiveStreamSession[];
  } | null>(null);

  const [ppvBusy, setPpvBusy] = useState(false);
  const [ppvCardLast4Demo, setPpvCardLast4Demo] = useState(false);

  const handleSelectClientInterface = (iface: ClientInterface) => {
    setClientInterface(iface);
    setActiveClientInterface(iface);
  };

  // Initial public catalog & plans fetch
  useEffect(() => {
    Promise.all([api.getPlans(), api.getCatalog()])
      .then(([plansRes, catRes]) => {
        setPlans(Array.isArray(plansRes?.plans) ? plansRes.plans : []);
        setCatalog(Array.isArray(catRes?.titles) ? catRes.titles : []);
      })
      .catch(() => {
        // Keep safe empty arrays on transient error
      })
      .finally(() => setLoadingInitial(false));
  }, []);

  const refreshAccountState = useCallback(async () => {
    if (!token) return;
    try {
      const boot = await api.bootstrapWorkspace(token);
      if (boot.user) setUser(boot.user);
      const safeProfiles = Array.isArray(boot.profiles) ? boot.profiles : [];
      setProfiles(safeProfiles);
      setActiveStreams(Array.isArray(boot.activeStreams) ? boot.activeStreams : []);
      setInvoices(Array.isArray(boot.invoices) ? boot.invoices : []);
      setFinancingContracts(Array.isArray(boot.financingContracts) ? boot.financingContracts : []);
      setActiveProfileId((prev) =>
        safeProfiles.some((p) => p.id === prev) ? prev : safeProfiles[0]?.id || null
      );
    } catch {
      // Token expired or invalid
    }
  }, [token]);

  useEffect(() => {
    if (token) {
      refreshAccountState();
    }
  }, [token, refreshAccountState]);

  const handleAuthenticated = (auth: AuthResponse) => {
    const safeProfiles = Array.isArray(auth?.profiles) ? auth.profiles : [];
    setToken(auth.token);
    setUser(auth.user);
    setProfiles(safeProfiles);
    setActiveProfileId(safeProfiles[0]?.id || null);
    setAccountMenuOpen(false);
  };

  const handleSignOut = async () => {
    if (token && activePlayback) {
      await api.releaseStream(token, activePlayback.session.sessionId).catch(() => {});
    }
    if (token) {
      await api.logout(token).catch(() => {});
    }
    setActivePlayback(null);
    setToken(null);
    setUser(null);
    setProfiles([]);
    setActiveProfileId(null);
    setActiveStreams([]);
    setInvoices([]);
    setFinancingContracts([]);
    setAccountMenuOpen(false);
  };

  const currentPlan = useMemo<SubscriptionPlan>(() => {
    const planId = user?.planId || 'free';
    const safePlans = Array.isArray(plans) ? plans : [];
    return (
      safePlans.find((p) => p.id === planId) || {
        id: 'free',
        name: 'Free Ad-Supported',
        audienceLabel: 'For casual viewers',
        tagline: 'Free cinema and daily market briefings.',
        monthlyPriceUsd: 0,
        annualPriceUsd: 0,
        maxConcurrentStreams: 1,
        maxResolution: '720p HD',
        adsLabel: 'Light pre-roll ads',
        financeAccess: 'Daily market briefs',
        offlineDownloads: 'Not included',
        emiEligible: false,
        highlights: [],
      }
    );
  }, [plans, user]);

  const activeProfile = useMemo(() => {
    const safeProfiles = Array.isArray(profiles) ? profiles : [];
    return safeProfiles.find((p) => p.id === activeProfileId) || safeProfiles[0] || null;
  }, [profiles, activeProfileId]);

  const heroTitle = useMemo(() => {
    const safeCatalog = Array.isArray(catalog) ? catalog : [];
    return safeCatalog[0] || null;
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const safeCatalog = Array.isArray(catalog) ? catalog : [];
    return safeCatalog.filter((item) => {
      if (filter === 'Free' && item.accessTier !== 'free') return false;
      if (filter === 'Premium' && item.accessTier === 'free') return false;
      if (
        (filter === 'Finance & Markets' ||
          filter === 'Cinema' ||
          filter === 'Live Sports' ||
          filter === 'Tech & Sci-Fi') &&
        item.category !== filter
      ) {
        return false;
      }
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.synopsis.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [catalog, filter, searchQuery]);

  const isTitleUnlocked = (title: CatalogTitle) => {
    if (title.accessTier === 'free') return true;
    if (!user) return false;
    if (PLAN_RANK[user.planId] >= PLAN_RANK[title.accessTier]) return true;
    return Array.isArray(user.ppvUnlockedIds) && user.ppvUnlockedIds.includes(title.id);
  };

  const startPlayback = async (title: CatalogTitle) => {
    if (!token || !user) {
      // Allow 1-click free demo sign-in or regular sign-in if unauthenticated
      setGateModal({
        title,
        reason: 'auth',
        message:
          title.accessTier === 'free'
            ? `Sign in or start an instant Free Preview session to stream "${title.title}".`
            : `Sign in to stream "${title.title}" (${title.accessTier.toUpperCase()} tier).`,
      });
      return;
    }

    try {
      const res = await api.authorizeStream(token, {
        titleId: title.id,
        profileId: activeProfile?.id,
        deviceLabel:
          clientInterface === 'smart-tv'
            ? 'Living Room 4K Smart TV'
            : clientInterface === 'mobile-ios'
              ? 'iPhone 16 Pro (iOS SDK)'
              : clientInterface === 'partner-api'
                ? 'Partner REST Client'
                : 'Meridian Web Player',
        quality:
          user.planId === 'premier'
            ? '4K 2160p'
            : user.planId === 'plus'
              ? '1080p'
              : '720p',
      });
      setSelectedTitle(null);
      setGateModal(null);
      setActivePlayback({ title, session: res.session });
      await refreshAccountState();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'CONCURRENCY_LIMIT_REACHED') {
          setGateModal({
            title,
            reason: 'concurrency',
            message: err.message,
            activeStreams: err.activeStreams,
          });
        } else if (err.code === 'MATURITY_RESTRICTED') {
          setGateModal({
            title,
            reason: 'maturity',
            message: err.message,
          });
        } else {
          setGateModal({
            title,
            reason: 'tier',
            message: err.message,
          });
        }
      }
    }
  };

  const handleClosePlayer = async () => {
    if (token && activePlayback) {
      await api
        .releaseStream(token, activePlayback.session.sessionId)
        .catch(() => {});
    }
    setActivePlayback(null);
    await refreshAccountState();
  };

  const handleQuickFreeAndPlay = async (title: CatalogTitle) => {
    try {
      const auth = await api.demoSession('free');
      handleAuthenticated(auth);
      if (title.accessTier === 'free') {
        const res = await api.authorizeStream(auth.token, {
          titleId: title.id,
          profileId: auth.profiles[0]?.id,
          deviceLabel: 'Meridian Web Player',
          quality: '720p',
        });
        setGateModal(null);
        setSelectedTitle(null);
        setActivePlayback({ title, session: res.session });
      } else {
        setGateModal({
          title,
          reason: 'tier',
          message: `"${title.title}" requires the ${title.accessTier.toUpperCase()} plan.`,
        });
      }
    } catch {
      setAuthModalOpen(true);
    }
  };

  const handleUnlockPpv = async (title: CatalogTitle) => {
    if (!token) {
      setAuthModalOpen(true);
      return;
    }
    setPpvBusy(true);
    try {
      await api.checkout(token, {
        checkoutType: 'ppv',
        ppvTitleId: title.id,
        paymentMethod: 'card',
        cardNumber: '4242424242424242',
        cardExpiry: '12/29',
        cardCvc: '424',
      });
      await refreshAccountState();
      setPpvCardLast4Demo(false);
      await startPlayback(title);
    } catch {
      // Fall back to Plans view
    } finally {
      setPpvBusy(false);
    }
  };

  const handleTerminateSessionAndPlay = async (
    sessionIdToKill: string,
    title: CatalogTitle
  ) => {
    if (!token) return;
    await api.releaseStream(token, sessionIdToKill).catch(() => {});
    await refreshAccountState();
    await startPlayback(title);
  };

  const tierLabel = (tier: PlanTier) =>
    tier === 'free' ? 'Free' : tier === 'plus' ? 'Plus' : 'Premier';

  return (
    <div className="min-h-screen bg-[#0B0D11] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#0B0D11]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-8 px-6 py-4">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('browse')}
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Meridian
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {(
              [
                { id: 'browse', label: 'Browse' },
                { id: 'multi-stream', label: 'Multi-Stream' },
                { id: 'plans', label: 'Plans & EMI' },
                { id: 'profiles', label: 'Profiles' },
                { id: 'architecture', label: 'Platform' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                  activeTab === item.id
                    ? 'border-amber-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="relative flex items-center shrink-0">
            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((o) => !o)}
                  className="rounded-lg border border-slate-700 bg-[#12161F] px-4 py-2 text-xs font-semibold text-white hover:border-slate-500 transition-colors whitespace-nowrap shrink-0"
                >
                  {activeProfile?.name || user.name} · {currentPlan.id.toUpperCase()}
                </button>
                {accountMenuOpen && (
                  <div className="absolute right-0 top-12 z-50 w-60 rounded-xl border border-slate-800 bg-[#12161F] p-3 shadow-2xl">
                    <div className="border-b border-slate-800 pb-2.5">
                      <div className="truncate text-xs font-semibold text-white">
                        {user.name}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {user.email}
                      </div>
                      <div className="mt-1 font-mono-tabular text-[11px] text-amber-400">
                        {currentPlan.name} ({activeStreams.length}/
                        {currentPlan.maxConcurrentStreams} streams)
                      </div>
                    </div>
                    <div className="mt-2 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('profiles');
                          setAccountMenuOpen(false);
                        }}
                        className="w-full rounded-md px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Switch Profile & Devices
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('plans');
                          setAccountMenuOpen(false);
                        }}
                        className="w-full rounded-md px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                      >
                        Billing & EMI Ledger
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('architecture');
                          setAccountMenuOpen(false);
                        }}
                        className="w-full rounded-md px-2.5 py-1.5 text-left text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      >
                        Interface: {clientInterface}
                      </button>
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-red-300 hover:bg-slate-800"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Mobile Nav Strip (kept compact within mobile sticky cap) */}
        <div className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-slate-800/70 px-4 py-2 text-xs">
          {(
            [
              { id: 'browse', label: 'Browse' },
              { id: 'multi-stream', label: 'Multi-Stream' },
              { id: 'plans', label: 'Plans & EMI' },
              { id: 'profiles', label: 'Profiles' },
              { id: 'architecture', label: 'Platform' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`whitespace-nowrap shrink-0 py-0.5 ${
                activeTab === item.id
                  ? 'font-semibold text-amber-400'
                  : 'text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1320px] flex-1 px-6 py-8">
        {activeTab === 'browse' && (
          <div className="space-y-12">
            {/* Hero Spotlight */}
            {heroTitle && (
              <section className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#10131A]">
                <div className="relative aspect-[16/9] max-h-[540px] w-full">
                  <TitleArtwork title={heroTitle} className="h-full w-full" />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0B0D11] via-[#0B0D11]/75 to-transparent"
                  />
                  <div className="absolute inset-0 flex flex-col justify-end p-6 md:p-12">
                    <div className="max-w-xl space-y-4">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                        <span className="font-medium text-amber-400">
                          {heroTitle.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{heroTitle.maxResolution}</span>
                        <span aria-hidden="true">·</span>
                        <span>{heroTitle.audioFormat}</span>
                        <span aria-hidden="true">·</span>
                        <span>{tierLabel(heroTitle.accessTier)}</span>
                      </div>

                      <h1
                        className="font-display font-bold tracking-tight text-white"
                        style={{
                          fontSize: 'clamp(2.25rem, 4vw, 3.5rem)',
                          lineHeight: 1.08,
                          textWrap: 'balance',
                        }}
                      >
                        {heroTitle.title}
                      </h1>

                      <p className="text-sm leading-relaxed text-slate-300 md:text-base">
                        {heroTitle.synopsis}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => startPlayback(heroTitle)}
                          className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Play className="h-4 w-4 fill-current" />
                          <span>Watch Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedTitle(heroTitle)}
                          className="rounded-lg border border-slate-700 bg-[#12161F]/80 px-4 py-2.5 text-sm font-medium text-slate-200 hover:border-slate-500 hover:text-white transition-colors whitespace-nowrap shrink-0"
                        >
                          Episode & Audio Details
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Catalog Filter & Search Workspace */}
            <section className="space-y-6">
              <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {FILTERS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFilter(f)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        filter === f
                          ? 'bg-slate-100 text-slate-950'
                          : 'bg-[#12161F] text-slate-400 hover:text-white'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                <div className="relative w-full lg:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search cinema, markets, sports..."
                    className="w-full rounded-lg border border-slate-800 bg-[#12161F] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>

              {loadingInitial ? (
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="aspect-video animate-pulse rounded-xl border border-slate-800 bg-[#12161F]"
                    />
                  ))}
                </div>
              ) : filteredCatalog.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
                  No titles match "{searchQuery || filter}".{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('All');
                      setSearchQuery('');
                    }}
                    className="font-semibold text-amber-400 hover:underline"
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredCatalog.map((item) => {
                    const unlocked = isTitleUnlocked(item);
                    return (
                      <article key={item.id} className="group flex flex-col">
                        <button
                          type="button"
                          onClick={() => setSelectedTitle(item)}
                          className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-800 text-left focus-visible:outline-2 focus-visible:outline-amber-500"
                        >
                          <TitleArtwork title={item} className="h-full w-full" />
                        </button>

                        <div className="mt-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setSelectedTitle(item)}
                              className="truncate font-display text-base font-semibold text-white hover:text-amber-400 transition-colors text-left"
                            >
                              {item.title}
                            </button>
                            {/* Zero-pill clean unboxed metadata */}
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">{item.durationMin}m</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.maturityRating}</span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  unlocked ? 'text-slate-300' : 'text-amber-400 font-medium'
                                }
                              >
                                {unlocked ? tierLabel(item.accessTier) : `${tierLabel(item.accessTier)} Locked`}
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => startPlayback(item)}
                            aria-label={`Play ${item.title}`}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-[#12161F] text-slate-200 hover:border-amber-500 hover:text-amber-400 transition-colors"
                          >
                            {unlocked ? (
                              <Play className="h-3.5 w-3.5 fill-current" />
                            ) : (
                              <Lock className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'multi-stream' && (
          <MultiStreamView
            catalog={catalog}
            user={user}
            token={token}
            activeProfile={activeProfile}
            currentPlan={currentPlan}
            onRequireAuth={() => setAuthModalOpen(true)}
            onNavigatePlans={(tier) => {
              if (tier) setPlansPreselect(tier);
              setActiveTab('plans');
            }}
            onRefreshState={refreshAccountState}
          />
        )}

        {activeTab === 'plans' && (
          <PlansAndFinanceView
            plans={plans}
            user={user}
            token={token}
            invoices={invoices}
            financingContracts={financingContracts}
            initialSelectedPlan={plansPreselect}
            onRequireAuth={() => setAuthModalOpen(true)}
            onBillingUpdated={refreshAccountState}
          />
        )}

        {activeTab === 'profiles' && (
          <ProfilesAndSessionsView
            user={user}
            token={token}
            profiles={profiles}
            activeProfileId={activeProfileId}
            activeStreams={activeStreams}
            currentPlan={currentPlan}
            onSelectProfile={setActiveProfileId}
            onRequireAuth={() => setAuthModalOpen(true)}
            onRefreshState={refreshAccountState}
          />
        )}

        {activeTab === 'architecture' && (
          <PlatformArchitectureView
            token={token}
            clientInterface={clientInterface}
            onChangeClientInterface={handleSelectClientInterface}
            onRequireAuth={() => setAuthModalOpen(true)}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-800/80 bg-[#0B0D11]">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-3 px-6 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <div>Meridian Streaming & Finance · Multi-User Cinema Platform</div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveTab('plans')}
              className="hover:text-slate-300"
            >
              Plans & EMI
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('multi-stream')}
              className="hover:text-slate-300"
            >
              Multi-Stream
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('architecture')}
              className="hover:text-slate-300"
            >
              Architecture
            </button>
          </div>
        </div>
      </footer>

      {/* Title Detail Modal */}
      {selectedTitle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-800 bg-[#12161F] shadow-2xl">
            <div className="relative aspect-video w-full">
              <TitleArtwork title={selectedTitle} className="h-full w-full" />
              <button
                type="button"
                onClick={() => setSelectedTitle(null)}
                aria-label="Close details"
                className="absolute right-4 top-4 rounded-lg bg-black/70 p-2 text-slate-200 hover:bg-black hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-6">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="text-amber-400 font-medium">
                  {selectedTitle.category}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedTitle.releaseYear}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedTitle.maxResolution}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedTitle.audioFormat}</span>
                <span aria-hidden="true">·</span>
                <span>Rated {selectedTitle.maturityRating}</span>
              </div>

              <div>
                <h3 className="font-display text-2xl font-semibold text-white">
                  {selectedTitle.title}
                </h3>
                <p className="text-xs text-slate-400">{selectedTitle.subtitle}</p>
              </div>

              <p className="text-sm leading-relaxed text-slate-300">
                {selectedTitle.synopsis}
              </p>

              <div className="text-xs text-slate-400">
                Director: <span className="text-slate-200">{selectedTitle.director}</span> ·
                Cast:{' '}
                <span className="text-slate-200">
                  {selectedTitle.cast.join(', ')}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => startPlayback(selectedTitle)}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>
                    {isTitleUnlocked(selectedTitle)
                      ? 'Stream Now'
                      : `Check Access (${tierLabel(selectedTitle.accessTier)})`}
                  </span>
                </button>

                {!isTitleUnlocked(selectedTitle) && selectedTitle.ppvPriceUsd && user && (
                  <button
                    type="button"
                    disabled={ppvBusy}
                    onClick={() => handleUnlockPpv(selectedTitle)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#0B0D11] px-4 py-2.5 text-xs font-semibold text-white hover:border-amber-500 transition-colors whitespace-nowrap shrink-0"
                  >
                    <CreditCard className="h-3.5 w-3.5 text-amber-400" />
                    <span>
                      {ppvBusy
                        ? 'Settling...'
                        : `Unlock Single Pass ($${selectedTitle.ppvPriceUsd.toFixed(2)})`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Access Gate / Concurrency / Auth Prompt Modal */}
      {gateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-800 bg-[#12161F] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-5 w-5 text-amber-400 shrink-0" />
                <h3 className="font-display text-lg font-semibold text-white">
                  {gateModal.reason === 'auth'
                    ? 'Sign in to Stream'
                    : gateModal.reason === 'concurrency'
                      ? 'Concurrent Stream Limit'
                      : gateModal.reason === 'maturity'
                        ? 'Profile Rating Restriction'
                        : 'Subscription Tier Required'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setGateModal(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm text-slate-300">{gateModal.message}</p>

            {gateModal.reason === 'auth' && (
              <div className="flex flex-col gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => handleQuickFreeAndPlay(gateModal.title)}
                  className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Continue with Instant Free Session
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGateModal(null);
                    setAuthModalOpen(true);
                  }}
                  className="w-full rounded-lg border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  Sign In or Create Account
                </button>
              </div>
            )}

            {gateModal.reason === 'tier' && (
              <div className="flex flex-col gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setPlansPreselect(gateModal.title.accessTier);
                    setGateModal(null);
                    setSelectedTitle(null);
                    setActiveTab('plans');
                  }}
                  className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Upgrade or Finance {tierLabel(gateModal.title.accessTier)} Plan
                </button>
                {gateModal.title.ppvPriceUsd && (
                  <button
                    type="button"
                    disabled={ppvBusy}
                    onClick={() => handleUnlockPpv(gateModal.title)}
                    className="w-full rounded-lg border border-slate-700 px-4 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    {ppvBusy
                      ? 'Settling...'
                      : `Buy Single-Title Pass ($${gateModal.title.ppvPriceUsd.toFixed(2)})`}
                  </button>
                )}
              </div>
            )}

            {gateModal.reason === 'concurrency' && gateModal.activeStreams && (
              <div className="space-y-2 pt-1">
                {gateModal.activeStreams.map((s) => (
                  <button
                    key={s.sessionId}
                    type="button"
                    onClick={() =>
                      handleTerminateSessionAndPlay(s.sessionId, gateModal.title)
                    }
                    className="w-full rounded-lg border border-slate-700 bg-[#0B0D11] px-3.5 py-2 text-left text-xs text-slate-200 hover:border-amber-500"
                  >
                    End "{s.titleName}" ({s.deviceLabel}) & Play Now
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setPlansPreselect('premier');
                    setGateModal(null);
                    setActiveTab('plans');
                  }}
                  className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Upgrade for 4 Simultaneous Streams
                </button>
              </div>
            )}

            {gateModal.reason === 'maturity' && (
              <button
                type="button"
                onClick={() => {
                  setGateModal(null);
                  setSelectedTitle(null);
                  setActiveTab('profiles');
                }}
                className="w-full rounded-lg bg-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-white"
              >
                Switch Viewer Profile
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full Cinema Streaming Player Modal */}
      {activePlayback && token && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-5xl">
            <CinemaCanvasPlayer
              title={activePlayback.title}
              session={activePlayback.session}
              token={token}
              planId={currentPlan.id}
              onClose={handleClosePlayer}
            />
          </div>
        </div>
      )}

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      {/* Keep reference clean */}
      {ppvCardLast4Demo && null}
    </div>
  );
}

export default App;
